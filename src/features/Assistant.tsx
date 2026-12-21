// 2026-12-19：助手侧栏处理当前对话，独立的 AI 会话入口用于浏览历史。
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
// import { useCallback, useEffect, useId, useRef, useState } from "react";
// 2026-12-20：口语作答区出现、校对或调整尺寸时，浮窗在绘制前避开作答区。
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
// import type { FormEvent, ReactNode } from "react";
// 2026-12-08：标题栏和右下角用指针事件移动或调整对话框。
// import type { FormEvent, PointerEvent, ReactNode } from "react";
// 2026-12-08：两个缩放角共用键盘操作。
// import type { FormEvent, KeyboardEvent, PointerEvent, ReactNode } from "react";
// 2026-12-10：通过正文引用读取实际可见高度。
import type { FormEvent, KeyboardEvent, PointerEvent, ReactNode, RefObject } from "react";
// 2026-12-12：会话来源取首条消息发送时的路由，适用于没有附带页面的对话。
import { useLocation } from "react-router-dom";
// import { assistantSessionModuleForPath, type AssistantSessionModule } from "../domain/assistantSession";
// 2026-12-12：浮窗按模块显示会话和对应的名称。
import { assistantSessionModuleForPath, assistantSessionModules, type AssistantSessionModule } from "../domain/assistantSession";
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
// import { readAssistantPageContext, useAssistantPageLabel } from "../services/assistantContext";
// 2026-12-12：监听具体题页，切换同模块页面时也能撤回附带资料。
import { readAssistantPageContext, useAssistantPageProvider } from "../services/assistantContext";
// 2026-12-10：发送前用明确选取的一次性页面快照授权资料共享。
import type { AssistantPageContext } from "../services/assistantContext";
// 2026-12-10：备份和重置不与正在归档的助手对话交错。
// 2026-12-19：授权限定到当前工作区，页面附件与请求随工作区卸载。
import { trackWorkspaceWrite } from "../services/workspaceWrites";
import { practiceGrantKey, practiceModelKey } from "../services/workspaceWrites";
import { useWorkspace } from "../components/WorkspaceGuard";
// 2026-12-13：真题权限独立于当前题页附件，并随接收模型连接保存。
// import { createPracticeReader, maxPracticeQueries } from "../services/assistantPractice";
// 2026-12-13：限制单轮随模型传输的资料量。
import { boundPracticeResult, createPracticeReader, maxPracticeQueries } from "../services/assistantPractice";
// import type { AiModelConnection } from "../services/desktop";
// 2026-12-19：授权标识的类型约束已移至 workspaceWrites。
// 由 practiceModelKey 校验模型字段。
// 2026-12-13：助手的文档选择器与备忘录共用相对路径和树分组。
import { courseNoteAncestors, courseNoteFolderName, courseNoteParent, indexCourseNoteTree } from "../domain/courseNoteTree";

const avatarWidth = 76;
const avatarHeight = 100;
const margin = 12;
const positionKey = "ietls4pass-assistant-position";
// 2026-12-13：本机记住用户已授权的连接地址和模型。
// const practiceGrantKey = "ietls4pass-assistant-practice-grants";
// const practiceModelKey = ({ id, baseUrl, model }: Pick<AiModelConnection, "id" | "baseUrl" | "model">) =>
// JSON.stringify([id, baseUrl, model]);
// 2026-12-19：旧版仅按模型识别的授权不再匹配。

