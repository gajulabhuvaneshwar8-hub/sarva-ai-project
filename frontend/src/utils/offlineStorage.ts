import type {
  FlashcardItem,
  QuickQuizQuestion,
  StudyGenerateResponse,
  StudyMindMapResponse,
  StudyRoadmapResponse,
  StudySummarizeResponse,
} from "../types/api";
import type { ConversationDraft } from "../types/app";
import type {
  BookmarkItemResponse,
  ExamMaterialResponse,
  ExamProgressSummaryResponse,
  ExamQuestionBankSummaryResponse,
  MockTestResponse,
} from "../types/examPrep";

export const OFFLINE_CLOUD_MESSAGE =
  "You are offline — showing saved content. Reconnect for live AI responses.";

const KEYS = {
  conversations: "sarvaai-offline-conversations-v1",
  studyNotes: "sarvaai-offline-study-notes-v1",
  summaries: "sarvaai-offline-summaries-v1",
  savedAnswers: "sarvaai-offline-saved-answers-v1",
  examPrep: "sarvaai-offline-exam-prep-v1",
  flashcards: "sarvaai-offline-flashcards-v1",
  quickQuizzes: "sarvaai-offline-quick-quizzes-v1",
  formulaSheet: "sarvaai-offline-formula-sheet-v1",
  mindMaps: "sarvaai-offline-mind-maps-v1",
  roadmap: "sarvaai-offline-roadmap-v1",
} as const;

const MAX_CONVERSATIONS = 25;
const MAX_MESSAGES_PER_CONVERSATION = 60;
const MAX_STUDY_NOTES = 20;
const MAX_SUMMARIES = 20;
const MAX_SAVED_ANSWERS = 50;

export interface CachedStudyNote {
  id: string;
  savedAt: string;
  topic: string;
  track: "btech" | "mba";
  outputFormat: string;
  subject: string | null;
  languagePreference: "both" | "en" | "te";
  english: string | null;
  telugu: string | null;
  additional: string | null;
  plainText: string;
}

export interface CachedSummaryItem {
  id: string;
  savedAt: string;
  title: string;
  sourceType: "pdf" | "text" | "offline";
  language: "en" | "te" | "both";
  tldr: string;
  keyPoints: string[];
  examTips: string[];
  keywords?: string[];
}

export interface CachedSavedAnswer {
  id: string;
  savedAt: string;
  title: string;
  category: "chat" | "study" | "summary" | "note";
  content: string;
  teluguContent?: string | null;
  tags?: string[];
}

export interface CachedExamPrepSnapshot {
  savedAt: string;
  materials: ExamMaterialResponse[];
  banks: ExamQuestionBankSummaryResponse[];
  mockTests: MockTestResponse[];
  bookmarks: BookmarkItemResponse[];
  progress: ExamProgressSummaryResponse | null;
}

export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function safeRead<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota or storage restriction errors cleanly.
  }
}

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------- Conversations ---------- */

export function cacheConversations(items: ConversationDraft[]): void {
  const trimmed = items.slice(0, MAX_CONVERSATIONS).map((conv) => ({
    ...conv,
    messages: conv.messages
      .filter((m) => !m.isStreaming)
      .slice(-MAX_MESSAGES_PER_CONVERSATION),
  }));
  safeWrite(KEYS.conversations, trimmed);
}

export function readCachedConversations(): ConversationDraft[] {
  const data = safeRead<unknown>(KEYS.conversations, []);
  return Array.isArray(data) ? (data as ConversationDraft[]) : [];
}

/* ---------- Study Notes ---------- */

export function cacheStudyNote(note: StudyGenerateResponse): CachedStudyNote {
  const entry: CachedStudyNote = {
    id: makeId("note"),
    savedAt: new Date().toISOString(),
    topic: note.topic,
    track: note.track,
    outputFormat: note.output_format,
    subject: note.subject ?? null,
    languagePreference: note.language_preference,
    english: note.sections.english ?? null,
    telugu: note.sections.telugu ?? null,
    additional: note.sections.additional ?? null,
    plainText: note.plain_text,
  };
  const prev = readCachedStudyNotes();
  const deduped = prev.filter(
    (item) =>
      !(
        item.topic.toLowerCase() === entry.topic.toLowerCase() &&
        item.outputFormat === entry.outputFormat
      )
  );
  safeWrite(KEYS.studyNotes, [entry, ...deduped].slice(0, MAX_STUDY_NOTES));
  return entry;
}

export function readCachedStudyNotes(): CachedStudyNote[] {
  const data = safeRead<unknown>(KEYS.studyNotes, []);
  return Array.isArray(data) ? (data as CachedStudyNote[]) : [];
}

export function removeCachedStudyNote(id: string): void {
  safeWrite(
    KEYS.studyNotes,
    readCachedStudyNotes().filter((item) => item.id !== id)
  );
}

