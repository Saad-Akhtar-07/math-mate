"""Phase 2 bandit: choose between two equal-help approaches at the level the rules already picked.

The rules (policy.decide) choose the level, the full solution and what every button promises.
This module only chooses which of the two approaches at levels 1-4 to use (policy.bandit_options),
and learns from how the student's next attempt goes. It is plain Python: no AI calls and no
database access. The reasons are in docs/tutoring-policy-plan.md, Phase 2.

Choosing (Thompson sampling): each approach's success rate has a Beta(1 + wins, 1 + losses)
belief. Thompson sampling picks the alternative with exactly the chance that the alternative's
draw beats the default's, P(B > A). That chance is computed by numerical integration instead of
by sampling, kept between 20% and 80%, and then one random draw picks the approach. The stored
chance is therefore exactly the chance that was used, which keeps later inverse-probability-
weighted comparisons fair (plan, section 8), and it can be recomputed from the scoreboard.

Scoring: a session has at most one open decision. The student's next turn or the next Marker
result settles it: a score (1, 0.5 or 0), keep waiting, or close it without a score.
"""

import math
import random
from dataclasses import dataclass, replace

from . import policy

BANDIT_VERSION = 'bandit-v1'          # Beta(1, 1) prior, 20% floor, the scoring rules below
POLICY_VERSION = 'policy-v6-bandit'   # label for every turn while the bandit is switched on (policy-v6 rules)
MIN_CHANCE = 0.2                      # safety: each approach always keeps at least this chance
PRIOR = (1.0, 1.0)                    # (wins, losses) before any data: every success rate equally likely
GRID = 2000                           # integration cells: ample for thousands of tries per approach

SCORE, WAIT, CLOSE = 'score', 'wait', 'close'
ATTEMPT_SCORES = {'correct': 1.0, 'partial': 0.5, 'incorrect': 0.0}
MORE_HELP_INSTEAD_OF_TRYING = ('hint', 'show_step')

_random = random.SystemRandom()


@dataclass(frozen=True)
class Choice:
    level: int
    approaches: tuple       # (rule default, alternative)
    move: str
    chance: float           # the chance this move had of being chosen, exactly as used


@dataclass(frozen=True)
class Outcome:
    """What an event means for the session's open decision: SCORE (with score), WAIT or CLOSE."""
    action: str
    score: float | None = None


def scoreboard(results):
    """Win and loss counts per (level, approach) from (level, approach, score) rows.

    A score of 0.5 counts as half a win and half a loss.
    """
    board = {}
    for level, move, score in results:
        wins, losses = board.get((level, move), (0.0, 0.0))
        board[(level, move)] = (wins + float(score), losses + 1 - float(score))
    return board


def belief(board, level, move):
    wins, losses = board.get((level, move), (0.0, 0.0))
    return PRIOR[0] + wins, PRIOR[1] + losses


def _log_beta(a, b):
    return math.lgamma(a) + math.lgamma(b) - math.lgamma(a + b)


def chance_better(default, alternative, cells=GRID):
    """P(alternative's success rate > default's) for Beta beliefs (alpha, beta).

    This is the chance that Thompson sampling picks the alternative. Midpoint rule on a fixed grid;
    a tie inside one cell counts as half.
    """
    (a1, b1), (a2, b2) = default, alternative
    norm1, norm2 = _log_beta(a1, b1), _log_beta(a2, b2)
    below = total1 = total2 = favourable = 0.0
    for i in range(cells):
        x = (i + 0.5) / cells
        log_x, log_rest = math.log(x), math.log1p(-x)
        weight1 = math.exp((a1 - 1) * log_x + (b1 - 1) * log_rest - norm1)
        weight2 = math.exp((a2 - 1) * log_x + (b2 - 1) * log_rest - norm2)
        favourable += weight2 * (below + weight1 / 2)
        below += weight1
        total1 += weight1
        total2 += weight2
    return favourable / (total1 * total2)


def choose(options, level, board, rng=None):
    """Pick one of the two approaches. The alternative's chance is kept within [MIN_CHANCE, 1 - MIN_CHANCE]."""
    default, alternative = options
    chance = chance_better(belief(board, level, default), belief(board, level, alternative))
    # Rounded before the draw, so the stored chance is exactly the one used.
    chance = round(min(1 - MIN_CHANCE, max(MIN_CHANCE, chance)), 4)
    if (rng or _random).random() < chance:
        return Choice(level, tuple(options), alternative, chance)
    return Choice(level, tuple(options), default, round(1 - chance, 4))


def apply(decision, state, board, rng=None):
    """The rules' decision with the bandit's approach, and the Choice (None when the rules decide alone).

    Only the move changes. The level, reason, tone, streak and the help amount stay the rules'.
    """
    options = policy.bandit_options(decision, state)
    if not options:
        return decision, None
    choice = choose(options, decision.level, board, rng)
    return replace(decision, move=choice.move), choice


def after_turn(intent, observation):
    """How the student's next turn settles the session's open decision."""
    if intent in MORE_HELP_INSTEAD_OF_TRYING:
        return Outcome(SCORE, 0.0)        # pressed Hint or Show step instead of trying
    if intent == 'explain' or observation is None:
        return Outcome(WAIT)              # like a question: wait for the next attempt
    if observation.intent == 'asks_for_answer':
        return Outcome(SCORE, 0.0)
    if observation.intent == 'attempt':
        if observation.attempt_result in ATTEMPT_SCORES:
            return Outcome(SCORE, ATTEMPT_SCORES[observation.attempt_result])
        return Outcome(CLOSE)             # the Listener could not classify the attempt: never guess a score
    return Outcome(WAIT)                  # question, affirmation or off-topic


def after_marking(points_lost, awarded_point_ids, full_marks):
    """How a new Marker result settles the open decision when the student pressed Check work first.

    The decision was about one Marker mistake: all of its lost marks won back scores 1, some 0.5, none 0.
    """
    if full_marks:
        return Outcome(SCORE, 1.0)
    if not points_lost:
        return Outcome(CLOSE)             # nothing to compare against
    won = sum(point in awarded_point_ids for point in points_lost)
    if won == len(points_lost):
        return Outcome(SCORE, 1.0)
    return Outcome(SCORE, 0.5 if won else 0.0)
