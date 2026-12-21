// 2027-01-11?????????????????????
// 2026-11-21：左侧浏览本机笔记，右侧预览或编辑 Markdown。
// import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-12-08：编辑器跟踪助手对同一文档的追加状态。
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
// 2026-12-07：文档树用展开箭头和独立的创建入口区分文件夹与文档。
// import { ChevronDown, ChevronRight, ChevronsDownUp, FilePlus2, FolderPlus, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { ChevronDown, ChevronRight, ChevronsDownUp, FilePlus2, FolderPlus } from "lucide-react";
// import { useState } from "react";
// import type { MouseEvent } from "react";
// 2026-12-07：文档树用指针捕获跟踪本窗口内的拖拽。
// import { useRef, useState } from "react";
// 2026-12-08：在编辑器打开时同步登记草稿，供全局助手检查。
import { useLayoutEffect, useRef, useState } from "react";
// import type { MouseEvent, PointerEvent } from "react";
// import type { PointerEvent } from "react";
// 2026-12-13：文件夹行递归渲染其子目录。
import type { PointerEvent, ReactNode } from "react";
import { desktop, desktopAvailable, errorText } from "../../services/desktop";
// import type { CourseNote, CourseNoteEntry } from "../services/desktop";
// 2026-12-07：使用带父目录的文档列表。
import type { CourseNote, CourseNoteIndex, CourseNoteTreeEntry } from "../../services/desktop";
import { NoteMarkdown } from "../../components/NoteMarkdown";
// 2026-12-08：助手可以引用备忘录当前打开的文档或草稿。
import { assistantText, useAssistantPageContext } from "../../services/assistantContext";
// import { placeListMenu } from "../VocabularyBrowser";
// 2027-01-11：笔记列表使用通用列表菜单。
import { ListItemMenu } from "../../components/ListItemMenu";
// 2026-12-08：会话历史放在备忘录内，并共用文档缓存与草稿登记。
// import { AssistantHistory } from "./Assistant";
import { assistantAppendKey, courseNoteDraftKey, courseNoteKey as noteKey, courseNotesKey as notesKey } from "../../services/desktop";
// 2026-12-13：新建、移动和重命名使用完整相对路径，并保留侧栏在途的笔记保存。
import { courseNoteAncestors, courseNoteFolderName, indexCourseNoteTree } from "../../domain/courseNoteTree";
import { flushNote } from "./NoteEditor";
// 2026-12-19：独立备忘录维持手动保存，换文档、换页和关闭窗口共用确认。
import { saveStatus, useWorkspaceDraft, useWorkspaceLeave } from "../../components/WorkspaceGuard";
import { trackWorkspaceWrite } from "../../services/workspaceWrites";
// 2026-12-14：备忘录和做题侧栏采用同一套关联标记解析，编辑时只显示正文。
import { readPracticeNote, replacePracticeNoteBody } from "../../domain/practiceNote";

// const notesKey = ["course-notes"] as const;
// const noteKey = (id: string) => ["course-note", id] as const;
// type Draft = CourseNote & { id: string };
// 2026-12-19：用进入编辑时的原文判断是否有修改。
type Draft = CourseNote & { id: string; original: string };

// 2026-12-07：创建表单区分新建文件夹、根层文档和子文档。
// type CreateTarget = { kind: "folder" } | { kind: "note"; folder: string | null };
// 2026-12-13：文件夹和文档的创建都有明确的父目录。
type CreateTarget = { kind: "folder" | "note"; folder: string | null };

// 2026-12-07：区分普通点击和达到移动距离的拖拽。
type NoteDrag = { pointerId: number; x: number; y: number; moved: boolean };

