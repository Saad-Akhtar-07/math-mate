"""End-to-end marking, tutoring and memory with the fake provider. Everything is rolled back.

Requires MATH_MATE_TEST_DB=1 (see the `client` fixture in conftest.py). No paid AI requests are made.
"""

import json
import uuid
from decimal import Decimal

import pytest
from psycopg.rows import dict_row

from backend.app.ai import gateway
from backend.app.ai.providers import fake_provider
from backend.app.ai.types import BudgetExceeded, LLMRequest, ProviderTimeout
from backend.app.services import assessments as assessment_service, learning, task_queue, uploads
from backend.app.services import tutoring as tutoring_service
from backend.app.tutoring import bandit
from backend.app.tutoring.part_context import build_part_context
from helpers import save, user, user_id

PART = '4024-s23-22-q2-a'
WRONG = '5p + 8 x 75 = 910\n5p = 1510\np = 302'
RIGHT = '5p + 600 = 910\n5p = 310\np = 62'


def assess(http, headers, revision, part_id=PART):
    return http.post(f'/api/v1/me/responses/{part_id}/assessments', headers=headers, json={'expected_revision': revision})


def turn(http, headers, message, intent='message', client_id=None):
    return http.post(f'/api/v1/me/question-parts/{PART}/tutor-turns', headers=headers,
                     json={'client_message_id': str(client_id or uuid.uuid4()), 'message': message, 'intent': intent})


def assessments(http, headers):
    return http.get('/api/v1/me/assessments?topic_number=2', headers=headers).json()['assessments']


@pytest.fixture
def visual_storage(monkeypatch):
    class FakeStorage:
        bucket = 'test-private-solutions'
        objects = {}
        def put(self, key, data):
            type(self).objects[key] = data
        def get(self, bucket, key):
            return type(self).objects[key]
    FakeStorage.objects = {}
    monkeypatch.setattr(uploads, 'Storage', FakeStorage)
    monkeypatch.setattr(assessment_service, 'Storage', FakeStorage)
    return FakeStorage


def visual_photo(color):
    import io
    from PIL import Image
    buffer = io.BytesIO()
    Image.new('RGB', (120, 180), color).save(buffer, format='PNG')
    return buffer.getvalue()


def calls(connection, purpose):
    return connection.execute('select count(*) from math_mate.llm_calls where purpose = %s', (purpose,)).fetchone()[0]


