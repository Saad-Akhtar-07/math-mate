"""Small learner-progress projection for dashboards and question lists."""

from psycopg.rows import dict_row

from ..ai.types import user_message
from ..db.connection import connect
from ..tutoring import bkt, catalogue
from . import learning
from .assessments import stale_condition


def _review(row):
    status = row['status']
    outcome = row['outcome'] if status in ('completed', 'unreadable', 'needs_review') else None
    return {
        'id': row['id'],
        'question_part_id': row['question_part_id'],
        'attempt_number': row['attempt_number'],
        'status': 'completed' if status in ('unreadable', 'needs_review') else status,
        'outcome': outcome,
        'marks_awarded': row['marks_awarded'],
        'marks_maximum': row['marks_maximum'],
        'feedback': row['feedback'],
        'independent': row['independent'],
        'error_message': user_message(row['error_code']) if status == 'failed' else None,
        'can_retry': status == 'failed' and row['run_count'] < 2,
        'created_at': row['created_at'],
    }


def skills(states):
    """Active BKT estimates for the student's view, weakest first.

    `level` stays null until the estimate is trusted (the tutor's own threshold),
    so the browser never labels a skill from a single answer.
    """
    known = catalogue.outcomes()
    rows = [{
        'code': code,
        'subtopic': catalogue.subtopic_of(code),
        'text': known[code].text if code in known else code,
        'mastery': round(float(state['mastery']), 3),
        'confidence': state['confidence'],
        'level': state['level'],
        'attempts': state['attempts'],
    } for code, state in learning.project_skill_states(states).items()]
    return sorted(rows, key=lambda item: (item['mastery'], item['code']))


def subtopic_skills(rows):
    """One estimate per subtopic: the mean of its trusted skill estimates.

    Untrusted skills are counted but never averaged in, so a subtopic shows no
    level until at least one of its skills has repeated evidence.
    """
    groups = {}
    for row in rows:
        groups.setdefault(row['subtopic'], []).append(row)
    summary = []
    for code, items in sorted(groups.items()):
        trusted = [item for item in items if item['level']]
        mastery = round(sum(item['mastery'] for item in trusted) / len(trusted), 3) if trusted else None
        summary.append({
            'code': code,
            'mastery': mastery,
            'level': bkt.mastery_label(mastery) if trusted else None,
            'trusted_skills': len(trusted),
            'skills': len(items),
        })
    return summary


def progress(owner, topic_number):
    """Latest state per part, a short recent-attempt window and skill estimates, without answer bodies."""
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute(f'''with response_rows as (
                select r.question_part_id, r.created_at, r.updated_at,
                    (length(btrim(r.typed_work)) > 0 or r.visual_answer is not null
                        or exists(select 1 from math_mate.response_attachments a
                            join math_mate.solution_files f on f.id = a.file_id
                            where a.response_id = r.id and a.removed_at is null and f.state = 'ready')) as has_work,
                    exists(select 1 from math_mate.response_submissions s
                        where s.response_id = r.id and s.response_revision = r.revision) as submitted
                from math_mate.student_responses r
                join math_mate.question_parts p on p.id = r.question_part_id
                join math_mate.questions q on q.id = p.question_id
                where r.user_id = %(owner)s and q.topic_code = %(topic)s),
            ranked as (
                select a.id,
                    case when {stale_condition('a')} then 'failed' else a.status end as status,
                    a.run_count, a.independent, a.marks_awarded, a.marks_maximum, a.feedback,
                    case when {stale_condition('a')} then 'interrupted' else a.error_code end as error_code,
                    a.created_at, a.result ->> 'status' as outcome,
                    r.question_part_id,
                    dense_rank() over (partition by s.response_id order by s.response_revision) as attempt_number,
                    row_number() over (partition by r.question_part_id
                        order by s.response_revision desc, a.created_at desc) as part_rank,
                    row_number() over (order by a.created_at desc) as recent_rank
                from math_mate.assessments a
                join math_mate.response_submissions s on s.id = a.submission_id
                join math_mate.student_responses r on r.id = s.response_id
                join math_mate.question_parts p on p.id = r.question_part_id
                join math_mate.questions q on q.id = p.question_id
                where r.user_id = %(owner)s and q.topic_code = %(topic)s),
            selected_reviews as (select * from ranked where part_rank = 1 or recent_rank <= 20)
            select
                coalesce((select jsonb_agg(to_jsonb(response_rows)) from response_rows), '[]'::jsonb) as responses,
                coalesce((select jsonb_agg(to_jsonb(selected_reviews) order by created_at)
                    from selected_reviews), '[]'::jsonb) as assessments,
                ''' + learning.skill_states_sql("split_part(s.outcome_code, '.', 1) = %(topic)s") + ''' as skills''',
            {'owner': owner, 'user': owner, 'topic': topic_number, 'model': bkt.CONTEXT_MODEL_VERSION})
        row = cursor.fetchone()
    skill_rows = skills(row['skills'])
    return {'responses': row['responses'], 'assessments': [_review(item) for item in row['assessments']],
            'skills': skill_rows, 'subtopic_skills': subtopic_skills(skill_rows)}


