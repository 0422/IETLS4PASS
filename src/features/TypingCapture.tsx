// 2026-12-03：从写作的可选文本或只读作答区收录生词和手动确认的拼写错词。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { typingText } from "../domain/typingDifference";
import type { TypingCapture, TypingOrigin } from "../domain/typing";
import type { WritingQuestion } from "../domain/writing";
// import { desktop, desktopAvailable, documentsKey, errorText } from "../services/desktop";
// 2026-12-03：直接更新写作词表原收录，恢复操作遵守现有词汇删除状态。
import { desktop, desktopAvailable, errorText } from "../services/desktop";
import { type VocabularyEdit, writingVocabularySurfaceLabels } from "../domain/vocabulary";
// import { writingCaptureDestination } from "../domain/writingVocabulary";
// 2026-12-03：手动收录和自动整理共用归组与实际出处键。
import { writingCaptureDestination, writingVocabularyLists } from "../domain/writingVocabulary";
import { writingHighlightAttribute, writingHighlightKey, writingSpellingKey } from "../domain/writingHighlights";
import { selectedHighlight } from "./reading/passageHighlights";
import { vocabularyEditsKey, vocabularyRemovals } from "../services/vocabularyRemovals";
// import { writingCapturesKey } from "./useVocabularyEntries";
import { readWritingVocabularyOrigins, writingCapturesKey } from "./useWritingVocabulary";

type Surface = NonNullable<TypingOrigin["surface"]>;
/* export const typingSurfaceLabels: Record<Surface, string> = {
  question: "题目", example: "范文", analysis: "解析", submission: "已提交作文",
}; */
// interface SelectedText { text: string; context: string; surface: Surface; submissionId?: string }
// 2026-12-03：选区偏移用于合并同一处高亮、手动收录和拼写证据。
interface SelectedText { text: string; context: string; surface: Surface; submissionId?: string; blockId?: string; start?: number }

function writingContext(value: string, start: number, end: number) {
  const before = value.slice(0, start).match(/(?:^|(?<=[.!?。！？\n])\s*)[^.!?。！？\n]*$/u)?.[0] ?? "";
  const after = value.slice(end).match(/^[^.!?。！？\n]*[.!?。！？]?/u)?.[0] ?? "";
  return `${before.slice(-350)}${value.slice(start, end)}${after.slice(0, 350)}`.trim();
}

export function readTypingSelection(root: HTMLElement, target: EventTarget | null): SelectedText | undefined {
  if (!(target instanceof Element)) return;
  const field = target.closest<HTMLElement>("[data-typing-surface]");
  if (!field || !root.contains(field)) return;
  const surface = field.dataset.typingSurface as Surface;
  const submissionId = field.dataset.typingSubmission;
  if (field instanceof HTMLTextAreaElement) {
    if (!field.readOnly || !submissionId) return;
    const { selectionStart, selectionEnd, value } = field;
    const text = value.slice(selectionStart, selectionEnd).trim();
    // if (isTypingSelection(text)) return { text, context: writingContext(value, selectionStart, selectionEnd), surface, submissionId };
    const raw = value.slice(selectionStart, selectionEnd);
    const start = selectionStart + raw.length - raw.trimStart().length;
    if (isTypingSelection(text)) return { text, context: writingContext(value, selectionStart, selectionEnd), surface, submissionId, start };
    return;
  }
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!field.contains(range.startContainer) || !field.contains(range.endContainer)) return;
  const text = selection.toString().trim();
  if (!isTypingSelection(text)) return;
  const element = range.startContainer.parentElement?.closest("p, li, td, th, blockquote");
  const block = element && field.contains(element) && element.contains(range.endContainer) ? element : field;
  const prefix = document.createRange();
  prefix.selectNodeContents(block);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = prefix.toString().length;
  // return { text, context: writingContext(block.textContent ?? text, start, start + range.toString().length), surface, submissionId };
  // 2026-12-03：普通文本与高亮共用锚点；已提交作文使用正文偏移。
  const anchored = selectedHighlight(root, writingHighlightAttribute);
  let offset = anchored?.start;
  if (surface === "submission") {
    const fullPrefix = document.createRange();
    fullPrefix.selectNodeContents(field);
    fullPrefix.setEnd(range.startContainer, range.startOffset);
    offset = fullPrefix.toString().length;
  }
  const raw = range.toString();
  return { text, context: writingContext(block.textContent ?? text, start, start + raw.length), surface, submissionId,
    blockId: anchored?.blockId, start: offset === undefined ? undefined : offset + raw.length - raw.trimStart().length };
}

