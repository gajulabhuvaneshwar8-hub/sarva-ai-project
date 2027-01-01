import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Download,
  FileText,
  Lightbulb,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { usePreferences } from "../../contexts/PreferencesContext";
import { exportStudyPdfApi, summarizeStudyApi } from "../../services/api";
import {
  cacheSummary,
  extractLocalSummaryAndKeywords,
  isBrowserOffline,
  OFFLINE_CLOUD_MESSAGE,
} from "../../utils/offlineStorage";
import type { StudySummarizeResponse } from "../../types/api";
import { LanguageSelector } from "../common/LanguageSelector";
import { ErrorState, LoadingSkeleton, StatusBanner } from "../common/StateViews";

const MAX_PDF_BYTES = 10 * 1024 * 1024;

export function StudySummarizer() {
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputMode, setInputMode] = useState<"text" | "pdf">("text");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<StudySummarizeResponse | null>(null);
  const [offlineKeywords, setOfflineKeywords] = useState<string[]>([]);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

    // Offline graceful fallback: run local sentence-scoring & keyword extraction on pasted text.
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
        tldr: local.tldr,
        key_points: local.keyPoints,
        exam_tips:
          local.keywords.length > 0
            ? [`Key terms to remember: ${local.keywords.join(", ")}`]
            : [],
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
      const blob = await exportStudyPdfApi(accessToken, {
        title: result.filename ? `Summary — ${result.filename}` : "SarvaAI Smart Summary",
        subtitle: `Language: ${result.language.toUpperCase()} · Model: ${result.model}`,
        language: result.language,
        sections: [
          { heading: "TL;DR", body: result.tldr, items: [] },
          { heading: "Key Points", body: "", items: result.key_points },
          { heading: "Exam Tips", body: "", items: result.exam_tips },
        ],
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

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink-primary">
              Smart PDF &amp; Answer Summarizer
            </h2>
            <p className="text-xs text-ink-secondary">
              Get a scannable TL;DR, key bullet points, and exam takeaways in English, Telugu, or Both.
            </p>
          </div>
          <LanguageSelector value={language} onChange={setLanguage} size="sm" />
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
                {file ? file.name : "Click to upload a PDF (max 10 MB)"}
              </p>
              <p className="text-xs text-ink-secondary">
                Text-based PDFs processed strictly in memory via pypdf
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
                className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline dark:text-red-400"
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
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-primary px-5 text-sm font-semibold text-white dark:text-zinc-950 hover:bg-brand-hover disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          )}
          {loading ? "Summarizing…" : "Summarize"}
        </button>
      </form>

      {error && <ErrorState title="Summarization error" message={error} />}
      {loading && <LoadingSkeleton lines={5} />}

      {!loading && result && (
        <section className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-6 shadow-sm">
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
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/25">
              <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                <Lightbulb className="h-3.5 w-3.5" aria-hidden="true" />
                Exam Tips &amp; Takeaways
              </h4>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-amber-950 dark:text-amber-100">
                {result.exam_tips.map((tip, i) => (
                  <li key={i}>{tip}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