# How far back practice days are sent for the streak, and how recent a repeated mistake must be.
ACTIVITY_DAYS = 366
RECENT_MISTAKE_DAYS = 90
MISTAKE_LIMIT = 3


def shape_overview(row):
    """Turn the overview query's row into the student's all-topics summary.

    A topic's level is the mean of its trusted skill estimates, exactly as for a
    subtopic, so no page shows a level from a single answer. Mistakes carry the
    catalogue's plain description; unknown or free-text ids are left out.
    """
    by_topic = {}
    for item in skills(row['skills']):
        by_topic.setdefault(item['code'].split('.')[0], []).append(item)
    topics = []
    for item in sorted(row['topics'], key=lambda entry: (len(entry['topic']), entry['topic'])):
        trusted = [skill for skill in by_topic.get(item['topic'], []) if skill['level']]
        mastery = round(sum(skill['mastery'] for skill in trusted) / len(trusted), 3) if trusted else None
        maximum = item['marks_maximum']
        topics.append({
            'topic': item['topic'],
            'tried_questions': item['tried_questions'],
            'checked_parts': item['checked_parts'],
            'marks_awarded': item['marks_awarded'],
            'marks_maximum': maximum,
            'average': round(100 * item['marks_awarded'] / maximum) if maximum else None,
            'independent_full': item['independent_full'],
            'last_activity': item['last_activity'],
            'mastery': mastery,
            'level': bkt.mastery_label(mastery) if trusted else None,
            'trusted_skills': len(trusted),
        })
    known = catalogue.misconceptions()
    seen = [item for item in row['mistakes'] if item['id'] in known]
    recurring = sorted((item for item in seen if item['recent'] and item['seen'] > item['resolved']),
                       key=lambda item: (-item['seen'], item['id']))[:MISTAKE_LIMIT]
    return {
        'topics': topics,
        'activity': row['activity'],
        'mistakes': {
            'recurring': [{
                'id': item['id'],
                'description': known[item['id']].description,
                'seen': item['seen'],
                'subtopic': catalogue.subtopic_of(item['outcome_code']) if item['outcome_code'] else None,
                'last_seen': item['last_seen'],
            } for item in recurring],
            'fixed': sum(1 for item in seen if item['resolved'] > 0 and item['resolved'] >= item['seen']),
        },
    }


