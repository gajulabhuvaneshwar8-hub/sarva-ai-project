"""In-memory sliding-window rate limiter for API and authentication endpoints.

Note: For horizontally scaled multi-worker production deployments, replace the
process-local store with Redis/Upstash so limits apply globally across replicas.
"""

from collections import defaultdict, deque
import time
from typing import Callable

from fastapi import Depends, HTTPException, Request, status

from app.config import Settings, get_settings


class SlidingWindowRateLimiter:
    """Lightweight sliding-window request rate limiter keyed by client identity."""

    def __init__(self, max_requests: int, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> tuple[bool, int]:
        """Return (allowed, retry_after_seconds) for the given client key."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        bucket = self._buckets[key]
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= self.max_requests:
            retry_after = max(1, int(self.window_seconds - (now - bucket[0])) + 1)
            return False, retry_after

        bucket.append(now)
        return True, 0

    def reset(self) -> None:
        """Clear recorded windows (used in tests)."""
        self._buckets.clear()


_global_limiter = SlidingWindowRateLimiter(max_requests=60, window_seconds=60)
_auth_limiter = SlidingWindowRateLimiter(max_requests=20, window_seconds=60)


def _client_key(request: Request, scope: str) -> str:
    user_id = getattr(request.state, "user_id", None)
    if user_id:
        return f"{scope}:user:{user_id}"
    forwarded = request.headers.get("X-Forwarded-For")
    ip = forwarded.split(",")[0].strip() if forwarded else (
        request.client.host if request.client else "unknown"
    )
    return f"{scope}:ip:{ip}"


def rate_limit_dependency(scope: str = "api") -> Callable:
    """Return a FastAPI dependency enforcing configured per-minute rate limits."""

    async def _enforce(
        request: Request,
        settings: Settings = Depends(get_settings),
    ) -> None:
        limiter = _auth_limiter if scope == "auth" else _global_limiter
        limiter.max_requests = (
            settings.auth_rate_limit_per_minute if scope == "auth" else settings.rate_limit_per_minute
        )
        allowed, retry_after = limiter.check(_client_key(request, scope))
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Rate limit exceeded. Please wait before retrying.",
                headers={"Retry-After": str(retry_after)},
            )

    return _enforce