def test_mark_tutor_resubmit_and_remember(client):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)
    with connection.cursor(row_factory=dict_row) as cursor:
        assert learning.tutor_profile(cursor, owner, {'2.5.1'})['states'] == {}
    before = {purpose: calls(connection, purpose) for purpose in ('marker', 'observer', 'composer')}
    assert save(http, headers, PART, WRONG).status_code == 200

    first = assess(http, headers, 1)
    assert first.status_code == 202 and first.json()['status'] == 'pending' and first.json()['attempt_number'] == 1
    assert first.headers['location'] == f"/api/v1/me/assessments/{first.json()['id']}"
    marked = assessments(http, headers)[0]
    assert (marked['status'], marked['outcome'], marked['marks_awarded'], marked['marks_maximum']) == ('completed', 'marked', 0, 3)
    assert marked['what_i_read'] == WRONG and '62' not in marked['feedback']
    assert marked['review'] == {'points': [], 'mistakes': [{'step': 'p = 302', 'type': 'method', 'marks_lost': []}]}
    assert connection.execute('''select finalization_status from math_mate.assessments where id = %s''',
                              (first.json()['id'],)).fetchone()[0] == 'completed'
    assert http.get(first.headers['location'], headers=headers).json() == marked
    assert http.get(first.headers['location'], headers=user(http)).status_code == 404
    assert assess(http, headers, 1).json()['id'] == first.json()['id']

    # Redelivery after a saved result can only finalize memory; it cannot add
    # evidence twice or make another model call.
    evidence_count = connection.execute('''select count(*) from math_mate.learning_events
        where source_kind = 'assessment' and source_id = %s''', (first.json()['id'],)).fetchone()[0]
    marker_calls = calls(connection, 'marker')
    connection.execute("update math_mate.assessments set finalization_status = 'pending' where id = %s",
                       (first.json()['id'],))
    assessment_service.finalize_assessment(first.json()['id'])
    assert connection.execute('''select finalization_status from math_mate.assessments where id = %s''',
                              (first.json()['id'],)).fetchone()[0] == 'completed'
    assert connection.execute('''select count(*) from math_mate.learning_events
        where source_kind = 'assessment' and source_id = %s''', (first.json()['id'],)).fetchone()[0] == evidence_count
    assert calls(connection, 'marker') == marker_calls

    hint = turn(http, headers, 'Please give me one small hint.', 'hint')
    assert hint.status_code == 200 and hint.headers['cache-control'] == 'no-store'
    assert (hint.json()['status'], hint.json()['teaching_move']) == ('completed', 'formula_reminder')
    fixed = turn(http, headers, 'Is it p = 62?')
    assert fixed.json()['teaching_move'] == 'invite_resubmit'

    revision = save(http, headers, PART, RIGHT, 1).json()['revision']
    second = assess(http, headers, revision)
    assert second.json()['attempt_number'] == 2
    latest = [item for item in assessments(http, headers) if item['id'] == second.json()['id']][0]
    assert latest['marks_awarded'] == 3

    session = connection.execute('''select state, max_assistance, turn_count from math_mate.tutor_sessions
        where user_id = %s''', (owner,)).fetchall()
    assert session == [('resolved', 2, 2)]
    events = connection.execute('''select outcome_code, score, weight from math_mate.learning_events
        where user_id = %s and kind = 'attempt' ''', (owner,)).fetchall()
    assert sorted((code, float(score), float(weight)) for code, score, weight in events) == [
        ('2.5.1', 0.0, 1.0), ('2.5.1', 1.0, 0.5), ('2.5.2', 0.0, 1.0), ('2.5.2', 1.0, 0.5)]
    states = connection.execute('''select outcome_code, attempts, independent_full_marks from math_mate.user_outcome_state
        where user_id = %s order by outcome_code''', (owner,)).fetchall()
    assert states == [('2.5.1', 2, 0), ('2.5.2', 2, 0)]
    shadow = connection.execute('''select model_version, outcome_code, evidence_count
        from math_mate.bkt_states where user_id = %s order by model_version, outcome_code''', (owner,)).fetchall()
    assert shadow == [
        ('bkt-context-time-v2', '2.5.1', 2), ('bkt-context-time-v2', '2.5.2', 2),
        ('bkt-shadow-v1', '2.5.1', 1), ('bkt-shadow-v1', '2.5.2', 1)]
    predictions = connection.execute('''select bkt_model_version, outcome_code, observed_correct,
            weighted_prediction, weighted_evidence_count, bkt_evidence_count_before
        from math_mate.learner_model_predictions where user_id = %s
        order by bkt_model_version, outcome_code''', (owner,)).fetchall()
    assert [(version, code, correct, float(weighted), weighted_count, bkt_count)
            for version, code, correct, weighted, weighted_count, bkt_count in predictions] == [
        ('bkt-context-time-v2', '2.5.1', False, 0.5, 0, 0),
        ('bkt-context-time-v2', '2.5.2', False, 0.5, 0, 0),
        ('bkt-shadow-v1', '2.5.1', False, 0.5, 0, 0),
        ('bkt-shadow-v1', '2.5.2', False, 0.5, 0, 0)]
    updates = connection.execute('''select attempt_context, observation_used, count(*)
        from math_mate.bkt_updates where user_id = %s
        group by attempt_context, observation_used order by attempt_context''', (owner,)).fetchall()
    assert updates == [('assisted', True, 2), ('independent', True, 2)]
    with connection.cursor(row_factory=dict_row) as cursor:
        profile = learning.tutor_profile(cursor, owner, {'2.5.1'})
    active = profile['states']['2.5.1']
    contextual_mastery = float(connection.execute('''select mastery from math_mate.bkt_states
        where user_id = %s and outcome_code = '2.5.1' and model_version = 'bkt-context-time-v2' ''',
        (owner,)).fetchone()[0])
    weighted_mastery = float(connection.execute('''select mastery from math_mate.user_outcome_state
        where user_id = %s and outcome_code = '2.5.1' ''', (owner,)).fetchone()[0])
    assert active['mastery'] == pytest.approx(contextual_mastery)
    assert active['mastery'] != weighted_mastery
    assert active['confidence'] == 0.5 and active['attempts'] == 2
    connection.execute('''update math_mate.bkt_states set last_evidence_at = now() - interval '61 days'
        where user_id = %s and outcome_code = '2.5.1' and model_version = 'bkt-context-time-v2' ''', (owner,))
    with connection.cursor(row_factory=dict_row) as cursor:
        forgotten = learning.tutor_profile(cursor, owner, {'2.5.1'})['states']['2.5.1']
    assert forgotten['mastery'] == pytest.approx(contextual_mastery * 0.9, abs=1e-6)

    # The student sees the same projected estimates, weakest first, only for this topic.
    skills = http.get('/api/v1/me/dashboard?topic_number=2', headers=headers).json()['skills']
    assert sorted((item['code'], item['subtopic'], item['confidence'], item['attempts']) for item in skills) == [
        ('2.5.1', '2.5', 0.5, 2), ('2.5.2', '2.5', 0.5, 2)]
    assert all(item['level'] in ('weak', 'developing', 'strong') and item['text'] for item in skills)
    assert skills[0]['mastery'] <= skills[1]['mastery']
    assert {item['code']: item['mastery'] for item in skills}['2.5.1'] == pytest.approx(forgotten['mastery'], abs=1e-3)
    assert http.get('/api/v1/me/dashboard?topic_number=1', headers=headers).json()['skills'] == []
    # Two Marker calls, one Observer call for the typed message, one Composer call for the hint.
    assert {purpose: calls(connection, purpose) - before[purpose] for purpose in before} == {'marker': 2, 'observer': 1, 'composer': 1}

    other = user(http)
    assert assessments(http, other) == []
    assert http.get('/api/v1/me/tutor-turns?topic_number=2', headers=other).json()['turns'] == []
    turns = http.get('/api/v1/me/tutor-turns?topic_number=2', headers=headers).json()['turns']
    assert {item['teaching_move'] for item in turns} == {'formula_reminder', 'invite_resubmit'}

    connection.execute('delete from math_mate.users where id = %s', (owner,))
    assert connection.execute('select count(*) from math_mate.learning_events where user_id = %s', (owner,)).fetchone()[0] == 0


