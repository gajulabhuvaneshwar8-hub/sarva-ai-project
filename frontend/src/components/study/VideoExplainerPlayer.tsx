import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  FlaskConical,
  Lightbulb,
  Loader2,
  MessageCircleQuestion,
  Pause,
  Play,
  RotateCcw,
  Send,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { usePreferences } from "../../contexts/PreferencesContext";
import {
  generateVideoExplainerApi,
  sendChatMessage,
} from "../../services/api";
import type {
  StudyVideoExplainerResponse,
  VideoExplanationStyle,
  VideoLength,
} from "../../types/api";
import { isBrowserOffline, OFFLINE_CLOUD_MESSAGE } from "../../utils/offlineStorage";
import { createSweetUtterance } from "../../utils/sweetVoice";
import { LanguageSelector } from "../common/LanguageSelector";
import { ErrorState, LoadingSkeleton, StatusBanner } from "../common/StateViews";

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const SPEED_OPTIONS = [1, 1.25, 1.5] as const;

const LENGTH_OPTIONS: Array<{ value: VideoLength; label: string }> = [
  { value: "auto", label: "Auto" },
  { value: "short", label: "Short (5–6)" },
  { value: "medium", label: "Medium (8–10)" },
  { value: "full", label: "Full (12–16)" },
];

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

interface VideoExplainerPlayerProps {
  initialSourceText?: string | null;
  onClearInitialSourceText?: () => void;
}

