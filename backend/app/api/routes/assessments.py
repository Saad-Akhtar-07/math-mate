"""AI marking endpoints.

In worker mode the API commits and queues an assessment, then the client polls
that assessment's URL. ``?wait=true`` remains as a compatibility/debug path.
"""

from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Response

from ..dependencies import User
from ...schemas.tutoring import RequestAssessment
from ...services import assessments
from ...services import task_queue

router = APIRouter(prefix='/api/v1/me')


@router.post('/responses/{part_id}/assessments', status_code=202)
def request_assessment(part_id: str, body: RequestAssessment, owner: User, background: BackgroundTasks,
                       response: Response, wait: bool = Query(False)):
    if wait or task_queue.execution_mode() == 'inline':
        schedule = background.add_task
    else:
        schedule = lambda _function, assessment_id: task_queue.enqueue_assessment(assessment_id)
    try:
        result = assessments.request_assessment(part_id, body, owner, schedule, wait)
    except task_queue.QueueUnavailable:
        raise HTTPException(
            503,
            'Marking is temporarily unavailable. Your work is saved; please try again shortly.',
            headers={'Retry-After': '2'},
        ) from None
    if result['status'] not in ('pending', 'processing'):
        response.status_code = 200
    else:
        response.headers['Location'] = f"/api/v1/me/assessments/{result['id']}"
        response.headers['Retry-After'] = '1'
    return result


@router.get('/assessments')
def list_assessments(owner: User, topic_number: str = Query(max_length=20)):
    return assessments.list_assessments(owner, topic_number)


@router.get('/assessments/{assessment_id}')
def get_assessment(assessment_id: UUID, owner: User):
    return assessments.get_assessment(owner, assessment_id)
