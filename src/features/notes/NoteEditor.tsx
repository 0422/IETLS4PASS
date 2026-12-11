// 2027-01-11?????????????????????
// 2026-12-10：写作右栏直接浏览、创建及编辑备忘录「做题笔记」中的 Markdown 文件。
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  assistantAppendKey, courseNoteDraftKey, courseNoteKey, courseNotesKey, desktop, errorText,
  type CourseNote, type CourseNoteIndex, type CourseNoteTreeEntry,
} from "../../services/desktop";
import { trackWorkspaceWrite } from "../../services/workspaceWrites";
import { NoteMarkdown } from "../../components/NoteMarkdown";

// const folder = "做题笔记";
type NoteDraft = CourseNote & { id: string; originalContent: string };

export function useNoteEditor() {
  const cache = useQueryClient();
  const [selected, setSelected] = useState<CourseNoteTreeEntry>();
  const [draft, setDraft] = useState<NoteDraft>();
  const id = selected?.id ?? "";
  const note = useQuery({ queryKey: courseNoteKey(id), queryFn: () => desktop.readCourseNote(id), enabled: Boolean(id) });
  const draftId = draft?.id;

  // 2026-12-10：沿用备忘录的编辑占用标记与文件修订号，避免同时写入同一篇笔记。
  useLayoutEffect(() => {
    if (!draftId) return;
    const key = courseNoteDraftKey(draftId);
    cache.setQueryData(key, true);
    return () => cache.removeQueries({ queryKey: key, exact: true });
  }, [cache, draftId]);
  const assistantWriting = useIsMutating({ mutationKey: assistantAppendKey,
    predicate: (mutation) => (mutation.state.variables as { noteId?: string } | undefined)?.noteId === id,
  }) > 0;
  const save = useMutation({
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
}

export function NoteEditorPanel({ editor }: { editor: ReturnType<typeof useNoteEditor> }) {
  const { selected, note, draft, setDraft, save, assistantWriting, edit, cancel } = editor;
  const error = save.error ?? note.error;
  return <section className="course-note-detail writing-note-detail">
    <header className="writing-analysis-heading">
      <h3>{selected?.title}</h3>
      <div className="table-actions">
        {draft ? <>
          <button type="button" className="button secondary" disabled={save.isPending} onClick={cancel}>取消</button>
          <button type="button" className="button primary" disabled={save.isPending || assistantWriting || draft.content === draft.originalContent}
            onClick={() => save.mutate(draft)}>{save.isPending ? "保存中…" : "保存"}</button>
        </> : <button type="button" className="button secondary" disabled={!note.data || assistantWriting} onClick={edit}>编辑</button>}
      </div>
    </header>
    {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
    {draft ? <textarea className="course-note-editor" aria-label="Markdown 笔记正文" value={draft.content} disabled={save.isPending}
      onChange={(event) => setDraft({ ...draft, content: event.target.value })} />
      : note.isLoading ? <p className="muted" role="status">正在读取笔记…</p>
        : note.data?.content.trim() ? <NoteMarkdown content={note.data.content} />
          : note.data && <p className="muted">暂无内容。</p>}
  </section>;
}

// export function NotePicker({ selectedId, canSwitch, onSelect, onClose }: {
// 2026-12-11：写作和泛听可用同一备忘录选择器，分别打开各自的笔记文件夹。
export function NotePicker({ folder = "做题笔记", selectedId, canSwitch, onSelect, onClose }: {
  folder?: string;
  selectedId?: string;
  canSwitch: (nextId?: string) => boolean;
  onSelect: (entry: CourseNoteTreeEntry) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const cache = useQueryClient();
  const list = useQuery({ queryKey: courseNotesKey, queryFn: desktop.listCourseNotes, refetchOnMount: "always" });
  const notes = (list.data?.notes ?? []).filter((entry) => entry.folder === folder)
    .sort((left, right) => left.title.localeCompare(right.title, "zh-CN"));
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const name = title.trim().replace(/\.md$/i, "").trim();
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);

  const create = useMutation({
    mutationFn: (title: string) => trackWorkspaceWrite((async () => {
      // 2026-12-10：首次新建笔记时补齐缺少的文件夹，兼容同一目录刚由其他入口创建。
      if (!list.data?.folders.includes(folder)) {
        try { await desktop.createCourseNoteFolder(folder); }
        catch (error) { if (!(await desktop.listCourseNotes()).folders.includes(folder)) throw error; }
      }
      return desktop.createCourseNote({ title, folder });
    })()),
    onSuccess: (entry) => {
      cache.setQueryData<CourseNoteIndex>(courseNotesKey, (index) => ({
        folders: [...new Set([...(index?.folders ?? []), folder])],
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
      <h2 id={heading}>{folder}</h2>
      <button type="button" className="text-button" disabled={create.isPending} onClick={() => dialog.current?.close()}>关闭</button>
    </header>
    {list.isPending && <p className="muted" role="status">正在读取笔记列表…</p>}
    {list.error && <p className="notice danger" role="alert">{errorText(list.error)}</p>}
    {/* {list.data && !notes.length && <p className="muted">暂无做题笔记。</p>} */}
    {/* 2026-12-11：空文件夹使用通用提示。 */}
    {list.data && !notes.length && <p className="muted">暂无笔记。</p>}
    {notes.length > 0 && <ul className="course-notes-items">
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
      if (name && !create.isPending && canSwitch()) create.mutate(name);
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
