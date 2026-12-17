"""Assessment queue boundaries. These tests use no database, broker, or AI provider."""

from uuid import uuid4

import pytest
from billiard.exceptions import SoftTimeLimitExceeded
from kombu.exceptions import OperationalError
from psycopg_pool import PoolTimeout

from backend.app import celery_app
from backend.app.db import connection as db
from backend.app.services import task_queue
from backend.app.tasks import assessments as assessment_tasks


@pytest.fixture(autouse=True)
def no_real_worker_pool(monkeypatch):
    monkeypatch.setattr(assessment_tasks, 'ensure_worker_database_pool', lambda: None)


def test_execution_mode_is_safe_by_default_and_accepts_celery(monkeypatch):
    monkeypatch.delenv('MATH_MATE_ASSESSMENT_EXECUTION', raising=False)
    assert task_queue.execution_mode() == 'inline'
    monkeypatch.setenv('MATH_MATE_ASSESSMENT_EXECUTION', 'celery')
    assert task_queue.execution_mode() == 'celery'
    monkeypatch.setenv('MATH_MATE_ASSESSMENT_EXECUTION', 'unexpected')
    assert task_queue.execution_mode() == 'inline'


def test_enqueue_sends_only_the_assessment_identifier(monkeypatch):
    assessment_id = uuid4()
    sent = {}
    monkeypatch.setattr(assessment_tasks.mark_assessment, 'apply_async',
                        lambda **kwargs: sent.update(kwargs))

    task_queue.enqueue_assessment(assessment_id)

    assert sent['args'] == [str(assessment_id)]
    assert sent['queue'] == 'assessments'
    assert sent['task_id'] == f'assessment:{assessment_id}'
    assert sent['ignore_result'] is True


def test_enqueue_translates_broker_failure_without_running_inline(monkeypatch):
    monkeypatch.setattr(assessment_tasks.mark_assessment, 'apply_async',
                        lambda **_kwargs: (_ for _ in ()).throw(OperationalError('offline')))
    with pytest.raises(task_queue.QueueUnavailable):
        task_queue.enqueue_assessment(uuid4())


def test_worker_runs_one_idempotent_database_job(monkeypatch):
    assessment_id = uuid4()
    called = []
    monkeypatch.setattr(assessment_tasks.assessments, 'run_assessment',
                        lambda job_id: called.append(job_id))

    assessment_tasks.mark_assessment.run(str(assessment_id))

    assert called == [assessment_id]


def test_worker_records_a_soft_timeout_without_retrying_provider(monkeypatch):
    assessment_id = uuid4()
    failed = []
    monkeypatch.setattr(assessment_tasks.assessments, 'run_assessment',
                        lambda _job_id: (_ for _ in ()).throw(SoftTimeLimitExceeded()))
    def fail_mark(job_id, code):
        failed.append((job_id, code))
        return {'id': job_id, 'status': 'failed'}
    monkeypatch.setattr(assessment_tasks.assessments, 'fail_assessment', fail_mark)

    assessment_tasks.mark_assessment.run(str(assessment_id))

    assert failed == [(assessment_id, 'timeout')]


def test_worker_retries_only_memory_finalization_after_the_mark_is_saved(monkeypatch):
    assessment_id = uuid4()
    monkeypatch.setattr(assessment_tasks.assessments, 'run_assessment', lambda _job_id: {
        'id': assessment_id, 'status': 'completed', 'finalization_status': 'failed',
    })
    retried = []
    class RetrySignal(Exception):
        pass
    monkeypatch.setattr(assessment_tasks.mark_assessment, 'retry',
                        lambda **kwargs: (retried.append(kwargs), RetrySignal())[1])

    with pytest.raises(RetrySignal):
        assessment_tasks.mark_assessment.run(str(assessment_id))

    assert retried == [{'countdown': 5, 'max_retries': 5}]


def test_broker_calls_are_bounded_so_a_hung_redis_cannot_hang_a_submission():
    from backend.app.celery_app import celery_app
    options = celery_app.conf.broker_transport_options
    assert 0 < options['socket_connect_timeout'] <= 5
    # Above Kombu's 1 s BRPOP poll, so idle workers do not time out.
    assert 1 < options['socket_timeout'] <= 5
    assert celery_app.conf.broker_connection_timeout <= 5


