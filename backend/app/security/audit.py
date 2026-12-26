"""Audit logging helper for sensitive user actions."""

from typing import Any
from uuid import UUID

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.entities import AuditLog


async def record_audit_event(
    db: AsyncSession,
    *,
    user_id: UUID | None,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    request: Request | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    """Persist a non-sensitive audit log record for security traceability."""
    ip_address = None
    if request is not None:
        forwarded = request.headers.get("X-Forwarded-For")
        ip_address = (
            forwarded.split(",")[0].strip()[:64]
            if forwarded
            else (request.client.host[:64] if request.client else None)
        )

    entry = AuditLog(
        user_id=user_id,
        action=action[:100],
        resource_type=resource_type[:60],
        resource_id=resource_id[:100] if resource_id else None,
        ip_address=ip_address,
        metadata_json=metadata,
    )
    db.add(entry)
    await db.commit()
