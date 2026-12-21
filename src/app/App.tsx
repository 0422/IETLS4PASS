// 2026-12-19：按当前侧栏分组说明入口，旧链接的去向见下方 Routes。
// 2026-11-19：建立独立的桌面导航与功能路由，统一处理浏览器预览和页面错误。
// import { ArrowLeft, AudioLines, BookOpen, BookText, Bot, ChevronLeft, ClipboardCheck, Copy, FileCode2, FileText, FolderOpen, Globe, Headphones, Keyboard, LayoutDashboard, Mic, Minus, Monitor, NotebookPen, Settings2, Square, Target, X } from "lucide-react";
// 2026-12-08：侧栏以会话图标替换原入乡随俗入口。
// import { ArrowLeft, AudioLines, BookOpen, BookText, Bot, ChevronLeft, ClipboardCheck, Copy, FileCode2, FileText, FolderOpen, Headphones, Keyboard, LayoutDashboard, MessageCircle, Mic, Minus, Monitor, NotebookPen, Settings2, Square, Target, X } from "lucide-react";
// 2026-12-10：泛听磨耳使用耳朵图标，便于在折叠侧栏中辨认。
import { ArrowLeft, AudioLines, BookOpen, BookText, Bot, ChevronLeft, ClipboardCheck, Copy, Ear, FileCode2, FileText, FolderOpen, Headphones, Keyboard, LayoutDashboard, MessageCircle, Mic, Minus, Monitor, NotebookPen, Settings2, Square, Target, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
// 2026-11-19：收集页面边界和桌面窗口的异常状态。
// 2026-11-19：在应用层维护侧栏展开状态。
// 2026-11-21：设置记住进入前的工作区地址。
// 2026-11-23：关闭窗口时等待后台写入，删除失败可以在切换页面后继续显示。
import { Component, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
// 2026-11-21：设置默认打开系统子页。
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
// import { Library } from "../features/Library";
// 2026-12-20：阅读往返期间保留目录位置，离开阅读模块即释放。
import { Library, type LibraryPosition } from "../features/Library";
import { Listening } from "../features/Listening";
// 2026-11-21：设置子页分别加载系统、日志与 AI 模型。
import { LogSettings, SystemSettings, ThemeEffect } from "../features/Settings";
// 2026-11-27：窗口顶栏使用本机考试日期展示倒计时。
import { ExamCountdown } from "../features/ExamPlanSettings";
import { AiModelSettings } from "../features/AiModelSettings";
// 2026-12-03：加载独立的发音课程和评估模型设置。
import { Pronunciation } from "../features/pronunciation/Pronunciation";
import { PronunciationModelSettings } from "../features/pronunciation/PronunciationModelSettings";
import { SpeakingBank, seasonalSpeakingPath } from "../features/SpeakingBank";
// 2026-11-20：写作练习进入可切换作文类型的页面。
import { WritingPractice } from "../features/WritingPractice";
// 2026-12-11：泛听首页列出人物，并从同一路由打开素材播放页。
import { ExtensiveListening } from "../features/ExtensiveListening";
// 2026-11-29：总览不再提供练习记录视图。
// 2026-12-19：Diagnosis 提供五个学情视图，Training 打开 9988 答案词。
import { Diagnosis } from "../features/Diagnosis";
import { Training } from "../features/Training";
import { Overview } from "../features/StudyOverview";
import { Vocabulary } from "../features/Vocabulary";
// 2026-12-03：保留原导航与路由，接入打字练习大厅。
import { TypingPractice } from "../features/TypingPractice";
// 2026-11-21：课程笔记在学习工具分组中提供独立页面。
import { CourseNotes } from "../features/notes/CourseNotes";
// 2026-11-28：Prompt 文档作为设置子页单独管理。
import { PromptDocuments } from "../features/PromptDocuments";
// 2026-11-19：正式成绩刷新后维护成就解锁进度。
import { AchievementProjection } from "../features/Achievements";
import { ReadingPractice } from "../features/reading/ReadingPractice";
import { desktopAvailable } from "../services/desktop";
// 2026-12-08：虚拟形象在独立于路由的桌面工作区中打开对话。
import { AssistantOverlay } from "../features/Assistant";
// 2026-12-08：历史会话使用独立页面，与备忘录同组。
import { AssistantHistory } from "../features/AssistantHistory";
import { diagnosticReport, reportDiagnostic } from "../services/diagnostics";
// 2026-11-23：退出流程和全局提示共用词条删除队列。
import { vocabularyRemovals } from "../services/vocabularyRemovals";
// 2026-12-10：关闭窗口前等待各练习编辑器和待落盘写入。
// import { flushWorkspaceWrites } from "../services/workspaceWrites";
// 2026-12-19：标题栏关闭和 Alt+F4 都经过同一保存与确认流程。
import { useWorkspaceLeave } from "../components/WorkspaceGuard";


// 2026-12-19：总览独立显示，四科题库、AI 分析和专项练习分组导航。
const navigationGroups = [
  { title: "真题练习", links: [
    { path: "/listening", title: "听力题库", icon: Headphones },
    { path: "/library", title: "阅读题库", icon: FolderOpen },
    { path: "/speaking", title: "口语题库", icon: Mic },
    { path: "/writing-practice", title: "写作题库", icon: NotebookPen },
  ] },
  // 2026-12-19：诊断与提高只显示 AI 分析。
  { title: "诊断与提高", links: [
    { path: "/ai-examiner/diagnosis", title: "AI分析", icon: ClipboardCheck },
  ] },
  // 2026-12-19：答案词、发音、泛听和打字均从专项练习进入。
  { title: "专项练习", links: [
    { path: "/ai-examiner/training", title: "9988答案词", icon: Target },
    { path: "/pronunciation", title: "发音纠正", icon: AudioLines },
    // 2026-12-10：专项练习新增独立的泛听磨耳入口。
    { path: "/extensive-listening", title: "泛听磨耳", icon: Ear },
    // 2026-12-19：打字练习使用独立页面。
    { path: "/typing", title: "打字练习", icon: Keyboard },
  ] },
];

// 2026-12-19：笔记分组保留备忘录和 AI 会话，旧文化入口已停用。
const utilityGroups = [
  { title: "笔记", links: [
    { path: "/course-notes", title: "备忘录", icon: NotebookPen },
    // { path: "/culture", title: "入乡随俗", icon: Globe },
    // 2026-12-08：AI 会话放在备忘录下方。
    { path: "/assistant-history", title: "AI 会话", icon: MessageCircle },
  ] },
];

const bottomLinks = [
  // 2026-12-02：词汇与设置并排放在侧栏底部。
  { path: "/vocabulary", title: "词汇", icon: BookText },
  { path: "/settings", title: "设置", icon: Settings2 },
];

// 2026-11-21：进入设置时使用独立的侧栏导航。
const settingsLinks = [
  { path: "/settings/system", title: "系统", icon: Monitor },
  { path: "/settings/logs", title: "日志", icon: FileText },
  { path: "/settings/ai-models", title: "AI 模型", icon: Bot },
  // 2026-12-03：发音评估和文本模型分别管理。
  { path: "/settings/pronunciation-models", title: "发音评估模型", icon: AudioLines },
  // 2026-11-28：在设置中直接打开已有的提示词编辑器。
  { path: "/settings/prompts", title: "Prompt 文档", icon: FileCode2 },
];


// 2026-11-19：折叠时保留图标、悬停文字和可访问名称，子视图归到对应侧栏入口。
function SidebarLink({ link, activePath, collapsed }: { link: (typeof bottomLinks)[number]; activePath: string; collapsed: boolean }) {
  const { path, title, icon: Icon } = link;
  const active = path === activePath;
  return <Link to={path} className={active ? "nav-link active" : "nav-link"}
    aria-current={active ? "page" : undefined} aria-label={collapsed ? title : undefined} title={collapsed ? title : undefined}>
    <Icon size={18} strokeWidth={1.75} aria-hidden="true" /><span className="nav-label">{title}</span>
  </Link>;
}

// 2026-11-28：主导航和底部工具组共用标题与折叠样式。
// function SidebarGroup({ group, activePath, collapsed }: { group: (typeof navigationGroups)[number]; activePath: string; collapsed: boolean }) {
// 2026-12-07：允许底部笔记分组隐藏可见标题。
function SidebarGroup({ group, activePath, collapsed, hideTitle = false }: { group: (typeof navigationGroups)[number]; activePath: string; collapsed: boolean; hideTitle?: boolean }) {
  return <nav className="sidebar-group" aria-label={group.title}>
    {/* <div className="sidebar-group-title" aria-hidden="true">{group.title}</div> */}
    {/* 2026-12-07：按分组控制标题显示，保留导航的无障碍名称。 */}
    {!hideTitle && <div className="sidebar-group-title" aria-hidden="true">{group.title}</div>}
    {group.links.map((link) => <SidebarLink key={link.path} link={link} activePath={activePath} collapsed={collapsed} />)}
  </nav>;
}

// 2026-11-19：按本机偏好恢复侧栏宽度，存储不可用时仍能在本次会话操作。
const sidebarPreference = "ietls4pass-sidebar-collapsed";
function readSidebarPreference() {
  try { return localStorage.getItem(sidebarPreference) === "1"; }
  catch { return false; }
}

class PageBoundary extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };

  static getDerivedStateFromError(error: Error) {
    return { error: error.message || "页面数据暂时无法显示。" };
  }

  // 2026-11-19：将渲染故障计入本地报告。
  componentDidCatch() { reportDiagnostic("page_render"); }

  render() {
    return this.state.error ? <section className="card">
      <h1>无法打开此页面</h1><p role="alert">{this.state.error}</p><Link to="/">返回总览</Link>
    </section> : this.props.children;
  }
}

