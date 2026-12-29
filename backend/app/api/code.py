"""Protected Code Validation and Isolated Sandbox Execution endpoints (/api/v1/code)."""

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.config import Settings, get_settings
from app.schemas.code import (
    CodeExecuteRequest,
    CodeExecuteResponse,
    CodeStatusResponse,
    CodeValidateRequest,
    CodeValidateResponse,
)
from app.security.rate_limit import (
    rate_limit_dependency,
    user_rate_limit_dependency,
)
from app.security.supabase_auth import AuthenticatedUser, get_current_user
from app.services.code_sandbox.client import (
    MAX_CODE_BYTES,
    SUPPORTED_SANDBOX_LANGUAGES,
    SandboxClient,
    SandboxNotConfiguredError,
    SandboxRequestError,
    SandboxTimeoutError,
    get_sandbox_status,
    validate_code_submission,
)

router = APIRouter(
    prefix="/code",
    tags=["Code Sandbox"],
    dependencies=[Depends(rate_limit_dependency("api"))],
)


def get_sandbox_client(settings: Settings = Depends(get_settings)) -> SandboxClient:
    return SandboxClient(settings)


@router.get("/status", response_model=CodeStatusResponse)
async def code_status(settings: Settings = Depends(get_settings)) -> CodeStatusResponse:
    """Return non-sensitive sandbox readiness and resource limits."""
    data = get_sandbox_status(settings)
    if settings.is_production:
        data = {**data, "missing_env_vars": []}
    return CodeStatusResponse(**data)


@router.post(
    "/validate",
    response_model=CodeValidateResponse,
    dependencies=[Depends(user_rate_limit_dependency("api"))],
)
async def code_validate(
    payload: CodeValidateRequest,
    _auth_user: AuthenticatedUser = Depends(get_current_user),
) -> CodeValidateResponse:
    """Perform safe static syntax validation (never executes user code)."""
    result = validate_code_submission(payload.language, payload.code)
    return CodeValidateResponse(
        valid=result.valid,
        language=result.language,
        error_message=result.error_message,
        error_line=result.error_line,
        error_column=result.error_column,
    )


@router.post(
    "/execute",
    response_model=CodeExecuteResponse,
    dependencies=[Depends(user_rate_limit_dependency("expensive"))],
)
async def code_execute(
    payload: CodeExecuteRequest,
    _request: Request,
    _auth_user: AuthenticatedUser = Depends(get_current_user),
    client: SandboxClient = Depends(get_sandbox_client),
) -> CodeExecuteResponse:
    """Forward validated code strictly to the isolated sandbox microservice.

    Fails closed (HTTP 503) when the sandbox service is not configured. Never executes
    user code inside the FastAPI server process or on the host.
    """
    lang = payload.language.strip().lower()
    if lang not in SUPPORTED_SANDBOX_LANGUAGES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Unsupported language '{lang}'. Currently supported: python.",
        )

    if not payload.code.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Code cannot be empty.",
        )

    if len(payload.code.encode("utf-8")) > MAX_CODE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"Code exceeds maximum allowed size ({MAX_CODE_BYTES} bytes).",
        )

    if not client.is_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Code sandbox service is not configured.",
        )

    try:
        res = await client.execute(
            language=lang,
            code=payload.code,
            timeout_seconds=payload.timeout_seconds,
        )
    except SandboxNotConfiguredError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Code sandbox service is not configured.",
        ) from exc
    except SandboxTimeoutError as exc:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail=str(exc),
        ) from exc
    except SandboxRequestError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    return CodeExecuteResponse(
        execution_id=res.execution_id,
        status=res.status,
        stdout=res.stdout,
        stderr=res.stderr,
        exit_code=res.exit_code,
        execution_time_ms=res.execution_time_ms,
        language=res.language,
        truncated=res.truncated,
    )
