import { useEffect, useState, type FormEvent } from "react";
import {
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  Film,
  GraduationCap,
  ListChecks,
  Loader2,
  Network,
  RotateCcw,
  Route,
  Sparkles,
} from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { usePreferences } from "../contexts/PreferencesContext";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import {
  cacheMindMap,
  cacheStudyNote,
  isBrowserOffline,
  OFFLINE_CLOUD_MESSAGE,
} from "../utils/offlineStorage";
import {
  exportStudyPdfApi,
  fetchStudyStatus,
  generateMindMapApi,
  generateStudyAnswerApi,
  predictExamQuestionsApi,
} from "../services/api";
import type {
  StudyGenerateResponse,
  StudyMindMapResponse,
  StudyPredictQuestionsResponse,
  StudyStatusResponse,
} from "../types/api";
import { ModuleHeader } from "../components/common/ModuleHeader";
import { LanguageSelector } from "../components/common/LanguageSelector";
import { StructuredMarkdown } from "../components/common/StructuredMarkdown";
import { MathSolver } from "../components/study/MathSolver";
import { MindMapViewer } from "../components/study/MindMapViewer";
import { RoadmapMap } from "../components/study/RoadmapMap";
import { StudySummarizer } from "../components/study/StudySummarizer";
import { VideoExplainerPlayer } from "../components/study/VideoExplainerPlayer";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  StatusBanner,
} from "../components/common/StateViews";

const BTECH_MODES = [
  "2-Mark Answer",
  "5-Mark Answer",
  "10-Mark Answer",
  "MCQs",
  "Revision Notes",
  "Viva Questions",
];
const MBA_MODES = [
  "Case Study",
  "SWOT Analysis",
  "Marketing Plan",
  "Financial Calc",
  "Management Report",
];