def overview(owner, utc_offset_minutes=0):
    """Every topic at a glance, the days practised and repeated mistakes, in one read.

    Totals follow the same rules as the per-topic projection: the latest check of
    each part counts, and only marked results carry marks. Days are the student's
    own calendar days, from the browser's UTC offset. No answer text is returned.
    """
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('''with responses as (
                select r.id, r.updated_at, p.question_id, q.topic_code,
                    (length(btrim(r.typed_work)) > 0 or r.visual_answer is not null
                        or exists(select 1 from math_mate.response_attachments a
                            join math_mate.solution_files f on f.id = a.file_id
                            where a.response_id = r.id and a.removed_at is null and f.state = 'ready')
                        or exists(select 1 from math_mate.response_submissions s
                            where s.response_id = r.id)) as has_work
                from math_mate.student_responses r
                join math_mate.question_parts p on p.id = r.question_part_id
                join math_mate.questions q on q.id = p.question_id
                where r.user_id = %(user)s),
            checks as (
                select r.topic_code, a.created_at, a.independent, a.marks_awarded, a.marks_maximum,
                    (a.status = 'completed' and a.result ->> 'status' = 'marked') as marked,
                    row_number() over (partition by r.id
                        order by s.response_revision desc, a.created_at desc) as part_rank
                from math_mate.assessments a
                join math_mate.response_submissions s on s.id = a.submission_id
                join responses r on r.id = s.response_id),
            tried as (
                select topic_code, count(distinct question_id) as tried_questions, max(updated_at) as last_saved
                from responses where has_work group by topic_code),
            latest as (
                select topic_code, count(*) filter (where marked) as checked_parts,
                    coalesce(sum(marks_awarded) filter (where marked), 0) as marks_awarded,
                    coalesce(sum(marks_maximum) filter (where marked), 0) as marks_maximum,
                    count(*) filter (where marked and independent and marks_maximum > 0
                        and marks_awarded = marks_maximum) as independent_full
                from checks where part_rank = 1 group by topic_code),
            last_check as (select topic_code, max(created_at) as last_checked from checks group by topic_code),
            stamps as (
                select ((created_at + make_interval(mins => %(offset)s::int)) at time zone 'UTC')::date as day,
                    1 as checks from checks
                union all
                select ((updated_at + make_interval(mins => %(offset)s::int)) at time zone 'UTC')::date, 0
                from responses where has_work),
            days as (
                select day, sum(checks)::int as checks from stamps
                where day > (now() at time zone 'UTC')::date - %(days)s::int group by day),
            mistakes as (
                select misconception_id as id,
                    count(*) filter (where kind = 'misconception_observed') as seen,
                    count(*) filter (where kind = 'misconception_resolved') as resolved,
                    (array_agg(outcome_code order by created_at desc)
                        filter (where kind = 'misconception_observed'))[1] as outcome_code,
                    max(created_at) filter (where kind = 'misconception_observed') as last_seen,
                    coalesce(max(created_at) filter (where kind = 'misconception_observed')
                        > now() - make_interval(days => %(recent)s::int), false) as recent
                from math_mate.learning_events
                where user_id = %(user)s and misconception_id is not null
                group by misconception_id)
            select
                coalesce((select jsonb_agg(jsonb_build_object(
                        'topic', t.topic_code, 'tried_questions', t.tried_questions,
                        'checked_parts', coalesce(l.checked_parts, 0),
                        'marks_awarded', coalesce(l.marks_awarded, 0),
                        'marks_maximum', coalesce(l.marks_maximum, 0),
                        'independent_full', coalesce(l.independent_full, 0),
                        'last_activity', greatest(t.last_saved, c.last_checked)))
                    from tried t left join latest l using (topic_code)
                    left join last_check c using (topic_code)), '[]'::jsonb) as topics,
                coalesce((select jsonb_agg(jsonb_build_object('day', day, 'checks', checks) order by day)
                    from days), '[]'::jsonb) as activity,
                coalesce((select jsonb_agg(to_jsonb(mistakes)) from mistakes), '[]'::jsonb) as mistakes,
                ''' + learning.skill_states_sql('true') + ''' as skills''',
            {'user': owner, 'model': bkt.CONTEXT_MODEL_VERSION, 'offset': utc_offset_minutes,
             'days': ACTIVITY_DAYS, 'recent': RECENT_MISTAKE_DAYS})
        return shape_overview(cursor.fetchone())
