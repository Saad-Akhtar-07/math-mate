"""AI marking jobs: submit, mark, store, then finalize learner memory.

One assessment exists per submission and pipeline version, so repeated clicks
return the same job. The job claims its row, releases the connection for the
model call, commits the authoritative result, then finalizes learner memory in
a separate idempotent transaction.
The API commits a pending row before publishing its UUID to the worker. The
browser polls that one row; a completed result is returned only after its
database transaction commits.
"""

import logging
import os
import time

import psycopg
from billiard.exceptions import SoftTimeLimitExceeded
from fastapi import HTTPException
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from ..ai.prompts import prompt
from ..ai.types import AIError, user_message
from ..core.config import ai_enabled, ai_settings
from ..db.connection import connect
from ..tutoring import marker
from ..tutoring.mark_rules import MarkResult
from ..tutoring.part_context import build_part_context
from ..tutoring.schemas import MarkerOutput
from ..tutoring.visual_evidence import build as build_visual_evidence
from . import learning, responses, tutoring
from .storage import Storage, StorageError
from .task_queue import execution_mode

logger = logging.getLogger(__name__)

# A claimed job that outlives the worker's hard time limit was lost with its worker.
PROCESSING_TIMEOUT_SECONDS = 180
# Saving the mark follows a paid model call, so a brief database outage is
# retried in place instead of discarding the result.
STORE_ATTEMPTS = 3


def queue_timeout_seconds():
    """How long an unclaimed job may wait before it is shown as interrupted.

    Inline jobs start immediately, so only a server restart leaves them pending.
    A Celery job can legitimately wait behind a classroom-sized burst, and the
    durable Redis queue still holds it, so it gets longer before being given up.
    """
    if execution_mode() != 'celery':
        return PROCESSING_TIMEOUT_SECONDS
    return max(PROCESSING_TIMEOUT_SECONDS, int(os.getenv('MATH_MATE_ASSESSMENT_QUEUE_TIMEOUT_SECONDS', '600')))


def stale_condition(alias='a'):
    """SQL for a job that can no longer finish by itself (lost worker or lost queue message)."""
    return (f"(({alias}.status = 'processing' and {alias}.updated_at < now() - "
            f"make_interval(secs => {PROCESSING_TIMEOUT_SECONDS})) or ({alias}.status = 'pending' "
            f"and {alias}.updated_at < now() - make_interval(secs => {int(queue_timeout_seconds())})))")


def can_retry(status, run_count, error_code, visual):
    # A visual answer gets one image call, but a job that never reached the
    # model (run_count 0) or never reached the queue has spent nothing yet.
    return status == 'failed' and run_count < 2 and (
        error_code == 'queue_unavailable' or run_count == 0 or not visual)


def model_name():
    settings = ai_settings()
    return 'fake' if settings.provider == 'fake' else settings.model


def pipeline_version():
    return f"{prompt('marker').version}/{model_name()}"


def serialize(row, part_id, attempt_number):
    status, result = row['status'], row['result'] or {}
    outcome = result.get('status') if status in ('completed', 'unreadable', 'needs_review') else None
    return {
        'id': row['id'], 'question_part_id': part_id, 'attempt_number': attempt_number,
        'status': 'completed' if status in ('unreadable', 'needs_review') else status, 'outcome': outcome,
        'marks_awarded': row['marks_awarded'], 'marks_maximum': row['marks_maximum'], 'feedback': row['feedback'],
        'what_i_read': result.get('what_i_read') if outcome == 'marked' else None,
        # Attempts marked before the review existed have none; the page shows only what was read.
        'review': result.get('review') if outcome == 'marked' else None,
        'error_message': user_message(row['error_code']) if status == 'failed' else None,
        'can_retry': can_retry(status, row['run_count'], row.get('error_code'), row.get('visual_submission', False)),
        # The page then asks the tutor to speak first about this attempt (intent 'auto').
        'guidance_due': outcome == 'marked' and tutoring.guidance_due(row['marks_awarded'], row['marks_maximum']),
        'created_at': row['created_at'],
    }


def sweep_stale(cursor):
    # A server restart can stop a background job; surface it as retryable instead of pending forever.
    cursor.execute(f'''update math_mate.assessments a set status = 'failed', error_code = 'interrupted', updated_at = now()
        where a.status in ('pending', 'processing') and {stale_condition('a')}''')


