// 2027-01-11?????????????????????
// 2026-12-10：写作右栏直接浏览、创建及编辑备忘录「做题笔记」中的 Markdown 文件。
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// import { FileText, Plus } from "lucide-react";
// 2026-12-12：听力、写作和口语复用相同的侧栏笔记入口。
// import { FileText, NotebookPen, Plus } from "lucide-react";
// 2026-12-13：选择器用文件夹图标区分子目录和文档。
import { FileText, Folder, NotebookPen, Plus } from "lucide-react";
// import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
// 2026-12-14：输入框同步订阅当前笔记草稿，保持原生光标位置。
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  // assistantAppendKey, courseNoteDraftKey, courseNoteKey, courseNotesKey, desktop, errorText,
  // 2026-12-12：统一控制桌面 Markdown 笔记入口的可用状态。
  assistantAppendKey, courseNoteDraftKey, courseNoteKey, courseNotesKey, desktop, desktopAvailable, errorText,
  type CourseNote, type CourseNoteIndex, type CourseNoteTreeEntry,
} from "../../services/desktop";
// import { trackWorkspaceWrite } from "../../services/workspaceWrites";
// 2026-12-13：关窗与工作区操作也等待侧栏的最新笔记。
import { registerWorkspaceWriter, trackWorkspaceWrite } from "../../services/workspaceWrites";
// 2026-12-19：侧栏继续自动保存，失败后放弃草稿必须明确确认。
import { saveStatus, useWorkspaceLeave } from "../../components/WorkspaceGuard";
import { NoteMarkdown } from "../../components/NoteMarkdown";
// 2026-12-13：题目关联由用户在笔记侧栏主动添加。
// import { linkPracticeNote, practiceReference, readPracticeNote } from "../../domain/practiceNote";
// 2026-12-14：侧栏与备忘录共用保留关联的正文更新逻辑。
// import { linkPracticeNote, practiceReference, readPracticeNote, replacePracticeNoteBody } from "../../domain/practiceNote";
// 2026-12-14：题目关联可以由用户在同一处添加或取消。
import { linkPracticeNote, practiceReference, readPracticeNote, replacePracticeNoteBody, unlinkPracticeNote } from "../../domain/practiceNote";
import type { AssistantAttempt } from "../../services/assistantContext";
// 2026-12-13：侧栏笔记选择器按相对路径浏览子文件夹。
import { courseNoteFolderName, courseNoteParent, indexCourseNoteTree } from "../../domain/courseNoteTree";

// const folder = "做题笔记";
type NoteDraft = CourseNote & { id: string; originalContent: string };

// 2026-12-13：草稿在侧栏卸载后仍可写入。同一文档共用写入队列与最新修订号。
// type PendingNote = NoteDraft & { error?: string };
// 2026-12-13：写入状态随文档保存，跨页重新打开时仍可看到保存进度。
type PendingNote = NoteDraft & { error?: string; saving?: boolean };
const noteBufferKey = (id: string) => ["practice-note-autosave", id] as const;
const noteWrites = new Map<string, Promise<void>>();
const noteWriters = new Map<string, () => void>();

function clearNoteWriter(cache: ReturnType<typeof useQueryClient>, id: string) {
  noteWriters.get(id)?.();
  noteWriters.delete(id);
  cache.removeQueries({ queryKey: courseNoteDraftKey(id), exact: true });
}

