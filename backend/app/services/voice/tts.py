"""Shared warm, natural edge-tts synthesis helper (low-memory, graceful fallback)."""

import asyncio
import logging

logger = logging.getLogger(__name__)

VOICE_EN_EXPRESSIVE = "en-IN-NeerjaExpressiveNeural"
VOICE_EN_FALLBACK = "en-IN-NeerjaNeural"
VOICE_TE_SWEET = "te-IN-ShrutiNeural"

_TTS_TIMEOUT_SECONDS = 12.0

_PROSODY_BY_STYLE: dict[str, tuple[str, str]] = {
    "simple_kid": ("-4%", "+3Hz"),
    "casual_friend": ("-2%", "+2Hz"),
    "exam_focused": ("-1%", "+0Hz"),
}


def pick_voice_candidates(
    language: str, explanation_style: str = "simple_kid"
) -> tuple[str, ...]:
    """Return ordered sweet/warm Indian edge-tts voices for the requested language."""
    if language == "te":
        return (VOICE_TE_SWEET,)
    return (VOICE_EN_EXPRESSIVE, VOICE_EN_FALLBACK)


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
    """Synthesize warm speech to MP3 bytes with expressive-to-standard voice fallback."""
    clean = (text or "").strip()
    if not clean:
        return None, None
    clipped = clean[:1800]
    rate, pitch = _PROSODY_BY_STYLE.get(explanation_style, ("-3%", "+2Hz"))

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
