"""Socratic teaching policy driven by the active contextual-BKT profile.

decide(state) -> Decision is the stable interface. Every decision is stored with
its inputs (TutorState.snapshot). BKT supplies mastery and evidence confidence;
the policy remains the safety layer that turns those estimates, the Listener's
observation and session progress into a bounded teaching move.

The reason for each v4 rule (research, logic fix or labelled hypothesis) is in
docs/tutoring-policy-plan.md, Phase 1.
"""

from dataclasses import asdict, dataclass

from .bkt import skill_level
from .schemas import Observation

POLICY_VERSION = 'policy-v6'  # v4 rules plus one ladder: the help shown always equals the level reached.
# Hypotheses, not fitted: kept as named values so real data can test them later.
TURN_CAP = 15
REPEATED_MISCONCEPTION = 2           # a misconception still unresolved this often starts at level 3
MAX_HINT_LEVEL = 4   # level 5 (full solution) only via the turn cap or an answer request after a worked step
EXPLAIN_LEVEL = 3    # the level of explain_concept: pressing Explain puts the ladder there
# Phase 2: decisions whose approach the bandit may choose (the level always comes from the rules).
BANDIT_REASONS = ('first_help', 'no_progress', 'hint_requested', 'answer_requested_escalate', 'partial_progress')
CONCEPT_MISTAKES = ('conceptual', 'method')
SLIP_MISTAKES = ('calculation', 'notation')
# Mirrored by MOVE_ASSISTANCE in frontend/src/utils/workspace.js. talk_through and completion_step are the
# Phase 2 alternative approaches at levels 1 and 4: the same help amount as the rule's move at that level.
ASSISTANCE = {
    'check_understanding': 0, 'encourage': 0, 'redirect': 0, 'invite_resubmit': 0,
    'ask_question': 1, 'talk_through': 1, 'small_hint': 2, 'formula_reminder': 2,
    'explain_concept': 3, 'similar_example': 3, 'worked_step': 4, 'completion_step': 4, 'full_solution': 5,
}


@dataclass(frozen=True)
class TutorState:
    intent: str                          # message | hint | explain | show_step
    observation: Observation | None = None
    mistake_type: str | None = None
    misconception_seen: int = 0
    mastery: float | None = None
    confidence: float = 0.0
    level: int = 0                       # help level already reached on the current mistake
    no_progress_streak: int = 0
    turn_count: int = 0
    mistakes_remaining: int = 0          # mistakes after the current one
    last_move: str | None = None

    def snapshot(self):
        data = asdict(self)
        data['observation'] = self.observation.model_dump() if self.observation else None
        return data


@dataclass(frozen=True)
class Decision:
    move: str
    level: int
    reason: str
    tone: str = 'neutral'
    next_mistake: bool = False
    streak: str = 'keep'                 # keep | increase | reset

    @property
    def assistance(self):
        return ASSISTANCE[self.move]


def skill(state):
    """The BKT label the student's pages show: None (too early to tell), weak, developing or strong."""
    return skill_level(state.mastery, state.confidence)


def start_level(state):
    # Contingent tutoring: each new mistake starts from what this student is likely to need.
    # An untrusted BKT state (fewer than two real answers) never changes the start.
    # misconception_seen counts unresolved sightings in the last 90 days (learning.tutor_profile).
    if state.misconception_seen >= REPEATED_MISCONCEPTION:
        return 3
    if state.mistake_type == 'reading':
        return 1
    known = skill(state)
    if state.mistake_type in CONCEPT_MISTAKES and known == 'weak':
        return 3
    if state.mistake_type in SLIP_MISTAKES and known == 'strong':
        return 1
    return 2


def first_level(state):
    """The level of a mistake's first help. Frustration adds a level here only, so at most once per mistake;
    confusion often precedes learning, so it changes only the tone."""
    affect = state.observation.affect if state.observation else 'neutral'
    return min(MAX_HINT_LEVEL, start_level(state) + (affect == 'frustrated'))


def approaches(level, state):
    """The two equal-help approaches at hint level 1-4: (rule default, alternative)."""
    if level <= 1:
        return ('ask_question', 'talk_through')
    if level == 2:
        return ('formula_reminder', 'small_hint') if state.mistake_type in CONCEPT_MISTAKES \
            else ('small_hint', 'formula_reminder')
    if level == 3:
        # Expertise reversal: worked examples help beginners most; stronger students learn more from brief guidance.
        return ('explain_concept', 'similar_example') if skill(state) in ('developing', 'strong') \
            else ('similar_example', 'explain_concept')
    return ('worked_step', 'completion_step')