function isTypingSelection(value: string) {
  return value.length <= 120 && /[a-z]/iu.test(value) && !/[\r\n]/.test(value);
}

export function TypingCaptureDialog({ selection, question, bankId, onClose }: {
  selection: SelectedText; question: WritingQuestion; bankId: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useRef(crypto.randomUUID());
  const cache = useQueryClient();
  const [kind, setKind] = useState<"writing-word" | "writing-error">("writing-word");
  const [target, setTarget] = useState(selection.text);
  const [meaning, setMeaning] = useState("");
  const [context, setContext] = useState(selection.context);
  const [partOfSpeech, setPartOfSpeech] = useState("");
  const [variants, setVariants] = useState("");
  // const save = useMutation({ mutationFn: (capture: TypingCapture) => desktop.put("typing-captures", capture.id, capture),
  //   onSuccess: () => { void cache.invalidateQueries({ queryKey: documentsKey("typing-captures") }); onClose(); } });
  // 2026-12-03：重新收录已删除词条前确认，保留原标识、编辑和学习记录。
  const [restoreId, setRestoreId] = useState<string>();
  const save = useMutation({ mutationFn: async ({ capture, confirmedId }: { capture: TypingCapture; confirmedId?: string }) => {
    if (!await vocabularyRemovals.flush(cache)) throw new Error("词汇删除未保存，请重试。");
    // 2026-12-03：能主动恢复只靠自动来源生成的已删除词条。
    const [records, edits, generated] = await Promise.all([
      desktop.documents<TypingCapture>("typing-captures"), desktop.documents<VocabularyEdit>("vocabulary-edits"),
      readWritingVocabularyOrigins(writingVocabularyLists[kind]),
    ]);
    // const destination = writingCaptureDestination(records.map(({ value }) => value), edits, kind, capture.word.target);
    const destination = writingCaptureDestination([...records.map(({ value }) => value), ...generated], edits, kind, capture.word.target);
    if (destination.removed && confirmedId !== destination.id) return destination.id;
    // 2026-12-03：先保存收录，再解除删除标记，失败重试继续使用同一收录 ID。
    await desktop.put("typing-captures", capture.id, { ...capture, entryKey: destination.entryKey });
    if (destination.removed?.previousWord) {
      await desktop.put<VocabularyEdit>("vocabulary-edits", destination.id, { kind: "replace", word: destination.removed.previousWord });
    } else if (destination.removed) {
      await desktop.remove("vocabulary-edits", destination.id);
    }
    await Promise.all([cache.invalidateQueries({ queryKey: writingCapturesKey }), cache.invalidateQueries({ queryKey: vocabularyEditsKey })]);
    return undefined;
  }, onSuccess: (destination) => { if (destination) setRestoreId(destination); else onClose(); } });
  useEffect(() => { dialog.current?.showModal(); }, []);
  const valid = isTypingSelection(target.trim()) && (kind === "writing-word" ||
    (typingText(target) !== typingText(selection.text) && Boolean(context.trim())));
  function submit(confirmedId?: string) {
    if (!valid || save.isPending) return;
    // 2026-12-03：重复保存同一个选区或错拼时复用实际来源标识。
    let occurrenceKey: string | undefined;
    if (selection.start !== undefined && kind === "writing-word" && selection.blockId) {
      occurrenceKey = writingHighlightKey({ bankId, task: question.task, questionId: question.id }, { blockId: selection.blockId, start: selection.start });
    } else if (selection.start !== undefined && kind === "writing-error" && selection.surface === "submission" && selection.submissionId) {
      occurrenceKey = writingSpellingKey(selection.submissionId, selection.start);
    }
    save.mutate({ confirmedId, capture: { id: id.current, word: { target: target.trim(), meaning: meaning.trim(), partOfSpeech: partOfSpeech.trim(),
      context: context.trim(), acceptedSpellings: variants.split(/[,，]/).map((value) => value.trim()).filter(isTypingSelection),
      // 2026-12-03：写作来源位置沿用词汇详情的显示名称。
      origins: [{ kind, label: `${question.title} · ${writingVocabularySurfaceLabels[selection.surface]}`, questionId: question.id,
        bankId, file: question.file, task: question.task, surface: selection.surface, submissionId: selection.submissionId,
        occurrenceKey, collectedBy: "manual",
        context: context.trim(), createdAt: new Date().toISOString(), wrong: kind === "writing-error" ? selection.text : undefined }] } } });
  }
  return <dialog ref={dialog} className="card reading-score-dialog" onCancel={(event) => {
    event.preventDefault(); if (!save.isPending) onClose();
  }} aria-label="收录词汇">
    <form className="typing-capture-form" onSubmit={(event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!restoreId) submit();
    }} aria-busy={save.isPending}>
      <label>收录类型<select value={kind} onChange={(event) => {
        const next = event.target.value === "writing-error" ? "writing-error" : "writing-word";
        setKind(next); setTarget(next === "writing-error" ? "" : selection.text); setRestoreId(undefined);
      }} disabled={save.isPending}><option value="writing-word">写作练习生词</option><option value="writing-error">写作拼写错词</option></select></label>
      {kind === "writing-error" && <label>错误拼写<input lang="en" value={selection.text} readOnly /></label>}
      <label>{kind === "writing-error" ? "正确拼写" : "单词或短语"}<input lang="en" required maxLength={120} value={target}
        spellCheck={false} disabled={save.isPending} onChange={(event) => { setTarget(event.target.value); setRestoreId(undefined); }} /></label>
      <label>中文释义<input value={meaning} maxLength={240} onChange={(event) => setMeaning(event.target.value)} /></label>
      <label>词性<input value={partOfSpeech} maxLength={60} onChange={(event) => setPartOfSpeech(event.target.value)} /></label>
      <label>合法拼写变体（逗号分隔）<input lang="en" value={variants} maxLength={240} spellCheck={false}
        onChange={(event) => setVariants(event.target.value)} /></label>
      <label>原句<textarea value={context} required={kind === "writing-error"} maxLength={1000} onChange={(event) => setContext(event.target.value)} /></label>
      {save.error && <p className="notice danger" role="alert">{errorText(save.error)}</p>}
      {/* 2026-12-03：恢复前提示词条已删除，由用户明确确认。 */}
      {restoreId && <p className="notice" role="status">该词此前已从词表删除。恢复后会保留原有出处和复习记录。</p>}
      <div className="table-actions">
        <button type="button" className="button secondary" disabled={save.isPending} onClick={onClose}>取消</button>
        {/* <button className="button primary" disabled={!valid || save.isPending || !desktopAvailable()}>{save.isPending ? "保存中…" : "保存"}</button> */}
        {/* 2026-12-03：已删除词条必须点击恢复才会重新出现在词表。 */}
        {restoreId ? <button type="button" className="button primary" disabled={!valid || save.isPending}
          onClick={() => submit(restoreId)}>{save.isPending ? "保存中…" : "确认恢复并收录"}</button>
          : <button type="submit" className="button primary" disabled={!valid || save.isPending || !desktopAvailable()}>
            {save.isPending ? "保存中…" : "收录"}
          </button>}
      </div>
    </form>
  </dialog>;
}
