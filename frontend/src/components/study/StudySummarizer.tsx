import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  HelpCircle,
  Layers,
  Lightbulb,
  Loader2,
  Network,
  RotateCw,
  Sigma,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { usePreferences } from "../../contexts/PreferencesContext";
import {
  exportStudyPdfApi,
  generateMindMapApi,
  generateQuickQuizApi,
  generateStudyFlashcardsApi,
  summarizeStudyApi,
} from "../../services/api";
import {
  cacheFlashcardDeck,
  cacheMindMap,
  cacheQuickQuiz,
  cacheSummary,
  extractLocalSummaryAndKeywords,
  isBrowserOffline,
  OFFLINE_CLOUD_MESSAGE,
} from "../../utils/offlineStorage";
import type {
  FlashcardItem,
  QuickQuizQuestion,
  StudyMindMapResponse,
  StudySummarizeResponse,
  SummaryDepth,
} from "../../types/api";
import { MindMapViewer } from "./MindMapViewer";
import { LanguageSelector } from "../common/LanguageSelector";
import { ErrorState, LoadingSkeleton, StatusBanner } from "../common/StateViews";

const MAX_PDF_BYTES = 10 * 1024 * 1024;

const DEPTH_OPTIONS: Array<{ value: SummaryDepth; label: string; hint: string }> = [
  { value: "concise", label: "Concise", hint: "Quick revision" },
  { value: "detailed", label: "Detailed", hint: "Balanced breakdown" },
  { value: "comprehensive", label: "Comprehensive", hint: "Full study guide" },
];