def _existing(cursor, submission):
    """A repeated request for an already-created assessment: retry it if it failed."""
    sweep_stale(cursor)
    cursor.execute('''select * from math_mate.assessments where submission_id = %s and pipeline_version = %s
        for update''', (submission['id'], pipeline_version()))
    row = cursor.fetchone()
    if can_retry(row['status'], row['run_count'], row.get('error_code'), bool(submission.get('visual_answer'))):
        cursor.execute('''update math_mate.assessments set status = 'pending', error_code = null, updated_at = now()
            where id = %s returning *''', (row['id'],))
        row = cursor.fetchone()
    cursor.execute('''select count(distinct a.submission_id) as attempt from math_mate.assessments a
        join math_mate.response_submissions s on s.id = a.submission_id
        where s.response_id = %s and s.response_revision <= %s''',
        (submission['response_id'], submission['response_revision']))
    return {**row, 'attempt_number': cursor.fetchone()['attempt']}


def request_assessment(part_id, body, owner, schedule, wait=False):
    if not ai_enabled():
        raise HTTPException(503, 'AI marking is not available yet. Your work is saved.')
    with connect() as connection, connection.cursor(row_factory=dict_row) as cursor:
        submission, question = responses.submit(cursor, part_id, body.expected_revision, owner)
        try:
            context = build_part_context(question['question_data'], part_id)
        except KeyError:
            raise HTTPException(404, 'Question part not found or retired') from None
        if context.visual_response:
            visual = submission.get('visual_answer') or {}
            source = visual.get('primary_source')
            source_matches = submission.get('primary_visual_source') == source
            canvas_ready = source != 'canvas' or bool(visual.get('objects'))
            if source not in ('canvas', 'photo') or not source_matches or not canvas_ready:
                # Raising rolls back the submission as well, so an incomplete or
                # stale visual never becomes an attempt or consumes a model call.
                raise HTTPException(422, 'Add or upload the complete visual answer before checking your work.')
        # Work submitted after any tutor help on this part is assisted evidence, not independent.
        # Evaluated once, when the attempt's assessment is first created. The attempt number
        # counts earlier assessed submissions; RETURNING cannot see the new row, hence + 1.
        cursor.execute('''insert into math_mate.assessments (submission_id, pipeline_version, independent, marks_maximum)
            select %(submission)s, %(pipeline)s, not exists (select 1 from math_mate.tutor_turns t
                join math_mate.tutor_sessions s on s.id = t.session_id
                where s.user_id = %(owner)s and s.question_part_id = %(part)s and t.status = 'completed'
                    and t.assistance > 0), %(marks)s
            on conflict (submission_id, pipeline_version) do nothing
            returning *, 1 + (select count(distinct a.submission_id) from math_mate.assessments a
                join math_mate.response_submissions s on s.id = a.submission_id
                where s.response_id = %(response)s and s.response_revision <= %(revision)s) as attempt_number''',
            {'submission': submission['id'], 'pipeline': pipeline_version(), 'owner': owner, 'part': part_id,
             'marks': context.marks, 'response': submission['response_id'], 'revision': submission['response_revision']})
        row = cursor.fetchone() or _existing(cursor, submission)
    attempt = row['attempt_number']
    if row['status'] == 'pending':
        if wait:
            # Runs after the commit above. If the browser gives up, the job still finishes and polling shows it.
            row = run_assessment(row['id']) or row
        elif schedule:
            try:
                schedule(run_assessment, row['id'])
            except Exception:
                fail_pending_assessment(row['id'], 'queue_unavailable')
                raise
    return serialize({**row, 'visual_submission': context.visual_response}, part_id, attempt)


def fail_pending_assessment(assessment_id, code):
    with connect(autocommit=True) as connection:
        connection.execute('''update math_mate.assessments set status = 'failed', error_code = %s, updated_at = now()
            where id = %s and status = 'pending' ''', (code, assessment_id))


def fail_assessment(assessment_id, code):
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('''update math_mate.assessments set status = 'failed', error_code = %s, updated_at = now()
            where id = %s and status = 'processing' returning *''', (code, assessment_id))
        return cursor.fetchone()


def assessment_state(assessment_id):
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('select * from math_mate.assessments where id = %s', (assessment_id,))
        return cursor.fetchone()


def fail_finalization(assessment_id, code='internal'):
    """Keep an already-saved mark visible while recording retryable projection failure."""
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('''update math_mate.assessments set finalization_status = 'failed',
                finalization_error = %s, finalization_run_count = least(finalization_run_count + 1, 10)
            where id = %s and status = 'completed' and finalization_status <> 'completed'
            returning *''', (code, assessment_id))
        return cursor.fetchone()