// 2026-11-20：桌面控制按钮跟随系统窗口状态，空白区域交给 Tauri 拖动和双击切换。
function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  // 2026-11-23：正常关闭时用同一个查询客户端完成剩余词条写入。
  const cache = useQueryClient();
  const maximizeLabel = maximized ? "还原窗口" : "最大化";
  const leave = useWorkspaceLeave();
  useEffect(() => {
    const appWindow = getCurrentWindow();
    let active = true;
    function updateMaximized() {
      void appWindow.isMaximized().then((value) => {
        if (active) setMaximized(value);
      }).catch(() => reportDiagnostic("window_error"));
    }
    const listener = appWindow.onResized(updateMaximized);
    void listener.then(updateMaximized).catch(() => reportDiagnostic("window_error"));
    return () => {
      active = false;
      void listener.then((unlisten) => unlisten(), () => {});
    };
  }, []);

  // 2026-11-23：统一处理右上角关闭和 Alt+F4，保存完成后用主窗口的 destroy 权限退出。
  useEffect(() => {
    const appWindow = getCurrentWindow();
    let active = true;
    let closing = false;
    const listener = appWindow.onCloseRequested(async (event) => {
      event.preventDefault();
      if (!active || closing) return;
      closing = true;
      try {
        // if (await vocabularyRemovals.flush(cache)) await appWindow.destroy();
        // 2026-12-10：先暂存练习草稿，最后关闭主窗口。
        // await flushWorkspaceWrites();
        // 2026-12-19：用户返回或写入失败时不销毁当前页面。
        if (!await leave()) return;
        if (await vocabularyRemovals.flush(cache)) await appWindow.destroy();
      // } catch {
      } catch (error) {
        reportDiagnostic("window_error");
        // 2026-12-10：暂存失败时让用户选择继续编辑或关闭窗口。
        // const detail = error instanceof Error ? error.message : String(error);
        // if (window.confirm(`有内容未能保存。${detail}\n确定关闭窗口？`)) await appWindow.destroy();
      } finally {
        closing = false;
      }
    });
    void listener.catch(() => reportDiagnostic("window_error"));
    return () => {
      active = false;
      void listener.then((unlisten) => unlisten(), () => {});
    };
  }, [cache, leave]);

  function runWindowAction(action: "minimize" | "toggleMaximize" | "close") {
    void getCurrentWindow()[action]().catch(() => reportDiagnostic("window_error"));
  }

  return <div className="window-titlebar">
    <div className="window-drag-region" data-tauri-drag-region aria-hidden="true" />
    {/* 2026-11-27：倒计时与窗口按钮同排，文字居中。 */}
    <ExamCountdown />
    <div className="window-controls" role="group" aria-label="窗口控制">
      <button type="button" title="最小化" aria-label="最小化" onClick={() => runWindowAction("minimize")}>
        <Minus size={15} aria-hidden="true" />
      </button>
      <button type="button" title={maximizeLabel} aria-label={maximizeLabel} onClick={() => runWindowAction("toggleMaximize")}>
        {maximized ? <Copy size={13} aria-hidden="true" /> : <Square size={13} aria-hidden="true" />}
      </button>
      <button type="button" className="window-close" title="关闭窗口" aria-label="关闭窗口" onClick={() => runWindowAction("close")}>
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  </div>;
}

