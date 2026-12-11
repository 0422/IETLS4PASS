// 2027-01-11?????????????????????
// 2026-12-08：独立会话模块复用备忘录的两级树、行菜单和拖放体验。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// import { ChevronDown, ChevronRight, ChevronsDownUp, FolderPlus, MessageCircle, X } from "lucide-react";
// 2026-12-08：会话树工具栏增加新建会话与展开全部图标。
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, FilePlus2, FolderPlus, MessageCircle, X } from "lucide-react";
import { useId, useRef, useState } from "react";
// import type { PointerEvent } from "react";
// 2026-12-08：日期目录共用文件树行与子列表布局。
import type { PointerEvent, ReactNode } from "react";
import {
  assistantFoldersKey, assistantSessionsKey, assistantTurnsKey, desktop, desktopAvailable, errorText,
} from "../services/desktop";
import type { AssistantSession, AssistantTurn } from "../services/desktop";
import { Transcript } from "./Assistant";
// import { NoteTreeMenu } from "./notes/CourseNotes";
// 2027-01-11：助手会话与笔记依赖同一通用组件。
import { ListItemMenu } from "../components/ListItemMenu";

const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
// 2026-12-08：自建文件夹使用数字 ID，月与日使用各自的 ISO 日期键。
type FolderKey = number | string;
type Drag = {
  pointerId: number;
  x: number;
  y: number;
  session: AssistantSession;
  moved: boolean;
};

