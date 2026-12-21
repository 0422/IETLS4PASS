// 2026-12-03：写作和听力共用原文范围定位与 CSS 高亮，写作按题目持久化。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// import { useLayoutEffect, useState, type RefObject } from "react";
// 2026-12-03：等题面 HTML 写入后再定位保存的范围。
// 2026-12-20：复用标注区间与更新，保留题面、范文、解析及词汇来源信息。
import { useEffect, useState, type RefObject } from "react";
import { sameHighlightRange, updateHighlight } from "../domain/highlights";
import { writingHighlightAttribute, writingHighlightCollection, writingVocabularySelection,
  type WritingHighlights, type WritingHighlightSurface } from "../domain/writingHighlights";
import { writingVocabularyEntryId } from "../domain/writingVocabulary";
import type { WritingQuestion } from "../domain/writing";
// import { desktop, desktopAvailable, documentsKey, errorText, type Document } from "../services/desktop";
// 2026-12-03：标注保存和词表整理共享查询键。
import { desktop, desktopAvailable, errorText, type Document } from "../services/desktop";
import { highlightRanges, selectedHighlight } from "./reading/passageHighlights";
import { writingHighlightsQueryKey } from "./useWritingVocabulary";

// export const writingHighlightsQueryKey = documentsKey(writingHighlightCollection);
const noMarks: WritingHighlights["marks"] = [];

export function WritingHighlightActions({ root, question, bankId, mountedContent }: {
  root: RefObject<HTMLElement>; question: WritingQuestion; bankId: string; mountedContent: readonly unknown[];
}) {
  const cache = useQueryClient();
  const id = writingVocabularyEntryId("writing_words", JSON.stringify([bankId, question.task, question.id]));
  const documents = useQuery({ queryKey: writingHighlightsQueryKey, queryFn: () => desktop.documents<WritingHighlights>(writingHighlightCollection),
    enabled: desktopAvailable() });
  const marks = documents.data?.find((item) => item.id === id)?.value.marks ?? noMarks;
  const [message, setMessage] = useState("");
  const save = useMutation({ mutationFn: (next: WritingHighlights["marks"]) => desktop.put(writingHighlightCollection, id, {
    bankId, questionId: question.id, task: question.task, title: question.title, file: question.file, marks: next,
  }), onSuccess: async (_, next) => {
    await cache.cancelQueries({ queryKey: writingHighlightsQueryKey });
    cache.setQueryData<Document<WritingHighlights>[]>(writingHighlightsQueryKey, (items) => [...(items ?? []).filter((item) => item.id !== id),
      { collection: writingHighlightCollection, id, value: { bankId, questionId: question.id, task: question.task,
        title: question.title, file: question.file, marks: next } }]);
  } });
  const supported = typeof Highlight === "function" && Boolean(globalThis.CSS?.highlights);
  // useLayoutEffect(() => {
  // 2026-12-03：题面子组件的布局效果先完成，随后恢复高亮。
  useEffect(() => {
    if (!supported || !root.current || !marks.length) return;
    // 2026-12-03：已进入词表的标注与普通高亮使用不同颜色。
    CSS.highlights.set("writing-learning-text", new Highlight(...highlightRanges(root.current, writingHighlightAttribute,
      marks.filter((mark) => !mark.vocabulary))));
    CSS.highlights.set("writing-vocabulary-text", new Highlight(...highlightRanges(root.current, writingHighlightAttribute,
      marks.filter((mark) => mark.vocabulary))));
    return () => { CSS.highlights.delete("writing-learning-text"); CSS.highlights.delete("writing-vocabulary-text"); };
  }, [root, marks, supported, mountedContent]);

  if (!desktopAvailable()) return null;
  const disabled = !supported || !documents.data || save.isPending;
  function change(action: "highlight" | "word" | "remove") {
    if (disabled || !root.current) return;
    const range = selectedHighlight(root.current, writingHighlightAttribute);
    const block = range && root.current.querySelector<HTMLElement>(`[${writingHighlightAttribute}="${CSS.escape(range.blockId)}"]`);
    const surface = block?.closest<HTMLElement>("[data-typing-surface]")?.dataset.typingSurface as WritingHighlightSurface | undefined;
    if (!range || !block || !surface) { setMessage("请在题目、范文或解析中选中文字。"); return; }
    if (action === "word" && !writingVocabularySelection(range.text)) { setMessage("请选择一个英文单词或短语。"); return; }
    const leading = range.text.length - range.text.trimStart().length;
    const text = range.text.trim();
    const start = range.start + leading;
    const end = start + text.length;
    const raw = block.textContent ?? "";
    if (raw.slice(start, end) !== text) { setMessage("请选择同一区域内的一段文字。"); return; }
    // const selected = marks.find((mark) => mark.blockId === range.blockId && mark.start === start && mark.end === end && mark.text === text);
    const position = { blockId: range.blockId, start, end, text };
    const selected = marks.find((mark) => sameHighlightRange(mark, position));
    const overlapping = (mark: WritingHighlights["marks"][number]) => mark.blockId === range.blockId && mark.start < end && mark.end > start;
    setMessage("");
    if (action === "remove") { save.mutate(marks.filter((mark) => !overlapping(mark))); return; }
    if (selected && (selected.vocabulary || action === "highlight")) return;
    const submissionId = block.closest<HTMLElement>("[data-typing-submission]")?.dataset.typingSubmission;
    const left = raw.slice(0, start).match(/[^.!?。！？\n]*$/u)?.[0] ?? "";
    const right = raw.slice(end).match(/^[^.!?。！？\n]*[.!?。！？]?/u)?.[0] ?? "";
    // save.mutate([...marks.filter((mark) => mark !== selected), { ...range, start, end, text, surface, submissionId,
    // vocabulary: action === "word", context: `${left.slice(-250)}${text}${right.slice(0, 250)}`.trim(),
    // createdAt: selected?.createdAt ?? new Date().toISOString() }]);
    save.mutate(updateHighlight(marks, { ...position, surface, submissionId,
      vocabulary: action === "word", context: `${left.slice(-250)}${text}${right.slice(0, 250)}`.trim(),
      createdAt: selected?.createdAt ?? new Date().toISOString() }));
  }

  // return <div className="table-actions listening-annotation-actions" role="group" aria-label="写作高亮">
  // 2026-12-10：为标题行居中布局提供写作工具栏样式。
  return <div className="table-actions listening-annotation-actions writing-highlight-actions" role="group" aria-label="写作高亮">
    <button type="button" className="button secondary" disabled={disabled} onPointerDown={(event) => event.preventDefault()} onClick={() => change("highlight")}>高亮所选文字</button>
    <button type="button" className="button secondary" disabled={disabled} onPointerDown={(event) => event.preventDefault()} onClick={() => change("word")}>标为生词</button>
    <button type="button" className="button secondary" disabled={disabled || !marks.length} onPointerDown={(event) => event.preventDefault()} onClick={() => change("remove")}>取消所选高亮</button>
    {(save.error || documents.error || message) && <span role="status" className="muted">{save.error || documents.error ? errorText(save.error ?? documents.error) : message}</span>}
  </div>;
}
