"""Shared warm, sweet female edge-tts synthesis helper (low-memory, graceful fallback)."""

import asyncio
import logging
import re

logger = logging.getLogger(__name__)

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


def pick_voice_candidates(
    language: str, explanation_style: str = "simple_kid"
) -> tuple[str, ...]:
    """Return ordered sweet female Indian edge-tts voices (never male voices)."""
    if language == "te":
        return (VOICE_TE_SWEET,)
    return (VOICE_EN_EXPRESSIVE, VOICE_EN_FALLBACK, VOICE_EN_ARIA_FALLBACK)


def pick_primary_voice(
    language: str, explanation_style: str = "simple_kid"
) -> str:
    return pick_voice_candidates(language, explanation_style)[0]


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


async def synthesize_sweet_tts_mp3(
    text: str,
    language: str,
    explanation_style: str = "simple_kid",
) -> tuple[bytes | None, str | None]:
    """Synthesize warm, sweet female speech to MP3 bytes with automatic fallback."""
    clean = _prepare_warm_speech_text(text)
    if not clean:
        return None, None
    clipped = clean[:1800]
    rate, pitch = _PROSODY_BY_STYLE.get(explanation_style, ("-2%", "+4Hz"))

    for voice in pick_voice_candidates(language, explanation_style):
        try:
            audio = await _run_edge_tts(clipped, voice, rate=rate, pitch=pitch)
            if audio:
                return audio, voice
        except Exception as exc:
            logger.warning(
                "edge-tts synthesis failed for %s (%s); trying fallback if available",
                voice,
                type(exc).__name__,
            )
            continue
    return None, None
