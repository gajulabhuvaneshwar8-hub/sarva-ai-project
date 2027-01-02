"""Multi-tier warm, natural Indian female TTS pipeline.

Priority order:
  1. Gemini Native TTS (gemini-2.5-flash-preview-tts, reuses GEMINI_API_KEY)
  2. ElevenLabs (optional, when ELEVENLABS_API_KEY is configured)
  3. edge-tts fallback (sweet female Indian voices only)
"""

import asyncio
import base64
from dataclasses import dataclass
from io import BytesIO
import logging
import re
import wave

import httpx

from app.config import Settings, get_settings

logger = logging.getLogger(__name__)

# Tier 1: Gemini Native TTS (warm, expressive female prebuilt voices)
DEFAULT_GEMINI_TTS_MODEL = "gemini-2.5-flash-preview-tts"
GEMINI_TTS_VOICES_BY_STYLE: dict[str, str] = {
    "simple_kid": "Aoede",       # Soft, expressive storytelling
    "casual_friend": "Zephyr",   # Warm, bright, friendly
    "exam_focused": "Kore",      # Clear, calm, articulate
}
_GEMINI_TTS_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"
_GEMINI_TTS_TIMEOUT_SECONDS = 22.0
_RATE_RE = re.compile(r"rate=(\d+)")

# Tier 2: Optional ElevenLabs multilingual v2
DEFAULT_ELEVENLABS_MODEL = "eleven_multilingual_v2"
DEFAULT_ELEVENLABS_VOICE_ID = "21m00Tcm4TlvDq8ikWAM"  # Rachel (warm female)
_ELEVENLABS_BASE_URL = "https://api.elevenlabs.io/v1/text-to-speech"
_ELEVENLABS_TIMEOUT_SECONDS = 20.0

# Tier 3: edge-tts fallback (strictly sweet female voices)
VOICE_EN_EXPRESSIVE = "en-IN-NeerjaExpressiveNeural"
VOICE_EN_FALLBACK = "en-IN-NeerjaNeural"
VOICE_EN_ARIA_FALLBACK = "en-US-AriaNeural"
VOICE_TE_SWEET = "te-IN-ShrutiNeural"

_TTS_TIMEOUT_SECONDS = 12.0

_PROSODY_BY_STYLE: dict[str, tuple[str, str]] = {
    "simple_kid": ("-3%", "+6Hz"),
    "casual_friend": ("-1%", "+4Hz"),
    "exam_focused": ("+0%", "+2Hz"),
}

_ELLIPSIS_RE = re.compile(r"\.{2,}|…")
_LONG_DASH_RE = re.compile(r"\s*[—–-]{1,2}\s+")
_MULTI_SPACE_RE = re.compile(r"\s{2,}")


@dataclass(frozen=True)
class TtsSynthesisResult:
    audio_bytes: bytes
    mime_type: str
    voice_label: str
    provider: str


def _prepare_warm_speech_text(raw: str) -> str:
    """Add gentle natural pauses between phrases so narration never sounds rushed."""
    text = (raw or "").strip()
    if not text:
        return ""
    text = _ELLIPSIS_RE.sub(", ", text)
    text = _LONG_DASH_RE.sub(", ", text)
    text = re.sub(r"([.!?।])\s*", r"\1  ", text)
    text = _MULTI_SPACE_RE.sub(" ", text).strip()
    return text


def pick_gemini_voice(
    explanation_style: str = "simple_kid",
    override_voice: str = "",
) -> str:
    cleaned = (override_voice or "").strip()
    if cleaned:
        return cleaned
    return GEMINI_TTS_VOICES_BY_STYLE.get(explanation_style, "Aoede")


def pick_voice_candidates(
    language: str, explanation_style: str = "simple_kid"
) -> tuple[str, ...]:
    """Return ordered sweet female Indian edge-tts fallback voices (never male voices)."""
    if language == "te":
        return (VOICE_TE_SWEET,)
    return (VOICE_EN_EXPRESSIVE, VOICE_EN_FALLBACK, VOICE_EN_ARIA_FALLBACK)


def pick_primary_voice(
    language: str, explanation_style: str = "simple_kid"
) -> str:
    return pick_voice_candidates(language, explanation_style)[0]


def pcm_to_wav_bytes(
    pcm_bytes: bytes,
    *,
    sample_rate: int = 24_000,
    channels: int = 1,
    sample_width: int = 2,
) -> bytes:
    """Wrap raw signed 16-bit little-endian PCM bytes in a standard RIFF WAV header."""
    buf = BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(sample_width)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def _parse_sample_rate(mime_type: str, default: int = 24_000) -> int:
    match = _RATE_RE.search(mime_type or "")
    if not match:
        return default
    try:
        rate = int(match.group(1))
        return rate if 8_000 <= rate <= 48_000 else default
    except ValueError:
        return default


