// 2026-12-01：听力真题生词从 AI 分析报告和练习高亮中提取，改为词汇基石中的独立词表。
import { answerText } from "./scoring";
import type { PassageHighlight, PracticeRecord } from "./types";
import type { VocabularyWord } from "./vocabulary";

export const listeningVocabularyStorageKey = "ietls4pass-training-spelling-v1";
const stopWords = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "for", "with", "is", "are", "was", "were", "it", "this", "that", "these", "those", "i", "you", "he", "she", "we", "they", "my", "your", "his", "her", "our", "their", "be", "as", "by", "from"]);

export interface ListeningVocabularyWord {
  key: string;
  word: string;
  normalized: string;
  phonetic?: string;
  meaning?: string;
  example?: string;
  source: "spelling" | "highlight";
  sourceTitle: string;
  context?: string;
  wrongAnswer?: string;
  note?: string;
  firstSeen: string;
  lastSeen: string;
  times: number;
  status: "new" | "seen";
  mastered: boolean;
  reviews: number;
}

export interface ListeningVocabularyStore { words: ListeningVocabularyWord[]; refreshedAt?: string }

// 2026-12-01：词条详情沿用专项训练中展示的来源、次数、状态和练习信息。
export interface ListeningVocabularyMeta {
  source: "spelling" | "highlight";
  sourceTitle: string;
  context?: string;
  wrongAnswer?: string;
  note?: string;
  firstSeen: string;
  lastSeen: string;
  times: number;
  status: "new" | "seen";
  mastered: boolean;
  reviews: number;
}

export interface ListeningVocabularyCandidate {
  word: string;
  source: "spelling" | "highlight";
  sourceTitle: string;
  context?: string;
  wrongAnswer?: string;
  note?: string;
  phonetic?: string;
  meaning?: string;
  example?: string;
}

export interface ListeningVocabularyEntry {
  record: PracticeRecord;
  report: { weaknesses: readonly { code: string }[] };
}

interface DictionaryEntry { t?: string; d?: string; p?: string; x?: string }
export type ListeningDictionary = Record<string, DictionaryEntry>;

export function normalizeWord(value: string) {
  return value.replace(/[’‘]/g, "'").replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ").trim()
    .replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, "").toLowerCase();
}

