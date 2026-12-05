"""Student-facing BKT skill summaries; pure functions, no database or model provider."""

import pytest

from backend.app.services.dashboard import skills, subtopic_skills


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