def _build_gemini_tts_prompt(
    text: str,
    language: str,
    explanation_style: str,
) -> str:
    lang_hint = {
        "en": "Speak in warm, friendly, natural Indian English.",
        "te": "Speak in warm, sweet, natural Telugu with clear pronunciation.",
        "both": "Speak naturally switching smoothly between warm Indian English and natural Telugu.",
    }.get(language, "Speak in warm, friendly, natural Indian English.")

    style_hint = {
        "simple_kid": (
            "Sound like a kind, cheerful young Indian woman gently telling a fun story "
            "to a curious 10-year-old — soft, expressive, unhurried, with natural pauses."
        ),
        "casual_friend": (
            "Sound like a warm, sweet young Indian female friend chatting casually — "
            "relaxed, smiling, natural human intonation, subtle pauses."
        ),
        "exam_focused": (
            "Sound like a warm, calm, encouraging young Indian female tutor — "
            "clear, articulate, unhurried, friendly human tone."
        ),
    }.get(explanation_style, "Sound warm, natural, friendly, and unhurried.")

    return (
        f"Read the following script aloud exactly as written. {lang_hint} {style_hint} "
        "Do not add extra commentary.\n\n"
        f"{text}"
    )


async def synthesize_gemini_tts(
    text: str,
    language: str,
    explanation_style: str = "simple_kid",
    *,
    api_key: str,
    model: str = DEFAULT_GEMINI_TTS_MODEL,
    override_voice: str = "",
) -> TtsSynthesisResult | None:
    """Tier 1: Synthesize natural speech via Gemini Native TTS (PCM -> WAV)."""
    clean_key = (api_key or "").strip()
    if not clean_key:
        return None

    clean_model = (model or DEFAULT_GEMINI_TTS_MODEL).strip()
    if clean_model.startswith("models/"):
        clean_model = clean_model.removeprefix("models/")
    voice_name = pick_gemini_voice(explanation_style, override_voice)
    prompt = _build_gemini_tts_prompt(text, language, explanation_style)

    url = f"{_GEMINI_TTS_BASE_URL}/{clean_model}:generateContent"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {
                    "prebuiltVoiceConfig": {
                        "voiceName": voice_name,
                    }
                }
            },
        },
    }
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": clean_key,
    }

    try:
        async with httpx.AsyncClient(timeout=_GEMINI_TTS_TIMEOUT_SECONDS) as client:
            response = await client.post(url, headers=headers, json=payload)
        if response.status_code >= 400:
            logger.warning(
                "Gemini TTS returned HTTP %s; falling back to next tier",
                response.status_code,
            )
            return None
        data = response.json()
    except Exception as exc:
        logger.warning(
            "Gemini TTS request failed (%s); falling back to next tier",
            type(exc).__name__,
        )
        return None

    candidates = data.get("candidates") or []
    if not candidates:
        return None
    parts = (candidates[0].get("content") or {}).get("parts") or []
    inline = None
    for part in parts:
        if isinstance(part, dict) and isinstance(part.get("inlineData"), dict):
            inline = part["inlineData"]
            break
    if not inline or not inline.get("data"):
        return None

    try:
        raw_audio = base64.b64decode(inline["data"])
    except (ValueError, TypeError):
        return None
    if not raw_audio:
        return None

    raw_mime = str(inline.get("mimeType") or "audio/L16;codec=pcm;rate=24000").lower()
    if "pcm" in raw_mime or "l16" in raw_mime:
        sample_rate = _parse_sample_rate(raw_mime, default=24_000)
        wav_bytes = pcm_to_wav_bytes(raw_audio, sample_rate=sample_rate)
        return TtsSynthesisResult(
            audio_bytes=wav_bytes,
            mime_type="audio/wav",
            voice_label=f"gemini:{voice_name}",
            provider="gemini",
        )
    if "wav" in raw_mime:
        return TtsSynthesisResult(
            audio_bytes=raw_audio,
            mime_type="audio/wav",
            voice_label=f"gemini:{voice_name}",
            provider="gemini",
        )
    if "mpeg" in raw_mime or "mp3" in raw_mime:
        return TtsSynthesisResult(
            audio_bytes=raw_audio,
            mime_type="audio/mpeg",
            voice_label=f"gemini:{voice_name}",
            provider="gemini",
        )
    # Unknown container: wrap only if no RIFF header
    if not raw_audio.startswith(b"RIFF"):
        wav_bytes = pcm_to_wav_bytes(raw_audio, sample_rate=_parse_sample_rate(raw_mime))
        return TtsSynthesisResult(
            audio_bytes=wav_bytes,
            mime_type="audio/wav",
            voice_label=f"gemini:{voice_name}",
            provider="gemini",
        )
    return TtsSynthesisResult(
        audio_bytes=raw_audio,
        mime_type="audio/wav",
        voice_label=f"gemini:{voice_name}",
        provider="gemini",
    )


