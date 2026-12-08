// 2026-12-03：打字练习保存来源、不可变题目快照、当前题和每次提交。
import { typingDifference, typingText, type TypingDifference } from "./typingDifference";
// 2026-12-03：打字快照复用词汇来源定义，已有 JSON 字段沿用原格式。
import type { VocabularyOrigin } from "./vocabulary";

export type TypingMode = "copy" | "meaning";
export type TypingSource = "writing-word" | "writing-error" | "vocabulary" | "typing-error";
export type TypingOrder = "random" | "errors" | "new" | "recent";
/* export interface TypingOrigin {
  kind: Exclude<TypingSource, "typing-error"> | "listening-error";
  label: string;
  createdAt?: string;
  questionId?: string;
  bankId?: string;
  file?: string;
  task?: string;
  submissionId?: string;
  surface?: "question" | "example" | "analysis" | "submission";
  context?: string;
  wrong?: string;
  listId?: string;
  entryId?: string;
} */
export type TypingOrigin = VocabularyOrigin;
export interface TypingWord {
  target: string;
  meaning?: string;
  // 2026-12-08：题目快照可携带词条音标，旧轮次也能照常读取。
  phonetic?: string;
  partOfSpeech?: string;
  context?: string;
  acceptedSpellings?: string[];
  origins: TypingOrigin[];
}
// export interface TypingCapture { id: string; word: TypingWord }
// 2026-12-03：旧收录按目标写法归组，新增收录可指向已经编辑过的词条。
export interface TypingCapture { id: string; word: TypingWord; entryKey?: string }
export interface TypingConfig {
  source: TypingSource;
  mode: TypingMode;
  listId: string;
  count: number;
  order: TypingOrder;
  repeatErrors: boolean;
  recordSpeed: boolean;
}
export interface TypingAttempt {
  entered: string;
  outcome: "correct" | "difference" | "target-mismatch";
  difference: TypingDifference;
  hinted: boolean;
  elapsedMs: number;
  backspaces: number;
  at: string;
}
export interface TypingTurn {
  wordIndex: number;
  repeat: boolean;
  attempts: TypingAttempt[];
  hinted: boolean;
  skipped?: boolean;
}
export interface TypingSession {
  id: string;
  startedAt: string;
  finishedAt?: string;
  config: TypingConfig;
  words: TypingWord[];
  alternatives: string[];
  turns: TypingTurn[];
  cursor: number;
}
export interface TypingDismissal { id: string; mode: TypingMode; target: string; at: string }
export interface TypingReview {
  word: TypingWord;
  errors: number;
  wrong: string;
  spellings: Map<string, number>;
  latestError: string;
  priority: number;
  kinds: TypingDifference["errors"];
}

const REPEAT_GAP = 3;

export function mergeTypingWords(words: readonly TypingWord[]) {
  const merged = new Map<string, TypingWord>();
  for (const word of words) {
    const key = typingText(word.target);
    if (!key) continue;
    const previous = merged.get(key);
    merged.set(key, previous ? {
      ...previous,
      meaning: previous.meaning || word.meaning,
      // 2026-12-08：多个来源合并同一词时保留可用音标。
      phonetic: previous.phonetic || word.phonetic,
      partOfSpeech: previous.partOfSpeech || word.partOfSpeech,
      context: previous.context || word.context,
      acceptedSpellings: [...new Set([...(previous.acceptedSpellings ?? []), ...(word.acceptedSpellings ?? [])])],
      origins: [...new Map([...previous.origins, ...word.origins].map((origin) => [JSON.stringify(origin), origin])).values()],
    } : word);
  }
  return [...merged.values()];
}

export function prepareTypingWords(words: TypingWord[], config: TypingConfig, practiced: Set<string>, reviews: Map<string, TypingReview>, random = Math.random) {
  let eligible = mergeTypingWords(words).filter((word) => config.mode === "copy" || word.meaning?.trim());
  if (config.order === "random") {
    for (let i = eligible.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
    }
  } else if (config.order === "errors") {
    const priority = (word: TypingWord) => reviews.get(typingText(word.target))?.priority ?? 0;
    eligible.sort((a, b) => priority(b) - priority(a));
  } else if (config.order === "new") {
    const seen = (word: TypingWord) => Number(practiced.has(typingText(word.target)));
    eligible.sort((a, b) => seen(a) - seen(b));
  } else {
    const recent = (word: TypingWord) => word.origins.reduce((latest, origin) =>
      origin.createdAt && origin.createdAt > latest ? origin.createdAt : latest, "");
    eligible = eligible.sort((a, b) => recent(b).localeCompare(recent(a)));
  }
  return eligible.slice(0, config.count);
}

function emptyTurn(wordIndex: number, repeat = false): TypingTurn {
  return { wordIndex, repeat, hinted: false, attempts: [] };
}

export function startTypingSession(id: string, config: TypingConfig, words: TypingWord[], alternatives: string[], at: string): TypingSession {
  // 2026-12-03：题目自身和已知词的合法变体都可以用于识别目标词不匹配。
  const known = config.mode === "meaning" ? [...alternatives, ...words.flatMap((word) => [word.target, ...(word.acceptedSpellings ?? [])])] : [];
  return { id, startedAt: at, config, words, alternatives: [...new Set(known.map(typingText).filter(Boolean))],
    turns: words.map((_, index) => emptyTurn(index)), cursor: 0 };
}

function updateTurn(session: TypingSession, turn: TypingTurn): TypingSession {
  return { ...session, turns: session.turns.map((value, index) => index === session.cursor ? turn : value) };
}

export function hintTypingTurn(session: TypingSession) {
  const turn = session.turns[session.cursor];
  return session.finishedAt || session.config.mode !== "meaning" || turn.attempts.length ? session : updateTurn(session, { ...turn, hinted: true });
}