// function flushNote(cache: ReturnType<typeof useQueryClient>, id: string): Promise<void> {
// 2026-12-13：备忘录移动或重命名文档前可以提交仍在自动保存队列里的正文。
export function flushNote(cache: ReturnType<typeof useQueryClient>, id: string): Promise<void> {
  const running = noteWrites.get(id);
  if (running) return running;
  const key = noteBufferKey(id);
  const draft = cache.getQueryData<PendingNote | null>(key);
  if (!draft) return Promise.resolve();
  const write = (async () => {
    // let pending = draft;
    // 2026-12-13：写入开始时更新文档自身状态。
    let pending: PendingNote = { ...draft, saving: true, error: undefined };
    cache.setQueryData(key, pending);
    for (;;) {
      try {
        const saved = pending.content === pending.originalContent ? pending
          : await desktop.saveCourseNote(id, pending.content, pending.revision);
        const noteKey = courseNoteKey(id);
        await cache.cancelQueries({ queryKey: noteKey, exact: true });
        // cache.setQueryData<CourseNote>(noteKey, saved);
        // 2026-12-13：正文缓存只保存磁盘内容和修订号，草稿状态留在写入队列。
        cache.setQueryData<CourseNote>(noteKey, { content: saved.content, revision: saved.revision });
        const latest = cache.getQueryData<PendingNote | null>(key);
        if (!latest || latest.content === saved.content) {
          cache.setQueryData(key, null);
          return;
        }
        // pending = { ...saved, id, originalContent: saved.content, content: latest.content };
        pending = { ...saved, id, originalContent: saved.content, content: latest.content, saving: true };
        cache.setQueryData(key, pending);
      } catch (error) {
        const latest = cache.getQueryData<PendingNote | null>(key) ?? pending;
        // cache.setQueryData(key, { ...latest, error: errorText(error) });
        cache.setQueryData(key, { ...latest, saving: false, error: errorText(error) });
        throw error;
      }
    }
  })().finally(() => {
    noteWrites.delete(id);
    // if (!cache.getQueryData(key)) cache.removeQueries({ queryKey: courseNoteDraftKey(id), exact: true });
    if (!cache.getQueryData(key)) clearNoteWriter(cache, id);
  });
  noteWrites.set(id, write);
  return trackWorkspaceWrite(write);
}