async def synthesize_elevenlabs_tts(
    text: str,
    *,
    api_key: str,
    voice_id: str = "",
) -> TtsSynthesisResult | None:
    """Tier 2: Optional ElevenLabs multilingual v2 synthesis (MP3)."""
    clean_key = (api_key or "").strip()
    if not clean_key:
        return None
    target_voice = (voice_id or "").strip() or DEFAULT_ELEVENLABS_VOICE_ID
    url = f"{_ELEVENLABS_BASE_URL}/{target_voice}"
    headers = {
        "Accept": "audio/mpeg",
        "Content-Type": "application/json",
        "xi-api-key": clean_key,
    }
    payload = {
        "text": text,
        "model_id": DEFAULT_ELEVENLABS_MODEL,
        "voice_settings": {
            "stability": 0.48,
            "similarity_boost": 0.78,
            "style": 0.25,
            "use_speaker_boost": True,
        },
    }
    try:
        async with httpx.AsyncClient(timeout=_ELEVENLABS_TIMEOUT_SECONDS) as client:
            response = await client.post(url, headers=headers, json=payload)
        if response.status_code >= 400 or not response.content:
            logger.warning(
                "ElevenLabs TTS returned HTTP %s; falling back to edge-tts",
                response.status_code,
            )
            return None
        return TtsSynthesisResult(
            audio_bytes=response.content,
            mime_type="audio/mpeg",
            voice_label=f"elevenlabs:{target_voice}",
            provider="elevenlabs",
        )
    except Exception as exc:
        logger.warning(
            "ElevenLabs TTS failed (%s); falling back to edge-tts",
            type(exc).__name__,
        )
        return None


async def _run_edge_tts(text: str, voice: str, rate: str, pitch: str) -> bytes | None:
    try:
        import edge_tts  # type: ignore[import-not-found]
    except ImportError:
        return None

    async def _collect() -> bytes:
        communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
        chunks: list[bytes] = []
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio" and chunk.get("data"):
                chunks.append(chunk["data"])
        return b"".join(chunks)

    audio_bytes = await asyncio.wait_for(_collect(), timeout=_TTS_TIMEOUT_SECONDS)
    return audio_bytes if audio_bytes else None


async def synthesize_edge_tts_fallback(
    text: str,
    language: str,
    explanation_style: str = "simple_kid",
) -> TtsSynthesisResult | None:
    """Tier 3: Fallback edge-tts with sweet female Indian voices."""
    rate, pitch = _PROSODY_BY_STYLE.get(explanation_style, ("-2%", "+4Hz"))
    for voice in pick_voice_candidates(language, explanation_style):
        try:
            audio = await _run_edge_tts(text, voice, rate=rate, pitch=pitch)
            if audio:
                return TtsSynthesisResult(
                    audio_bytes=audio,
                    mime_type="audio/mpeg",
                    voice_label=f"edge-tts:{voice}",
                    provider="edge-tts",
                )
        except Exception as exc:
            logger.warning(
                "edge-tts synthesis failed for %s (%s); trying fallback if available",
                voice,
                type(exc).__name__,
            )
            continue
    return None


async def synthesize_natural_tts(
    text: str,
    language: str,
    explanation_style: str = "simple_kid",
    *,
    settings: Settings | None = None,
) -> TtsSynthesisResult | None:
    """Multi-tier natural female voice synthesis: Gemini -> ElevenLabs -> edge-tts."""
    clean = _prepare_warm_speech_text(text)
    if not clean:
        return None
    clipped = clean[:1800]

    cfg = settings if settings is not None else get_settings()

    # Tier 1: Gemini Native TTS (reuses existing GEMINI_API_KEY)
    gemini_key = cfg.gemini_api_key.get_secret_value().strip()
    if gemini_key:
        res = await synthesize_gemini_tts(
            clipped,
            language,
            explanation_style,
            api_key=gemini_key,
            model=cfg.gemini_tts_model,
            override_voice=cfg.gemini_tts_voice,
        )
        if res is not None:
            return res

    # Tier 2: Optional ElevenLabs
    eleven_key = cfg.elevenlabs_api_key.get_secret_value().strip()
    if eleven_key:
        res = await synthesize_elevenlabs_tts(
            clipped,
            api_key=eleven_key,
            voice_id=cfg.elevenlabs_voice_id,
        )
        if res is not None:
            return res

    # Tier 3: edge-tts fallback
    return await synthesize_edge_tts_fallback(clipped, language, explanation_style)


async def synthesize_sweet_tts_mp3(
    text: str,
    language: str,
    explanation_style: str = "simple_kid",
) -> tuple[bytes | None, str | None]:
    """Backwards-compatible tuple wrapper over synthesize_natural_tts."""
    res = await synthesize_natural_tts(text, language, explanation_style)
    if res is None:
        return None, None
    return res.audio_bytes, res.voice_label
