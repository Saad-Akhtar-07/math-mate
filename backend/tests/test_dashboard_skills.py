"""Student-facing BKT skill summaries; pure functions, no database or model provider."""

import pytest

from backend.app.services.dashboard import shape_overview, skills, subtopic_skills
from backend.app.tutoring import catalogue


def state(mastery, observations, attempts=None, elapsed_days=0):
    return {'mastery': mastery, 'attempts': attempts or observations,
            'elapsed_days': elapsed_days, 'observations': observations}


def test_skills_are_weakest_first_with_catalogue_text_and_trusted_levels():
    rows = skills({'2.5.1': state(0.8, 2), '2.2.1': state(0.3, 3), '2.5.2': state(0.2, 1)})
    assert [item['code'] for item in rows] == ['2.5.2', '2.2.1', '2.5.1']
    assert [item['level'] for item in rows] == [None, 'weak', 'strong']
    assert rows[1]['subtopic'] == '2.2' and rows[1]['text']
    assert rows[0]['confidence'] == 0.333


def test_skill_estimates_include_forgetting_since_last_practice():
    assert skills({'2.5.1': state(0.8, 2, elapsed_days=61)})[0]['mastery'] == pytest.approx(0.72)


def test_subtopic_estimate_averages_only_trusted_skills():
    rows = skills({'2.5.1': state(0.9, 2), '2.5.2': state(0.5, 4), '2.5.3': state(0.1, 1), '2.2.1': state(0.2, 1)})
    summary = {item['code']: item for item in subtopic_skills(rows)}
    assert summary['2.5'] == {'code': '2.5', 'mastery': 0.7, 'level': 'developing', 'trusted_skills': 2, 'skills': 3}
    assert summary['2.2'] == {'code': '2.2', 'mastery': None, 'level': None, 'trusted_skills': 0, 'skills': 1}
    assert subtopic_skills([]) == []


def topic_row(topic, awarded, maximum, **extra):
    return {'topic': topic, 'tried_questions': 3, 'checked_parts': 4, 'marks_awarded': awarded,
            'marks_maximum': maximum, 'independent_full': 1, 'last_activity': '2026-12-01T10:00:00+00:00', **extra}


def mistake_row(identifier, seen, resolved, recent=True, outcome_code='2.5.2'):
    return {'id': identifier, 'seen': seen, 'resolved': resolved, 'recent': recent,
            'outcome_code': outcome_code, 'last_seen': '2026-12-01T10:00:00+00:00'}


def test_overview_orders_topics_and_takes_levels_only_from_trusted_skills():
    summary = shape_overview({
        'topics': [topic_row('10', 0, 0), topic_row('2', 6, 8), topic_row('1', 1, 3)],
        'activity': [{'day': '2026-12-01', 'checks': 2}],
        'mistakes': [],
        'skills': {'2.5.1': state(0.9, 2), '2.5.2': state(0.5, 4), '2.2.1': state(0.1, 1), '1.1': state(0.2, 1)},
    })
    assert [item['topic'] for item in summary['topics']] == ['1', '2', '10']
    number, algebra, empty = summary['topics']
    assert (number['average'], number['level'], number['mastery'], number['trusted_skills']) == (33, None, None, 0)
    assert (algebra['average'], algebra['level'], algebra['mastery'], algebra['trusted_skills']) == (75, 'developing', 0.7, 2)
    assert empty['average'] is None
    assert summary['activity'] == [{'day': '2026-12-01', 'checks': 2}]


def test_overview_lists_recent_unresolved_catalogue_mistakes_most_seen_first():
    known = sorted(catalogue.misconceptions())[:5]
    summary = shape_overview({'topics': [], 'activity': [], 'skills': {}, 'mistakes': [
        mistake_row(known[0], 2, 0), mistake_row(known[1], 5, 1), mistake_row(known[2], 3, 3),
        mistake_row(known[3], 4, 0, recent=False), mistake_row(known[4], 1, 0, outcome_code=None),
        mistake_row('other', 9, 0), mistake_row('not_in_the_catalogue', 9, 0)]})
    recurring = summary['mistakes']['recurring']
    assert [(item['id'], item['seen']) for item in recurring] == [(known[1], 5), (known[0], 2), (known[4], 1)]
    assert recurring[0]['description'] == catalogue.misconceptions()[known[1]].description
    assert recurring[0]['subtopic'] == '2.5' and recurring[2]['subtopic'] is None
    assert summary['mistakes']['fixed'] == 1