/* ---------- Summaries ---------- */

export function cacheSummary(
  summary: StudySummarizeResponse,
  keywords?: string[]
): CachedSummaryItem {
  const entry: CachedSummaryItem = {
    id: makeId("sum"),
    savedAt: new Date().toISOString(),
    title: summary.filename || summary.tldr.slice(0, 72) || "Study Summary",
    sourceType: summary.source_type,
    language: summary.language,
    tldr: summary.tldr,
    keyPoints: summary.key_points,
    examTips: summary.exam_tips,
    keywords,
  };
  const prev = readCachedSummaries();
  safeWrite(KEYS.summaries, [entry, ...prev].slice(0, MAX_SUMMARIES));
  return entry;
}

export function readCachedSummaries(): CachedSummaryItem[] {
  const data = safeRead<unknown>(KEYS.summaries, []);
  return Array.isArray(data) ? (data as CachedSummaryItem[]) : [];
}

export function removeCachedSummary(id: string): void {
  safeWrite(
    KEYS.summaries,
    readCachedSummaries().filter((item) => item.id !== id)
  );
}

/* ---------- Saved Answers ---------- */

export function readCachedSavedAnswers(): CachedSavedAnswer[] {
  const data = safeRead<unknown>(KEYS.savedAnswers, []);
  return Array.isArray(data) ? (data as CachedSavedAnswer[]) : [];
}

export function addSavedAnswerLocal(
  item: Omit<CachedSavedAnswer, "id" | "savedAt">
): CachedSavedAnswer {
  const entry: CachedSavedAnswer = {
    ...item,
    id: makeId("saved"),
    savedAt: new Date().toISOString(),
  };
  const prev = readCachedSavedAnswers();
  safeWrite(KEYS.savedAnswers, [entry, ...prev].slice(0, MAX_SAVED_ANSWERS));
  return entry;
}

export function removeSavedAnswerLocal(id: string): void {
  safeWrite(
    KEYS.savedAnswers,
    readCachedSavedAnswers().filter((item) => item.id !== id)
  );
}

/* ---------- Exam Prep Snapshot ---------- */

export function cacheExamPrepSnapshot(
  snapshot: Omit<CachedExamPrepSnapshot, "savedAt">
): void {
  safeWrite(KEYS.examPrep, {
    ...snapshot,
    savedAt: new Date().toISOString(),
  } satisfies CachedExamPrepSnapshot);
}

export function readCachedExamPrepSnapshot(): CachedExamPrepSnapshot | null {
  return safeRead<CachedExamPrepSnapshot | null>(KEYS.examPrep, null);
}

/* ---------- Flashcards & Quick Quizzes (Offline Revision) ---------- */

export interface CachedFlashcardDeck {
  id: string;
  savedAt: string;
  title: string;
  language: "en" | "te" | "both";
  cards: FlashcardItem[];
}

export function cacheFlashcardDeck(
  title: string,
  language: "en" | "te" | "both",
  cards: FlashcardItem[]
): CachedFlashcardDeck {
  const entry: CachedFlashcardDeck = {
    id: makeId("fc"),
    savedAt: new Date().toISOString(),
    title: title.slice(0, 120) || "Flashcards",
    language,
    cards,
  };
  const prev = safeRead<CachedFlashcardDeck[]>(KEYS.flashcards, []);
  safeWrite(KEYS.flashcards, [entry, ...(Array.isArray(prev) ? prev : [])].slice(0, 20));
  return entry;
}

export function readCachedFlashcardDecks(): CachedFlashcardDeck[] {
  const data = safeRead<unknown>(KEYS.flashcards, []);
  return Array.isArray(data) ? (data as CachedFlashcardDeck[]) : [];
}

export interface CachedQuickQuiz {
  id: string;
  savedAt: string;
  title: string;
  language: "en" | "te" | "both";
  questions: QuickQuizQuestion[];
}

export function cacheQuickQuiz(
  title: string,
  language: "en" | "te" | "both",
  questions: QuickQuizQuestion[]
): CachedQuickQuiz {
  const entry: CachedQuickQuiz = {
    id: makeId("quiz"),
    savedAt: new Date().toISOString(),
    title: title.slice(0, 120) || "Quick Quiz",
    language,
    questions,
  };
  const prev = safeRead<CachedQuickQuiz[]>(KEYS.quickQuizzes, []);
  safeWrite(KEYS.quickQuizzes, [entry, ...(Array.isArray(prev) ? prev : [])].slice(0, 20));
  return entry;
}

export function readCachedQuickQuizzes(): CachedQuickQuiz[] {
  const data = safeRead<unknown>(KEYS.quickQuizzes, []);
  return Array.isArray(data) ? (data as CachedQuickQuiz[]) : [];
}

