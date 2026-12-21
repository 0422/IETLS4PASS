// 2027-01-11?????????????????????
// 2026-11-22：使用与课程笔记一致的双栏布局，编辑可热更新的 Markdown 提示词。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-12-10：Prompt 文件夹和文档复用备忘录树的图标与选中态。
import { ChevronDown, ChevronRight, FileText } from "lucide-react";
import { useState } from "react";
import { desktop, desktopAvailable, errorText } from "../services/desktop";
// import type { CourseNote } from "../services/desktop";
// 2026-12-10：目录信息与文档的编辑内容分开读取。
import type { CourseNote, PromptDocumentEntry } from "../services/desktop";
import { NoteMarkdown } from "../components/NoteMarkdown";
// 2026-12-19：Prompt 仍按用户指令保存，换文档和关窗时保护原文与版本。
import { saveStatus, useWorkspaceDraft, useWorkspaceLeave } from "../components/WorkspaceGuard";
import { trackWorkspaceWrite } from "../services/workspaceWrites";

const promptsKey = ["prompt-documents"] as const;
// const promptKey = (id: string) => ["prompt-document", id] as const;
// 2026-12-20：使用逻辑 ID 和物理路径区分同名模板，编辑期间保留打开时的文件信息和版本。
const promptKey = (id: string, path?: string) => ["prompt-document", id, path] as const;
const labels = { active: "生效", shadowed: "同名未生效", legacy: "历史模板", personal: "个人文档" };
// type Draft = CourseNote & { id: string };
// type Draft = CourseNote & { id: string; original: string };
type Draft = CourseNote & { id: string; original: string; entry: PromptDocumentEntry };

