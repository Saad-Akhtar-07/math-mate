"""Remove unused solution files while preserving live and submitted pages."""

import logging

from psycopg.rows import dict_row

from ..db.connection import connect
from .storage import Storage, StorageError

log = logging.getLogger(__name__)

# A file (alias f) is removable when no draft or submission uses it and either
# an earlier removal already started, the student removed the page and has not
# uploaded the same photo again since, or an upload was abandoned for 24 hours.
# A re-upload stamps updated_at with clock_timestamp(), later than the removal,
# so its object is kept for the upload that is about to attach it again.
REMOVABLE = '''not exists(select 1 from math_mate.response_attachments a
        where a.file_id = f.id and a.removed_at is null)
    and not exists(select 1 from math_mate.submission_attachments a where a.file_id = f.id)
    and (f.state = 'deleting' or f.updated_at < now() - interval '24 hours'
        or (f.state = 'ready' and f.updated_at <= (select max(a.removed_at)
            from math_mate.response_attachments a where a.file_id = f.id)))'''


def _remove(storage, file_id, response_id):
    """Delete one file's object, then its row. Returns whether it was removed."""
    with connect() as connection, connection.cursor(row_factory=dict_row) as cursor:
        # Upload, removal and cleanup all lock the response before the file, and
        # the check below reads attachments only after that lock is held.
        cursor.execute('select id from math_mate.student_responses where id = %s for update', (response_id,))
        cursor.execute(f'''update math_mate.solution_files f set state = 'deleting'
            where f.id = %s and {REMOVABLE} returning f.bucket, f.object_key''', (file_id,))
        file = cursor.fetchone()
    if not file:
        return False
    # Keep the durable deletion intent if Storage is unavailable. Retry on a
    # later run; never delete metadata first and lose track of the object.
    storage.delete(file['bucket'], file['object_key'])
    with connect(autocommit=True) as connection:
        connection.execute("delete from math_mate.solution_files where id = %s and state = 'deleting'", (file_id,))
    return True


def _queued(cursor, limit):
    # Objects left behind by deleted accounts. Absent until its migration is applied.
    cursor.execute("select to_regclass('math_mate.storage_deletions') is not null as ready")
    if not cursor.fetchone()['ready']:
        return []
    cursor.execute('select bucket, object_key from math_mate.storage_deletions order by queued_at limit %s', (limit,))
    return cursor.fetchall()


def cleanup(apply=False, limit=100):
    with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
        cursor.execute(f'''select f.id, f.response_id from math_mate.solution_files f
            where {REMOVABLE} order by f.updated_at limit %s''', (limit,))
        candidates = cursor.fetchall()
        queued = _queued(cursor, limit)
    if not apply:
        return len(candidates) + len(queued)
    storage = Storage()
    removed = 0
    # One failed object must not stop the rest of the batch; it is retried next run.
    for candidate in candidates:
        try:
            removed += _remove(storage, candidate['id'], candidate['response_id'])
        except StorageError:
            continue
    for item in queued:
        try:
            storage.delete(item['bucket'], item['object_key'])
        except StorageError:
            continue
        with connect(autocommit=True) as connection:
            connection.execute('delete from math_mate.storage_deletions where object_key = %s', (item['object_key'],))
        removed += 1
    return removed


def remove_unused(response_id, sweep=10):
    """Runs after the reply when a page is removed or replaced: delete that
    draft's unused objects straight away, then a small batch of anything else
    waiting, since nothing else runs cleanup on a schedule."""
    try:
        with connect(autocommit=True) as connection, connection.cursor(row_factory=dict_row) as cursor:
            cursor.execute(f'select f.id from math_mate.solution_files f where f.response_id = %s and {REMOVABLE}',
                           (response_id,))
            files = [row['id'] for row in cursor.fetchall()]
        storage = Storage()
        for file_id in files:
            _remove(storage, file_id, response_id)
        cleanup(apply=True, limit=sweep)
    except Exception as error:  # noqa: BLE001 - never fail a reply that has already been sent
        # Files keep their durable state, so the next removal or a manual run retries.
        log.warning('Unused solution files were not removed now (%s); cleanup will retry', type(error).__name__)
