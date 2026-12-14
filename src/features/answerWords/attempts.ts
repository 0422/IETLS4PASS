// 2026-12-01：9988 听写记录的本地存储，复盘和改判都基于同一条记录。
import { useQuery } from "@tanstack/react-query";
import { desktop, desktopAvailable, documentsKey } from "../../services/desktop";
// 2026-12-04：在同一集合中兼容旧轮次文档和每个练习的汇总文档。
import type { Document } from "../../services/desktop";
import type { AnswerWordAttemptFact } from "../../domain/answerWordProgress";
import type { AnswerWordWord } from "./useAnswerWordBank";

export interface AnswerWordAnswer extends AnswerWordWord {
  input: string;
  correct: boolean;
  selfJudgment?: boolean;
}

export interface AnswerWordAttempt {
  id: string;
  kind: "unit" | "category";
  code: string;
  name: string;
  speed: "normal" | "slow";
  parentId?: string;
  startedAt: string;
  submittedAt: string;
  words: AnswerWordAnswer[];
}

export const answerWordAttemptsKey = documentsKey("answer-word-attempts");

export function useAnswerWordAttempts() {
  return useQuery({
    queryKey: answerWordAttemptsKey,
    // queryFn: () => desktop.documents<AnswerWordAttempt>("answer-word-attempts"),
    // 2026-12-04：将旧轮次归并成最新结果、待订正错题和累计计数。
    queryFn: async () => readPractices(await desktop.documents<AnswerWordAttempt | AnswerWordPractice>("answer-word-attempts")),
    enabled: desktopAvailable(),
  });
}

// export function saveAnswerWordAttempt(attempt: AnswerWordAttempt) {
//   return desktop.put("answer-word-attempts", attempt.id, attempt);
// }

export function attemptCorrect(attempt: AnswerWordAttempt) {
  return attempt.words.filter((word) => word.correct || word.selfJudgment).length;
}

export function attemptWrong(attempt: AnswerWordAttempt) {
  return attempt.words.filter((word) => !word.correct && !word.selfJudgment);
}

// 2026-12-12：保留历史的 selfJudgment 字段，停用新听写的人工改判条件。
// 时间/日期/价格类答案允许人工改判。
// export function canJudge(word: AnswerWordAnswer) {
//   return !word.correct && word.tags.includes("C2");
// }

export function formatSubmittedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// 2026-12-04：每个单元或专项只写一份可覆盖的状态，累计数据保留错题次数和成就所需时间。
export interface AnswerWordPractice {
  latest: AnswerWordAttempt;
  pending: AnswerWordWord[];
  mistakes: Record<string, { word: AnswerWordWord; count: number }>;
  firstSubmittedAt: string;
  firstCorrect: Record<string, string>;
}

export function practiceKey(kind: AnswerWordAttempt["kind"], code: string) {
  return `${kind}:${code}`;
}

function wordKey(word: AnswerWordWord) {
  return `word:${word.wordId}`;
}

export function updateAnswerWordPractice(previous: AnswerWordPractice | undefined, attempt: AnswerWordAttempt, replay: boolean): AnswerWordPractice {
  const mistakes = { ...previous?.mistakes };
  const firstCorrect = { ...previous?.firstCorrect };
  const wrong = [...new Map(attemptWrong(attempt).map((word) => [wordKey(word), word])).values()];
  for (const word of wrong) {
    const key = wordKey(word);
    const { number, text, accepted, wordId, audio, extraSeconds, tags, currency } = word;
    mistakes[key] = {
      word: { number, text, accepted, wordId, audio, extraSeconds, tags, currency },
      count: (mistakes[key]?.count ?? 0) + 1,
    };
  }
  for (const word of attempt.words) {
    if (word.correct || word.selfJudgment) firstCorrect[wordKey(word)] ??= attempt.submittedAt;
  }
  const wrongKeys = new Set(wrong.map(wordKey));
  return {
    latest: replay && previous ? previous.latest : attempt,
    pending: replay && previous
      ? previous.pending.filter((word) => wrongKeys.has(wordKey(word)))
      : wrong.map((word) => mistakes[wordKey(word)].word),
    mistakes,
    firstSubmittedAt: previous?.firstSubmittedAt ?? attempt.submittedAt,
    firstCorrect,
  };
}

function readPractices(documents: Document<AnswerWordAttempt | AnswerWordPractice>[]) {
  const practices = new Map<string, AnswerWordPractice>();
  const oldAttempts: AnswerWordAttempt[] = [];
  for (const { value } of documents) {
    if ("latest" in value) practices.set(practiceKey(value.latest.kind, value.latest.code), value);
    else oldAttempts.push(value);
  }
  const savedKeys = new Set(practices.keys());
  const rootById = new Map<string, string>();
  oldAttempts.sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  for (const attempt of oldAttempts) {
    const key = practiceKey(attempt.kind, attempt.code);
    if (savedKeys.has(key)) continue;
    const previous = practices.get(key);
    const replay = Boolean(attempt.parentId);
    if (!replay) {
      rootById.set(attempt.id, attempt.id);
      practices.set(key, updateAnswerWordPractice(previous, attempt, false));
      continue;
    }
    if (!previous) continue;
    const root = rootById.get(attempt.parentId ?? "");
    if (root) rootById.set(attempt.id, root);
    const next = updateAnswerWordPractice(previous, attempt, true);
    // 同一份完整听写可能从结果页开启多条复盘支线，采用最后提交的那一轮。
    next.pending = root === previous.latest.id
      ? attemptWrong(attempt).map((word) => next.mistakes[wordKey(word)].word)
      : previous.pending;
    practices.set(key, next);
  }
  return practices;
}

export function saveAnswerWordPractice(practice: AnswerWordPractice) {
  const { kind, code } = practice.latest;
  return desktop.put("answer-word-attempts", `latest:${practiceKey(kind, code)}`, practice);
}

export function answerWordProgressFacts(practice: AnswerWordPractice): AnswerWordAttemptFact[] {
  const { kind, code } = practice.latest;
  const first = { kind, code, submittedAt: practice.firstSubmittedAt, words: [] };
  const correct = Object.entries(practice.firstCorrect).map(([key, submittedAt]) => ({
    kind, code, submittedAt, words: [{ wordId: key.slice("word:".length), correct: true }],
  }));
  return [first, ...correct];
}
