"""Database integration checks. All test user records are rolled back.

The rollback-only `client` fixture lives in conftest.py and skips unless MATH_MATE_TEST_DB=1.
"""

import pytest

from backend.app.services import uploads, storage_cleanup as cleanup_storage
from helpers import part, save, user


def test_user_isolation_and_auth_required(client):
    http, connection = client
    first, second = user(http), user(http)
    part_id = part(connection)
    saved = save(http, first, part_id, '2x = 10; x = 5')
    assert saved.status_code == 200
    restored = http.get(f'/api/v1/me/responses/{part_id}', headers=first)
    assert restored.status_code == 200
    assert restored.headers['cache-control'] == 'no-store'
    assert restored.json()['typed_work'] == '2x = 10; x = 5'
    assert http.get(f'/api/v1/me/responses/{part_id}', headers=second).status_code == 404
    assert http.get(f'/api/v1/me/responses/{part_id}').status_code == 401
    assert http.get('/api/v1/me/responses?topic_number=2', headers=second).json()['responses'] == []
    assert http.post(f'/api/v1/me/responses/{part_id}/submissions', headers=second,
                     json={'expected_revision': 1}).status_code == 404
    assert http.get(f'/api/v1/me/responses/{part_id}/submissions', headers=second).json()['submissions'] == []
    assert http.get('/api/v1/me/responses?topic_number=2').status_code == 401
    assert http.get('/api/v1/me/responses?topic_number=2', headers={'Authorization': 'Bearer invalid'}).status_code == 401


def test_conflicts_retries_and_submission_history(client):
    http, connection = client
    headers, part_id = user(http), part(connection)
    first = save(http, headers, part_id, 'First method').json()
    assert first['revision'] == 1
    assert save(http, headers, part_id, 'First method').json()['revision'] == 1
    assert save(http, headers, part_id, 'Stale overwrite', 0).status_code == 409
    submitted = http.post(f'/api/v1/me/responses/{part_id}/submissions', headers=headers,
                          json={'expected_revision': 1}).json()
    assert submitted['typed_work'] == 'First method'
    def contains_mark_scheme(value):
        if isinstance(value, dict):
            return 'mark_scheme' in value or any(contains_mark_scheme(child) for child in value.values())
        if isinstance(value, list):
            return any(contains_mark_scheme(child) for child in value)
        return False
    assert not contains_mark_scheme(submitted['question_snapshot'])
    assert save(http, headers, part_id, 'First method', 1).json()['submitted'] is True
    second = save(http, headers, part_id, 'Second method', 1).json()
    assert second['revision'] == 2 and second['submitted'] is False
    retry = http.post(f'/api/v1/me/responses/{part_id}/submissions', headers=headers,
                      json={'expected_revision': 1}).json()
    assert retry['id'] == submitted['id']
    assert save(http, headers, part_id, 'Overwrite from old tab', 1).status_code == 409
    newer = http.post(f'/api/v1/me/responses/{part_id}/submissions', headers=headers,
                      json={'expected_revision': 2})
    assert newer.status_code == 200
    history = http.get(f'/api/v1/me/responses/{part_id}/submissions?limit=1', headers=headers).json()
    assert history['submissions'][0]['typed_work'] == 'Second method'
    earlier = http.get(f"/api/v1/me/responses/{part_id}/submissions?before={history['next_cursor']}", headers=headers).json()
    assert earlier['submissions'][0]['typed_work'] == 'First method'


def test_validation_and_unknown_parts(client):
    http, connection = client
    headers, part_id = user(http), part(connection)
    assert save(http, headers, 'missing-part', 'x').status_code == 404
    assert save(http, headers, part_id, 'x' * 20001).status_code == 422
    assert save(http, headers, part_id, '   ').status_code == 200
    assert http.post(f'/api/v1/me/responses/{part_id}/submissions', headers=headers,
                     json={'expected_revision': 1}).status_code == 422


