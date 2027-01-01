"""Focused tests for Multi-Language Sandbox, PDF Export, Smart Summarizer, and Video Explainer."""

from datetime import datetime, timedelta, timezone
from io import BytesIO
import json
from uuid import uuid4

from httpx import AsyncClient
import jwt
import pytest
from reportlab.pdfgen import canvas

from app.api.study import get_study_llm_provider
from app.config import Settings, get_settings
from app.main import app
from app.security.rate_limit import _expensive_limiter, _global_limiter, reset_rate_limit_state
from app.services.ai.providers import LLMProvider, LLMResult
from app.services.code_sandbox.client import (
    SUPPORTED_SANDBOX_LANGUAGES,
    validate_code_submission,
)

TEST_JWT_SECRET = "study-enhancements-test-secret-32-bytes!!"


def _settings(**overrides) -> Settings:
    defaults = {
        "_env_file": None,
        "environment": "test",
        "supabase_url": "https://example-project.supabase.co",
        "supabase_anon_key": "public-key",
        "supabase_jwt_secret": TEST_JWT_SECRET,
        "supabase_jwt_audience": "authenticated",
        "gemini_api_key": "synth-key",
        "database_url": "postgresql+asyncpg://test_user:Synthetic-Prod-Pass-1!@db.sarvaai.example:5432/sarvaai",
        "database_sync_url": "postgresql+psycopg://test_user:Synthetic-Prod-Pass-1!@db.sarvaai.example:5432/sarvaai",
    }
    defaults.update(overrides)
    return Settings(**defaults)


def _token() -> str:
    return jwt.encode(
        {
            "sub": str(uuid4()),
            "aud": "authenticated",
            "iss": "https://example-project.supabase.co/auth/v1",
            "exp": datetime.now(timezone.utc) + timedelta(minutes=20),
        },
        TEST_JWT_SECRET,
        algorithm="HS256",
    )


def _make_sample_pdf(text: str = "Photosynthesis converts light energy into chemical energy inside chloroplasts.") -> bytes:
    buf = BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, text)
    c.save()
    return buf.getvalue()


class _FakeLLM(LLMProvider):
    provider_name = "gemini"
    model_name = "gemini-3.5-flash-lite"

    def __init__(self, reply: str, configured: bool = True) -> None:
        self._reply = reply
        self._configured = configured

    def is_configured(self) -> bool:
        return self._configured

    async def generate(self, *, system_prompt: str, history: list, user_message: str) -> LLMResult:
        return LLMResult(
            text=self._reply,
            provider=self.provider_name,
            model=self.model_name,
            prompt_tokens=10,
            completion_tokens=20,
            total_tokens=30,
            latency_ms=25,
        )

    async def stream(self, *, system_prompt: str, history: list, user_message: str):
        yield ""


@pytest.fixture(autouse=True)
def _cleanup():
    reset_rate_limit_state()
    _global_limiter.reset()
    _expensive_limiter.reset()
    yield
    app.dependency_overrides.clear()
    reset_rate_limit_state()
    _global_limiter.reset()
    _expensive_limiter.reset()


def test_multilanguage_sandbox_supported_languages_and_validation() -> None:
    assert list(SUPPORTED_SANDBOX_LANGUAGES) == ["python", "javascript", "c", "java"]
    assert validate_code_submission("javascript", "console.log(1);").valid is True
    assert validate_code_submission("c", "int main(){return 0;}").valid is True
    assert validate_code_submission("java", "class Main {}").valid is True
    assert validate_code_submission("bash", "echo hi").valid is False


async def test_study_export_pdf_returns_valid_pdf(async_client: AsyncClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}

    # Empty content -> 400
    bad = await async_client.post(
        "/api/v1/study/export-pdf",
        headers=headers,
        json={"title": "Empty", "language": "en"},
    )
    assert bad.status_code == 400

    # Valid export -> 200 PDF bytes
    resp = await async_client.post(
        "/api/v1/study/export-pdf",
        headers=headers,
        json={
            "title": "DBMS Normalization Notes",
            "subtitle": "BTech Semester 4",
            "language": "both",
            "content_english": "1NF removes repeating groups.",
            "content_telugu": "1NF రిపీటింగ్ గ్రూపులను తొలగిస్తుంది.",
        },
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/pdf")
    assert resp.content.startswith(b"%PDF-")


async def test_study_summarize_pdf_and_text_with_validation(async_client: AsyncClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}
    fake_json = json.dumps(
        {
            "tldr": "Plants convert light into chemical energy.",
            "key_points": ["Occurs in chloroplasts.", "Produces glucose and oxygen."],
            "exam_tips": ["Remember the balanced equation."],
        }
    )
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(fake_json)

    # Unauthenticated -> 401
    assert (
        await async_client.post("/api/v1/study/summarize", data={"text": "x" * 30})
    ).status_code == 401

    # Invalid file -> 422
    bad_file = await async_client.post(
        "/api/v1/study/summarize",
        headers=headers,
        files={"file": ("notes.txt", b"hello world", "text/plain")},
    )
    assert bad_file.status_code == 422

    # Valid pasted text -> 200
    text_resp = await async_client.post(
        "/api/v1/study/summarize",
        headers=headers,
        data={"text": "Photosynthesis converts sunlight into energy in green plants.", "language": "en"},
    )
    assert text_resp.status_code == 200
    data = text_resp.json()
    assert data["source_type"] == "text"
    assert "light" in data["tldr"]
    assert len(data["key_points"]) == 2
    assert len(data["exam_tips"]) == 1

    # Valid uploaded PDF -> 200
    pdf_bytes = _make_sample_pdf()
    pdf_resp = await async_client.post(
        "/api/v1/study/summarize",
        headers=headers,
        files={"file": ("chapter1.pdf", pdf_bytes, "application/pdf")},
        data={"language": "both"},
    )
    assert pdf_resp.status_code == 200
    assert pdf_resp.json()["source_type"] == "pdf"
    assert pdf_resp.json()["filename"] == "chapter1.pdf"


async def test_study_explain_video_slides_and_tts_fallback(
    async_client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}

    slides_json = json.dumps(
        {
            "title": "Photosynthesis Basics",
            "slides": [
                {
                    "slide_number": 1,
                    "title": "What is Photosynthesis?",
                    "bullet_points": ["Converts sunlight to food", "Happens in leaves"],
                    "narration_script": "Photosynthesis is how plants make food from sunlight.",
                },
                {
                    "slide_number": 2,
                    "title": "Key Inputs",
                    "bullet_points": ["Sunlight", "Water", "Carbon Dioxide"],
                    "narration_script": "Plants need sunlight, water, and carbon dioxide.",
                },
            ],
        }
    )
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(slides_json)

    async def _no_tts(text: str, language: str):
        return None

    monkeypatch.setattr(
        "app.services.study.video_explainer.synthesize_edge_tts_mp3",
        _no_tts,
    )

    pdf_bytes = _make_sample_pdf()
    resp = await async_client.post(
        "/api/v1/study/explain-video",
        headers=headers,
        files={"file": ("bio.pdf", pdf_bytes, "application/pdf")},
        data={"language": "en"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["title"] == "Photosynthesis Basics"
    assert len(body["slides"]) == 2
    assert body["slides"][0]["audio_base64"] is None
    assert body["tts_available"] is False
    assert body["tts_note"] is not None