def test_queued_jobs_wait_longer_than_claimed_jobs_only_with_a_durable_queue(monkeypatch):
    from backend.app.services import assessments
    monkeypatch.setenv('MATH_MATE_ASSESSMENT_EXECUTION', 'inline')
    assert assessments.queue_timeout_seconds() == assessments.PROCESSING_TIMEOUT_SECONDS
    monkeypatch.setenv('MATH_MATE_ASSESSMENT_EXECUTION', 'celery')
    monkeypatch.delenv('MATH_MATE_ASSESSMENT_QUEUE_TIMEOUT_SECONDS', raising=False)
    assert assessments.queue_timeout_seconds() == 600
    monkeypatch.setenv('MATH_MATE_ASSESSMENT_QUEUE_TIMEOUT_SECONDS', '30')
    assert assessments.queue_timeout_seconds() == assessments.PROCESSING_TIMEOUT_SECONDS
    sql = assessments.stale_condition('a')
    assert "a.status = 'processing'" in sql and "a.status = 'pending'" in sql


def test_a_visual_job_that_never_reached_the_model_can_be_retried():
    from backend.app.services.assessments import can_retry
    assert can_retry('failed', 0, 'interrupted', True)
    assert can_retry('failed', 1, 'queue_unavailable', True)
    assert not can_retry('failed', 1, 'interrupted', True)
    assert can_retry('failed', 1, 'interrupted', False)
    assert not can_retry('failed', 2, 'interrupted', False)
    assert not can_retry('completed', 0, None, False)


def test_saving_a_paid_mark_retries_a_dropped_database_connection(monkeypatch):
    import psycopg
    from backend.app.services import assessments
    calls = []
    def flaky(*_args):
        calls.append(1)
        if len(calls) < 3:
            raise psycopg.OperationalError('connection lost')
        return {'id': 'saved'}
    monkeypatch.setattr(assessments, 'store_result', flaky)
    monkeypatch.setattr(assessments.time, 'sleep', lambda _seconds: None)
    assert assessments._store_durably({'id': uuid4()}, None, None) == {'id': 'saved'}
    assert len(calls) == 3


def test_saving_a_paid_mark_gives_up_after_bounded_attempts(monkeypatch):
    import psycopg
    from backend.app.services import assessments
    calls = []
    def down(*_args):
        calls.append(1)
        raise psycopg.OperationalError('database down')
    monkeypatch.setattr(assessments, 'store_result', down)
    monkeypatch.setattr(assessments.time, 'sleep', lambda _seconds: None)
    with pytest.raises(psycopg.OperationalError):
        assessments._store_durably({'id': uuid4()}, None, None)
    assert len(calls) == assessments.STORE_ATTEMPTS


class StubPool:
    """Stands in for psycopg's pool, which closes for good when opening times out."""
    full = True

    def __init__(self, **_kwargs):
        pass

    def open(self, wait, timeout):
        if StubPool.full:
            raise PoolTimeout('pool initialization incomplete')


@pytest.fixture
def stub_pool(monkeypatch):
    monkeypatch.setattr(db, 'ConnectionPool', StubPool)
    monkeypatch.setattr(db, 'connection_settings', dict)
    monkeypatch.setattr(db, '_pool', None)
    monkeypatch.setattr(StubPool, 'full', True)


def test_a_pool_that_could_not_open_is_discarded_and_can_be_opened_later(stub_pool, monkeypatch):
    with pytest.raises(PoolTimeout):
        db.start_pool(max_size=1)
    assert db._pool is None
    monkeypatch.setattr(StubPool, 'full', False)
    db.start_pool(max_size=1)
    assert isinstance(db._pool, StubPool)


def test_a_worker_that_started_without_a_connection_recovers_on_a_later_job(stub_pool, monkeypatch):
    celery_app.open_worker_database_pool()  # logs the failure; the child keeps running
    assert db._pool is None
    monkeypatch.setattr(assessment_tasks, 'ensure_worker_database_pool', celery_app.ensure_worker_database_pool)
    ran, retried = [], []
    monkeypatch.setattr(assessment_tasks.assessments, 'run_assessment', ran.append)
    class RetrySignal(Exception):
        pass
    monkeypatch.setattr(assessment_tasks.mark_assessment, 'retry',
                        lambda **kwargs: (retried.append(kwargs), RetrySignal())[1])
    job = uuid4()
    with pytest.raises(RetrySignal):
        assessment_tasks.mark_assessment.run(str(job))
    assert ran == [] and retried[0]['countdown'] == 5

    monkeypatch.setattr(StubPool, 'full', False)
    assessment_tasks.mark_assessment.run(str(job))
    assert ran == [job]


def test_infrastructure_retries_end_before_a_queued_job_is_given_up():
    waits = assessment_tasks.INFRASTRUCTURE_RETRY_SECONDS
    # Each try can also spend 10 s waiting for a connection.
    assert 300 <= sum(waits) + 10 * (len(waits) + 1) < 600
