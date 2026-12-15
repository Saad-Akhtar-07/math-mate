"""Least-privilege Composer context and leak-checked streaming."""

import json
import re

import pytest

from backend.app.ai.providers import fake_provider
from backend.app.core.config import PROJECT_ROOT
from backend.app.tutoring import composer
from backend.app.tutoring.part_context import build_part_context
from backend.app.tutoring.policy import ASSISTANCE, Decision

MISTAKE = {'student_step': '5p = 1510', 'description': 'Added 600 instead of subtracting.', 'type': 'calculation',
           'outcome_code': '2.5.2', 'misconception_id': None, 'points_lost': ['P3']}


@pytest.fixture
def context():
    question = json.loads((PROJECT_ROOT / 'data/topic-2-algebra-and-graphs/4024_s23_22_algebra_and_graphs.json').read_text(encoding='utf-8'))['questions'][0]
    return build_part_context(question, '4024-s23-22-q2-a')


def messages(context, move, level):
    return composer.build_messages(context, Decision(move, level, 'test'), MISTAKE, 'No history.', '5p = 1510', [], 'help')


def test_context_grows_only_with_the_assistance_level(context):
    hint = messages(context, 'small_hint', 2)[1]['content']
    assert 'marking_points' not in hint and 'p=62' not in hint.replace(' ', '')
    step = messages(context, 'worked_step', 4)[1]['content']
    assert '"P3"' in step and '"P0"' not in step
    solution = messages(context, 'full_solution', 5)[1]['content']
    assert '"P0"' in solution and 'p=62' in solution


def test_a_misreading_is_met_by_asking_to_reread_the_question(context):
    reading = {**MISTAKE, 'type': 'reading'}
    question = composer.build_messages(context, Decision('ask_question', 1, 'test'), reading, '', '', [], 'help')[1]['content']
    assert composer.READING_NOTE in question
    hint = composer.build_messages(context, Decision('small_hint', 2, 'test'), reading, '', '', [], 'help')[1]['content']
    assert composer.READING_NOTE not in hint
    assert composer.READING_NOTE not in messages(context, 'ask_question', 1)[1]['content']


def test_moving_on_acknowledges_the_fix_only_then(context):
    moving_on = Decision('ask_question', 0, 'step_fixed_next_mistake', next_mistake=True)
    content = composer.build_messages(context, moving_on, MISTAKE, '', '', [], 'done')[1]['content']
    assert composer.NEXT_MISTAKE_NOTE in content
    assert composer.NEXT_MISTAKE_NOTE not in messages(context, 'ask_question', 1)[1]['content']


@pytest.mark.parametrize(('move', 'level'), [('ask_question', 1), ('formula_reminder', 2), ('explain_concept', 3)])
def test_a_question_is_answered_within_the_help_its_level_allows(context, move, level):
    asked = Decision(move, level, 'student_question')
    content = composer.build_messages(context, asked, MISTAKE, '', '', [], 'what does subtract mean?')[1]['content']
    assert composer.QUESTION_NOTE in content
    assert 'marking_points' not in content    # the level, not the question, decides what the model may see
    assert composer.QUESTION_NOTE not in messages(context, move, level)[1]['content']


def test_speaking_first_tells_the_writer_the_student_has_not_asked(context):
    def opening(move, level, reason):
        return composer.build_messages(context, Decision(move, level, reason), MISTAKE, '', '', [], 'I checked my work.')[1]['content']
    for move, level, reason in (('ask_question', 1, 'check_first_help'), ('formula_reminder', 2, 'check_no_progress'),
                                ('explain_concept', 3, 'check_stuck'), ('small_hint', 2, 'check_improved')):
        content = opening(move, level, reason)
        assert composer.CHECK_NOTE in content and composer.MOVE_INSTRUCTIONS[move] in content
        assert 'marking_points' not in content and 'p=62' not in content.replace(' ', '')
        assert ('Show the next step' in content) == (reason == 'check_stuck')
        assert ('earned more marks' in content) == (reason == 'check_improved')
    assert composer.CHECK_NOTE not in messages(context, 'small_hint', 2)[1]['content']


