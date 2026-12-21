// 2026-11-27：共用听力题面与原文的高亮操作，将回看和精听批注保存在本机。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useState } from "react";
import type { RefObject } from "react";
import { useSearchParams } from "react-router-dom";
// 2026-12-20：听力新增高亮与写作共用原区间判定。
import type { PassageHighlight } from "../domain/types";
import { sameHighlightRange } from "../domain/highlights";
import { listeningMarkReasons, newListeningMark } from "../domain/aiTeacher/listeningMarks";
import type { MarkContext } from "../domain/aiTeacher/listeningMarks";
import { desktop, documentsKey, errorText } from "../services/desktop";
import type { Document } from "../services/desktop";
import { highlightRanges, removeHighlightRange, selectedHighlight } from "./reading/passageHighlights";

const collection = "listening-highlights";
const key = documentsKey(collection);
export const emptyListeningHighlights: PassageHighlight[] = [];

export function useSavedListeningHighlights(id: string | undefined, initial = emptyListeningHighlights) {
  const cache = useQueryClient();
  const documents = useQuery({
    queryKey: key,
    queryFn: () => desktop.documents<PassageHighlight[]>(collection),
    enabled: Boolean(id),
  });
  const save = useMutation({
    mutationFn: ({ id, value }: { id: string; value: PassageHighlight[] }) => desktop.put(collection, id, value),
    onMutate: () => cache.cancelQueries({ queryKey: key }),
    onSuccess: (_, { id, value }) => {
      cache.setQueryData<Document<PassageHighlight[]>[]>(key, (items) => [
        ...(items ?? []).filter((item) => item.id !== id), { collection, id, value },
      ]);
      void cache.invalidateQueries({ queryKey: ["teacher-listening","overview"] });
    },
  });
  const pending = save.isPending && save.variables?.id === id ? save.variables?.value : undefined;
  return {
    highlights: pending ?? documents.data?.find((document) => document.id === id)?.value ?? initial,
    disabled: !id || !documents.data || save.isPending,
    problem: documents.error || save.error ? errorText(documents.error ?? save.error) : "",
    update: (value: PassageHighlight[]) => { if (id) save.mutate({ id, value }); },
  };
}

// 2026-11-27：CSS 高亮独立于控件和当前播放句的选中效果。
export function useListeningHighlightPaint(root: RefObject<HTMLElement>, block: string, highlights: PassageHighlight[],
  content: unknown, media?: unknown) {
  useLayoutEffect(() => {
    const element = root.current;
    if (!element || typeof Highlight !== "function" || !CSS.highlights || !highlights.length) return;
    const name = block === "data-listening-sentence" ? "listening-transcript-text"
      : block === "data-listening-explanation" ? "listening-explanation-text" : "listening-question-text";
    CSS.highlights.set(name, new Highlight(...highlightRanges(element, block, highlights)));
    return () => { CSS.highlights.delete(name); };
  }, [root, block, highlights, content, media]);
}

// 2026-11-27：题面与精听原文分别保存高亮，工具栏根据当前选区选择目标。
export interface ListeningHighlightTarget {
  root: RefObject<HTMLElement>; block: string; highlights: PassageHighlight[];
  update: (highlights: PassageHighlight[]) => void; disabled?: boolean; problem?: string;
  markContext?: MarkContext;
  // 2026-11-29：精听侧栏可清除通用高亮，新高亮写入当前练习。
  existingOnly?: boolean;
  // 2026-11-29：精听新高亮后立即在原文旁打开一句话说明编辑行。
  onCreated?: (highlight: PassageHighlight) => void;
}

