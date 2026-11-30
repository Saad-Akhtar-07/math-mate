"""Broker-neutral assessment dispatch.

The web process publishes UUIDs only. Celery/SQS/Redis results are deliberately
ignored because the assessment row in Supabase is the source of truth.
"""

import os

from kombu.exceptions import KombuError, OperationalError


class QueueUnavailable(RuntimeError):
    pass


def execution_mode():
    value = os.getenv('MATH_MATE_ASSESSMENT_EXECUTION', 'inline').strip().lower()
    return value if value in ('inline', 'celery') else 'inline'


def enqueue_assessment(assessment_id):
    # Delay the task import so API startup and ordinary unit tests do not open a
    # broker connection or require the worker to be running.
    from ..tasks.assessments import mark_assessment

    try:
        mark_assessment.apply_async(
            args=[str(assessment_id)],
            queue=os.getenv('MATH_MATE_ASSESSMENT_QUEUE', 'assessments'),
            task_id=f'assessment:{assessment_id}',
            ignore_result=True,
        )
    except (KombuError, OperationalError, OSError) as error:
        raise QueueUnavailable('The marking queue is unavailable.') from error
