"""Tutor sessions and turns: Sense (Observer) -> Decide (policy, then bandit) -> Act (Composer).

No database connection is held during a model call: the turn is committed as
`processing`, the models run, and the result is committed in a new transaction.
Streaming is only a view of the turn: a worker thread finishes and saves the
turn even if the browser disconnects, and polling then shows the saved reply.

When the bandit is switched on, it may swap the rules' approach for the equal-help
alternative. Its scoreboard is read in the query that already gathers the turn's
context, and its decision is logged and the previous one settled in the statement
that already saves the reply, so the bandit adds no database round trip.
"""

import json
import logging
import queue
import threading
from dataclasses import dataclass, field
from decimal import Decimal

from fastapi import HTTPException
from fastapi.encoders import jsonable_encoder
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from ..ai.prompts import prompt
from ..ai.types import AIError, user_message
from ..core.config import ai_enabled, ai_settings, auto_guidance_enabled, bandit_settings
from ..db.connection import connect
from ..tutoring import bandit, composer, observer, policy
from ..tutoring.leak_guard import without_student_text
from ..tutoring.part_context import build_part_context
from . import learning

logger = logging.getLogger(__name__)
CARRIED_LEVEL_LIMIT = 3
# Stored as the student's side of an automatic turn. No digits: the leak guard trusts numbers the student wrote.
CHECK_MESSAGE = 'I checked my work.'


@dataclass
class TurnPlan:
    owner: object
    part_id: str
    turn: dict
    session: dict
    context: object
    mistake: dict | None
    next_mistake: dict | None
    mistakes_remaining: int
    recent: list
    learner_card: str
    typed_work: str
    mastery: float | None
    confidence: float
    misconception_seen: int
    bandit_on: bool = False
    board: dict = field(default_factory=dict)   # (level, approach) -> (wins, losses), real data only
    data_source: str = 'real'
    improved: bool = False      # automatic turns: this attempt earned more marks than the one before


def guidance_due(marks_awarded, marks_maximum):
    """Whether the tutor should speak first about a marked attempt."""
    return auto_guidance_enabled() and ai_enabled() and marks_awarded < marks_maximum


def policy_version():
    return bandit.POLICY_VERSION if bandit_settings().enabled else policy.POLICY_VERSION


def data_source(owner):
    """Fake-AI turns and listed team accounts are test data: logged, but never learned from."""
    if ai_settings().provider == 'fake' or str(owner).lower() in bandit_settings().test_user_ids:
        return 'test'
    return 'real'


def scoreboard(rows):
    return {(int(level), move): (float(wins), float(losses)) for level, move, wins, losses in rows or []}


def serialize_turn(row, part_id):
    failed = row['status'] == 'failed'
    return {
        'id': row['id'], 'client_message_id': row['client_message_id'], 'question_part_id': part_id,
        'intent': row['intent'], 'learner_message': row['learner_message'],
        'tutor_message': row.get('tutor_message'), 'teaching_move': row.get('teaching_move'),
        'status': row['status'], 'error_message': user_message(row['error_code']) if failed else None,
        'can_retry': failed and row['run_count'] < 2, 'created_at': row['created_at'],
    }


def sweep_stale_turns(cursor):
    cursor.execute('''update math_mate.tutor_turns set status = 'failed', error_code = 'interrupted', updated_at = now()
        where status = 'processing' and updated_at < now() - interval '2 minutes' ''')


def settle_by_marker(cursor, open_decision, mark_result):
    """The student checked their work before their next chat attempt: the Marker scores the open decision."""
    outcome = bandit.after_marking(open_decision.get('points_lost') or [], mark_result.awarded_point_ids,
                                   mark_result.full_marks)
    score = outcome.score if outcome.action == bandit.SCORE else None
    cursor.execute('''update math_mate.tutor_bandit_decisions set score = %(score)s,
            score_source = case when %(scored)s then 'marker' end, closed_at = now()
        where id = %(id)s and closed_at is null''',
        {'score': score, 'scored': score is not None, 'id': open_decision['id']})