// 2026-11-27：点击工具栏时保留选区，取消操作只清除所选范围。
export function ListeningHighlightActions({ targets, label }: {
  targets: ListeningHighlightTarget[]; label: string;
}) {
  const [message, setMessage] = useState("");
  // 2026-11-29：同一段原文可同时有通用和练习高亮，取消选区时分别保存各自的剩余标注。
  const supported = typeof Highlight === "function";
  const writable = targets.filter((target) => !target.existingOnly);
  const canAdd = supported && writable.some((target) => !target.disabled);
  const canRemove = supported && targets.some((target) => !target.disabled && target.highlights.length > 0);
  function change(action: "add" | "remove") {
    const selected = (action === "add" ? writable : targets).flatMap((target) => {
      const selection = target.root.current && selectedHighlight(target.root.current, target.block);
      return selection ? [{ ...target, selection }] : [];
    });
    if (!selected.length) {
      setMessage("请在同一段文字内选中要操作的内容。");
      return;
    }
    if (selected.some((target) => target.disabled)) {
      setMessage("当前区域的高亮暂不可编辑。");
      return;
    }
    setMessage("");
    if (action === "remove") {
      window.getSelection()?.removeAllRanges();
      for (const { root, block, selection, highlights, update } of selected) {
        // 2026-11-29：原文变更导致无法定位的旧标注不参与选区取消。
        const sentence = block === "data-listening-sentence"
          ? root.current?.querySelector(`[${block}="${CSS.escape(selection.blockId)}"]`) : undefined;
        const anchored = sentence ? highlights.filter((item) => item.blockId === selection.blockId
          && sentence.textContent?.slice(item.start, item.end) === item.text) : highlights;
        const remaining = removeHighlightRange(anchored, selection);
        if (remaining === anchored) continue;
        const untouched = sentence ? highlights.filter((item) => !anchored.includes(item)) : [];
        update([...untouched, ...remaining.map((item) => item.learning && !anchored.includes(item)
          ? { ...item, learning: { ...item.learning, id: crypto.randomUUID(), updatedAt: new Date().toISOString() } } : item)]);
      }
      return;
    }
    const { root, block, highlights, update, markContext, selection, onCreated } = selected[0];
    if (markContext) {
      if (new TextEncoder().encode(selection.text).length > 2000) {
        setMessage("请分段高亮这段文字。");
        return;
      }
      const parent = root.current?.querySelector(`[${block}="${CSS.escape(selection.blockId)}"]`);
      const anchor = window.getSelection()?.anchorNode;
      const anchorElement = anchor instanceof Element ? anchor : anchor?.parentElement;
      const source = markContext.source === "question" && anchorElement?.closest("[data-listening-option]")
        ? "option" : markContext.source;
      const text = (parent?.textContent ?? "").slice(Math.max(0,selection.start - 180), selection.end + 180);
      selection.learning = newListeningMark({ ...markContext, source }, text);
    }
    window.getSelection()?.removeAllRanges();
    // const added = !highlights.some(({ blockId, start, end, text }) => blockId === selection.blockId
    // && start === selection.start && end === selection.end && text === selection.text);
    const added = !highlights.some((mark) => sameHighlightRange(mark, selection));
    if (added) {
      update([...highlights, selection]);
      onCreated?.(selection);
    }
  }
  return <div className="table-actions listening-annotation-actions" role="group" aria-label={label}>
    <button type="button" className="button secondary" disabled={!canAdd} onPointerDown={(event) => event.preventDefault()}
      onClick={() => change("add")}>高亮所选文字</button>
    <button type="button" className="button secondary" disabled={!canRemove} onPointerDown={(event) => event.preventDefault()}
      onClick={() => change("remove")}>取消所选高亮</button>
    {message && <span className="muted" role="status">{message}</span>}
    {/* 2026-11-27：共用存储错误只提示一次。 */}
    {[...new Set(targets.flatMap(({ problem }) => problem ? [problem] : []))].map((problem) =>
      <span key={problem} className="negative" role="status">{problem}</span>)}
  </div>;
}