/* ---------- Offline Formula Sheet ---------- */

export interface FormulaSheetEntry {
  id: string;
  savedAt: string;
  title: string;
  formula: string;
  example: string;
  language: "en" | "te" | "both";
}

export function readFormulaSheet(): FormulaSheetEntry[] {
  const data = safeRead<unknown>(KEYS.formulaSheet, []);
  return Array.isArray(data) ? (data as FormulaSheetEntry[]) : [];
}

export function addFormulaSheetEntry(
  entry: Omit<FormulaSheetEntry, "id" | "savedAt">
): FormulaSheetEntry {
  const saved: FormulaSheetEntry = {
    ...entry,
    id: makeId("fm"),
    savedAt: new Date().toISOString(),
  };
  const prev = readFormulaSheet();
  const deduped = prev.filter(
    (item) => item.formula.toLowerCase() !== saved.formula.toLowerCase()
  );
  safeWrite(KEYS.formulaSheet, [saved, ...deduped].slice(0, 100));
  return saved;
}

export function removeFormulaSheetEntry(id: string): void {
  safeWrite(
    KEYS.formulaSheet,
    readFormulaSheet().filter((item) => item.id !== id)
  );
}

/* ---------- Offline Mind Maps & Roadmaps ---------- */

export interface CachedMindMapItem {
  id: string;
  savedAt: string;
  map: StudyMindMapResponse;
}

export function cacheMindMap(map: StudyMindMapResponse): CachedMindMapItem {
  const entry: CachedMindMapItem = {
    id: makeId("mm"),
    savedAt: new Date().toISOString(),
    map,
  };
  const prev = safeRead<CachedMindMapItem[]>(KEYS.mindMaps, []);
  const deduped = (Array.isArray(prev) ? prev : []).filter(
    (item) => item.map.root.label.toLowerCase() !== map.root.label.toLowerCase()
  );
  safeWrite(KEYS.mindMaps, [entry, ...deduped].slice(0, 15));
  return entry;
}

export function readCachedMindMaps(): CachedMindMapItem[] {
  const data = safeRead<unknown>(KEYS.mindMaps, []);
  return Array.isArray(data) ? (data as CachedMindMapItem[]) : [];
}

export interface CachedRoadmapState {
  savedAt: string;
  roadmap: StudyRoadmapResponse;
  completedIds: string[];
}

export function saveRoadmapState(
  roadmap: StudyRoadmapResponse,
  completedIds: string[]
): void {
  safeWrite(KEYS.roadmap, {
    savedAt: new Date().toISOString(),
    roadmap,
    completedIds,
  } satisfies CachedRoadmapState);
}

export function readRoadmapState(): CachedRoadmapState | null {
  const cached = safeRead<CachedRoadmapState | null>(KEYS.roadmap, null);
  if (!cached || !cached.roadmap || !Array.isArray(cached.roadmap.milestones)) {
    return cached;
  }
  return {
    ...cached,
    roadmap: {
      ...cached.roadmap,
      milestones: cached.roadmap.milestones.map((m) => ({
        ...m,
        resources: Array.isArray(m.resources) ? m.resources : [],
      })),
    },
  };
}

/* ---------- Offline On-Device Summarizer & Keyword Extractor ---------- */

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
  "have", "has", "had", "not", "but", "you", "your", "can", "will", "into",
  "about", "more", "some", "such", "than", "then", "they", "their", "them",
  "when", "where", "which", "while", "what", "who", "also", "been", "being",
  "both", "each", "many", "most", "only", "over", "very", "used", "using",
  "like", "just", "make", "made", "does", "done", "between", "through",
]);

export interface LocalOfflineSummary {
  tldr: string;
  keyPoints: string[];
  keywords: string[];
}

export function extractLocalSummaryAndKeywords(text: string): LocalOfflineSummary {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const sentences = cleaned
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 15);

  const words = cleaned
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));

  const freq = new Map<string, number>();
  for (const w of words) {
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }

  const keywords = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([word]) => word);

  if (sentences.length === 0) {
    return {
      tldr: cleaned.slice(0, 220),
      keyPoints: cleaned ? [cleaned.slice(0, 240)] : [],
      keywords,
    };
  }

  const scored = sentences.map((sentence, idx) => {
    const tokens = sentence
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, " ")
      .split(/\s+/);
    const score = tokens.reduce((sum, t) => sum + (freq.get(t) ?? 0), 0) / Math.max(1, Math.sqrt(tokens.length));
    return { sentence, idx, score: idx === 0 ? score * 1.15 : score };
  });

  const top = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(4, sentences.length))
    .sort((a, b) => a.idx - b.idx)
    .map((item) => item.sentence);

  return {
    tldr: top[0] ?? sentences[0],
    keyPoints: top,
    keywords,
  };
}