export function PromptDocuments() {
  const enabled = desktopAvailable();
  const cache = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>();
  // 2026-12-10：默认打开当前文档所在组，保留用户逐个展开或折叠的选择。
  const [expanded, setExpanded] = useState(() => new Map<string, boolean>());
  const [draft, setDraft] = useState<Draft>();
  const [notice, setNotice] = useState("");
  const list = useQuery({ queryKey: promptsKey, queryFn: desktop.listPrompts, enabled });
  // const selected = list.data?.find(({ id }) => id === selectedId) ?? list.data?.[0];
  const selected = draft?.entry ?? list.data?.find(({ id }) => id === selectedId) ?? list.data?.[0];
  // 2026-12-10：沿用后端的用途顺序，文档使用原有标识打开与保存。
  const folders = new Map<string, PromptDocumentEntry[]>();
  for (const entry of list.data ?? []) {
    const documents = folders.get(entry.folder);
    if (documents) documents.push(entry);
    else folders.set(entry.folder, [entry]);
  }
  const id = selected?.id ?? "";
  // const document = useQuery({ queryKey: promptKey(id), queryFn: () => desktop.readPrompt(id), enabled: enabled && Boolean(id) });
  const document = useQuery({ queryKey: promptKey(id, selected?.path), queryFn: () => desktop.readPrompt(id, selected?.path),
    enabled: enabled && Boolean(id) && !draft, refetchOnMount: "always" });
  const save = useMutation({
    // mutationFn: ({ id, content, revision }: Draft) => desktop.savePrompt(id, content, revision),
    mutationFn: ({ id, content, revision, entry }: Draft) => desktop.savePrompt(id, content, revision, entry.path),
    onSuccess: async (value, edited) => {
      // await cache.cancelQueries({ queryKey: promptKey(edited.id), exact: true });
      // cache.setQueryData(promptKey(edited.id), value);
      const key = promptKey(edited.id, edited.entry.path);
      await cache.cancelQueries({ queryKey: key, exact: true });
      cache.setQueryData(key, value);
      void cache.invalidateQueries({ queryKey: promptsKey });
      setDraft(undefined);
      // setNotice("已保存。");
      setNotice(edited.entry.kind === "active" ? "已保存。后续任务将读取新版本。" : "已保存该副本，当前业务模板未改变。");
    },
  });
  const currentDraft = draft?.id === id ? draft : undefined;
  // 2026-12-19：不使用可能被重新获取的缓存作为编辑原文。
  const leave = useWorkspaceLeave();
  const dirty = !!draft && draft.content !== draft.original;
  const unsaved = dirty && draft ? { label: "Prompt 有未保存的修改", save: () => save.mutateAsync(draft) } : undefined;
  useWorkspaceDraft(save.isPending ? undefined : unsaved);
  const error = list.error || document.error || save.error;

  // function discardDraft() {
  //   if (currentDraft && currentDraft.content !== document.data?.content && !window.confirm("放弃未保存的修改？")) return false;
  // 2026-12-19：未确认前不清空当前输入。
  async function discardDraft() {
    if (save.isPending || (unsaved && !await leave([unsaved]))) return false;
    setDraft(undefined);
    setNotice("");
    save.reset();
    return true;
  }

  return <div className="course-notes">
    {!enabled && <p className="notice course-notes-status">请在桌面应用中编辑 Prompt 文档。</p>}
    {error && <p className="notice danger course-notes-status" role="alert">{errorText(error)}</p>}
    {notice && <p className="notice course-notes-status" role="status">{notice}</p>}
    <div className="course-notes-layout">
      <section className="card course-notes-sidebar" aria-label="Prompt 文档列表">
        {enabled && list.isLoading && <p className="muted" role="status">正在读取文档…</p>}
        <button type="button" className="button secondary" disabled={!!draft || list.isFetching}
          onClick={async () => { await list.refetch(); await cache.invalidateQueries({ queryKey: ["prompt-document"] }); }}>
          刷新文档列表
        </button>
        {/* <ul className="course-notes-items">
          {list.data?.map((entry) => <li key={entry.id} className="vocabulary-list-entry">
            <button className="vocabulary-list-select" type="button" aria-pressed={entry.id === id}
              disabled={save.isPending} onClick={() => {
                if (entry.id === id || !discardDraft()) return;
                setSelectedId(entry.id);
              }}>{entry.title}</button>
          </li>)}
        </ul> */}
        {/* 2026-12-10：用同样的树节点、缩进和展开状态展示 Prompt 文件夹。 */}
        <ul className="course-notes-items">
          {[...folders].map(([folder, entries]) => {
            const open = expanded.get(folder) ?? (selected?.folder === folder);
            return <li key={folder}>
              <div className="note-tree-row">
                <button className="note-tree-label note-tree-folder" type="button" title={folder} aria-expanded={open}
                  onClick={() => setExpanded((current) => new Map(current).set(folder, !open))}>
                  {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                  <span>{folder}</span>
                </button>
              </div>
              {open && <ul className="note-tree-children">
                {entries.map((entry) => <li className="note-tree-row" key={entry.id}>
                  {/* <button className="note-tree-label note-tree-document" type="button" title={entry.title} aria-pressed={entry.id === id} */}
                  <button className="note-tree-label note-tree-document" type="button" title={entry.path} aria-pressed={entry.id === id}
                    disabled={save.isPending} onClick={async () => {
                      // if (entry.id === id || !discardDraft()) return;
                      if (entry.id === id || !await discardDraft()) return;
                      setSelectedId(entry.id);
                    }}>
                    {/* <FileText size={15} aria-hidden="true" /><span>{entry.title}</span> */}
                    <FileText size={15} aria-hidden="true" /><span>{labels[entry.kind]} · {entry.title}</span>
                  </button>
                </li>)}
              </ul>}
            </li>;
          })}
        </ul>
      </section>
      <section className="card course-note-detail" aria-label="Prompt 文档正文">
        {selected ? <>
          <header className="section-heading">
            <h2>{selected.title}</h2>
            <div className="table-actions">
              {currentDraft ? <>
                <span className="muted" role="status">{saveStatus(dirty, save.isPending, save.isError)}</span>
                <button className="button secondary" type="button" disabled={save.isPending} onClick={async () => {
                  // if (discardDraft()) void document.refetch();
                  if (await discardDraft()) void document.refetch();
                }}>取消</button>
                <button className="button primary" type="button" disabled={save.isPending} onClick={() => {
                  setNotice("");
                  // save.mutate(currentDraft);
                  void trackWorkspaceWrite(save.mutateAsync(currentDraft)).catch(() => {});
                }}>保存</button>
              {/* </> : <button className="button secondary" type="button" disabled={!document.data || save.isPending} onClick={() => { */}
              </> : <button className="button secondary" type="button" disabled={!document.data || document.isFetching || !!document.error || save.isPending} onClick={() => {
                if (!document.data) return;
                setNotice("");
                // setDraft({ ...document.data, id });
                // setDraft({ ...document.data, id, original: document.data.content });
                setDraft({ ...document.data, id, entry: selected, original: document.data.content });
              }}>编辑</button>}
            </div>
          </header>
          {/* 2026-12-20：区分任务当前读取的模板、旧模板与独立个人文件。 */}
          <div className="prompt-source">
            <strong>{labels[selected.kind]}</strong> · {selected.task ?? "仅在本机编辑，不参与 AI 请求"}
            {selected.kind === "legacy" && "。修改此文件不会改变当前任务。"}
            <div>文件 ID <code>{selected.promptId ?? selected.id}</code> · 版本 <code title={currentDraft?.revision ?? document.data?.revision}>
              {(currentDraft?.revision ?? document.data?.revision)?.slice(0, 12) ?? "读取中"}</code></div>
            <div>当前文件 <code>{selected.path}</code></div>
            {selected.kind === "shadowed" && <div role="status">分组目录优先于根目录，其他目录的同名文件不参与调用。
              生效文件 <code>{selected.activePath ?? "当前路径不可用"}</code></div>}
            {selected.kind === "active" && list.data?.some((entry) => entry.kind === "shadowed" && entry.promptId === selected.promptId)
              && <div>存在同名副本。任务优先读取指定分组下的文件，缺失时读取根目录版本。</div>}
            {selected.protocols && <details><summary>听力分析还使用两份程序内嵌协议，同名文件无法替换</summary>
              {Object.entries(selected.protocols).map(([name, version]) => <div key={name}>
                {name === "ai-teacher-system.md" ? "系统规则" : "结构修复"} · <code>src-tauri/default-prompts/protocol/{name}</code>
                {" · "}<code title={version}>{version.slice(0, 12)}</code></div>)}
            </details>}
          </div>
          {currentDraft ? <textarea className="course-note-editor" aria-label="Markdown 提示词正文" value={currentDraft.content}
            disabled={save.isPending} onChange={(event) => setDraft({ ...currentDraft, content: event.currentTarget.value })} />
            : document.isLoading ? <p className="muted" role="status">正在读取正文…</p>
              : document.data?.content.trim() ? <NoteMarkdown content={document.data.content} />
                : document.data && <p className="muted">暂无内容。</p>}
        </> : enabled && !list.isLoading && <p className="muted">暂无文档。</p>}
      </section>
    </div>
  </div>;
}
