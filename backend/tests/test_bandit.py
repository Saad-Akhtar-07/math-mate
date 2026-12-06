"""Phase 2 bandit: equal-help approaches only, a 20% floor, exact stored chances, scoring and planted answers.

Plain Python with seeded randomness: no AI provider and no database.
"""

import random
from dataclasses import replace

import pytest

from backend.app.ai import gateway
from backend.app.tutoring import bandit
from backend.app.tutoring.policy import ASSISTANCE, TURN_CAP, TutorState, bandit_options, decide
from backend.app.tutoring.schemas import Observation

STRONG = {'mastery': 0.8, 'confidence': 0.6}
WEAK = {'mastery': 0.3, 'confidence': 0.6}


def seen(intent='attempt', result='incorrect', affect='neutral'):
    return Observation(intent=intent, attempt_result=result, affect=affect)


def state(**overrides):
    return TutorState(**{'intent': 'message', 'observation': seen(), 'mistake_type': 'method', **overrides})


class FixedDraw:
    def __init__(self, value):
        self.value = value

    def random(self):
        return self.value


def favouring(move, level, tries=200):
    """A scoreboard on which `move` has won every try at `level`."""
    return {(level, move): (float(tries), 0.0)}


# Choosing

def test_the_chance_is_the_chance_thompson_sampling_would_pick_the_alternative():
    assert bandit.chance_better((1, 1), (1, 1)) == pytest.approx(0.5, abs=1e-9)
    assert bandit.chance_better((2, 1), (1, 2)) == pytest.approx(1 / 6, abs=1e-3)
    assert bandit.chance_better((9, 3), (5, 7)) + bandit.chance_better((5, 7), (9, 3)) == pytest.approx(1, abs=1e-6)
    rng = random.Random(3)
    for default, alternative in (((5, 3), (3, 5)), ((401, 201), (421, 181))):
        sampled = sum(rng.betavariate(*alternative) > rng.betavariate(*default) for _ in range(20000)) / 20000
        assert bandit.chance_better(default, alternative) == pytest.approx(sampled, abs=0.015)


def test_every_approach_always_keeps_at_least_a_20_percent_chance():
    options = ('small_hint', 'formula_reminder')
    for board in ({}, favouring('small_hint', 2), favouring('formula_reminder', 2), favouring('small_hint', 2, 5)):
        for draw in (0.0, 0.5, 0.9999):
            choice = bandit.choose(options, 2, board, FixedDraw(draw))
            assert bandit.MIN_CHANCE <= choice.chance <= 1 - bandit.MIN_CHANCE
    assert bandit.choose(options, 2, favouring('formula_reminder', 2), FixedDraw(0.0)).chance == 0.8
    assert bandit.choose(options, 2, favouring('formula_reminder', 2), FixedDraw(0.9)).chance == 0.2


def test_the_stored_chance_is_exactly_the_chance_used():
    options = ('worked_step', 'completion_step')
    board = favouring('completion_step', 4)
    assert bandit.choose(options, 4, board, FixedDraw(0.7999)).move == 'completion_step'
    assert bandit.choose(options, 4, board, FixedDraw(0.8)) == bandit.Choice(4, options, 'worked_step', 0.2)
    empty = bandit.choose(options, 4, {}, FixedDraw(0.4999))
    assert (empty.move, empty.chance) == ('completion_step', 0.5)
    # Over many draws each approach is picked as often as its stored chance says.
    board = bandit.scoreboard([(4, 'completion_step', 1), (4, 'worked_step', 0), (4, 'worked_step', 0.5)])
    rng, picks = random.Random(11), []
    for _ in range(1000):
        picks.append(bandit.choose(options, 4, board, rng))
    alternative = picks[0].chance if picks[0].move == 'completion_step' else 1 - picks[0].chance
    assert sum(pick.move == 'completion_step' for pick in picks) / 1000 == pytest.approx(alternative, abs=0.05)


def test_a_partial_result_counts_as_half_a_win_and_half_a_loss():
    board = bandit.scoreboard([(2, 'small_hint', 0.5), (2, 'small_hint', 1), (3, 'small_hint', 0)])
    assert board == {(2, 'small_hint'): (1.5, 0.5), (3, 'small_hint'): (0.0, 1.0)}
    assert bandit.belief(board, 2, 'small_hint') == (2.5, 1.5)
    assert bandit.belief(board, 2, 'formula_reminder') == bandit.PRIOR


# What the bandit may and may not choose

LADDER = [
    pytest.param(state(), id='first help'),
    pytest.param(state(intent='hint', observation=None), id='hint first help'),
    pytest.param(state(mistake_type='calculation', **STRONG), id='strong slip starts at level 1'),
    pytest.param(state(level=2), id='no progress'),
    pytest.param(state(level=3), id='no progress to level 4'),
    pytest.param(state(level=2, intent='hint', observation=None), id='hint escalation'),
    pytest.param(state(level=1, observation=seen('asks_for_answer', 'none')), id='answer request escalates'),
    pytest.param(state(level=2, observation=seen(result='partial'), last_move='formula_reminder'), id='partial progress'),
    pytest.param(state(mistake_type='conceptual', observation=seen(affect='frustrated'), **WEAK), id='frustrated'),
]