// 2026-12-07：两种行共用浮层布局与键盘关闭行为，文件夹多一个新建文档入口。
// function NoteTreeMenu({ title, busy, onCreate, onRename, onDelete }: {
// 2026-12-08：独立会话模块复用备忘录的行菜单。
// // export function NoteTreeMenu({ title, busy, onCreate, onRename, onDelete }: {
// // 2026-12-08：共享菜单使用所属页面的创建文案。
// export function NoteTreeMenu({ title, busy, onCreate, createLabel = "在此新建文档", onRename, onDelete }: {
//   title: string;
//   busy: boolean;
//   onCreate?: () => void;
//   createLabel?: string;
//   onRename: () => void;
//   onDelete: () => void;
// }) {
//   function run(event: MouseEvent<HTMLButtonElement>, action: () => void) {
//     const menu = event.currentTarget.closest("details");
//     if (menu) menu.open = false;
//     action();
//   }
// 
//   return <details className="vocabulary-word-menu" onToggle={(event) => placeListMenu(event.currentTarget, ".course-notes-items")}
//     onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
//     onKeyDown={(event) => {
//       if (event.key !== "Escape" || !event.currentTarget.open) return;
//       event.currentTarget.open = false;
//       event.currentTarget.querySelector("summary")?.focus({ preventScroll: true });
//     }}>
//     <summary aria-label={`${title} 的操作`}><MoreHorizontal size={16} aria-hidden="true" /></summary>
//     <div className="vocabulary-word-menu-pop">
//       {onCreate && <button type="button" disabled={busy} onClick={(event) => run(event, onCreate)}>
//         {/* <FilePlus2 size={14} aria-hidden="true" />在此新建文档 */}
//         {/* 2026-12-08：会话文件夹菜单显示「在此新建会话」。 */}
//         <FilePlus2 size={14} aria-hidden="true" />{createLabel}
//       </button>}
//       <button type="button" disabled={busy} onClick={(event) => run(event, onRename)}>
//         <Pencil size={14} aria-hidden="true" />重命名
//       </button>
//       <button type="button" className="note-tree-delete" disabled={busy} onClick={(event) => run(event, onDelete)}>
//         <Trash2 size={14} aria-hidden="true" />删除
//       </button>
//     </div>
//   </details>;
// }

