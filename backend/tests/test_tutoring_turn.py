"""One tutor turn without a database: what the reply writer is shown, and what the bandit hands to the save step."""

import json
from dataclasses import replace
from decimal import Decimal

import pytest

from backend.app.core.config import PROJECT_ROOT
from backend.app.services import tutoring
from backend.app.tutoring import bandit, composer, observer, policy
from backend.app.tutoring.part_context import build_part_context
from backend.app.tutoring.schemas import Observation

FIXED = {'student_step': '5p = 1510', 'description': 'Added 600 instead of subtracting.', 'type': 'calculation',
         'outcome_code': '2.5.2', 'misconception_id': None, 'points_lost': ['P3']}
NEXT = {'student_step': 'p = 302', 'description': 'Divided by the wrong number.', 'type': 'method',
        'outcome_code': '2.5.2', 'misconception_id': None, 'points_lost': ['P4']}


@pytest.fixture
def context():
    question = json.loads((PROJECT_ROOT / 'data/topic-2-algebra-and-graphs/4024_s23_22_algebra_and_graphs.json').read_text(encoding='utf-8'))['questions'][0]
    return build_part_context(question, '4024-s23-22-q2-a')


def plan(context, next_mistake):
    return tutoring.TurnPlan(
        owner='learner', part_id='4024-s23-22-q2-a',
        turn={'id': 'turn', 'intent': 'message', 'learner_message': 'I fixed it: 5p = 310', 'client_message_id': 'm',
              'status': 'processing', 'run_count': 1, 'created_at': None, 'error_code': None},
        session={'level': 2, 'no_progress_streak': 1, 'turn_count': 3}, context=context,
        mistake=FIXED, next_mistake=next_mistake, mistakes_remaining=1 if next_mistake else 0,
        recent=[], learner_card='', typed_work='5p = 310', mastery=None, confidence=0.0, misconception_seen=0)


@pytest.fixture
def run(monkeypatch):
    shown, saved = [], []
    monkeypatch.setattr(observer, 'observe', lambda *args: Observation(intent='attempt', attempt_result='correct'))

    def reply(context, decision, messages, tokens, *args):
        shown.append(messages[1]['content'])
        yield 'delta', 'Well done. Now look at your next line.'

    monkeypatch.setattr(composer, 'stream_reply', reply)
    monkeypatch.setattr(tutoring, 'finish_turn', lambda plan, state, decision, *args: saved.append(decision) or {})

    def go(turn_plan):
        tutoring.produce(turn_plan, lambda kind, data: None)
        return shown, saved
    return go


def test_moving_on_shows_the_writer_the_next_mistake(context, run):
    shown, saved = run(plan(context, NEXT))
    assert saved[0].reason == 'step_fixed_next_mistake'
    assert 'p = 302' in shown[0] and '5p = 1510' not in shown[0]
    assert composer.NEXT_MISTAKE_NOTE in shown[0]


def test_the_last_fixed_step_needs_no_writer(context, run):
    shown, saved = run(plan(context, None))
    assert saved[0].move == 'invite_resubmit' and shown == []


def test_speaking_first_needs_no_listener(context, run, monkeypatch):
    def unexpected(*args):
        raise AssertionError('There is no student message to classify')
    monkeypatch.setattr(observer, 'observe', unexpected)
    turn_plan = plan(context, None)
    turn_plan.turn.update(intent='auto', learner_message=tutoring.CHECK_MESSAGE)
    turn_plan.session.update(level=0)
    shown, saved = run(turn_plan)
    assert (saved[0].level, saved[0].reason) == (2, 'check_first_help')
    assert '5p = 1510' in shown[0] and composer.CHECK_NOTE in shown[0]


def test_the_stored_check_message_cannot_unlock_a_number():
    # The leak guard allows numbers the student wrote, so this text must contain none.
    assert not any(character.isdigit() for character in tutoring.CHECK_MESSAGE)


def test_guidance_is_due_only_for_lost_marks_with_the_tutor_and_the_switch_on(monkeypatch):
    assert tutoring.guidance_due(0, 1) and tutoring.guidance_due(2, 3)
    assert not tutoring.guidance_due(3, 3)
    monkeypatch.setenv('MATH_MATE_AUTO_GUIDANCE', 'off')
    assert not tutoring.guidance_due(0, 1)
    monkeypatch.setenv('MATH_MATE_AUTO_GUIDANCE', 'on')
    monkeypatch.setenv('MATH_MATE_AI_PROVIDER', 'off')
    assert not tutoring.guidance_due(0, 1)


# The bandit inside one turn

class FixedDraw:
    def __init__(self, value):
        self.value = value

    def random(self):
        return self.value


SESSION = {'level': 1, 'no_progress_streak': 0, 'turn_count': 2, 'current_assessment_id': 'assessment',
           'mistake_index': 0}
