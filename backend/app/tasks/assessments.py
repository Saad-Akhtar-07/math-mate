"""Celery entry point for one idempotent assessment job."""

import logging
from uuid import UUID

from billiard.exceptions import SoftTimeLimitExceeded

from ..celery_app import celery_app
from ..services import assessments

logger = logging.getLogger(__name__)


@celery_app.task(
    name='math_mate.assessments.mark.v1',
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    ignore_result=True,
)
def mark_assessment(self, assessment_id):
    """Mark one database job. Duplicate messages safely find no pending row."""
    job_id = UUID(str(assessment_id))
    logger.info('Assessment task started', extra={'assessment_id': str(job_id), 'task_id': self.request.id})
    try:
        result = assessments.run_assessment(job_id)
    except SoftTimeLimitExceeded:
        failed_mark = assessments.fail_assessment(job_id, 'timeout')
        if not failed_mark:
            assessments.fail_finalization(job_id, 'timeout')
        logger.warning('Assessment task reached its soft time limit',
                       extra={'assessment_id': str(job_id), 'task_id': self.request.id})
        if not failed_mark:
            raise self.retry(countdown=5, max_retries=5)
        return
    except Exception as error:
        # A retry cannot repeat a paid call: a claimed row stays processing, and
        # a stored result is completed and can only enter finalization.
        logger.exception('Assessment task infrastructure failed',
                         extra={'assessment_id': str(job_id), 'task_id': self.request.id})
        raise self.retry(exc=error, countdown=5, max_retries=5)
    if result and result.get('finalization_status') == 'failed':
        logger.warning('Assessment mark saved; memory finalization will retry',
                       extra={'assessment_id': str(job_id), 'task_id': self.request.id})
        raise self.retry(countdown=5, max_retries=5)
    if result:
        logger.info('Assessment task finished', extra={
            'assessment_id': str(job_id), 'task_id': self.request.id, 'status': result['status'],
        })
    else:
        logger.info('Assessment task skipped because it was already handled',
                    extra={'assessment_id': str(job_id), 'task_id': self.request.id})
