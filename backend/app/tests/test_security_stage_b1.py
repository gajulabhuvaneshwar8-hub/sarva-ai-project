"""Focused security regression tests for SarvaAI P1.4.6 Stage B-1 (B4, B5, B9)."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import UUID, uuid4

from httpx import ASGITransport, AsyncClient
import pytest
from starlette.requests import Request

from app.config import Settings
from app.main import create_app
from app.security.audit import record_audit_event


def _make_request(*, client_host: str = "198.51.100.10", forwarded_for: str | None = None) -> Request:
    headers: list[tuple[bytes, bytes]] = []
    if forwarded_for is not None:
        headers.append((b"x-forwarded-for", forwarded_for.encode("latin-1")))
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/v1/auth/me",
        "headers": headers,
        "client": (client_host, 12345),
    }
    return Request(scope)


async def test_b4_audit_ignores_spoofed_forwarded_for_when_proxy_untrusted() -> None:
    added: list = []
    mock_db = AsyncMock()
    mock_db.add = MagicMock(side_effect=added.append)

    req = _make_request(client_host="198.51.100.10", forwarded_for="203.0.113.99, 10.0.0.1")
    with patch("app.security.audit.get_settings", return_value=SimpleNamespace(trust_proxy_headers=False)):
        await record_audit_event(
            mock_db,
            user_id=uuid4(),
            action="profile_updated",
            resource_type="user_profile",
            request=req,
        )
    assert len(added) == 1
    assert added[0].ip_address == "198.51.100.10"


async def test_b4_audit_uses_forwarded_for_when_proxy_trusted() -> None:
    added: list = []
    mock_db = AsyncMock()
    mock_db.add = MagicMock(side_effect=added.append)

    req = _make_request(client_host="10.0.0.1", forwarded_for="203.0.113.55, 10.0.0.1")
    with patch("app.security.audit.get_settings", return_value=SimpleNamespace(trust_proxy_headers=True)):
        await record_audit_event(
            mock_db,
            user_id=uuid4(),
            action="profile_updated",
            resource_type="user_profile",
            request=req,
        )
    assert len(added) == 1
    assert added[0].ip_address == "203.0.113.55"

    # Explicit override also remains supported without breaking callers
    added.clear()
    await record_audit_event(
        mock_db,
        user_id=uuid4(),
        action="profile_updated",
        resource_type="user_profile",
        request=req,
        trust_proxy_headers=False,
    )
    assert added[0].ip_address == "10.0.0.1"


async def test_b5_request_id_validation_and_dev_headers() -> None:
    dev_settings = Settings(
        environment="development",
        cors_origins="http://localhost:5173",
    )
    with patch("app.main.get_settings", return_value=dev_settings):
        dev_app = create_app()
    async with AsyncClient(transport=ASGITransport(app=dev_app), base_url="http://test") as client:
        ok = await client.get("/api/v1/health", headers={"X-Request-ID": "req_123.abc-456"})
        assert ok.status_code == 200
        assert ok.headers["x-request-id"] == "req_123.abc-456"
        assert "strict-transport-security" not in ok.headers
        assert ok.headers["content-security-policy"] == "default-src 'none'; frame-ancestors 'none'"

        bad_chars = await client.get("/api/v1/health", headers={"X-Request-ID": "bad id!<script>"})
        assert bad_chars.headers["x-request-id"] != "bad id!<script>"
        UUID(bad_chars.headers["x-request-id"])

        oversized = "a" * 65
        too_long = await client.get("/api/v1/health", headers={"X-Request-ID": oversized})
        assert too_long.headers["x-request-id"] != oversized
        UUID(too_long.headers["x-request-id"])

        # Dev docs remain usable without restrictive API CSP
        docs = await client.get("/docs")
        assert docs.status_code == 200
        assert "content-security-policy" not in docs.headers


async def test_b5_production_hsts_cors_guard_and_preflight() -> None:
    bad_prod = Settings(environment="production", cors_origins="*")
    with patch("app.main.get_settings", return_value=bad_prod):
        with pytest.raises(ValueError, match="Wildcard '\\*' CORS"):
            create_app()

    good_prod = Settings(environment="production", cors_origins="https://app.sarvaai.example")
    with patch("app.main.get_settings", return_value=good_prod):
        prod_app = create_app()
    async with AsyncClient(transport=ASGITransport(app=prod_app), base_url="https://api.test") as client:
        resp = await client.get("/api/v1/health")
        assert resp.status_code == 200
        assert resp.headers["strict-transport-security"] == "max-age=31536000; includeSubDomains"
        assert resp.headers["content-security-policy"] == "default-src 'none'; frame-ancestors 'none'"

        preflight = await client.options(
            "/api/v1/health",
            headers={
                "Origin": "https://app.sarvaai.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == "https://app.sarvaai.example"


def test_b9_log_redaction_removes_complete_synthetic_credentials() -> None:
    import logging
    from app.utils.logging import JsonFormatter, SecretRedactionFilter

    flt = SecretRedactionFilter()
    formatter = JsonFormatter()

    cases = [
        ("Authorization: Bearer fake.jwt.signature", ["Bearer", "fake.jwt.signature"]),
        ("Upstream header had Bearer fake.jwt.signature failed", ["Bearer", "fake.jwt.signature"]),
        ("Google error AIzaFakeSyntheticKey123456789 rejected", ["AIzaFakeSyntheticKey123456789"]),
        ("Tavily error tvly-fake-synthetic-key rejected", ["tvly-fake-synthetic-key"]),
        ("api_key=synth_key_99 password=synth_pw_88 secret=synth_sec_77", ["synth_key_99", "synth_pw_88", "synth_sec_77"]),
    ]
    for msg, forbidden_tokens in cases:
        rec = logging.LogRecord("test", logging.WARNING, __file__, 1, msg, (), None)
        assert flt.filter(rec) is True
        formatted = formatter.format(rec)
        for tok in forbidden_tokens:
            assert tok not in formatted, f"'{tok}' leaked in: {formatted}"
        assert "[REDACTED]" in formatted

    normal = logging.LogRecord("test", logging.INFO, __file__, 1, "Request completed in 42 ms", (), None)
    assert flt.filter(normal) is True
    assert normal.getMessage() == "Request completed in 42 ms"


def test_b9_log_redaction_covers_basic_auth_and_exception_tracebacks() -> None:
    import json
    import logging
    import sys
    from app.utils.logging import JsonFormatter, SecretRedactionFilter

    flt = SecretRedactionFilter()
    formatter = JsonFormatter()

    # Basic and Bearer Authorization header redaction (scheme + credential removed)
    for msg, forbidden in (
        ("Authorization: Basic dXNlcjpzZWNyZXQ=", ["Basic", "dXNlcjpzZWNyZXQ="]),
        ("authorization=basic dXNlcjpzZWNyZXQ=", ["basic", "dXNlcjpzZWNyZXQ="]),
        ("Authorization: Bearer fake.jwt.signature", ["Bearer", "fake.jwt.signature"]),
    ):
        rec = logging.LogRecord("test", logging.WARNING, __file__, 1, msg, (), None)
        assert flt.filter(rec) is True
        formatted = formatter.format(rec)
        for tok in forbidden:
            assert tok not in formatted, f"'{tok}' leaked in: {formatted}"
        assert "[REDACTED]" in formatted

    # Exception traceback containing synthetic Bearer token
    try:
        raise RuntimeError("Upstream rejected Bearer fake.jwt.signature during call")
    except RuntimeError:
        exc_bearer = sys.exc_info()
    rec_bearer = logging.LogRecord("test", logging.ERROR, __file__, 1, "Request failed", (), exc_bearer)
    assert flt.filter(rec_bearer) is True
    out_bearer = formatter.format(rec_bearer)
    payload_bearer = json.loads(out_bearer)
    assert "fake.jwt.signature" not in out_bearer
    assert "Bearer" not in payload_bearer["exception"]
    assert "RuntimeError" in payload_bearer["exception"]
    assert "Traceback" in payload_bearer["exception"]
    assert "[REDACTED]" in payload_bearer["exception"]

    # Exception traceback containing synthetic AIza key
    try:
        raise ValueError("Invalid key AIzaFakeSyntheticKey123456789 supplied")
    except ValueError:
        exc_aiza = sys.exc_info()
    rec_aiza = logging.LogRecord("test", logging.ERROR, __file__, 1, "Provider error", (), exc_aiza)
    assert flt.filter(rec_aiza) is True
    out_aiza = formatter.format(rec_aiza)
    payload_aiza = json.loads(out_aiza)
    assert "AIzaFakeSyntheticKey123456789" not in out_aiza
    assert "ValueError" in payload_aiza["exception"]
    assert "Traceback" in payload_aiza["exception"]
    assert "[REDACTED]" in payload_aiza["exception"]
