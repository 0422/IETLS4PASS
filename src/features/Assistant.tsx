// 2027-01-11?????????????????????
// 2026-12-08：虚拟形象提供全局对话入口，备忘录内以列表浏览同一份会话。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// import { MessageCircle, Plus, Send, X } from "lucide-react";
// 2026-12-08：文档选择采用备忘录的文件与展开图标。
// import { ChevronDown, ChevronRight, FileText, MessageCircle, Plus, Send, X } from "lucide-react";
// 2026-12-08：会话图标和只读历史弹窗迁到独立页面。
// import { ChevronDown, ChevronRight, FileText, Plus, Send, X } from "lucide-react";
// import { useEffect, useId, useRef, useState } from "react";
// 2026-12-08：浮窗加入历史会话切换按钮和文件树的新建入口。
// import { ChevronDown, ChevronRight, FileText, History, Plus, Send, X } from "lucide-react";
// 2026-12-10：图钉按钮区分停靠和浮窗两种状态。
import { ChevronDown, ChevronRight, FileText, History, Pin, PinOff, Plus, Send, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
// import type { FormEvent, ReactNode } from "react";
// 2026-12-08：标题栏和右下角用指针事件移动或调整对话框。
// import type { FormEvent, PointerEvent, ReactNode } from "react";
// 2026-12-08：两个缩放角共用键盘操作。
// import type { FormEvent, KeyboardEvent, PointerEvent, ReactNode } from "react";
// 2026-12-10：通过正文引用读取实际可见高度。
import type { FormEvent, KeyboardEvent, PointerEvent, ReactNode, RefObject } from "react";
import {
  // assistantAppendKey, assistantSessionsKey, assistantTurnsKey, courseNoteDraftKey,
  // 2026-12-08：浮窗选择列表与历史页共用缓存及文件夹名称。
  assistantAppendKey, assistantFoldersKey, assistantSessionsKey, assistantTurnsKey, courseNoteDraftKey,
  // courseNoteKey, desktop, errorText,
  // 2026-12-08：对话框文档树和备忘录页共享同一个列表缓存。
  courseNoteKey, courseNotesKey, desktop, errorText,
} from "../services/desktop";
// import type { AssistantSession, AssistantTurn } from "../services/desktop";
// 2026-12-08：浮窗复用备忘录的两级文档数据。
// import type { AssistantSession, AssistantTurn, CourseNoteTreeEntry } from "../services/desktop";
// 2026-12-08：浮窗专注实时对话，历史页面按会话加载。
import type { AssistantTurn, CourseNoteTreeEntry } from "../services/desktop";
import { NoteMarkdown } from "../components/NoteMarkdown";
// 2026-12-08：浮窗读取当前页面的结构化数据，并允许临时关闭共享。
import { readAssistantPageContext, useAssistantPageLabel } from "../services/assistantContext";
// 2026-12-10：发送前用明确选取的一次性页面快照授权资料共享。
import type { AssistantPageContext } from "../services/assistantContext";
// 2026-12-10：备份和重置不与正在归档的助手对话交错。
import { trackWorkspaceWrite } from "../services/workspaceWrites";

const avatarWidth = 76;
const avatarHeight = 100;
const margin = 12;
const positionKey = "ietls4pass-assistant-position";
type Position = { x: number; y: number };
// 2026-12-08：独立保存浮窗的位置和尺寸，常规工作区下至少 320 × 300。
const panelKey = "ietls4pass-assistant-panel";
const minPanelWidth = 320;
const minPanelHeight = 300;
// 2026-12-10：浮窗和右侧停靠栏使用相同的初始宽度。
const defaultPanelWidth = 384;
type PanelRect = Position & { width: number; height: number };
// type PanelGesture = { pointerId: number; start: Position; rect: PanelRect; mode: "move" | "resize" };
// 2026-12-08：两角缩放分别固定各自的对角。
type ResizeCorner = "top-left" | "bottom-right";
type PanelGesture = { pointerId: number; start: Position; rect: PanelRect; mode: "move" | ResizeCorner };
type NewSessionRequest = { folderId: number | null };
// 2026-12-10：页面快照和接收模型一起标记同一次发送与重试。
type SharedPage = { page: AssistantPageContext; destination: { id: number; name: string; baseUrl: string; model: string } };
type AppendRequest = { sessionId: string; turnId: string; noteId: string };
// 2026-12-08：点选文件和提交新建表单分别携带实际写入目标。
type WriteTarget = { noteId: string } | { title: string; folder: string | null };

function keepOnScreen(position: Position): Position {
  return {
    x: Math.max(0, Math.min(window.innerWidth - avatarWidth, position.x)),
    y: Math.max(0, Math.min(window.innerHeight - avatarHeight, position.y)),
  };
}

function readPosition(): Position {
  try {
    const saved = JSON.parse(localStorage.getItem(positionKey) ?? "null") as Position | null;
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return keepOnScreen(saved);
  } catch { /* 2026-12-08：位置存储不可用时使用右下角。 */ }
  return keepOnScreen({ x: window.innerWidth - avatarWidth - margin, y: window.innerHeight - avatarHeight - margin });
}

// function Transcript({ turns, actions }: { turns: AssistantTurn[]; actions?: (turn: AssistantTurn) => ReactNode }) {
// 2026-12-08：独立历史页面和浮窗复用同一个对话记录布局。
export function Transcript({ turns, actions }: { turns: AssistantTurn[]; actions?: (turn: AssistantTurn) => ReactNode }) {
  return <ol className="assistant-transcript" aria-label="对话记录">
    {turns.map((turn) => <li className="assistant-turn" key={turn.id}>
      <div className="assistant-user">{turn.userText}</div>
      <div className="assistant-reply">
        {/* {turn.appliedLabel ? <p>已追加到《{turn.appliedLabel}》。</p> : <NoteMarkdown content={turn.reply} />} */}
        {/* 2026-12-08：用实际写入方式展示结果。 */}
        {turn.appliedLabel ? <p>{turn.created ? `已创建《${turn.appliedLabel}》并写入。` : `已追加到《${turn.appliedLabel}》。`}</p>
          : <NoteMarkdown content={turn.reply} />}
        {turn.appendText && <div className="assistant-append-text"><NoteMarkdown content={turn.appendText} /></div>}
        {actions?.(turn)}
      </div>
    </li>)}
  </ol>;
}

// 2026-12-08：窗口变小或重启时把面板限制在可见区域。
function fitPanel(rect: PanelRect): PanelRect {
  const availableWidth = Math.max(1, window.innerWidth - margin * 2);
  const availableHeight = Math.max(1, window.innerHeight - margin * 2);
  const width = Math.min(availableWidth, Math.max(minPanelWidth, rect.width));
  const height = Math.min(availableHeight, Math.max(minPanelHeight, rect.height));
  return {
    x: Math.max(margin, Math.min(window.innerWidth - width - margin, rect.x)),
    y: Math.max(margin, Math.min(window.innerHeight - height - margin, rect.y)),
    width, height,
  };
}

function readPanel(): PanelRect | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(panelKey) ?? "null") as PanelRect | null;
    if (saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return fitPanel(saved);
  } catch { /* 2026-12-08：位置记录不可用时以形象为初始锚点。 */ }
}

