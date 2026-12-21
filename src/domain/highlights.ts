// 2026-12-20：听力和写作按同一区间去重，笔记按学习标注 ID 更新，保留各自的排序和锚点。
import type { PassageHighlight } from "./types";

export function sameHighlightRange(a: PassageHighlight, b: PassageHighlight) {
  return a.blockId === b.blockId && a.start === b.start && a.end === b.end && a.text === b.text;
}

export function updateHighlight<T extends PassageHighlight>(marks: readonly T[], next: T): T[] {
  const { learning } = next;
  if (learning) {
    const matches = (mark: T) => mark.learning?.id === learning.id;
    return marks.some(matches)
      ? marks.map((mark) => matches(mark) ? { ...mark, learning } : mark)
      : [...marks, next];
  }
  const selected = marks.find((mark) => sameHighlightRange(mark, next));
  return [...marks.filter((mark) => mark !== selected), next];
}
