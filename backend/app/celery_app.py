"""Celery application shared by local Redis and the future AWS broker.

Tasks contain identifiers only. Assessment results remain in Supabase and no
Celery result backend is configured.
"""

import logging
import os

from celery import Celery
from celery.signals import worker_process_init, worker_process_shutdown

from .db.connection import start_pool, stop_pool


logger = logging.getLogger(__name__)

BROKER_URL = os.getenv('CELERY_BROKER_URL', 'redis://broker:6379/0')
ASSESSMENT_QUEUE = os.getenv('MATH_MATE_ASSESSMENT_QUEUE', 'assessments')

celery_app = Celery(
    'math_mate',
    broker=BROKER_URL,
    include=['backend.app.tasks.assessments'],
)
celery_app.conf.update(
    accept_content=['json'],
    task_serializer='json',
    result_backend=None,
    task_ignore_result=True,
    task_default_queue=ASSESSMENT_QUEUE,
    task_routes={'math_mate.assessments.mark.v1': {'queue': ASSESSMENT_QUEUE}},
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    task_publish_retry=True,
    task_publish_retry_policy={
        'max_retries': 3,
        'interval_start': 0,
        'interval_step': 0.2,
        'interval_max': 0.5,
    },
    task_soft_time_limit=int(os.getenv('MATH_MATE_ASSESSMENT_SOFT_LIMIT_SECONDS', '150')),
    task_time_limit=int(os.getenv('MATH_MATE_ASSESSMENT_HARD_LIMIT_SECONDS', '180')),
    broker_transport_options={
        'visibility_timeout': int(os.getenv('MATH_MATE_QUEUE_VISIBILITY_SECONDS', '240')),
        'global_keyprefix': os.getenv('MATH_MATE_QUEUE_KEY_PREFIX', 'math-mate:'),
        # Without socket timeouts a reachable but unresponsive Redis blocks a
        # publish forever, so the student's request hangs. Bounded timeouts
        # turn that into a prompt 503 with the work saved. Kombu's BRPOP poll
        # (1 s) stays below the read timeout.
        'socket_connect_timeout': float(os.getenv('MATH_MATE_BROKER_CONNECT_TIMEOUT_SECONDS', '2')),
        'socket_timeout': float(os.getenv('MATH_MATE_BROKER_SOCKET_TIMEOUT_SECONDS', '3')),
        'socket_keepalive': True,
    },
    broker_connection_timeout=float(os.getenv('MATH_MATE_BROKER_CONNECT_TIMEOUT_SECONDS', '2')),
)


def ensure_worker_database_pool(timeout=10):
    """Open this worker child's pool if it has none. Does nothing once it is open."""
    start_pool(max_size=int(os.getenv('MATH_MATE_WORKER_DB_POOL_SIZE', '1')), timeout=timeout)


@worker_process_init.connect
def open_worker_database_pool(**_kwargs):
    """Each Linux worker child owns its pool; connections are never inherited across forks."""
    try:
        ensure_worker_database_pool(timeout=30)
    except Exception:
        # Usually every Supabase connection is taken. The child still accepts
        # jobs, and each job tries again before it touches the database.
        logger.exception('Worker started without a database connection; the next job will try again')


@worker_process_shutdown.connect
def close_worker_database_pool(**_kwargs):
    stop_pool()