def test_help_before_submitting_makes_the_attempt_assisted(client):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)
    assert turn(http, headers, 'How do I start?', 'hint').json()['status'] == 'completed'
    save(http, headers, PART, RIGHT)
    assess(http, headers, 1)
    assert connection.execute('''select a.independent from math_mate.assessments a
        join math_mate.response_submissions s on s.id = a.submission_id
        join math_mate.student_responses r on r.id = s.response_id where r.user_id = %s''', (owner,)).fetchone()[0] is False
    assert connection.execute('''select distinct attempt_context from math_mate.bkt_updates
        where user_id = %s''', (owner,)).fetchall() == [('assisted',)]
    assert connection.execute('''select count(*) from math_mate.learner_model_predictions
        where user_id = %s''', (owner,)).fetchone()[0] == 0


def test_work_after_a_shown_solution_updates_learning_but_not_correctness_evidence(client):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)
    save(http, headers, PART, WRONG)
    assess(http, headers, 1)
    connection.execute('''update math_mate.tutor_sessions set solution_shown = true
        where user_id = %s and question_part_id = %s and state = 'active' ''', (owner, PART))
    connection.execute('''insert into math_mate.tutor_turns
        (session_id, user_id, client_message_id, intent, learner_message, teaching_move,
         assistance, tutor_message, status, completed_at)
        select id, user_id, gen_random_uuid(), 'message', 'Please show the solution', 'full_solution',
            5, 'A complete solution was shown.', 'completed', now()
        from math_mate.tutor_sessions
        where user_id = %s and question_part_id = %s and state = 'active' ''', (owner, PART))
    # A wrong copy keeps the session open, so the next submission is again after the solution.
    revision = save(http, headers, PART, WRONG + '\nchecked', 1).json()['revision']
    assess(http, headers, revision)
    revision = save(http, headers, PART, RIGHT, revision).json()['revision']
    assess(http, headers, revision)

    updates = connection.execute('''select outcome_code, observed_correct, observation_used,
            mastery_after_forgetting, mastery_after_observation, mastery_after
        from math_mate.bkt_updates
        where user_id = %s and attempt_context = 'after_solution' order by outcome_code, id''', (owner,)).fetchall()
    assert len(updates) == 4
    for index, (_, observed_correct, observation_used, after_forgetting, after_observation, mastery_after) in enumerate(updates):
        first = index % 2 == 0
        assert observed_correct is (not first)
        assert observation_used is False
        assert after_observation == after_forgetting
        # The shown solution teaches once on this part; repeating it adds nothing.
        assert (mastery_after > after_observation) if first else (mastery_after == after_observation)
    with connection.cursor(row_factory=dict_row) as cursor:
        profile = learning.tutor_profile(cursor, owner, {'2.5.1'})
    assert profile['states']['2.5.1']['confidence'] == 0.333


def test_only_unresolved_recent_misconceptions_count_towards_the_start_level(client):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)
    assert save(http, headers, PART, WRONG).status_code == 200     # creates the user
    # fixed: seen twice, resolved once -> 1. still: seen twice -> 2. old: seen 3 times, over 90 days ago -> 0.
    sightings = [('fixed', 'misconception_observed', 0), ('fixed', 'misconception_observed', 0),
                 ('fixed', 'misconception_resolved', 0), ('still', 'misconception_observed', 0),
                 ('still', 'misconception_observed', 0), *[('old', 'misconception_observed', 100)] * 3]
    for misconception, kind, days_ago in sightings:
        connection.execute('''insert into math_mate.learning_events
            (user_id, question_part_id, outcome_code, kind, misconception_id, source_kind, source_id, created_at)
            values (%s, %s, '2.5.1', %s, %s, 'assessment', %s, now() - make_interval(days => %s))''',
            (owner, PART, kind, misconception, uuid.uuid4(), days_ago))
    with connection.cursor(row_factory=dict_row) as cursor:
        profile = learning.tutor_profile(cursor, owner, {'2.5.1'})
    assert profile['misconceptions_seen'] == {'fixed': 1, 'still': 2}
    assert learning.misconception_seen(profile, 'still') == 2 and learning.misconception_seen(profile, 'old') == 0
    # The same rule as the student's "recurring difficulty" list.
    assert {item['id']: item['seen'] for item in profile['recurring']} == {'still': 2, 'fixed': 2}