FAVOUR_REMINDER = {(2, 'formula_reminder'): (300.0, 0.0), (2, 'small_hint'): (0.0, 300.0)}


@pytest.fixture
def saved_turn(monkeypatch):
    saved = []
    monkeypatch.setattr(observer, 'observe', lambda *args: Observation(intent='attempt', attempt_result='incorrect'))
    monkeypatch.setattr(composer, 'stream_reply', lambda *args: iter([('delta', 'Check the sign.')]))
    monkeypatch.setattr(tutoring, 'finish_turn', lambda *args: saved.append(args) or {})
    monkeypatch.setattr(bandit, '_random', FixedDraw(0.0))
    return saved


def test_with_the_bandit_on_it_swaps_only_the_approach(context, saved_turn):
    turn_plan = replace(plan(context, None), session=SESSION, bandit_on=True, board=FAVOUR_REMINDER)
    tutoring.produce(turn_plan, lambda kind, data: None)
    _, state, decision, _, _, choice, outcome = saved_turn[0]
    rules = policy.decide(state)
    assert (rules.move, rules.level, rules.reason) == ('small_hint', 2, 'no_progress')
    assert decision == replace(rules, move='formula_reminder')
    assert choice == bandit.Choice(2, ('small_hint', 'formula_reminder'), 'formula_reminder', 0.8)
    assert outcome == bandit.Outcome(bandit.SCORE, 0.0)      # the incorrect attempt scores the previous choice


def test_with_the_bandit_off_the_rules_decide_but_the_open_decision_is_still_settled(context, saved_turn):
    turn_plan = replace(plan(context, None), session=SESSION, bandit_on=False, board=FAVOUR_REMINDER)
    tutoring.produce(turn_plan, lambda kind, data: None)
    _, _, decision, _, _, choice, outcome = saved_turn[0]
    assert (decision.move, choice, outcome) == ('small_hint', None, bandit.Outcome(bandit.SCORE, 0.0))


def test_the_saved_bandit_values():
    turn_plan = replace(plan(None, None), session=SESSION, bandit_on=True, data_source='real')
    state = policy.TutorState(intent='message', mistake_type='calculation', mastery=0.3, confidence=0.6)
    choice = bandit.Choice(2, ('small_hint', 'formula_reminder'), 'small_hint', 0.2)
    values = tutoring.bandit_values(turn_plan, state, choice, bandit.Outcome(bandit.SCORE, 0.5))
    assert values['settle'] and values['decided'] and values['scored'] and values['score'] == 0.5
    assert (values['assessment'], values['mistake_index'], values['mistake_type'], values['skill']) == \
        ('assessment', 0, 'calculation', 'weak')
    assert (values['default'], values['alternative'], values['chosen'], values['chance']) == \
        ('small_hint', 'formula_reminder', 'small_hint', Decimal('0.2'))
    assert values['source'] == 'real' and values['bandit_version'] == bandit.BANDIT_VERSION

    waiting = tutoring.bandit_values(turn_plan, state, None, bandit.Outcome(bandit.WAIT))
    assert not waiting['settle'] and not waiting['decided']
    closed = tutoring.bandit_values(turn_plan, state, None, bandit.Outcome(bandit.CLOSE))
    assert closed['settle'] and not closed['scored'] and closed['score'] is None
    # A new choice always closes a decision that is still open, even after a turn that would wait.
    assert tutoring.bandit_values(turn_plan, state, choice, bandit.Outcome(bandit.WAIT))['settle']
    # Help before any Marker result is not tied to a mistake.
    no_mistake = tutoring.bandit_values(replace(turn_plan, mistake=None), state, choice, bandit.Outcome(bandit.WAIT))
    assert (no_mistake['assessment'], no_mistake['mistake_index'], no_mistake['skill']) == (None, None, 'weak')
    unknown = policy.TutorState(intent='message', mistake_type='calculation')
    assert tutoring.bandit_values(turn_plan, unknown, choice, bandit.Outcome(bandit.WAIT))['skill'] == 'too_early'


def test_the_switch_and_test_traffic(monkeypatch):
    assert tutoring.policy_version() == policy.POLICY_VERSION == 'policy-v7'
    monkeypatch.setenv('MATH_MATE_BANDIT', 'on')
    assert tutoring.policy_version() == bandit.POLICY_VERSION == 'policy-v7-bandit'
    assert tutoring.data_source('any-user') == 'test'          # the fake AI is never real data
    monkeypatch.setenv('MATH_MATE_AI_PROVIDER', 'deepseek')
    monkeypatch.setenv('MATH_MATE_BANDIT_TEST_USERS', 'AAAA-1, bbbb-2')
    assert tutoring.data_source('aaaa-1') == 'test' and tutoring.data_source('bbbb-2') == 'test'
    assert tutoring.data_source('cccc-3') == 'real'
