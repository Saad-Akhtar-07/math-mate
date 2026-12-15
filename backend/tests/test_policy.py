"""Policy rule table: one check per rule, the escalation ladder and scripted students."""

from dataclasses import replace
from itertools import product

import pytest

from backend.app.tutoring.policy import AUTO_LEVEL_LIMIT, TURN_CAP, TutorState, decide, move_for, start_level
from backend.app.tutoring.schemas import Observation


def seen(intent='attempt', result='incorrect', affect='neutral'):
    return Observation(intent=intent, attempt_result=result, affect=affect)


def state(**overrides):
    return TutorState(**{'intent': 'message', 'observation': seen(), 'mistake_type': 'method', **overrides})


WEAK = {'mastery': 0.3, 'confidence': 0.6}
DEVELOPING = {'mastery': 0.6, 'confidence': 0.6}
STRONG = {'mastery': 0.8, 'confidence': 0.6}
TOO_EARLY = {'mastery': 0.3, 'confidence': 0.33}


@pytest.mark.parametrize(('overrides', 'move', 'level', 'reason'), [
    ({'turn_count': TURN_CAP}, 'full_solution', 5, 'turn_cap'),
    ({'level': 5}, 'invite_resubmit', 5, 'solution_shown_redo'),
    ({'observation': seen('off_topic', 'none'), 'level': 2}, 'redirect', 2, 'off_topic'),
    ({'observation': seen(result='correct'), 'level': 2, 'mistakes_remaining': 1}, 'ask_question', 0, 'step_fixed_next_mistake'),
    ({'observation': seen(result='correct'), 'level': 2}, 'invite_resubmit', 2, 'step_fixed'),
    ({'intent': 'show_step', 'observation': None}, 'worked_step', 4, 'requested_step'),
    ({'intent': 'explain', 'observation': None, 'level': 1}, 'explain_concept', 3, 'requested_explanation'),
    ({'intent': 'explain', 'observation': None, 'level': 4}, 'explain_concept', 4, 'requested_explanation'),
    ({'observation': seen('asks_for_answer', 'none'), 'level': 4}, 'full_solution', 5, 'answer_requested_after_support'),
    ({'observation': seen('asks_for_answer', 'none'), 'level': 1, 'no_progress_streak': 2}, 'formula_reminder', 2, 'answer_requested_escalate'),
    ({'observation': seen('asks_for_answer', 'none'), 'level': 1}, 'formula_reminder', 2, 'answer_requested_escalate'),
    ({'observation': seen('question', 'none'), 'level': 2}, 'formula_reminder', 2, 'student_question'),
    ({'observation': seen('affirmation', 'none'), 'level': 2}, 'encourage', 2, 'acknowledged'),
])
def test_rules_in_order(overrides, move, level, reason):
    decision = decide(state(**overrides))
    assert (decision.move, decision.level, decision.reason) == (move, level, reason)


@pytest.mark.parametrize(('overrides', 'level'), [
    ({}, 2),
    ({'mistake_type': 'calculation', **STRONG}, 1),
    ({'mistake_type': 'calculation', 'mastery': 0.8, 'confidence': 0.2}, 2),
    ({'mistake_type': 'calculation', 'mastery': 0.72, 'confidence': 0.6}, 2),   # developing, as the student's pages show
    ({'mistake_type': 'notation', **STRONG}, 1),
    ({'misconception_seen': 2}, 3),
    ({'mistake_type': 'conceptual', **WEAK}, 3),
    ({'mistake_type': 'conceptual', 'mastery': 0.45, 'confidence': 0.6}, 3),  # weak below 0.5, as the student's pages show
    ({'mistake_type': 'method', **WEAK}, 3),
    ({'mistake_type': 'conceptual', 'mastery': 0.33, 'confidence': 0.33}, 2),
    ({'mistake_type': 'conceptual', **STRONG}, 2),
    ({'mistake_type': 'reading'}, 1),
    ({'mistake_type': 'reading', **WEAK}, 1),
    ({'mistake_type': 'reading', 'misconception_seen': 2}, 3),
    ({'mistake_type': None}, 2),
    ({'observation': seen(affect='frustrated')}, 3),
    ({'observation': seen(affect='confused')}, 2),
])
def test_first_help_level_adapts_to_the_learner(overrides, level):
    decision = decide(state(**overrides))
    assert decision.level == level and decision.reason == 'first_help'


def test_the_hint_button_starts_with_a_small_hint():
    decision = decide(state(intent='hint', observation=None, misconception_seen=3))
    assert (decision.move, decision.level) == ('formula_reminder', 2)


def test_repeated_failure_escalates_but_never_reveals_the_answer_by_hint():
    levels, current = [], 0
    for _ in range(5):
        decision = decide(state(level=current, intent='hint', observation=None))
        levels.append((decision.move, decision.level))
        current = decision.level
    assert levels == [('formula_reminder', 2), ('similar_example', 3), ('worked_step', 4),
                      ('worked_step', 4), ('worked_step', 4)]