def test_retries_duplicates_and_concurrent_turns(client):
    http, connection = client
    headers = user(http)
    client_id = uuid.uuid4()
    fake_provider().queue(ProviderTimeout())
    failed = turn(http, headers, 'I tried 5p = 1510', client_id=client_id)
    assert failed.status_code == 503
    saved = http.get('/api/v1/me/tutor-turns?topic_number=2', headers=headers).json()['turns'][0]
    assert saved['status'] == 'failed' and saved['can_retry'] and 'took too long' in saved['error_message']
    retried = turn(http, headers, 'I tried 5p = 1510', client_id=client_id)
    assert retried.status_code == 200 and retried.json()['id'] == saved['id']
    observers = calls(connection, 'observer')
    assert turn(http, headers, 'I tried 5p = 1510', client_id=client_id).json()['id'] == saved['id']
    assert calls(connection, 'observer') == observers

    connection.execute('''insert into math_mate.tutor_turns (session_id, user_id, client_message_id, intent, learner_message)
        select id, user_id, gen_random_uuid(), 'message', 'still thinking' from math_mate.tutor_sessions
        where user_id = %s''', (user_id(connection, headers),))
    assert turn(http, headers, 'another message').status_code == 409


def test_streamed_reply_arrives_in_events_and_is_saved(client):
    http, connection = client
    headers = user(http)
    with http.stream(
            'POST', f'/api/v1/me/question-parts/{PART}/tutor-turns',
            headers={**headers, 'Accept': 'text/event-stream'},
            json={'client_message_id': str(uuid.uuid4()), 'message': 'Help me start', 'intent': 'hint'}) as response:
        assert response.headers['content-type'].startswith('text/event-stream')
        body = ''.join(response.iter_text())
    events = [(block.split('\n')[0][7:], json.loads(block.split('\n')[1][6:])) for block in body.strip().split('\n\n')]
    kinds = [kind for kind, _ in events]
    assert kinds[0] == 'start' and kinds[-1] == 'done' and 'delta' in kinds
    streamed = ''.join(data['text'] for kind, data in events if kind == 'delta')
    assert events[-1][1]['tutor_message'] == streamed.strip()
    assert http.get('/api/v1/me/tutor-turns?topic_number=2', headers=headers).json()['turns'][0]['status'] == 'completed'


def test_unavailable_ai_graph_parts_and_stale_jobs(client, monkeypatch):
    http, connection = client
    headers = user(http)
    save(http, headers, PART, WRONG)
    monkeypatch.setenv('MATH_MATE_AI_PROVIDER', 'off')
    assert assess(http, headers, 1).status_code == 503
    assert turn(http, headers, 'hint please', 'hint').status_code == 503
    monkeypatch.setenv('MATH_MATE_AI_PROVIDER', 'fake')

    rows = connection.execute('''select p.id, q.question_data from math_mate.question_parts p
        join math_mate.questions q on q.id = p.question_id where p.active order by p.id''').fetchall()
    graph_part = next(part_id for part_id, question in rows if build_part_context(question, part_id).visual_response)
    save(http, headers, graph_part, 'my sketch')
    assert assess(http, headers, 1, graph_part).status_code == 422

    job = assess(http, headers, 1).json()
    connection.execute('''update math_mate.assessments set status = 'processing', result = null, marks_awarded = null,
        updated_at = now() - interval '10 minutes' where id = %s''', (job['id'],))
    stale = [item for item in assessments(http, headers) if item['id'] == job['id']][0]
    assert stale['status'] == 'failed' and stale['can_retry']
    assert assess(http, headers, 1).json()['id'] == job['id']
    assert [item for item in assessments(http, headers) if item['id'] == job['id']][0]['status'] == 'completed'