def after_assessment(cursor, user_id, part_id, assessment_id, session, mark_result):
    """Advance or resolve the tutoring loop once a submission has been marked."""
    if session and session.get('open_decision'):
        settle_by_marker(cursor, session['open_decision'], mark_result)
    if mark_result.full_marks:
        if session:
            cursor.execute('''update math_mate.tutor_sessions set state = %s, current_assessment_id = %s,
                ended_at = now(), updated_at = now() where id = %s''',
                ('resolved_with_solution' if session['solution_shown'] else 'resolved', assessment_id, session['id']))
            learning.record_resolution(cursor, user_id, part_id, session['id'])
        return
    # New mistakes start a fresh ladder, but help already needed is carried over (capped below a worked step).
    cursor.execute('''insert into math_mate.tutor_sessions (user_id, question_part_id, current_assessment_id, policy_version)
        values (%s, %s, %s, %s)
        on conflict (user_id, question_part_id) where state = 'active' do update set
            current_assessment_id = excluded.current_assessment_id, mistake_index = 0,
            level = least(math_mate.tutor_sessions.level, %s), no_progress_streak = 0, updated_at = now()''',
        (user_id, part_id, assessment_id, policy_version(), CARRIED_LEVEL_LIMIT))


def _active_session(cursor, owner, part_id):
    cursor.execute('''select * from math_mate.tutor_sessions
        where user_id = %s and question_part_id = %s and state = 'active' for update''', (owner, part_id))
    session = cursor.fetchone()
    if session:
        return session
    cursor.execute('''insert into math_mate.tutor_sessions (user_id, question_part_id, policy_version)
        values (%s, %s, %s) on conflict (user_id, question_part_id) where state = 'active' do nothing
        returning *''', (owner, part_id, policy_version()))
    session = cursor.fetchone()
    if session:
        return session
    # Another request created it first.
    cursor.execute('''select * from math_mate.tutor_sessions
        where user_id = %s and question_part_id = %s and state = 'active' for update''', (owner, part_id))
    return cursor.fetchone()


def _ensure_idle(cursor, session_id, turn_id=None):
    cursor.execute('''select 1 from math_mate.tutor_turns where session_id = %s and status = 'processing'
        and id is distinct from %s''', (session_id, turn_id))
    if cursor.fetchone():
        raise HTTPException(409, 'The tutor is still answering your previous message.')


def _insert_turn(cursor, session, owner, body):
    # Insert only while no other reply is in progress; a reply stuck for over two
    # minutes counts as interrupted, as sweep_stale_turns would mark it.
    cursor.execute('''insert into math_mate.tutor_turns (session_id, user_id, client_message_id, intent, learner_message)
        select %s, %s, %s, %s, %s where not exists (select 1 from math_mate.tutor_turns
            where session_id = %s and status = 'processing' and updated_at >= now() - interval '2 minutes')
        returning *''', (session['id'], owner, body.client_message_id, body.intent, body.message, session['id']))
    turn = cursor.fetchone()
    if not turn:
        raise HTTPException(409, 'The tutor is still answering your previous message.')
    return turn


def _retry_turn(cursor, owner, part_id, body):
    """A repeated client message: returns (saved reply, None), or (turn, session) when a failed turn is claimed again."""
    sweep_stale_turns(cursor)
    cursor.execute('''select t.*, s.question_part_id from math_mate.tutor_turns t
        join math_mate.tutor_sessions s on s.id = t.session_id
        where t.user_id = %s and t.client_message_id = %s for update of t''', (owner, body.client_message_id))
    turn = cursor.fetchone()
    if turn['question_part_id'] != part_id:
        raise HTTPException(409, 'This message belongs to another question.')
    if turn['status'] == 'completed' or (turn['status'] == 'failed' and turn['run_count'] >= 2):
        return serialize_turn(turn, part_id), None
    if turn['status'] == 'processing':
        raise HTTPException(409, 'The tutor is still answering this message.')
    cursor.execute('select * from math_mate.tutor_sessions where id = %s for update', (turn['session_id'],))
    session = cursor.fetchone()
    _ensure_idle(cursor, session['id'], turn['id'])
    cursor.execute('''update math_mate.tutor_turns set status = 'processing', run_count = run_count + 1,
        error_code = null, updated_at = now() where id = %s returning *''', (turn['id'],))
    return cursor.fetchone(), session


def _check_guidance_due(cursor, session, assessment_id):
    """An automatic turn is only for this part's latest marked attempt, and only if it lost marks.

    The session belongs to this student and part, and points at the latest marked attempt.
    Raising rolls back, so a refused request leaves no session or turn behind.
    """
    if session['current_assessment_id'] == assessment_id:
        cursor.execute('select marks_awarded, marks_maximum from math_mate.assessments where id = %s', (assessment_id,))
        row = cursor.fetchone()
        if row and guidance_due(row['marks_awarded'], row['marks_maximum']):
            return
    raise HTTPException(409, 'There is no new marked attempt to talk about.')