export function App() {
  const location = useLocation();
  // 2026-11-23：离开词汇页后仍能看到保存失败，词条会重新出现在词表中。
  const removalError = useSyncExternalStore(vocabularyRemovals.subscribe, vocabularyRemovals.error);
  const reading = location.pathname.startsWith("/reading/");
  // 2026-12-19：规范路径以匹配侧栏，旧记录路径由路由重定向到总览。
  const path = location.pathname.toLowerCase().replace(/\/+$/, "") || "/";
  // 2026-11-19：听力列表与答题共享路由，切换 Section 时正文从顶部开始。
  const listeningRoute = path === "/listening" ? new URLSearchParams(location.search) : undefined;
  const listeningSection = listeningRoute?.get("section") ?? listeningRoute?.get("exam");
  // 2026-11-19：从口语列表进出详情时重置正文滚动位置。
  const speakingTopic = path === "/speaking" ? new URLSearchParams(location.search).get("topic") : undefined;
  // 2026-11-21：切换写作题时回到页面顶部，切换作答与范文时保留当前题。
  const writingQuestion = path === "/writing-practice" ? new URLSearchParams(location.search).get("question") : undefined;
  // const topicPage = listeningSection || speakingTopic || writingQuestion;
  // 2026-12-11：进入或离开人物素材页时，从正文顶部开始。
  const extensivePerson = path === "/extensive-listening" ? new URLSearchParams(location.search).get("person") : undefined;
  const topicPage = listeningSection || speakingTopic || writingQuestion || extensivePerson;
  // 2026-11-29：旧成就及统计链接仍定位到总览。
  const studyView = path === "/achievements" || path === "/statistics";
  const activePath = reading ? "/library" : studyView ? "/" : path;
  // 2026-11-21：设置返回保留题目、筛选等 URL 参数。
  // 2026-11-28：旧 Prompt 链接跳转期间也沿用设置返回地址。
  const inSettings = path === "/settings" || path.startsWith("/settings/") || path === "/prompts";
  const lastWorkspacePath = useRef("/");
  const libraryPosition = useRef<LibraryPosition | null>(null);
  useEffect(() => {
    if (!reading && path !== "/library") libraryPosition.current = null;
  }, [reading, path]);
  useEffect(() => {
    if (!inSettings) lastWorkspacePath.current = `${location.pathname}${location.search}${location.hash}`;
  }, [inSettings, location.pathname, location.search, location.hash]);
  const [collapsed, setCollapsed] = useState(readSidebarPreference);
  // 2026-12-08：会话树的文件按钮通过全局浮窗创建对话。
  const [newAssistantSession, setNewAssistantSession] = useState<{ folderId: number | null }>();
  // 2026-12-10：以模块正文的可见高度计算助手浮窗的默认高度。
  const mainContent = useRef<HTMLElement>(null);
  const toggleLabel = collapsed ? "展开侧边栏" : "收起侧边栏";
  const preview = !desktopAvailable();
  // 2026-11-19：让桌面诊断覆盖 React 事件和未处理的异步异常。
  useEffect(() => {
    if (preview) return;
    void diagnosticReport();
    const error = () => reportDiagnostic("window_error");
    const rejection = () => reportDiagnostic("unhandled_rejection");
    window.addEventListener("error", error);
    window.addEventListener("unhandledrejection", rejection);
    return () => {
      window.removeEventListener("error", error);
      window.removeEventListener("unhandledrejection", rejection);
    };
  }, [preview]);
  function toggleSidebar() {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem(sidebarPreference, next ? "1" : "0"); }
    catch { /* 2026-11-19：浏览器禁用存储时使用本次会话状态。 */ }
  }

  // 2026-11-19：共享工作区网格随侧栏展开状态调整宽度。
  // 2026-11-20：桌面有独立的窗口控制行，浏览器沿用原工作区布局。
  return <div className={`workspace${reading ? " is-reading" : ""}${collapsed ? " sidebar-collapsed" : ""}${preview ? "" : " desktop-workspace"}`}>
    <ThemeEffect />
    <AchievementProjection />
    <aside className="sidebar">
      {/* 2026-11-19：品牌图标和软件名同排，右侧提供侧栏折叠入口。 */}
      <div className="sidebar-brand-row">
        {/* 2026-11-19：展开态的品牌入口跳转总览，折叠态只显示可展开的书本按钮。 */}
        {!collapsed && <Link className="brand" to="/" aria-label="IETLS4PASS 总览">
          <span className="brand-icon"><BookOpen strokeWidth={1.8} size={19} aria-hidden="true" /></span>
          <strong>IETLS4PASS</strong>
        </Link>}
        <button className={collapsed ? "brand-icon sidebar-expand" : "sidebar-toggle"} type="button" title={toggleLabel} aria-label={toggleLabel}
          aria-expanded={!collapsed} aria-controls={inSettings ? "sidebar-navigation" : "sidebar-navigation sidebar-bottom"} onClick={toggleSidebar}>
          {collapsed ? <BookOpen strokeWidth={1.8} size={19} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
        </button>
      </div>
      {/* 2026-11-19：主导航分组滚动，底部入口保持可见。 */}
      <div className="sidebar-navigation" id="sidebar-navigation">
        {/* 2026-11-19：隐藏指定分组的标题时省去标题元素，保留导航的无障碍名称。 */}
        {/* 2026-11-20：题库和练习两组都显示分组名称。 */}
        {/* 2026-11-21：设置子页共用折叠行为，返回入口指向进入设置前的页面。 */}
        {inSettings ? <>
          <nav className="sidebar-group" aria-label="返回工作区">
            <SidebarLink link={{ path: lastWorkspacePath.current, title: "返回", icon: ArrowLeft }} activePath={activePath} collapsed={collapsed} />
          </nav>
          <nav className="sidebar-group" aria-label="设置分类">
            {/* 2026-11-21：设置侧栏直接显示子页名称，隐藏重复的分组标题。 */}
            {settingsLinks.map((link) => <SidebarLink key={link.path} link={link} activePath={activePath} collapsed={collapsed} />)}
          </nav>
        </> : <>
          {/* 2026-12-02：总览独立放在真题练习分组上方，不带分组标题。 */}
          <nav className="sidebar-group" aria-label="总览">
            <SidebarLink link={{ path: "/", title: "总览", icon: LayoutDashboard }} activePath={activePath} collapsed={collapsed} />
          </nav>
          {navigationGroups.map((group) => <SidebarGroup key={group.title} group={group} activePath={activePath} collapsed={collapsed} />)}
        </>}
      </div>
      {/* 2026-12-02：底部区上方是笔记分组，下方并排放置词汇和设置。 */}
      {/* 2026-11-21：工作区底部入口仅在主侧栏展示。 */}
      {!inSettings && <div className="sidebar-footer" id="sidebar-bottom">
        {/* 2026-11-28：底部工具分组随主侧栏一起折叠。 */}
        <div className="sidebar-utility">
          {/* {utilityGroups.map((group) => <SidebarGroup key={group.title} group={group} activePath={activePath} collapsed={collapsed} />)} */}
          {/* 2026-12-07：侧边栏下方省去「笔记」标题，继续显示导航入口。 */}
          {utilityGroups.map((group) => <SidebarGroup key={group.title} group={group} activePath={activePath} collapsed={collapsed} hideTitle />)}
        </div>
        <nav className="sidebar-bottom" aria-label="词汇与设置">
          {bottomLinks.map((link) => <SidebarLink key={link.path} link={link} activePath={activePath} collapsed={collapsed} />)}
        </nav>
      </div>}
    </aside>
    {/* 2026-11-20：窗口按钮对齐侧栏品牌行并保持在正文滚动区外。 */}
    {!preview && <WindowControls />}
    {/* 2026-11-19：正文独立滚动，切换页面时从正文顶部开始。 */}
    {/* <main className="main-content" key={topicPage ? `${location.pathname}:${topicPage}` : location.pathname}> */}
    {/* 2026-12-10：切换模块后，助手仍可读取当前正文的可见高度。 */}
    <main ref={mainContent} className="main-content" key={topicPage ? `${location.pathname}:${topicPage}` : location.pathname}>
      {/* 2026-11-23：后台词条删除失败时提示，正常删除无需弹窗。 */}
      {removalError && <div className="notice danger table-actions" role="alert">
        {removalError}<button type="button" className="text-button" onClick={vocabularyRemovals.dismissError}>关闭提示</button>
      </div>}
      {/* 2026-11-21：预览提示使用调整后的阅读练习名称。 */}
      {preview && <div className="notice preview-note" role="status">正在浏览器预览。阅读练习和评分可用，本机保存需在桌面应用中操作。</div>}
      {/* 2026-11-19：正文按路径重新挂载时一并重置页面错误状态。 */}
      <PageBoundary>
        <Routes>
          {/* 2026-11-29：总览直接展示，旧成就和练习记录链接回到总览。 */}
          <Route index element={<Overview />} />
          <Route path="achievements" element={<Navigate to="/?section=achievements" replace />} />
          <Route path="statistics" element={<Navigate to="/?section=achievements" replace />} />
          <Route path="records/*" element={<Navigate to="/" replace />} />
          {/* <Route path="library" element={<Library />} /> */}
          <Route path="library" element={<Library position={libraryPosition} />} />
          <Route path="reading/:bankId/:examId" element={<ReadingPractice />} />
          <Route path="listening" element={<Listening />} />
          {/* 2026-11-29：旧版完整报告页已移除，旧链接回到听力题库。 */}
          <Route path="listening/report/*" element={<Navigate to="/listening" replace />} />
          {/* 2026-11-19：口语目录题源入口。 */}
          <Route path="speaking" element={<SpeakingBank />} />
          {/* 2026-11-20：小作文和大作文通过写作练习页切换。 */}
          <Route path="writing-practice" element={<WritingPractice />} />
          {/* 2026-11-28：原季度口语入口跳转到口语题库的季度新题视图。 */}
          <Route path="speaking-practice" element={<Navigate to={seasonalSpeakingPath} replace />} />
          {/* 2026-12-19：AI 分析和 9988 答案词分属两个侧栏分组，保留原有地址。 */}
          <Route path="ai-examiner/diagnosis" element={<Diagnosis />} />
          <Route path="ai-examiner/training" element={<Training />} />
          <Route path="ai-examiner/plan" element={<Navigate to="/ai-examiner/diagnosis" replace />} />
          {/* 2026-12-08：取消入乡随俗独立页面。 */}
          {/* <Route path="culture" element={<section className="card empty">
            <Globe size={24} aria-hidden="true" /><p>暂无入乡随俗资料。</p>
          </section>} /> */}
          <Route path="vocabulary" element={<Vocabulary />} />
          {/* 2026-11-22：发音纠正先提供独立入口，提示词可在 Prompt 文档中编辑。 */}
          {/* <Route path="pronunciation" element={<section className="card empty">
            <AudioLines size={24} aria-hidden="true" /><p>暂无发音纠正资料。</p>
          </section>} /> */}
          {/* 2026-12-03：原侧栏入口进入发音训练大厅及课内练习。 */}
          <Route path="pronunciation" element={<Pronunciation />} />
          {/* 2026-12-10：泛听磨耳入口进入独立页面，素材接入前显示空状态。 */}
          {/* <Route path="extensive-listening" element={<>
            <header className="page-heading"><h1>泛听磨耳</h1></header>
            <section className="card empty"><p>暂无泛听素材。</p></section>
          </>} /> */}
          {/* 2026-12-11：泛听首页改为人物卡片，点击浏览本机素材。 */}
          <Route path="extensive-listening" element={<ExtensiveListening />} />
          {/* 2026-12-02：打字练习先占位，后续接入作文词汇和精听。 */}
          {/* <Route path="typing" element={<section className="card empty">
            <Keyboard size={24} aria-hidden="true" /><p>暂无打字练习。</p>
          </section>} /> */}
          {/* 2026-12-03：打字练习使用原有入口。 */}
          <Route path="typing" element={<TypingPractice />} />
          {/* 2026-11-28：兼容移动前的 Prompt 文档链接。 */}
          <Route path="prompts" element={<Navigate to="/settings/prompts" replace />} />
          {/* 2026-11-21：课程笔记浏览与编辑 Markdown 文件。 */}
          <Route path="course-notes" element={<CourseNotes />} />
          {/* 2026-12-08：从侧栏进入独立的会话文件树。 */}
          {/* <Route path="assistant-history" element={<AssistantHistory />} /> */}
          {/* 2026-12-08：会话树可从根目录或指定文件夹开始新会话。 */}
          <Route path="assistant-history" element={<AssistantHistory onNewSession={(folderId) => setNewAssistantSession({ folderId })} />} />
          {/* 2026-11-21：为设置分类提供独立地址，旧设置入口进入系统。 */}
          <Route path="settings">
            <Route index element={<Navigate to="system" replace />} />
            <Route path="system" element={<SystemSettings />} />
            <Route path="logs" element={<LogSettings />} />
            <Route path="ai-models" element={<AiModelSettings />} />
            {/* 2026-12-03：提供独立的发音评估模型配置路由。 */}
            <Route path="pronunciation-models" element={<PronunciationModelSettings />} />
            <Route path="prompts" element={<PromptDocuments />} />
          </Route>
          <Route path="*" element={<p className="notice">未找到这个页面。<Link to="/">返回总览</Link></p>} />
        </Routes>
      </PageBoundary>
    </main>
    {/* 2026-12-08：切换练习页面时保留助手和当前对话。 */}
    {/* {!preview && <AssistantOverlay />} */}
    {/* 2026-12-08：全局浮窗接收会话模块的新建请求。 */}
    {/* {!preview && <AssistantOverlay newSessionRequest={newAssistantSession} />} */}
    {/* 2026-12-10：助手停靠在正文右侧，组件在模块切换时继续保留。 */}
    {!preview && <AssistantOverlay mainContent={mainContent} newSessionRequest={newAssistantSession} />}
  </div>;
}