// export function AssistantHistory() {
// 2026-12-08：新会话在全局浮窗中录入，首条消息保存在选定目录。
export function AssistantHistory({ onNewSession }: { onNewSession: (folderId: number | null) => void }) {
  const enabled = desktopAvailable();
  const cache = useQueryClient();
  const [session, setSession] = useState<AssistantSession>();
  // const [expanded, setExpanded] = useState<number[]>([]);
  // 2026-12-08：日期目录和自建文件夹共用展开状态。
  const [expanded, setExpanded] = useState<FolderKey[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  // 2026-12-08：非空文件夹与备忘录同样先显示提示。
  const [folderError, setFolderError] = useState("");
  const [moving, setMoving] = useState<AssistantSession>();
  const [dropFolder, setDropFolder] = useState<number | null>();
  const drag = useRef<Drag | undefined>(undefined);
  const suppressClick = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const sessions = useQuery({ queryKey: assistantSessionsKey, queryFn: desktop.listAssistantSessions, enabled });
  const folders = useQuery({ queryKey: assistantFoldersKey, queryFn: desktop.listAssistantFolders, enabled });
  const sessionId = session?.id ?? "";
  const turns = useQuery({
    queryKey: assistantTurnsKey(sessionId), queryFn: () => desktop.listAssistantTurns(sessionId), enabled: Boolean(session),
  });
  const change = useMutation({
    mutationFn: desktop.manageAssistantHistory,
    onMutate: () => { setFolderError(""); },
    onSuccess: async (_, action) => {
      if (action.kind === "deleteSession") {
        const key = assistantTurnsKey(action.sessionId);
        await cache.cancelQueries({ queryKey: key });
        cache.setQueryData<AssistantTurn[]>(key, []);
      }
      if (action.kind === "createFolder") setCreating(false);
      if (action.kind === "deleteFolder") setExpanded((current) => current.filter((id) => id !== action.folderId));
      // if (action.kind === "moveSession" && action.folderId !== null) {
      //   const folderId = action.folderId;
      //   setExpanded((current) => current.includes(folderId) ? current : [...current, folderId]);
      // }
      // 2026-12-08：移动后展开目标文件夹，恢复自动归档时展开创建日期的月与日。
      if (action.kind === "moveSession") {
        if (action.folderId !== null) {
          const folderId = action.folderId;
          setExpanded((current) => [...new Set([...current, folderId])]);
        } else {
          const entry = cache.getQueryData<AssistantSession[]>(assistantSessionsKey)?.find(({ id }) => id === action.sessionId);
          if (entry) setExpanded((current) => [...new Set([...current, entry.createdDay.slice(0, 7), entry.createdDay])]);
        }
      }
      await Promise.all([
        cache.invalidateQueries({ queryKey: assistantSessionsKey }),
        cache.invalidateQueries({ queryKey: assistantFoldersKey }),
      ]);
    },
  });
  const busy = change.isPending;
  const entries = sessions.data ?? [];
  const directories = [...(folders.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  // 2026-12-08：所有文件夹都折叠时，同一个按钮用于全部展开。
  // const allCollapsed = directories.every(({ id }) => !expanded.includes(id));
  // const toggleLabel = allCollapsed ? "全部展开" : "全部折叠";
  // const byFolder = new Map<number | null, AssistantSession[]>();
  // for (const entry of entries) {
  //   const siblings = byFolder.get(entry.folderId) ?? [];
  //   siblings.push(entry);
  //   byFolder.set(entry.folderId, siblings);
  // }
  // 2026-12-08：没有手动目录的会话按创建日期归档，月份和日期按倒序展示。
  const archive = new Map<string, Map<string, AssistantSession[]>>();
  const byFolder = new Map<number, AssistantSession[]>();
  for (const entry of entries) {
    if (entry.folderId !== null) {
      const siblings = byFolder.get(entry.folderId) ?? [];
      siblings.push(entry);
      byFolder.set(entry.folderId, siblings);
      continue;
    }
    const day = entry.createdDay;
    const month = day.slice(0, 7);
    const days = archive.get(month) ?? new Map<string, AssistantSession[]>();
    const siblings = days.get(day) ?? [];
    siblings.push(entry);
    days.set(day, siblings);
    archive.set(month, days);
  }
  const rootFolderKeys: FolderKey[] = [...directories.map(({ id }) => id), ...archive.keys()];
  const folderKeys = [...rootFolderKeys];
  for (const days of archive.values()) folderKeys.push(...days.keys());
  const allCollapsed = rootFolderKeys.every((key) => !expanded.includes(key));
  const toggleLabel = allCollapsed ? "全部展开" : "全部折叠";
  // const error = sessions.error || folders.error || change.error;
  // 2026-12-08：沿用树页顶部错误栏显示文件夹删除条件。
  const error = folderError || sessions.error || folders.error || change.error;

  function findDrop(event: PointerEvent, current: AssistantSession) {
    const value = document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-assistant-folder]")?.dataset.assistantFolder;
    if (value === undefined) return undefined;
    const target = value === "root" ? null : Number(value);
    return target === current.folderId ? undefined : target;
  }

  function endDrag() {
    drag.current = undefined;
    setMoving(undefined);
    setDropFolder(undefined);
  }

  // 2026-12-08：日期分组使用与自建文件夹相同的展开交互。
  function toggleFolder(key: FolderKey) {
    setExpanded((current) => current.includes(key) ? current.filter((id) => id !== key) : [...current, key]);
  }

  function renderDateFolder(key: string, label: string, children: () => ReactNode) {
    const open = expanded.includes(key);
    return <li key={key}>
      <button type="button" className="note-tree-label note-tree-folder" aria-expanded={open} title={label}
        onClick={() => toggleFolder(key)}>
        {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
        <span>{label}</span>
      </button>
      {open && <ul className="note-tree-children">{children()}</ul>}
    </li>;
  }

  function renderSession(item: AssistantSession) {
    const canDrag = directories.length > 0;
    return <li key={item.id} className="note-tree-row">
      <button className="note-tree-label note-tree-document" type="button" title={item.title}
        disabled={busy} data-note-draggable={canDrag || undefined}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          suppressClick.current = false;
          if (!canDrag || event.pointerType !== "mouse") return;
          drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, session: item, moved: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const active = drag.current;
          if (!active || active.pointerId !== event.pointerId) return;
          if (!active.moved && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 5) return;
          active.moved = true;
          setMoving(active.session);
          setDropFolder(findDrop(event, active.session));
        }}
        onPointerUp={(event) => {
          const active = drag.current;
          if (!active || active.pointerId !== event.pointerId) return;
          const target = active.moved ? findDrop(event, active.session) : undefined;
          suppressClick.current = active.moved;
          endDrag();
          if (target !== undefined && !busy) change.mutate({ kind: "moveSession", sessionId: item.id, folderId: target });
        }}
        onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onClick={(event) => {
          if (event.detail > 0 && suppressClick.current) return;
          setSession(item);
          dialog.current?.showModal();
        }}>
        <MessageCircle size={15} aria-hidden="true" />
        <span>{item.title}</span>
        <time dateTime={new Date(item.updatedAt * 1000).toISOString()}>{date.format(item.updatedAt * 1000)}</time>
      </button>
      <ListItemMenu listSelector=".course-notes-items" title={item.title} busy={busy} onRename={() => {
        const next = window.prompt("重命名会话", item.title)?.trim();
        if (next && next !== item.title) change.mutate({ kind: "renameSession", sessionId: item.id, title: next });
      }} onDelete={() => {
        if (window.confirm(`删除会话「${item.title}」？`)) change.mutate({ kind: "deleteSession", sessionId: item.id });
      }} />
    </li>;
  }

  return <div className="course-notes">
    {!enabled && <p className="notice">请在桌面应用中使用 AI 会话。</p>}
    {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
    <section className="card course-notes-sidebar assistant-history-page" aria-label="AI 会话">
      <div className="note-tree-toolbar" role="group" aria-label="会话文件夹操作">
        {/* 2026-12-08：文件加号与备忘录使用同一图标，打开新的会话编辑框。 */}
        <button type="button" aria-label="新建会话" title="新建会话" disabled={!enabled || busy}
          onClick={() => onNewSession(null)}><FilePlus2 size={17} aria-hidden="true" /></button>
        <button type="button" aria-label="新建文件夹" title="新建文件夹" disabled={!enabled || busy}
          onClick={() => { change.reset(); setFolderError(""); setName(""); setCreating(true); }}><FolderPlus size={17} aria-hidden="true" /></button>
        {/* <button type="button" aria-label="全部折叠" title="全部折叠" disabled={!expanded.length}
          onClick={() => setExpanded([])}><ChevronsDownUp size={17} aria-hidden="true" /></button> */}
        {/* 2026-12-08：折叠和展开共用一个切换按钮。 */}
        {/* <button type="button" aria-label={toggleLabel} title={toggleLabel} disabled={!directories.length}
          onClick={() => setExpanded(allCollapsed ? directories.map(({ id }) => id) : [])}> */}
        {/* 2026-12-08：展开和折叠覆盖日期层级及自建目录。 */}
        <button type="button" aria-label={toggleLabel} title={toggleLabel} disabled={!folderKeys.length}
          onClick={() => setExpanded(allCollapsed ? folderKeys : [])}>
          {allCollapsed ? <ChevronsUpDown size={17} aria-hidden="true" /> : <ChevronsDownUp size={17} aria-hidden="true" />}
        </button>
      </div>
      {creating && <form className="course-note-create" onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) change.mutate({ kind: "createFolder", name: name.trim() });
      }}>
        <label htmlFor={`${heading}-folder`}>新建文件夹</label>
        <input id={`${heading}-folder`} value={name} maxLength={120} required autoFocus disabled={busy}
          placeholder="文件夹名称" onChange={(event) => setName(event.currentTarget.value)} />
        <div className="table-actions">
          <button className="button primary" type="submit" disabled={busy || !name.trim()}>创建</button>
          <button className="button secondary" type="button" disabled={busy} onClick={() => { change.reset(); setCreating(false); }}>取消</button>
        </div>
      </form>}
      {enabled && (sessions.isPending || folders.isPending) && <p className="muted" role="status">正在读取会话…</p>}
      {sessions.data && folders.data && !entries.length && !directories.length && <p className="muted">暂无会话。</p>}
      {moving && moving.folderId !== null && <div className="note-tree-row assistant-history-root"
        data-assistant-folder="root" data-note-drop-active={dropFolder === null || undefined}>
        {/* <span className="note-tree-label note-tree-folder">根目录</span> */}
        {/* 2026-12-08：从自建文件夹拖回默认位置时，恢复按日归档。 */}
        <span className="note-tree-label note-tree-folder">按日期归档</span>
      </div>}
      <ul className="course-notes-items assistant-session-list" aria-label="会话树" onScroll={(event) => {
        event.currentTarget.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((menu) => { menu.open = false; });
      }}>
        {/* 2026-12-08：标题使用两位年月，日期显示不带前导零的实际日号。 */}
        {[...archive].sort(([left], [right]) => right.localeCompare(left)).map(([month, days]) => {
          const monthLabel = month.slice(2, 4) + month.slice(5);
          return renderDateFolder(month, monthLabel, () => {
            return [...days].sort(([left], [right]) => right.localeCompare(left)).map(([day, items]) =>
              renderDateFolder(day, String(Number(day.slice(-2))), () => items.map(renderSession)));
          });
        })}
        {directories.map((folder) => {
          const open = expanded.includes(folder.id);
          const children = byFolder.get(folder.id) ?? [];
          return <li key={folder.id}>
            <div className="note-tree-row" data-assistant-folder={folder.id} data-note-drop-active={dropFolder === folder.id || undefined}>
              <button type="button" className="note-tree-label note-tree-folder" aria-expanded={open} title={folder.name}
                onClick={() => toggleFolder(folder.id)}>
                {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                <span>{folder.name}</span>
              </button>
              {/* 2026-12-08：文件夹菜单可直接在当前位置开始会话。 */}
              <ListItemMenu listSelector=".course-notes-items" title={folder.name} busy={busy} createLabel="在此新建会话"
                onCreate={() => onNewSession(folder.id)} onRename={() => {
                const next = window.prompt("重命名文件夹", folder.name)?.trim();
                if (next && next !== folder.name) change.mutate({ kind: "renameFolder", folderId: folder.id, name: next });
              }} onDelete={() => {
                if (children.length) {
                  setFolderError("请先移出文件夹中的会话。");
                } else if (window.confirm(`删除文件夹「${folder.name}」？`)) {
                  change.mutate({ kind: "deleteFolder", folderId: folder.id });
                }
              }} />
            </div>
            {open && <ul className="note-tree-children">
              {children.length ? children.map(renderSession) : <li className="note-tree-empty">空文件夹</li>}
            </ul>}
          </li>;
        })}
        {/* {byFolder.get(null)?.map(renderSession)} */}
      </ul>
    </section>
    <dialog ref={dialog} className="card reading-score-dialog assistant-history-dialog" aria-labelledby={heading}
      onClose={() => setSession(undefined)}>
      <header className="section-heading assistant-heading">
        <h2 id={heading}>{session?.title}</h2>
        <button className="button secondary" type="button" aria-label="关闭" title="关闭"
          onClick={() => dialog.current?.close()}><X size={16} aria-hidden="true" /></button>
      </header>
      {session && <div className="assistant-messages">
        {turns.isPending && <p className="muted" role="status">正在读取对话…</p>}
        {turns.isError && <p className="notice danger" role="alert">{errorText(turns.error)}</p>}
        <Transcript turns={turns.data ?? []} />
      </div>}
    </dialog>
  </div>;
}
