// 2026-12-01：听力真题生词从 AI 分析报告和练习高亮中提取，改为词汇基石中的独立词表。
import { answerText } from "./scoring";
import type { PassageHighlight, PracticeRecord } from "./types";
import type { VocabularyWord } from "./vocabulary";
// 2026-12-21：复用实际词表进度和按题号返回的教师报告。
import type { WordProgress } from "./types";
import type { ListeningReportFields } from "./aiTeacher/contracts";

export const listeningVocabularyStorageKey = "ietls4pass-training-spelling-v1";
const stopWords = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "at", "for", "with", "is", "are", "was", "were", "it", "this", "that", "these", "those", "i", "you", "he", "she", "we", "they", "my", "your", "his", "her", "our", "their", "be", "as", "by", "from"]);

export interface ListeningVocabularyWord {
  // 2026-12-21：历史连续成功数只能说明最少复习了多少次。
  countIsMinimum?: boolean;
  nextReview?: string;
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
  // 2026-12-03：记录已计入的出处，重复整理同一批高亮时不累计次数。
  occurrenceIds?: string[];
  // 2026-12-03：旧累计值缺少逐条出处快照，保留原值供用户区分。
  legacyTimes?: number;
}

export interface ListeningVocabularyStore { words: ListeningVocabularyWord[]; refreshedAt?: string }

// 2026-12-01：词条详情沿用专项训练中展示的来源、次数、状态和练习信息。
export interface ListeningVocabularyMeta {
  // 2026-12-21：在浏览器与助手中显示同一份日程。
  countIsMinimum?: boolean;
  nextReview?: string;
  source: "spelling" | "highlight";
  sourceTitle: string;
  context?: string;
  wrongAnswer?: string;
  note?: string;
  firstSeen: string;
  lastSeen: string;
  times: number;
  verifiedOccurrences?: number;
  legacyTimes?: number;
  status: "new" | "seen";
  mastered: boolean;
  reviews: number;
}

// 2026-12-19：来源时间按当前库每个出处计算，刷新不会增加出现次数。
export interface ListeningVocabularyCandidate {
  firstSeen?: string;
  lastSeen?: string;
  word: string;
  source: "spelling" | "highlight";
  sourceTitle: string;
  context?: string;
  wrongAnswer?: string;
  note?: string;
  phonetic?: string;
  meaning?: string;
  example?: string;
  // 2026-12-03：同一词归并后仍能识别不同标注或错答。
  occurrenceIds?: string[];
}

export interface ListeningVocabularyEntry {
  record: PracticeRecord;
  // 2026-12-21：旧报告没有题号时禁止按整节归因。
  // report: { weaknesses: readonly { code: string }[] };
  report: ListeningReportFields["vocabulary"];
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
  // 2026-12-21：短词保护和长度预筛，防止非词、整句与差别很大的词被标作拼写。
  // return editDistance(user, answer) <= (answer.length >= 6 ? 3 : 2);
  const max = answer.length >= 7 ? 2 : 1;
  return answer.length >= 3 && Math.abs(user.length - answer.length) <= max && editDistance(user, answer) <= max;
}

