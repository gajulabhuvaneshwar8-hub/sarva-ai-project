import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Lightbulb,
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
import type {
  StudyVideoExplainerResponse,
  VideoExplanationStyle,
} from "../../types/api";
import { LanguageSelector } from "../common/LanguageSelector";
import { ErrorState, LoadingSkeleton, StatusBanner } from "../common/StateViews";

const MAX_PDF_BYTES = 10 * 1024 * 1024;

const STYLE_OPTIONS: Array<{
  value: VideoExplanationStyle;
  label: string;
  hint: string;
}> = [
  {
    value: "simple_kid",
    label: "Simple / Kid-Friendly",
    hint: "Fun analogies & easy storytelling",
  },
  {
    value: "exam_focused",
    label: "Exam Ready",
    hint: "Crisp BTech / MBA revision points",
  },
  {
    value: "casual_friend",
    label: "Friendly Chat",
    hint: "Relaxed conversational tone",
  },
];

const STYLE_LABELS: Record<VideoExplanationStyle, string> = {
  simple_kid: "Simple / Kid-Friendly",
  exam_focused: "Exam Ready",
  casual_friend: "Friendly Chat",
};

export function VideoExplainerPlayer() {
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [explanationStyle, setExplanationStyle] =
    useState<VideoExplanationStyle>("simple_kid");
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
      utt.rate =
        deck.explanation_style === "casual_friend"
          ? 1.04
          : deck.explanation_style === "simple_kid"
            ? 0.98
            : 1.0;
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
      const data = await generateVideoExplainerApi(
        accessToken,
        file,
        language,
        explanationStyle
      );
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
  const progressPercent =
    deck && deck.slides.length > 0 ? ((currentIdx + 1) / deck.slides.length) * 100 : 0;
  const activeStyleLabel = deck?.explanation_style
    ? STYLE_LABELS[deck.explanation_style]
    : STYLE_LABELS[explanationStyle];
  const slideLangAttr = deck?.language === "te" ? "te" : undefined;

  return (
    <div className="space-y-5">
      <audio ref={audioRef} className="hidden" />

      <form
        onSubmit={handleGenerate}
        className="space-y-5 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <h2 className="text-base font-semibold tracking-tight text-ink-primary">
              Auto PDF-to-Video Explainer
            </h2>
            <p className="text-xs leading-relaxed text-ink-secondary">
              Turns any PDF into 4–6 punchy narrated slides with fun analogies and synchronized voiceover.
            </p>
          </div>
          <LanguageSelector value={language} onChange={setLanguage} size="sm" />
        </div>

        {/* Explanation Style Selector */}
        <div className="space-y-2 border-t border-surface-border pt-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
            Explanation Style
          </p>
          <div
            role="group"
            aria-label="Explanation style"
            className="grid grid-cols-1 gap-2 sm:grid-cols-3"
          >
            {STYLE_OPTIONS.map((opt) => {
              const active = explanationStyle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setExplanationStyle(opt.value)}
                  className={`flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                    active
                      ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-black"
                      : "border-surface-border bg-surface-bg text-ink-primary hover:border-ink-secondary"
                  }`}
                >
                  <span className="text-xs font-semibold sm:text-sm">{opt.label}</span>
                  <span
                    className={`mt-0.5 text-[11px] ${
                      active ? "text-neutral-300 dark:text-neutral-600" : "text-ink-secondary"
                    }`}
                  >
                    {opt.hint}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <label
          htmlFor="video-explainer-pdf-input"
          className="flex min-h-[126px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-surface-border bg-surface-bg p-5 text-center transition-colors hover:border-ink-secondary"
        >
          <Upload className="h-6 w-6 text-ink-secondary" aria-hidden="true" />
          <p className="text-sm font-medium text-ink-primary">
            {file ? file.name : "Click to upload a study PDF (max 10 MB)"}
          </p>
          <p className="text-xs text-ink-secondary">
            Creates 4–6 visual slides with storytelling voice narration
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

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={loading || !file}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-neutral-900 px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-current" aria-hidden="true" />
            ) : (
              <Film className="h-4 w-4 shrink-0 text-current" aria-hidden="true" />
            )}
            {loading ? "Creating slides & voiceover…" : "Generate Video Explainer"}
          </button>

          {file && (
            <button
              type="button"
              onClick={() => {
                stopAllAudio();
                setIsPlaying(false);
                setFile(null);
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-ink-secondary hover:text-ink-primary hover:underline"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Remove PDF
            </button>
          )}
        </div>
      </form>

      {error && <ErrorState title="Video explainer error" message={error} />}
      {loading && <LoadingSkeleton lines={6} />}

      {!loading && deck && activeSlide && (
        <section className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6">
          {deck.tts_note && (
            <StatusBanner
              tone="info"
              title="Browser voice playback active"
              description={deck.tts_note}
            />
          )}

          {/* Slide Canvas — High-Contrast Minimalist Monochrome */}
          <div
            lang={slideLangAttr}
            className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-inner"
          >
            {/* Progress hairline */}
            <div className="h-1 w-full bg-zinc-800" aria-hidden="true">
              <div
                className="h-full bg-white transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            <div className="flex min-h-[320px] flex-col justify-between p-5 sm:min-h-[360px] sm:p-8">
              {/* Top metadata bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-medium text-zinc-300">{deck.title}</span>
                  <span className="hidden shrink-0 rounded-full border border-zinc-700 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300 sm:inline-block">
                    {activeStyleLabel}
                  </span>
                </div>
                <span className="shrink-0 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                  {currentIdx + 1} / {deck.slides.length}
                </span>
              </div>

              {/* Core Slide Content */}
              <div className="my-7 space-y-5">
                <div className="space-y-3">
                  <h3 className="text-2xl font-bold leading-snug tracking-tight text-white sm:text-3xl">
                    {activeSlide.title}
                  </h3>
                  <div className="h-0.5 w-14 bg-white/80" aria-hidden="true" />
                </div>

                {activeSlide.bullet_points.length > 0 && (
                  <ul className="space-y-3 text-sm leading-relaxed text-zinc-200 sm:text-base">
                    {activeSlide.bullet_points.map((bp, i) => (
                      <li key={i} className="flex items-start gap-3">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 font-mono text-[11px] font-semibold text-white">
                          {i + 1}
                        </span>
                        <span>{bp}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {activeSlide.analogy && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-zinc-800 border-l-2 border-l-white bg-zinc-900/90 px-4 py-3 text-sm leading-relaxed text-zinc-100">
                    <Lightbulb
                      className="mt-0.5 h-4 w-4 shrink-0 text-white"
                      aria-hidden="true"
                    />
                    <p>{activeSlide.analogy}</p>
                  </div>
                )}
              </div>

              {/* Narration Caption */}
              <div className="flex items-start gap-2 rounded-xl border border-zinc-800/90 bg-zinc-900/70 px-4 py-2.5 text-xs leading-relaxed text-zinc-300">
                <Volume2
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400"
                  aria-hidden="true"
                />
                <p className="min-w-0 flex-1">{activeSlide.narration_script}</p>
              </div>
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
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-surface-border bg-surface-bg text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4 text-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleTogglePlay}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-neutral-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5 shrink-0 text-current" aria-hidden="true" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 shrink-0 text-current" aria-hidden="true" />
                    Play Explainer
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => goToSlide(currentIdx + 1)}
                disabled={currentIdx === deck.slides.length - 1}
                aria-label="Next slide"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-surface-border bg-surface-bg text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4 text-current" aria-hidden="true" />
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
                  className={`h-2 rounded-full transition-all ${
                    idx === currentIdx
                      ? "w-6 bg-neutral-900 dark:bg-white"
                      : "w-2 bg-surface-border hover:bg-ink-secondary"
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