def start_turn(part_id, body, owner):
    """Commit the turn as processing and gather its context. Returns a TurnPlan, or a finished turn on retry."""
    if not ai_enabled():
        raise HTTPException(503, 'The AI tutor is not available yet. Your work is saved.')
    # A mark may become visible while its slower memory projections finish.
    # Finalize (or wait for the worker finalizing) before the tutor reads them.
    from . import assessments
    assessments.ensure_part_finalized(owner, part_id)
    automatic = body.intent == 'auto'
    if automatic:
        body = body.model_copy(update={'message': CHECK_MESSAGE})
    with connect() as connection, connection.cursor(row_factory=dict_row) as cursor:
        # One round trip: the question, the saved draft and whether this message was sent before.
        cursor.execute('''select q.question_data,
                (select typed_work from math_mate.student_responses
                    where user_id = %(owner)s and question_part_id = %(part)s) as typed_work,
                exists(select 1 from math_mate.tutor_turns
                    where user_id = %(owner)s and client_message_id = %(message)s) as seen
            from math_mate.questions q join math_mate.question_parts p on p.question_id = q.id
            where p.id = %(part)s and p.active''', {'owner': owner, 'part': part_id, 'message': body.client_message_id})
        row = cursor.fetchone()
        try:
            context = build_part_context(row['question_data'], part_id) if row else None
        except KeyError:
            context = None
        if not context:
            raise HTTPException(404, 'Question part not found or retired')
        if row['seen']:
            turn, session = _retry_turn(cursor, owner, part_id, body)
            if session is None:
                return turn
        else:
            session = _active_session(cursor, owner, part_id)
            if automatic:
                _check_guidance_due(cursor, session, body.client_message_id)
            turn = _insert_turn(cursor, session, owner, body)

        bandit_on = bandit_settings().enabled
        # The bandit's scoreboard rides along in the same round trip: scored real rows of this bandit version.
        cursor.execute('''select (select result -> 'mistakes' from math_mate.assessments where id = %(assessment)s) as mistakes,
            (select coalesce(jsonb_agg(recent order by recent.created_at), '[]') from (
                select learner_message, tutor_message, teaching_move, created_at from math_mate.tutor_turns
                where session_id = %(session)s and status = 'completed' order by created_at desc limit 6) recent) as recent,
            (select coalesce(jsonb_agg(jsonb_build_array(board.level, board.chosen, board.wins, board.losses)), '[]') from (
                select level, chosen, sum(score) as wins, sum(1 - score) as losses
                from math_mate.tutor_bandit_decisions
                where %(bandit_on)s and bandit_version = %(bandit_version)s and data_source = 'real'
                    and score is not null
                group by level, chosen) board) as board,
            -- Automatic turns only: did this attempt earn more marks than the marked attempt before it?
            coalesce((select a.marks_awarded > (select earlier.marks_awarded from math_mate.assessments earlier
                    join math_mate.response_submissions before on before.id = earlier.submission_id
                    where before.response_id = s.response_id and before.response_revision < s.response_revision
                        and earlier.status = 'completed'
                    order by before.response_revision desc, earlier.created_at desc limit 1)
                from math_mate.assessments a join math_mate.response_submissions s on s.id = a.submission_id
                where %(automatic)s and a.id = %(assessment)s), false) as improved''',
            {'assessment': session['current_assessment_id'], 'session': session['id'],
             'automatic': automatic, 'bandit_on': bandit_on, 'bandit_version': bandit.BANDIT_VERSION})
        history = cursor.fetchone()
        mistakes = history['mistakes'] or []
        index = session['mistake_index']
        mistake = mistakes[index] if index < len(mistakes) else None
        profile = learning.tutor_profile(cursor, owner, {*context.candidate_outcomes, *context.primary_outcomes})
        focus = mistake['outcome_code'] if mistake else (context.primary_outcomes[0] if context.primary_outcomes else None)
        mastery, confidence = learning.outcome_state(profile, focus)
        plan = TurnPlan(
            owner=owner, part_id=part_id, turn=turn, session=session, context=context, mistake=mistake,
            next_mistake=mistakes[index + 1] if index + 1 < len(mistakes) else None,
            mistakes_remaining=max(0, len(mistakes) - index - 1), recent=history['recent'],
            learner_card=learning.learner_card(profile, context),
            typed_work=row['typed_work'] or '', mastery=mastery, confidence=confidence,
            misconception_seen=learning.misconception_seen(profile, (mistake or {}).get('misconception_id')),
            bandit_on=bandit_on, board=scoreboard(history['board']), data_source=data_source(owner),
            improved=history['improved'],
        )
    return plan


