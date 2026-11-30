"""Assessment queue boundaries. These tests use no database, broker, or AI provider."""

from uuid import uuid4

import pytest
from billiard.exceptions import SoftTimeLimitExceeded
from kombu.exceptions import OperationalError

from backend.app.services import task_queue
from backend.app.tasks import assessments as assessment_tasks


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
