// 2026-12-01：9988 听写记录的本地存储，复盘和改判都基于同一条记录。
import { useQuery } from "@tanstack/react-query";
import { desktop, desktopAvailable, documentsKey } from "../../services/desktop";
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
    queryFn: () => desktop.documents<AnswerWordAttempt>("answer-word-attempts"),
    enabled: desktopAvailable(),
  });
}

export function saveAnswerWordAttempt(attempt: AnswerWordAttempt) {
  return desktop.put("answer-word-attempts", attempt.id, attempt);
}

export function attemptCorrect(attempt: AnswerWordAttempt) {
  return attempt.words.filter((word) => word.correct || word.selfJudgment).length;
}

export function attemptWrong(attempt: AnswerWordAttempt) {
  return attempt.words.filter((word) => !word.correct && !word.selfJudgment);
}

// 时间/日期/价格类答案允许人工改判。
export function canJudge(word: AnswerWordAnswer) {
  return !word.correct && word.tags.includes("C2");
}

export function formatSubmittedAt(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}