// export function readListeningVocabulary(): ListeningVocabularyStore {
// 2026-12-19：不明归属的全局旧词表仅供用户确认认领。
export function readLegacyListeningVocabulary(): ListeningVocabularyStore {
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

// export function saveListeningVocabulary(store: ListeningVocabularyStore) {
// try {
// if (typeof localStorage !== "undefined") localStorage.setItem(listeningVocabularyStorageKey, JSON.stringify(store));
// } catch {
// // 本机存储不可用时只保留本次会话。
// }
// }
// 2026-12-19：只有用户确认的学习状态随工作区备份。错答、上下文与释义永远取自当前库。
export const listeningStateId = "listening-vocabulary-state-v1";
export type ListeningLearningState = Pick<ListeningVocabularyWord, "key" | "mastered" | "reviews" | "legacyTimes">;

export function listeningState(documents: readonly { id: string; value: unknown }[] = []): ListeningLearningState[] {
  const saved = documents.find(({ id }) => id === listeningStateId)?.value;
  return Array.isArray(saved) ? saved.filter((entry) => typeof entry?.key === "string") : [];
}

export function claimListeningState(states: ListeningLearningState[], legacy: ListeningVocabularyWord) {
  const key = normalizeWord(legacy.word);
  if (!key || states.some((state) => state.key === key)) return states;
  return [...states, { key, mastered: legacy.mastered, reviews: legacy.reviews,
    legacyTimes: legacy.legacyTimes ?? (legacy.times !== legacy.occurrenceIds?.length ? legacy.times : undefined) }];
}

// 2026-12-21：实际复习记录来自 vocabulary，历史认领状态只作补充，复习成功不自动宣告掌握。
// export function rebuildListeningWords(candidates: ListeningVocabularyCandidate[], states: ListeningLearningState[], now: string) {
export function rebuildListeningWords(candidates: ListeningVocabularyCandidate[], states: ListeningLearningState[], now: string,
  progress: readonly { id: string; value: WordProgress }[] = []) {
  const byId = new Map(progress.map(({ id, value }) => [id, value]));
  const byWord = new Map(states.map((item) => [item.key, item]));
  const words = mergeListeningWords([], candidates, now).words;
  for (const word of words) {
    const saved = byWord.get(word.key);
    if (!saved) continue;
    word.mastered = saved.mastered;
    word.reviews = saved.reviews;
    word.status = "seen";
    word.legacyTimes = saved.legacyTimes;
    word.times = Math.max(word.times, saved.legacyTimes ?? 0);
  }
  // 2026-12-21：采用词表编辑前的原始 ID，禁止与其他词表的同名词共用记录。
  for (const word of words) {
    const item = byId.get(`listening:${word.word}`);
    if (!item?.lastReviewed) continue;
    word.status = "seen";
    word.reviews += item.reviewCount ?? Math.max(1, item.repetitions || 0);
    word.countIsMinimum = item.countIsMinimum || item.reviewCount == null;
    word.nextReview = item.nextReview;
    if (item.repetitions === 0) word.mastered = false;
  }
  return words;
}

// 2026-12-01：拼写错误只取与正确答案接近的作答，高亮生词读取题目和原文标注。
export function collectListeningCandidates(entries: ListeningVocabularyEntry[],
  // documents: { id: string; value: PassageHighlight[] }[], dictionary: ListeningDictionary) {
  // 2026-12-03：从全部听力记录和标注读取生词，AI 报告仅参与错答筛选。
  documents: { id: string; value: PassageHighlight[] }[], dictionary: ListeningDictionary,
  records: readonly PracticeRecord[] = entries.map(({ record }) => record), bankTitles: ReadonlyMap<string, string> = new Map()) {
  // const documentMap = new Map(documents.map((document) => [document.id, document.value]));
  const found = new Map<string, ListeningVocabularyCandidate>();
  // const add = (candidate: ListeningVocabularyCandidate) => {
  // 2026-12-03：相同写法只生成一项，保留所有来源标识以便重复刷新时去重。
  const add = (candidate: ListeningVocabularyCandidate, occurrenceId: string) => {
    const key = normalizeWord(candidate.word);
    if (!key || !isWord(candidate.word)) return;
    const previous = found.get(key);
    /* if (!previous) found.set(key, { ...candidate, word: displayWord(candidate.word) });
    else if (candidate.source === "spelling" && previous.source !== "spelling") {
      found.set(key, { ...candidate, word: displayWord(candidate.word) });
    } */
    const preferred = !previous || (candidate.source === "spelling" && previous.source !== "spelling")
      ? { ...candidate, word: displayWord(candidate.word) } : previous;
    // found.set(key, { ...preferred, occurrenceIds: [...new Set([...(previous?.occurrenceIds ?? []), occurrenceId])] });
    const dates = [previous?.firstSeen, previous?.lastSeen, candidate.firstSeen].filter((date): date is string => !!date).sort();
    found.set(key, { ...preferred, firstSeen: dates[0], lastSeen: dates.at(-1),
      occurrenceIds: [...new Set([...(previous?.occurrenceIds ?? []), occurrenceId])] });
  };
  // 2026-12-21：没有 AI 报告也可从本机逐题判分提取近似拼写。只使用同次作答的同一题证据。
  // for (const entry of entries) {
  //   const { record, report } = entry;
  const reports = new Map(entries.map(({ record, report }) => [record.id, report]));
  for (const record of records) {
    if (record.kind && record.kind !== "listening") continue;
    const report = reports.get(record.id);
    // 拼写错误：只取与正确拼写接近的作答，避免把听错关键词误收成生词。
    // const spellingWeakness = report.weaknesses.some((item) => item.code === "L_SPELLING_FORM" || item.code === "L_NAME_ADDRESS");
    for (const detail of record.details ?? []) {
      if (detail.points >= detail.possible) continue;
      const wrong = answerText(detail.userAnswer);
      // 2026-12-21：仅可靠的拼写证据可补充本机判断。多个可接受答案中只选择唯一最接近者。
      // if (!wrong || wrong === "—") continue;
      // for (const answer of answerText(detail.correctAnswer).split("、")) {
      //   if (!isWord(answer)) continue;
      //   if (!likelySpellingError(wrong, answer) && !spellingWeakness) continue;
      if (!isWord(wrong) || (!detail.questionId && !report) || Array.isArray(detail.userAnswer)) continue;
      const supported = report?.weaknesses.some((item) => item.code === "L_SPELLING_FORM" && item.questionId
        && item.questionId === detail.questionId && (item.reliability === "supported" || item.reliability === "observed"));
      const options = [...new Set(answerText(detail.correctAnswer).split("、").filter(isWord))];
      const matches = options.filter((answer) => likelySpellingError(wrong, answer) || (supported && options.length === 1))
        .map((answer) => ({ answer, distance: editDistance(normalizeWord(wrong), normalizeWord(answer)) }))
        .sort((a, b) => a.distance - b.distance);
      if (matches.length && matches[0].distance !== matches[1]?.distance && matches[0].distance > 0) {
        const { answer } = matches[0];
        // add({ word: answer, source: "spelling", sourceTitle: record.title,
        add({ word: answer, source: "spelling", sourceTitle: record.title, firstSeen: record.submittedAt,
          // 2026-12-21：使用真实题号去重，显示题号仅作说明。
          // context: `第 ${detail.label} 题 · 你写过 ${wrong}`, wrongAnswer: wrong }, `spelling:${record.id}:${detail.label}`);
          context: `第 ${detail.label} 题 · 你写过 ${wrong}`, wrongAnswer: wrong }, `spelling:${record.id}:${detail.questionId ?? detail.label}`);
      }
    }
    // 高亮生词：题目和原文中带“生词/不熟悉/拼写”原因或备注的标注。
    /* const highlights = [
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
    } */
  }
  // 2026-12-03：交卷中带入的题面标注仅在没有题面批注文档时补用，以免重新收录已移除的高亮。
  const recordTitles = new Map(records.map((record) => [record.id, record.title]));
  const documentIds = new Set(documents.map(({ id }) => id));
  const collectHighlights = (id: string, highlights: PassageHighlight[], title: string) => {
    for (const highlight of highlights) {
      const learning = highlight.learning;
      if (!learning) continue;
      const note = learning.note ?? "";
      const reasons = learning.reasons ?? [];
      const singleWord = displayWord(highlight.text).split(" ").length === 1;
      const unknown = reasons.includes("word") || reasons.includes("unknown") || (singleWord && !reasons.length && !note.trim())
        || /生词|不认识|不熟|拼写|拼错|词汇/i.test(note);
      if (!unknown) continue;
      // add({ word: highlight.text, source: "highlight", sourceTitle: title, context: learning.context || note, note },
      add({ word: highlight.text, source: "highlight", sourceTitle: title, context: learning.context || note, note, firstSeen: learning.createdAt },
        `highlight:${learning.id ?? `${id}:${highlight.blockId}:${highlight.start}:${highlight.end}`}`);
    }
  };
  for (const { id, value } of documents) {
    const match = /^(question|transcript-attempt|explanation-attempt|transcript):(.+)$/u.exec(id);
    if (!match) continue;
    const bank = match[1] === "transcript";
    const title = bank ? bankTitles.get(match[2]) : recordTitles.get(match[2]);
    collectHighlights(id, value, title ?? (bank ? "听力题库原文" : "听力练习"));
  }
  for (const record of records) {
    const id = `question:${record.id}`;
    if (!documentIds.has(id)) collectHighlights(id, record.questionHighlights ?? [], record.title);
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
      /* map.set(key, { ...existing, lastSeen: now, times: existing.times + 1, sourceTitle: candidate.sourceTitle,
        phonetic: existing.phonetic || candidate.phonetic, meaning: existing.meaning || candidate.meaning,
        example: existing.example || candidate.example,
        context: candidate.context ?? existing.context, wrongAnswer: candidate.wrongAnswer ?? existing.wrongAnswer,
        note: candidate.note ?? existing.note }); */
      // 2026-12-03：旧条目首次建立去重索引时保留原次数，后续只累计新出处。
      const ids = candidate.occurrenceIds ?? [];
      const seen = new Set(existing.occurrenceIds ?? []);
      const added = existing.occurrenceIds ? ids.filter((id) => !seen.has(id)).length : 0;
      const legacyTimes = existing.legacyTimes ?? (existing.occurrenceIds?.length !== existing.times ? existing.times : undefined);
      const preferCandidate = existing.source !== "spelling" || candidate.source === "spelling";
      map.set(key, { ...existing, lastSeen: added ? now : existing.lastSeen, times: existing.times + added,
        occurrenceIds: [...new Set([...seen, ...ids])], legacyTimes, source: preferCandidate ? candidate.source : existing.source,
        sourceTitle: preferCandidate ? candidate.sourceTitle : existing.sourceTitle,
        phonetic: existing.phonetic || candidate.phonetic, meaning: existing.meaning || candidate.meaning,
        example: existing.example || candidate.example,
        context: preferCandidate ? candidate.context || existing.context : existing.context,
        wrongAnswer: candidate.wrongAnswer ?? existing.wrongAnswer, note: candidate.note ?? existing.note });
      repeated += 1;
    } else {
      map.set(key, { key, word: candidate.word, normalized: key, phonetic: candidate.phonetic,
        meaning: candidate.meaning, example: candidate.example, source: candidate.source,
        sourceTitle: candidate.sourceTitle, context: candidate.context, wrongAnswer: candidate.wrongAnswer,
        // note: candidate.note, firstSeen: now, lastSeen: now, times: candidate.occurrenceIds?.length || 1,
        note: candidate.note, firstSeen: candidate.firstSeen ?? now, lastSeen: candidate.lastSeen ?? now, times: candidate.occurrenceIds?.length || 1,
        occurrenceIds: candidate.occurrenceIds, status: "new", mastered: false, reviews: 0 });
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
      verifiedOccurrences: word.occurrenceIds?.length,
      legacyTimes: word.legacyTimes ?? (word.occurrenceIds?.length !== word.times ? word.times : undefined),
      status: word.status, mastered: word.mastered, reviews: word.reviews,
      // 2026-12-21：使用实际复习时间与计数。
      countIsMinimum: word.countIsMinimum, nextReview: word.nextReview,
    },
  }));
}