// function readPracticeGrants(): string[] {
// 2026-12-19：旧授权和非本工作区授权不进入新会话的内存列表。
function readPracticeGrants(generation: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(practiceGrantKey) ?? "[]");
    // return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string") : [];
    const prefix = "[" + JSON.stringify(generation) + ",";
    return Array.isArray(value) ? value.filter((key): key is string => typeof key === "string" && key.startsWith(prefix)) : [];
  } catch { return []; }
}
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
// type SharedPage = { page: AssistantPageContext; destination: { id: number; name: string; baseUrl: string; model: string } };
// 2026-12-12：把附带权限绑定到选中的页面实例和模型目的地。
type SharedPage = {
  page: AssistantPageContext;
  provider: NonNullable<ReturnType<typeof useAssistantPageProvider>>;
  destination: { id: number; name: string; baseUrl: string; model: string };
};
// 2026-12-12：各模块独立记住会话、草稿和发送结果，AI 会话页可打开任意归档。
type AssistantViewKey = AssistantSessionModule | "history";
type AssistantConversationView = { sessionId?: string; newFolderId: number | null; draft: string; pending: string; error: string };
const emptyConversationView: AssistantConversationView = { newFolderId: null, draft: "", pending: "", error: "" };
type AssistantMessageRequest = {
  sessionId: string; text: string; id: string; sharedPage?: SharedPage; page?: AssistantPageContext;
  originModule?: AssistantSessionModule;
};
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
// function fitPanel(rect: PanelRect): PanelRect {
// 2026-12-20：仅在口语答复区可见时限制浮窗下沿，沿用原有尺寸和拖动规则。
function fitPanel(rect: PanelRect, bottom = window.innerHeight): PanelRect {
  const availableWidth = Math.max(1, window.innerWidth - margin * 2);
  // const availableHeight = Math.max(1, window.innerHeight - margin * 2);
  const availableHeight = Math.max(1, bottom - margin * 2);
  const width = Math.min(availableWidth, Math.max(minPanelWidth, rect.width));
  const height = Math.min(availableHeight, Math.max(minPanelHeight, rect.height));
  return {
    x: Math.max(margin, Math.min(window.innerWidth - width - margin, rect.x)),
    // y: Math.max(margin, Math.min(window.innerHeight - height - margin, rect.y)),
    y: Math.max(margin, Math.min(bottom - height - margin, rect.y)),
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
  // const [expanded, setExpanded] = useState(() => new Set(turn.targets.flatMap(({ id }) =>
  //   id.includes("/") ? [id.split("/")[0]] : [])));
  // 2026-12-13：待写入的笔记可能在子目录，默认展开其完整路径。
  const [expanded, setExpanded] = useState(() => new Set(turn.targets.flatMap(({ id }) =>
    courseNoteAncestors(courseNoteParent(id)))));
  const [creating, setCreating] = useState(() => Boolean(turn.newNote && onWrite));
  const [title, setTitle] = useState(turn.newNote?.title ?? "");
  const [folder, setFolder] = useState(turn.newNote?.folder ?? "");
  const folders = notes.data?.folders ?? [];
  const documents = notes.data?.notes ?? [];
  // const destination = folders.find((name) => name.toLowerCase() === folder.toLowerCase()) ?? "";
  // 2026-12-13：按实际目录匹配模型指定的位置，缺少目标路径时等待用户选定。
  const destination = folder ? folders.find((name) => name.toLowerCase() === folder.toLowerCase()) : "";
  const { foldersByParent, notesByFolder } = indexCourseNoteTree(folders, documents);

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
        {/* {folders.map((name) => { ... })} */}
        {/* 2026-12-13：按真正的父子关系浏览文档，根目录和任意子目录使用同一个追加入口。 */}
        {(foldersByParent.get(null) ?? []).map(function renderFolder(name): ReactNode {
          const open = expanded.has(name);
          // const children = documents.filter((note) => note.folder === name);
          const children = foldersByParent.get(name) ?? [];
          const entries = notesByFolder.get(name) ?? [];
          return <li key={name} className="note-tree-row">
            <button type="button" className="note-tree-label note-tree-folder" aria-expanded={open} title={name}
              onClick={() => setExpanded((current) => {
                const next = new Set(current);
                if (open) next.delete(name);
                else next.add(name);
                return next;
              })}>
              {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
              {/* <span>{name}</span> */}
              <span>{courseNoteFolderName(name)}</span>
            </button>
            {open && <ul className="note-tree-children">
              {/* {children.length ? children.map(renderNote) : <li className="note-tree-empty">空文件夹</li>} */}
              {children.map(renderFolder)}
              {entries.map(renderNote)}
              {!children.length && !entries.length && <li className="note-tree-empty">空文件夹</li>}
            </ul>}
          </li>;
        })}
        {/* {documents.filter((note) => note.folder === null).map(renderNote)} */}
        {(notesByFolder.get(null) ?? []).map(renderNote)}
      </ul>
      {onWrite && (creating ? <form className="assistant-note-create" onSubmit={(event) => {
        event.preventDefault();
        // if (!busy && title.trim()) onWrite({ title: title.trim(), folder: destination || null });
        // 2026-12-13：子目录不存在时保留选择表单，让用户确认实际位置。
        if (!busy && destination !== undefined && title.trim()) onWrite({ title: title.trim(), folder: destination || null });
      }}>
        {/* <select aria-label="保存位置" value={destination} disabled={busy} onChange={(event) => setFolder(event.currentTarget.value)}> */}
        <select aria-label="保存位置" value={destination ?? folder} disabled={busy} onChange={(event) => setFolder(event.currentTarget.value)}>
          {destination === undefined && <option value={folder} disabled>{folder}（请选择已有目录）</option>}
          <option value="">根目录</option>
          {folders.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <input aria-label="文档标题" placeholder="文档标题" value={title} maxLength={120} required autoFocus
          disabled={busy} onChange={(event) => setTitle(event.currentTarget.value)} />
        <div className="table-actions">
          <button className="button secondary" type="button" disabled={busy} onClick={() => setCreating(false)}>取消</button>
          {/* <button className="button primary" type="submit" disabled={busy || !title.trim()}>创建并写入</button> */}
          <button className="button primary" type="submit" disabled={busy || destination === undefined || !title.trim()}>创建并写入</button>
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
  // 2026-12-12：全局助手随路由更新首条消息可归入的模块。
  // const { pathname } = useLocation();
  // 2026-12-20：口语列表与练习共用路径，切换话题后需重新观察新挂载的正文。
  const { pathname, search } = useLocation();
  // 2026-12-12：AI 会话页保留全部历史入口，学习页使用所在模块的上下文。
  const module = assistantSessionModuleForPath(pathname);
  const viewKey: AssistantViewKey = pathname.replace(/\/+$/, "") === "/assistant-history" ? "history" : module;
  const cache = useQueryClient();
  const workspace = useWorkspace();
  const heading = useId();
  const panelId = useId();
  // 2026-12-08：历史切换菜单独立控制，不影响当前对话的输入状态。
  const pickerId = useId();
  const [historyOpen, setHistoryOpen] = useState(false);
  // const [newFolderId, setNewFolderId] = useState<number | null>(null);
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
  // const [sharedPage, setSharedPage] = useState<SharedPage>();
  // const pageLabel = useAssistantPageLabel();
  // 2026-12-12：只在仍处于已选择的题页和模型时展示“已附带”。
  const [selectedPage, setSharedPage] = useState<SharedPage>();
  const pageProvider = useAssistantPageProvider();
  const pageLabel = pageProvider?.label;
  // 2026-12-10：附带页面资料前展示当前模型连接。
  const modelConnections = useQuery({ queryKey: ["ai-model-connections"], queryFn: desktop.aiModels, enabled: open });
  const activeConnection = modelConnections.data?.find((connection) => connection.active);
  // 2026-12-13：可以在任何模块提问，本轮仅向已授权的当前模型提供查询结果。
  // const [practiceGrants, setPracticeGrants] = useState(readPracticeGrants);
  const [practiceGrants, setPracticeGrants] = useState(() => readPracticeGrants(workspace.generation));
  // const grant = activeConnection && practiceModelKey(activeConnection);
  const grant = workspace.generation && activeConnection && practiceModelKey(workspace.generation, activeConnection);
  const practiceDestination = activeConnection && grant && practiceGrants.includes(grant) ? activeConnection : undefined;

  // function togglePracticeAccess() {
  async function togglePracticeAccess() {
    if (!activeConnection || !grant) return;
    const { name, model } = activeConnection;
    // if (!practiceDestination && !window.confirm(
    // `允许 ${name}（${model}）在你提问时读取四科真题资料？相关题库内容、练习记录和做题笔记会发给此模型。`,
    // )) return;
    if (!practiceDestination && !await workspace.confirm(
      // `允许 ${name}（${model}）按需读取本工作区的四科题库、练习记录、复盘笔记和生词？提问时会向此模型发送相关资料。仅在本工作区记住此授权。`, "允许查询",
      // 2026-12-20：授权前说明新增报告范围、接收服务和阅读摘要限制。
      `允许 ${name}（${model} · ${activeConnection.baseUrl}）按提问查询并接收本工作区的四科题库、练习记录、复盘笔记、生词和分析摘要？包括进行中的口语反馈、阅读本机正确率和每份最多 1600 字的阅读 AI 反馈。查询报告不附带整篇阅读原文。仅在本工作区记住此授权。`, "允许查询",
    )) return;
    const next = practiceDestination ? practiceGrants.filter((key) => key !== grant) : [...practiceGrants, grant];
    try { localStorage.setItem(practiceGrantKey, JSON.stringify(next)); } catch { /* 当前打开的应用内仍可使用。 */ }
    setPracticeGrants(next);
  }
  // 2026-12-12：更换题页、连接、地址或模型后须重新附带当前资料。
  const sharedPage = selectedPage && selectedPage.provider === pageProvider && activeConnection
    && selectedPage.destination.id === activeConnection.id
    && selectedPage.destination.baseUrl === activeConnection.baseUrl
    && selectedPage.destination.model === activeConnection.model ? selectedPage : undefined;
  useEffect(() => {
    // if (selectedPage && !sharedPage) setSharedPage(undefined);
    // 2026-12-12：只在确认切换题页或模型后撤回附件，模型列表加载期间保留选择。
    if (selectedPage && (selectedPage.provider !== pageProvider || (modelConnections.isSuccess && !sharedPage))) {
      setSharedPage(undefined);
    }
  // }, [selectedPage, sharedPage]);
  }, [modelConnections.isSuccess, pageProvider, selectedPage, sharedPage]);
  // 2026-12-12：显示本节实际附带了多少句原文，让使用者能在发送前核对资料范围。
  const listeningData = sharedPage?.page.module === "listening" ? sharedPage.page.data : undefined;
  const transcript = listeningData?.transcript;
  const transcriptCount = Array.isArray(transcript) ? transcript.length : 0;
  const listeningAttachmentLabel = listeningData && (transcriptCount
    ? `已附带本节题目和原文 · ${transcriptCount} 句${listeningData.transcriptStatus === "partial" ? "（部分）" : ""}`
    : "已附带本节题目 · 缺原文");
  const [position, setPosition] = useState(readPosition);
  // 2026-12-08：拖动过的窗口独立保留，不跟随形象重新定位。
  const [panelRect, setPanelRect] = useState(readPanel);
  // 2026-12-20：作答表单按练习阶段挂载，监测其实际边界，不改变口语输入状态或持久化的浮窗偏好。
  const [answerTop, setAnswerTop] = useState<number>();
  useLayoutEffect(() => {
    const main = mainContent.current;
    if (!main || module !== "speaking" || docked) {
      setAnswerTop(undefined);
      return;
    }
    let answer: HTMLElement | null | undefined;
    function measure() {
      const rect = answer?.getBoundingClientRect();
      setAnswerTop(rect && rect.bottom > 0 && rect.top < window.innerHeight ? Math.floor(rect.top) : undefined);
    }
    const sizes = new ResizeObserver(measure);
    sizes.observe(main);
    function watchAnswer() {
      const form = main?.querySelector<HTMLElement>(".speaking-answer") ?? null;
      if (form === answer) return;
      if (answer) sizes.unobserve(answer);
      answer = form;
      if (answer) sizes.observe(answer);
      measure();
    }
    watchAnswer();
    const changes = new MutationObserver(watchAnswer);
    changes.observe(main, { childList: true, subtree: true });
    main.addEventListener("scroll", measure, true);
    return () => {
      sizes.disconnect();
      changes.disconnect();
      main.removeEventListener("scroll", measure, true);
    };
  }, [mainContent, module, pathname, search, docked]);
  const panelGesture = useRef<PanelGesture | undefined>(undefined);
  // const [sessionId, setSessionId] = useState("");
  // const [draft, setDraft] = useState("");
  // const [sending, setSending] = useState(false);
  // const [pending, setPending] = useState("");
  // const [error, setError] = useState("");
  // 2026-12-12：切页时从新模块读取状态，异步回复也写回发起时的模块。
  const [conversationViews, setConversationViews] = useState<Partial<Record<AssistantViewKey, AssistantConversationView>>>({});
  const view = conversationViews[viewKey] ?? emptyConversationView;
  // const { newFolderId, draft, pending, error } = view;
  // 2026-12-13：模块归档更新后，先确认所选会话仍在当前模块，再显示对应草稿。
  const { newFolderId } = view;
  const [sendingView, setSendingView] = useState<AssistantViewKey>();
  const updateView = useCallback((patch: Partial<AssistantConversationView>) => {
    setConversationViews((current) => ({
      ...current,
      [viewKey]: { ...(current[viewKey] ?? emptyConversationView), ...patch },
    }));
  }, [viewKey]);
  // const request = useRef<{ sessionId: string; text: string; id: string } | undefined>(undefined);
  // 2026-12-10：区分修改了附带资料的新发送和同一轮重试。
  // const request = useRef<{ sessionId: string; text: string; id: string; sharedPage?: SharedPage }>();
  // 2026-12-12：重试时复用同一份听力快照和请求号。
  // const request = useRef<{ sessionId: string; text: string; id: string; sharedPage?: SharedPage; page?: AssistantPageContext }>();
  // 2026-12-12：同一首条消息重试时沿用原模块归属。
  // const request = useRef<{
  //   sessionId: string; text: string; id: string; sharedPage?: SharedPage; page?: AssistantPageContext;
  //   originModule?: AssistantSessionModule;
  // }>();
  // 2026-12-12：切换模块后保留各自的重试编号和发送快照。
  const requests = useRef(new Map<AssistantViewKey, AssistantMessageRequest>());
  const inFlight = useRef(false);
  const avatar = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; origin: Position; start: Position; moved: boolean } | undefined>(undefined);
  const dragged = useRef(false);
  // const turns = useQuery({
  //   queryKey: assistantTurnsKey(sessionId), queryFn: () => desktop.listAssistantTurns(sessionId), enabled: Boolean(sessionId),
  // });
  // 2026-12-08：仅在浮窗切换历史时查询会话菜单。
  // const sessions = useQuery({
  //   queryKey: assistantSessionsKey, queryFn: desktop.listAssistantSessions, enabled: open && historyOpen,
  // });
  // 2026-12-12：打开浮窗时读取本模块历史，首次访问显示最近的一条。
  const sessions = useQuery({ queryKey: assistantSessionsKey, queryFn: desktop.listAssistantSessions, enabled: open });
  const visibleSessions = viewKey === "history" ? sessions.data : sessions.data?.filter((entry) => entry.originModule === module);
  // const sessionId = view.sessionId ?? (viewKey === "history" ? "" : visibleSessions?.[0]?.id ?? "");
  // 2026-12-13：已移到其他模块的会话从原模块浮窗中退出。
  const selectionMoved = viewKey !== "history" && Boolean(sessions.data?.some((entry) =>
    entry.id === view.sessionId && entry.originModule !== module));
  const sessionId = (selectionMoved ? undefined : view.sessionId) ?? (viewKey === "history" ? "" : visibleSessions?.[0]?.id ?? "");
  const { draft, pending, error } = selectionMoved ? emptyConversationView : view;
  const resolvingSession = viewKey !== "history" && view.sessionId === undefined && sessions.isPending;
  const turns = useQuery({
    queryKey: assistantTurnsKey(sessionId), queryFn: () => desktop.listAssistantTurns(sessionId), enabled: open && Boolean(sessionId),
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
      // return desktop.applyAssistantAppend(sessionId, turnId, noteId);
      // 2026-12-19：只等待用户已确认的本地笔记写入。
      return trackWorkspaceWrite(desktop.applyAssistantAppend(sessionId, turnId, noteId));
    },
  });
  // const busy = sending || append.isPending;
  // 2026-12-12：保持单轮发送限制，处理中状态随发起模块显示。
  const busy = Boolean(sendingView) || append.isPending;
  const busyHere = sendingView === viewKey;

  // 2026-12-12：模块切换后关闭上个模块的会话菜单，并重新选择页面资料。
  useEffect(() => {
    setHistoryOpen(false);
    setSharedPage(undefined);
  }, [viewKey]);

  // 2026-12-13：切换归档模块后保留旧会话的草稿，避免带到模块内下一条会话。
  useEffect(() => {
    if (!selectionMoved || !view.sessionId || busy) return;
    sessionDrafts.current.set(view.sessionId, view.draft);
    requests.current.delete(viewKey);
    setSharedPage(undefined);
    updateView({ sessionId: undefined, newFolderId: null, draft: "", pending: "", error: "" });
  }, [busy, selectionMoved, updateView, view.draft, view.sessionId, viewKey]);

  // 2026-12-08：普通新建和从历史树新建共用同一会话切换逻辑。
  const startNewSession = useCallback((folderId: number | null) => {
    if (sessionId) sessionDrafts.current.set(sessionId, draft);
    // setSessionId("");
    // setNewFolderId(folderId);
    // setDraft("");
    // 2026-12-12：显式新建时只重置当前模块的输入区。
    updateView({ sessionId: "", newFolderId: folderId, draft: "", error: "" });
    // 2026-12-10：新会话重新取得页面资料的授权。
    setSharedPage(undefined);
    // setError("");
    setHistoryOpen(false);
    // request.current = undefined;
    // 2026-12-12：清除当前模块前一条消息的重试状态。
    requests.current.delete(viewKey);
    setOpen(true);
    input.current?.focus();
  // }, [draft, sessionId]);
  }, [draft, sessionId, updateView, viewKey]);

  useEffect(() => {
    // if (!newSessionRequest || busy || newSessionRequest === handledNewSession.current) return;
    // 2026-12-12：历史页新建请求只交给历史页的浮窗状态，等待中的请求不会影响其他模块。
    if (viewKey !== "history" || !newSessionRequest || busy || newSessionRequest === handledNewSession.current) return;
    handledNewSession.current = newSessionRequest;
    startNewSession(newSessionRequest.folderId);
  // }, [busy, newSessionRequest, startNewSession]);
  }, [busy, newSessionRequest, startNewSession, viewKey]);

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
      // setSessionId("");
      // 2026-12-08：被删除的会话切换到根目录的新对话。
      // setNewFolderId(null);
      // 2026-12-12：删除后只清理所属的浮窗状态，保留当前输入。
      updateView({ sessionId: "", newFolderId: null });
      sessionDrafts.current.delete(sessionId);
      // request.current = undefined;
      requests.current.delete(viewKey);
    }
  // }, [busy, sessionId, turns.data]);
  }, [busy, sessionId, turns.data, updateView, viewKey]);

  function close() {
    setOpen(false);
    // 2026-12-10：关闭对话框时撤回待发送的页面资料。
    // setSharedPage(undefined);
    // 2026-12-12：关闭再打开助手时，保留当前题页和会话内已经选中的听力资料。
    setSharedPage((current) => current?.page.module === "listening" ? current : undefined);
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
      // setSessionId(id);
      // setNewFolderId(null);
      // setDraft(sessionDrafts.current.get(id) ?? "");
      // setError("");
      // request.current = undefined;
      // 2026-12-12：记住该模块选中的会话，返回模块时恢复选择和草稿。
      updateView({ sessionId: id, newFolderId: null, draft: sessionDrafts.current.get(id) ?? "", error: "" });
      requests.current.delete(viewKey);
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
    // if (!text || inFlight.current) return;
    // 2026-12-12：先确定当前模块的会话，再把消息交给对应的对话。
    if (!text || inFlight.current || resolvingSession) return;
    // 2026-12-12：已有附件但尚未核对模型连接时保留草稿，避免发出缺少原文的消息。
    if (selectedPage && !sharedPage) {
      // setError("暂时无法确认附件的题页或接收模型，请核对附件状态后再发送。");
      // 2026-12-12：错误提示保留在发起消息的模块。
      updateView({ error: "暂时无法确认附件的题页或接收模型，请核对附件状态后再发送。" });
      return;
    }
    inFlight.current = true;
    // setSending(true);
    // setPending(text);
    // setError("");
    // const previous = request.current;
    // 2026-12-12：发送中的消息和重试记录归入当前模块。
    setSendingView(viewKey);
    updateView({ pending: text, error: "" });
    const previous = requests.current.get(viewKey);
    const activeId = sessionId || (previous?.text === text ? previous.sessionId : crypto.randomUUID());
    // const id = previous?.text === text && previous.sessionId === activeId ? previous.id : crypto.randomUUID();
    // request.current = { sessionId: activeId, id, text };
    // 2026-12-10：消费本轮授权，下一轮可以重新选取页面快照。
    // setSharedPage(undefined);
    // 2026-12-10：重试保留已授权的页面资料，只有发送内容和资料相同才沿用旧请求号。
    // const id = previous?.text === text && previous.sessionId === activeId && previous.sharedPage === sharedPage
    //   ? previous.id : crypto.randomUUID();
    // request.current = { sessionId: activeId, id, text, sharedPage };
    // 2026-12-12：仅相同的消息和附带范围允许按原请求重试。
    const retry = previous?.text === text && previous.sessionId === activeId && previous.sharedPage === sharedPage ? previous : undefined;
    const id = retry?.id ?? crypto.randomUUID();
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
      // const turn = await desktop.sendAssistantMessage(activeId, id, text, Boolean(sessionId), newFolderId, sharedPage?.page, sharedPage?.destination);
      // 2026-12-10：收到本轮回复后才消费页面授权，发送失败可直接重试。
      // setSharedPage((current) => current === sharedPage ? undefined : current);
      // 2026-12-12：听力追问刷新同一题页的资料，发送失败则重发本轮原快照。
      const listening = sharedPage?.page.module === "listening";
      const currentPage = sharedPage && readAssistantPageContext(sharedPage.provider);
      if (sharedPage && !currentPage) {
        setSharedPage(undefined);
        throw new Error("当前题页已切换，请重新附带页面资料。");
      }
      const page = retry ? retry.page : listening ? currentPage : sharedPage?.page;
      // request.current = { sessionId: activeId, id, text, sharedPage, page };
      // const turn = await desktop.sendAssistantMessage(activeId, id, text, Boolean(sessionId), newFolderId, page, sharedPage?.destination);
      // 2026-12-12：新会话记录当时所在的模块，续聊仅追加消息。
      // const originModule = sessionId ? undefined : retry?.originModule ?? assistantSessionModuleForPath(pathname);
      // request.current = { sessionId: activeId, id, text, sharedPage, page, originModule };
      // 2026-12-12：以发送时的模块创建会话，导航期间同一请求仍有独立记录。
      const originModule = sessionId ? undefined : retry?.originModule ?? module;
      requests.current.set(viewKey, { sessionId: activeId, id, text, sharedPage, page, originModule });
      // const turn = await desktop.sendAssistantMessage(activeId, id, text, Boolean(sessionId), newFolderId, page, sharedPage?.destination, originModule);
      // 2026-12-13：模型提出查询时在本机读资料，最终只保存用户的一条消息和助手的正式回复。
      const destination = practiceDestination && { id: practiceDestination.id, baseUrl: practiceDestination.baseUrl, model: practiceDestination.model };
      const results: Record<string, unknown>[] = [];
      // const requestTurn = () => desktop.sendAssistantMessage(activeId, id, text, Boolean(sessionId), newFolderId,
      const requestTurn = () => desktop.sendAssistantMessage(workspace.generation, activeId, id, text, Boolean(sessionId), newFolderId,
        page, sharedPage?.destination, originModule, destination, results);
      let turn = await requestTurn();
      if ("practiceQuery" in turn) {
        // const readPractice = createPracticeReader();
        // 2026-12-13：仅在问题明确查询当前题页时读取其快照。
        const readPractice = createPracticeReader(() => pageProvider && readAssistantPageContext(pageProvider));
        while ("practiceQuery" in turn && destination && results.length < maxPracticeQueries) {
          const query = turn.practiceQuery;
          const result = await readPractice(query).catch((reason: unknown) => ({ query, error: errorText(reason) }));
          // results.push(result);
          // 2026-12-13：按资料字段限制单次查询结果体积。
          results.push(boundPracticeResult(result));
          turn = await requestTurn();
        }
      }
      if ("practiceQuery" in turn) throw new Error("真题查询没有返回最终回复，请缩小范围重试。");
      if (!listening) setSharedPage((current) => current === sharedPage ? undefined : current);
      await updateTurn(activeId, turn);
      sessionDrafts.current.delete(sessionId);
      // setSessionId(activeId);
      // setNewFolderId(null);
      // setDraft("");
      // setPending("");
      // request.current = undefined;
      // 2026-12-12：回复完成时只刷新发起模块，其他模块继续显示自己的会话和草稿。
      updateView({ sessionId: activeId, newFolderId: null, draft: "", pending: "" });
      requests.current.delete(viewKey);
      // if (!turn.appliedLabel && turn.targets.length === 1) {
      // 2026-12-08：已明确指定唯一文档时继续直接追加。
      if (!turn.appliedLabel && !turn.showTree && turn.targets.length === 1) {
        await apply(activeId, turn, turn.targets[0].id);
      }
    } catch (reason) {
      // setError(errorText(reason));
      // 2026-12-12：切页后的发送错误仍显示在原模块。
      updateView({ error: errorText(reason) });
    } finally {
      // setPending("");
      // setSending(false);
      // 2026-12-12：结束原模块的发送状态。
      updateView({ pending: "" });
      setSendingView(undefined);
      inFlight.current = false;
    }
  }

  // async function chooseTarget(turn: AssistantTurn, noteId: string) {
  // 2026-12-08：用同一个交互状态处理点选追加和提交新建表单。
  async function chooseTarget(turn: AssistantTurn, target: WriteTarget) {
    if (inFlight.current) return;
    inFlight.current = true;
    // setSending(true);
    // setError("");
    // 2026-12-12：备忘录写入状态也随发起写入的模块显示。
    setSendingView(viewKey);
    updateView({ error: "" });
    try {
      // await apply(sessionId, turn, noteId);
      // 2026-12-08：新建成功后刷新备忘录目录，提交失败则保留表单。
      if ("noteId" in target) {
        await apply(sessionId, turn, target.noteId);
      } else {
        // const result = await desktop.createAssistantNote(sessionId, turn.id, target.title, target.folder);
        // 2026-12-19：创建笔记也登记为本地写入。
        const result = await trackWorkspaceWrite(desktop.createAssistantNote(sessionId, turn.id, target.title, target.folder));
        await updateTurn(sessionId, result);
        await cache.invalidateQueries({ queryKey: courseNotesKey });
        if (result.targetId) await cache.invalidateQueries({ queryKey: courseNoteKey(result.targetId) });
      }
    } catch (reason) {
      // setError(errorText(reason));
      // 2026-12-12：写入错误返回发起模块的当前对话。
      updateView({ error: errorText(reason) });
    } finally {
      // setSending(false);
      // 2026-12-12：结束本次备忘录写入的处理中状态。
      setSendingView(undefined);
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
  // const geometry = panelRect ?? fitPanel({
  //   x: position.x + avatarWidth - defaultPanelWidth,
  //   y: position.y - defaultHeight - 4,
  //   width: defaultPanelWidth,
  //   height: defaultHeight,
  // });
  // 2026-12-20：只修正当前显示位置。拖动从实际位置起步，离开作答页恢复原位置。
  const anchor = answerTop === undefined ? position : {
    x: position.x, y: Math.max(0, Math.min(position.y, answerTop - avatarHeight - margin)),
  };
  const height = answerTop === undefined ? defaultHeight : Math.min(defaultHeight, answerTop - avatarHeight - margin * 2 - 4);
  const geometry = fitPanel(panelRect ?? {
    x: anchor.x + avatarWidth - defaultPanelWidth, y: anchor.y - height - 4,
    width: defaultPanelWidth, height,
  }, answerTop);
  // 2026-12-20：拖动或录音校对使头像与面板重叠时，临时让到侧边，保留头像收起入口。
  const shown = { ...anchor };
  if (answerTop !== undefined && open && !docked &&
      anchor.y < geometry.y + geometry.height && anchor.y + avatarHeight > geometry.y &&
      anchor.x < geometry.x + geometry.width && anchor.x + avatarWidth > geometry.x) {
    const left = geometry.x - avatarWidth - 4;
    const right = geometry.x + geometry.width + 4;
    if (left >= 0) shown.x = left;
    else if (right + avatarWidth <= window.innerWidth) shown.x = right;
    else {
      // 2026-12-20：面板拉到接近全宽时为头像留出可拖动的位置，不改保存的尺寸。
      shown.x = window.innerWidth - avatarWidth - margin;
      geometry.width = shown.x - 4 - geometry.x;
    }
  }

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
        {/* <h2 id={heading}>AI 助手</h2> */}
        {/* 2026-12-12：在浮窗标题上显示当前会话所属的模块。 */}
        <h2 id={heading}>AI 助手{viewKey !== "history" && ` · ${assistantSessionModules[module]}`}</h2>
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
        {/* {sessions.data?.length === 0 && <p className="muted">暂无会话。</p>} */}
        {/* 2026-12-12：模块内的历史菜单显示本模块会话，AI 会话页显示所有会话。 */}
        {visibleSessions?.length === 0 && <p className="muted">{viewKey === "history" ? "暂无会话。" : "这个模块还没有会话。"}</p>}
        <ul aria-label="历史会话">
          {/* {sessions.data?.map((session) => { */}
          {visibleSessions?.map((session) => {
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
      {/* <div className="assistant-messages" ref={body} aria-busy={busy}> */}
      {/* 2026-12-12：当前模块单独显示对话加载和处理状态。 */}
      <div className="assistant-messages" ref={body} aria-busy={busyHere || resolvingSession}>
        {/* 2026-12-08：切换到尚未加载的会话时显示读取状态。 */}
        {/* {sessionId && turns.isPending && <p className="muted" role="status">正在读取对话…</p>} */}
        {(resolvingSession || (sessionId && turns.isPending)) && <p className="muted" role="status">正在读取对话…</p>}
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
        {/* {busy && <p className="muted" role="status">处理中…</p>} */}
        {busyHere && <p className="muted" role="status">处理中…</p>}
      </div>
      {error && <p className="notice danger assistant-error" role="alert">{error}</p>}
      {/* 2026-12-08：单个标记显示页面来源和本轮共享状态。 */}
      {/* {pageLabel && <button className="button secondary assistant-context-toggle" type="button" aria-pressed={includePage}
        disabled={busy} onClick={() => setIncludePage((current) => !current)}
        title={includePage ? "发送时附带当前页面信息，点击关闭" : "点击附带当前页面信息"}>
        {includePage ? `当前页面 · ${pageLabel}` : "当前页面已关闭"}
      </button>} */}
      {/* 2026-12-10：提示实际资料名称和接收模型，笔记正文或草稿单独确认。 */}
      {/* 2026-12-13：在输入框上方并列展示真题授权和当前页附件。 */}
      <div className="assistant-context-actions">
        <button className="button secondary assistant-context-toggle" type="button"
          aria-pressed={Boolean(practiceDestination)} disabled={busy || !activeConnection}
          title={practiceDestination ? `已允许 ${practiceDestination.name} 按需查询四科真题，点击关闭`
            // : "允许当前模型按需查询四科题源、练习历史、复盘笔记和生词"}
            : "允许当前模型按需查询四科题源、练习历史、复盘笔记、生词和已有分析摘要"}
          onClick={togglePracticeAccess}>真题资料{practiceDestination ? " · 已开启" : ""}</button>
      {(pageLabel || sharedPage) && <button className="button secondary assistant-context-toggle" type="button" aria-pressed={Boolean(sharedPage)}
        disabled={busy || (!sharedPage && !activeConnection)} onClick={async () => {
          if (sharedPage) { setSharedPage(undefined); return; }
          // const page = readAssistantPageContext();
          // 2026-12-12：选择并绑定当前题页，防止导航后发送上一页资料。
          if (!pageProvider) return;
          const page = readAssistantPageContext(pageProvider);
          // if (page?.module === "notes" && !window.confirm(`将「${page.title}」的笔记内容发送给 ${activeConnection?.name}？当前编辑草稿也可能包含在内。`)) return;
          // setSharedPage(page);
          // 2026-12-10：附带资料前记录目的地址，发送时可识别连接切换。
          if (!page || !activeConnection) return;
          const { id, name, baseUrl, model } = activeConnection;
          // if (page.module === "notes" && !window.confirm(`将「${page.title}」的笔记内容发送给 ${name}（${model}）？当前编辑草稿也可能包含在内。`)) return;
          if (page.module === "notes" && !await workspace.confirm(`将「${page.title}」的笔记内容发送给 ${name}（${model}）？当前编辑草稿也可能包含在内。`, "附带笔记")) return;
          // setSharedPage({ page, destination: { id, name, baseUrl, model } });
          // 2026-12-12：记住本次选择的题页和目的地。
          setSharedPage({ page, provider: pageProvider, destination: { id, name, baseUrl, model } });
        // }} title={sharedPage ? `${sharedPage.page.title} → ${sharedPage.destination.name}（${sharedPage.destination.model}），点击移除`
        // 2026-12-10：已附带的写作页有题图时，在提示中说明图表数据范围。
        }} title={sharedPage ? [
          `${sharedPage.page.title} → ${sharedPage.destination.name}（${sharedPage.destination.model}），点击移除`,
          // 2026-12-12：明确听力资料将在本题页用于后续追问。
          sharedPage.page.module === "listening" ? "附带当前节的可用题面、答案、解析和听力原文，同一题页的追问继续附带。" : undefined,
          sharedPage.page.module === "writing" ? sharedPage.page.data.chartData : undefined,
        ].filter(Boolean).join("\n")
          // : `附带页面资料到 ${activeConnection?.name ?? "当前模型"}`}>
          // 2026-12-12：在附带前说明听力附件的范围和接收模型。
          : pageLabel === "听力"
            ? `附带当前节的可用题面、答案、解析和原文到 ${activeConnection?.name ?? "当前模型"}`
            : `附带页面资料到 ${activeConnection?.name ?? "当前模型"}`}>
        {/* {sharedPage ? `已附带 · ${sharedPage.page.title}` : `附带 · ${pageLabel}`} */}
        {/* 2026-12-12：明确区分可附带、已附带和题库缺原文的状态。 */}
        {listeningAttachmentLabel ?? (sharedPage ? `已附带 · ${sharedPage.page.title}`
          : pageLabel === "听力" ? "点击附带本节题目和原文" : `附带 · ${pageLabel}`)}
      </button>}
      </div>
      {/* <form className="assistant-compose" onSubmit={(event) => void send(event)}> */}
      {/* 2026-12-10：等待助手回复归档及本轮笔记追加完成。 */}
      {/* <form className="assistant-compose" onSubmit={(event) => void trackWorkspaceWrite(send(event))}> */}
      {/* 2026-12-19：多轮模型请求与资料查询不占用数据库写入等待。 */}
      <form className="assistant-compose" onSubmit={(event) => void send(event)}>
        {/* <textarea ref={input} aria-label="消息" placeholder="输入消息" value={draft} rows={2} maxLength={4000}
          readOnly={busy} onChange={(event) => setDraft(event.currentTarget.value)} onKeyDown={(event) => { ... }} /> */}
        {/* 2026-12-12：在当前模块的输入区编辑并保存本地草稿。 */}
        <textarea ref={input} aria-label="消息" placeholder="输入消息" value={draft} rows={2} maxLength={4000}
          readOnly={busy || resolvingSession} onChange={(event) => updateView({ draft: event.currentTarget.value })} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        {/* <button className="button primary" type="submit" disabled={busy || !draft.trim()} title="发送" aria-label="发送"> */}
        <button className="button primary" type="submit" disabled={busy || resolvingSession || !draft.trim()} title="发送" aria-label="发送">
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
      /* style={{ left: position.x, top: position.y, width: avatarWidth, height: avatarHeight }} */
      style={{ left: shown.x, top: shown.y, width: avatarWidth, height: avatarHeight }}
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
        // drag.current = { pointerId: event.pointerId, origin: position, start: { x: event.clientX, y: event.clientY }, moved: false };
        drag.current = { pointerId: event.pointerId, origin: shown, start: { x: event.clientX, y: event.clientY }, moved: false };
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