def test_queued_jobs_survive_a_burst_but_never_run_after_being_reported(client, monkeypatch):
    http, connection = client
    headers = user(http)
    save(http, headers, PART, WRONG)
    queued = []
    monkeypatch.setenv('MATH_MATE_ASSESSMENT_EXECUTION', 'celery')
    monkeypatch.setattr(task_queue, 'enqueue_assessment', lambda job_id: queued.append(str(job_id)))
    job = assess(http, headers, 1).json()
    assert job['status'] == 'pending' and queued == [job['id']]
    location = f"/api/v1/me/assessments/{job['id']}"

    # Waiting behind a class-sized burst is still a queued job, not a failure.
    connection.execute("update math_mate.assessments set updated_at = now() - interval '5 minutes' where id = %s",
                       (job['id'],))
    assert http.get(location, headers=headers).json()['status'] == 'pending'

    # Past the queue timeout the student is told it was interrupted, so a late
    # message must not spend a model call on it.
    connection.execute("update math_mate.assessments set updated_at = now() - interval '11 minutes' where id = %s",
                       (job['id'],))
    shown = http.get(location, headers=headers).json()
    assert shown['status'] == 'failed' and shown['can_retry']
    marker_calls = calls(connection, 'marker')
    assessment_service.run_assessment(job['id'])
    assert calls(connection, 'marker') == marker_calls

    # Checking again re-queues the same job, which then marks normally.
    again = assess(http, headers, 1).json()
    assert (again['id'], again['status'], queued) == (job['id'], 'pending', [job['id'], job['id']])
    assert assessment_service.run_assessment(again['id'])['status'] == 'completed'
    assert http.get(location, headers=headers).json()['outcome'] == 'marked'


def test_primary_photo_marks_once_and_unreadable_replacement_adds_no_evidence(client, visual_storage):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)
    rows = connection.execute('''select p.id, q.question_data from math_mate.question_parts p
        join math_mate.questions q on q.id = p.question_id
        where p.active and q.topic_code = '2' order by p.id''').fetchall()
    part_id, question = next((part_id, question) for part_id, question in rows
                             if build_part_context(question, part_id).visual_response)
    context = build_part_context(question, part_id)
    visual = {'version': 'visual-answer-v1', 'primary_source': 'photo', 'objects': []}
    saved = http.put(f'/api/v1/me/responses/{part_id}', headers=headers,
                     json={'typed_work': '', 'visual_answer': visual, 'expected_revision': 0})
    assert saved.status_code == 200
    stale = http.post(f'/api/v1/me/responses/{part_id}/attachments', headers=headers,
        data={'expected_revision': str(saved.json()['revision']), 'role': 'primary_visual', 'visual_source': 'canvas'},
        files={'image': ('old-canvas.png', visual_photo('black'), 'image/png')})
    assert stale.status_code == 200, stale.text
    mismatch = http.post(f'/api/v1/me/responses/{part_id}/assessments?wait=true', headers=headers,
                         json={'expected_revision': stale.json()['revision']})
    assert mismatch.status_code == 422

    uploaded = http.post(f'/api/v1/me/responses/{part_id}/attachments', headers=headers,
        data={'expected_revision': str(stale.json()['revision']), 'role': 'primary_visual', 'visual_source': 'photo'},
        files={'image': ('graph.png', visual_photo('white'), 'image/png')})
    assert uploaded.status_code == 200, uploaded.text
    assert uploaded.json()['attachments'][0]['visual_source'] == 'photo'

    decisions = [
        {'point_id': point.id, 'awarded': point.kind == 'visual_answer', 'reason': 'Visible in the primary image.',
         'evidence_refs': ['primary-image'], 'confidence': 'high'}
        for point in context.marking_points if point.id != 'P0'
    ]
    fake_provider().queue({'status': 'marked', 'what_i_read': 'A complete visual answer.',
                           'decisions': decisions, 'mistakes': [], 'feedback': 'Well done.', 'confidence': 'high'})
    marked = http.post(f'/api/v1/me/responses/{part_id}/assessments?wait=true', headers=headers,
                       json={'expected_revision': uploaded.json()['revision']})
    assert marked.status_code == 200, marked.text
    assert marked.json()['outcome'] == 'marked'
    assert marked.json()['marks_awarded'] == context.marks
    evidence_after_mark = connection.execute(
        'select count(*) from math_mate.learning_events where user_id = %s', (owner,)).fetchone()[0]
    assert evidence_after_mark > 0

    replacement = http.post(f'/api/v1/me/responses/{part_id}/attachments', headers=headers,
        data={'expected_revision': str(uploaded.json()['revision']), 'role': 'primary_visual', 'visual_source': 'photo'},
        files={'image': ('unclear.png', visual_photo('gray'), 'image/png')})
    assert replacement.status_code == 200, replacement.text
    fake_provider().queue({'status': 'unreadable', 'what_i_read': '', 'decisions': [], 'mistakes': [],
                           'feedback': '', 'confidence': 'low'})
    unreadable = http.post(f'/api/v1/me/responses/{part_id}/assessments?wait=true', headers=headers,
                           json={'expected_revision': replacement.json()['revision']})
    assert unreadable.status_code == 200, unreadable.text
    assert unreadable.json()['outcome'] == 'unreadable'
    assert unreadable.json()['marks_awarded'] is None
    assert 'Retake the photo' in unreadable.json()['feedback']
    assert connection.execute('select count(*) from math_mate.learning_events where user_id = %s',
                              (owner,)).fetchone()[0] == evidence_after_mark


