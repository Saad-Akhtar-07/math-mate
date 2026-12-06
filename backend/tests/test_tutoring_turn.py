"""One tutor turn without a database: what the reply writer is shown when the tutor moves on."""

import json

import pytest

from backend.app.core.config import PROJECT_ROOT
from backend.app.services import tutoring
from backend.app.tutoring import composer, observer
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