export function StudySummarizer() {
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputMode, setInputMode] = useState<"text" | "pdf">("text");
  const [summaryDepth, setSummaryDepth] = useState<SummaryDepth>("detailed");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<StudySummarizeResponse | null>(null);
  const [offlineKeywords, setOfflineKeywords] = useState<string[]>([]);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Flashcards & Instant MCQ Quiz state
  const [flashcards, setFlashcards] = useState<FlashcardItem[]>([]);
  const [cardIdx, setCardIdx] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);
  const [loadingCards, setLoadingCards] = useState(false);

  const [quiz, setQuiz] = useState<QuickQuizQuestion[]>([]);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [loadingQuiz, setLoadingQuiz] = useState(false);

  const [mindMap, setMindMap] = useState<StudyMindMapResponse | null>(null);
  const [loadingMindMap, setLoadingMindMap] = useState(false);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (!selected) return;
    if (!selected.name.toLowerCase().endsWith(".pdf")) {
      setFile(null);
      setError("Please select a valid .pdf file.");
      return;
    }
    if (selected.size === 0) {
      setFile(null);
      setError("The selected PDF file is empty.");
      return;
    }
    if (selected.size > MAX_PDF_BYTES) {
      setFile(null);
      setError("PDF file exceeds the 10 MB limit.");
      return;
    }
    setError(null);
    setFile(selected);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (inputMode === "pdf" && !file) {
      setError("Please upload a PDF file first.");
      return;
    }
    if (inputMode === "text" && text.trim().length < 20) {
      setError("Please paste at least 20 characters of text to summarize.");
      return;
    }

    // Offline graceful fallback: on-device extractive summarization & keyword extraction
    if (isBrowserOffline()) {
      setError(null);
      if (inputMode === "pdf") {
        setResult(null);
        setOfflineKeywords([]);
        setOfflineNotice(null);
        setError(OFFLINE_CLOUD_MESSAGE);
        return;
      }
      const local = extractLocalSummaryAndKeywords(text.trim());
      const offlineResult: StudySummarizeResponse = {
        source_type: "text",
        filename: null,
        language,
        summary_depth: summaryDepth,
        tldr: local.tldr,
        topic_breakdown: [],
        key_formulas: [],
        key_points: local.keyPoints,
        exam_tips:
          local.keywords.length > 0
            ? [`Key terms to remember: ${local.keywords.join(", ")}`]
            : [],
        chunks_processed: 1,
        provider: "local",
        model: "on-device-extractive",
        tokens_used: null,
        latency_ms: 0,
      };
      setResult(offlineResult);
      setOfflineKeywords(local.keywords);
      setOfflineNotice(
        "Generated offline using on-device text analysis. Reconnect for live AI summaries."
      );
      cacheSummary({ ...offlineResult, source_type: "text" }, local.keywords);
      return;
    }

    if (!accessToken) {
      setError("Please sign in to summarize study material.");
      return;
    }

    setLoading(true);
    setError(null);
    setOfflineNotice(null);
    setOfflineKeywords([]);
    setResult(null);
    try {
      const data = await summarizeStudyApi(accessToken, {
        file: inputMode === "pdf" ? file : null,
        text: inputMode === "text" ? text.trim() : "",
        language,
        summaryDepth,
      });
      setResult(data);
      cacheSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Summarization failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!accessToken || !result) return;
    setDownloadingPdf(true);
    setError(null);
    try {
      const sections = [
        { heading: "TL;DR", body: result.tldr, items: [] },
        ...(result.topic_breakdown ?? []).map((t) => ({
          heading: t.topic,
          body: t.details,
          items: [],
        })),
        ...(result.key_formulas && result.key_formulas.length > 0
          ? [{ heading: "Key Formulas & Terms", body: "", items: result.key_formulas }]
          : []),
        { heading: "Key Points", body: "", items: result.key_points },
        { heading: "Exam Tips", body: "", items: result.exam_tips },
      ];
      const blob = await exportStudyPdfApi(accessToken, {
        title: result.filename ? `Summary — ${result.filename}` : "SarvaAI Smart Summary",
        subtitle: `Depth: ${(result.summary_depth ?? summaryDepth).toUpperCase()} · Language: ${result.language.toUpperCase()}`,
        language: result.language,
        sections,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sarvaai-summary.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export PDF.");
    } finally {
      setDownloadingPdf(false);
    }
  };

  const buildStudyTextFromResult = (): string => {
    if (!result) return "";
    const parts: string[] = [result.tldr];
    for (const t of result.topic_breakdown ?? []) parts.push(`${t.topic}: ${t.details}`);
    if (result.key_formulas?.length) parts.push(`Formulas: ${result.key_formulas.join("; ")}`);
    if (result.key_points.length) parts.push(`Key points: ${result.key_points.join("; ")}`);
    if (result.exam_tips.length) parts.push(`Exam tips: ${result.exam_tips.join("; ")}`);
    return parts.join("\n").trim();
  };

  const handleGenerateFlashcards = async () => {
    if (!result) return;
    if (isBrowserOffline()) {
      setError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setError("Please sign in to generate flashcards.");
      return;
    }
    setLoadingCards(true);
    setError(null);
    try {
      const data = await generateStudyFlashcardsApi(accessToken, {
        text: buildStudyTextFromResult(),
        language: result.language,
        count: 8,
      });
      setFlashcards(data.cards);
      setCardIdx(0);
      setCardFlipped(false);
      cacheFlashcardDeck(
        result.filename || result.tldr.slice(0, 60) || "Summary Flashcards",
        result.language,
        data.cards
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate flashcards.");
    } finally {
      setLoadingCards(false);
    }
  };

  const handleGenerateQuiz = async () => {
    if (!result) return;
    if (isBrowserOffline()) {
      setError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setError("Please sign in to generate a quiz.");
      return;
    }
    setLoadingQuiz(true);
    setError(null);
    try {
      const data = await generateQuickQuizApi(accessToken, {
        text: buildStudyTextFromResult(),
        language: result.language,
      });
      setQuiz(data.questions);
      setQuizAnswers({});
      cacheQuickQuiz(
        result.filename || result.tldr.slice(0, 60) || "Quick Quiz",
        result.language,
        data.questions
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate quiz.");
    } finally {
      setLoadingQuiz(false);
    }
  };

  const handleGenerateMindMap = async () => {
    if (!result) return;
    if (isBrowserOffline()) {
      setError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setError("Please sign in to generate a mind map.");
      return;
    }
    setLoadingMindMap(true);
    setError(null);
    try {
      const data = await generateMindMapApi(accessToken, {
        topicOrText: buildStudyTextFromResult(),
        language: result.language,
      });
      setMindMap(data);
      cacheMindMap(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate mind map.");
    } finally {
      setLoadingMindMap(false);
    }
  };

  const quizAnsweredCount = Object.keys(quizAnswers).length;
  const quizScore = quiz.reduce(
    (sum, q, idx) => sum + (quizAnswers[idx] === q.correct_index ? 1 : 0),
    0
  );

  const topicBreakdown = result?.topic_breakdown ?? [];
  const keyFormulas = result?.key_formulas ?? [];

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink-primary">
              Smart PDF &amp; Answer Summarizer
            </h2>
            <p className="text-xs text-ink-secondary">
              Map-Reduce chunking handles large multi-chapter PDFs cleanly — preserving formulas, definitions, and late chapters.
            </p>
          </div>
          <LanguageSelector value={language} onChange={setLanguage} size="sm" />
        </div>

        {/* Summary Depth Selector */}
        <div className="space-y-2 border-t border-surface-border pt-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
            Summary Depth
          </p>
          <div
            role="group"
            aria-label="Summary depth"
            className="grid grid-cols-1 gap-2 sm:grid-cols-3"
          >
            {DEPTH_OPTIONS.map((opt) => {
              const active = summaryDepth === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSummaryDepth(opt.value)}
                  className={`flex flex-col items-start rounded-xl border px-3.5 py-2 text-left transition-colors ${
                    active
                      ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-black"
                      : "border-surface-border bg-surface-bg text-ink-primary hover:border-ink-secondary"
                  }`}
                >
                  <span className="text-xs font-semibold">{opt.label}</span>
                  <span
                    className={`text-[11px] ${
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

        <div className="inline-flex rounded-lg border border-surface-border bg-surface-subtle p-0.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setInputMode("text");
              setError(null);
            }}
            className={`rounded-md px-3 py-1.5 transition-colors ${
              inputMode === "text"
                ? "bg-surface-card text-ink-primary shadow-sm"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            Paste Text / Answer
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode("pdf");
              setError(null);
            }}
            className={`rounded-md px-3 py-1.5 transition-colors ${
              inputMode === "pdf"
                ? "bg-surface-card text-ink-primary shadow-sm"
                : "text-ink-secondary hover:text-ink-primary"
            }`}
          >
            Upload PDF
          </button>
        </div>

        {inputMode === "text" ? (
          <div>
            <label htmlFor="summarizer-text" className="visually-hidden">
              Paste text or answer to summarize
            </label>
            <textarea
              id="summarizer-text"
              rows={6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Paste a lecture paragraph, textbook section, or long answer here…"
              className="w-full rounded-xl border border-surface-border bg-surface-bg p-3.5 text-sm text-ink-primary placeholder:text-ink-secondary"
            />
          </div>
        ) : (
          <div className="space-y-2">
            <label
              htmlFor="summarizer-pdf-input"
              className="flex min-h-[130px] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-surface-border bg-surface-bg p-5 text-center transition-colors hover:border-ink-secondary"
            >
              <Upload className="h-6 w-6 text-ink-secondary" aria-hidden="true" />
              <p className="text-sm font-medium text-ink-primary">
                {file ? file.name : "Click to upload a PDF (max 10 MB, up to 250 pages)"}
              </p>
              <p className="text-xs text-ink-secondary">
                Processed strictly in memory via chunked Map-Reduce summarization
              </p>
            </label>
            <input
              ref={fileInputRef}
              id="summarizer-pdf-input"
              type="file"
              accept=".pdf,application/pdf"
              onChange={handleFileChange}
              className="visually-hidden"
            />
            {file && (
              <button
                type="button"
                onClick={() => {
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
        )}

        <button
          type="submit"
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-neutral-900 px-5 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-current" aria-hidden="true" />
          ) : (
            <Sparkles className="h-4 w-4 shrink-0 text-current" aria-hidden="true" />
          )}
          {loading ? "Summarizing full document…" : "Summarize"}
        </button>
      </form>

      {error && <ErrorState title="Summarization error" message={error} />}
      {loading && <LoadingSkeleton lines={6} />}

      {!loading && result && (
        <section
          lang={result.language === "te" ? "te" : undefined}
          className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6"
        >
          {offlineNotice && (
            <StatusBanner
              tone="info"
              title="On-device offline summary"
              description={offlineNotice}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-border pb-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-ink-primary">Summary</h3>
              <p className="text-xs text-ink-secondary">
                {result.filename ? `${result.filename} · ` : ""}
                {(result.summary_depth ?? summaryDepth).toUpperCase()} ·{" "}
                {result.chunks_processed && result.chunks_processed > 1
                  ? `${result.chunks_processed} chunks · `
                  : ""}
                {result.model} · {(result.latency_ms / 1000).toFixed(1)}s
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              disabled={downloadingPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-surface-border bg-surface-bg px-3 text-xs font-medium text-ink-primary hover:bg-surface-subtle disabled:opacity-50"
            >
              {downloadingPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Download PDF
            </button>
          </div>

          <div className="rounded-xl border border-surface-border bg-surface-bg p-4">
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
              TL;DR
            </h4>
            <p className="text-sm leading-relaxed text-ink-primary">{result.tldr}</p>
          </div>

          {topicBreakdown.length > 0 && (
            <div className="space-y-2.5 rounded-xl border border-surface-border bg-surface-bg p-4">
              <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Topic-by-Topic Detailed Breakdown
              </h4>
              <div className="space-y-3">
                {topicBreakdown.map((item, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-surface-border bg-surface-card p-3"
                  >
                    <h5 className="text-xs font-semibold text-ink-primary sm:text-sm">
                      {item.topic}
                    </h5>
                    <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-ink-secondary sm:text-sm">
                      {item.details}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {keyFormulas.length > 0 && (
            <div className="rounded-xl border border-surface-border bg-surface-bg p-4">
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                <Sigma className="h-3.5 w-3.5" aria-hidden="true" />
                Key Formulas &amp; Terms
              </h4>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-primary">
                {keyFormulas.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}

          {result.key_points.length > 0 && (
            <div className="rounded-xl border border-surface-border bg-surface-bg p-4">
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Key Points
              </h4>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-primary">
                {result.key_points.map((pt, i) => (
                  <li key={i}>{pt}</li>
                ))}
              </ul>
            </div>
          )}

          {offlineKeywords.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                Keywords:
              </span>
              {offlineKeywords.map((kw) => (
                <span
                  key={kw}
                  className="rounded-full border border-surface-border bg-surface-subtle px-2.5 py-0.5 text-[11px] font-medium text-ink-primary"
                >
                  {kw}
                </span>
              ))}
            </div>
          )}

          {result.exam_tips.length > 0 && (
            <div className="rounded-xl border border-surface-border border-l-2 border-l-ink-primary bg-surface-bg p-4">
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-primary">
                <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
                Exam Tips &amp; Takeaways
              </h4>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-primary">
                {result.exam_tips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Action Buttons: Flashcards & Quick Quiz */}
          <div className="flex flex-wrap items-center gap-2 border-t border-surface-border pt-4">
            <button
              type="button"
              onClick={() => void handleGenerateFlashcards()}
              disabled={loadingCards}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-neutral-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
            >
              {loadingCards ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-current" aria-hidden="true" />
              ) : (
                <Layers className="h-3.5 w-3.5 text-current" aria-hidden="true" />
              )}
              {loadingCards ? "Generating Flashcards…" : "Generate Flashcards"}
            </button>

            <button
              type="button"
              onClick={() => void handleGenerateQuiz()}
              disabled={loadingQuiz}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-surface-border bg-surface-bg px-4 text-xs font-semibold text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-50"
            >
              {loadingQuiz ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {loadingQuiz ? "Building Quiz…" : "Quick Quiz (5 MCQs)"}
            </button>

            <button
              type="button"
              onClick={() => void handleGenerateMindMap()}
              disabled={loadingMindMap}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-surface-border bg-surface-bg px-4 text-xs font-semibold text-ink-primary transition-colors hover:bg-surface-subtle disabled:opacity-50"
            >
              {loadingMindMap ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Network className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {loadingMindMap ? "Mapping…" : "Generate Mind Map"}
            </button>
          </div>

          {mindMap && <MindMapViewer data={mindMap} />}

          {/* Interactive Flip Flashcards */}
          {flashcards.length > 0 && flashcards[cardIdx] && (
            <div className="space-y-3 rounded-xl border border-surface-border bg-surface-bg p-4">
              <div className="flex items-center justify-between text-xs text-ink-secondary">
                <span className="font-semibold uppercase tracking-wider text-ink-primary">
                  Flashcards · {flashcards[cardIdx].topic}
                </span>
                <span className="font-mono">
                  {cardIdx + 1} / {flashcards.length}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setCardFlipped((f) => !f)}
                className="flex min-h-[140px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-neutral-900 p-6 text-center text-white transition-colors hover:bg-neutral-800 dark:border-zinc-200 dark:bg-white dark:text-black dark:hover:bg-neutral-100"
              >
                <span className="text-[10px] font-semibold uppercase tracking-widest opacity-60">
                  {cardFlipped ? "Answer (tap to flip)" : "Question (tap to flip)"}
                </span>
                <span className="text-sm font-semibold leading-relaxed sm:text-base">
                  {cardFlipped ? flashcards[cardIdx].back : flashcards[cardIdx].front}
                </span>
                <RotateCw className="mt-1 h-3.5 w-3.5 opacity-60" aria-hidden="true" />
              </button>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  disabled={cardIdx === 0}
                  onClick={() => {
                    setCardIdx((i) => Math.max(0, i - 1));
                    setCardFlipped(false);
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-surface-border bg-surface-card px-3 text-xs font-medium text-ink-primary hover:bg-surface-subtle disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
                </button>
                <span className="text-[11px] text-ink-secondary">Saved offline automatically</span>
                <button
                  type="button"
                  disabled={cardIdx === flashcards.length - 1}
                  onClick={() => {
                    setCardIdx((i) => Math.min(flashcards.length - 1, i + 1));
                    setCardFlipped(false);
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-surface-border bg-surface-card px-3 text-xs font-medium text-ink-primary hover:bg-surface-subtle disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Interactive 5-MCQ Quiz */}
          {quiz.length > 0 && (
            <div className="space-y-4 rounded-xl border border-surface-border bg-surface-bg p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-primary">
                  Instant MCQ Quiz
                </h4>
                <span className="rounded-full bg-neutral-900 px-3 py-0.5 font-mono text-xs font-semibold text-white dark:bg-white dark:text-black">
                  Score: {quizScore} / {quiz.length}
                  {quizAnsweredCount < quiz.length ? ` (${quizAnsweredCount} answered)` : ""}
                </span>
              </div>

              <div className="space-y-4">
                {quiz.map((q, qIdx) => {
                  const selected = quizAnswers[qIdx];
                  const answered = selected !== undefined;
                  return (
                    <div
                      key={qIdx}
                      className="space-y-2 rounded-lg border border-surface-border bg-surface-card p-3.5"
                    >
                      <p className="text-sm font-semibold text-ink-primary">
                        {qIdx + 1}. {q.question}
                      </p>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {q.options.map((opt, optIdx) => {
                          const isChosen = selected === optIdx;
                          const isCorrect = optIdx === q.correct_index;
                          let cls =
                            "border-surface-border bg-surface-bg text-ink-primary hover:bg-surface-subtle";
                          if (answered && isCorrect) {
                            cls =
                              "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-black";
                          } else if (answered && isChosen && !isCorrect) {
                            cls = "border-zinc-400 bg-zinc-200 text-zinc-700 line-through dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300";
                          }
                          return (
                            <button
                              key={optIdx}
                              type="button"
                              disabled={answered}
                              onClick={() =>
                                setQuizAnswers((prev) => ({ ...prev, [qIdx]: optIdx }))
                              }
                              className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors ${cls}`}
                            >
                              <span>{opt}</span>
                              {answered && isCorrect && (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-current" aria-hidden="true" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                      {answered && q.explanation && (
                        <p className="border-t border-surface-border pt-2 text-xs text-ink-secondary">
                          <span className="font-semibold text-ink-primary">Why: </span>
                          {q.explanation}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