def run_assessment(assessment_id):
    """Mark once, expose the durable result, then idempotently finalize memory."""
    job_started = time.monotonic()
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        # Claim the job and load the work and its pages in one statement.
        cursor.execute('''with claimed as (update math_mate.assessments set status = 'processing',
                run_count = run_count + 1, started_at = now(), updated_at = now()
                where id = %(id)s and status = 'pending'
                    and updated_at >= now() - make_interval(secs => %(queue_timeout)s) returning *)
            select c.*, s.typed_work, s.visual_answer, r.user_id, r.question_part_id, q.question_data,
                coalesce((select jsonb_agg(jsonb_build_object('bucket', f.bucket, 'object_key', f.object_key,
                        'role', a.role, 'visual_source', a.visual_source, 'filename', a.original_filename)
                        order by (a.role = 'primary_visual') desc, a.position)
                    from math_mate.submission_attachments a join math_mate.solution_files f on f.id = a.file_id
                    where a.submission_id = c.submission_id), '[]') as pages
            from claimed c
            join math_mate.response_submissions s on s.id = c.submission_id
            join math_mate.student_responses r on r.id = s.response_id
            join math_mate.question_parts p on p.id = r.question_part_id
            join math_mate.questions q on q.id = p.question_id''',
            {'id': assessment_id, 'queue_timeout': queue_timeout_seconds()})
        work = cursor.fetchone()
    claim_finished = time.monotonic()
    if not work:
        state = assessment_state(assessment_id)
        if state and state['status'] == 'completed' and state['finalization_status'] in ('pending', 'failed'):
            return _finalize_safely(assessment_id)
        return state
    try:
        context = build_part_context(work['question_data'], work['question_part_id'])
        storage = Storage() if work['pages'] else None
        images = [{'data': storage.get(page['bucket'], page['object_key']),
                   'label': (f"Primary student {page.get('visual_source') or 'visual'} answer"
                             if page.get('role') == 'primary_visual'
                             else f"Supporting work: {page.get('filename') or 'page'}")}
                  for page in work['pages']]
        visual = work.get('visual_answer') or {}
        evidence = build_visual_evidence(visual) if context.visual_response and visual.get('primary_source') == 'canvas' else None
        mark_result = marker.mark(context, work['typed_work'], images, work['user_id'], assessment_id,
                                  visual_evidence=evidence)
    except AIError as error:
        return fail_assessment(assessment_id, error.code)
    except StorageError:
        return fail_assessment(assessment_id, 'storage')
    except SoftTimeLimitExceeded:
        # The task boundary records the precise timeout state. Do not flatten
        # Celery's process signal into a generic internal error here.
        raise
    except Exception:
        logger.exception('Assessment job failed')
        return fail_assessment(assessment_id, 'internal')
    marking_finished = time.monotonic()
    try:
        stored = _store_durably(work, context, mark_result)
    except SoftTimeLimitExceeded:
        raise
    except Exception:
        logger.exception('Assessment result could not be saved')
        # Tell the student now rather than leaving the job processing until
        # it times out. If the database is still unreachable this raises and
        # the task retries; the stale-job rule then reports it.
        return fail_assessment(assessment_id, 'internal')
    if stored is None:
        # An earlier attempt committed but its reply was lost, or the job was
        # already settled. Never mark twice; only finish what is outstanding.
        state = assessment_state(assessment_id)
        if state and state['status'] == 'completed' and state['finalization_status'] in ('pending', 'failed'):
            return _finalize_safely(assessment_id)
        return state
    result_committed = time.monotonic()
    logger.info('Assessment result committed claim_ms=%d marking_ms=%d commit_ms=%d visible_ms=%d',
                int((claim_finished - job_started) * 1000),
                int((marking_finished - claim_finished) * 1000),
                int((result_committed - marking_finished) * 1000),
                int((result_committed - job_started) * 1000),
                extra={'assessment_id': str(assessment_id)})
    if stored and mark_result.marked:
        finalized = _finalize_safely(assessment_id)
        logger.info('Assessment memory finalized finalization_ms=%d total_ms=%d',
                    int((time.monotonic() - result_committed) * 1000),
                    int((time.monotonic() - job_started) * 1000),
                    extra={'assessment_id': str(assessment_id)})
        return finalized
    return stored


