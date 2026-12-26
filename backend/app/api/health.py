"""Health and readiness endpoints."""

from datetime import datetime, timezone

from fastapi import APIRouter
from pydantic import BaseModel

from app.config import get_settings
from app.database import check_database_connection

router = APIRouter(tags=["Health"])


class HealthResponse(BaseModel):
    status: str
    app_name: str
    version: str
    environment: str
    timestamp: str


class ReadinessResponse(BaseModel):
    status: str
    app_name: str
    version: str
    environment: str
    database: str
    configured_providers: dict[str, bool]
    missing_credentials: list[str]
    timestamp: str


@router.get("/health", response_model=HealthResponse, summary="Liveness check")
async def health_check() -> HealthResponse:
    """Return service liveness status without touching external dependencies."""
    settings = get_settings()
    return HealthResponse(
        status="ok",
        app_name=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        timestamp=datetime.now(timezone.utc).isoformat(),
    )


@router.get("/health/ready", response_model=ReadinessResponse, summary="Readiness check")
async def readiness_check() -> ReadinessResponse:
    """Report database connectivity and non-sensitive provider configuration flags."""
    settings = get_settings()
    db_ok, db_status = await check_database_connection()
    return ReadinessResponse(
        status="ready" if db_ok else "degraded",
        app_name=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        database=db_status,
        configured_providers=settings.provider_status(),
        missing_credentials=settings.missing_credentials(),
        timestamp=datetime.now(timezone.utc).isoformat(),
    )
