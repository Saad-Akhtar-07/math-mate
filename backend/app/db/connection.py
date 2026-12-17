"""Server-only PostgreSQL connection settings for Math Mate.

Every statement costs one network round trip, and a transaction adds two more
(BEGIN and COMMIT). Single-statement reads and writes therefore use
`connect(autocommit=True)`, and pooled connections used moments ago skip the
health-check ping.
"""

import os
import time
import weakref
from contextlib import contextmanager

import psycopg
from psycopg_pool import ConnectionPool
from ..core.config import database_env_keys

# A connection returned this recently is almost certainly alive; a broken one
# fails its next statement and the pool replaces it.
RECENTLY_USED_SECONDS = 30

_pool = None
_last_returned = weakref.WeakKeyDictionary()


def connection_settings():
    """Server-only connection settings for the one Supabase PostgreSQL database."""
    keys = database_env_keys()
    missing = [key for key in keys if not os.getenv(key)]
    if missing:
        raise RuntimeError(f"Missing Supabase database settings: {', '.join(missing)}")
    host, port, dbname, user, password = (os.environ[key] for key in keys)
    return dict(
        host=host, port=port, dbname=dbname, user=user, password=password,
        sslmode=os.getenv('SUPABASE_DB_SSLMODE', 'require'),
        connect_timeout=8,
        application_name="math-mate-backend",
    )


def _check(connection):
    if time.monotonic() - _last_returned.get(connection, 0) > RECENTLY_USED_SECONDS:
        ConnectionPool.check_connection(connection)


def _reset(connection):
    # Called by the pool with the connection idle; undo any autocommit block.
    connection.autocommit = False
    _last_returned[connection] = time.monotonic()


def start_pool(max_size=None, min_size=1, timeout=30):
    """Open this process's pool once. A failed start leaves no pool, so it can be tried again."""
    global _pool
    if _pool:
        return
    size = int(max_size if max_size is not None else os.getenv('MATH_MATE_DB_POOL_SIZE', '5'))
    pool = ConnectionPool(kwargs=connection_settings(), min_size=min(int(min_size), size),
                          max_size=size,
                          max_waiting=30, timeout=10, open=False, check=_check, reset=_reset)
    # A pool that times out here closes itself and can never be reopened. Keep
    # it only once it works, or every later query would fail with PoolClosed.
    pool.open(wait=True, timeout=timeout)
    _pool = pool


def stop_pool():
    global _pool
    if _pool:
        _pool.close()
        _pool = None


@contextmanager
def connect(autocommit=False):
    """A pooled connection. With autocommit each statement commits on its own."""
    if _pool:
        with _pool.connection() as connection:
            connection.autocommit = autocommit
            yield connection
    else:
        with psycopg.connect(**connection_settings(), autocommit=autocommit) as connection:
            yield connection
