"""Audit logging helper for sensitive user actions."""

from typing import Any
from uuid import UUID

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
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
    trust_proxy_headers: bool | None = None,
) -> None:
    """Persist a non-sensitive audit log record for security traceability.

    Only consults `X-Forwarded-For` when proxy header trust is explicitly enabled
    (`TRUST_PROXY_HEADERS=true`). When enabled, the deployment reverse proxy MUST
    strip or overwrite untrusted incoming forwarding headers.
    """
    ip_address = None
    if request is not None:
        trust_proxy = (
            get_settings().trust_proxy_headers
            if trust_proxy_headers is None
            else trust_proxy_headers
        )
        if trust_proxy:
            forwarded = request.headers.get("X-Forwarded-For")
            if forwarded:
                first_ip = forwarded.split(",")[0].strip()[:64]
                if first_ip:
                    ip_address = first_ip
        if ip_address is None and request.client and request.client.host:
            ip_address = request.client.host[:64]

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
