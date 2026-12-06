"""Transactional page uploads, draft removal and owned image access.

Each database round trip costs about 0.4 s from the students' region, so every
step reads and writes in as few statements as the locking rules allow.
"""

from uuid import UUID, uuid4

from fastapi import HTTPException
from psycopg.rows import dict_row

from ..db.connection import connect
from ..repositories.solution_files import draft_attachments
from .image_processing import ImageBusy, InvalidImage, compress_page
from .storage import Storage

MAX_PAGES = 4

# Vacate the page at `position` and every later page. Vacated rows leave the
# partial unique slot index, so bringing the later pages back one slot lower
# (shift_up) can never collide with a page that is still active.
VACATE = '''update math_mate.response_attachments set removed_at = now()
    where response_id = %(response)s and removed_at is null and position >= %(position)s
    returning id, position'''


def lock_draft(cursor, owner, part_id):
    # Match the lock order used by text saves and submission snapshots.
    cursor.execute('''select q.id from math_mate.questions q
        join math_mate.question_parts p on p.question_id = q.id
        where p.id = %s and p.active for share of q''', (part_id,))
    if not cursor.fetchone():
        raise HTTPException(404, 'Question part not found or retired')
    cursor.execute('''select r.*, exists(select 1 from math_mate.response_submissions s
            where s.response_id = r.id and s.response_revision = r.revision) as submitted
        from math_mate.student_responses r
        where r.user_id = %s and r.question_part_id = %s for update of r''', (owner, part_id))
    row = cursor.fetchone()
    if not row:
        raise HTTPException(404, 'Save your work before uploading a page')
    return row


def check_revision(draft, expected):
    if draft['revision'] != expected:
        raise HTTPException(409, 'This answer changed in another tab. Reload saved work before changing its pages.')


def check_room(attachments, role):
    replacing_primary = role == 'primary_visual' and any(item.get('role') == 'primary_visual' for item in attachments)
    if len(attachments) >= MAX_PAGES and not replacing_primary:
        raise HTTPException(422, f'You can attach up to {MAX_PAGES} pages to one answer.')


def with_pages(cursor, draft):
    return {**draft, 'attachments': draft_attachments(cursor, [draft['id']]).get(draft['id'], [])}


def shift_up(cursor, later):
    if later:
        cursor.execute('''update math_mate.response_attachments set position = position - 1, removed_at = null
            where id = any(%s)''', (later,))


def retry_shortly(message):
    # 503, not 409: the frontend treats 409 as an edit from another tab.
    return HTTPException(503, message, headers={'Retry-After': '2'})


