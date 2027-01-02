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
                    "title": "How Leaves Cook Food!",
                    "bullet_points": ["Sunlight powers the leaf kitchen", "Turns light into sugar"],
                    "analogy": "Think of it like a tiny solar-powered kitchen inside every green leaf!",
                    "narration_script": "Imagine every green leaf is a tiny kitchen cooking food with sunlight!",
                },
                {
                    "slide_number": 2,
                    "title": "3 Simple Ingredients",
                    "bullet_points": ["Sunlight", "Water", "Carbon Dioxide"],
                    "analogy": "Think of it like baking a cake — you need all three ingredients together.",
                    "narration_script": "Just like baking a cake, plants mix sunlight, water, and air.",
                },
            ],
        }
    )
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(slides_json)

    async def _no_tts(text: str, language: str, explanation_style: str = "simple_kid", settings=None):
        return None

    monkeypatch.setattr(
        "app.services.study.video_explainer.synthesize_slide_audio",
        _no_tts,
    )

    pdf_bytes = _make_sample_pdf()
    # Default explanation_style -> simple_kid
    resp = await async_client.post(
        "/api/v1/study/explain-video",
        headers=headers,
        files={"file": ("bio.pdf", pdf_bytes, "application/pdf")},
        data={"language": "en"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["title"] == "Photosynthesis Basics"
    assert body["explanation_style"] == "simple_kid"
    assert body["voice_used"] == "en-IN-NeerjaExpressiveNeural"
    assert len(body["slides"]) == 2
    assert body["slides"][0]["analogy"].startswith("Think of it like")
    assert body["slides"][0]["audio_base64"] is None
    assert body["tts_available"] is False
    assert body["tts_note"] is not None

    # Explicit explanation_style + Telugu voice selection
    te_resp = await async_client.post(
        "/api/v1/study/explain-video",
        headers=headers,
        files={"file": ("bio.pdf", pdf_bytes, "application/pdf")},
        data={"language": "te", "explanation_style": "casual_friend", "video_length": "full"},
    )
    assert te_resp.status_code == 200
    te_body = te_resp.json()
    assert te_body["explanation_style"] == "casual_friend"
    assert te_body["video_length"] == "full"
    assert te_body["voice_used"] == "te-IN-ShrutiNeural"

    # Invalid explanation_style -> 422
    bad_style = await async_client.post(
        "/api/v1/study/explain-video",
        headers=headers,
        files={"file": ("bio.pdf", pdf_bytes, "application/pdf")},
        data={"language": "en", "explanation_style": "invalid_mode"},
    )
    assert bad_style.status_code == 422

    # Invalid video_length -> 422
    bad_len = await async_client.post(
        "/api/v1/study/explain-video",
        headers=headers,
        files={"file": ("bio.pdf", pdf_bytes, "application/pdf")},
        data={"language": "en", "video_length": "tiny"},
    )
    assert bad_len.status_code == 422


def test_video_explainer_voice_mapping_and_prompt_preferences() -> None:
    from app.services.study.summarizer import split_into_chunks
    from app.services.study.video_explainer import (
        _language_instruction,
        _pick_voice,
        _resolve_slide_range,
        _style_instruction,
    )
    from app.services.voice.tts import (
        _PROSODY_BY_STYLE,
        _prepare_warm_speech_text,
        pick_voice_candidates,
    )

    assert _pick_voice("en", "simple_kid") == "en-IN-NeerjaExpressiveNeural"
    assert _pick_voice("en", "exam_focused") == "en-IN-NeerjaExpressiveNeural"
    assert _pick_voice("en", "casual_friend") == "en-IN-NeerjaExpressiveNeural"
    assert pick_voice_candidates("en") == (
        "en-IN-NeerjaExpressiveNeural",
        "en-IN-NeerjaNeural",
        "en-US-AriaNeural",
    )
    assert _pick_voice("te", "simple_kid") == "te-IN-ShrutiNeural"
    assert _pick_voice("te", "casual_friend") == "te-IN-ShrutiNeural"
    assert _pick_voice("both", "simple_kid") == "en-IN-NeerjaExpressiveNeural"
    assert _PROSODY_BY_STYLE["simple_kid"] == ("-3%", "+6Hz")
    assert _PROSODY_BY_STYLE["casual_friend"] == ("-1%", "+4Hz")
    assert _PROSODY_BY_STYLE["exam_focused"] == ("+0%", "+2Hz")
    assert "," in _prepare_warm_speech_text("Think about this... it is like magic — simple!")

    assert _resolve_slide_range("short", 5000) == (5, 6)
    assert _resolve_slide_range("medium", 5000) == (8, 10)
    assert _resolve_slide_range("full", 5000) == (12, 16)
    assert _resolve_slide_range("auto", 25000) == (12, 15)

    # Chunk splitter handles large multi-paragraph docs cleanly with overlap
    big = "\n\n".join(f"Paragraph {i}: " + ("concept " * 400) for i in range(6))
    chunks = split_into_chunks(big, chunk_size=5000, overlap=300)
    assert len(chunks) >= 3
    assert "Paragraph 5:" in chunks[-1]

    assert "10-year-old" in _style_instruction("simple_kid")
    assert "BTech / MBA" in _style_instruction("exam_focused")
    assert "best friend" in _style_instruction("casual_friend")

    assert "STRICTLY ENGLISH" in _language_instruction("en", "simple_kid")
    assert "STRICTLY TELUGU" in _language_instruction("te", "simple_kid")
    assert "ENGLISH + TELUGU MIX" in _language_instruction("both", "simple_kid")


async def test_study_summarize_mapreduce_and_depth(async_client: AsyncClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}

    calls: list[str] = []

    class _CountingLLM(_FakeLLM):
        async def generate(self, *, system_prompt: str, history: list, user_message: str) -> LLMResult:
            calls.append(user_message[:60])
            if "Extract key notes" in user_message:
                return LLMResult(
                    text="Section digest with formulas E=mc^2 and key definitions.",
                    provider=self.provider_name,
                    model=self.model_name,
                    prompt_tokens=10,
                    completion_tokens=10,
                    total_tokens=20,
                    latency_ms=10,
                )
            return LLMResult(
                text=json.dumps(
                    {
                        "tldr": "Full document overview.",
                        "topic_breakdown": [
                            {"topic": "Chapter 1", "details": "Core basics and intuition."},
                            {"topic": "Final Chapter", "details": "Advanced formulas and recap."},
                        ],
                        "key_formulas": ["E = mc^2"],
                        "key_points": ["Point A", "Point B"],
                        "exam_tips": ["Revise Chapter 1 and Final Chapter"],
                    }
                ),
                provider=self.provider_name,
                model=self.model_name,
                prompt_tokens=20,
                completion_tokens=30,
                total_tokens=50,
                latency_ms=15,
            )

    app.dependency_overrides[get_study_llm_provider] = lambda: _CountingLLM("")

    large_text = "\n\n".join(f"Chapter {i}: " + ("important topic detail. " * 250) for i in range(4))
    assert len(large_text) > 15_000

    resp = await async_client.post(
        "/api/v1/study/summarize",
        headers=headers,
        data={"text": large_text, "language": "en", "summary_depth": "comprehensive"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["summary_depth"] == "comprehensive"
    assert body["chunks_processed"] >= 2
    assert len(body["topic_breakdown"]) == 2
    assert body["key_formulas"] == ["E = mc^2"]
    assert len(calls) >= 3  # map calls + final reduce call

    bad_depth = await async_client.post(
        "/api/v1/study/summarize",
        headers=headers,
        data={"text": "Short valid study text for validation.", "summary_depth": "ultra"},
    )
    assert bad_depth.status_code == 422


async def test_voice_tts_endpoint_auth_and_audio(
    async_client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.services.voice.tts import TtsSynthesisResult, pcm_to_wav_bytes

    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}

    assert (
        await async_client.post("/api/v1/voice/tts", json={"text": "Hello", "language": "en"})
    ).status_code == 401

    wav = pcm_to_wav_bytes(b"\x00\x00" * 240, sample_rate=24_000)
    assert wav.startswith(b"RIFF") and b"WAVE" in wav[:16]

    async def _fake_tts(text: str, language: str, explanation_style: str = "simple_kid", settings=None):
        return TtsSynthesisResult(
            audio_bytes=wav,
            mime_type="audio/wav",
            voice_label="gemini:Aoede",
            provider="gemini",
        )

    monkeypatch.setattr("app.api.voice.synthesize_natural_tts", _fake_tts)

    resp = await async_client.post(
        "/api/v1/voice/tts",
        headers=headers,
        json={"text": "Hello friend, how can I help you today?", "language": "en"},
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("audio/wav")
    assert resp.headers["x-sarva-voice"] == "gemini:Aoede"
    assert resp.headers["x-sarva-tts-provider"] == "gemini"
    assert resp.content.startswith(b"RIFF")


async def test_natural_tts_tier_fallback_order(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.services.voice.tts import TtsSynthesisResult, synthesize_natural_tts

    cfg = _settings(gemini_api_key="synth-gemini", elevenlabs_api_key="synth-eleven")
    calls: list[str] = []

    async def _gemini_fail(*args, **kwargs):
        calls.append("gemini")
        return None

    async def _eleven_ok(*args, **kwargs):
        calls.append("elevenlabs")
        return TtsSynthesisResult(b"ID3mp3", "audio/mpeg", "elevenlabs:rachel", "elevenlabs")

    async def _edge_fail(*args, **kwargs):
        calls.append("edge-tts")
        return None

    monkeypatch.setattr("app.services.voice.tts.synthesize_gemini_tts", _gemini_fail)
    monkeypatch.setattr("app.services.voice.tts.synthesize_elevenlabs_tts", _eleven_ok)
    monkeypatch.setattr("app.services.voice.tts.synthesize_edge_tts_fallback", _edge_fail)

    res = await synthesize_natural_tts("Hello world", "en", "simple_kid", settings=cfg)
    assert res is not None
    assert res.provider == "elevenlabs"
    assert res.voice_label == "elevenlabs:rachel"
    assert calls == ["gemini", "elevenlabs"]

    # If ElevenLabs also fails, falls back to edge-tts
    calls.clear()

    async def _eleven_fail(*args, **kwargs):
        calls.append("elevenlabs")
        return None

    async def _edge_ok(*args, **kwargs):
        calls.append("edge-tts")
        return TtsSynthesisResult(
            b"ID3edge",
            "audio/mpeg",
            "edge-tts:en-IN-NeerjaExpressiveNeural",
            "edge-tts",
        )

    monkeypatch.setattr("app.services.voice.tts.synthesize_elevenlabs_tts", _eleven_fail)
    monkeypatch.setattr("app.services.voice.tts.synthesize_edge_tts_fallback", _edge_ok)

    res2 = await synthesize_natural_tts("Hello world", "en", "simple_kid", settings=cfg)
    assert res2 is not None
    assert res2.provider == "edge-tts"
    assert res2.voice_label == "edge-tts:en-IN-NeerjaExpressiveNeural"
    assert calls == ["gemini", "elevenlabs", "edge-tts"]


async def test_study_flashcards_quiz_similar_predict_and_code_dry_run(
    async_client: AsyncClient,
) -> None:
    from app.api.code import get_code_llm_provider

    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}

    # 1. Flashcards
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(
        json.dumps(
            {
                "cards": [
                    {"front": "What is 1NF?", "back": "Atomic column values.", "topic": "DBMS"},
                    {"front": "What is 2NF?", "back": "No partial dependency.", "topic": "DBMS"},
                ]
            }
        )
    )
    fc_resp = await async_client.post(
        "/api/v1/study/flashcards",
        headers=headers,
        json={"text": "DBMS normalization covers 1NF, 2NF, 3NF and BCNF rules.", "language": "en", "count": 6},
    )
    assert fc_resp.status_code == 200
    assert len(fc_resp.json()["cards"]) == 2

    # 2. Quick Quiz (5 MCQs)
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(
        json.dumps(
            {
                "questions": [
                    {
                        "question": f"Sample Q{i}?",
                        "options": ["A", "B", "C", "D"],
                        "correct_index": 1,
                        "explanation": "B is correct.",
                    }
                    for i in range(1, 6)
                ]
            }
        )
    )
    q_resp = await async_client.post(
        "/api/v1/study/quick-quiz",
        headers=headers,
        json={"text": "DBMS normalization covers 1NF, 2NF, 3NF and BCNF rules.", "language": "en"},
    )
    assert q_resp.status_code == 200
    assert len(q_resp.json()["questions"]) == 5

    # 3. Similar Math Problem
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(
        json.dumps(
            {
                "problem": "Differentiate 2x^3 + 5x.",
                "hint": "Use the power rule term by term.",
                "steps": ["d/dx(2x^3)=6x^2", "d/dx(5x)=5"],
                "final_answer": "6x^2 + 5",
            }
        )
    )
    sim_resp = await async_client.post(
        "/api/v1/study/similar-problem",
        headers=headers,
        json={"problem_summary": "Differentiate x^3 + 2x", "concept": "Power rule", "language": "en"},
    )
    assert sim_resp.status_code == 200
    assert sim_resp.json()["final_answer"] == "6x^2 + 5"

    # 4. Predict Exam Questions (2 / 5 / 10 Marks)
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(
        json.dumps(
            {
                "title": "DBMS Exam Predictions",
                "short_2_marks": [{"question": "Define primary key.", "answer_key": "Unique + NOT NULL."}],
                "medium_5_marks": [{"question": "Explain 3NF.", "answer_key": "No transitive dependency."}],
                "essay_10_marks": [{"question": "Compare ACID properties.", "answer_key": "A, C, I, D with examples."}],
            }
        )
    )
    pred_resp = await async_client.post(
        "/api/v1/study/predict-questions",
        headers=headers,
        data={"topic": "DBMS Unit 3 Normalization & Transactions", "language": "en"},
    )
    assert pred_resp.status_code == 200
    pred = pred_resp.json()
    assert len(pred["short_2_marks"]) == 1
    assert len(pred["medium_5_marks"]) == 1
    assert len(pred["essay_10_marks"]) == 1

    # 5. Code Dry-Run Visualizer
    app.dependency_overrides[get_code_llm_provider] = lambda: _FakeLLM(
        json.dumps(
            {
                "summary": "Adds two integers and prints the result.",
                "steps": [
                    {
                        "step": 1,
                        "line": 1,
                        "variables": {"a": "2"},
                        "output_so_far": "",
                        "explanation": "Assigns 2 to a.",
                    },
                    {
                        "step": 2,
                        "line": 2,
                        "variables": {"a": "2", "b": "3"},
                        "output_so_far": "5",
                        "explanation": "Prints a + b.",
                    },
                ],
                "final_output": "5",
            }
        )
    )
    dr_resp = await async_client.post(
        "/api/v1/code/dry-run",
        headers=headers,
        json={"language": "python", "code": "a = 2\nprint(a + 3)", "language_preference": "en"},
    )
    assert dr_resp.status_code == 200
    dr = dr_resp.json()
    assert dr["final_output"] == "5"
    assert len(dr["steps"]) == 2
    assert dr["steps"][1]["variables"]["b"] == "3"


async def test_study_mind_map_and_roadmap(async_client: AsyncClient) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}

    # Unauthenticated -> 401
    assert (
        await async_client.post("/api/v1/study/mind-map", data={"topic_or_text": "DBMS"})
    ).status_code == 401
    assert (
        await async_client.post("/api/v1/study/roadmap", json={"goal": "Data Analyst"})
    ).status_code == 401

    # 1. Mind Map
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(
        json.dumps(
            {
                "root": {
                    "id": "root",
                    "label": "DBMS Normalization",
                    "summary": "Organizing tables to cut redundancy.",
                    "example": "Splitting Student & Course tables.",
                },
                "nodes": [
                    {
                        "id": "n1",
                        "parent_id": "root",
                        "label": "1NF",
                        "summary": "Atomic values in every cell.",
                        "formula_or_key_term": "No repeating groups",
                        "example": "One phone number per row.",
                    },
                    {
                        "id": "n2",
                        "parent_id": "n1",
                        "label": "2NF",
                        "summary": "Remove partial dependencies.",
                        "formula_or_key_term": "Full PK dependency",
                        "example": "Separate order items from products.",
                    },
                    {
                        "id": "n3",
                        "parent_id": "missing_parent",
                        "label": "3NF",
                        "summary": "Remove transitive dependencies.",
                        "formula_or_key_term": "No non-key -> non-key",
                        "example": "Zip code in City lookup table.",
                    },
                ],
            }
        )
    )
    mm_resp = await async_client.post(
        "/api/v1/study/mind-map",
        headers=headers,
        data={"topic_or_text": "DBMS Normalization", "language": "en"},
    )
    assert mm_resp.status_code == 200
    mm = mm_resp.json()
    assert mm["root"]["label"] == "DBMS Normalization"
    assert len(mm["nodes"]) == 3
    # Unknown parent_id safely reparents to root
    assert mm["nodes"][2]["parent_id"] == "root"

    # Empty mind-map -> 400
    assert (
        await async_client.post("/api/v1/study/mind-map", headers=headers, data={"topic_or_text": ""})
    ).status_code == 400

    # 2. Career & Learning Roadmap
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(
        json.dumps(
            {
                "goal": "Full-Stack Developer",
                "overview": "4-week practical path to shipping web apps.",
                "total_weeks": 4,
                "milestones": [
                    {
                        "id": "m1",
                        "phase_title": "HTML, CSS & JS Foundations",
                        "week_range": "Week 1",
                        "description": "Core web layout and async JS.",
                        "skills": ["HTML", "CSS", "JavaScript"],
                        "practice_task": "Build a responsive portfolio page.",
                        "mini_project_idea": "Task Tracker UI",
                        "resources": [
                            {
                                "title": "HTML CSS JS Full Course",
                                "type": "video",
                                "url": "https://www.youtube.com/watch?v=deadfakeid123",
                                "description": "Watch fundamentals visually.",
                            },
                            {
                                "title": "MDN Web Docs",
                                "type": "docs",
                                "url": "https://developer.mozilla.org/en-US/docs",
                                "description": "Core reference documentation.",
                            },
                            {
                                "title": "JavaScript Exercises",
                                "type": "practice",
                                "url": "https://www.hackerrank.com/domains",
                                "description": "Hands-on coding drills.",
                            },
                        ],
                    },
                    {
                        "id": "m2",
                        "phase_title": "React & APIs",
                        "week_range": "Week 2",
                        "description": "Components, hooks, and REST fetch.",
                        "skills": ["React", "TypeScript", "REST"],
                        "practice_task": "Connect a weather dashboard.",
                        "mini_project_idea": "Notes App",
                    },
                ],
            }
        )
    )
    rm_resp = await async_client.post(
        "/api/v1/study/roadmap",
        headers=headers,
        json={
            "goal": "Full-Stack Developer",
            "current_level": "beginner",
            "timeline_weeks": 4,
            "language": "en",
        },
    )
    assert rm_resp.status_code == 200
    rm = rm_resp.json()
    assert rm["goal"] == "Full-Stack Developer"
    assert rm["total_weeks"] == 4
    assert len(rm["milestones"]) == 2
    # Anti-404 safeguard converts hallucinated YouTube deep link to safe search URL
    m1_res = rm["milestones"][0]["resources"]
    assert {r["type"] for r in m1_res} == {"video", "docs", "practice"}
    assert m1_res[0]["url"].startswith("https://www.youtube.com/results?search_query=")
    assert all(r["url"].startswith("https://") for r in m1_res)
    # Missing resources on m2 are automatically populated with 3 valid HTTPS fallbacks
    m2_res = rm["milestones"][1]["resources"]
    assert {r["type"] for r in m2_res} == {"video", "docs", "practice"}
    assert all(r["url"].startswith("https://") for r in m2_res)


async def test_study_explain_video_worked_example_and_source_text(
    async_client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}

    slides_json = json.dumps(
        {
            "title": "Quadratic Equations Walkthrough",
            "slides": [
                {
                    "slide_number": 1,
                    "title": "Solving x^2 - 5x + 6 = 0",
                    "bullet_points": ["Find two numbers multiplying to 6", "They must add to -5"],
                    "analogy": "Think of it like unlocking a padlock with two secret numbers.",
                    "example_problem": "Solve x^2 - 5x + 6 = 0",
                    "example_steps": [
                        "Factor into (x - 2)(x - 3) = 0",
                        "Set x - 2 = 0 -> x = 2",
                        "Set x - 3 = 0 -> x = 3",
                    ],
                    "example_answer": "x = 2 or x = 3",
                    "narration_script": "Let us solve x squared minus 5x plus 6 step by step.",
                }
            ],
        }
    )
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(slides_json)

    async def _no_tts(text: str, language: str, explanation_style: str = "simple_kid", settings=None):
        return None

    monkeypatch.setattr(
        "app.services.study.video_explainer.synthesize_slide_audio",
        _no_tts,
    )

    resp = await async_client.post(
        "/api/v1/study/explain-video",
        headers=headers,
        data={"source_text_input": "Solve x^2 - 5x + 6 = 0 step by step.", "language": "en"},
    )
    assert resp.status_code == 200
    slide = resp.json()["slides"][0]
    assert slide["example_problem"] == "Solve x^2 - 5x + 6 = 0"
    assert len(slide["example_steps"]) == 3
    assert slide["example_answer"] == "x = 2 or x = 3"


async def test_study_solve_math_structured_response_and_validation(
    async_client: AsyncClient,
) -> None:
    app.dependency_overrides[get_settings] = lambda: _settings()
    headers = {"Authorization": f"Bearer {_token()}"}

    math_json = json.dumps(
        {
            "problem_summary": "Find the derivative of x^3 + 2x.",
            "given": "f(x) = x^3 + 2x",
            "concept": "Power rule: d/dx(x^n) = n*x^(n-1)",
            "steps": [
                "Differentiate x^3 to get 3x^2.",
                "Differentiate 2x to get 2.",
                "Combine the terms: 3x^2 + 2.",
            ],
            "final_answer": "f'(x) = 3x^2 + 2",
            "example_check": "At x = 1, slope is 3(1)^2 + 2 = 5.",
        }
    )
    app.dependency_overrides[get_study_llm_provider] = lambda: _FakeLLM(math_json)

    # Unauthenticated -> 401
    assert (
        await async_client.post("/api/v1/study/solve-math", data={"problem": "2+2"})
    ).status_code == 401

    # Empty -> 400
    assert (
        await async_client.post("/api/v1/study/solve-math", headers=headers, data={"problem": ""})
    ).status_code == 400

    # Invalid language -> 422
    assert (
        await async_client.post(
            "/api/v1/study/solve-math",
            headers=headers,
            data={"problem": "2+2", "language": "fr"},
        )
    ).status_code == 422

    # Valid typed problem -> 200
    resp = await async_client.post(
        "/api/v1/study/solve-math",
        headers=headers,
        data={"problem": "Differentiate x^3 + 2x", "language": "en"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["source_type"] == "text"
    assert "Power rule" in data["concept"]
    assert len(data["steps"]) == 3
    assert data["final_answer"] == "f'(x) = 3x^2 + 2"
    assert data["example_check"] is not None