def test_question_projection_and_foreign_keys(client):
    from psycopg.errors import ForeignKeyViolation, RestrictViolation
    http, connection = client
    part_id = part(connection)
    headers = user(http)
    save(http, headers, part_id, 'Retain this work')
    # PostgreSQL 18 reports ON DELETE RESTRICT as restrict_violation; earlier versions as foreign_key_violation.
    with pytest.raises((ForeignKeyViolation, RestrictViolation)), connection.transaction():
        connection.execute('delete from math_mate.question_parts where id = %s', (part_id,))
    # Removing a leaf from reviewed JSON retires its key rather than orphaning work.
    question_id = connection.execute('select question_id from math_mate.question_parts where id = %s', (part_id,)).fetchone()[0]
    connection.execute('''update math_mate.questions set question_data = jsonb_build_object('id', id, 'parts',
        jsonb_build_array(jsonb_build_object('id', id || '-replacement'))) where id = %s''', (question_id,))
    assert connection.execute('select active from math_mate.question_parts where id = %s', (part_id,)).fetchone()[0] is False
    assert save(http, headers, part_id, 'Retired overwrite', 1).status_code == 404
    assert connection.execute('select typed_work from math_mate.student_responses where question_part_id = %s', (part_id,)).fetchone()[0] == 'Retain this work'


def test_draft_pagination(client):
    http, connection = client
    headers = user(http)
    part_ids = [row[0] for row in connection.execute('''select p.id from math_mate.question_parts p
        join math_mate.questions q on q.id = p.question_id where p.active and q.topic_code = '2'
        order by p.id limit 3''').fetchall()]
    for part_id in part_ids:
        assert save(http, headers, part_id, 'Work').status_code == 200
    first = http.get('/api/v1/me/responses?topic_number=2&limit=2', headers=headers).json()
    second = http.get(f"/api/v1/me/responses?topic_number=2&limit=2&after={first['next_cursor']}", headers=headers).json()
    assert len(first['responses']) == 2 and len(second['responses']) == 1
    assert second['next_cursor'] is None


def test_configuration_controls_upload_and_ai_capabilities(client, monkeypatch):
    from backend.app.core.config import storage_configured
    http, _ = client
    question = http.get('/api/v1/topics/2/questions').json()['questions'][0]
    assert question['localDraftOnly'] is False
    assert question['capabilities'] == {'saveResponses': True, 'submitResponses': True, 'uploads': storage_configured(), 'aiTutor': True}
    monkeypatch.setenv('MATH_MATE_AI_PROVIDER', 'off')
    assert http.get('/api/v1/topics/2/questions').json()['questions'][0]['capabilities']['aiTutor'] is False
    assert question['uploadLimits']['maxPages'] == 4


@pytest.fixture
def fake_storage(monkeypatch):
    class FakeStorage:
        bucket = 'test-private-solutions'
        objects = {}
        writes = 0
        fail = False
        def put(self, key, data):
            from backend.app.services.storage import StorageError
            if self.fail:
                raise StorageError('Storage temporarily unavailable')
            type(self).writes += 1
            self.objects[key] = data
        def signed_url(self, bucket, key):
            return 'https://storage.example.test/private-image'
        def delete(self, bucket, key):
            self.objects.pop(key, None)
    monkeypatch.setattr(uploads, 'Storage', FakeStorage)
    monkeypatch.setattr(cleanup_storage, 'Storage', FakeStorage)
    return FakeStorage


def photo(color):
    import io
    from PIL import Image
    buffer = io.BytesIO()
    Image.new('RGB', (100, 160), color).save(buffer, format='PNG')
    return buffer.getvalue()


def upload(http, headers, part_id, raw, revision, role='supporting_work', visual_source=None):
    data = {'expected_revision': str(revision), 'role': role}
    if visual_source:
        data['visual_source'] = visual_source
    return http.post(f'/api/v1/me/responses/{part_id}/attachments', headers=headers,
        data=data, files={'image': ('page.png', raw, 'image/png')})