export function VideoExplainerPlayer({
  initialSourceText,
  onClearInitialSourceText,
}: VideoExplainerPlayerProps = {}) {
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [sourceText, setSourceText] = useState<string>(initialSourceText ?? "");
  const [explanationStyle, setExplanationStyle] =
    useState<VideoExplanationStyle>("simple_kid");
  const [videoLength, setVideoLength] = useState<VideoLength>("auto");
  const [playbackRate, setPlaybackRate] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const [deck, setDeck] = useState<StudyVideoExplainerResponse | null>(null);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [slideProgress, setSlideProgress] = useState(1); // 0..1 progress within active slide
  const [isPlaying, setIsPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Export WebM video state
  const [exportingVideo, setExportingVideo] = useState(false);
  const [exportProgress, setExportProgress] = useState("");

  // Interactive Ask Doubt on This Slide state
  const [doubtOpen, setDoubtOpen] = useState(false);
  const [doubtQuestion, setDoubtQuestion] = useState("");
  const [doubtAnswer, setDoubtAnswer] = useState<string | null>(null);
  const [doubtLoading, setDoubtLoading] = useState(false);

  useEffect(() => {
    if (initialSourceText) {
      setSourceText(initialSourceText);
      setFile(null);
    }
  }, [initialSourceText]);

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

  // Keep HTML5 audio speed synchronized live.
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  // Auto-play active slide narration & progressive step reveal clock.
  useEffect(() => {
    if (!deck || !isPlaying) return;
    const slide = deck.slides[currentIdx];
    if (!slide) {
      setIsPlaying(false);
      return;
    }

    stopAllAudio();
    setSlideProgress(0.05);

    let progressTimer: number | undefined;

    const advance = () => {
      setSlideProgress(1);
      if (currentIdx < deck.slides.length - 1) {
        setCurrentIdx((prev) => prev + 1);
      } else {
        setIsPlaying(false);
      }
    };

    if (slide.audio_base64 && audioRef.current) {
      const audio = audioRef.current;
      audio.src = `data:${slide.audio_mime_type || "audio/mpeg"};base64,${slide.audio_base64}`;
      audio.playbackRate = playbackRate;
      audio.ontimeupdate = () => {
        if (audio.duration && Number.isFinite(audio.duration)) {
          setSlideProgress(Math.min(1, audio.currentTime / audio.duration));
        }
      };
      audio.onended = advance;
      audio.onerror = () => setIsPlaying(false);
      void audio.play().catch(() => setIsPlaying(false));
      return () => {
        audio.ontimeupdate = null;
        if (progressTimer) window.clearInterval(progressTimer);
      };
    }

    const totalItems =
      slide.bullet_points.length +
      (slide.analogy ? 1 : 0) +
      (slide.example_steps?.length ?? 0) +
      (slide.example_answer ? 1 : 0);
    const estDurationMs = Math.max(4500, totalItems * 1400) / playbackRate;
    const startMs = Date.now();
    progressTimer = window.setInterval(() => {
      const elapsed = Date.now() - startMs;
      setSlideProgress(Math.min(0.98, elapsed / estDurationMs));
    }, 120);

    if (typeof window !== "undefined" && "speechSynthesis" in window && slide.narration_script) {
      const utt = createSweetUtterance(slide.narration_script, deck.language, playbackRate);
      utt.onend = () => {
        if (progressTimer) window.clearInterval(progressTimer);
        advance();
      };
      utt.onerror = () => {
        if (progressTimer) window.clearInterval(progressTimer);
        setIsPlaying(false);
      };
      window.speechSynthesis.speak(utt);
      return () => {
        if (progressTimer) window.clearInterval(progressTimer);
      };
    }

    const fallbackTimer = window.setTimeout(() => {
      if (progressTimer) window.clearInterval(progressTimer);
      advance();
    }, estDurationMs);
    return () => {
      window.clearTimeout(fallbackTimer);
      if (progressTimer) window.clearInterval(progressTimer);
    };
  }, [currentIdx, deck, isPlaying, playbackRate]);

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
    setSourceText("");
    onClearInitialSourceText?.();
  };

  const handleGenerate = async (event: FormEvent) => {
    event.preventDefault();
    if (isBrowserOffline()) {
      setError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setError("Please sign in to create a video explainer.");
      return;
    }
    if (!file && !sourceText.trim()) {
      setError("Please upload a PDF file or send a Math Solver solution first.");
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
        explanationStyle,
        sourceText.trim() || undefined,
        videoLength
      );
      setDeck(data);
      setCurrentIdx(0);
      setSlideProgress(0.1);
      setIsPlaying(true); // Start playing right away like a running video!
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
      if (currentIdx === deck.slides.length - 1 && slideProgress >= 0.99) {
        setCurrentIdx(0);
      }
      setIsPlaying(true);
    }
  };

  const handleReplay = () => {
    if (!deck) return;
    stopAllAudio();
    setCurrentIdx(0);
    setSlideProgress(0.05);
    setIsPlaying(true);
  };

  const goToSlide = (idx: number) => {
    if (!deck) return;
    const clamped = Math.max(0, Math.min(deck.slides.length - 1, idx));
    stopAllAudio();
    setCurrentIdx(clamped);
    setSlideProgress(isPlaying ? 0.05 : 1);
  };

  const handleOpenDoubt = () => {
    if (!deck || !deck.slides[currentIdx]) return;
    stopAllAudio();
    setIsPlaying(false);
    setDoubtOpen(true);
    setDoubtAnswer(null);
    if (!doubtQuestion.trim()) {
      setDoubtQuestion(`Can you explain "${deck.slides[currentIdx].title}" in even simpler words?`);
    }
  };

  const handleAskDoubtSubmit = async () => {
    const slide = deck?.slides[currentIdx];
    if (!slide || !doubtQuestion.trim()) return;
    if (isBrowserOffline()) {
      setDoubtAnswer(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setDoubtAnswer("Please sign in to ask a doubt on this slide.");
      return;
    }
    setDoubtLoading(true);
    try {
      const ctx = [
        `Slide ${slide.slide_number}: ${slide.title}`,
        slide.bullet_points.join(" | "),
        slide.analogy ? `Analogy: ${slide.analogy}` : "",
        `Student doubt: ${doubtQuestion.trim()}`,
      ]
        .filter(Boolean)
        .join("\n");
      const res = await sendChatMessage(accessToken, {
        message: ctx,
        conversation_id: null,
        language_preference: deck?.language ?? language,
        domain: "Study Assistant",
      });
      setDoubtAnswer(res.assistant_message.content);
    } catch (err) {
      setDoubtAnswer(err instanceof Error ? err.message : "Could not answer doubt right now.");
    } finally {
      setDoubtLoading(false);
    }
  };

  const handleExportVideo = async () => {
    if (!deck || deck.slides.length === 0) return;
    if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
      setError("Video export requires MediaRecorder support (try Chrome, Edge, or Firefox).");
      return;
    }

    stopAllAudio();
    setIsPlaying(false);
    setExportingVideo(true);
    setExportProgress("Preparing canvas…");
    setError(null);

    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas rendering is unavailable.");

      const stream = canvas.captureStream(24);
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
        ? "video/webm;codecs=vp9,opus"
        : MediaRecorder.isTypeSupported("video/webm")
          ? "video/webm"
          : "";
      const chunks: Blob[] = [];
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      const audioCtx =
        typeof AudioContext !== "undefined" ? new AudioContext() : null;
      const audioDest = audioCtx ? audioCtx.createMediaStreamDestination() : null;
      if (audioDest) {
        audioDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          resolve(new Blob(chunks, { type: "video/webm" }));
        };
      });

      const wrapText = (
        text: string,
        x: number,
        y: number,
        maxWidth: number,
        lineHeight: number,
        maxLines = 4
      ): number => {
        const words = text.split(/\s+/);
        let line = "";
        let curY = y;
        let lines = 0;
        for (const word of words) {
          const test = line ? `${line} ${word}` : word;
          if (ctx.measureText(test).width > maxWidth && line) {
            ctx.fillText(line, x, curY);
            line = word;
            curY += lineHeight;
            lines += 1;
            if (lines >= maxLines - 1) break;
          } else {
            line = test;
          }
        }
        if (line && lines < maxLines) {
          ctx.fillText(line, x, curY);
          curY += lineHeight;
        }
        return curY;
      };

      const drawSlide = (slideIdx: number) => {
        const s = deck.slides[slideIdx];
        ctx.fillStyle = "#09090B";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        // Progress bar
        ctx.fillStyle = "#27272A";
        ctx.fillRect(0, 0, canvas.width, 8);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, ((slideIdx + 1) / deck.slides.length) * canvas.width, 8);

        ctx.fillStyle = "#A1A1AA";
        ctx.font = "600 22px Inter, system-ui, sans-serif";
        ctx.fillText(deck.title.slice(0, 70), 72, 68);
        ctx.fillText(`${slideIdx + 1} / ${deck.slides.length}`, 1140, 68);

        ctx.fillStyle = "#FFFFFF";
        ctx.font = "700 44px Inter, system-ui, sans-serif";
        let y = wrapText(s.title, 72, 148, 1136, 54, 2);
        ctx.fillRect(72, y + 6, 90, 4);
        y += 58;

        ctx.font = "400 26px Inter, system-ui, sans-serif";
        ctx.fillStyle = "#E4E4E7";
        for (const bp of s.bullet_points.slice(0, 3)) {
          y = wrapText(`• ${bp}`, 72, y, 1120, 36, 2) + 12;
        }

        if (s.analogy) {
          ctx.fillStyle = "#FFFFFF";
          ctx.fillRect(72, y + 10, 4, 54);
          ctx.fillStyle = "#D4D4D8";
          ctx.font = "italic 23px Inter, system-ui, sans-serif";
          y = wrapText(s.analogy, 92, y + 36, 1080, 32, 2) + 20;
        }

        if (s.example_problem) {
          ctx.fillStyle = "#18181B";
          ctx.fillRect(72, y + 8, 1136, 140);
          ctx.fillStyle = "#FFFFFF";
          ctx.font = "600 22px Inter, system-ui, sans-serif";
          wrapText(`Example: ${s.example_problem}`, 96, y + 42, 1080, 30, 2);
          if (s.example_answer) {
            ctx.font = "700 22px Inter, system-ui, sans-serif";
            wrapText(`Answer: ${s.example_answer}`, 96, y + 114, 1080, 30, 1);
          }
        }
      };

      recorder.start(200);
      for (let i = 0; i < deck.slides.length; i += 1) {
        setExportProgress(`Recording slide ${i + 1} / ${deck.slides.length}…`);
        drawSlide(i);
        const s = deck.slides[i];
        if (s.audio_base64 && audioCtx && audioDest) {
          try {
            const binary = atob(s.audio_base64);
            const buf = new ArrayBuffer(binary.length);
            const view = new Uint8Array(buf);
            for (let b = 0; b < binary.length; b += 1) view[b] = binary.charCodeAt(b);
            const decoded = await audioCtx.decodeAudioData(buf);
            const src = audioCtx.createBufferSource();
            src.buffer = decoded;
            src.connect(audioDest);
            await new Promise<void>((resolve) => {
              src.onended = () => resolve();
              src.start();
            });
            continue;
          } catch {
            // fallback duration below if decode fails
          }
        }
        await new Promise((r) => window.setTimeout(r, 3200));
      }

      recorder.stop();
      const blob = await donePromise;
      if (audioCtx) void audioCtx.close();

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sarvaai-explainer.webm";
      a.click();
      URL.revokeObjectURL(url);
      setExportProgress("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export video.");
      setExportProgress("");
    } finally {
      setExportingVideo(false);
    }
  };

  const activeSlide = deck?.slides[currentIdx] ?? null;
  const totalSlides = deck?.slides.length ?? 0;
  const overallProgress =
    totalSlides > 0 ? ((currentIdx + slideProgress) / totalSlides) * 100 : 0;
  const activeStyleLabel = deck?.explanation_style
    ? STYLE_LABELS[deck.explanation_style]
    : STYLE_LABELS[explanationStyle];
  const slideLangAttr = deck?.language === "te" ? "te" : undefined;

  // Progressive step reveal counts based on slideProgress (show all when paused & finished)
  const bulletCount = activeSlide?.bullet_points.length ?? 0;
  const exSteps = activeSlide?.example_steps ?? [];
  const hasExample = Boolean(
    activeSlide?.example_problem || exSteps.length > 0 || activeSlide?.example_answer
  );
  const totalRevealUnits = Math.max(
    1,
    bulletCount +
      (activeSlide?.analogy ? 1 : 0) +
      (hasExample ? exSteps.length + (activeSlide?.example_answer ? 1 : 0) : 0)
  );
  const revealedUnits = isPlaying
    ? Math.max(1, Math.ceil(slideProgress * totalRevealUnits))
    : totalRevealUnits;

  const visibleBullets = Math.min(bulletCount, revealedUnits);
  const showAnalogy = Boolean(activeSlide?.analogy) && revealedUnits > bulletCount;
  const afterAnalogyUnits = revealedUnits - bulletCount - (activeSlide?.analogy ? 1 : 0);
  const visibleExampleSteps = hasExample
    ? Math.max(isPlaying ? 0 : exSteps.length, Math.min(exSteps.length, afterAnalogyUnits))
    : 0;
  const showExampleAnswer =
    Boolean(activeSlide?.example_answer) &&
    (!isPlaying || afterAnalogyUnits > exSteps.length);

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
              Animated PDF-to-Video Explainer
            </h2>
            <p className="text-xs leading-relaxed text-ink-secondary">
              Turns PDFs or Math solutions into an animated running video with progressive steps, worked examples, and voiceover.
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

        {/* Video Length Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
            Video Length
          </p>
          <div
            role="group"
            aria-label="Video length"
            className="inline-flex flex-wrap rounded-lg border border-surface-border bg-surface-subtle p-0.5 text-xs font-semibold"
          >
            {LENGTH_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={videoLength === opt.value}
                onClick={() => setVideoLength(opt.value)}
                className={`rounded-md px-2.5 py-1 transition-colors ${
                  videoLength === opt.value
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-black"
                    : "text-ink-secondary hover:text-ink-primary"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {sourceText.trim() && !file ? (
          <div className="space-y-2 rounded-xl border border-surface-border bg-surface-bg p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-primary">
                Loaded from Math Solver (ready to animate!)
              </span>
              <button
                type="button"
                onClick={() => {
                  setSourceText("");
                  onClearInitialSourceText?.();
                }}
                className="inline-flex items-center gap-1 text-xs text-ink-secondary hover:text-ink-primary"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear
              </button>
            </div>
            <p className="line-clamp-3 whitespace-pre-wrap text-xs text-ink-secondary">
              {sourceText}
            </p>
          </div>
        ) : (
          <label
            htmlFor="video-explainer-pdf-input"
            className="flex min-h-[120px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-surface-border bg-surface-bg p-5 text-center transition-colors hover:border-ink-secondary"
          >
            <Upload className="h-6 w-6 text-ink-secondary" aria-hidden="true" />
            <p className="text-sm font-medium text-ink-primary">
              {file ? file.name : "Click to upload a study PDF (max 10 MB)"}
            </p>
            <p className="text-xs text-ink-secondary">
              Creates 4–6 animated slides with a live worked example &amp; voiceover
            </p>
          </label>
        )}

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
            disabled={loading || (!file && !sourceText.trim())}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-neutral-900 px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-current" aria-hidden="true" />
            ) : (
              <Film className="h-4 w-4 shrink-0 text-current" aria-hidden="true" />
            )}
            {loading ? "Generating animated video…" : "Generate Video Explainer"}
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

          {/* Running Video Stage */}
          <div
            lang={slideLangAttr}
            className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-inner"
          >
            {/* Interactive timeline scrubber bar */}
            <div
              role="progressbar"
              aria-label="Video playback progress"
              aria-valuenow={Math.round(overallProgress)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="relative h-1.5 w-full cursor-pointer bg-zinc-800"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                const target = Math.min(totalSlides - 1, Math.floor(ratio * totalSlides));
                goToSlide(target);
              }}
            >
              <div
                className="h-full bg-white transition-all duration-150"
                style={{ width: `${overallProgress}%` }}
              />
            </div>

            <div
              key={currentIdx}
              className="video-slide-enter flex min-h-[340px] flex-col justify-between p-5 sm:min-h-[380px] sm:p-8"
            >
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-medium text-zinc-300">{deck.title}</span>
                  <span className="hidden shrink-0 rounded-full border border-zinc-700 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300 sm:inline-block">
                    {activeStyleLabel}
                  </span>
                </div>
                <span className="shrink-0 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                  {currentIdx + 1} / {totalSlides}
                </span>
              </div>

              {/* Animated Content Stage */}
              <div className="my-6 space-y-5">
                <div className="space-y-2.5">
                  <h3 className="text-2xl font-bold leading-snug tracking-tight text-white sm:text-3xl">
                    {activeSlide.title}
                  </h3>
                  <div className="h-0.5 w-14 bg-white/80" aria-hidden="true" />
                </div>

                {activeSlide.bullet_points.length > 0 && (
                  <ul className="space-y-2.5 text-sm leading-relaxed sm:text-base">
                    {activeSlide.bullet_points.map((bp, i) => {
                      const visible = i < visibleBullets;
                      const activeNow = isPlaying && i === visibleBullets - 1 && !showAnalogy;
                      return (
                        <li
                          key={i}
                          className={`flex items-start gap-3 rounded-lg px-2 py-1 transition-all duration-300 ${
                            visible ? "video-step-enter opacity-100" : "opacity-15"
                          } ${activeNow ? "bg-white/10 text-white" : "text-zinc-200"}`}
                        >
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-zinc-600 bg-zinc-900 font-mono text-[11px] font-semibold text-white">
                            {i + 1}
                          </span>
                          <span>{bp}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {activeSlide.analogy && (
                  <div
                    className={`flex items-start gap-2.5 rounded-xl border border-zinc-800 border-l-2 border-l-white bg-zinc-900/90 px-4 py-3 text-sm leading-relaxed text-zinc-100 transition-opacity duration-300 ${
                      showAnalogy ? "video-step-enter opacity-100" : "opacity-20"
                    }`}
                  >
                    <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-white" aria-hidden="true" />
                    <p>{activeSlide.analogy}</p>
                  </div>
                )}

                {/* Dedicated Live Worked Example Stage */}
                {hasExample && (
                  <div className="space-y-3 rounded-xl border border-zinc-700 bg-zinc-900/90 p-4">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                      <FlaskConical className="h-3.5 w-3.5 text-white" aria-hidden="true" />
                      <span>Live Worked Example</span>
                    </div>

                    {activeSlide.example_problem && (
                      <p className="text-sm font-semibold text-white">
                        {activeSlide.example_problem}
                      </p>
                    )}

                    {exSteps.length > 0 && (
                      <ol className="space-y-2">
                        {exSteps.map((st, idx) => {
                          const stepVisible = idx < visibleExampleSteps;
                          const stepCurrent = isPlaying && idx === visibleExampleSteps - 1 && !showExampleAnswer;
                          return (
                            <li
                              key={idx}
                              className={`flex items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-xs leading-relaxed sm:text-sm transition-all duration-300 ${
                                stepVisible ? "video-step-enter opacity-100" : "opacity-15"
                              } ${stepCurrent ? "bg-white/15 text-white font-medium" : "text-zinc-200"}`}
                            >
                              <span className="font-mono text-[11px] font-bold text-zinc-400">
                                S{idx + 1}
                              </span>
                              <span>{st}</span>
                            </li>
                          );
                        })}
                      </ol>
                    )}

                    {activeSlide.example_answer && (
                      <div
                        className={`flex items-center gap-2 rounded-lg bg-white px-3.5 py-2 text-xs font-bold text-black sm:text-sm transition-opacity duration-300 ${
                          showExampleAnswer ? "video-step-enter opacity-100" : "opacity-15"
                        }`}
                      >
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{activeSlide.example_answer}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Narration Caption */}
              <div className="flex items-start gap-2 rounded-xl border border-zinc-800/90 bg-zinc-900/70 px-4 py-2.5 text-xs leading-relaxed text-zinc-300">
                <Volume2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
                <p className="min-w-0 flex-1">{activeSlide.narration_script}</p>
              </div>
            </div>
          </div>

          {/* Running Video Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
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
                    Play
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => goToSlide(currentIdx + 1)}
                disabled={currentIdx === totalSlides - 1}
                aria-label="Next slide"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-surface-border bg-surface-bg text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4 text-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleReplay}
                aria-label="Replay video from start"
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-surface-border bg-surface-bg px-2.5 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Replay</span>
              </button>

              <div
                role="group"
                aria-label="Playback speed"
                className="inline-flex items-center rounded-lg border border-surface-border bg-surface-subtle p-0.5 text-[11px] font-semibold"
              >
                {SPEED_OPTIONS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    aria-pressed={playbackRate === spd}
                    onClick={() => setPlaybackRate(spd)}
                    className={`rounded-md px-2 py-1 transition-colors ${
                      playbackRate === spd
                        ? "bg-neutral-900 text-white dark:bg-white dark:text-black"
                        : "text-ink-secondary hover:text-ink-primary"
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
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

          {/* Secondary Player Actions: Ask Doubt & Export Video */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-border pt-3">
            <button
              type="button"
              onClick={handleOpenDoubt}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-surface-border bg-surface-bg px-3.5 text-xs font-semibold text-ink-primary hover:bg-surface-subtle"
            >
              <MessageCircleQuestion className="h-3.5 w-3.5" aria-hidden="true" />
              Ask Doubt on This Slide
            </button>

            <button
              type="button"
              onClick={() => void handleExportVideo()}
              disabled={exportingVideo}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-neutral-900 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
            >
              {exportingVideo ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-current" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5 text-current" aria-hidden="true" />
              )}
              {exportingVideo ? exportProgress || "Exporting…" : "Export Video (.webm)"}
            </button>
          </div>

          {/* Inline Doubt Drawer */}
          {doubtOpen && (
            <div className="space-y-3 rounded-xl border border-surface-border bg-surface-bg p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-primary">
                  Doubt on Slide {currentIdx + 1}: {activeSlide.title}
                </span>
                <button
                  type="button"
                  onClick={() => setDoubtOpen(false)}
                  aria-label="Close doubt box"
                  className="rounded-md p-1 text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={doubtQuestion}
                  onChange={(e) => setDoubtQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleAskDoubtSubmit();
                    }
                  }}
                  placeholder="Ask anything about this slide…"
                  className="h-9 flex-1 rounded-lg border border-surface-border bg-surface-card px-3 text-xs text-ink-primary placeholder:text-ink-secondary"
                />
                <button
                  type="button"
                  onClick={() => void handleAskDoubtSubmit()}
                  disabled={doubtLoading || !doubtQuestion.trim()}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-neutral-900 px-4 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
                >
                  {doubtLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-current" aria-hidden="true" />
                  ) : (
                    <Send className="h-3.5 w-3.5 text-current" aria-hidden="true" />
                  )}
                  Ask
                </button>
              </div>
              {doubtAnswer && (
                <p
                  lang={slideLangAttr}
                  className="whitespace-pre-wrap rounded-lg border border-surface-border bg-surface-card p-3 text-xs leading-relaxed text-ink-primary sm:text-sm"
                >
                  {doubtAnswer}
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