def test_text_is_released_by_sentence_and_stopped_before_a_leak():
    tokens = ('p=62', '62')
    assert list(composer.safe_release(['Look at ', 'line 2. Then ', 'try again'], tokens, True)) == ['Look at line 2.', ' Then try again']
    released = []
    with pytest.raises(composer.AnswerLeak):
        for text in composer.safe_release(['Good. ', 'So p = ', '62. Done.'], tokens, True):
            released.append(text)
    assert released == ['Good.']
    assert list(composer.safe_release(['So p = 62.'], tokens, False)) == ['So p = 62.']


def test_a_leak_regenerates_once_then_uses_a_template(context, ledger):
    decision = Decision('small_hint', 2, 'test')
    fake_provider().queue('Nice start. The value is 62.', 'Check the sign when 600 moves across.')
    events = list(composer.stream_reply(context, decision, messages(context, 'small_hint', 2), ('62',)))
    assert events == [('delta', 'Nice start.'), ('reset', None), ('delta', 'Check the sign when 600 moves across.')]
    fake_provider().queue('It is 62.', 'Answer: 62.')
    assert list(composer.stream_reply(context, decision, messages(context, 'small_hint', 2), ('62',))) == [('fallback', None)]
    assert len(ledger.calls) == 4
    assert '5p = 1510' in composer.fallback_text(decision, context, MISTAKE)


def test_moves_without_teaching_content_need_no_model():
    assert not composer.needs_model('invite_resubmit') and not composer.needs_model('redirect')
    assert composer.template_text(Decision('invite_resubmit', 5, 'solution_shown_redo')).startswith('Now write')


def test_every_move_can_be_written_and_has_a_safe_fallback():
    for move in ASSISTANCE:
        assert move in composer.MOVE_INSTRUCTIONS or move in composer.TEMPLATES, move
    assert composer.FALLBACKS.keys() == composer.MOVE_INSTRUCTIONS.keys()


def test_the_frontend_copy_of_the_help_amounts_matches():
    source = (PROJECT_ROOT / 'frontend/src/utils/workspace.js').read_text(encoding='utf-8')
    table = re.search(r'MOVE_ASSISTANCE = \{(.*?)\}', source, re.S).group(1)
    assert {move: int(level) for move, level in re.findall(r'(\w+): (\d)', table)} == ASSISTANCE


def test_the_alternative_approaches_give_the_same_help_as_the_rule_moves():
    assert ASSISTANCE['talk_through'] == ASSISTANCE['ask_question'] == 1
    assert ASSISTANCE['completion_step'] == ASSISTANCE['worked_step'] == 4


def test_talking_through_a_step_sees_no_marking_points_and_is_leak_checked(context):
    content = messages(context, 'talk_through', 1)[1]['content']
    assert 'marking_points' not in content and 'p=62' not in content.replace(' ', '')
    assert composer.MOVE_INSTRUCTIONS['talk_through'] in content
    assert composer.leak_checked(Decision('talk_through', 1, 'test'))


def test_a_completion_step_sees_the_lost_points_but_must_not_reveal_the_answer(context):
    content = messages(context, 'completion_step', 4)[1]['content']
    assert '"P3"' in content and '"P0"' not in content
    assert composer.leak_checked(Decision('completion_step', 4, 'test'))
    assert not composer.leak_checked(Decision('worked_step', 4, 'test'))


def test_a_leaking_completion_step_regenerates_once_then_falls_back(context, ledger):
    decision = Decision('completion_step', 4, 'test')
    prompt_messages = messages(context, 'completion_step', 4)
    fake_provider().queue('Subtract 600 from both sides. So p = 62.', 'Subtract 600 from both sides. Now divide by 5.')
    events = list(composer.stream_reply(context, decision, prompt_messages, ('62',)))
    assert events == [('delta', 'Subtract 600 from both sides.'), ('reset', None),
                      ('delta', 'Subtract 600 from both sides.'), ('delta', ' Now divide by 5.')]
    fake_provider().queue('p = 62.', 'The answer is 62.')
    assert list(composer.stream_reply(context, decision, prompt_messages, ('62',))) == [('fallback', None)]
    assert len(ledger.calls) == 4


@pytest.mark.parametrize('move', ['talk_through', 'completion_step'])
def test_the_new_fallbacks_point_at_the_student_step_without_the_answer(context, move):
    text = composer.fallback_text(Decision(move, ASSISTANCE[move], 'test'), context, MISTAKE)
    assert '5p = 1510' in text
    assert not composer.leaks(text, context.final_answer_tokens)