def _store_durably(work, context, mark_result):
    for attempt in range(1, STORE_ATTEMPTS + 1):
        try:
            return store_result(work, context, mark_result)
        except psycopg.OperationalError:
            if attempt == STORE_ATTEMPTS:
                raise
            logger.warning('Saving the assessment result failed; retrying (attempt %d)', attempt,
                           extra={'assessment_id': str(work['id'])})
            time.sleep(0.5 * attempt)


def store_result(work, context, mark_result):
    """Commit the authoritative student-visible result before slower projections."""
    user_id, part_id = work['user_id'], work['question_part_id']
    result = {**mark_result.output.model_dump(), 'awarded_point_ids': list(mark_result.awarded_point_ids),
              'points': [{'id': point.id, 'code': point.code, 'value': point.value} for point in context.marking_points]}
    if mark_result.marked:
        result['review'] = marker.student_review(context, mark_result)
    # Autocommit: the single statement is its own transaction, so this is one
    # round trip instead of three (BEGIN, statement, COMMIT) before the student
    # can see the mark.
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        # One round trip both snapshots the active tutoring state and stores the
        # result. The private snapshot lets a retry finalize exactly the same
        # evidence without repeating the model call.
        cursor.execute('''with active_session as materialized (
                select id, solution_shown from math_mate.tutor_sessions
                where user_id = %(user)s and question_part_id = %(part)s and state = 'active'
                for update),
            updated as (
                update math_mate.assessments set status = %(status)s, marks_awarded = %(marks)s,
                    result = %(result)s || jsonb_build_object('_finalization', jsonb_build_object(
                        'session_id', (select id::text from active_session),
                        'solution_shown', coalesce((select solution_shown from active_session), false))),
                    feedback = %(feedback)s, error_code = null, prompt_version = %(prompt)s, model = %(model)s,
                    finalization_status = %(finalization)s, finalization_error = null,
                    finalized_at = case when %(marked)s then null else now() end,
                    completed_at = now(), updated_at = now()
                where id = %(id)s and (status = 'processing' or error_code = 'interrupted')
                returning *)
            select * from updated''', {
                'user': user_id, 'part': part_id,
                'status': ('completed' if mark_result.marked else
                           ('needs_review' if mark_result.output.status == 'needs_review' else 'unreadable')),
                'marks': mark_result.marks_awarded, 'result': Jsonb(result),
                'feedback': marker.student_feedback(context, mark_result),
                'prompt': prompt('marker').version, 'model': model_name(), 'id': work['id'],
                'finalization': 'pending' if mark_result.marked else 'completed',
                'marked': mark_result.marked,
            })
        return cursor.fetchone()


def finalize_assessment(assessment_id):
    """Atomically project one saved mark into tutor and learner memory exactly once."""
    with connect() as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('''select a.*, r.user_id, r.question_part_id, q.question_data
            from math_mate.assessments a
            join math_mate.response_submissions s on s.id = a.submission_id
            join math_mate.student_responses r on r.id = s.response_id
            join math_mate.question_parts p on p.id = r.question_part_id
            join math_mate.questions q on q.id = p.question_id
            where a.id = %s and a.status = 'completed'
                and a.finalization_status in ('pending', 'failed')
            for update of a''', (assessment_id,))
        work = cursor.fetchone()
        if not work:
            cursor.execute('select * from math_mate.assessments where id = %s', (assessment_id,))
            return cursor.fetchone()
        cursor.execute('''update math_mate.assessments set finalization_status = 'processing',
            finalization_error = null where id = %s''', (assessment_id,))
        context = build_part_context(work['question_data'], work['question_part_id'])
        saved = work['result'] or {}
        output = MarkerOutput.model_validate(saved)
        mark_result = MarkResult(output, work['marks_awarded'], work['marks_maximum'],
                                 tuple(saved.get('awarded_point_ids') or ()))
        snapshot = saved.get('_finalization') or {}
        session = None
        if snapshot.get('session_id'):
            # The open bandit decision (if any) and the lost marks of the mistake it was about ride along,
            # so the Marker can score it when the student checked their work before chatting again.
            cursor.execute('''select s.*, (select jsonb_build_object('id', d.id,
                        'points_lost', a.result -> 'mistakes' -> d.mistake_index::int -> 'points_lost')
                    from math_mate.tutor_bandit_decisions d
                    left join math_mate.assessments a on a.id = d.assessment_id
                    where d.session_id = s.id and d.closed_at is null) as open_decision
                from math_mate.tutor_sessions s where s.id = %s for update of s''',
                           (snapshot['session_id'],))
            session = cursor.fetchone()
            if not session:
                session = {'id': snapshot['session_id'],
                           'solution_shown': bool(snapshot.get('solution_shown'))}
            else:
                session = {**session, 'solution_shown': bool(snapshot.get('solution_shown'))}
        learning.record_assessment(cursor, work['user_id'], work['question_part_id'], assessment_id,
                                   context, mark_result, work['independent'],
                                   bool(snapshot.get('solution_shown')))
        tutoring.after_assessment(cursor, work['user_id'], work['question_part_id'], assessment_id,
                                  session, mark_result)
        cursor.execute('''update math_mate.assessments set finalization_status = 'completed',
                finalization_error = null, finalization_run_count = least(finalization_run_count + 1, 10),
                finalized_at = now()
            where id = %s returning *''', (assessment_id,))
        return cursor.fetchone()