// function resizePanel(rect: PanelRect, dx: number, dy: number): PanelRect {
// 2026-12-08：左上角以右下角为锚点，保留最小尺寸与视窗边界。
function resizePanel(rect: PanelRect, dx: number, dy: number, corner: ResizeCorner): PanelRect {
  if (corner === "top-left") {
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    const width = Math.min(right - margin, Math.max(minPanelWidth, rect.width - dx));
    const height = Math.min(bottom - margin, Math.max(minPanelHeight, rect.height - dy));
    return fitPanel({ x: right - width, y: bottom - height, width, height });
  }
  return fitPanel({
    ...rect,
    width: Math.min(rect.width + dx, window.innerWidth - margin - rect.x),
    height: Math.min(rect.height + dy, window.innerHeight - margin - rect.y),
  });
}

// 2026-12-08：从当前备忘录目录渲染两级树，在有待写内容时提供选择和创建操作。
function AssistantNoteTree({ turn, busy, onWrite }: {
  turn: AssistantTurn;
  busy: boolean;
  onWrite?: (target: WriteTarget) => void;
}) {
  const notes = useQuery({ queryKey: courseNotesKey, queryFn: desktop.listCourseNotes, refetchOnMount: "always" });
  const [expanded, setExpanded] = useState(() => new Set(turn.targets.flatMap(({ id }) =>
    id.includes("/") ? [id.split("/")[0]] : [])));
  const [creating, setCreating] = useState(() => Boolean(turn.newNote && onWrite));
  const [title, setTitle] = useState(turn.newNote?.title ?? "");
  const [folder, setFolder] = useState(turn.newNote?.folder ?? "");
  const folders = notes.data?.folders ?? [];
  const documents = notes.data?.notes ?? [];
  const destination = folders.find((name) => name.toLowerCase() === folder.toLowerCase()) ?? "";

  function renderNote(note: CourseNoteTreeEntry) {
    const label = <><FileText size={15} aria-hidden="true" /><span>{note.title}</span></>;
    return <li key={note.id} className="note-tree-row">
      {onWrite ? <button type="button" className="note-tree-label note-tree-document"
        title={`追加到 ${note.title}`} disabled={busy || Boolean(turn.targetId && turn.targetId !== note.id)}
        onClick={() => onWrite({ noteId: note.id })}>{label}</button>
        : <div className="note-tree-label note-tree-document" title={note.title}>{label}</div>}
    </li>;
  }

  return <div className="assistant-note-browser">
    {notes.isPending && <p className="muted" role="status">正在读取备忘录…</p>}
    {notes.isError && <p className="notice danger" role="alert">{errorText(notes.error)}</p>}
    {notes.data && <>
      {!folders.length && !documents.length && <p className="muted">暂无文档。</p>}
      <ul className="assistant-note-tree" aria-label="备忘录文档树">
        {folders.map((name) => {
          const open = expanded.has(name);
          const children = documents.filter((note) => note.folder === name);
          return <li key={name} className="note-tree-row">
            <button type="button" className="note-tree-label note-tree-folder" aria-expanded={open} title={name}
              onClick={() => setExpanded((current) => {
                const next = new Set(current);
                if (open) next.delete(name);
                else next.add(name);
                return next;
              })}>
              {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
              <span>{name}</span>
            </button>
            {open && <ul className="note-tree-children">
              {children.length ? children.map(renderNote) : <li className="note-tree-empty">空文件夹</li>}
            </ul>}
          </li>;
        })}
        {documents.filter((note) => note.folder === null).map(renderNote)}
      </ul>
      {onWrite && (creating ? <form className="assistant-note-create" onSubmit={(event) => {
        event.preventDefault();
        if (!busy && title.trim()) onWrite({ title: title.trim(), folder: destination || null });
      }}>
        <select aria-label="保存位置" value={destination} disabled={busy} onChange={(event) => setFolder(event.currentTarget.value)}>
          <option value="">根目录</option>
          {folders.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <input aria-label="文档标题" placeholder="文档标题" value={title} maxLength={120} required autoFocus
          disabled={busy} onChange={(event) => setTitle(event.currentTarget.value)} />
        <div className="table-actions">
          <button className="button secondary" type="button" disabled={busy} onClick={() => setCreating(false)}>取消</button>
          <button className="button primary" type="submit" disabled={busy || !title.trim()}>创建并写入</button>
        </div>
      </form> : <button type="button" className="button secondary assistant-new-note" disabled={busy}
        onClick={() => setCreating(true)}><Plus size={15} aria-hidden="true" />新建文档</button>)}
    </>}
  </div>;
}

// 2026-12-08：浮窗固定在应用外壳，拖动和切页时保留会话。
// export function AssistantOverlay() {
// 2026-12-08：会话树可以请求在指定位置开启新会话。
// export function AssistantOverlay({ newSessionRequest }: { newSessionRequest?: NewSessionRequest }) {
// 2026-12-10：助手用当前正文的高度设置默认浮窗尺寸。
export function AssistantOverlay({ mainContent, newSessionRequest }: {
  mainContent: RefObject<HTMLElement>;
  newSessionRequest?: NewSessionRequest;
}) {
  const cache = useQueryClient();
  const heading = useId();
  const panelId = useId();
  // 2026-12-08：历史切换菜单独立控制，不影响当前对话的输入状态。
  const pickerId = useId();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [newFolderId, setNewFolderId] = useState<number | null>(null);
  const handledNewSession = useRef<NewSessionRequest | undefined>(undefined);
  const sessionDrafts = useRef(new Map<string, string>());
  const historyButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // 2026-12-10：停靠状态和宽度在切换模块、关闭再打开时保留。
  const [pinned, setPinned] = useState(false);
  const [dockWidth, setDockWidth] = useState(defaultPanelWidth);
  const docked = open && pinned;
  const panel = useRef<HTMLElement>(null);
  const dockDrag = useRef<{ pointerId: number; startX: number; width: number }>();
  const restoreAvatarFocus = useRef(false);
  // 2026-12-08：单独控制本轮是否使用页面上下文，普通对话流程保持一致。
  // const [includePage, setIncludePage] = useState(true);
  // 2026-12-10：页面资料只随明确授权的这一条消息发送。
  // const [sharedPage, setSharedPage] = useState<AssistantPageContext>();
  // 2026-12-10：同一份授权同时锁定资料快照和用户看到的目标模型。
  // const [sharedPage, setSharedPage] = useState<{ page: AssistantPageContext; destination: { id: number; name: string; baseUrl: string; model: string } }>();
  // 2026-12-10：已授权的快照在重试时继续使用。
  const [sharedPage, setSharedPage] = useState<SharedPage>();
  const pageLabel = useAssistantPageLabel();
  // 2026-12-10：附带页面资料前展示当前模型连接。
  const modelConnections = useQuery({ queryKey: ["ai-model-connections"], queryFn: desktop.aiModels, enabled: open });
  const activeConnection = modelConnections.data?.find((connection) => connection.active);
  const [position, setPosition] = useState(readPosition);
  // 2026-12-08：拖动过的窗口独立保留，不跟随形象重新定位。
  const [panelRect, setPanelRect] = useState(readPanel);
  const panelGesture = useRef<PanelGesture | undefined>(undefined);
  const [sessionId, setSessionId] = useState("");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  // const request = useRef<{ sessionId: string; text: string; id: string } | undefined>(undefined);
  // 2026-12-10：区分修改了附带资料的新发送和同一轮重试。
  const request = useRef<{ sessionId: string; text: string; id: string; sharedPage?: SharedPage }>();
  const inFlight = useRef(false);
  const avatar = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; origin: Position; start: Position; moved: boolean } | undefined>(undefined);
  const dragged = useRef(false);
  const turns = useQuery({
    queryKey: assistantTurnsKey(sessionId), queryFn: () => desktop.listAssistantTurns(sessionId), enabled: Boolean(sessionId),
  });
  // 2026-12-08：仅在浮窗切换历史时查询会话菜单。
  const sessions = useQuery({
    queryKey: assistantSessionsKey, queryFn: desktop.listAssistantSessions, enabled: open && historyOpen,
  });
  const folders = useQuery({
    queryKey: assistantFoldersKey, queryFn: desktop.listAssistantFolders, enabled: open && historyOpen,
  });
  const append = useMutation({
    mutationKey: assistantAppendKey,
    mutationFn: ({ sessionId, turnId, noteId }: AppendRequest) => {
      if (cache.getQueryData(courseNoteDraftKey(noteId))) {
        throw new Error("此文档正在编辑。请先保存或取消草稿，再重试写入。");
      }
      return desktop.applyAssistantAppend(sessionId, turnId, noteId);
    },
  });
  const busy = sending || append.isPending;

  // 2026-12-08：普通新建和从历史树新建共用同一会话切换逻辑。
  const startNewSession = useCallback((folderId: number | null) => {
    if (sessionId) sessionDrafts.current.set(sessionId, draft);
    setSessionId("");
    setNewFolderId(folderId);
    setDraft("");
    // 2026-12-10：新会话重新取得页面资料的授权。
    setSharedPage(undefined);
    setError("");
    setHistoryOpen(false);
    request.current = undefined;
    setOpen(true);
    input.current?.focus();
  }, [draft, sessionId]);

  useEffect(() => {
    if (!newSessionRequest || busy || newSessionRequest === handledNewSession.current) return;
    handledNewSession.current = newSessionRequest;
    startNewSession(newSessionRequest.folderId);
  }, [busy, newSessionRequest, startNewSession]);

  useEffect(() => {
    // function resize() { setPosition((current) => keepOnScreen(current)); }
    // 2026-12-08：主窗口变化后让形象和对话框留在窗口内。
    function resize() {
      setPosition((current) => keepOnScreen(current));
      setPanelRect((current) => current && fitPanel(current));
    }
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(() => {
    if (open) input.current?.focus();
    // 2026-12-10：关闭停靠栏后，等虚拟形象重新显示再把焦点还给它。
    else if (restoreAvatarFocus.current) {
      restoreAvatarFocus.current = false;
      avatar.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    if (open && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [open, pending, turns.data]);

  // 2026-12-08：独立历史页删除当前会话时，保留输入内容并切换到新对话。
  useEffect(() => {
    if (sessionId && !busy && turns.data?.length === 0) {
      setSessionId("");
      // 2026-12-08：被删除的会话切换到根目录的新对话。
      setNewFolderId(null);
      sessionDrafts.current.delete(sessionId);
      request.current = undefined;
    }
  }, [busy, sessionId, turns.data]);

  function close() {
    setOpen(false);
    // 2026-12-10：关闭对话框时撤回待发送的页面资料。
    setSharedPage(undefined);
    // 2026-12-08：关闭浮窗时收起历史菜单。
    setHistoryOpen(false);
    // avatar.current?.focus();
    // 2026-12-10：停靠时形象暂时隐藏，关闭后的焦点由打开状态的 effect 恢复。
    restoreAvatarFocus.current = true;
  }

  // 2026-12-08：切换会话时恢复该会话的草稿，继续使用原会话 ID。
  function selectHistory(id: string) {
    if (id !== sessionId) {
      // 2026-12-10：切换历史会话时撤回上一会话待发送的资料。
      setSharedPage(undefined);
      if (sessionId) sessionDrafts.current.set(sessionId, draft);
      setSessionId(id);
      setNewFolderId(null);
      setDraft(sessionDrafts.current.get(id) ?? "");
      setError("");
      request.current = undefined;
    }
    setHistoryOpen(false);
    input.current?.focus();
  }

  async function updateTurn(activeId: string, turn: AssistantTurn) {
    const key = assistantTurnsKey(activeId);
    await cache.cancelQueries({ queryKey: key });
    cache.setQueryData<AssistantTurn[]>(key, (previous) => {
      const items = previous ?? [];
      return items.some((item) => item.id === turn.id)
        ? items.map((item) => item.id === turn.id ? turn : item)
        : [...items, turn];
    });
    void cache.invalidateQueries({ queryKey: key });
    void cache.invalidateQueries({ queryKey: assistantSessionsKey });
  }

  async function apply(activeId: string, turn: AssistantTurn, noteId: string) {
    const result = await append.mutateAsync({ sessionId: activeId, turnId: turn.id, noteId });
    await updateTurn(activeId, result);
    await cache.invalidateQueries({ queryKey: courseNoteKey(result.targetId ?? noteId) });
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setPending(text);
    setError("");
    const previous = request.current;
    const activeId = sessionId || (previous?.text === text ? previous.sessionId : crypto.randomUUID());
    // const id = previous?.text === text && previous.sessionId === activeId ? previous.id : crypto.randomUUID();
    // request.current = { sessionId: activeId, id, text };
    // 2026-12-10：消费本轮授权，下一轮可以重新选取页面快照。
    // setSharedPage(undefined);
    // 2026-12-10：重试保留已授权的页面资料，只有发送内容和资料相同才沿用旧请求号。
    const id = previous?.text === text && previous.sessionId === activeId && previous.sharedPage === sharedPage
      ? previous.id : crypto.randomUUID();
    request.current = { sessionId: activeId, id, text, sharedPage };
    try {
      // const turn = await desktop.sendAssistantMessage(activeId, id, text);
      // 2026-12-08：续写使用已存在会话，阻止在历史页删除后自动恢复。
      // const turn = await desktop.sendAssistantMessage(activeId, id, text, Boolean(sessionId));
      // 2026-12-08：新会话的首条消息和文件夹归属一起提交。
      // const turn = await desktop.sendAssistantMessage(activeId, id, text, Boolean(sessionId), newFolderId);
      // 2026-12-08：发送时读页面快照，切页或编辑后不复用上一次的页面状态。
      // const turn = await desktop.sendAssistantMessage(
      //   activeId, id, text, Boolean(sessionId), newFolderId, includePage ? readAssistantPageContext() : undefined,
      // );
      // 2026-12-10：只使用用户明确选取并看到来源的页面快照。
      // const turn = await desktop.sendAssistantMessage(activeId, id, text, Boolean(sessionId), newFolderId, sharedPage);
      // 2026-12-10：发送前由后端检查当前模型仍与本轮授权一致。
      const turn = await desktop.sendAssistantMessage(activeId, id, text, Boolean(sessionId), newFolderId, sharedPage?.page, sharedPage?.destination);
      // 2026-12-10：收到本轮回复后才消费页面授权，发送失败可直接重试。
      setSharedPage((current) => current === sharedPage ? undefined : current);
      await updateTurn(activeId, turn);
      sessionDrafts.current.delete(sessionId);
      setSessionId(activeId);
      setNewFolderId(null);
      setDraft("");
      setPending("");
      request.current = undefined;
      // if (!turn.appliedLabel && turn.targets.length === 1) {
      // 2026-12-08：已明确指定唯一文档时继续直接追加。
      if (!turn.appliedLabel && !turn.showTree && turn.targets.length === 1) {
        await apply(activeId, turn, turn.targets[0].id);
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setPending("");
      setSending(false);
      inFlight.current = false;
    }
  }

  // async function chooseTarget(turn: AssistantTurn, noteId: string) {
  // 2026-12-08：用同一个交互状态处理点选追加和提交新建表单。
  async function chooseTarget(turn: AssistantTurn, target: WriteTarget) {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError("");
    try {
      // await apply(sessionId, turn, noteId);
      // 2026-12-08：新建成功后刷新备忘录目录，提交失败则保留表单。
      if ("noteId" in target) {
        await apply(sessionId, turn, target.noteId);
      } else {
        const result = await desktop.createAssistantNote(sessionId, turn.id, target.title, target.folder);
        await updateTurn(sessionId, result);
        await cache.invalidateQueries({ queryKey: courseNotesKey });
        if (result.targetId) await cache.invalidateQueries({ queryKey: courseNoteKey(result.targetId) });
      }
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSending(false);
      inFlight.current = false;
    }
  }

  // const panelWidth = Math.min(384, window.innerWidth - margin * 2);
  // const panelLeft = Math.max(margin, Math.min(window.innerWidth - panelWidth - margin, position.x + avatarWidth - panelWidth));
  // const avatarTop = window.innerHeight - position.y;
  // const above = avatarTop < window.innerHeight * 0.55;
  // 2026-12-08：首次打开靠近形象，拖动标题栏或缩放后记住面板自身的几何信息。
  // const geometry = panelRect ?? fitPanel({
  //   x: position.x + avatarWidth - 384, y: position.y - 424, width: 384, height: 420,
  // });
  // 2026-12-10：默认高度取模块可见高度的五分之三，并维持浮窗和形象之间的间距。
  const defaultHeight = Math.max(minPanelHeight, (mainContent.current?.clientHeight || window.innerHeight) * 3 / 5);
  const geometry = panelRect ?? fitPanel({
    x: position.x + avatarWidth - defaultPanelWidth,
    y: position.y - defaultHeight - 4,
    width: defaultPanelWidth,
    height: defaultHeight,
  });

  function savePanel(next: PanelRect) {
    setPanelRect(next);
    try { localStorage.setItem(panelKey, JSON.stringify(next)); }
    catch { /* 2026-12-08：本窗口仍保留当前的位置与尺寸。 */ }
  }

  function startPanelGesture(event: PointerEvent<HTMLElement>, mode: PanelGesture["mode"]) {
    if (!event.isPrimary || event.button !== 0) return;
    if (mode === "move" && event.target instanceof Element && event.target.closest("button")) return;
    panelGesture.current = {
      pointerId: event.pointerId, start: { x: event.clientX, y: event.clientY }, rect: geometry, mode,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function updatePanelGesture(event: PointerEvent<HTMLElement>, finish: boolean) {
    const active = panelGesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.start.x;
    const dy = event.clientY - active.start.y;
    const next = active.mode === "move"
      ? fitPanel({ ...active.rect, x: active.rect.x + dx, y: active.rect.y + dy })
      // : resizePanel(active.rect, dx, dy);
      // 2026-12-08：使用实际被拖动的角来确定缩放方向。
      : resizePanel(active.rect, dx, dy, active.mode);
    if (finish) {
      panelGesture.current = undefined;
      // 2026-12-08：拖回起始坐标后也保存最终位置。
      if (dx || dy || panelRect) savePanel(next);
    } else if (dx || dy || panelRect) {
      setPanelRect(next);
    }
  }

  const panelPointerHandlers = {
    onPointerMove: (event: PointerEvent<HTMLElement>) => updatePanelGesture(event, false),
    onPointerUp: (event: PointerEvent<HTMLElement>) => updatePanelGesture(event, true),
    onLostPointerCapture: () => { panelGesture.current = undefined; },
  };
  // 2026-12-08：键盘和指针经过同一套两角缩放逻辑。
  function resizeWithKeyboard(event: KeyboardEvent<HTMLButtonElement>, corner: ResizeCorner) {
    const step = event.shiftKey ? 32 : 8;
    const dx = event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0;
    const dy = event.key === "ArrowDown" ? step : event.key === "ArrowUp" ? -step : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    savePanel(resizePanel(geometry, dx, dy, corner));
  }
  // 2026-12-10：分隔条从停靠栏的实际宽度开始拖动，命中宽度限制后也能继续调整。
  function startDockResize(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || !panel.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dockDrag.current = { pointerId: event.pointerId, startX: event.clientX, width: panel.current.getBoundingClientRect().width };
  }

  function moveDockResize(event: PointerEvent<HTMLDivElement>) {
    const drag = dockDrag.current;
    if (drag?.pointerId === event.pointerId) setDockWidth(drag.width + drag.startX - event.clientX);
  }

  function resizeDockWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 32 : 8;
    const delta = event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0;
    if (!delta || !panel.current) return;
    event.preventDefault();
    setDockWidth(panel.current.getBoundingClientRect().width + delta);
  }

  // return <div className="assistant-overlay" onKeyDown={(event) => {
  // 2026-12-10：打开且固定时才为助手分配独立的工作区网格列。
  return <div className="assistant-overlay" data-docked={docked || undefined} onKeyDown={(event) => {
    if (open && event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      // close();
      // 2026-12-08：历史菜单打开时先关闭菜单。
      if (historyOpen) {
        setHistoryOpen(false);
        historyButton.current?.focus();
      } else close();
    }
  }}>
    {/* {open && <section className="card assistant-panel" id={panelId} role="dialog" aria-labelledby={heading}
      style={{ width: panelWidth, left: panelLeft, bottom: above ? avatarTop + 4 : margin,
        maxHeight: above ? window.innerHeight - avatarTop - margin : window.innerHeight - margin * 2 }}> */}
    {/* 2026-12-08：浮窗按自身几何信息定位，标题栏拖动不阻塞主界面。 */}
    {/* {open && <section className="card assistant-panel" id={panelId} role="dialog" aria-labelledby={heading}
      style={{ width: geometry.width, height: geometry.height, left: geometry.x, top: geometry.y }}> */}
    {/* 2026-12-10：停靠栏沿用练习分隔条，切换布局时保留同一个对话窗口。 */}
    {docked && <div className="assistant-pane-splitter" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label="调整模块与助手宽度" aria-controls={panelId}
      onPointerDown={startDockResize} onPointerMove={moveDockResize}
      onLostPointerCapture={(event) => {
        if (dockDrag.current?.pointerId === event.pointerId) dockDrag.current = undefined;
      }} onKeyDown={resizeDockWithKeyboard} />}
    {open && <section ref={panel} className={`card assistant-panel${docked ? " assistant-panel-docked" : ""}`}
      id={panelId} role={docked ? undefined : "dialog"} aria-labelledby={heading}
      style={docked ? { width: Math.max(0, dockWidth) } : { width: geometry.width, height: geometry.height, left: geometry.x, top: geometry.y }}>
      {/* <header className="section-heading assistant-heading"> */}
      {/* <header className="section-heading assistant-heading assistant-panel-title"
        {...panelPointerHandlers} onPointerDown={(event) => startPanelGesture(event, "move")}> */}
      {/* 2026-12-10：停靠状态下宽度由分隔条控制，标题栏只在浮窗状态可拖动。 */}
      <header className="section-heading assistant-heading assistant-panel-title"
        {...(!docked ? panelPointerHandlers : {})}
        onPointerDown={docked ? undefined : (event) => startPanelGesture(event, "move")}>
        <h2 id={heading}>AI 助手</h2>
        <div className="table-actions">
          {/* 2026-12-08：历史会话切换按钮位于新建和关闭按钮的左侧。 */}
          <button ref={historyButton} className="button secondary" type="button" aria-label="切换历史会话" title="切换历史会话"
            aria-expanded={historyOpen} aria-controls={historyOpen ? pickerId : undefined} disabled={busy}
            onClick={() => setHistoryOpen((current) => !current)}><History size={16} aria-hidden="true" /></button>
          {/* <button className="button secondary" type="button" aria-label="新会话" title="新会话"
            disabled={busy} onClick={() => {
              setSessionId("");
              setDraft("");
              setError("");
              request.current = undefined;
              input.current?.focus();
            }}><Plus size={16} aria-hidden="true" /></button> */}
          {/* 2026-12-08：浮窗的新建按钮与文件树使用同一入口。 */}
          <button className="button secondary" type="button" aria-label="新会话" title="新会话"
            disabled={busy} onClick={() => startNewSession(null)}><Plus size={16} aria-hidden="true" /></button>
          {/* 2026-12-10：标题栏图钉切换右侧停靠，当前会话和输入都保留。 */}
          <button className="button secondary assistant-pin" type="button" aria-label="固定助手到右侧" aria-pressed={docked}
            title={docked ? "取消固定" : "固定到右侧"} onClick={() => setPinned((current) => !current)}>
            {docked ? <PinOff size={16} aria-hidden="true" /> : <Pin size={16} aria-hidden="true" />}
          </button>
          <button className="button secondary" type="button" aria-label="关闭" title="关闭" onClick={close}>
            <X size={16} aria-hidden="true" /></button>
        </div>
      </header>
      {/* 2026-12-08：历史会话按最近更新顺序显示，点击后加载完整对话。 */}
      {historyOpen && <div id={pickerId} className="assistant-session-picker">
        {sessions.isPending && <p className="muted" role="status">正在读取会话…</p>}
        {sessions.isError && <p className="notice danger" role="alert">{errorText(sessions.error)}</p>}
        {sessions.data?.length === 0 && <p className="muted">暂无会话。</p>}
        <ul aria-label="历史会话">
          {sessions.data?.map((session) => {
            const folder = folders.data?.find(({ id }) => id === session.folderId)?.name;
            return <li className="note-tree-row" key={session.id}>
              <button type="button" className="note-tree-label" aria-pressed={session.id === sessionId}
                title={folder ? `${folder}/${session.title}` : session.title} disabled={busy} onClick={() => selectHistory(session.id)}>
                <span>{session.title}</span>
                {folder && <small>{folder}</small>}
              </button>
            </li>;
          })}
        </ul>
      </div>}
      <div className="assistant-messages" ref={body} aria-busy={busy}>
        {/* 2026-12-08：切换到尚未加载的会话时显示读取状态。 */}
        {sessionId && turns.isPending && <p className="muted" role="status">正在读取对话…</p>}
        {turns.isError && <p className="notice danger" role="alert">{errorText(turns.error)}</p>}
        {/* 2026-12-08：待选位置的请求直接展示当前树，原单目标按钮保留作重试。 */}
        {/* <Transcript turns={turns.data ?? []} actions={(turn) => !turn.appliedLabel && turn.targets.length > 0 && ...} /> */}
        <Transcript turns={turns.data ?? []} actions={(turn) => !turn.appliedLabel && (turn.showTree ?
          <AssistantNoteTree turn={turn} busy={busy}
            onWrite={turn.appendText ? (target) => void chooseTarget(turn, target) : undefined} /> :
          turn.targets.length > 0 &&
          <div className="assistant-targets">
            {turn.targets.filter((target) => !turn.targetId || target.id === turn.targetId).map((target) =>
              <button key={target.id} className="button secondary" type="button" disabled={busy}
                onClick={() => void chooseTarget(turn, { noteId: target.id })}>
                {turn.targets.length === 1 ? "写入" : target.label}
              </button>)}
          </div>)} />
        {pending && <p className="assistant-user">{pending}</p>}
        {busy && <p className="muted" role="status">处理中…</p>}
      </div>
      {error && <p className="notice danger assistant-error" role="alert">{error}</p>}
      {/* 2026-12-08：单个标记显示页面来源和本轮共享状态。 */}
      {/* {pageLabel && <button className="button secondary assistant-context-toggle" type="button" aria-pressed={includePage}
        disabled={busy} onClick={() => setIncludePage((current) => !current)}
        title={includePage ? "发送时附带当前页面信息，点击关闭" : "点击附带当前页面信息"}>
        {includePage ? `当前页面 · ${pageLabel}` : "当前页面已关闭"}
      </button>} */}
      {/* 2026-12-10：提示实际资料名称和接收模型，笔记正文或草稿单独确认。 */}
      {(pageLabel || sharedPage) && <button className="button secondary assistant-context-toggle" type="button" aria-pressed={Boolean(sharedPage)}
        disabled={busy || (!sharedPage && !activeConnection)} onClick={() => {
          if (sharedPage) { setSharedPage(undefined); return; }
          const page = readAssistantPageContext();
          // if (page?.module === "notes" && !window.confirm(`将「${page.title}」的笔记内容发送给 ${activeConnection?.name}？当前编辑草稿也可能包含在内。`)) return;
          // setSharedPage(page);
          // 2026-12-10：附带资料前记录目的地址，发送时可识别连接切换。
          if (!page || !activeConnection) return;
          const { id, name, baseUrl, model } = activeConnection;
          if (page.module === "notes" && !window.confirm(`将「${page.title}」的笔记内容发送给 ${name}（${model}）？当前编辑草稿也可能包含在内。`)) return;
          setSharedPage({ page, destination: { id, name, baseUrl, model } });
        // }} title={sharedPage ? `${sharedPage.page.title} → ${sharedPage.destination.name}（${sharedPage.destination.model}），点击移除`
        // 2026-12-10：已附带的写作页有题图时，在提示中说明图表数据范围。
        }} title={sharedPage ? [
          `${sharedPage.page.title} → ${sharedPage.destination.name}（${sharedPage.destination.model}），点击移除`,
          sharedPage.page.module === "writing" ? sharedPage.page.data.chartData : undefined,
        ].filter(Boolean).join("\n")
          : `附带页面资料到 ${activeConnection?.name ?? "当前模型"}`}>
        {sharedPage ? `已附带 · ${sharedPage.page.title}` : `附带 · ${pageLabel}`}
      </button>}
      {/* <form className="assistant-compose" onSubmit={(event) => void send(event)}> */}
      {/* 2026-12-10：等待助手回复归档及本轮笔记追加完成。 */}
      <form className="assistant-compose" onSubmit={(event) => void trackWorkspaceWrite(send(event))}>
        <textarea ref={input} aria-label="消息" placeholder="输入消息" value={draft} rows={2} maxLength={4000}
          readOnly={busy} onChange={(event) => setDraft(event.currentTarget.value)} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button className="button primary" type="submit" disabled={busy || !draft.trim()} title="发送" aria-label="发送">
          <Send size={16} aria-hidden="true" /></button>
      </form>
      {/* 2026-12-08：右下角调整尺寸，键盘可用方向键操作。 */}
      {/* <button className="assistant-resize" type="button" title="调整窗口大小" aria-label="调整窗口大小" ... /> */}
      {/* 2026-12-08：左上角和右下角分别调整，另一角保持不动。 */}
      {/* 2026-12-10：浮窗保留角落缩放手柄，停靠后从中间分隔条调整宽度。 */}
      {!docked && <>
        <button className="assistant-resize assistant-resize-top-left" type="button"
          title="从左上角调整窗口大小" aria-label="从左上角调整窗口大小"
          {...panelPointerHandlers} onPointerDown={(event) => startPanelGesture(event, "top-left")}
          onKeyDown={(event) => resizeWithKeyboard(event, "top-left")} />
        <button className="assistant-resize" type="button" title="调整窗口大小" aria-label="调整窗口大小"
          {...panelPointerHandlers} onPointerDown={(event) => startPanelGesture(event, "bottom-right")}
          onKeyDown={(event) => resizeWithKeyboard(event, "bottom-right")} />
      </>}
    </section>}
    {/* 2026-12-10：停靠时隐藏形象，避免盖住正文或对话输入区。 */}
    <button ref={avatar} className="assistant-avatar" type="button" aria-label="AI 助手" title="AI 助手"
      hidden={docked}
      aria-expanded={open} aria-controls={open ? panelId : undefined}
      style={{ left: position.x, top: position.y, width: avatarWidth, height: avatarHeight }}
      onClick={(event) => {
        if (event.detail > 0 && dragged.current) return;
        // setOpen((current) => !current);
        // 2026-12-08：用虚拟形象关闭浮窗时也关闭历史菜单。
        if (open) close();
        else setOpen(true);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        dragged.current = false;
        drag.current = { pointerId: event.pointerId, origin: position, start: { x: event.clientX, y: event.clientY }, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start || start.pointerId !== event.pointerId) return;
        const x = event.clientX - start.start.x;
        const y = event.clientY - start.start.y;
        if (!start.moved && Math.hypot(x, y) < 5) return;
        start.moved = true;
        dragged.current = true;
        setPosition(keepOnScreen({ x: start.origin.x + x, y: start.origin.y + y }));
      }}
      onPointerUp={(event) => {
        const start = drag.current;
        if (!start || start.pointerId !== event.pointerId) return;
        drag.current = undefined;
        if (start.moved) {
          const next = keepOnScreen({ x: start.origin.x + event.clientX - start.start.x, y: start.origin.y + event.clientY - start.start.y });
          setPosition(next);
          try { localStorage.setItem(positionKey, JSON.stringify(next)); }
          catch { /* 2026-12-08：仍保留本次窗口会话中的位置。 */ }
        }
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}
      onPointerCancel={() => { drag.current = undefined; dragged.current = true; }}>
      <img src={`${import.meta.env.BASE_URL}whale-girl-assistant.png`} alt="" draggable={false} />
    </button>
  </div>;
}

/* 2026-12-08：原内嵌历史列表已迁到独立的 AssistantHistory 模块。
// 2026-12-08：备忘录内的会话列表与只读历史弹窗。
export function AssistantHistory() {
  const [session, setSession] = useState<AssistantSession>();
  const sessions = useQuery({ queryKey: assistantSessionsKey, queryFn: desktop.listAssistantSessions });
  const sessionId = session?.id ?? "";
  const turns = useQuery({
    queryKey: assistantTurnsKey(sessionId), queryFn: () => desktop.listAssistantTurns(sessionId), enabled: Boolean(session),
  });
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
  return <>
    <header className="section-heading"><h2>AI 会话</h2></header>
    {sessions.isPending && <p className="muted" role="status">正在读取会话…</p>}
    {sessions.isError && <p className="notice danger" role="alert">{errorText(sessions.error)}</p>}
    {sessions.data?.length === 0 && <p className="muted">暂无会话。</p>}
    <ul className="course-notes-items assistant-session-list" aria-label="AI 会话列表">
      {sessions.data?.map((item) => <li key={item.id} className="note-tree-row">
        <button className="note-tree-label" type="button" onClick={() => {
          setSession(item);
          dialog.current?.showModal();
        }}>
          <MessageCircle size={16} aria-hidden="true" />
          <span>{item.title}</span>
          <time dateTime={new Date(item.updatedAt * 1000).toISOString()}>{date.format(item.updatedAt * 1000)}</time>
        </button>
      </li>)}
    </ul>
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
  </>;
}
*/