def test_primary_visual_requires_and_returns_its_source(client, fake_storage):
    http, connection = client
    headers, part_id = user(http), part(connection)
    draft = save(http, headers, part_id, '').json()
    missing = upload(http, headers, part_id, photo('white'), draft['revision'], 'primary_visual')
    assert missing.status_code == 422
    primary = upload(http, headers, part_id, photo('white'), draft['revision'], 'primary_visual', 'photo')
    assert primary.status_code == 200, primary.text
    attachment = primary.json()['attachments'][0]
    assert (attachment['role'], attachment['visual_source']) == ('primary_visual', 'photo')


def test_four_separate_pages_retries_and_owner_isolation(client, fake_storage):
    import hashlib
    http, connection = client
    headers, part_id = user(http), part(connection)
    draft = save(http, headers, part_id, '').json()
    for color in ('white', 'black', 'red', 'blue'):
        result = upload(http, headers, part_id, photo(color), draft['revision'])
        assert result.status_code == 200, result.text
        draft = result.json()
    assert len(draft['attachments']) == 4
    restored = http.get(f'/api/v1/me/responses/{part_id}', headers=headers).json()
    assert restored['revision'] == draft['revision']
    assert restored['attachments'] == draft['attachments']
    assert restored['attachments'][0]['upload_sha256'] == hashlib.sha256(photo('white')).hexdigest()
    assert fake_storage.writes == 4 and len(fake_storage.objects) == 4
    duplicate = upload(http, headers, part_id, photo('white'), 1)
    assert duplicate.status_code == 200 and duplicate.json()['revision'] == draft['revision']
    assert fake_storage.writes == 4
    assert upload(http, headers, part_id, photo('green'), draft['revision']).status_code == 422
    file_id = draft['attachments'][0]['file_id']
    other = user(http)
    assert http.get(f'/api/v1/me/solution-files/{file_id}/url', headers=other).status_code == 404
    assert http.get(f'/api/v1/me/solution-files/{file_id}/url', headers=headers).status_code == 200


def test_image_only_submission_keeps_pages_after_draft_removal(client, fake_storage):
    http, connection = client
    headers, part_id = user(http), part(connection)
    save(http, headers, part_id, '')
    draft = upload(http, headers, part_id, photo('white'), 1).json()
    submitted = http.post(f'/api/v1/me/responses/{part_id}/submissions', headers=headers,
        json={'expected_revision': draft['revision']})
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()['typed_work'] == '' and len(submitted.json()['attachments']) == 1
    attachment = draft['attachments'][0]
    removed = http.delete(f"/api/v1/me/responses/{part_id}/attachments/{attachment['id']}?expected_revision={draft['revision']}", headers=headers)
    assert removed.status_code == 200 and removed.json()['attachments'] == []
    history = http.get(f'/api/v1/me/responses/{part_id}/submissions', headers=headers).json()
    assert history['submissions'][0]['attachments'][0]['file_id'] == attachment['file_id']
    connection.execute("update math_mate.solution_files set updated_at = now() - interval '2 days' where id = %s",
                       (attachment['file_id'],))
    cleanup_storage.cleanup(apply=True)
    assert len(fake_storage.objects) == 1


def test_failed_upload_has_no_draft_page_and_can_retry_then_cleanup(client, fake_storage):
    http, connection = client
    headers, part_id = user(http), part(connection)
    save(http, headers, part_id, 'My method')
    fake_storage.fail = True
    assert upload(http, headers, part_id, photo('white'), 1).status_code == 503
    restored = http.get('/api/v1/me/responses?topic_number=2', headers=headers).json()['responses'][0]
    assert restored['revision'] == 1 and restored['attachments'] == []
    fake_storage.fail = False
    draft = upload(http, headers, part_id, photo('white'), 1).json()
    assert len(draft['attachments']) == 1
    assert upload(http, headers, part_id, photo('black'), 1).status_code == 409
    attachment = draft['attachments'][0]
    removed = http.delete(f"/api/v1/me/responses/{part_id}/attachments/{attachment['id']}?expected_revision={draft['revision']}", headers=headers)
    assert removed.status_code == 200, removed.text
    # The removed page's object is deleted straight after the reply.
    assert not fake_storage.objects
    assert connection.execute('select count(*) from math_mate.solution_files where id = %s',
                              (attachment['file_id'],)).fetchone()[0] == 0
    # An abandoned upload is kept for 24 hours in case it is still in progress.
    from helpers import user_id
    fake_storage.fail = True
    assert upload(http, headers, part_id, photo('red'), removed.json()['revision']).status_code == 503
    fake_storage.fail = False
    abandoned_id, abandoned_key = connection.execute('''select id, object_key from math_mate.solution_files
        where state = 'pending' and object_key like %s''', (f'{user_id(connection, headers)}/%',)).fetchone()
    fake_storage.objects[abandoned_key] = b'partly written'
    exists = 'select count(*) from math_mate.solution_files where id = %s'
    cleanup_storage.cleanup(apply=True)
    assert connection.execute(exists, (abandoned_id,)).fetchone()[0] == 1 and abandoned_key in fake_storage.objects
    connection.execute("update math_mate.solution_files set updated_at = now() - interval '2 days' where id = %s",
                       (abandoned_id,))
    cleanup_storage.cleanup(apply=True)
    assert connection.execute(exists, (abandoned_id,)).fetchone()[0] == 0
    assert not fake_storage.objects