export function submitTypingTurn(session: TypingSession, entered: string, elapsedMs: number, backspaces: number, at: string): TypingSession {
  const turn = session.turns[session.cursor];
  if (session.finishedAt || turn.skipped || turn.attempts.length || !typingText(entered)) return session;
  const word = session.words[turn.wordIndex];
  const normalized = typingText(entered);
  const accepted = session.config.mode === "meaning" ? [word.target, ...(word.acceptedSpellings ?? [])] : [word.target];
  const match = accepted.find((value) => typingText(value) === normalized);
  const difference = typingDifference(match ?? word.target, entered);
  const outcome = match ? "correct" : session.config.mode === "meaning" && session.alternatives.includes(normalized)
    ? "target-mismatch" : "difference";
  return updateTurn(session, { ...turn, attempts: [{ entered, outcome, difference, hinted: turn.hinted, elapsedMs, backspaces, at }] });
}

export function advanceTypingTurn(session: TypingSession, skip: boolean, at: string): TypingSession {
  const turn = session.turns[session.cursor];
  if (session.finishedAt || (skip ? turn.attempts.length > 0 : !turn.attempts.length)) return session;
  const turns = [...session.turns];
  if (skip) turns[session.cursor] = { ...turn, skipped: true };
  const insertAt = session.cursor + REPEAT_GAP + 1;
  if (session.config.repeatErrors && !turn.repeat && turn.attempts[0]?.outcome === "difference" && insertAt <= turns.length) {
    turns.splice(insertAt, 0, emptyTurn(turn.wordIndex, true));
  }
  const cursor = session.cursor + 1;
  return cursor === turns.length ? { ...session, turns, cursor, finishedAt: at } : { ...session, turns, cursor };
}

export function typingStats(sessions: readonly TypingSession[]) {
  const stats = { correct: 0, answered: 0, skipped: 0, errors: 0, longest: 0, length: 0, distance: 0,
    repeats: 0, repeatCorrect: 0, repeatHinted: 0, repeatHintedCorrect: 0,
    hinted: 0, hintedCorrect: 0, mismatches: 0, speedChars: 0, speedMs: 0 };
  for (const session of sessions) {
    let streak = 0;
    for (const turn of session.turns) {
      const attempt = turn.attempts[0];
      if (turn.skipped) { stats.skipped++; if (!turn.repeat) streak = 0; continue; }
      if (!attempt) continue;
      const correct = attempt.outcome === "correct";
      if (attempt.outcome === "difference") stats.errors++;
      if (attempt.outcome === "target-mismatch") stats.mismatches++;
      // if (turn.repeat) { stats.repeats++; stats.repeatCorrect += Number(correct); continue; }
      // 2026-12-03：提示后回练单列，避免计入独立拼写的回练成绩。
      if (turn.repeat) {
        if (attempt.hinted) { stats.repeatHinted++; stats.repeatHintedCorrect += Number(correct); }
        else { stats.repeats++; stats.repeatCorrect += Number(correct); }
        continue;
      }
      if (attempt.hinted) { stats.hinted++; stats.hintedCorrect += Number(correct); streak = 0; continue; }
      stats.answered++;
      stats.correct += Number(correct);
      streak = correct ? streak + 1 : 0;
      stats.longest = Math.max(stats.longest, streak);
      stats.length += attempt.difference.length;
      stats.distance += attempt.difference.distance;
      if (session.config.recordSpeed && attempt.elapsedMs > 0) {
        stats.speedChars += Array.from(attempt.difference.input).length;
        stats.speedMs += attempt.elapsedMs;
      }
    }
  }
  return stats;
}

export function typingReview(sessions: readonly TypingSession[], mode: TypingMode, dismissals: readonly TypingDismissal[]) {
  const reviews = new Map<string, TypingReview>();
  const practiced = new Set<string>();
  // const dismissedAt = new Map(dismissals.filter((entry) => entry.mode === mode).map((entry) => [typingText(entry.target), entry.at]));
  // 2026-12-03：按最近移出时间计算优先级，与 SQLite 返回顺序无关。
  const dismissedAt = new Map<string, string>();
  for (const entry of dismissals) {
    const key = typingText(entry.target);
    if (entry.mode === mode && entry.at > (dismissedAt.get(key) ?? "")) dismissedAt.set(key, entry.at);
  }
  const attempts = sessions.filter((session) => session.config.mode === mode).flatMap((session) => session.turns.flatMap((turn) =>
    turn.attempts.map((attempt) => ({ attempt, word: session.words[turn.wordIndex] }))));
  attempts.sort((a, b) => a.attempt.at.localeCompare(b.attempt.at));
  for (const { attempt, word } of attempts) {
    const key = typingText(word.target);
    practiced.add(key);
    const previous = reviews.get(key);
    if (attempt.outcome === "correct" && previous && !attempt.hinted) previous.priority = Math.max(0, previous.priority - 1);
    if (attempt.outcome !== "difference") continue;
    const active = attempt.at > (dismissedAt.get(key) ?? "");
    // 2026-12-03：错词页同时展示最近的输入和历史写法次数。
    const spellings = previous?.spellings ?? new Map<string, number>();
    const wrong = typingText(attempt.entered);
    spellings.set(wrong, (spellings.get(wrong) ?? 0) + 1);
    reviews.set(key, { word: previous ? mergeTypingWords([previous.word, word])[0] : word,
      errors: (previous?.errors ?? 0) + 1, wrong: attempt.entered, latestError: attempt.at,
      spellings, priority: active ? (previous?.priority ?? 0) + 2 : 0, kinds: [...(previous?.kinds ?? []), ...attempt.difference.errors] });
  }
  return { reviews, practiced };
}
