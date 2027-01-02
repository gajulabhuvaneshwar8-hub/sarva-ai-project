import { useState, type FormEvent } from "react";
import {
  BookOpen,
  Check,
  CheckCircle2,
  Circle,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  MapPin,
  Route,
  Youtube,
} from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { usePreferences } from "../../contexts/PreferencesContext";
import { generateRoadmapApi } from "../../services/api";
import type { RoadmapResource, StudyRoadmapResponse } from "../../types/api";
import {
  isBrowserOffline,
  OFFLINE_CLOUD_MESSAGE,
  readRoadmapState,
  saveRoadmapState,
} from "../../utils/offlineStorage";
import { isSafeUrl } from "../../utils/url";
import { LanguageSelector } from "../common/LanguageSelector";
import { ErrorState, LoadingSkeleton } from "../common/StateViews";

const PRESET_GOALS = [
  "Full-Stack Developer",
  "Data Analyst",
  "DBMS & OS Exam Prep",
  "GATE CSE",
];

const WEEK_OPTIONS = [2, 4, 8, 12];

export function RoadmapMap() {
  const { accessToken } = useAuth();
  const { language, setLanguage } = usePreferences();

  const initialCached = readRoadmapState();
  const [goal, setGoal] = useState(initialCached?.roadmap.goal ?? "");
  const [level, setLevel] = useState<"beginner" | "intermediate">(
    initialCached?.roadmap.current_level ?? "beginner"
  );
  const [weeks, setWeeks] = useState(initialCached?.roadmap.total_weeks ?? 4);
  const [roadmap, setRoadmap] = useState<StudyRoadmapResponse | null>(
    initialCached?.roadmap ?? null
  );
  const [completedIds, setCompletedIds] = useState<string[]>(
    initialCached?.completedIds ?? []
  );
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanGoal = goal.trim();
    if (cleanGoal.length < 2) {
      setError("Enter a career or learning goal first.");
      return;
    }
    if (isBrowserOffline()) {
      setError(OFFLINE_CLOUD_MESSAGE);
      return;
    }
    if (!accessToken) {
      setError("Please sign in to generate a personalized roadmap.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await generateRoadmapApi(accessToken, {
        goal: cleanGoal,
        current_level: level,
        timeline_weeks: weeks,
        language,
      });
      setRoadmap(data);
      setCompletedIds([]);
      saveRoadmapState(data, []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate roadmap.");
    } finally {
      setLoading(false);
    }
  };

  const toggleMilestone = (id: string) => {
    if (!roadmap) return;
    setCompletedIds((prev) => {
      const next = prev.includes(id)
        ? prev.filter((item) => item !== id)
        : [...prev, id];
      saveRoadmapState(roadmap, next);
      return next;
    });
  };

  const formatChecklist = (): string => {
    if (!roadmap) return "";
    const lines = [
      `# ${roadmap.goal} (${roadmap.total_weeks} Weeks · ${roadmap.current_level})`,
      "",
      roadmap.overview,
      "",
      ...roadmap.milestones.flatMap((m) => [
        `- [${completedIds.includes(m.id) ? "x" : " "}] **${m.phase_title}** (${m.week_range})`,
        `  - ${m.description}`,
        m.skills.length > 0 ? `  - Skills: ${m.skills.join(", ")}` : "",
        m.practice_task ? `  - Practice: ${m.practice_task}` : "",
        m.mini_project_idea ? `  - Mini-Project: ${m.mini_project_idea}` : "",
        ...(m.resources ?? [])
          .filter((r) => isSafeUrl(r.url))
          .map((r) => `  - [${r.type.toUpperCase()}] [${r.title}](${r.url}) — ${r.description}`),
      ]),
    ];
    return lines.filter((l) => l !== "").join("\n");
  };

  const handleCopyChecklist = () => {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(formatChecklist());
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadChecklist = () => {
    const blob = new Blob([formatChecklist()], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "sarvaai-roadmap.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalCount = roadmap?.milestones.length ?? 0;
  const doneCount = roadmap
    ? roadmap.milestones.filter((m) => completedIds.includes(m.id)).length
    : 0;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-ink-primary">
              Career &amp; Learning Roadmap Map
            </h2>
            <p className="text-xs text-ink-secondary">
              GPS-style route tracker with milestones, skills, practice tasks, and offline saved progress.
            </p>
          </div>
          <LanguageSelector value={language} onChange={setLanguage} size="sm" />
        </div>

        <div className="space-y-2">
          <label htmlFor="roadmap-goal" className="block text-xs font-semibold text-ink-secondary">
            Your Goal
          </label>
          <input
            id="roadmap-goal"
            type="text"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="e.g., Full-Stack Developer, Data Analyst, GATE CSE…"
            className="h-10 w-full rounded-xl border border-surface-border bg-surface-bg px-3.5 text-sm text-ink-primary placeholder:text-ink-secondary focus:border-ink-primary focus:outline-none"
          />
          <div className="flex flex-wrap gap-1.5">
            {PRESET_GOALS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setGoal(preset)}
                className="rounded-full border border-surface-border bg-surface-bg px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:border-ink-primary hover:text-ink-primary"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-ink-secondary">Current Level</p>
            <div className="inline-flex rounded-lg border border-surface-border bg-surface-subtle p-0.5 text-xs font-semibold">
              {(["beginner", "intermediate"] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  aria-pressed={level === lvl}
                  onClick={() => setLevel(lvl)}
                  className={`rounded-md px-3 py-1.5 capitalize transition-colors ${
                    level === lvl
                      ? "bg-neutral-900 text-white dark:bg-white dark:text-black"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-ink-secondary">Timeline (Weeks)</p>
            <div className="inline-flex flex-wrap rounded-lg border border-surface-border bg-surface-subtle p-0.5 text-xs font-semibold">
              {WEEK_OPTIONS.map((w) => (
                <button
                  key={w}
                  type="button"
                  aria-pressed={weeks === w}
                  onClick={() => setWeeks(w)}
                  className={`rounded-md px-3 py-1.5 transition-colors ${
                    weeks === w
                      ? "bg-neutral-900 text-white dark:bg-white dark:text-black"
                      : "text-ink-secondary hover:text-ink-primary"
                  }`}
                >
                  {w}w
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-neutral-900 px-5 text-sm font-semibold text-white transition-colors hover:bg-neutral-800 disabled:opacity-50 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-current" aria-hidden="true" />
          ) : (
            <Route className="h-4 w-4 text-current" aria-hidden="true" />
          )}
          {loading ? "Building route…" : "Generate Roadmap"}
        </button>
      </form>

      {error && <ErrorState title="Roadmap error" message={error} />}
      {loading && <LoadingSkeleton lines={6} />}

      {!loading && roadmap && (
        <section
          lang={roadmap.language === "te" ? "te" : undefined}
          className="space-y-5 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm sm:p-6"
        >
          {/* Progress Header */}
          <div className="space-y-3 border-b border-surface-border pb-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h3 className="flex items-center gap-2 text-base font-bold text-ink-primary">
                  <MapPin className="h-4 w-4" aria-hidden="true" />
                  {roadmap.goal}
                </h3>
                <p className="text-xs text-ink-secondary">
                  {roadmap.total_weeks} weeks · {roadmap.current_level} · Progress saved offline
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-neutral-900 px-3 py-1 font-mono text-xs font-bold text-white dark:bg-white dark:text-black">
                  {progressPct}% Complete ({doneCount}/{totalCount})
                </span>
                <button
                  type="button"
                  onClick={handleCopyChecklist}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-surface-border bg-surface-bg px-2.5 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
                >
                  {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadChecklist}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-surface-border bg-surface-bg px-2.5 text-xs font-medium text-ink-primary hover:bg-surface-subtle"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Checklist
                </button>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-ink-secondary sm:text-sm">
              {roadmap.overview}
            </p>

            {/* Monochrome Route Progress Bar */}
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
              <div
                className="h-full bg-neutral-900 transition-all duration-300 dark:bg-white"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Vertical GPS-Style Station Route */}
          <ol className="relative space-y-5 pl-9">
            {/* Background track line */}
            <span
              className="absolute left-3.5 top-3 bottom-3 w-0.5 bg-surface-border"
              aria-hidden="true"
            />
            {/* Dynamic completed fill line */}
            <span
              className="absolute left-3.5 top-3 w-0.5 bg-neutral-900 transition-all duration-300 dark:bg-white"
              style={{ height: `calc(${progressPct}% - 12px)` }}
              aria-hidden="true"
            />

            {roadmap.milestones.map((m, idx) => {
              const done = completedIds.includes(m.id);
              return (
                <li key={m.id} className="relative">
                  <button
                    type="button"
                    onClick={() => toggleMilestone(m.id)}
                    aria-pressed={done}
                    aria-label={done ? `Mark ${m.phase_title} incomplete` : `Mark ${m.phase_title} complete`}
                    className={`absolute -left-9 top-2 flex h-7 w-7 items-center justify-center rounded-full border-2 transition-colors ${
                      done
                        ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-black"
                        : "border-zinc-400 bg-surface-card text-ink-secondary hover:border-ink-primary"
                    }`}
                  >
                    {done ? (
                      <CheckCircle2 className="h-4 w-4 text-current" aria-hidden="true" />
                    ) : (
                      <Circle className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>

                  <div
                    className={`space-y-2.5 rounded-xl border p-4 transition-colors ${
                      done
                        ? "border-neutral-900 bg-surface-subtle/60 dark:border-white/70"
                        : "border-surface-border bg-surface-bg"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className={`text-sm font-bold text-ink-primary ${done ? "line-through opacity-75" : ""}`}>
                        Station {idx + 1}: {m.phase_title}
                      </h4>
                      <span className="rounded-full border border-surface-border bg-surface-card px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink-secondary">
                        {m.week_range}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-ink-secondary sm:text-sm">
                      {m.description}
                    </p>

                    {m.skills.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {m.skills.map((skill) => (
                          <span
                            key={skill}
                            className="rounded-full border border-surface-border bg-surface-card px-2.5 py-0.5 text-[11px] font-medium text-ink-primary"
                          >
                            {skill}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-2 pt-1 text-xs sm:grid-cols-2">
                      {m.practice_task && (
                        <div className="rounded-lg border border-surface-border bg-surface-card p-2.5">
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
                            Practice Task
                          </span>
                          <span className="mt-0.5 block text-ink-primary">{m.practice_task}</span>
                        </div>
                      )}
                      {m.mini_project_idea && (
                        <div className="rounded-lg border border-surface-border bg-surface-card p-2.5">
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
                            Mini-Project
                          </span>
                          <span className="mt-0.5 block text-ink-primary">{m.mini_project_idea}</span>
                        </div>
                      )}
                    </div>

                    {m.resources && m.resources.length > 0 && (
                      <div className="space-y-1.5 border-t border-surface-border/70 pt-2.5">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
                          Free Resources
                        </span>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                          {m.resources.map((res: RoadmapResource, rIdx: number) => {
                            if (!isSafeUrl(res.url)) return null;
                            const Icon =
                              res.type === "video"
                                ? Youtube
                                : res.type === "docs"
                                  ? BookOpen
                                  : Code2;
                            const typeLabel =
                              res.type === "video"
                                ? "Video"
                                : res.type === "docs"
                                  ? "Docs"
                                  : "Practice";
                            return (
                              <a
                                key={`${m.id}-${res.type}-${rIdx}`}
                                href={res.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="group flex flex-col gap-1 rounded-lg border border-surface-border bg-surface-card p-2.5 text-xs transition-colors hover:border-neutral-900 hover:bg-surface-subtle dark:hover:border-white"
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="inline-flex items-center gap-1 font-semibold text-ink-primary">
                                    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    {typeLabel}
                                  </span>
                                  <ExternalLink
                                    className="h-3 w-3 shrink-0 text-ink-secondary group-hover:text-ink-primary"
                                    aria-hidden="true"
                                  />
                                </div>
                                <span className="line-clamp-1 font-medium text-ink-primary">
                                  {res.title}
                                </span>
                                <span className="line-clamp-2 text-[11px] leading-snug text-ink-secondary">
                                  {res.description}
                                </span>
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}