def test_removing_a_page_closes_the_gap_and_the_photo_can_return(client, fake_storage):
    http, connection = client
    headers, part_id = user(http), part(connection)
    draft = save(http, headers, part_id, '').json()
    for color in ('white', 'black', 'red'):
        draft = upload(http, headers, part_id, photo(color), draft['revision']).json()
    first, middle, last = draft['attachments']
    url = f"/api/v1/me/responses/{part_id}/attachments/{middle['id']}?expected_revision={draft['revision']}"
    removed = http.delete(url, headers=headers)
    assert removed.status_code == 200, removed.text
    body = removed.json()
    assert [(page['position'], page['file_id']) for page in body['attachments']] == [(1, first['file_id']), (2, last['file_id'])]
    assert body['revision'] == draft['revision'] + 1 and body['submitted'] is False
    assert len(fake_storage.objects) == 2
    # A retried removal (lost reply) is harmless, even with the old revision.
    again = http.delete(url, headers=headers)
    assert again.status_code == 200 and again.json()['revision'] == body['revision']
    readded = upload(http, headers, part_id, photo('black'), body['revision'])
    assert readded.status_code == 200, readded.text
    assert [page['position'] for page in readded.json()['attachments']] == [1, 2, 3]
    assert len(fake_storage.objects) == 3


def test_replacing_the_primary_visual_removes_the_old_photo(client, fake_storage):
    http, connection = client
    headers, part_id = user(http), part(connection)
    draft = save(http, headers, part_id, '').json()
    primary = upload(http, headers, part_id, photo('black'), draft['revision'], 'primary_visual', 'photo').json()
    supporting = upload(http, headers, part_id, photo('white'), primary['revision']).json()
    old_file = primary['attachments'][0]['file_id']
    replaced = upload(http, headers, part_id, photo('red'), supporting['revision'], 'primary_visual', 'photo')
    assert replaced.status_code == 200, replaced.text
    pages = replaced.json()['attachments']
    assert [(page['position'], page['role']) for page in pages] == [(1, 'supporting_work'), (2, 'primary_visual')]
    assert old_file not in {page['file_id'] for page in pages}
    assert len(fake_storage.objects) == 2


def test_deleted_accounts_leave_no_untracked_photos(client, fake_storage):
    from helpers import user_id
    http, connection = client
    headers, part_id = user(http), part(connection)
    save(http, headers, part_id, '')
    assert upload(http, headers, part_id, photo('white'), 1).status_code == 200
    assert len(fake_storage.objects) == 1
    connection.execute('delete from math_mate.users where id = %s', (user_id(connection, headers),))
    queued = connection.execute('select object_key from math_mate.storage_deletions').fetchall()
    assert [row[0] for row in queued] == list(fake_storage.objects)
    assert cleanup_storage.cleanup(apply=True) >= 1
    assert not fake_storage.objects
    assert connection.execute('select count(*) from math_mate.storage_deletions').fetchone()[0] == 0