export default function StudyAssistant() {
  useDocumentTitle("Study Assistant");
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();

  const [activeTab, setActiveTab] = useState<"generator" | "summarizer" | "math" | "video" | "roadmap">("generator");
  const [videoPrefillText, setVideoPrefillText] = useState<string | null>(null);
  const [mindMap, setMindMap] = useState<StudyMindMapResponse | null>(null);
  const [generatingMap, setGeneratingMap] = useState(false);
  const [pdfLang, setPdfLang] = useState<"en" | "te" | "both">(language);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [track, setTrack] = useState<"btech" | "mba">("btech");
  const [mode, setMode] = useState(BTECH_MODES[0]);
  const [topic, setTopic] = useState("");
  const [subject, setSubject] = useState("");
  const [semesterOrYear, setSemesterOrYear] = useState("");

  const [status, setStatus] = useState<StudyStatusResponse | null>(null);
  const [result, setResult] = useState<StudyGenerateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Predicted Exam Questions state
  const [predicted, setPredicted] = useState<StudyPredictQuestionsResponse | null>(null);
  const [predicting, setPredicting] = useState(false);
  const [openMarks, setOpenMarks] = useState<Record<"m2" | "m5" | "m10", boolean>>({
    m2: true,
    m5: true,
    m10: true,
  });
  const [openAnswerKeys, setOpenAnswerKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    fetchStudyStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  const modes =
    track === "btech"
      ? status?.btech_formats?.length
        ? status.btech_formats
        : BTECH_MODES
      : status?.mba_formats?.length
        ? status.mba_formats
        : MBA_MODES;

  const handleTrackChange = (next: "btech" | "mba") => {
    setTrack(next);
    const nextModes =
      next === "btech"
        ? status?.btech_formats?.length
          ? status.btech_formats
          : BTECH_MODES
        : status?.mba_formats?.length
          ? status.mba_formats
          : MBA_MODES;
    setMode(nextModes[0]);
  };

  const runGenerate = async () => {
    const trimmedTopic = topic.trim();
    if (!trimmedTopic) {
      setValidationError("Please enter your topic or question before generating an answer.");
      return;
    }
    if (trimmedTopic.length < 3) {
      setValidationError("Please enter at least 3 characters for your topic or question.");
      return;
    }
    if (isBrowserOffline()) {
      setValidationError(null);
      setApiError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setApiError("Please sign in to generate study answers.");
      return;
    }

    setValidationError(null);
    setApiError(null);
    setLoading(true);
    try {
      const data = await generateStudyAnswerApi(accessToken, {
        track,
        output_format: mode,
        topic: trimmedTopic,
        subject: subject.trim() || null,
        semester_or_year: semesterOrYear.trim() || null,
        language_preference: language,
      });
      setResult(data);
      cacheStudyNote(data);
    } catch (err) {
      setResult(null);
      setApiError(
        err instanceof Error
          ? err.message
          : "Unable to generate study answer. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void runGenerate();
  };

  const handlePredictQuestions = async () => {
    const trimmedTopic = topic.trim();
    if (!trimmedTopic || trimmedTopic.length < 3) {
      setValidationError("Enter a topic or syllabus (at least 3 characters) to predict exam questions.");
      return;
    }
    if (isBrowserOffline()) {
      setApiError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setApiError("Please sign in to predict exam questions.");
      return;
    }
    setValidationError(null);
    setApiError(null);
    setPredicting(true);
    setPredicted(null);
    try {
      const data = await predictExamQuestionsApi(accessToken, {
        topic: subject.trim() ? `${subject.trim()}: ${trimmedTopic}` : trimmedTopic,
        language,
      });
      setPredicted(data);
      setOpenAnswerKeys({});
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Could not predict exam questions.");
    } finally {
      setPredicting(false);
    }
  };

  const handleGenerateMindMap = async () => {
    const trimmedTopic = topic.trim();
    const source = result
      ? [result.topic, result.sections.english ?? "", result.sections.telugu ?? ""].join("\n")
      : trimmedTopic;
    if (!source || source.length < 3) {
      setValidationError("Enter a topic (at least 3 characters) to generate a mind map.");
      return;
    }
    if (isBrowserOffline()) {
      setApiError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setApiError("Please sign in to generate a mind map.");
      return;
    }
    setValidationError(null);
    setApiError(null);
    setGeneratingMap(true);
    try {
      const data = await generateMindMapApi(accessToken, {
        topicOrText: source,
        language,
      });
      setMindMap(data);
      cacheMindMap(data);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Could not generate mind map.");
    } finally {
      setGeneratingMap(false);
    }
  };

  const handleDownloadPredictedPdf = async () => {
    if (!accessToken || !predicted) return;
    setExportingPdf(true);
    try {
      const blob = await exportStudyPdfApi(accessToken, {
        title: predicted.title,
        subtitle: `Predicted Exam Questions (2 / 5 / 10 Marks) · ${predicted.language.toUpperCase()}`,
        language: predicted.language,
        sections: [
          {
            heading: "2-Mark Short Questions",
            body: "",
            items: predicted.short_2_marks.map((q, i) => `${i + 1}. ${q.question} — Key: ${q.answer_key}`),
          },
          {
            heading: "5-Mark Medium Questions",
            body: "",
            items: predicted.medium_5_marks.map((q, i) => `${i + 1}. ${q.question} — Key: ${q.answer_key}`),
          },
          {
            heading: "10-Mark Essay Questions",
            body: "",
            items: predicted.essay_10_marks.map((q, i) => `${i + 1}. ${q.question} — Key: ${q.answer_key}`),
          },
        ],
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sarvaai-predicted-questions.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Could not export PDF.");
    } finally {
      setExportingPdf(false);
    }
  };

  const handleCopyFull = () => {
    if (!result || !navigator.clipboard) return;
    const parts: string[] = [];
    if (result.sections.english) parts.push(`SIMPLE ENGLISH\n${result.sections.english}`);
    if (result.sections.telugu) parts.push(`SIMPLE TELUGU\n${result.sections.telugu}`);
    if (result.sections.additional) {
      parts.push(`ADDITIONAL INFORMATION\n${result.sections.additional}`);
    }
    const text = parts.length > 0 ? parts.join("\n\n") : result.plain_text;
    void navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadPdf = async () => {
    if (!accessToken || !result) return;
    setExportingPdf(true);
    setApiError(null);
    try {
      const blob = await exportStudyPdfApi(accessToken, {
        title: result.topic.slice(0, 140),
        subtitle: `${result.track.toUpperCase()} · ${result.output_format}${result.subject ? ` · ${result.subject}` : ""}`,
        language: pdfLang,
        content_english: result.sections.english ?? null,
        content_telugu: result.sections.telugu ?? null,
        additional_info: result.sections.additional ?? null,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "sarvaai-study-notes.pdf";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setApiError(err instanceof Error ? err.message : "Could not export PDF.");
    } finally {
      setExportingPdf(false);
    }
  };

  const activeLang = result?.language_preference ?? language;
  const showEnglish =
    Boolean(result?.sections.english) && (activeLang === "both" || activeLang === "en");
  const showTelugu =
    Boolean(result?.sections.telugu) && (activeLang === "both" || activeLang === "te");
  const showAdditional = Boolean(result?.sections.additional);
  const showFallback = Boolean(result && !showEnglish && !showTelugu && result.plain_text);

  return (
    <div className="space-y-6 pb-8">
      <ModuleHeader
        icon={GraduationCap}
        title="Study Assistant"
        teluguTitle="బిటెక్ & ఎంబీఏ అధ్యయన సహాయకుడు"
        badge={status?.configured ? `Live · ${status.provider}` : "Setup required"}
        subtitle="Structured BTech engineering and MBA business study answers with simple English and Telugu explanations."
      />

      {status && !status.configured && (
        <StatusBanner
          tone="warning"
          title="AI provider key not configured"
          description={
            status.missing_env_vars.length > 0
              ? `Active provider "${status.provider}" requires ${status.missing_env_vars.join(", ")} in backend/.env. SarvaAI never displays mock study answers.`
              : `Active provider "${status.provider}" is not currently configured on the server. SarvaAI never displays mock study answers.`
          }
        />
      )}

      <div
        role="tablist"
        aria-label="Study tools"
        className="flex flex-wrap gap-1.5 rounded-2xl border border-surface-border bg-surface-card p-1.5 shadow-sm"
      >
        {(
          [
            { id: "generator", label: "Study Generator", icon: GraduationCap },
            { id: "summarizer", label: "Smart Summarizer", icon: FileText },
            { id: "math", label: "Math Solver", icon: Calculator },
            { id: "video", label: "PDF-to-Video Explainer", icon: Film },
            { id: "roadmap", label: "Roadmap", icon: Route },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm ${
              activeTab === id
                ? "bg-neutral-900 text-white shadow-sm dark:bg-white dark:text-black"
                : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
            }`}
          >
            <Icon className="h-4 w-4 shrink-0 text-current" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {activeTab === "summarizer" ? (
        <StudySummarizer />
      ) : activeTab === "math" ? (
        <MathSolver
          onSendToVideo={(text) => {
            setVideoPrefillText(text);
            setActiveTab("video");
          }}
        />
      ) : activeTab === "video" ? (
        <VideoExplainerPlayer
          initialSourceText={videoPrefillText}
          onClearInitialSourceText={() => setVideoPrefillText(null)}
        />
      ) : activeTab === "roadmap" ? (
        <RoadmapMap />
      ) : (
        <>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-2xl border border-surface-border bg-surface-card p-6 shadow-sm space-y-6"
      >
        {/* Domain / Track Selector */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            Domain
          </p>
          <div
            role="tablist"
            aria-label="Study track"
            className="inline-flex rounded-xl border border-surface-border bg-surface-subtle p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={track === "btech"}
              onClick={() => handleTrackChange("btech")}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                track === "btech"
                  ? "bg-surface-card text-brand-primary shadow-sm"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              BTech Engineering
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={track === "mba"}
              onClick={() => handleTrackChange("mba")}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                track === "mba"
                  ? "bg-surface-card text-brand-primary shadow-sm"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              MBA Business
            </button>
          </div>
        </div>

        {/* Output Format Selector */}
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            Output format
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Output format">
            {modes.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={mode === item}
                onClick={() => setMode(item)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  mode === item
                    ? "border-brand-primary bg-brand-soft text-brand-primary"
                    : "border-surface-border bg-surface-bg text-ink-secondary hover:text-ink-primary"
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        {/* Student Input Section */}
        <div className="border-t border-surface-border pt-5 space-y-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="study-topic"
                className="block text-sm font-semibold text-ink-primary"
              >
                Enter your topic or question <span className="text-red-500">*</span>
              </label>
              <span className="text-[11px] text-ink-secondary">
                {topic.length} / 4000
              </span>
            </div>
            <textarea
              id="study-topic"
              rows={5}
              required
              maxLength={4000}
              value={topic}
              onChange={(e) => {
                setTopic(e.target.value);
                if (validationError) setValidationError(null);
              }}
              aria-invalid={Boolean(validationError) || undefined}
              aria-describedby={validationError ? "study-topic-error" : undefined}
              placeholder="Example: Explain supervised learning with an example..."
              className={`mt-2 w-full resize-y rounded-xl border bg-surface-bg p-3.5 text-sm leading-relaxed text-ink-primary placeholder:text-ink-secondary focus:outline-none focus:ring-2 ${
                validationError
                  ? "border-red-400 focus:ring-red-200 dark:border-red-700"
                  : "border-surface-border focus:border-brand-primary focus:ring-brand-primary/20"
              }`}
            />
            {validationError && (
              <p
                id="study-topic-error"
                role="alert"
                className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400"
              >
                {validationError}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="study-subject"
                className="block text-xs font-medium text-ink-secondary"
              >
                Subject (optional)
              </label>
              <input
                id="study-subject"
                type="text"
                maxLength={150}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={
                  track === "btech"
                    ? "e.g., Machine Learning, DBMS"
                    : "e.g., Marketing Management"
                }
                className="mt-1.5 h-10 w-full rounded-xl border border-surface-border bg-surface-bg px-3 text-sm text-ink-primary placeholder:text-ink-secondary focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
              />
            </div>

            <div>
              <label
                htmlFor="study-semester"
                className="block text-xs font-medium text-ink-secondary"
              >
                Semester / Year (optional)
              </label>
              <input
                id="study-semester"
                type="text"
                maxLength={80}
                value={semesterOrYear}
                onChange={(e) => setSemesterOrYear(e.target.value)}
                placeholder={
                  track === "btech"
                    ? "e.g., 3rd Year / Sem 5"
                    : "e.g., 1st Year / Sem 2"
                }
                className="mt-1.5 h-10 w-full rounded-xl border border-surface-border bg-surface-bg px-3 text-sm text-ink-primary placeholder:text-ink-secondary focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
              />
            </div>

            <div className="flex flex-col justify-start">
              <span className="block text-xs font-medium text-ink-secondary">
                Language
              </span>
              <div className="mt-1.5">
                <LanguageSelector value={language} onChange={setLanguage} size="md" />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={loading || (status !== null && !status.configured)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand-primary px-6 text-sm font-semibold text-white dark:text-zinc-950 shadow-sm transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              {loading ? "Generating Study Answer…" : "Generate Study Answer"}
            </button>

            <button
              type="button"
              onClick={() => void handlePredictQuestions()}
              disabled={predicting || loading || (status !== null && !status.configured)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-surface-border bg-surface-bg px-5 text-sm font-semibold text-ink-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-50"
            >
              {predicting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ListChecks className="h-4 w-4" aria-hidden="true" />
              )}
              {predicting ? "Predicting…" : "Predict Exam Questions"}
            </button>

            <button
              type="button"
              onClick={() => void handleGenerateMindMap()}
              disabled={generatingMap || loading || (status !== null && !status.configured)}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-surface-border bg-surface-bg px-5 text-sm font-semibold text-ink-primary transition-colors hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generatingMap ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Network className="h-4 w-4" aria-hidden="true" />
              )}
              {generatingMap ? "Mapping…" : "Generate Mind Map"}
            </button>

            <span className="text-xs text-ink-secondary">
              {track === "btech" ? "BTech" : "MBA"} · {mode}
            </span>
          </div>
        </div>
      </form>

      {apiError && <ErrorState title="Could not generate study answer" message={apiError} />}

      {mindMap && <MindMapViewer data={mindMap} />}

      {predicted && (
        <section
          lang={predicted.language === "te" ? "te" : undefined}
          className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-6 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-surface-border pb-3">
            <div>
              <h2 className="text-base font-semibold text-ink-primary">{predicted.title}</h2>
              <p className="text-xs text-ink-secondary">
                Predicted 2 / 5 / 10 mark exam questions with toggleable answer keys
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadPredictedPdf()}
              disabled={exportingPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-neutral-900 px-3 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
            >
              {exportingPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-current" aria-hidden="true" />
              ) : (
                <Download className="h-3.5 w-3.5 text-current" aria-hidden="true" />
              )}
              Download PDF
            </button>
          </div>

          {(
            [
              { key: "m2", label: "2 Marks — Short Questions", items: predicted.short_2_marks },
              { key: "m5", label: "5 Marks — Medium Questions", items: predicted.medium_5_marks },
              { key: "m10", label: "10 Marks — Essay Questions", items: predicted.essay_10_marks },
            ] as const
          ).map(({ key, label, items }) => (
            <div key={key} className="rounded-xl border border-surface-border bg-surface-bg">
              <button
                type="button"
                aria-expanded={openMarks[key]}
                onClick={() => setOpenMarks((prev) => ({ ...prev, [key]: !prev[key] }))}
                className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-ink-primary"
              >
                <span>
                  {label} ({items.length})
                </span>
                {openMarks[key] ? (
                  <ChevronUp className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
                )}
              </button>
              {openMarks[key] && (
                <div className="space-y-2.5 border-t border-surface-border p-4">
                  {items.map((item, idx) => {
                    const ansKey = `${key}-${idx}`;
                    const showKey = Boolean(openAnswerKeys[ansKey]);
                    return (
                      <div
                        key={ansKey}
                        className="space-y-1.5 rounded-lg border border-surface-border bg-surface-card p-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-sm font-medium text-ink-primary">
                            {idx + 1}. {item.question}
                          </p>
                          {item.answer_key && (
                            <button
                              type="button"
                              onClick={() =>
                                setOpenAnswerKeys((prev) => ({ ...prev, [ansKey]: !prev[ansKey] }))
                              }
                              className="shrink-0 rounded-md border border-surface-border px-2 py-0.5 text-[11px] font-medium text-ink-secondary hover:text-ink-primary"
                            >
                              {showKey ? "Hide Key" : "Answer Key"}
                            </button>
                          )}
                        </div>
                        {showKey && item.answer_key && (
                          <p className="whitespace-pre-wrap border-t border-surface-border pt-2 text-xs leading-relaxed text-ink-secondary">
                            {item.answer_key}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      {loading ? (
        <LoadingSkeleton lines={6} />
      ) : result ? (
        <article
          aria-label="Generated study answer"
          className="rounded-2xl border border-surface-border bg-surface-card p-6 shadow-sm space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-surface-border pb-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-brand-soft px-2.5 py-0.5 text-[11px] font-semibold text-brand-primary">
                  {result.track === "btech" ? "BTech" : "MBA"} · {result.output_format}
                </span>
                {result.subject && (
                  <span className="inline-flex items-center rounded-full border border-surface-border bg-surface-bg px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                    {result.subject}
                  </span>
                )}
                {result.semester_or_year && (
                  <span className="inline-flex items-center rounded-full border border-surface-border bg-surface-bg px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                    {result.semester_or_year}
                  </span>
                )}
              </div>
              <p className="text-xs text-ink-secondary">
                Model: {result.provider} / {result.model} · {(result.latency_ms / 1000).toFixed(1)}s
                {result.tokens_used !== null ? ` · ${result.tokens_used} tokens` : ""}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="PDF export language"
                value={pdfLang}
                onChange={(e) => setPdfLang(e.target.value as "en" | "te" | "both")}
                className="h-8 rounded-lg border border-surface-border bg-surface-bg px-2 text-xs font-medium text-ink-primary"
              >
                <option value="both">PDF: Both</option>
                <option value="en">PDF: English</option>
                <option value="te">PDF: Telugu</option>
              </select>
              <button
                type="button"
                onClick={() => void handleDownloadPdf()}
                disabled={exportingPdf}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-primary px-3 text-xs font-semibold text-white dark:text-zinc-950 hover:bg-brand-hover disabled:opacity-50"
              >
                {exportingPdf ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Download PDF
              </button>
              <button
                type="button"
                onClick={handleCopyFull}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-surface-border bg-surface-bg px-3 text-xs font-medium text-ink-secondary hover:text-ink-primary"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() => void runGenerate()}
                disabled={loading}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-surface-border bg-surface-bg px-3 text-xs font-medium text-ink-secondary hover:text-ink-primary disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Regenerate
              </button>
            </div>
          </div>

          {showEnglish && result.sections.english && (
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                Section 1 · Simple English
              </h2>
              <StructuredMarkdown content={result.sections.english} />
            </section>
          )}

          {showTelugu && result.sections.telugu && (
            <section
              lang="te"
              className={`space-y-2 ${showEnglish ? "border-t border-surface-border pt-5" : ""}`}
            >
              <h2
                lang="en"
                className="text-xs font-semibold uppercase tracking-wider text-ink-secondary"
              >
                Section 2 · Simple Telugu
              </h2>
              <StructuredMarkdown content={result.sections.telugu} />
            </section>
          )}

          {showFallback && (
            <section className="space-y-2">
              <StructuredMarkdown content={result.plain_text} />
            </section>
          )}

          {showAdditional && result.sections.additional && (
            <section className="rounded-xl border border-surface-border bg-surface-bg p-4 space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                Section 3 · Additional Information
              </h2>
              <StructuredMarkdown content={result.sections.additional} compact />
            </section>
          )}
        </article>
      ) : (
        <EmptyState
          icon={GraduationCap}
          title={`Ready: ${track === "btech" ? "BTech" : "MBA"} · ${mode}`}
          description="Enter your topic or question above and click Generate Study Answer to receive structured exam-ready notes, examples, and bilingual explanations from the SarvaAI AI orchestrator."
        />
      )}
        </>
      )}
    </div>
  );
}