def test_budget_reservations_block_before_any_request(client, monkeypatch):
    _, connection = client
    monkeypatch.setenv('MATH_MATE_AI_DAILY_BUDGET_USD', '1000')
    request = LLMRequest('smoke', [], 8, 'smoke-test')
    call_id = gateway.ledger.reserve(request, 'deepseek', 'deepseek-flash', Decimal('0.002'))
    gateway.ledger.settle(call_id, 'ok', None, Decimal('0.001'), 10)
    assert connection.execute('select status, cost_usd from math_mate.llm_calls where id = %s', (call_id,)).fetchone() == ('ok', Decimal('0.001000'))
    spent = connection.execute("select sum(cost_usd) from math_mate.llm_calls where created_at >= date_trunc('day', now(), 'UTC')").fetchone()[0]
    monkeypatch.setenv('MATH_MATE_AI_DAILY_BUDGET_USD', str(spent + Decimal('0.001')))
    with pytest.raises(BudgetExceeded):
        gateway.ledger.reserve(request, 'deepseek', 'deepseek-flash', Decimal('0.002'))
    assert connection.execute("select count(*) from math_mate.llm_calls where status = 'budget_blocked' and purpose = 'smoke'").fetchone()[0] >= 1


def test_waiting_request_returns_the_finished_assessment(client):
    http, connection = client
    headers = user(http)
    save(http, headers, PART, WRONG)
    marked = http.post(f'/api/v1/me/responses/{PART}/assessments?wait=true', headers=headers, json={'expected_revision': 1})
    assert marked.status_code == 200
    body = marked.json()
    assert (body['status'], body['marks_awarded'], body['attempt_number']) == ('completed', 0, 1)
    assert assessments(http, headers)[0] == body
    # Asking again returns the same finished job without marking it twice.
    before = calls(connection, 'marker')
    again = http.post(f'/api/v1/me/responses/{PART}/assessments?wait=true', headers=headers, json={'expected_revision': 1})
    assert again.status_code == 200 and again.json()['id'] == body['id'] and calls(connection, 'marker') == before


def decision_row(connection, turn_id):
    row = connection.execute('''select level, approach_default, approach_alternative, chosen, chance, data_source,
            policy_version, bandit_version, skill_category, mistake_type, mistake_index, assessment_id is not null,
            score, score_source, closed_at is not null
        from math_mate.tutor_bandit_decisions where turn_id = %s''', (turn_id,)).fetchone()
    if row is None:
        return None
    keys = ('level', 'default', 'alternative', 'chosen', 'chance', 'source', 'policy', 'bandit', 'skill',
            'mistake_type', 'mistake_index', 'has_assessment', 'score', 'score_source', 'closed')
    return dict(zip(keys, row))


def open_decisions(connection, owner):
    return connection.execute('''select count(*) from math_mate.tutor_bandit_decisions
        where user_id = %s and closed_at is null''', (owner,)).fetchone()[0]


def turn_policy(connection, turn_id):
    return connection.execute('select policy_version from math_mate.tutor_turns where id = %s', (turn_id,)).fetchone()[0]


def test_the_bandit_logs_scores_and_learns_from_its_choices(client, monkeypatch):
    http, connection = client
    monkeypatch.setenv('MATH_MATE_BANDIT', 'on')
    # Stored as real inside this rolled-back test, so the scoreboard read can be checked.
    monkeypatch.setattr(tutoring_service, 'data_source', lambda owner: 'real')
    boards, real_apply = [], bandit.apply
    monkeypatch.setattr(bandit, 'apply', lambda decision, state, board, rng=None:
                        boards.append(board) or real_apply(decision, state, board, rng))
    headers = user(http)
    owner = user_id(connection, headers)
    save(http, headers, PART, WRONG)
    assess(http, headers, 1)

    # First help through the Hint button at level 2: the bandit chooses between the two level 2 approaches.
    hint = turn(http, headers, 'Please give me one small hint.', 'hint').json()
    first = decision_row(connection, hint['id'])
    assert hint['teaching_move'] == first['chosen'] in ('formula_reminder', 'small_hint')
    assert {key: first[key] for key in ('level', 'default', 'alternative', 'source', 'policy', 'bandit', 'skill',
                                        'mistake_type', 'mistake_index', 'has_assessment', 'score', 'closed')} == {
        'level': 2, 'default': 'formula_reminder', 'alternative': 'small_hint', 'source': 'real',
        'policy': 'policy-v7-bandit', 'bandit': bandit.BANDIT_VERSION, 'skill': 'too_early',
        'mistake_type': 'method', 'mistake_index': 0, 'has_assessment': True, 'score': None, 'closed': False}
    assert Decimal('0.2') <= first['chance'] <= Decimal('0.8')
    assert turn_policy(connection, hint['id']) == 'policy-v7-bandit'

    # A wrong attempt scores that choice 0 and the next help (level 3) is a new open decision.
    wrong = turn(http, headers, 'I think p = 300').json()
    assert decision_row(connection, hint['id'])['score'] == 0 and decision_row(connection, hint['id'])['score_source'] == 'listener'
    second = decision_row(connection, wrong['id'])
    assert (second['level'], second['default'], second['alternative']) == (3, 'similar_example', 'explain_concept')
    assert wrong['teaching_move'] == second['chosen'] and open_decisions(connection, owner) == 1

    # A question waits: no score, no new decision. The scoreboard now holds the first, real result.
    question = turn(http, headers, 'Why does that work?').json()
    assert question['teaching_move'] == 'explain_concept' and decision_row(connection, question['id']) is None
    assert decision_row(connection, wrong['id'])['closed'] is False
    wins, losses = boards[-1][(2, first['chosen'])]
    assert losses >= 1

    # Checking the work before chatting again lets the Marker score the open decision.
    revision = save(http, headers, PART, RIGHT, 1).json()['revision']
    assert assess(http, headers, revision).status_code == 202
    settled = decision_row(connection, wrong['id'])
    assert (settled['score'], settled['score_source'], settled['closed']) == (1, 'marker', True)
    assert open_decisions(connection, owner) == 0


