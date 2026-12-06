"""Private, compact dashboard projection."""

from fastapi import APIRouter, Query

from ..dependencies import User
from ...services import dashboard

router = APIRouter(prefix='/api/v1/me')


@router.get('/dashboard')
def progress(owner: User, topic_number: str = Query(max_length=20)):
    return dashboard.progress(owner, topic_number)


@router.get('/overview')
def overview(owner: User, utc_offset_minutes: int = Query(default=0, ge=-720, le=840)):
    return dashboard.overview(owner, utc_offset_minutes)
