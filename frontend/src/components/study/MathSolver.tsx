import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  Calculator,
  Camera,
  CheckCircle2,
  Download,
  Film,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { usePreferences } from "../../contexts/PreferencesContext";
import { exportStudyPdfApi, solveMathProblemApi } from "../../services/api";
import type { StudyMathSolveResponse } from "../../types/api";
import { isBrowserOffline, OFFLINE_CLOUD_MESSAGE } from "../../utils/offlineStorage";
import { LanguageSelector } from "../common/LanguageSelector";
import { ErrorState, LoadingSkeleton } from "../common/StateViews";
import { CameraCapture } from "../vision/CameraCapture";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

interface MathSolverProps {
  onSendToVideo?: (sourceText: string) => void;
}

export function MathSolver({ onSendToVideo }: MathSolverProps) {
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [problem, setProblem] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [showCamera, setShowCamera] = useState(false);

  const [result, setResult] = useState<StudyMathSolveResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const attachImage = (file: File) => {
    if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
      setError("Image must be non-empty and under 10 MB.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setImageFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setShowCamera(false);
    setError(null);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (!selected) return;
    attachImage(selected);
    event.target.value = "";
  };

  const clearImage = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setImageFile(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isBrowserOffline()) {
      setError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setError("Please sign in to solve math problems.");
      return;
    }
    if (!problem.trim() && !imageFile) {
      setError("Type a math problem or upload/snap a photo to solve.");
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const data = await solveMathProblemApi(accessToken, {
        problem: problem.trim(),
        file: imageFile,
        language,
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not solve problem.");
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!accessToken || !result) return;
    setExportingPdf(true);
    setError(null);
    try {
      const blob = await exportStudyPdfApi(accessToken, {
        title: result.problem_summary.slice(0, 140),
        subtitle: `Math Solver · ${result.language.toUpperCase()}`,
        language: result.language,
        sections: [
          { heading: "Given", body: result.given, items: [] },
          { heading: "Formula / Concept", body: result.concept, items: [] },
          { heading: "Step-by-Step Solution", body: "", items: result.steps },
          { heading: "Final Answer", body: result.final_answer, items: [] },
          ...(result.example_check
            ? [{ heading: "Verification Check", body: result.example_check, items: [] }]
            : []),
        ],
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sarvaai-math-solution.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export PDF.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleSendToVideo = () => {
    if (!result || !onSendToVideo) return;
    const formatted = [
      `Problem: ${result.problem_summary}`,
      `Given: ${result.given}`,
      `Formula / Concept: ${result.concept}`,
      "Step-by-Step Solution:",
      ...result.steps.map((s, i) => `${i + 1}. ${s}`),
      `Final Answer: ${result.final_answer}`,
      result.example_check ? `Verification: ${result.example_check}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    onSendToVideo(formatted);
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-ink-primary">
              Math &amp; Numerical Problem Solver
            </h2>
            <p className="text-xs leading-relaxed text-ink-secondary">
              Type any algebra, calculus, matrix, probability, or CS numerical — or snap a photo for step-by-step solving.
            </p>
          </div>
          <LanguageSelector value={language} onChange={setLanguage} size="sm" />
        </div>

        <div>
          <label htmlFor="math-problem-input" className="visually-hidden">
            Enter your math problem
          </label>
          <textarea
            id="math-problem-input"
            rows={4}
            value={problem}
            onChange={(e) => setProblem(e.target.value)}
            placeholder="Example: Solve 2x^2 - 7x + 3 = 0, or find the determinant of [[2,3],[1,4]], or calculate 3NF / page fault rate…"
            className="w-full rounded-xl border border-surface-border bg-surface-bg p-3.5 text-sm leading-relaxed text-ink-primary placeholder:text-ink-secondary focus:border-ink-primary focus:outline-none"
          />
        </div>

        {showCamera && (
          <div className="rounded-xl border border-surface-border bg-surface-bg p-3">
            <CameraCapture
              maxBytes={MAX_IMAGE_BYTES}
              maxSizeMb={10}
              autoStart
              onCapture={attachImage}
              onClose={() => setShowCamera(false)}
            />
          </div>
        )}

        {imageFile && previewUrl && (
          <div className="flex items-center gap-3 rounded-xl border border-surface-border bg-surface-bg p-3">
            <img
              src={previewUrl}
              alt="Math problem preview"
              className="h-16 w-16 rounded-lg border border-surface-border object-cover"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-ink-primary">
                {imageFile.name}
              </p>
              <p className="text-[11px] text-ink-secondary">
                Ready to read &amp; solve
              </p>
            </div>
            <button
              type="button"
              onClick={clearImage}
              aria-label="Remove problem photo"
              className="rounded-lg p-1.5 text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="submit"
            disabled={loading || (!problem.trim() && !imageFile)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-neutral-900 px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-current" aria-hidden="true" />
            ) : (
              <Sparkles className="h-4 w-4 shrink-0 text-current" aria-hidden="true" />
            )}
            {loading ? "Solving…" : "Solve Step by Step"}
          </button>

          <button
            type="button"
            onClick={() => setShowCamera((s) => !s)}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-surface-border bg-surface-bg px-3.5 text-xs font-semibold text-ink-primary transition-colors hover:bg-surface-subtle"
          >
            <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
            Snap Photo
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-surface-border bg-surface-bg px-3.5 text-xs font-semibold text-ink-primary transition-colors hover:bg-surface-subtle"
          >
            <ImagePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
            Upload Screenshot
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            onChange={handleFileChange}
            className="visually-hidden"
          />
        </div>
      </form>

      {error && <ErrorState title="Math solver error" message={error} />}
      {loading && <LoadingSkeleton lines={6} />}

      {!loading && result && (
        <section
          lang={result.language === "te" ? "te" : undefined}
          className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-surface-border pb-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Solution Walkthrough</span>
              </div>
              <h3 className="text-base font-semibold text-ink-primary">
                {result.problem_summary}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onSendToVideo && (
                <button
                  type="button"
                  onClick={handleSendToVideo}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-neutral-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
                >
                  <Film className="h-3.5 w-3.5 shrink-0 text-current" aria-hidden="true" />
                  Send to Video Explainer
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleDownloadPdf()}
                disabled={exportingPdf}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-surface-border bg-surface-bg px-3 text-xs font-medium text-ink-primary hover:bg-surface-subtle disabled:opacity-50"
              >
                {exportingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Download PDF
              </button>
            </div>
          </div>

          {/* Given & Concept Grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-surface-border bg-surface-bg p-4">
              <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                Given
              </h4>
              <p className="text-sm leading-relaxed text-ink-primary">{result.given}</p>
            </div>
            <div className="rounded-xl border border-surface-border bg-surface-bg p-4">
              <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
                Formula / Concept
              </h4>
              <p className="text-sm leading-relaxed text-ink-primary">{result.concept}</p>
            </div>
          </div>

          {/* Step-by-Step Solution */}
          <div className="space-y-2.5 rounded-xl border border-surface-border bg-surface-bg p-4">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
              Step-by-Step Solution
            </h4>
            <ol className="space-y-2.5">
              {result.steps.map((step, idx) => (
                <li key={idx} className="flex items-start gap-3 text-sm leading-relaxed text-ink-primary">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-surface-border bg-surface-card font-mono text-xs font-semibold text-ink-primary">
                    {idx + 1}
                  </span>
                  <span className="flex-1">{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {/* Highlighted Final Answer */}
          <div className="flex items-start gap-3 rounded-xl bg-neutral-900 p-4 text-white dark:bg-white dark:text-black">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-current" aria-hidden="true" />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider opacity-75">
                Final Answer
              </p>
              <p className="mt-0.5 text-base font-bold leading-snug sm:text-lg">
                {result.final_answer}
              </p>
            </div>
          </div>

          {result.example_check && (
            <div className="rounded-xl border border-surface-border border-l-2 border-l-ink-primary bg-surface-bg px-4 py-3 text-xs leading-relaxed text-ink-secondary sm:text-sm">
              <span className="font-semibold text-ink-primary">Quick Check: </span>
              {result.example_check}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