def reply_mistake(plan, decision):
    """The mistake the reply is about: when the tutor moves on, the next one, not the step just fixed."""
    if decision.next_mistake and plan.next_mistake:
        return plan.next_mistake
    return plan.mistake


def produce(plan, emit):
    """Run Sense -> Decide -> Act for one turn, emitting (kind, data) events. Always ends with done or error."""
    turn, context, mistake = plan.turn, plan.context, plan.mistake
    try:
        observation = None
        if turn['intent'] == 'message':
            observation = observer.observe(context, mistake, plan.recent, turn['learner_message'], plan.owner, turn['id'])
        state = policy.TutorState(
            intent=turn['intent'], observation=observation,
            mistake_type=(mistake or {}).get('type'), misconception_seen=plan.misconception_seen,
            mastery=plan.mastery, confidence=plan.confidence, level=plan.session['level'],
            no_progress_streak=plan.session['no_progress_streak'], turn_count=plan.session['turn_count'],
            mistakes_remaining=plan.mistakes_remaining,
            last_move=plan.recent[-1]['teaching_move'] if plan.recent else None,
            improved=plan.improved,
        )
        decision, choice = policy.decide(state), None
        if plan.bandit_on:
            # The rules chose the level; the bandit may only swap in the equal-help alternative.
            decision, choice = bandit.apply(decision, state, plan.board)
        # This turn settles the session's open bandit decision, even when the bandit is now off.
        outcome = bandit.after_turn(turn['intent'], observation)
        emit('start', serialize_turn({**turn, 'teaching_move': decision.move}, plan.part_id))
        mistake = reply_mistake(plan, decision)
        if composer.needs_model(decision.move):
            # Values the student has already written may be confirmed; anything else is protected.
            tokens = without_student_text(context.final_answer_tokens, plan.typed_work, turn['learner_message'],
                                          *(item['learner_message'] for item in plan.recent))
            messages = composer.build_messages(context, decision, mistake, plan.learner_card, plan.typed_work,
                                               plan.recent, turn['learner_message'])
            text = ''
            for kind, value in composer.stream_reply(context, decision, messages, tokens, plan.owner, turn['id']):
                if kind == 'delta':
                    text += value
                    emit('delta', {'text': value})
                elif kind == 'reset':
                    text = ''
                    emit('reset', {})
                else:
                    text = composer.fallback_text(decision, context, mistake)
                    emit('delta', {'text': text})
        else:
            text = composer.template_text(decision)
            emit('delta', {'text': text})
        emit('done', finish_turn(plan, state, decision, observation, text.strip(), choice, outcome))
    except AIError as error:
        emit('error', fail_turn(plan, error.code))
    except Exception:
        logger.exception('Tutor turn failed')
        emit('error', fail_turn(plan, 'internal'))


def bandit_values(plan, state, choice, outcome):
    """Statement parameters for settling the open bandit decision and logging this turn's choice."""
    score = outcome.score if outcome.action == bandit.SCORE else None
    values = {
        # A new choice also closes any decision still open, so a session never has two.
        'settle': outcome.action in (bandit.SCORE, bandit.CLOSE) or choice is not None,
        'score': score, 'scored': score is not None, 'decided': choice is not None,
        'owner': plan.owner, 'bandit_version': bandit.BANDIT_VERSION, 'source': plan.data_source,
        'assessment': None, 'mistake_index': None, 'mistake_type': None, 'skill': None, 'choice_level': None,
        'default': None, 'alternative': None, 'chosen': None, 'chance': None,
    }
    if choice:
        values.update({
            'skill': policy.skill(state) or 'too_early', 'choice_level': choice.level,
            'default': choice.approaches[0], 'alternative': choice.approaches[1], 'chosen': choice.move,
            'chance': Decimal(str(choice.chance)),
        })
        if plan.mistake:
            values.update({'assessment': plan.session['current_assessment_id'],
                           'mistake_index': plan.session['mistake_index'], 'mistake_type': plan.mistake.get('type')})
    return values