export function displayWord(value: string) {
  return value.replace(/[’‘]/g, "'").replace(/[‐‑‒–—]/g, "-").replace(/\s+/g, " ").trim()
    .replace(/^[\s"'()[\]{}<>.,;:!?]+|[\s"'()\[\]{}<>.,;:!?]+$/g, "");
}

function isWord(value: string) {
  const word = displayWord(value);
  if (word.length < 2 || word.length > 40 || !/^[A-Za-z][A-Za-z'’\- ]*$/.test(word)) return false;
  const parts = word.split(" ").filter(Boolean);
  return parts.length > 0 && parts.length <= 3 && !parts.every((part) => stopWords.has(part.toLowerCase()));
}

function editDistance(left: string, right: string) {
  const rows = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let previous = rows[0];
    rows[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const current = rows[j];
      rows[j] = Math.min(rows[j] + 1, rows[j - 1] + 1, previous + (left[i - 1] === right[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return rows[right.length];
}

function likelySpellingError(wrong: string, correct: string) {
  const user = normalizeWord(wrong);
  const answer = normalizeWord(correct);
  if (!user || !answer || user === answer) return false;
  if (user[0] !== answer[0]) return false;
  return editDistance(user, answer) <= (answer.length >= 6 ? 3 : 2);
}

export function readListeningVocabulary(): ListeningVocabularyStore {
  try {
    if (typeof localStorage === "undefined") return { words: [] };
    const raw = localStorage.getItem(listeningVocabularyStorageKey);
    if (!raw) return { words: [] };
    const parsed = JSON.parse(raw) as ListeningVocabularyStore;
    return {
      refreshedAt: parsed.refreshedAt,
      words: (parsed.words ?? []).filter((word) => word?.word).map((word) => ({
        ...word,
        key: word.key ?? normalizeWord(word.word),
        normalized: word.normalized ?? normalizeWord(word.word),
        status: "seen",
        times: word.times ?? 1,
        mastered: Boolean(word.mastered),
        reviews: word.reviews ?? 0,
      })),
    };
  } catch {
    return { words: [] };
  }
}

export function saveListeningVocabulary(store: ListeningVocabularyStore) {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(listeningVocabularyStorageKey, JSON.stringify(store));
  } catch {
    // 本机存储不可用时只保留本次会话。
  }
}

// 2026-12-01：拼写错误只取与正确答案接近的作答，高亮生词读取题目和原文标注。
export function collectListeningCandidates(entries: ListeningVocabularyEntry[],
  documents: { id: string; value: PassageHighlight[] }[], dictionary: ListeningDictionary) {
  const documentMap = new Map(documents.map((document) => [document.id, document.value]));
  const found = new Map<string, ListeningVocabularyCandidate>();
  const add = (candidate: ListeningVocabularyCandidate) => {
    const key = normalizeWord(candidate.word);
    if (!key || !isWord(candidate.word)) return;
    const previous = found.get(key);
    if (!previous) found.set(key, { ...candidate, word: displayWord(candidate.word) });
    else if (candidate.source === "spelling" && previous.source !== "spelling") {
      found.set(key, { ...candidate, word: displayWord(candidate.word) });
    }
  };
  for (const entry of entries) {
    const { record, report } = entry;
    // 拼写错误：只取与正确拼写接近的作答，避免把听错关键词误收成生词。
    const spellingWeakness = report.weaknesses.some((item) => item.code === "L_SPELLING_FORM" || item.code === "L_NAME_ADDRESS");
    for (const detail of record.details ?? []) {
      if (detail.points >= detail.possible) continue;
      const wrong = answerText(detail.userAnswer);
      if (!wrong || wrong === "—") continue;
      for (const answer of answerText(detail.correctAnswer).split("、")) {
        if (!isWord(answer)) continue;
        if (!likelySpellingError(wrong, answer) && !spellingWeakness) continue;
        add({ word: answer, source: "spelling", sourceTitle: record.title,
          context: `第 ${detail.label} 题 · 你写过 ${wrong}`, wrongAnswer: wrong });
      }
    }
    // 高亮生词：题目和原文中带“生词/不熟悉/拼写”原因或备注的标注。
    const highlights = [
      ...(documentMap.get(`question:${record.id}`) ?? []),
      ...(documentMap.get(`transcript-attempt:${record.id}`) ?? []),
      ...(record.questionHighlights ?? []),
    ];
    const seen = new Set<string>();
    for (const highlight of highlights) {
      const learning = highlight.learning;
      if (!learning) continue;
      const identity = learning.id ?? `${highlight.blockId}:${highlight.start}:${highlight.end}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      const note = learning.note ?? "";
      const reasons = learning.reasons ?? [];
      // 没有勾选原因的单词高亮也通常是在标记生词，一并纳入；短语仍要求明确原因。
      const singleWord = displayWord(highlight.text).split(" ").length === 1;
      const unknown = reasons.includes("word") || reasons.includes("unknown") || singleWord
        || /生词|不熟|拼写|拼错|词汇/i.test(note);
      if (!unknown || !isWord(highlight.text)) continue;
      add({ word: highlight.text, source: "highlight", sourceTitle: record.title,
        context: learning.context || note, note });
    }
  }
  return [...found.values()].map((candidate) => {
    const entry = dictionary[normalizeWord(candidate.word)];
    return { ...candidate, phonetic: entry?.p, meaning: entry?.t || entry?.d || "", example: entry?.x || entry?.d };
  });
}

export function mergeListeningWords(previous: ListeningVocabularyWord[], candidates: ListeningVocabularyCandidate[], now: string) {
  const map = new Map<string, ListeningVocabularyWord>(previous.map((word) => [word.key, { ...word, status: "seen" as const }]));
  let added = 0;
  let repeated = 0;
  for (const candidate of candidates) {
    const key = normalizeWord(candidate.word);
    if (!key) continue;
    const existing = map.get(key);
    if (existing) {
      map.set(key, { ...existing, lastSeen: now, times: existing.times + 1, sourceTitle: candidate.sourceTitle,
        phonetic: existing.phonetic || candidate.phonetic, meaning: existing.meaning || candidate.meaning,
        example: existing.example || candidate.example,
        context: candidate.context ?? existing.context, wrongAnswer: candidate.wrongAnswer ?? existing.wrongAnswer,
        note: candidate.note ?? existing.note });
      repeated += 1;
    } else {
      map.set(key, { key, word: candidate.word, normalized: key, phonetic: candidate.phonetic,
        meaning: candidate.meaning, example: candidate.example, source: candidate.source,
        sourceTitle: candidate.sourceTitle, context: candidate.context, wrongAnswer: candidate.wrongAnswer,
        note: candidate.note, firstSeen: now, lastSeen: now, times: 1, status: "new", mastered: false, reviews: 0 });
      added += 1;
    }
  }
  return { words: [...map.values()], added, repeated };
}

// 2026-12-01：转成词汇浏览器使用的词条，右侧详情从 listening 字段读取额外信息。
export function listeningVocabularyWords(store: ListeningVocabularyStore): VocabularyWord[] {
  return store.words.map((word) => ({
    word: word.word,
    meaning: word.meaning ?? "",
    phonetic: word.phonetic,
    example: word.example,
    title: word.sourceTitle,
    listening: {
      source: word.source, sourceTitle: word.sourceTitle, context: word.context, wrongAnswer: word.wrongAnswer,
      note: word.note, firstSeen: word.firstSeen, lastSeen: word.lastSeen, times: word.times,
      status: word.status, mastered: word.mastered, reviews: word.reviews,
    },
  }));
}