@pytest.mark.parametrize('current', LADDER)
def test_the_bandit_chooses_only_the_approach_never_the_level(current):
    rule = decide(current)
    options = bandit_options(rule, current)
    assert options and 1 <= rule.level <= 4
    assert ASSISTANCE[options[0]] == ASSISTANCE[options[1]] == rule.assistance
    for board in ({}, favouring(options[0], rule.level), favouring(options[1], rule.level)):
        for draw in (0.0, 0.9999):
            chosen, choice = bandit.apply(rule, current, board, FixedDraw(draw))
            assert choice.move in options and chosen.move == choice.move
            assert chosen == replace(rule, move=chosen.move)


def test_partial_progress_is_chosen_by_the_bandit_not_alternated():
    # Partial progress is the one place v4 alternated; with the bandit on, the bandit makes that choice.
    current = state(level=2, observation=seen(result='partial'), last_move='formula_reminder')
    assert decide(current).move == 'small_hint'
    assert bandit_options(decide(current), current) == ('formula_reminder', 'small_hint')
    chosen, _ = bandit.apply(decide(current), current, favouring('formula_reminder', 2), FixedDraw(0.9999))
    assert chosen.move == 'formula_reminder'


@pytest.mark.parametrize('current', [
    pytest.param(state(intent='show_step', observation=None), id='Show step button'),
    pytest.param(state(intent='explain', observation=None, level=1), id='Explain button'),
    pytest.param(state(observation=seen('question', 'none'), level=2), id='student question'),
    pytest.param(state(observation=seen(result='correct'), level=2, mistakes_remaining=1), id='question after a fix'),
    pytest.param(state(observation=seen(result='correct'), level=2), id='step fixed'),
    pytest.param(state(turn_count=TURN_CAP), id='turn cap'),
    pytest.param(state(observation=seen('asks_for_answer', 'none'), level=4), id='full solution'),
    pytest.param(state(level=5), id='after the solution'),
    pytest.param(state(observation=seen('off_topic', 'none'), level=2), id='off topic'),
    pytest.param(state(observation=seen('affirmation', 'none'), level=2), id='acknowledged'),
    pytest.param(state(intent='hint', observation=None, mistake_type='reading'), id='Hint at level 1 keeps the question'),
    pytest.param(state(intent='hint', observation=None, mistake_type='calculation', **STRONG), id='Hint for a strong slip'),
])
def test_the_rules_alone_decide_buttons_questions_and_the_solution(current):
    rule = decide(current)
    assert bandit_options(rule, current) is None
    assert bandit.apply(rule, current, favouring('talk_through', 1), FixedDraw(0.0)) == (rule, None)


def test_the_bandit_makes_no_ai_calls(monkeypatch):
    def blocked(*_args, **_kwargs):
        raise AssertionError('the bandit must not call a model')
    monkeypatch.setattr(gateway, 'call', blocked)
    monkeypatch.setattr(gateway, 'stream', blocked)
    for param in LADDER:
        current = param.values[0]
        bandit.apply(decide(current), current, {}, random.Random(1))


# Scoring

@pytest.mark.parametrize(('intent', 'observation', 'expected'), [
    ('message', seen(result='correct'), bandit.Outcome('score', 1.0)),
    ('message', seen(result='partial'), bandit.Outcome('score', 0.5)),
    ('message', seen(result='incorrect'), bandit.Outcome('score', 0.0)),
    ('message', seen('asks_for_answer', 'none'), bandit.Outcome('score', 0.0)),
    ('hint', None, bandit.Outcome('score', 0.0)),
    ('show_step', None, bandit.Outcome('score', 0.0)),
    ('explain', None, bandit.Outcome('wait')),
    ('message', seen('question', 'none'), bandit.Outcome('wait')),
    ('message', seen('affirmation', 'none'), bandit.Outcome('wait')),
    ('message', seen('off_topic', 'none'), bandit.Outcome('wait')),
    ('message', seen(result='none'), bandit.Outcome('close')),     # the Listener could not classify it
])
def test_the_next_turn_scores_the_open_decision(intent, observation, expected):
    assert bandit.after_turn(intent, observation) == expected


@pytest.mark.parametrize(('lost', 'awarded', 'full', 'expected'), [
    (['P2', 'P3'], ['P1', 'P2', 'P3'], False, bandit.Outcome('score', 1.0)),
    (['P2', 'P3'], ['P1', 'P3'], False, bandit.Outcome('score', 0.5)),
    (['P2', 'P3'], ['P1'], False, bandit.Outcome('score', 0.0)),
    (['P0'], [], False, bandit.Outcome('score', 0.0)),
    (['P0'], ['P0'], True, bandit.Outcome('score', 1.0)),
    ([], ['P1'], False, bandit.Outcome('close')),
    ([], ['P0'], True, bandit.Outcome('score', 1.0)),
])
def test_checking_work_first_lets_the_marker_score_the_open_decision(lost, awarded, full, expected):
    assert bandit.after_marking(lost, awarded, full) == expected


# Planted answers: scripted students for whom one approach really works better.