// 2026-11-29：精听把通用和本次练习标注分别展示，编辑时写回各自的文档。
export function ListeningHighlightNotes({ target, label = "学习困难标注" }: { target: ListeningHighlightTarget; label?: string }) {
  const { highlights, disabled, markContext, update, root, block } = target;
  const [query] = useSearchParams();
  const requested = query.get("mark");
  const [message,setMessage] = useState("");
  const locate = (highlight: PassageHighlight): boolean => {
    if (highlight.learning?.sourceHash && highlight.learning.sourceHash !== markContext?.sourceHash) return false;
    const element = root.current?.querySelector<HTMLElement>(`[${block}="${CSS.escape(highlight.blockId)}"]`);
    if (!element || element.textContent?.slice(highlight.start,highlight.end) !== highlight.text) return false;
    for(let parent:HTMLElement|null=element;parent;parent=parent.parentElement) if(parent instanceof HTMLDetailsElement) parent.open=true;
    element.scrollIntoView({block:"center"});
    return true;
  };
  useEffect(() => {
    if (!requested) return;
    const match=highlights.find((item)=>item.learning?.id===requested);
    if(match && !locate(match)) setMessage("当前资料无法可靠定位此历史标注。");
  // 版本和原文载入后重新检查。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested,highlights,root,block,markContext?.sourceHash]);
  if (!markContext || !highlights.length) return null;
  return <details className="listening-mark-list" open={requested && highlights.some((h)=>h.learning?.id===requested) ? true : undefined}>
    <summary>{label} · {highlights.length}</summary>
    {message && <p role="status" className="muted">{message}</p>}
    {highlights.map((highlight, index) => <LearningMarkEditor
      key={highlight.learning?.id ?? `${highlight.blockId}:${highlight.start}:${highlight.end}`}
      mark={highlight} disabled={disabled} onLocate={() => setMessage(locate(highlight) ? "" : "当前资料无法可靠定位该标注。")}
      onSave={(note) => {
        const metadata=highlight.learning ?? newListeningMark({ ...markContext, sourceHash: undefined, stage: "unknown" }, "");
        update(highlights.map((item,i) => i===index
          ? { ...item, learning: { ...metadata,note,updatedAt:new Date().toISOString() } } : item));
      }} onRemove={()=>update(highlights.filter((_,i)=>i!==index))} />)}
  </details>;
}

function LearningMarkEditor({mark,disabled,onSave,onRemove,onLocate}:{
  mark:PassageHighlight; disabled?:boolean; onSave:(note:string)=>void;
  onRemove:()=>void; onLocate:()=>void;
}) {
  const savedNote=mark.learning?.note ?? "";
  const [note,setNote]=useState(savedNote);
  // 2026-11-29：高亮时直接写入的说明同步回折叠块，避免只保存在内存状态。
  useEffect(()=>{setNote(savedNote);},[savedNote]);
  return <details className="teacher-mark">
    <summary><mark>{mark.text}</mark> {mark.learning?.reasons.map((reason)=>listeningMarkReasons[reason]).join(" · ")}
      {savedNote && <span className="listening-mark-summary-note"> · {savedNote.length>32?`${savedNote.slice(0,32)}…`:savedNote}</span>}</summary>
    {mark.learning?.context && <p className="muted">{mark.learning.context}</p>}
    {savedNote && <p className="listening-mark-note">说明：{savedNote}</p>}
    <textarea value={note} onChange={(e)=>setNote(e.target.value)} maxLength={1000} aria-label="个人备注" placeholder="个人备注或一句话说明（可选）" />
    <div className="table-actions">
      <button type="button" className="button secondary" disabled={disabled} onClick={()=>onSave(note)}>保存说明</button>
      <button type="button" className="text-button" onClick={onLocate}>定位文字</button>
      <button type="button" className="text-button" disabled={disabled} onClick={onRemove}>删除本条高亮</button>
    </div>
  </details>;
}

// 2026-11-29：精听汇总块同时包含题干和原文高亮，各自写回自己的文档。
export function ListeningPracticeHighlights({ question, transcript, label = "本次练习高亮" }: {
  question: ListeningHighlightTarget; transcript: ListeningHighlightTarget; label?: string;
}) {
  const [query] = useSearchParams();
  const requested = query.get("mark");
  const [message, setMessage] = useState("");
  const groups = [
    { key: "question", title: "题干", target: question },
    { key: "transcript", title: "原文", target: transcript },
  ].filter((group) => group.target.markContext && group.target.highlights.length);
  const total = groups.reduce((sum, group) => sum + group.target.highlights.length, 0);
  const locate = (target: ListeningHighlightTarget, highlight: PassageHighlight): boolean => {
    if (highlight.learning?.sourceHash && highlight.learning.sourceHash !== target.markContext?.sourceHash) return false;
    const element = target.root.current?.querySelector<HTMLElement>(`[${target.block}="${CSS.escape(highlight.blockId)}"]`);
    if (!element || element.textContent?.slice(highlight.start, highlight.end) !== highlight.text) return false;
    for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) if (parent instanceof HTMLDetailsElement) parent.open = true;
    element.scrollIntoView({ block: "center" });
    return true;
  };
  useEffect(() => {
    if (!requested) return;
    for (const { target } of groups) {
      const match = target.highlights.find((item) => item.learning?.id === requested);
      if (match) { if (!locate(target, match)) setMessage("当前资料无法可靠定位此历史标注。"); break; }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, question.highlights, transcript.highlights, question.root, question.block, transcript.root, transcript.block]);
  if (!total) return null;
  return <details className="listening-mark-list"
    open={requested && groups.some((group) => group.target.highlights.some((item) => item.learning?.id === requested)) ? true : undefined}>
    <summary>{label} · {total}</summary>
    {message && <p role="status" className="muted">{message}</p>}
    {groups.map((group) => <section key={group.key} className="listening-mark-group">
      <h3 className="listening-mark-group-title">{group.title}</h3>
      {group.target.highlights.map((highlight, index) => <LearningMarkEditor
        key={`${group.key}:${highlight.learning?.id ?? `${highlight.blockId}:${highlight.start}:${highlight.end}`}`}
        mark={highlight} disabled={group.target.disabled}
        onLocate={() => setMessage(locate(group.target, highlight) ? "" : "当前资料无法可靠定位该标注。")}
        onSave={(note) => {
          const metadata = highlight.learning ?? newListeningMark({ ...group.target.markContext!, sourceHash: undefined, stage: "unknown" }, "");
          group.target.update(group.target.highlights.map((item, i) => i === index
            ? { ...item, learning: { ...metadata, note, updatedAt: new Date().toISOString() } } : item));
        }}
        onRemove={() => group.target.update(group.target.highlights.filter((_, i) => i !== index))} />)}
    </section>)}
  </details>;
}