def move_for(level, state, alternate=False):
    if level >= 5:
        return 'full_solution'
    options = approaches(level, state)
    # The rules alone use the alternatives only at levels 2 and 3; talk_through and completion_step
    # are chosen only by the bandit (Phase 2).
    if level in (2, 3) and alternate and state.last_move == options[0]:
        return options[1]
    return options[0]


def bandit_options(decision, state):
    """The two approaches the bandit may choose between for this decision, or None when the rules decide alone.

    Only for the ladder's own help at levels 1-4: never for a button's promise (Show step, Explain),
    an answer to a question, the question after a fix, the turn cap or the full solution. A Hint press
    at level 1 keeps the guiding question, because a talk-through is not a hint. The pair is never the
    partial-progress alternation: with the bandit on, the bandit makes that choice (plan, Phase 2).
    """
    if decision.reason not in BANDIT_REASONS or not 1 <= decision.level <= MAX_HINT_LEVEL:
        return None
    if state.intent == 'hint' and decision.level == 1:
        return None
    return approaches(decision.level, state)


def decide(state: TutorState) -> Decision:
    observation = state.observation
    if state.turn_count >= TURN_CAP:
        return Decision('full_solution', 5, 'turn_cap')
    if state.level >= 5:
        if observation and observation.intent == 'question':
            return Decision('explain_concept', 5, 'question_after_solution')
        return Decision('invite_resubmit', 5, 'solution_shown_redo')
    if observation and observation.intent == 'off_topic':
        return Decision('redirect', state.level, 'off_topic')
    if observation and observation.intent == 'attempt' and observation.attempt_result == 'correct':
        if state.mistakes_remaining > 0:
            # Level 0: the next mistake's first help starts from its own type and the student's skill.
            return Decision('ask_question', 0, 'step_fixed_next_mistake', next_mistake=True, streak='reset')
        return Decision('invite_resubmit', state.level, 'step_fixed', streak='reset')
    if state.intent == 'show_step':
        return Decision('worked_step', MAX_HINT_LEVEL, 'requested_step')
    if state.intent == 'explain':
        # The button promises an explanation, which is level-3 help: the ladder records that it was given.
        return Decision('explain_concept', max(state.level, EXPLAIN_LEVEL), 'requested_explanation')
    if observation and observation.intent == 'asks_for_answer':
        # Never blocked, never skipped to: one level per request, and a worked step always comes first.
        if state.level >= MAX_HINT_LEVEL:
            return Decision('full_solution', 5, 'answer_requested_after_support')
        level = min(MAX_HINT_LEVEL, state.level + 1) if state.level else start_level(state)
        return Decision(move_for(level, state), level, 'answer_requested_escalate', streak='increase')
    affect = observation.affect if observation else 'neutral'
    tone = 'warm' if affect in ('frustrated', 'confused') else 'neutral'
    if observation and observation.intent == 'question':
        # A question is not a failed attempt: it is answered with the help of the level reached (the first
        # help's level when none was given yet) and never climbs the ladder. Only attempts and requests do.
        level = state.level or first_level(state)
        move = 'explain_concept' if level >= EXPLAIN_LEVEL else move_for(level, state)
        return Decision(move, level, 'student_question', tone)
    if observation and observation.intent == 'affirmation':
        return Decision('encourage', state.level, 'acknowledged')

    if state.level == 0:
        level = first_level(state)
        if state.intent == 'hint':
            # The Hint button promises one small hint; Explain asks for more.
            level = min(level, 2)
        streak = 'increase' if observation and observation.attempt_result in ('incorrect', 'none') else 'keep'
        return Decision(move_for(level, state), level, 'first_help', tone, streak=streak)
    if observation and observation.attempt_result == 'partial':
        return Decision(move_for(state.level, state, alternate=True), state.level, 'partial_progress', tone,
                        streak='reset')
    level = min(MAX_HINT_LEVEL, state.level + 1)
    reason = 'hint_requested' if state.intent == 'hint' else 'no_progress'
    return Decision(move_for(level, state), level, reason, tone, streak='increase')