def upload_page(part_id: str, owner: UUID, raw: bytes, filename: str | None, expected_revision: int,
                role: str = 'supporting_work', visual_source: str | None = None, on_release=None):
    """Store one page. `on_release(response_id)` is called when it replaces an
    earlier primary visual, whose file may then be removed from Storage."""
    if role not in ('primary_visual', 'supporting_work'):
        raise HTTPException(422, 'Unknown attachment role')
    if role == 'primary_visual' and visual_source not in ('canvas', 'photo'):
        raise HTTPException(422, 'A primary visual needs a canvas or photo source')
    if role == 'supporting_work' and visual_source is not None:
        raise HTTPException(422, 'Supporting work cannot be the primary visual source')
    try:
        page = compress_page(raw)
    except InvalidImage as error:
        raise HTTPException(422, str(error)) from error
    except ImageBusy as error:
        raise HTTPException(503, str(error)) from error
    storage = Storage()
    filename = (filename or 'solution-page').replace('\\', '/').split('/')[-1].strip()[:255] or 'solution-page'
    # Commit an intent before network I/O. A crash can leave an unreferenced
    # object, but never an untracked object: cleanup can always find its key.
    with connect() as connection, connection.cursor(row_factory=dict_row) as cursor:
        draft = lock_draft(cursor, owner, part_id)
        attachments = draft_attachments(cursor, [draft['id']]).get(draft['id'], [])
        # The same photo already on this draft in the same role is a retry.
        duplicate = next((item for item in attachments if item['upload_sha256'] == page.upload_sha256), None)
        if duplicate and duplicate['role'] == role and duplicate.get('visual_source') == visual_source:
            return {**draft, 'attachments': attachments}
        check_revision(draft, expected_revision)
        check_room(attachments, role)
        file_id = uuid4()
        object_key = f'{owner}/{draft["id"]}/{file_id}.jpg'
        # clock_timestamp(), not now(): cleanup must see this re-upload as later
        # than a removal that committed while this transaction waited for its lock.
        cursor.execute('''insert into math_mate.solution_files
            (id, response_id, bucket, object_key, upload_sha256, sha256, original_bytes, stored_bytes, width, height)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            on conflict (response_id, upload_sha256) do update set updated_at = clock_timestamp()
            returning id, object_key, state''', (file_id, draft['id'], storage.bucket, object_key, page.upload_sha256,
                            page.sha256, page.original_bytes, len(page.data), page.width, page.height))
        file = cursor.fetchone()
        if file['state'] == 'deleting':
            raise retry_shortly('An earlier copy of this photo is still being removed. Please retry in a moment.')
    if file['state'] == 'pending':
        storage.put(file['object_key'], page.data)
    with connect() as connection, connection.cursor(row_factory=dict_row) as cursor:
        draft = lock_draft(cursor, owner, part_id)
        cursor.execute('select state from math_mate.solution_files where id = %s for update', (file['id'],))
        latest = cursor.fetchone()
        if not latest or latest['state'] == 'deleting':
            raise retry_shortly('This upload expired before it completed. Please retry.')
        attachments = draft_attachments(cursor, [draft['id']]).get(draft['id'], [])
        attached = next((item for item in attachments if item['file_id'] == file['id']), None)
        if attached and attached.get('role') == role and attached.get('visual_source') == visual_source:
            return {**draft, 'attachments': attachments}
        check_revision(draft, expected_revision)
        check_room(attachments, role)
        position = len(attachments) + 1
        old_primary = next((item for item in attachments if role == 'primary_visual'
                            and item.get('role') == 'primary_visual' and item['id'] != (attached or {}).get('id')), None)
        if old_primary:
            cursor.execute(f'''with vacated as ({VACATE})
                select coalesce(array_agg(id) filter (where position > %(position)s), '{{}}') as later from vacated''',
                {'response': draft['id'], 'position': old_primary['position']})
            shift_up(cursor, cursor.fetchone()['later'])
            position -= 1
        if attached:
            page_sql = '''update math_mate.response_attachments
                set role = %(role)s, visual_source = %(source)s, original_filename = %(filename)s
                where id = %(attachment)s'''
        else:
            page_sql = '''insert into math_mate.response_attachments
                (response_id, file_id, position, original_filename, role, visual_source)
                values (%(response)s, %(file)s, %(position)s, %(filename)s, %(role)s, %(source)s)'''
        # Mark the file ready, attach it and advance the revision in one statement.
        # A new revision has never been submitted.
        cursor.execute(f'''with ready as (update math_mate.solution_files set state = 'ready', updated_at = now()
                where id = %(file)s),
            page as ({page_sql}),
            bumped as (update math_mate.student_responses set revision = revision + 1, updated_at = now()
                where id = %(response)s returning *)
            select *, false as submitted from bumped''',
            {'file': file['id'], 'response': draft['id'], 'position': position, 'filename': filename,
             'role': role, 'source': visual_source, 'attachment': (attached or {}).get('id')})
        result = with_pages(cursor, cursor.fetchone())
    if old_primary and on_release:
        on_release(draft['id'])
    return result


def remove_page(part_id: str, attachment_id: UUID, owner: UUID, expected_revision: int):
    with connect() as connection, connection.cursor(row_factory=dict_row) as cursor:
        draft = lock_draft(cursor, owner, part_id)
        cursor.execute('''select position, removed_at from math_mate.response_attachments
            where id = %s and response_id = %s''', (attachment_id, draft['id']))
        attachment = cursor.fetchone()
        # Already removed, or its file already deleted from Storage (which drops
        # the row): a retried removal whose reply was lost returns the draft as it is.
        if not attachment or attachment['removed_at'] is not None:
            return with_pages(cursor, draft)
        check_revision(draft, expected_revision)
        # Remove the page and advance the revision in one statement, then close the gap.
        cursor.execute(f'''with vacated as ({VACATE}),
                bumped as (update math_mate.student_responses set revision = revision + 1, updated_at = now()
                    where id = %(response)s returning *)
            select b.*, false as submitted,
                (select coalesce(array_agg(v.id), '{{}}') from vacated v where v.position > %(position)s) as later
            from bumped b''', {'response': draft['id'], 'position': attachment['position']})
        draft = cursor.fetchone()
        shift_up(cursor, draft.pop('later'))
        return with_pages(cursor, draft)


def page_url(file_id: UUID, owner: UUID):
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute('''select f.bucket, f.object_key from math_mate.solution_files f
            join math_mate.student_responses r on r.id = f.response_id
            where f.id = %s and r.user_id = %s and f.state = 'ready' ''', (file_id, owner))
        file = cursor.fetchone()
    if not file:
        raise HTTPException(404, 'Solution page not found')
    return {'url': Storage().signed_url(file['bucket'], file['object_key']), 'expires_in': 900}
