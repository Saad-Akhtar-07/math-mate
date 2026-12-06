"""Visual evidence stays advisory while deterministic rules guard model marks."""

import pytest

from backend.app.ai.providers import fake_provider
from backend.app.ai.types import InvalidOutput
from backend.app.tutoring import marker
from backend.app.tutoring.mark_rules import validate
from backend.app.tutoring.part_context import MarkingPoint, PartContext
from backend.app.tutoring.schemas import MarkerOutput
from backend.app.tutoring.visual_evidence import build


def visual_context():
    points = (
        MarkingPoint('P0', 'answer', 'Correct line', 2, 'answer'),
        MarkingPoint('P1', 'B2', 'Complete correct visual response: correct line.', 2, 'visual_answer'),
        MarkingPoint('P2', 'B1', 'A line with the correct gradient.', 1, 'B'),
    )
    return PartContext('q-a', 'q', '(a)', 2, 'Draw the line.', 'graph_plot', '', 'Correct line', (),
                       points, ('2.5.2',), ('2.5.2',), (), '2.5')


def output(awarded):
    return MarkerOutput.model_validate({
        'status': 'marked', 'what_i_read': 'A line is drawn.',
        'decisions': [
            {'point_id': point, 'awarded': point in awarded, 'reason': 'Visible line.',
             'evidence_refs': ['S1'], 'confidence': 'high'}
            for point in ('P1', 'P2')
        ],
        'mistakes': [] if 'P1' in awarded else [{
            'student_step': 'drawn line', 'description': 'The intercept is not correct.',
            'type': 'method', 'outcome_code': '2.5.2', 'points_lost': ['P1'],
        }],
        'feedback': 'Check the intercept.', 'confidence': 'high',
    })


def test_structured_line_measurements_are_compact_and_neutral():
    evidence = build({'version': 'visual-answer-v1', 'primary_source': 'canvas', 'objects': [
        {'id': 'student-line', 'type': 'line', 'from': [0, 1], 'to': [2, 5]},
        {'id': 'long-curve', 'type': 'curve', 'points': [[x, x * x] for x in range(100)]},
    ]})
    assert evidence['observations'] == [{
        'id': 'O1', 'type': 'line_equation', 'object_id': 'student-line',
        'gradient': 2.0, 'y_intercept': 1.0,
    }]
    assert evidence['objects'][1]['point_count'] == 100
    assert len(evidence['objects'][1]['points']) <= 25
    assert 'awarded' not in str(evidence)


def canvas(block_type, *objects):
    return {'version': 'visual-answer-v1', 'primary_source': 'canvas', 'canvas': {'block_type': block_type},
            'objects': list(objects)}


def test_a_circle_on_a_graph_is_measured_in_axis_units():
    circle = {'id': 'c', 'type': 'circle', 'at': [0, 2], 'radius': 88, 'radius_x': 1.6, 'radius_y': 3.1429}
    evidence = build(canvas('graph', circle))
    assert evidence['coordinates'] == 'graph axis units'
    assert evidence['objects'] == [{'id': 'c', 'type': 'circle', 'at': [0.0, 2.0], 'radius_x': 1.6, 'radius_y': 3.1429}]
    # An older drawing recorded only a screen radius; it is not passed off as an axis measurement.
    old = build(canvas('graph', {'id': 'c', 'type': 'circle', 'at': [0, 2], 'radius': 88}))
    assert old['objects'] == [{'id': 'c', 'type': 'circle', 'at': [0.0, 2.0]}]


def test_a_circle_on_a_diagram_keeps_its_radius_and_a_kept_draft_is_ignored():
    evidence = build(canvas('diagram', {'id': 'c', 'type': 'circle', 'at': [250, 150], 'radius': 100}))
    assert evidence['coordinates'] == 'diagram view-box units'
    assert evidence['objects'] == [{'id': 'c', 'type': 'circle', 'at': [250.0, 150.0], 'radius': 100.0}]
    # A drawing kept aside while a photo is the answer never becomes evidence.
    photo = {'version': 'visual-answer-v1', 'primary_source': 'photo', 'objects': [],
             'canvas_draft': [{'id': 'p', 'type': 'point', 'at': [1, 1]}]}
    assert build(photo)['objects'] == []
    assert build({'version': 'visual-answer-v1', 'primary_source': 'canvas', 'objects': []})['coordinates'] is None


def test_complete_visual_criterion_is_mutually_exclusive_with_partial_points():
    context = visual_context()
    result, problems = validate(output({'P1'}), context)
    assert problems == [] and result.marks_awarded == 2
    _, problems = validate(output({'P1', 'P2'}), context)
    assert any('cannot be awarded with partial' in problem for problem in problems)


def test_visual_marker_never_spends_a_repair_call(ledger):
    context = visual_context()
    broken = output({'P2'}).model_dump()
    broken['decisions'][0]['point_id'] = 'P0'
    fake_provider().queue(broken, output({'P2'}).model_dump())
    with pytest.raises(InvalidOutput):
        marker.mark(context, '', [b'jpeg'], visual_evidence={'objects': []})
    assert len(ledger.calls) == 1

