// 2026-12-03：写作高亮只保存原文范围和出处，不产生第二套词库。
import type { PassageHighlight } from "./types";
import type { WritingTask } from "./writing";

export const writingHighlightAttribute = "data-writing-highlight";
export const writingHighlightCollection = "writing-highlights";
export type WritingHighlightSurface = "question" | "example" | "analysis";
export interface WritingHighlight extends PassageHighlight {
  surface: WritingHighlightSurface;
  context: string;
  vocabulary: boolean;
  createdAt: string;
  submissionId?: string;
}
export interface WritingHighlights {
  bankId: string;
  questionId: string;
  task: WritingTask;
  title: string;
  file: string;
  marks: WritingHighlight[];
}

export function writingHighlightKey(source: Pick<WritingHighlights, "bankId" | "task" | "questionId">, mark: Pick<PassageHighlight, "blockId" | "start">) {
  return JSON.stringify(["writing-mark", source.bankId, source.task, source.questionId, mark.blockId, mark.start]);
}

export function writingSpellingKey(submissionId: string, start: number) {
  return JSON.stringify(["writing-spelling", submissionId, start]);
}

export function writingVocabularySelection(text: string) {
  return /^[A-Za-z]+(?:['’-][A-Za-z]+)*(?:\s+[A-Za-z]+(?:['’-][A-Za-z]+)*){0,7}$/u.test(text.trim()) && !/[\r\n]/u.test(text);
}