def planted_run(rates, decisions, seed, **student):
    rng, results, history = random.Random(seed), [], []
    for _ in range(decisions):
        current = state(**student)
        _, choice = bandit.apply(decide(current), current, bandit.scoreboard(results), rng)
        fixed = rng.random() < rates[choice.move]
        outcome = bandit.after_turn('message', seen(result='correct' if fixed else 'incorrect'))
        results.append((choice.level, choice.move, outcome.score))
        history.append(choice)
    return history


def decisions_needed(history, winner):
    """Decisions until the winner's chance reached the 80% cap and stayed there."""
    chances = [choice.chance if choice.move == winner else 1 - choice.chance for choice in history]
    return 1 + max((i for i, chance in enumerate(chances) if chance < 1 - bandit.MIN_CHANCE - 1e-9), default=-1)


@pytest.mark.parametrize(('rates', 'student', 'winner', 'within'), [
    # The planted winner is the alternative, so a bandit stuck on the rules' default fails.
    ({'small_hint': 0.4, 'formula_reminder': 0.8}, {'mistake_type': 'calculation'}, 'formula_reminder', 60),
    ({'worked_step': 0.4, 'completion_step': 0.7}, {'mistake_type': 'calculation', 'level': 3}, 'completion_step', 120),
])
@pytest.mark.parametrize('seed', [0, 1, 2, 3])
def test_the_bandit_finds_the_planted_winner(rates, student, winner, within, seed):
    history = planted_run(rates, 200, seed, **student)
    assert {choice.level for choice in history} == {2 if student.get('level') is None else 4}
    assert decisions_needed(history, winner) <= within
    late = history[-100:]
    assert sum(choice.move == winner for choice in late) >= 70
    assert all(bandit.MIN_CHANCE <= choice.chance <= 1 - bandit.MIN_CHANCE for choice in history)


def test_with_no_real_difference_both_approaches_keep_being_tried():
    history = planted_run({'small_hint': 0.6, 'formula_reminder': 0.6}, 200, 5, mistake_type='calculation')
    picks = sum(choice.move == 'formula_reminder' for choice in history)
    assert 30 <= picks <= 170


# Scripted students: the bandit on or off gives the same levels, solution timing and turn cap.

def play(script, board, rng, **start):
    current, moves = state(**start), []
    for intent, observation, changes in script:
        current = replace(current, intent=intent, observation=observation, **changes)
        decision = decide(current)
        if board is not None:
            decision, _ = bandit.apply(decision, current, board, rng)
        moves.append((decision.move, decision.level))
        streak = 0 if decision.streak == 'reset' else current.no_progress_streak + (decision.streak == 'increase')
        current = replace(current, level=decision.level, no_progress_streak=streak, turn_count=current.turn_count + 1,
                          last_move=decision.move, mistakes_remaining=current.mistakes_remaining - decision.next_mistake)
    return moves


def say(observation, intent='message', **changes):
    return intent, observation, changes


SCRIPTS = [
    pytest.param([say(seen('asks_for_answer', 'none'))] * 6, {}, id='keeps asking'),
    pytest.param([say(seen(result='none'))] * (TURN_CAP + 1), {}, id='never tries'),
    pytest.param([say(seen(affect='frustrated'))] * 4, {}, id='frustrated'),
    pytest.param([say(None, intent='hint')] * 5, {}, id='presses Hint'),
    pytest.param([say(seen()), say(seen(result='partial')), say(seen(result='partial')), say(seen()),
                  say(None, intent='show_step'), say(seen('asks_for_answer', 'none'))], {}, id='partial then stuck'),
    pytest.param([say(seen()), say(seen(result='correct')), say(seen(), mistake_type='conceptual', **WEAK),
                  say(seen(result='correct')), say(seen(), mistake_type='reading', mastery=None, confidence=0.0)],
                 {'mistake_type': 'calculation', 'mistakes_remaining': 2, **STRONG}, id='several mistakes'),
]


FAVOURED = {
    'nothing yet': set(),
    'one side': {'ask_question', 'small_hint', 'explain_concept', 'worked_step'},
    'other side': {'talk_through', 'formula_reminder', 'similar_example', 'completion_step'},
}


@pytest.mark.parametrize(('script', 'start'), SCRIPTS)
@pytest.mark.parametrize('favoured', FAVOURED)
def test_scripted_students_get_the_same_levels_with_the_bandit_on(script, start, favoured):
    board = {(level, move): (500.0, 0.0) for level in range(1, 5) for move in FAVOURED[favoured]}
    rules_only = play(script, None, None, **start)
    with_bandit = play(script, board, random.Random(7), **start)
    # Same levels and help amounts on every turn, so the worked step, the full solution and the turn cap
    # arrive exactly when the rules alone would bring them.
    assert [level for _, level in with_bandit] == [level for _, level in rules_only]
    assert [ASSISTANCE[move] for move, _ in with_bandit] == [ASSISTANCE[move] for move, _ in rules_only]
    for (bandit_move, _), (rule_move, _) in zip(with_bandit, rules_only):
        assert (bandit_move == 'full_solution') == (rule_move == 'full_solution')
