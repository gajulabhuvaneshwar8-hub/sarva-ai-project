import { useMemo, useState } from "react";
import {
  Bookmark,
  FileText,
  GraduationCap,
  Search,
  Trash2,
  WifiOff,
} from "lucide-react";
import { useDocumentTitle } from "../hooks/useDocumentTitle";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { ModuleHeader } from "../components/common/ModuleHeader";
import { EmptyState, StatusBanner } from "../components/common/StateViews";
import {
  readCachedSavedAnswers,
  readCachedStudyNotes,
  readCachedSummaries,
  removeCachedStudyNote,
  removeCachedSummary,
  removeSavedAnswerLocal,
  type CachedSavedAnswer,
  type CachedStudyNote,
  type CachedSummaryItem,
} from "../utils/offlineStorage";

type FilterKind = "all" | "notes" | "summaries" | "saved";

export default function SavedAnswers() {
  useDocumentTitle("Saved Answers");
  const isOnline = useOnlineStatus();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterKind>("all");
  const [notes, setNotes] = useState<CachedStudyNote[]>(() => readCachedStudyNotes());
  const [summaries, setSummaries] = useState<CachedSummaryItem[]>(() => readCachedSummaries());
  const [saved, setSaved] = useState<CachedSavedAnswer[]>(() => readCachedSavedAnswers());

  const q = query.trim().toLowerCase();

  const filteredNotes = useMemo(() => {
    if (filter !== "all" && filter !== "notes") return [];
    if (!q) return notes;
    return notes.filter((n) =>
      [n.topic, n.subject ?? "", n.outputFormat, n.english ?? "", n.telugu ?? "", n.plainText]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [filter, notes, q]);

  const filteredSummaries = useMemo(() => {
    if (filter !== "all" && filter !== "summaries") return [];
    if (!q) return summaries;
    return summaries.filter((s) =>
      [s.title, s.tldr, ...s.keyPoints, ...s.examTips, ...(s.keywords ?? [])]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [filter, q, summaries]);

  const filteredSaved = useMemo(() => {
    if (filter !== "all" && filter !== "saved") return [];
    if (!q) return saved;
    return saved.filter((a) =>
      [a.title, a.content, a.teluguContent ?? "", ...(a.tags ?? [])]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [filter, q, saved]);

  const totalCount = notes.length + summaries.length + saved.length;
  const shownCount =
    filteredNotes.length + filteredSummaries.length + filteredSaved.length;

  return (
    <div className="space-y-6 pb-8">
      <ModuleHeader
        icon={Bookmark}
        title="Saved Answers & Offline Library"
        teluguTitle="సేవ్ చేసిన సమాధానాలు & ఆఫ్‌లైన్ లైబ్రరీ"
        badge={totalCount > 0 ? `${totalCount} cached offline` : "Offline Ready"}
        subtitle="Browse, read, and search your cached study notes, summaries, and saved answers anytime — even with zero internet."
      />

      {!isOnline && (
        <StatusBanner
          tone="info"
          title="Offline library active"
          description="You are offline — showing saved content. Reconnect for live AI responses."
        />
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-md flex-1">
          <label htmlFor="saved-search" className="visually-hidden">
            Search saved answers, notes, and summaries
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-secondary"
            aria-hidden="true"
          />
          <input
            id="saved-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search saved notes, summaries, keywords…"
            className="h-10 w-full rounded-xl border border-surface-border bg-surface-card pl-9 pr-3 text-sm text-ink-primary placeholder:text-ink-secondary"
          />
        </div>

        <div
          role="group"
          aria-label="Filter saved items"
          className="inline-flex flex-wrap gap-1 rounded-xl border border-surface-border bg-surface-subtle p-1 text-xs font-medium"
        >
          {(
            [
              { id: "all", label: `All (${totalCount})` },
              { id: "notes", label: `Study Notes (${notes.length})` },
              { id: "summaries", label: `Summaries (${summaries.length})` },
              { id: "saved", label: `Bookmarks (${saved.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`rounded-lg px-2.5 py-1.5 transition-colors ${
                filter === tab.id
                  ? "bg-neutral-900 text-white dark:bg-white dark:text-black"
                  : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {shownCount === 0 ? (
        <EmptyState
          icon={isOnline ? Bookmark : WifiOff}
          title={totalCount === 0 ? "No offline items cached yet" : "No matching items"}
          description={
            totalCount === 0
              ? "Study notes you generate in Study Assistant and summaries created in Smart Summarizer are automatically cached here for instant offline reading."
              : "Try clearing your search or switching the filter above."
          }
        />
      ) : (
        <div className="space-y-4">
          {filteredNotes.map((note) => (
            <article
              key={note.id}
              className="space-y-3 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-surface-border bg-surface-subtle px-2.5 py-0.5 text-[11px] font-semibold text-ink-primary">
                      <GraduationCap className="h-3 w-3" aria-hidden="true" />
                      {note.track.toUpperCase()} · {note.outputFormat}
                    </span>
                    <span className="text-[11px] text-ink-secondary">
                      {new Date(note.savedAt).toLocaleString()}
                    </span>
                  </div>
                  <h2 className="text-sm font-semibold text-ink-primary sm:text-base">
                    {note.topic}
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label={`Delete cached note ${note.topic}`}
                  onClick={() => {
                    removeCachedStudyNote(note.id);
                    setNotes(readCachedStudyNotes());
                  }}
                  className="rounded-lg p-1.5 text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
                {(note.english || note.plainText).slice(0, 500)}
                {(note.english || note.plainText).length > 500 ? "…" : ""}
              </p>
              {note.telugu && (
                <p
                  lang="te"
                  className="border-t border-surface-border pt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary"
                >
                  {note.telugu.slice(0, 400)}
                  {note.telugu.length > 400 ? "…" : ""}
                </p>
              )}
            </article>
          ))}

          {filteredSummaries.map((sum) => (
            <article
              key={sum.id}
              className="space-y-3 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-surface-border bg-surface-subtle px-2.5 py-0.5 text-[11px] font-semibold text-ink-primary">
                      <FileText className="h-3 w-3" aria-hidden="true" />
                      {sum.sourceType === "offline" ? "On-Device Summary" : "Summary"}
                    </span>
                    <span className="text-[11px] text-ink-secondary">
                      {new Date(sum.savedAt).toLocaleString()}
                    </span>
                  </div>
                  <h2 className="text-sm font-semibold text-ink-primary sm:text-base">
                    {sum.title}
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label={`Delete cached summary ${sum.title}`}
                  onClick={() => {
                    removeCachedSummary(sum.id);
                    setSummaries(readCachedSummaries());
                  }}
                  className="rounded-lg p-1.5 text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <p className="text-sm leading-relaxed text-ink-primary">{sum.tldr}</p>
              {sum.keyPoints.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-xs text-ink-secondary sm:text-sm">
                  {sum.keyPoints.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              )}
              {sum.keywords && sum.keywords.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {sum.keywords.map((kw) => (
                    <span
                      key={kw}
                      className="rounded-full border border-surface-border bg-surface-bg px-2 py-0.5 text-[11px] text-ink-secondary"
                    >
                      {kw}
                    </span>
                  ))}
                </div>
              )}
            </article>
          ))}

          {filteredSaved.map((ans) => (
            <article
              key={ans.id}
              className="space-y-2.5 rounded-2xl border border-surface-border bg-surface-card p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-ink-primary">{ans.title}</h2>
                  <p className="text-[11px] text-ink-secondary">
                    {new Date(ans.savedAt).toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label={`Delete saved answer ${ans.title}`}
                  onClick={() => {
                    removeSavedAnswerLocal(ans.id);
                    setSaved(readCachedSavedAnswers());
                  }}
                  className="rounded-lg p-1.5 text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
                {ans.content}
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