def test_with_the_bandit_off_nothing_is_logged_but_open_decisions_still_settle(client, monkeypatch):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)
    save(http, headers, PART, WRONG)
    assess(http, headers, 1)

    off = turn(http, headers, 'Please give me one small hint.', 'hint').json()
    assert (off['teaching_move'], decision_row(connection, off['id'])) == ('formula_reminder', None)
    assert turn_policy(connection, off['id']) == 'policy-v7'

    monkeypatch.setenv('MATH_MATE_BANDIT', 'on')
    on = turn(http, headers, 'I think p = 300').json()
    logged = decision_row(connection, on['id'])
    assert (logged['level'], logged['source'], logged['closed']) == (3, 'test', False)   # fake AI: test data

    # Switched off again: the rules decide, and the Hint press still scores the open choice 0.
    monkeypatch.delenv('MATH_MATE_BANDIT')
    again = turn(http, headers, 'Another hint please.', 'hint').json()
    assert again['teaching_move'] == 'worked_step' and decision_row(connection, again['id']) is None
    assert (decision_row(connection, on['id'])['score'], decision_row(connection, on['id'])['closed']) == (0, True)

    # On at level 4: the choice is between the worked step and the completion step.
    monkeypatch.setenv('MATH_MATE_BANDIT', 'on')
    stuck = turn(http, headers, 'I still get p = 300').json()
    top = decision_row(connection, stuck['id'])
    assert (top['level'], top['default'], top['alternative']) == (4, 'worked_step', 'completion_step')
    assert stuck['teaching_move'] == top['chosen']

    # Still wrong after checking: the Marker scores 0, and the new mistake starts a fresh ladder.
    revision = save(http, headers, PART, '5p + 600 = 910\n5p = 1510\np = 302', 1).json()['revision']
    assess(http, headers, revision)
    assert (decision_row(connection, stuck['id'])['score'], decision_row(connection, stuck['id'])['score_source']) == (0, 'marker')
    assert open_decisions(connection, owner) == 0


# Policy v7: the tutor speaks first after a checked attempt that lost marks.

def speak_first(http, headers, assessment_id):
    return turn(http, headers, 'ignored', 'auto', assessment_id)