def _finalize_safely(assessment_id):
    try:
        return finalize_assessment(assessment_id)
    except SoftTimeLimitExceeded:
        raise
    except Exception:
        logger.exception('Assessment memory finalization failed')
        return fail_finalization(assessment_id) or assessment_state(assessment_id)


def ensure_part_finalized(owner, part_id):
    """Tutor consistency barrier: never read stale memory for a newly shown mark."""
    with connect(autocommit=True) as connection:
        rows = connection.execute('''select a.id from math_mate.assessments a
            join math_mate.response_submissions s on s.id = a.submission_id
            join math_mate.student_responses r on r.id = s.response_id
            where r.user_id = %s and r.question_part_id = %s and a.status = 'completed'
                and a.finalization_status in ('pending', 'failed')
            order by a.completed_at, a.id''', (owner, part_id)).fetchall()
    for row in rows:
        try:
            state = finalize_assessment(row[0])
        except Exception:
            logger.exception('Tutor waited for assessment finalization')
            raise HTTPException(503, 'Your mark is saved. The tutor is still preparing your feedback; try again shortly.') from None
        if state and state['finalization_status'] != 'completed':
            raise HTTPException(503, 'Your mark is saved. The tutor is still preparing your feedback; try again shortly.')


def list_assessments(owner, topic_number):
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute(f'''with history as (
                select a.*, s.response_revision, r.question_part_id,
                    (s.visual_answer is not null) as visual_submission,
                    dense_rank() over (partition by s.response_id order by s.response_revision) as attempt_number,
                    case when {stale_condition('a')}
                            then 'failed' else a.status end as effective_status,
                    case when {stale_condition('a')}
                            then 'interrupted' else a.error_code end as effective_error_code
                from math_mate.assessments a
                join math_mate.response_submissions s on s.id = a.submission_id
                join math_mate.student_responses r on r.id = s.response_id
                join math_mate.question_parts p on p.id = r.question_part_id
                join math_mate.questions q on q.id = p.question_id
                where r.user_id = %s and q.topic_code = %s)
            select * from history order by created_at desc, response_revision desc, id desc limit 250''',
            (owner, topic_number))
        rows = cursor.fetchall()
    rows.reverse()
    for row in rows:
        row['status'] = row.pop('effective_status')
        row['error_code'] = row.pop('effective_error_code')
    return {'assessments': [serialize(row, row['question_part_id'], row['attempt_number']) for row in rows]}


def get_assessment(owner, assessment_id):
    """Return one owner-scoped job for efficient browser polling."""
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute(f'''select a.*, r.question_part_id, (s.visual_answer is not null) as visual_submission,
                (select count(distinct a2.submission_id)
                    from math_mate.assessments a2
                    join math_mate.response_submissions s2 on s2.id = a2.submission_id
                    where s2.response_id = s.response_id
                        and s2.response_revision <= s.response_revision) as attempt_number,
                case when {stale_condition('a')}
                        then 'failed' else a.status end as effective_status,
                case when {stale_condition('a')}
                        then 'interrupted' else a.error_code end as effective_error_code
            from math_mate.assessments a
            join math_mate.response_submissions s on s.id = a.submission_id
            join math_mate.student_responses r on r.id = s.response_id
            where a.id = %s and r.user_id = %s''', (assessment_id, owner))
        row = cursor.fetchone()
    if not row:
        raise HTTPException(404, 'Assessment not found')
    row['status'] = row.pop('effective_status')
    row['error_code'] = row.pop('effective_error_code')
    return serialize(row, row['question_part_id'], row['attempt_number'])