def test_partial_progress_keeps_the_level_and_changes_the_move():
    decision = decide(state(level=2, observation=seen(result='partial'), last_move='formula_reminder'))
    assert (decision.move, decision.level, decision.streak) == ('small_hint', 2, 'reset')


@pytest.mark.parametrize(('known', 'first', 'second'), [
    (TOO_EARLY, 'similar_example', 'explain_concept'),
    (WEAK, 'similar_example', 'explain_concept'),
    (DEVELOPING, 'explain_concept', 'similar_example'),
    (STRONG, 'explain_concept', 'similar_example'),
])
def test_level_three_gives_examples_to_beginners_and_explanations_to_stronger_students(known, first, second):
    for mistake_type in ('conceptual', 'calculation'):
        assert decide(state(level=2, mistake_type=mistake_type, **known)).move == first
        partial = state(level=3, mistake_type=mistake_type, observation=seen(result='partial'), last_move=first, **known)
        assert decide(partial).move == second


def test_frustration_after_first_help_adds_warmth_but_no_extra_level():
    decision = decide(state(level=1, observation=seen(affect='frustrated')))
    assert (decision.level, decision.tone) == (2, 'warm')
    decision = decide(state(level=2, observation=seen(result='partial', affect='frustrated'), last_move='formula_reminder'))
    assert (decision.level, decision.tone) == (2, 'warm')


def test_confusion_changes_only_the_tone():
    assert (decide(state(observation=seen(affect='confused'))).tone, decide(state()).tone) == ('warm', 'neutral')
    assert decide(state(level=2, observation=seen(affect='confused'))).level == 3


@pytest.mark.parametrize(('overrides', 'move', 'level'), [
    ({}, 'formula_reminder', 2),                                          # no help yet: the start level
    ({'mistake_type': 'reading'}, 'ask_question', 1),
    ({'mistake_type': 'conceptual', **WEAK}, 'explain_concept', 3),       # start level 3: answered with an explanation
    ({'misconception_seen': 2}, 'explain_concept', 3),
    ({'observation': seen('question', 'none', 'frustrated')}, 'explain_concept', 3),
    ({'level': 1, 'mistake_type': 'calculation', **STRONG}, 'ask_question', 1),
    ({'level': 3}, 'explain_concept', 3),
    ({'level': 4}, 'explain_concept', 4),                                 # never more help than the level reached
])
def test_a_question_is_answered_at_the_ladder_level_and_never_climbs_it(overrides, move, level):
    decision = decide(state(**{'observation': seen('question', 'none'), **overrides}))
    assert (decision.move, decision.level, decision.reason, decision.streak) == (move, level, 'student_question', 'keep')


def test_the_explain_button_puts_the_ladder_at_the_explanation_level():
    for current in (0, 1, 2, 3):
        assert decide(state(intent='explain', observation=None, level=current)).level == 3
    assert decide(state(intent='explain', observation=None, level=4)).level == 4


# The help meter shows the most help given on the question (MOVE_ASSISTANCE in frontend/src/utils/workspace.js).
# Within one mistake it must always equal the ladder level the policy is at, and the ladder must never go down.
TURNS = {
    'hint': ('hint', None), 'explain': ('explain', None), 'show_step': ('show_step', None),
    'wrong': ('message', seen()), 'partial': ('message', seen(result='partial')),
    'no_attempt': ('message', seen(result='none')), 'frustrated': ('message', seen(affect='frustrated')),
    'question': ('message', seen('question', 'none')), 'confused_question': ('message', seen('question', 'none', 'confused')),
    'answer_please': ('message', seen('asks_for_answer', 'none')), 'ok': ('message', seen('affirmation', 'none')),
    'off_topic': ('message', seen('off_topic', 'none')), 'fixed': ('message', seen(result='correct')),
}
LEARNERS = [{}, {'mistake_type': 'conceptual', **WEAK}, {'mistake_type': 'calculation', **STRONG},
            {'mistake_type': 'reading'}, {'misconception_seen': 2}, {'mistake_type': 'notation', **DEVELOPING}]


@pytest.mark.parametrize('learner', LEARNERS)
def test_the_help_meter_always_matches_the_ladder_and_the_ladder_never_drops(learner):
    for script in product(TURNS, repeat=4):
        current, meter = state(**learner), 0
        for name in script:
            intent, observation = TURNS[name]
            current = replace(current, intent=intent, observation=observation)
            decision = decide(current)
            assert decision.level >= current.level, (script, name, decision)
            meter = max(meter, decision.assistance)
            current = replace(current, level=decision.level, turn_count=current.turn_count + 1, last_move=decision.move)
            assert meter == current.level, (script, name, decision)


def test_snapshot_is_json_ready():
    assert decide(state()).assistance == 2
    assert state().snapshot()['observation']['intent'] == 'attempt'


# Scripted students: each message goes through decide(), then the session is updated as finish_turn does.

def play(script, **start):
    current, moves = state(**start), []
    for intent, observation, changes in script:
        current = replace(current, intent=intent, observation=observation, **changes)
        decision = decide(current)
        moves.append((decision.move, decision.level))
        streak = 0 if decision.streak == 'reset' else current.no_progress_streak + (decision.streak == 'increase')
        current = replace(current, level=decision.level, no_progress_streak=streak, turn_count=current.turn_count + 1,
                          last_move=decision.move, mistakes_remaining=current.mistakes_remaining - decision.next_mistake)
    return moves


