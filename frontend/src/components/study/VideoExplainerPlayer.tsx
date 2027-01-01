import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Loader2,
  Pause,
  Play,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { usePreferences } from "../../contexts/PreferencesContext";
import { generateVideoExplainerApi } from "../../services/api";
import type { StudyVideoExplainerResponse } from "../../types/api";
import { LanguageSelector } from "../common/LanguageSelector";
import { ErrorState, LoadingSkeleton, StatusBanner } from "../common/StateViews";

const MAX_PDF_BYTES = 10 * 1024 * 1024;

export function VideoExplainerPlayer() {
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [deck, setDeck] = useState<StudyVideoExplainerResponse | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopAllAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  };

  useEffect(() => {
    return () => {
      stopAllAudio();
    };
  }, []);

  // Auto-play active slide narration whenever isPlaying or currentIdx changes.
  useEffect(() => {
    if (!deck || !isPlaying) return;
    const slide = deck.slides[currentIdx];
    if (!slide) {
      setIsPlaying(false);
      return;
    }

    stopAllAudio();

    const advance = () => {
      if (currentIdx < deck.slides.length - 1) {
        setCurrentIdx((prev) => prev + 1);
      } else {
        setIsPlaying(false);
      }
    };

    if (slide.audio_base64 && audioRef.current) {
      audioRef.current.src = `data:${slide.audio_mime_type || "audio/mpeg"};base64,${slide.audio_base64}`;
      audioRef.current.onended = advance;
      audioRef.current.onerror = () => setIsPlaying(false);
      void audioRef.current.play().catch(() => setIsPlaying(false));
      return;
    }

    if (typeof window !== "undefined" && "speechSynthesis" in window && slide.narration_script) {
      const utt = new SpeechSynthesisUtterance(slide.narration_script);
      utt.lang = deck.language === "te" ? "te-IN" : "en-IN";
      utt.onend = advance;
      utt.onerror = () => setIsPlaying(false);
      window.speechSynthesis.speak(utt);
      return;
    }

    const fallbackTimer = window.setTimeout(advance, 5500);
    return () => window.clearTimeout(fallbackTimer);
  }, [currentIdx, deck, isPlaying]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (!selected) return;
    if (!selected.name.toLowerCase().endsWith(".pdf")) {
      setFile(null);
      setError("Please select a valid .pdf file.");
      return;
    }
    if (selected.size === 0 || selected.size > MAX_PDF_BYTES) {
      setFile(null);
      setError("PDF file must be non-empty and under 10 MB.");
      return;
    }
    setError(null);
    setFile(selected);
  };

  const handleGenerate = async (event: FormEvent) => {
    event.preventDefault();
    if (!accessToken) {
      setError("Please sign in to create a video explainer.");
      return;
    }
    if (!file) {
      setError("Please upload a PDF file first.");
      return;
    }
    stopAllAudio();
    setIsPlaying(false);
    setLoading(true);
    setError(null);
    setDeck(null);
    try {
      const data = await generateVideoExplainerApi(accessToken, file, language);
      setDeck(data);
      setCurrentIdx(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate video explainer.");
    } finally {
      setLoading(false);
    }
  };

  const handleTogglePlay = () => {
    if (!deck) return;
    if (isPlaying) {
      stopAllAudio();
      setIsPlaying(false);
    } else {
      setIsPlaying(true);
    }
  };

  const goToSlide = (idx: number) => {
    if (!deck) return;
    const clamped = Math.max(0, Math.min(deck.slides.length - 1, idx));
    stopAllAudio();
    setCurrentIdx(clamped);
  };

  const activeSlide = deck?.slides[currentIdx] ?? null;

  return (
    <div className="space-y-5">
      <audio ref={audioRef} className="hidden" />

      <form
        onSubmit={handleGenerate}
        className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink-primary">
              Auto PDF-to-Video Explainer
            </h2>
            <p className="text-xs text-ink-secondary">
              Converts any PDF into 4–6 narrated slides with synchronized AI voiceover (lightweight &amp; fast).
            </p>
          </div>
          <LanguageSelector value={language} onChange={setLanguage} size="sm" />
        </div>

        <label
          htmlFor="video-explainer-pdf-input"
          className="flex min-h-[130px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-surface-border bg-surface-bg p-5 text-center transition-colors hover:border-ink-secondary"
        >
          <Upload className="h-6 w-6 text-ink-secondary" aria-hidden="true" />
          <p className="text-sm font-medium text-ink-primary">
            {file ? file.name : "Click to upload a study PDF (max 10 MB)"}
          </p>
          <p className="text-xs text-ink-secondary">
            Generates 4–6 clean slides + natural voice narration
          </p>
        </label>
        <input
          ref={fileInputRef}
          id="video-explainer-pdf-input"
          type="file"
          accept=".pdf,application/pdf"
          onChange={handleFileChange}
          className="visually-hidden"
        />

        {file && (
          <button
            type="button"
            onClick={() => {
              stopAllAudio();
              setIsPlaying(false);
              setFile(null);
              if (fileInputRef.current) fileInputRef.current.value = "";
            }}
            className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline dark:text-red-400"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Remove PDF
          </button>
        )}

        <button
          type="submit"
          disabled={loading || !file}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-primary px-5 text-sm font-semibold text-white dark:text-zinc-950 hover:bg-brand-hover disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Film className="h-4 w-4" aria-hidden="true" />
          )}
          {loading ? "Creating slides & voiceover…" : "Generate Video Explainer"}
        </button>
      </form>

      {error && <ErrorState title="Video explainer error" message={error} />}
      {loading && <LoadingSkeleton lines={6} />}

      {!loading && deck && activeSlide && (
        <section className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-6 shadow-sm">
          {deck.tts_note && (
            <StatusBanner
              tone="info"
              title="Browser voice playback active"
              description={deck.tts_note}
            />
          )}

          {/* Slide Canvas */}
          <div className="flex min-h-[280px] flex-col justify-between rounded-2xl border border-zinc-800 bg-zinc-950 p-6 text-zinc-100 shadow-inner sm:p-8">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="truncate font-medium">{deck.title}</span>
              <span className="shrink-0 font-mono">
                Slide {currentIdx + 1} / {deck.slides.length}
              </span>
            </div>

            <div className="my-6 space-y-4">
              <h3 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                {activeSlide.title}
              </h3>
              <ul className="space-y-2.5 text-sm leading-relaxed text-zinc-200 sm:text-base">
                {activeSlide.bullet_points.map((bp, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-white" />
                    <span>{bp}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Subtle narration caption */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/90 px-4 py-2.5 text-xs leading-relaxed text-zinc-300">
              <Volume2 className="mr-1.5 inline h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
              {activeSlide.narration_script}
            </div>
          </div>

          {/* Player Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => goToSlide(currentIdx - 1)}
                disabled={currentIdx === 0}
                aria-label="Previous slide"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-surface-border bg-surface-bg text-ink-primary hover:bg-surface-subtle disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleTogglePlay}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-primary px-4 text-xs font-semibold text-white dark:text-zinc-950 hover:bg-brand-hover"
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Play Explainer
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => goToSlide(currentIdx + 1)}
                disabled={currentIdx === deck.slides.length - 1}
                aria-label="Next slide"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-surface-border bg-surface-bg text-ink-primary hover:bg-surface-subtle disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex items-center gap-1.5" role="group" aria-label="Slide selector">
              {deck.slides.map((s, idx) => (
                <button
                  key={s.slide_number}
                  type="button"
                  onClick={() => goToSlide(idx)}
                  aria-label={`Go to slide ${idx + 1}`}
                  aria-current={idx === currentIdx ? "step" : undefined}
                  className={`h-2.5 rounded-full transition-all ${
                    idx === currentIdx
                      ? "w-6 bg-brand-primary"
                      : "w-2.5 bg-surface-border hover:bg-ink-secondary"
                  }`}
                />
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