def test_the_tutor_speaks_first_once_per_attempt_and_climbs_with_each_failed_check(client):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)
    save(http, headers, PART, WRONG)
    first = assess(http, headers, 1).json()
    assert first['guidance_due'] is False                       # nothing is marked yet
    assert assessments(http, headers)[0]['guidance_due'] is True
    composers, observers = calls(connection, 'composer'), calls(connection, 'observer')

    opened = speak_first(http, headers, first['id']).json()
    assert (opened['status'], opened['intent'], opened['teaching_move']) == ('completed', 'auto', 'formula_reminder')
    assert opened['learner_message'] == 'I checked my work.'    # the server's text, never the browser's
    # A second tab or a refresh gets the same reply without another model call.
    assert speak_first(http, headers, first['id']).json()['id'] == opened['id']
    assert (calls(connection, 'composer'), calls(connection, 'observer')) == (composers + 1, observers)

    moves, work, revision = [], WRONG, 1
    for line in ('p = 301', 'p = 300'):
        # now() stands still inside the test's one transaction; real turns are minutes apart.
        connection.execute("""update math_mate.tutor_turns set created_at = created_at - interval '1 minute'
            where user_id = %s""", (owner,))
        work += f'\n{line}'
        revision = save(http, headers, PART, work, revision).json()['revision']
        job = assess(http, headers, revision).json()
        moves.append(speak_first(http, headers, job['id']).json()['teaching_move'])
    rows = connection.execute('''select reason, assistance, policy_version from math_mate.tutor_turns
        where user_id = %s order by created_at, id''', (owner,)).fetchall()
    reasons = {(reason, assistance) for reason, assistance, _ in rows}
    assert reasons == {('check_first_help', 2), ('check_no_progress', 3), ('check_stuck', 3)}
    assert {version for _, _, version in rows} == {'policy-v7'}
    assert moves == ['similar_example', 'explain_concept']      # still stuck: a different approach, not the same again
    level, turn_count, shown = connection.execute('''select level, turn_count, solution_shown from math_mate.tutor_sessions
        where user_id = %s and state = 'active' ''', (owner,)).fetchone()
    assert (level, turn_count, shown) == (3, 0, False)          # speaking first never moves the turn cap closer

    # The first attempt stays independent evidence; attempts after the tutor spoke are assisted.
    independent = connection.execute('''select a.independent from math_mate.assessments a
        join math_mate.response_submissions s on s.id = a.submission_id
        join math_mate.student_responses r on r.id = s.response_id
        where r.user_id = %s order by s.response_revision''', (owner,)).fetchall()
    assert independent == [(True,), (False,), (False,)]


def test_better_marks_hold_the_level_when_the_tutor_speaks_first(client):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)
    save(http, headers, PART, WRONG)
    first = assess(http, headers, 1).json()
    speak_first(http, headers, first['id'])
    revision = save(http, headers, PART, WRONG + '\nagain', 1).json()['revision']
    second = assess(http, headers, revision).json()
    connection.execute('update math_mate.assessments set marks_awarded = 1 where id = %s', (second['id'],))
    assert speak_first(http, headers, second['id']).json()['status'] == 'completed'
    assert connection.execute('''select reason, assistance from math_mate.tutor_turns
        where client_message_id = %s''', (second['id'],)).fetchone() == ('check_improved', 2)
    assert connection.execute('''select level from math_mate.tutor_sessions
        where user_id = %s and state = 'active' ''', (owner,)).fetchone()[0] == 2


def test_speaking_first_is_refused_for_anything_but_the_latest_attempt_that_lost_marks(client, monkeypatch):
    http, connection = client
    headers = user(http)
    owner = user_id(connection, headers)

    def turns():
        return connection.execute('select count(*) from math_mate.tutor_turns where user_id = %s', (owner,)).fetchone()[0]

    save(http, headers, PART, WRONG)
    assert speak_first(http, headers, uuid.uuid4()).status_code == 409                # nothing checked
    assert connection.execute('select count(*) from math_mate.tutor_sessions where user_id = %s', (owner,)).fetchone()[0] == 0
    first = assess(http, headers, 1).json()
    assert speak_first(http, user(http), first['id']).status_code == 409              # another student's attempt

    monkeypatch.setenv('MATH_MATE_AUTO_GUIDANCE', 'off')
    assert assessments(http, headers)[0]['guidance_due'] is False
    assert speak_first(http, headers, first['id']).status_code == 409
    assert turn(http, headers, 'A hint please.', 'hint').json()['status'] == 'completed'   # asking still works
    monkeypatch.delenv('MATH_MATE_AUTO_GUIDANCE')

    revision = save(http, headers, PART, WRONG + '\nagain', 1).json()['revision']
    second = assess(http, headers, revision).json()
    assert speak_first(http, headers, first['id']).status_code == 409                 # an older attempt
    revision = save(http, headers, PART, RIGHT, revision).json()['revision']
    solved = assess(http, headers, revision).json()
    assert [item['guidance_due'] for item in assessments(http, headers) if item['id'] == solved['id']] == [False]
    assert speak_first(http, headers, solved['id']).status_code == 409                # full marks
    assert speak_first(http, headers, second['id']).status_code == 409
    assert turns() == 1                                                               # only the hint


def test_the_bandit_learns_from_the_tutors_opening_message(client, monkeypatch):
    http, connection = client
    monkeypatch.setenv('MATH_MATE_BANDIT', 'on')
    headers = user(http)
    save(http, headers, PART, WRONG)
    first = assess(http, headers, 1).json()
    opened = speak_first(http, headers, first['id']).json()
    logged = decision_row(connection, opened['id'])
    assert (logged['level'], logged['chosen'], logged['closed']) == (2, opened['teaching_move'], False)
    revision = save(http, headers, PART, RIGHT, 1).json()['revision']
    assess(http, headers, revision)
    settled = decision_row(connection, opened['id'])
    assert (settled['score'], settled['score_source'], settled['closed']) == (1, 'marker', True)