def say(observation, intent='message', **changes):
    return intent, observation, changes


def test_a_student_who_keeps_asking_gets_the_solution_only_after_a_worked_step():
    moves = play([say(seen('asks_for_answer', 'none'))] * 6)
    assert moves == [('formula_reminder', 2), ('similar_example', 3), ('worked_step', 4),
                     ('full_solution', 5), ('invite_resubmit', 5), ('invite_resubmit', 5)]


def test_a_student_who_asks_questions_climbs_only_by_trying():
    moves = play([say(seen('question', 'none')), say(seen('question', 'none')), say(seen()),
                  say(seen('question', 'none')), say(seen()), say(seen('question', 'none'))])
    assert moves == [('formula_reminder', 2), ('formula_reminder', 2), ('similar_example', 3),
                     ('explain_concept', 3), ('worked_step', 4), ('explain_concept', 4)]


def test_explain_then_trying_continues_up_the_ladder_from_the_explanation():
    moves = play([say(None, intent='explain'), say(seen()), say(seen('asks_for_answer', 'none'))])
    assert moves == [('explain_concept', 3), ('worked_step', 4), ('full_solution', 5)]


def test_show_step_then_asking_reveals_the_solution():
    moves = play([say(None, intent='show_step'), say(seen('asks_for_answer', 'none'))])
    assert moves == [('worked_step', 4), ('full_solution', 5)]


def test_a_student_who_never_tries_reaches_the_solution_only_at_the_turn_cap():
    moves = play([say(seen(result='none'))] * (TURN_CAP + 1))
    assert moves[:4] == [('formula_reminder', 2), ('similar_example', 3), ('worked_step', 4), ('worked_step', 4)]
    assert [move for move, _ in moves].index('full_solution') == TURN_CAP


def test_a_frustrated_student_gets_one_extra_level_only_once():
    moves = play([say(seen(affect='frustrated'))] * 4)
    assert moves == [('similar_example', 3), ('worked_step', 4), ('worked_step', 4), ('worked_step', 4)]


def test_a_strong_student_with_a_slip_starts_with_a_question():
    moves = play([say(seen()), say(seen(result='correct'))], mistake_type='calculation', **STRONG)
    assert moves == [('ask_question', 1), ('invite_resubmit', 1)]


def test_every_mistake_starts_from_its_own_type_and_skill():
    moves = play([
        say(seen()),
        say(seen(result='correct')),
        say(seen(), mistake_type='conceptual', **WEAK),
        say(seen(result='correct')),
        say(seen(), mistake_type='reading', mastery=None, confidence=0.0),
    ], mistake_type='calculation', mistakes_remaining=2, **STRONG)
    assert moves == [('ask_question', 1), ('ask_question', 0), ('similar_example', 3),
                     ('ask_question', 0), ('ask_question', 1)]


# Policy v7: the tutor speaks first after a checked attempt that lost marks.

def checked(**overrides):
    return decide(state(**{'intent': 'auto', 'observation': None, **overrides}))


@pytest.mark.parametrize('learner', LEARNERS)
def test_speaking_first_starts_at_the_level_this_student_needs(learner):
    current = state(**learner)
    decision = checked(**learner)
    assert (decision.level, decision.reason) == (start_level(current), 'check_first_help')
    assert decision.move == move_for(decision.level, current)


def test_another_failed_check_climbs_one_level_and_then_offers_the_next_step():
    levels, level, last = [], 0, None
    for _ in range(4):
        decision = checked(level=level, last_move=last)
        levels.append((decision.level, decision.reason))
        level, last = decision.level, decision.move
    assert levels == [(2, 'check_first_help'), (3, 'check_no_progress'), (3, 'check_stuck'), (3, 'check_stuck')]


def test_staying_at_level_three_changes_the_approach_and_the_tone():
    decision = checked(level=3, last_move='similar_example')
    assert (decision.move, decision.tone) == ('explain_concept', 'warm')


def test_better_marks_hold_the_level():
    for level in (1, 2, 3):
        decision = checked(level=level, improved=True)
        assert (decision.level, decision.reason, decision.streak) == (level, 'check_improved', 'reset')


def test_speaking_first_never_gives_a_worked_step_or_the_solution():
    for learner in LEARNERS:
        for level in range(6):
            for improved in (False, True):
                for turn_count in (0, TURN_CAP, TURN_CAP + 5):
                    decision = checked(**learner, level=level, improved=improved, turn_count=turn_count)
                    assert 1 <= decision.assistance <= AUTO_LEVEL_LIMIT


def test_after_the_tutor_spoke_first_a_hint_goes_up_from_the_students_own_level():
    weak = {'mistake_type': 'conceptual', **WEAK}
    assert decide(state(intent='hint', observation=None, **weak)).level == 2      # asked first: one small hint
    opened = checked(**weak)
    assert opened.level == 3
    assert decide(state(intent='hint', observation=None, level=opened.level, **weak)).level == 4