export function CourseNotes() {
  const enabled = desktopAvailable();
  const cache = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  // 2026-12-08：历史列表占用右侧内容区，文档树保留原位。
  // const [showHistory, setShowHistory] = useState(false);
  // const [creating, setCreating] = useState(false);
  // 2026-12-07：记住创建位置及展开的一级目录。
  const [creating, setCreating] = useState<CreateTarget>();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  // const [notice, setNotice] = useState("");
  // 2026-12-07：顶部只显示需要处理的错误，拖拽目标在文件夹行内提示。
  const [folderError, setFolderError] = useState("");
  const [dropFolder, setDropFolder] = useState<string>();
  const drag = useRef<NoteDrag | undefined>(undefined);
  const suppressDragClick = useRef(false);
  const list = useQuery({ queryKey: notesKey, queryFn: desktop.listCourseNotes, enabled });
  // const selected = list.data?.find(({ id }) => id === selectedId) ?? list.data?.[0];
  // 2026-12-07：沿用首篇根层文档作为默认选项，折叠时也保留已打开的子文档。
  const notes = list.data?.notes ?? [];
  const folders = [...(list.data?.folders ?? [])].sort((left, right) => left.localeCompare(right, "zh-CN"));
  // const notesByFolder = new Map<string | null, CourseNoteTreeEntry[]>();
  // for (const entry of [...notes].sort((left, right) => left.title.localeCompare(right.title, "zh-CN"))) {
  //   const siblings = notesByFolder.get(entry.folder) ?? [];
  //   siblings.push(entry);
  //   notesByFolder.set(entry.folder, siblings);
  // }
  // 2026-12-13：目录树按直接父级分组，同名子文件夹用完整路径区分。
  const { foldersByParent, notesByFolder } = indexCourseNoteTree(folders, notes);
  const rootNotes = notesByFolder.get(null) ?? [];
  const selected = notes.find((entry) => entry.id === selectedId) ?? rootNotes[0];
  const id = selected?.id ?? "";
  const note = useQuery({ queryKey: noteKey(id), queryFn: () => desktop.readCourseNote(id), enabled: enabled && Boolean(id) });

  // 2026-12-08：限制助手和编辑器同时写入同一篇文档。
  const draftId = draft?.id;
  useLayoutEffect(() => {
    if (!draftId) return;
    const key = courseNoteDraftKey(draftId);
    cache.setQueryData(key, true);
    return () => cache.removeQueries({ queryKey: key, exact: true });
  }, [cache, draftId]);
  const assistantWriting = useIsMutating({
    mutationKey: assistantAppendKey,
    predicate: (mutation) => (mutation.state.variables as { noteId?: string } | undefined)?.noteId === id,
  }) > 0;

  // 2026-12-07：文档改名和移动共用路径更新，保留打开的正文和未保存草稿。
  function updateNotePath(previous: string, entry: CourseNoteTreeEntry) {
    const document = cache.getQueryData<CourseNote>(noteKey(previous));
    if (document) cache.setQueryData(noteKey(entry.id), document);
    cache.setQueryData<CourseNoteIndex>(notesKey, (index) => index && {
      ...index, notes: index.notes.map((item) => item.id === previous ? entry : item),
    });
    if (previous !== entry.id) cache.removeQueries({ queryKey: noteKey(previous), exact: true });
    setSelectedId((current) => (current ?? id) === previous ? entry.id : current);
    setDraft((current) => current?.id === previous ? { ...current, id: entry.id } : current);
  }

  // 2026-12-13：新建或移动到子文件夹后同时展开其祖先。
  function revealFolder(folder: string | null) {
    setExpanded((current) => [...new Set([...current, ...courseNoteAncestors(folder)])]);
  }

  const create = useMutation({
    mutationFn: desktop.createCourseNote,
    onSuccess: async (entry) => {
      // 2026-11-21：窗口恢复焦点可能同时刷新列表，按文件名合并新笔记。
      // cache.setQueryData<CourseNoteEntry[]>(notesKey, (items) => [...(items ?? []).filter((item) => item.id !== entry.id), entry]);
      // 2026-12-07：新建子文档后展开父文件夹，立即打开文档。
      cache.setQueryData<CourseNoteIndex>(notesKey, (index) => ({
        folders: index?.folders ?? [],
        notes: [...(index?.notes ?? []).filter((item) => item.id !== entry.id), entry],
      }));
      const folder = entry.folder;
      // if (folder !== null) setExpanded((current) => current.includes(folder) ? current : [...current, folder]);
      revealFolder(folder);
      setSelectedId(entry.id);
      // 2026-12-08：新建文档后返回正文区。
      // setShowHistory(false);
      // setCreating(false);
      // 2026-12-07：完成后清除创建位置。
      setCreating(undefined);
      setTitle("");
      // setNotice("");
      await cache.invalidateQueries({ queryKey: notesKey });
    },
  });
  const save = useMutation({
    mutationFn: (entry: Draft) => desktop.saveCourseNote(entry.id, entry.content, entry.revision),
    onSuccess: (value, entry) => {
      cache.setQueryData(noteKey(entry.id), value);
      setDraft(undefined);
      // setNotice("已保存。");
    },
  });
  const remove = useMutation({
    mutationFn: desktop.deleteCourseNote,
    onSuccess: async (_, deletedId) => {
      // cache.setQueryData<CourseNoteEntry[]>(notesKey, (items) => items?.filter((entry) => entry.id !== deletedId));
      // 2026-12-07：删除文档时保留其文件夹节点。
      cache.setQueryData<CourseNoteIndex>(notesKey, (index) => index && {
        ...index, notes: index.notes.filter((entry) => entry.id !== deletedId),
      });
      cache.removeQueries({ queryKey: noteKey(deletedId), exact: true });
      setSelectedId((current) => current === deletedId ? undefined : current);
      setDraft((current) => current?.id === deletedId ? undefined : current);
      // setNotice("已删除。");
      await cache.invalidateQueries({ queryKey: notesKey });
    },
  });
  // 2026-12-02：重命名只改文件名，正文与修订指纹保持不变。
  const rename = useMutation({
    // mutationFn: ({ id: noteId, title: next }: { id: string; title: string }) => desktop.renameCourseNote(noteId, next),
    // 2026-12-13：改变文件路径前先保存侧栏留下的编辑。
    mutationFn: async ({ id: noteId, title: next }: { id: string; title: string }) => {
      await flushNote(cache, noteId);
      return desktop.renameCourseNote(noteId, next);
    },
    onSuccess: async (entry, { id: previous }) => {
      // cache.setQueryData<CourseNoteEntry[]>(notesKey, (items) => items?.map((item) => item.id === previous ? entry : item));
      // 2026-12-07：重命名后用新路径刷新当前文档，包括自动选中的根层文档。
      // cache.setQueryData<CourseNoteIndex>(notesKey, (index) => index && {
      //   ...index, notes: index.notes.map((item) => item.id === previous ? entry : item),
      // });
      // cache.removeQueries({ queryKey: noteKey(previous), exact: true });
      // setSelectedId((current) => current === previous ? entry.id : current);
      // 2026-12-07：保留对重命名项的选择。
      // if (id === previous) setSelectedId(entry.id);
      // setDraft((current) => current?.id === previous ? { ...current, id: entry.id } : current);
      // setNotice("已重命名。");
      // 2026-12-07：改名和拖拽移动使用相同的文档路径更新。
      updateNotePath(previous, entry);
      await cache.invalidateQueries({ queryKey: notesKey });
    },
  });
  // 2026-12-07：移动成功后展开目标文件夹，列表位置即为成功反馈。
  const move = useMutation({
    // mutationFn: desktop.moveCourseNote,
    // 2026-12-13：移动到子目录前等正在保存的笔记完成。
    mutationFn: async (target: Parameters<typeof desktop.moveCourseNote>[0]) => {
      await flushNote(cache, target.id);
      return desktop.moveCourseNote(target);
    },
    onSuccess: async (entry, { id: previous, folder }) => {
      updateNotePath(previous, entry);
      // setExpanded((current) => current.includes(folder) ? current : [...current, folder]);
      revealFolder(folder);
      await cache.invalidateQueries({ queryKey: notesKey });
    },
  });
  // 2026-12-07：在前端同步文件夹的创建、改名与删除结果。
  const createFolder = useMutation({
    // mutationFn: desktop.createCourseNoteFolder,
    // 2026-12-13：创建时把父目录交给本机命令校验。
    mutationFn: ({ name, parent }: { name: string; parent: string | null }) => desktop.createCourseNoteFolder(name, parent),
    onSuccess: async (folder) => {
      cache.setQueryData<CourseNoteIndex>(notesKey, (index) => ({
        folders: [...new Set([...(index?.folders ?? []), folder])], notes: index?.notes ?? [],
      }));
      // 2026-12-13：立即显示新创建的子目录。
      revealFolder(folder);
      setCreating(undefined);
      setTitle("");
      // setNotice("已创建文件夹。");
      await cache.invalidateQueries({ queryKey: notesKey });
    },
  });
  const renameFolder = useMutation({
    // mutationFn: desktop.renameCourseNoteFolder,
    // 2026-12-13：改名影响整棵子树，先处理其中尚未完成的自动保存。
    mutationFn: async (target: Parameters<typeof desktop.renameCourseNoteFolder>[0]) => {
      const descendants = notes.filter((entry) => entry.id.startsWith(`${target.folder}/`));
      await Promise.all(descendants.map((entry) => flushNote(cache, entry.id)));
      return desktop.renameCourseNoteFolder(target);
    },
    onSuccess: async (name, { folder }) => {
      // const nextId = (previous: string) => previous.startsWith(`${folder}/`) ? `${name}${previous.slice(folder.length)}` : previous;
      // 2026-12-13：同步更新目录内所有后代的选择、展开状态及正文缓存。
      const nextId = (previous: string) => previous === folder || previous.startsWith(`${folder}/`)
        ? `${name}${previous.slice(folder.length)}` : previous;
      const index = cache.getQueryData<CourseNoteIndex>(notesKey);
      for (const entry of index?.notes ?? []) {
        // if (entry.folder !== folder) continue;
        if (entry.id === nextId(entry.id)) continue;
        const document = cache.getQueryData<CourseNote>(noteKey(entry.id));
        if (document) cache.setQueryData(noteKey(nextId(entry.id)), document);
        cache.removeQueries({ queryKey: noteKey(entry.id), exact: true });
      }
      cache.setQueryData<CourseNoteIndex>(notesKey, (current) => current && ({
        // folders: current.folders.map((entry) => entry === folder ? name : entry),
        // notes: current.notes.map((entry) => entry.folder === folder ? { ...entry, id: nextId(entry.id), folder: name } : entry),
        folders: current.folders.map(nextId),
        notes: current.notes.map((entry) => entry.folder && entry.id !== nextId(entry.id)
          ? { ...entry, id: nextId(entry.id), folder: nextId(entry.folder) } : entry),
      }));
      setSelectedId((current) => current && nextId(current));
      setDraft((current) => current && { ...current, id: nextId(current.id) });
      // setExpanded((current) => current.map((entry) => entry === folder ? name : entry));
      // setCreating((current) => current?.kind === "note" && current.folder === folder ? { ...current, folder: name } : current);
      setExpanded((current) => current.map(nextId));
      setCreating((current) => current?.folder ? { ...current, folder: nextId(current.folder) } : current);
      // setNotice("已重命名文件夹。");
      await cache.invalidateQueries({ queryKey: notesKey });
    },
  });
  const removeFolder = useMutation({
    mutationFn: desktop.deleteCourseNoteFolder,
    onSuccess: async (_, folder) => {
      cache.setQueryData<CourseNoteIndex>(notesKey, (index) => index && {
        folders: index.folders.filter((entry) => entry !== folder),
        notes: index.notes.filter((entry) => entry.folder !== folder),
      });
      setExpanded((current) => current.filter((entry) => entry !== folder));
      // setCreating((current) => current?.kind === "note" && current.folder === folder ? undefined : current);
      setCreating((current) => current?.folder === folder ? undefined : current);
      // setNotice("已删除文件夹。");
      await cache.invalidateQueries({ queryKey: notesKey });
    },
  });
  // const error = list.error || note.error || create.error || save.error || remove.error || rename.error;
  // const busy = create.isPending || save.isPending || remove.isPending || rename.isPending;
  // 2026-12-07：文件夹与文档操作共用错误提示和写入状态。
  // const mutations = [create, save, remove, rename, createFolder, renameFolder, removeFolder];
  // const error = list.error || note.error || mutations.find((mutation) => mutation.error)?.error;
  // 2026-12-07：移动失败和非空目录错误共用原有错误栏。
  const mutations = [create, save, remove, rename, move, createFolder, renameFolder, removeFolder];
  const error = folderError || list.error || note.error || mutations.find((mutation) => mutation.error)?.error;
  const busy = mutations.some((mutation) => mutation.isPending);
  const currentDraft = draft?.id === id ? draft : undefined;
  // 2026-12-19：已发起的写入等待结果，未发起的草稿只在明确要求时保存。
  const leave = useWorkspaceLeave();
  const dirty = !!draft && draft.content !== draft.original;
  const unsaved = dirty && draft ? { label: "备忘录有未保存的修改", save: () => save.mutateAsync(draft) } : undefined;
  useWorkspaceDraft(save.isPending ? undefined : unsaved);
  // 2026-12-14：保留文件中的关联头，显示、编辑和附带给助手时使用实际正文。
  const markdown = readPracticeNote(currentDraft?.content ?? note.data?.content ?? "");
  // 2026-12-08：按发送时的编辑状态提供已打开文档内容。
  useAssistantPageContext(selected ? "备忘录" : undefined, () => selected && ({
    module: "notes", title: selected.title,
    data: {
      folder: selected.folder, draft: Boolean(currentDraft),
      // markdown: assistantText(currentDraft?.content ?? note.data?.content, 14000),
      markdown: assistantText(markdown.text, 14000),
    },
  }));

  // function discardDraft() {
  //   if (currentDraft && currentDraft.content !== note.data?.content && !window.confirm("放弃未保存的编辑？")) return false;
  // 2026-12-19：等待面板中明确选择后才改变选中文档。
  async function discardDraft() {
    if (busy || (unsaved && !await leave([unsaved]))) return false;
    setDraft(undefined);
    save.reset();
    // setNotice("");
    return true;
  }

  // 2026-12-07：开始新的操作时清理之前的写入提示。
  function resetActions() {
    mutations.forEach((mutation) => mutation.reset());
    // setNotice("");
    // 2026-12-07：开始下一次操作时清除前一次的目录校验错误。
    setFolderError("");
  }

  // 2026-12-07：创建文档会打开该文档，创建文件夹时允许继续编辑当前正文。
  // function beginCreate(target: CreateTarget) {
  //   if (target.kind === "note" && !discardDraft()) return;
  async function beginCreate(target: CreateTarget) {
    if (target.kind === "note" && !await discardDraft()) return;
    resetActions();
    setTitle("");
    setCreating(target);
  }

  // 2026-12-07：指针捕获后用实际坐标识别文件夹，松手时重新确认目标。
  function folderUnderPointer(event: PointerEvent, entry: CourseNoteTreeEntry) {
    const folder = document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-note-drop-folder]")?.dataset.noteDropFolder;
    return folder === entry.folder ? undefined : folder;
  }

  // 2026-12-07：松手、取消和失去指针捕获时清除拖拽状态。
  function endDrag() {
    drag.current = undefined;
    setDropFolder(undefined);
  }

  // 2026-12-07：根层与第二层共用文档行，可用鼠标把文档拖入另一文件夹。
  function renderNote(entry: CourseNoteTreeEntry) {
    const canDrag = folders.length > (entry.folder === null ? 0 : 1);
    // <button className="note-tree-label note-tree-document" type="button" aria-pressed={entry.id === id}
    //   title={entry.title} disabled={busy} onClick={() => {
    // 2026-12-07：文档行保留点击打开，按下后也可拖拽。
    return <li key={entry.id} className="note-tree-row">
      {/* <button className="note-tree-label note-tree-document" type="button" aria-pressed={entry.id === id} */}
      {/* 2026-12-08：显示会话列表时取消文档行的当前状态。 */}
      {/* <button className="note-tree-label note-tree-document" type="button" aria-pressed={!showHistory && entry.id === id} */}
      {/* 2026-12-08：会话独立后，备忘录树直接显示选中文档。 */}
      <button className="note-tree-label note-tree-document" type="button" aria-pressed={entry.id === id}
        title={entry.title} disabled={busy} data-note-draggable={canDrag || undefined}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          suppressDragClick.current = false;
          if (!canDrag || event.pointerType !== "mouse") return;
          drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={(event) => {
          const active = drag.current;
          if (active?.pointerId !== event.pointerId) return;
          if (!active.moved && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 5) return;
          active.moved = true;
          setDropFolder(folderUnderPointer(event, entry));
        }} onPointerUp={(event) => {
          const active = drag.current;
          if (active?.pointerId !== event.pointerId) return;
          const folder = active.moved ? folderUnderPointer(event, entry) : undefined;
          suppressDragClick.current = active.moved;
          endDrag();
          if (folder === undefined || busy) return;
          resetActions();
          move.mutate({ id: entry.id, folder });
        }} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onClick={async (event) => {
          // 2026-12-07：鼠标拖拽结束时不把松手合成的点击当成打开文档。
          if (event.detail > 0 && suppressDragClick.current) {
            suppressDragClick.current = false;
            return;
          }
          // if (entry.id !== id && discardDraft()) setSelectedId(entry.id);
          // 2026-12-08：点击文档恢复正文，切换文档时沿用草稿处理。
          // if (entry.id !== id && !discardDraft()) return;
          if (entry.id !== id && !await discardDraft()) return;
          setSelectedId(entry.id);
          // setShowHistory(false);
        }}><span>{entry.title}</span></button>
      <ListItemMenu listSelector=".course-notes-items" title={entry.title} busy={busy} onRename={() => {
        const next = window.prompt("重命名文档", entry.title)?.trim();
        if (!next || next === entry.title) return;
        resetActions();
        rename.mutate({ id: entry.id, title: next });
      }} onDelete={() => {
        // 2026-12-19：正在编辑的文档不允许从菜单直接删除。
        if (draft?.id === entry.id) { setFolderError("请先保存或取消当前编辑，再删除文档。"); return; }
        if (!window.confirm(`删除文档「${entry.title}」及其 Markdown 文件？`)) return;
        resetActions();
        remove.mutate(entry.id);
      }} />
    </li>;
  }

  return <div className="course-notes">
    {!enabled && <p className="notice course-notes-status">请在桌面应用中使用备忘录。</p>}
    {error && <p className="notice danger course-notes-status" role="alert">{errorText(error)}</p>}
    {/* {notice && <p className="notice course-notes-status" role="status">{notice}</p>} */}
    {/* 2026-12-07：成功操作直接反映在列表或编辑器中，顶部保留错误提示。 */}
    <div className="course-notes-layout">
      <section className="card course-notes-sidebar" aria-label="备忘录列表">
        {/* 2026-12-08：备忘录页内的历史入口位于文档树上方。 */}
        {/* {enabled && <button className="note-tree-label assistant-history-entry" type="button" aria-pressed={showHistory}
          onClick={() => setShowHistory((current) => !current)}>AI 会话</button>} */}
        {enabled && list.isLoading && <p className="muted" role="status">正在读取笔记…</p>}
        {
          // {enabled && list.data?.length === 0 && <p className="muted">暂无笔记。</p>}
          // <ul className="course-notes-items" onScroll={(event) => {
          // event.currentTarget.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((menu) => { menu.open = false; });
          // }}>
          // {list.data?.map((entry) => <li key={entry.id} className="vocabulary-list-entry">
          // <button className="vocabulary-list-select" type="button" aria-pressed={entry.id === id} disabled={busy} onClick={() => {
          // if (entry.id === id || !discardDraft()) return;
          // setSelectedId(entry.id);
          // }}>{entry.title}</button>
          // <details className="vocabulary-word-menu" onToggle={(event) => placeListMenu(event.currentTarget, ".course-notes-items")}
          // onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
          // onKeyDown={(event) => {
          // if (event.key !== "Escape" || !event.currentTarget.open) return;
          // event.currentTarget.open = false;
          // event.currentTarget.querySelector("summary")?.focus({ preventScroll: true });
          // }}>
          // <summary aria-label={`${entry.title} 的操作`}><MoreHorizontal size={16} aria-hidden="true" /></summary>
          // <div className="vocabulary-word-menu-pop">
          // <button type="button" disabled={busy} onClick={(event) => {
          // const menu = event.currentTarget.closest("details");
          // if (menu) menu.open = false;
          // const next = window.prompt("重命名笔记", entry.title)?.trim();
          // if (!next || next === entry.title) return;
          // save.reset();
          // remove.reset();
          // setNotice("");
          // rename.mutate({ id: entry.id, title: next });
          // }}><Pencil size={14} aria-hidden="true" />重命名</button>
          // <button type="button" disabled={busy} onClick={(event) => {
          // const menu = event.currentTarget.closest("details");
          // if (menu) menu.open = false;
          // if (window.confirm(`删除笔记「${entry.title}」及其 Markdown 文件？`)) {
          // save.reset();
          // setNotice("");
          // remove.mutate(entry.id);
          // }
          // }}><Trash2 size={14} aria-hidden="true" />删除笔记</button>
          // </div>
          // </details>
          // </li>)}
          // {/* 2026-12-02：新增笔记作为列表最后一项，只显示 + 图标。 */}
          // <li className="course-note-add-row">
          // {creating ? <form className="course-note-create" onSubmit={(event) => { event.preventDefault(); create.mutate(title); }}>
          // <input aria-label="笔记标题" placeholder="笔记标题" value={title} required maxLength={120}
          // disabled={busy} onChange={(event) => setTitle(event.currentTarget.value)} />
          // <div className="table-actions">
          // <button className="button primary" type="submit" disabled={busy}>创建</button>
          // <button className="button secondary" type="button" disabled={busy} onClick={() => { setCreating(false); create.reset(); }}>取消</button>
          // </div>
          // </form> : <button className="course-note-add" type="button" aria-label="新增笔记" title="新增笔记"
          // disabled={!enabled || busy} onClick={() => {
          // if (!discardDraft()) return;
          // create.reset();
          // remove.reset();
          // rename.reset();
          // setCreating(true);
          // }}><Plus size={18} strokeWidth={2} aria-hidden="true" /></button>}
          // </li>
          // </ul>
        }
        {/* 2026-12-07：工具栏固定，文档树单独滚动。 */}
        <div className="note-tree-toolbar" role="group" aria-label="备忘录操作">
          <button type="button" title="新建文档" aria-label="新建文档" disabled={!enabled || busy}
            onClick={() => beginCreate({ kind: "note", folder: null })}><FilePlus2 size={17} aria-hidden="true" /></button>
          <button type="button" title="新建文件夹" aria-label="新建文件夹" disabled={!enabled || busy}
            // onClick={() => beginCreate({ kind: "folder" })}><FolderPlus size={17} aria-hidden="true" /></button>
            onClick={() => beginCreate({ kind: "folder", folder: null })}><FolderPlus size={17} aria-hidden="true" /></button>
          <button type="button" title="全部折叠" aria-label="全部折叠" disabled={expanded.length === 0}
            onClick={() => setExpanded([])}><ChevronsDownUp size={17} aria-hidden="true" /></button>
        </div>
        {creating && <form className="course-note-create" onSubmit={(event) => {
          event.preventDefault();
          // if (creating.kind === "folder") createFolder.mutate(title);
          // 2026-12-13：新建子文件夹与新建顶层文件夹沿用同一表单。
          if (creating.kind === "folder") createFolder.mutate({ name: title, parent: creating.folder });
          else create.mutate({ title, folder: creating.folder });
        }}>
          {/* <label htmlFor="course-note-title">{creating.kind === "folder" ? "新建文件夹" : creating.folder
            ? `在「${creating.folder}」新建文档` : "在根层新建文档"}</label> */}
          {/* 2026-12-13：创建前清楚显示具体的父目录。 */}
          <label htmlFor="course-note-title">{creating.folder
            ? `在「${creating.folder}」新建${creating.kind === "folder" ? "文件夹" : "文档"}`
            : creating.kind === "folder" ? "新建文件夹" : "在根层新建文档"}</label>
          <input id="course-note-title" placeholder={creating.kind === "folder" ? "文件夹名称" : "文档标题"}
            value={title} required maxLength={120} autoFocus disabled={busy} onChange={(event) => setTitle(event.currentTarget.value)} />
          <div className="table-actions">
            <button className="button primary" type="submit" disabled={busy}>创建</button>
            <button className="button secondary" type="button" disabled={busy} onClick={() => {
              setCreating(undefined);
              resetActions();
            }}>取消</button>
          </div>
        </form>}
        {enabled && list.data && folders.length === 0 && rootNotes.length === 0 && <p className="muted">暂无文档。</p>}
        <ul className="course-notes-items" onScroll={(event) => {
          event.currentTarget.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((menu) => { menu.open = false; });
        }}>
          {/* {folders.map((folder) => { ... })} */}
          {/* 2026-12-13：分层显示文件夹，文件夹行仍可接收从任意已有目录拖来的文档。 */}
          {(foldersByParent.get(null) ?? []).map(function renderFolder(folder): ReactNode {
            const open = expanded.includes(folder);
            const documents = notesByFolder.get(folder) ?? [];
            const children = foldersByParent.get(folder) ?? [];
            const label = courseNoteFolderName(folder);
            return <li key={folder}>
              {/* <div className="note-tree-row"> */}
              {/* 2026-12-07：整个文件夹行是拖放目标，悬停时高亮。 */}
              <div className="note-tree-row" data-note-drop-folder={folder} data-drop-active={dropFolder === folder || undefined}>
                <button className="note-tree-label note-tree-folder" type="button" aria-expanded={open} title={folder}
                  onClick={() => setExpanded((current) => open ? current.filter((entry) => entry !== folder) : [...current, folder])}>
                  {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                  {/* <span>{folder}</span> */}
                  <span>{label}</span>
                </button>
                <ListItemMenu listSelector=".course-notes-items" title={folder} busy={busy} onCreate={() => beginCreate({ kind: "note", folder })}
                  onCreateFolder={() => beginCreate({ kind: "folder", folder })}
                  onRename={() => {
                    // const name = window.prompt("重命名文件夹", folder)?.trim();
                    // if (!name || name === folder) return;
                    const name = window.prompt("重命名文件夹", label)?.trim();
                    if (!name || name === label) return;
                    resetActions();
                    renameFolder.mutate({ folder, name });
                  }}
                  onDelete={() => {
                    resetActions();
                    // if (documents.length > 0) {
                    // 2026-12-13：含子目录的文件夹仍属于非空目录。
                    if (documents.length > 0 || children.length > 0) {
                      // setNotice("文件夹还有文档，只能删除空文件夹。");
                      // 2026-12-07：非空文件夹仍提示删除失败的原因。
                      // setFolderError("文件夹还有文档，只能删除空文件夹。");
                      setFolderError("文件夹还有内容，只能删除空文件夹。");
                      return;
                    }
                    if (window.confirm(`删除空文件夹「${folder}」？`)) removeFolder.mutate(folder);
                  }} />
              </div>
              {open && <ul className="note-tree-children">
                {/* {documents.length > 0 ? documents.map(renderNote) : <li className="note-tree-empty">空文件夹</li>} */}
                {children.map(renderFolder)}
                {documents.map(renderNote)}
                {!children.length && !documents.length && <li className="note-tree-empty">空文件夹</li>}
              </ul>}
            </li>;
          })}
          {rootNotes.map(renderNote)}
        </ul>
      </section>
      {/* <section className="card course-note-detail" aria-label="笔记内容"> */}
      {/* 2026-12-08：右侧内容区按实际页面提供无障碍名称。 */}
      {/* <section className="card course-note-detail" aria-label={showHistory ? "AI 会话" : "笔记内容"}> */}
      {/* 2026-12-08：备忘录正文区恢复独立的文档浏览和编辑。 */}
      <section className="card course-note-detail" aria-label="笔记内容">
        {/* {selected ? <> */}
        {/* 2026-12-08：历史列表与文档详情共用备忘录内容区。 */}
        {/* {showHistory ? <AssistantHistory /> : selected ? <> */}
        {selected ? <>
          <header className="section-heading">
            <h2>{selected.title}</h2>
            <div className="table-actions">
              {/* 2026-12-19：手动保存后编辑器会关闭，在原操作区显示本篇的保存结果。 */}
              {!currentDraft && save.isSuccess && save.variables.id === id && <span className="muted" role="status">已保存</span>}
              {currentDraft ? <>
                <span className="muted" role="status">{saveStatus(dirty, save.isPending, save.isError)}</span>
                <button className="button secondary" type="button" disabled={busy} onClick={discardDraft}>取消</button>
                {/* <button className="button primary" type="button" disabled={busy} onClick={() => { setNotice(""); save.mutate(currentDraft); }}>保存</button> */}
                {/* 2026-12-07：保存后返回正文预览即可，无需成功提示。 */}
                {/* <button className="button primary" type="button" disabled={busy} onClick={() => { resetActions(); save.mutate(currentDraft); }}>保存</button> */}
                <button className="button primary" type="button" disabled={busy} onClick={() => {
                  resetActions();
                  void trackWorkspaceWrite(save.mutateAsync(currentDraft)).catch(() => {});
                }}>保存</button>
              {/* </> : <button className="button secondary" type="button" disabled={busy || !note.data} onClick={() => { */}
              {/* 2026-12-08：对同一文档的追加结束后才能进入编辑。 */}
              </> : <button className="button secondary" type="button" disabled={busy || assistantWriting || !note.data} onClick={() => {
                // if (note.data) { setNotice(""); setDraft({ ...note.data, id }); }
                // 2026-12-07：开始编辑时清除旧操作错误。
                // if (note.data) { resetActions(); setDraft({ ...note.data, id }); }
                if (note.data) { resetActions(); setDraft({ ...note.data, id, original: note.data.content }); }
              }}>编辑</button>}
            </div>
          </header>
          {/* {currentDraft ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文" value={currentDraft.content} disabled={busy}
            onChange={(event) => setDraft({ ...currentDraft, content: event.currentTarget.value })} /> : null} */}
          {/* 2026-12-14：即使全选替换正文，也保留文档原有的题目关联。 */}
          {currentDraft ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文" value={markdown.text} disabled={busy}
            onChange={(event) => setDraft({ ...currentDraft, content: replacePracticeNoteBody(markdown.header, event.currentTarget.value) })} />
            : note.isLoading ? <p className="muted" role="status">正在读取正文…</p>
              // : note.data?.content.trim() ? <NoteMarkdown content={note.data.content} />
              // 2026-12-14：仅有关联标记的文档显示空正文提示。
              : markdown.text.trim() && note.data ? <NoteMarkdown content={note.data.content} />
                : note.data && <p className="muted">暂无内容。</p>}
        </> : <p className="muted">请选择笔记。</p>}
      </section>
    </div>
  </div>;
}