export function useNoteEditor() {
  const leave = useWorkspaceLeave();
  const cache = useQueryClient();
  const [selected, setSelected] = useState<CourseNoteTreeEntry>();
  // const [draft, setDraft] = useState<NoteDraft>();
  // 2026-12-13：编辑状态属于侧栏，尚未落盘的内容按文档保留。
  const [editing, setEditing] = useState(false);
  // const [saving, setSaving] = useState(false);
  const id = selected?.id ?? "";
  const note = useQuery({ queryKey: courseNoteKey(id), queryFn: () => desktop.readCourseNote(id), enabled: Boolean(id) });
  // const draftId = draft?.id;
  // const buffer = useQuery({ queryKey: noteBufferKey(id), queryFn: (): PendingNote | null => null, enabled: false, gcTime: Infinity });
  // const pending = buffer.data;
  // const draft = pending ?? (editing && note.data ? { ...note.data, id, originalContent: note.data.content } : undefined);
  // 2026-12-14：保持草稿跨页缓存，输入值直接读取同步快照，避免批处理通知回填旧文本。
  useQuery({ queryKey: noteBufferKey(id), queryFn: (): PendingNote | null => null,
    enabled: false, gcTime: Infinity, notifyOnChangeProps: [] });
  const subscribeToNote = useCallback((notify: () => void) => {
    const [bufferScope] = noteBufferKey(id);
    const [noteScope] = courseNoteKey(id);
    return cache.getQueryCache().subscribe(({ query }) => {
      const [scope, noteId] = query.queryKey;
      if (noteId === id && (scope === bufferScope || scope === noteScope)) notify();
    });
  }, [cache, id]);
  const readSnapshot = (): CourseNote | PendingNote | undefined =>
    cache.getQueryData<PendingNote | null>(noteBufferKey(id)) ?? cache.getQueryData<CourseNote>(courseNoteKey(id));
  const snapshot = useSyncExternalStore(subscribeToNote, readSnapshot, readSnapshot);
  const pending = snapshot && "id" in snapshot ? snapshot : undefined;
  // 2026-12-14：保存清空草稿时回读刚写入的正文，编辑框不会退回到上一次内容。
  const draft = pending ?? (editing && snapshot ? { ...snapshot, id, originalContent: snapshot.content } : undefined);

  /*
  // 2026-12-10：沿用备忘录的编辑占用标记与文件修订号，避免同时写入同一篇笔记。
  useLayoutEffect(() => {
    if (!draftId) return;
    const key = courseNoteDraftKey(draftId);
    cache.setQueryData(key, true);
    return () => cache.removeQueries({ queryKey: key, exact: true });
  }, [cache, draftId]);
  */
  const assistantWriting = useIsMutating({ mutationKey: assistantAppendKey,
    predicate: (mutation) => (mutation.state.variables as { noteId?: string } | undefined)?.noteId === id,
  }) > 0;
  /* const save = useMutation({
    mutationFn: (value: NoteDraft) => trackWorkspaceWrite(desktop.saveCourseNote(value.id, value.content, value.revision)),
    onSuccess: async (value, saved) => {
      const key = courseNoteKey(saved.id);
      await cache.cancelQueries({ queryKey: key, exact: true });
      cache.setQueryData(key, value);
      setDraft((current) => current === saved ? undefined : current);
    },
  });

  function canSwitch(nextId?: string) {
    return !save.isPending && (nextId === id || !draft || draft.content === draft.originalContent ||
      window.confirm("放弃这篇笔记未保存的修改？"));
  }

  function open(entry: CourseNoteTreeEntry) {
    if (entry.id !== id) {
      setDraft(undefined);
      save.reset();
    }
    setSelected(entry);
  }

  function edit() {
    if (!note.data || assistantWriting) return;
    save.reset();
    setDraft({ ...note.data, id, originalContent: note.data.content });
  }

  function cancel() {
    if (!canSwitch()) return;
    setDraft(undefined);
    save.reset();
    void note.refetch();
  }

  return { selected, note, draft, setDraft, save, assistantWriting, canSwitch, open, edit, cancel };
  */
  // 2026-12-13：停笔自动保存，离页时立即提交。失败保留草稿，重新打开文档可继续编辑或重试。
  useLayoutEffect(() => {
    if (!id) return;
    // const unregister = registerWorkspaceWriter(() => flushNote(cache, id));
    return () => {
      // unregister();
      // 2026-12-13：离页失败的草稿仍由工作区写入队列管理。
      void flushNote(cache, id).catch(() => {});
    };
  }, [cache, id]);

  useEffect(() => {
    if (!pending || pending.error || assistantWriting || noteWrites.has(id)) return;
    const timer = window.setTimeout(() => {
      // setSaving(true);
      // void flushNote(cache, id).catch(() => {}).finally(() => setSaving(false));
      // 2026-12-13：从当前文档草稿读取保存状态。
      void flushNote(cache, id).catch(() => {});
    }, 600);
    return () => window.clearTimeout(timer);
  }, [cache, id, pending, assistantWriting]);

  // function change(content: string) {
  // 2026-12-14：正文和关联操作基于同一份最新草稿，避免保存期间覆盖另一项修改。
  function change(update: (content: string) => string) {
    // const value = cache.getQueryData<PendingNote | null>(noteBufferKey(id)) ?? draft;
    // 2026-12-13：从阅读模式补记题目关联时，也用当前文件修订号保存。
    const loaded = cache.getQueryData<CourseNote>(courseNoteKey(id));
    const value = cache.getQueryData<PendingNote | null>(noteBufferKey(id)) ?? (loaded &&
      { ...loaded, id, originalContent: loaded.content });
    if (!value) return;
    const content = update(value.content);
    if (content === value.content) return;
    cache.setQueryData(courseNoteDraftKey(id), true);
    cache.setQueryData<PendingNote>(noteBufferKey(id), { ...value, content, error: undefined });
    // 2026-12-13：保留失败草稿的关窗检查，直至保存成功或用户明确放弃。
    // if (!noteWriters.has(id)) noteWriters.set(id, registerWorkspaceWriter(() => flushNote(cache, id)));
    // 2026-12-19：离开路由时也等到最后一次编辑已写入。
    if (!noteWriters.has(id)) noteWriters.set(id, registerWorkspaceWriter(() => flushNote(cache, id), true));
  }

  function finish() {
    if (!pending) { setEditing(false); return; }
    // setSaving(true);
    // void flushNote(cache, id).then(() => setEditing(false), () => {}).finally(() => setSaving(false));
    // 2026-12-13：手动完成同样等待串行保存。
    void flushNote(cache, id).then(() => setEditing(false), () => {});
  }

  // 2026-12-13：遇到外部修改时可先复制内容，再明确放弃冲突草稿并读取磁盘版本。
  // function discard() {
  // 2026-12-19：确认放弃前保持失败缓冲与原始版本。
  async function discard() {
    if (!pending?.error || pending.saving || noteWrites.has(id)
      // || !window.confirm("放弃尚未保存的草稿并重新读取笔记？如需保留这段文字，请先复制。")) return;
      || !await leave([{ label: "侧栏笔记保存失败，仍有未保存的草稿" }])) return;
    cache.setQueryData(noteBufferKey(id), null);
    clearNoteWriter(cache, id);
    setEditing(false);
    void note.refetch();
  }

  function canSwitch(nextId?: string) {
    if (id && nextId !== id) void flushNote(cache, id).catch(() => {});
    return true;
  }

  function open(entry: CourseNoteTreeEntry) {
    if (entry.id !== id) {
      setEditing(false);
      // setSaving(false);
    }
    setSelected(entry);
  }

  // 2026-12-13：保存、失败与恢复和文档草稿一起更新。
  return { selected, note, draft, change, save: { isPending: Boolean(pending?.saving) }, error: pending?.error,
    assistantWriting, canSwitch, open, edit: () => setEditing(true), finish, discard };
}