def finish_turn(plan, state, decision, observation, text, choice=None, outcome=None):
    # One statement updates the session, settles the open bandit decision, logs this turn's bandit
    # choice and saves the reply atomically.
    outcome = outcome or bandit.Outcome(bandit.WAIT)
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('''with session as (update math_mate.tutor_sessions set level = %(level)s,
                max_assistance = greatest(max_assistance, %(assistance)s),
                no_progress_streak = case when %(reset)s then 0 else no_progress_streak + %(increase)s end,
                turn_count = turn_count + %(counted)s, mistake_index = mistake_index + %(next)s,
                solution_shown = solution_shown or %(solution)s, policy_version = %(policy)s, updated_at = now()
                where id = %(session)s),
            settled as (update math_mate.tutor_bandit_decisions set score = %(score)s,
                    score_source = case when %(scored)s then 'listener' end, closed_at = now()
                where session_id = %(session)s and closed_at is null and %(settle)s returning id),
            -- Reading "settled" first closes the open decision before the new one is logged (one open per session).
            decided as (insert into math_mate.tutor_bandit_decisions (turn_id, session_id, user_id, assessment_id,
                    mistake_index, mistake_type, skill_category, level, approach_default, approach_alternative,
                    chosen, chance, bandit_version, policy_version, data_source)
                select %(turn)s::uuid, %(session)s::uuid, %(owner)s::uuid, %(assessment)s::uuid,
                    %(mistake_index)s::smallint, %(mistake_type)s::text, %(skill)s::text, %(choice_level)s::smallint,
                    %(default)s::text, %(alternative)s::text, %(chosen)s::text, %(chance)s::numeric,
                    %(bandit_version)s::text, %(policy)s::text, %(source)s::text
                where %(decided)s and (select count(*) from settled) >= 0)
            update math_mate.tutor_turns set status = 'completed', observation = %(observation)s,
                decision_state = %(state)s, teaching_move = %(move)s, assistance = %(assistance)s, reason = %(reason)s,
                tutor_message = %(text)s, error_code = null, policy_version = %(policy)s, prompt_version = %(prompt)s,
                completed_at = now(), updated_at = now()
            where id = %(turn)s returning *''', {
                'level': decision.level, 'assistance': decision.assistance, 'reset': decision.streak == 'reset',
                'increase': int(decision.streak == 'increase'), 'next': int(decision.next_mistake),
                'solution': decision.move == 'full_solution',
                # Speaking first must not bring the turn cap, and so the full solution, any closer.
                'counted': int(plan.turn['intent'] != 'auto'),
                'policy': bandit.POLICY_VERSION if plan.bandit_on else policy.POLICY_VERSION,
                'session': plan.session['id'], 'turn': plan.turn['id'],
                'observation': Jsonb(observation.model_dump()) if observation else None,
                'state': Jsonb(state.snapshot()), 'move': decision.move, 'reason': decision.reason,
                'text': text[:2000] or composer.fallback_text(decision, plan.context, reply_mistake(plan, decision)),
                'prompt': prompt('composer').version if composer.needs_model(decision.move) else None,
                **bandit_values(plan, state, choice, outcome)})
        return serialize_turn(cursor.fetchone(), plan.part_id)


def fail_turn(plan, code):
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('''update math_mate.tutor_turns set status = 'failed', error_code = %s, tutor_message = null,
            teaching_move = null, updated_at = now() where id = %s returning *''', (code, plan.turn['id']))
        return serialize_turn(cursor.fetchone(), plan.part_id)


def sse(kind, data):
    return f'event: {kind}\ndata: {json.dumps(jsonable_encoder(data))}\n\n'


def stream_turn(plan):
    events = queue.Queue()
    threading.Thread(target=produce, args=(plan, lambda kind, data: events.put((kind, data))), daemon=True).start()
    while True:
        try:
            kind, data = events.get(timeout=150)
        except queue.Empty:
            yield sse('error', {'error_message': user_message('interrupted')})
            return
        yield sse(kind, data)
        if kind in ('done', 'error'):
            return


def complete_turn(plan):
    """Non-streaming path: run the turn and return the saved reply."""
    result = {}
    produce(plan, lambda kind, data: result.update({kind: data}))
    if 'error' in result:
        raise HTTPException(503, result['error']['error_message'])
    return result['done']


def list_turns(owner, topic_number):
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('''select t.*, s.question_part_id,
                case when t.status = 'processing' and t.updated_at < now() - interval '2 minutes'
                    then 'failed' else t.status end as effective_status,
                case when t.status = 'processing' and t.updated_at < now() - interval '2 minutes'
                    then 'interrupted' else t.error_code end as effective_error_code
            from math_mate.tutor_turns t
            join math_mate.tutor_sessions s on s.id = t.session_id
            join math_mate.question_parts p on p.id = s.question_part_id
            join math_mate.questions q on q.id = p.question_id
            where t.user_id = %s and q.topic_code = %s order by t.created_at desc, t.id desc limit 250''',
            (owner, topic_number))
        rows = cursor.fetchall()
    rows.reverse()
    for row in rows:
        row['status'] = row.pop('effective_status')
        row['error_code'] = row.pop('effective_error_code')
    return {'turns': [serialize_turn(row, row['question_part_id']) for row in rows]}