// export function NoteEditorPanel({ editor }: { editor: ReturnType<typeof useNoteEditor> }) {
// 2026-12-13：做题笔记可显式关联当前题目，泛听笔记入口继续通用。
export function NoteEditorPanel({ editor, attempt }: { editor: ReturnType<typeof useNoteEditor>; attempt?: AssistantAttempt }) {
  // const { selected, note, draft, setDraft, save, assistantWriting, edit, cancel } = editor;
  // const error = save.error ?? note.error;
  // 2026-12-13：自动落盘时继续输入，保存失败保留正文并提供重试。
  // const { selected, note, draft, change, save, assistantWriting, edit, finish } = editor;
  // 2026-12-13：发生修订冲突时提供显式恢复入口。
  const { selected, note, draft, change, save, assistantWriting, edit, finish, discard } = editor;
  const error = editor.error ?? note.error;
  // 2026-12-13：录入关联与普通正文编辑共用自动保存。
  const content = draft?.content ?? note.data?.content;
  const markdown = content === undefined ? undefined : readPracticeNote(content);
  const reference = attempt && practiceReference(attempt);
  const linked = reference && markdown?.references.includes(reference);
  return <section className="course-note-detail writing-note-detail">
    <header className="writing-analysis-heading">
      <h3>{selected?.title}</h3>
      <div className="table-actions">
        {/* 2026-12-13：已有和新建文档都可以关联到当前题目。 */}
        {/* {reference && content !== undefined && <button type="button" className="button secondary" disabled={Boolean(linked) || assistantWriting}
          onClick={() => change(linkPracticeNote(content, reference))}>{linked ? "已关联本题" : "关联本题"}</button>} */}
        {/* 2026-12-14：取消关联和重新关联都交给现有的自动保存。 */}
        {reference && content !== undefined && <button type="button" className="button secondary" disabled={assistantWriting}
          onClick={() => change((current) => linked ? unlinkPracticeNote(current, reference) : linkPracticeNote(current, reference))}>
          {linked ? "取消关联" : "关联本题"}
        </button>}
        {draft ? <>
          {/* <button type="button" className="button secondary" disabled={save.isPending} onClick={cancel}>取消</button>
          <button type="button" className="button primary" disabled={save.isPending || assistantWriting || draft.content === draft.originalContent}
            onClick={() => save.mutate(draft)}>{save.isPending ? "保存中…" : "保存"}</button> */}
          {/* 2026-12-13：完成编辑会等待最后一段输入保存后再渲染 Markdown。 */}
          {/* 2026-12-19：只有实际写入成功后才报告已保存。 */}
          <span className="muted" role="status">{saveStatus(draft.content !== draft.originalContent, save.isPending, !!editor.error)}</span>
          <button type="button" className="button secondary" disabled={save.isPending || assistantWriting} onClick={finish}>
            {editor.error ? "重试保存" : "完成编辑"}
          </button>
          {editor.error && <button type="button" className="button secondary" onClick={discard}>放弃草稿</button>}
        </> : <button type="button" className="button secondary" disabled={!note.data || assistantWriting} onClick={edit}>编辑</button>}
      </div>
    </header>
    {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
    {/* {draft ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文" value={draft.content} disabled={save.isPending}
      onChange={(event) => setDraft({ ...draft, content: event.target.value })} /> : null} */}
    {/* 2026-12-13：保存本次快照时，继续接收下一段编辑。 */}
    {/* {draft ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文" value={draft.content} readOnly={assistantWriting}
      onChange={(event) => change(event.target.value)} /> : null} */}
    {/* 2026-12-13：编辑时展示正文，用户确认的题目关联仍随文件写入。 */}
    {/* {draft && markdown ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文" value={markdown.text} readOnly={assistantWriting}
      onChange={(event) => change(markdown.header + event.target.value)} /> : null} */}
    {/* {draft && markdown ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文" value={markdown.text} readOnly={assistantWriting}
      onChange={(event) => change(replacePracticeNoteBody(markdown.header, event.target.value))} /> : null} */}
    {/* 2026-12-14：修改正文时从最新草稿取关联，刚取消的题目不会被旧编辑界面加回来。 */}
    {/* {draft && markdown ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文" value={markdown.text} readOnly={assistantWriting} ... /> : null} */}
    {/* 2026-12-14：编辑框使用浏览器原生的换行形式，避免重复设置同一份正文。 */}
    {draft && markdown ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文"
      value={markdown.text.replace(/\r\n?/g, "\n")} readOnly={assistantWriting}
      onChange={(event) => change((current) => replacePracticeNoteBody(readPracticeNote(current).header, event.currentTarget.value))} />
      : note.isLoading ? <p className="muted" role="status">正在读取笔记…</p>
        // : note.data?.content.trim() ? <NoteMarkdown content={note.data.content} />
        // 2026-12-13：只有题目关联的空文档继续显示无正文。
        : markdown?.text.trim() && note.data ? <NoteMarkdown content={note.data.content} />
          : note.data && <p className="muted">暂无内容。</p>}
  </section>;
}

// 2026-12-12：已有笔记侧栏可以收起，展开前通过做题笔记选择器打开文档。
export function PracticeNoteButton({ open, paneId, saving, onToggle }: {
  open: boolean;
  paneId: string;
  saving: boolean;
  onToggle: () => void;
}) {
  return <button type="button" className="button secondary practice-pane-toggle"
    aria-haspopup={open ? undefined : "dialog"} aria-expanded={open} aria-controls={open ? paneId : undefined}
    disabled={!desktopAvailable() || (!open && saving)} onClick={onToggle}>
    <NotebookPen size={16} aria-hidden="true" />笔记
  </button>;
}

// export function NotePicker({ selectedId, canSwitch, onSelect, onClose }: {
// 2026-12-11：写作和泛听可用同一备忘录选择器，分别打开各自的笔记文件夹。
// export function NotePicker({ folder = "做题笔记", selectedId, canSwitch, onSelect, onClose }: {
// 2026-12-13：以现有笔记文件夹为入口，支持进入子目录及默认打开模块目录。
export function NotePicker({ folder = "做题笔记", preferredFolder, selectedId, canSwitch, onSelect, onClose }: {
  folder?: string;
  preferredFolder?: string;
  selectedId?: string;
  canSwitch: (nextId?: string) => boolean;
  onSelect: (entry: CourseNoteTreeEntry) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const cache = useQueryClient();
  const list = useQuery({ queryKey: courseNotesKey, queryFn: desktop.listCourseNotes, refetchOnMount: "always" });
  // const notes = (list.data?.notes ?? []).filter((entry) => entry.folder === folder)
  //   .sort((left, right) => left.title.localeCompare(right.title, "zh-CN"));
  // 2026-12-13：重开时定位已打开笔记，首次打开时优先使用已存在的模块目录。
  const [navigation, setNavigation] = useState<string>();
  const folders = list.data?.folders ?? [];
  const selectedFolder = list.data?.notes.find((entry) => entry.id === selectedId)?.folder;
  const inScope = (path?: string | null): path is string => Boolean(path &&
    (path === folder || (path.startsWith(`${folder}/`) && folders.includes(path))));
  const current = [navigation, selectedFolder, preferredFolder].find(inScope) ?? folder;
  const { foldersByParent, notesByFolder } = indexCourseNoteTree(folders, list.data?.notes ?? []);
  const children = foldersByParent.get(current) ?? [];
  const notes = notesByFolder.get(current) ?? [];
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const name = title.trim().replace(/\.md$/i, "").trim();
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);

  const create = useMutation({
    // mutationFn: (title: string) => trackWorkspaceWrite((async () => {
    // 2026-12-13：新建笔记使用当时选中的目录。
    mutationFn: ({ title, destination }: { title: string; destination: string }) => trackWorkspaceWrite((async () => {
      // 2026-12-10：首次新建笔记时补齐缺少的文件夹，兼容同一目录刚由其他入口创建。
      // if (!list.data?.folders.includes(folder)) {
      //   try { await desktop.createCourseNoteFolder(folder); }
      //   catch (error) { if (!(await desktop.listCourseNotes()).folders.includes(folder)) throw error; }
      // }
      // return desktop.createCourseNote({ title, folder });
      // 2026-12-13：沿用首次建立入口目录的行为，子目录由用户在备忘录中创建。
      if (destination === folder && !list.data?.folders.includes(destination)) {
        try { await desktop.createCourseNoteFolder(destination); }
        catch (error) { if (!(await desktop.listCourseNotes()).folders.includes(destination)) throw error; }
      }
      return desktop.createCourseNote({ title, folder: destination });
    })()),
    // onSuccess: (entry) => {
    // 2026-12-13：更新刚刚创建文档的具体目录。
    onSuccess: (entry, { destination }) => {
      cache.setQueryData<CourseNoteIndex>(courseNotesKey, (index) => ({
        // folders: [...new Set([...(index?.folders ?? []), folder])],
        folders: [...new Set([...(index?.folders ?? []), destination])],
        notes: [...(index?.notes ?? []).filter(({ id }) => id !== entry.id), entry],
      }));
      onSelect(entry);
      void cache.invalidateQueries({ queryKey: courseNotesKey });
    },
    onError: () => { void cache.invalidateQueries({ queryKey: courseNotesKey }); },
  });

  return <dialog ref={dialog} className="card writing-note-picker" aria-labelledby={heading} onClose={onClose}
    onCancel={(event) => { if (create.isPending) event.preventDefault(); }}>
    <header className="section-heading">
      {/* <h2 id={heading}>做题笔记</h2> */}
      {/* 2026-12-11：标题使用实际备忘录文件夹名称。 */}
      {/* <h2 id={heading}>{folder}</h2> */}
      {/* 2026-12-13：标题显示当前位置，同名子目录可以按完整路径区分。 */}
      <h2 id={heading}>{current}</h2>
      <button type="button" className="text-button" disabled={create.isPending} onClick={() => dialog.current?.close()}>关闭</button>
    </header>
    {list.isPending && <p className="muted" role="status">正在读取笔记列表…</p>}
    {list.error && <p className="notice danger" role="alert">{errorText(list.error)}</p>}
    {/* {list.data && !notes.length && <p className="muted">暂无做题笔记。</p>} */}
    {/* 2026-12-11：空文件夹使用通用提示。 */}
    {/* {list.data && !notes.length && <p className="muted">暂无笔记。</p>} */}
    {/* 2026-12-13：可返回父目录或进入子目录，目录和笔记使用同一列表。 */}
    {current !== folder && <button type="button" className="button secondary" disabled={create.isPending}
      onClick={() => setNavigation(courseNoteParent(current) ?? folder)}>返回上级</button>}
    {list.data && !notes.length && !children.length && <p className="muted">暂无笔记。</p>}
    {/* {notes.length > 0 && <ul className="course-notes-items"> */}
    {(children.length > 0 || notes.length > 0) && <ul className="course-notes-items">
      {children.map((child) => <li key={child}>
        <button type="button" className="note-tree-label note-tree-folder" disabled={create.isPending}
          onClick={() => setNavigation(child)}><Folder size={16} aria-hidden="true" /><span>{courseNoteFolderName(child)}</span></button>
      </li>)}
      {notes.map((entry) => <li key={entry.id}>
        <button type="button" className="note-tree-label note-tree-document" aria-pressed={selectedId === entry.id}
          disabled={create.isPending} onClick={() => { if (canSwitch(entry.id)) onSelect(entry); }}>
          <FileText size={15} aria-hidden="true" /><span>{entry.title}</span>
        </button>
      </li>)}
    </ul>}
    {create.error && <p className="notice danger" role="alert">{errorText(create.error)}</p>}
    {creating ? <form className="course-note-create" onSubmit={(event) => {
      event.preventDefault();
      // if (name && !create.isPending && canSwitch()) create.mutate(name);
      // 2026-12-13：在当前浏览的目录新建并打开笔记。
      if (name && !create.isPending && canSwitch()) create.mutate({ title: name, destination: current });
    }}>
      <label>笔记名称<input autoFocus value={title} required disabled={create.isPending} onChange={(event) => setTitle(event.target.value)} /></label>
      <div className="table-actions">
        <button type="button" className="button secondary" disabled={create.isPending} onClick={() => { setCreating(false); create.reset(); }}>取消新建</button>
        <button type="submit" className="button primary" disabled={!name || create.isPending}>{create.isPending ? "新建中…" : "新建并打开"}</button>
      </div>
    </form> : <button type="button" className="button secondary" disabled={!list.data} onClick={() => setCreating(true)}>
      <Plus size={16} aria-hidden="true" />新建笔记
    </button>}
  </dialog>;
}
