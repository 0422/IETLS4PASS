// 2026-11-21：双栏展示写作题面和图表，作答、范文共用当前内容与计时器。
// 2026-11-23：作文提交后持久化，并更新总览订阅的记录。
// 2026-12-01：保存用时、词数和题源，未提交正文自动留作草稿。
// 2026-12-01：AI 分析改为作答页右侧面板，题面、作答/范文和分析三栏宽度可拖拽调整。
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Clock3, Sparkles } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
// import { Link } from "react-router-dom";
// 2026-12-03：从词汇出处跳转时按提交 ID 打开对应作文。
import { Link, useSearchParams } from "react-router-dom";
import { localImageRefs, parent, safeRelative } from "../domain/bankSource";
import { dateText } from "../domain/records";
import { writingQuestionKey, writingWordCount } from "../domain/writing";
import type { WritingDraft, WritingQuestion, WritingSubmission } from "../domain/writing";
import { desktop, desktopAvailable, errorText, type Document } from "../services/desktop";
// 2026-12-08：写作页提供当前题面、作文和已加载的批改。
import { assistantText, useAssistantPageContext } from "../services/assistantContext";
import { useFolderMedia } from "../services/folderBanks";
import { useWritingAnalyses, useWritingDrafts, useWritingSubmissions, writingSubmissionsKey } from "../services/writingBank";
import { WritingAnalysisPanel } from "./WritingAnalysisPanel";
// 2026-12-03：写作选区直接进入打字练习收录。
import { readTypingSelection, TypingCaptureDialog } from "./TypingCapture";
// 2026-12-03：题面、范文和批改正文支持持久化高亮。
import { WritingHighlightActions } from "./WritingHighlights";
import { readingFragment } from "./reading/readingHtml";
import { formatClock, usePracticeClock } from "./reading/usePracticeClock";

type WritingMode = "practice" | "model" | "history";
type TimerState = "ready" | "running" | "paused";
// 2026-12-01：三块区域固定顺序，AI 分析按需展开在作答区右侧。
type WritingPane = "question" | "answer" | "analysis";
const writingPaneOrder: WritingPane[] = ["question", "answer", "analysis"];

function WritingText({ html, text, urls }: { html: string; text: string; urls?: Record<string, string> }) {
  const content = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (html && content.current) content.current.replaceChildren(readingFragment(html, (file) => urls?.[file]));
  }, [html, urls]);
  return html ? <div ref={content} /> : <p className="writing-plain-text">{text}</p>;
}

// 2026-11-21：题图只从已绑定的本机目录读取，保留导出的题面排版。
function writingContent(question: WritingQuestion, files: string[]) {
  const resources: Record<string, string> = {};
  const paths = new Map(question.images.map(({ url, file }) => [url, file]));
  function withImages(html: string) {
    if (!/<img\b/i.test(html)) return html;
    const template = document.createElement("template");
    template.innerHTML = html;
    for (const image of template.content.querySelectorAll("img[src]")) {
      const exported = paths.get(image.getAttribute("src") ?? "");
      const local = exported && safeRelative(exported);
      if (local) image.setAttribute("src", local);
    }
    return localImageRefs(template.innerHTML, files, parent(question.file), resources);
  }
  return {
    prompt: { ...question.prompt, html: withImages(question.prompt.html) },
    examples: question.examples.map((example) => ({ ...example, html: withImages(example.html) })),
    resources,
  };
}

export function WritingExercise({ question, folderId, files, mode, back, practice, model, history }: {
  question: WritingQuestion;
  folderId: string;
  files: string[];
  mode: WritingMode;
  back: string;
  practice: string;
  model: string;
  history: string;
}) {
  // 2026-12-01：先取正式提交和草稿，再按题目决定进入作答、回看还是继续上次草稿。
  const submissions = useWritingSubmissions();
  const drafts = useWritingDrafts();
  const questionSubmissions = useMemo(() => (submissions.data ?? [])
    .map(({ value }) => value)
    .filter((value) => value.task === question.task && value.questionId === question.id)
    .sort((left, right) => right.submittedAt.localeCompare(left.submittedAt)),
    [submissions.data, question.task, question.id]);
  const savedDraft = useMemo(() => (drafts.data ?? [])
    .map(({ value }) => value)
    .filter((value) => value.task === question.task && value.questionId === question.id)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0],
    [drafts.data, question.task, question.id]);
  const [initial, setInitial] = useState<{ answer: string; elapsedMs: number; editing: boolean }>();
  useEffect(() => {
    if (initial || drafts.isLoading || submissions.isLoading) return;
    setInitial({
      answer: savedDraft?.answer ?? "",
      elapsedMs: savedDraft?.elapsedMs ?? 0,
      editing: Boolean(savedDraft) || questionSubmissions.length === 0,
    });
  }, [initial, drafts.isLoading, submissions.isLoading, savedDraft, questionSubmissions.length]);

  if (!initial) return null;
  return <WritingSession key={`${question.file}:${initial.editing ? 1 : 0}:${initial.elapsedMs}`}
    question={question} folderId={folderId} files={files} mode={mode} back={back} practice={practice} model={model}
    history={history} initial={initial} submissions={questionSubmissions} submissionsError={submissions.error} />;
}

function WritingSession({ question, folderId, files, mode, back, practice, model, history, initial, submissions, submissionsError }: {
  question: WritingQuestion;
  folderId: string;
  files: string[];
  mode: WritingMode;
  back: string;
  practice: string;
  model: string;
  history: string;
  initial: { answer: string; elapsedMs: number; editing: boolean };
  submissions: WritingSubmission[];
  submissionsError: unknown;
}) {
  // 2026-12-03：历史页支持定位来源提交，普通进入仍打开最近一次。
  const [params] = useSearchParams();
  const sourceSubmission = submissions.find(({ id }) => id === params.get("submission"))?.id;
  const cache = useQueryClient();
  const latest = submissions[0];
  // 2026-12-03：保存选区快照，弹窗获得焦点后仍能收录原文。
  const [typingSelection, setTypingSelection] = useState<ReturnType<typeof readTypingSelection>>();
  const [captureTyping, setCaptureTyping] = useState(false);
  useEffect(() => { setTypingSelection(undefined); setCaptureTyping(false); }, [mode, latest?.id]);
  // 2026-12-01：草稿为空且已有提交时显示最近一次正文，重新作答才进入编辑。
  const [draft, setDraft] = useState<string | null>(initial.editing ? initial.answer : null);
  const viewingSubmission = draft === null && latest !== undefined;
  const answer = draft ?? latest?.answer ?? "";
  const wordCount = useMemo(() => writingWordCount(answer), [answer]);
  const [timer, setTimer] = useState<TimerState>(initial.editing && initial.elapsedMs > 0 ? "paused" : "ready");
  const pending = useRef<WritingSubmission | null>(null);
  const submitting = useRef(false);
  const dirty = useRef(false);
  const [draftError, setDraftError] = useState("");
  // 2026-12-01：草稿写入串行排队，提交或重写前先等最后一份草稿落盘再清理。
  const draftWrite = useRef<Promise<unknown>>(Promise.resolve());
  const clearDraft = useCallback(async () => {
    await draftWrite.current;
    await desktop.remove("writing-drafts", writingQuestionKey(question.task, question.id)).catch(() => {});
  }, [question.task, question.id]);
  // 2026-11-23：失败时保留作文和同一次提交的标识，重试可安全覆盖同一条记录。
  const save = useMutation({
    mutationFn: (value: WritingSubmission) => desktop.put("writing-submissions", value.id, value),
    onSuccess: async (_, value) => {
      await cache.cancelQueries({ queryKey: writingSubmissionsKey });
      cache.setQueryData<Document<WritingSubmission>[]>(writingSubmissionsKey, (records) => [
        ...(records ?? []).filter(({ id }) => id !== value.id), { collection: "writing-submissions", id: value.id, value },
      ]);
      pending.current = null;
      dirty.current = false;
      await clearDraft();
      setDraft(null);
      setTimer("paused");
      void cache.invalidateQueries({ queryKey: writingSubmissionsKey });
    },
    onSettled: () => { submitting.current = false; },
  });
  const clock = usePracticeClock(initial.editing ? initial.elapsedMs : 0,
    timer === "running" && mode === "practice" && !viewingSubmission && !save.isPending);
  const { elapsed, reset } = clock;
  const content = useMemo(() => writingContent(question, files), [question, files]);
  const media = useFolderMedia(folderId, content.resources);

  // 2026-12-01：AI 分析在右侧展开，默认权重与题面、作答保持均衡。
  // 2026-12-02：这次提交已有批改结果时，进入题目直接展开右侧分析，回看上次作答与分析。
  const analyses = useWritingAnalyses();
  // 2026-12-08：历史模式使用正在查看的提交，作答模式读取实时草稿。
  const [openedSubmissionId, setOpenedSubmissionId] = useState<string>();
  useAssistantPageContext("写作", () => {
    const current = mode === "history"
      ? submissions.find(({ id }) => id === (openedSubmissionId ?? sourceSubmission)) ?? latest
      : viewingSubmission ? latest : undefined;
    const currentAnalysis = analyses.data?.find(({ value }) => value.submissionId === current?.id)?.value;
    return {
      module: "writing", title: question.title,
      attempt: { kind: "writing", task: question.task, questionId: question.id, bankId: folderId, recordId: current?.id },
      data: {
        phase: mode === "model" ? "范文" : mode === "history" ? "历史提交" : viewingSubmission ? "已提交" : "正在作答",
        task: question.task,
        question: assistantText(question.prompt.text, 5500),
        questionImageCount: question.images.length,
        answer: assistantText(current?.answer ?? answer, 10000),
        wordCount: current?.wordCount ?? writingWordCount(current?.answer ?? answer),
        analysis: assistantText(currentAnalysis?.content, 5500),
        examples: mode === "model" ? question.examples.slice(0, 2).map((example) => ({
          band: example.band, text: assistantText(example.text, 3500),
        })) : undefined,
      },
    };
  });
  const analyzed = useMemo(() => latest !== undefined && (analyses.data ?? [])
    .some(({ value }) => value.submissionId === latest.id), [analyses.data, latest]);
  const [analysisOpen, setAnalysisOpen] = useState(analyzed && viewingSubmission);
  const openedAnalysis = useRef(analyzed && viewingSubmission);
  useEffect(() => {
    if (!analyzed || !viewingSubmission || openedAnalysis.current) return;
    openedAnalysis.current = true;
    setAnalysisOpen(true);
  }, [analyzed, viewingSubmission]);
  const paneId = useId();
  const [weights, setWeights] = useState<Record<WritingPane, number>>({ question: 4, answer: 5, analysis: 4 });
  const layout = useRef<HTMLDivElement>(null);
  const drag = useRef<{ left: WritingPane; right: WritingPane; startX: number; leftWeight: number; rightWeight: number;
    total: number; width: number }>();
  const panes = writingPaneOrder.filter((key) => key !== "analysis" || analysisOpen);
  // 2026-12-01：拖动相邻两栏之间的分隔条，按当前总权重换算成两栏的弹性变化。
  function startResize(event: ReactPointerEvent<HTMLDivElement>, left: WritingPane, right: WritingPane) {
    const container = layout.current;
    if (!container) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const total = panes.reduce((sum, key) => sum + (weights[key] ?? 1), 0);
    drag.current = { left, right, startX: event.clientX, leftWeight: weights[left] ?? 1,
      rightWeight: weights[right] ?? 1, total, width: container.getBoundingClientRect().width };
  }
  function moveResize(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current) return;
    const delta = (event.clientX - current.startX) / Math.max(1, current.width) * current.total;
    const minimum = 1.5;
    const nextLeft = Math.min(Math.max(current.leftWeight + delta, minimum), current.leftWeight + current.rightWeight - minimum);
    setWeights((values) => ({ ...values, [current.left]: nextLeft,
      [current.right]: current.leftWeight + current.rightWeight - nextLeft }));
  }
  function endResize(event: ReactPointerEvent<HTMLDivElement>) {
    drag.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  function resizeByKeyboard(delta: number, left: WritingPane, right: WritingPane) {
    setWeights((values) => {
      const leftValue = values[left] ?? 1;
      const rightValue = values[right] ?? 1;
      const next = Math.min(Math.max(leftValue + delta, 1.5), leftValue + rightValue - 1.5);
      return { ...values, [left]: next, [right]: leftValue + rightValue - next };
    });
  }
  function splitter(left: WritingPane, right: WritingPane) {
    return <div key={`${left}:${right}`} className="writing-pane-splitter" role="separator" aria-orientation="vertical"
      tabIndex={0} aria-label="调整左右宽度"
      onPointerDown={(event) => startResize(event, left, right)}
      onPointerMove={moveResize}
      onPointerUp={endResize}
      onPointerCancel={endResize}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") { event.preventDefault(); resizeByKeyboard(-0.3, left, right); }
        if (event.key === "ArrowRight") { event.preventDefault(); resizeByKeyboard(0.3, left, right); }
      }} />;
  }

  // 2026-12-01：作答和计时变化后合并写入一份草稿，离开页面时再补一次。
  const current = useRef({ answer, timer });
  current.current = { answer, timer };
  const persist = useCallback((text = current.current.answer, ms = elapsed()) => {
    if (!desktopAvailable() || viewingSubmission) return;
    const id = writingQuestionKey(question.task, question.id);
    if (!text.trim() && ms === 0) {
      void desktop.remove("writing-drafts", id).catch(() => {});
      return;
    }
    const value: WritingDraft = {
      id, task: question.task, questionId: question.id, title: question.title, bankId: folderId,
      file: question.file, answer: text, elapsedMs: ms, updatedAt: new Date().toISOString(),
    };
    draftWrite.current = draftWrite.current
      .then(() => desktop.put("writing-drafts", id, value))
      .then(() => setDraftError(""))
      .catch((reason) => setDraftError(errorText(reason)));
  }, [elapsed, folderId, question, viewingSubmission]);
  useEffect(() => {
    if (!dirty.current || mode !== "practice" || viewingSubmission) return;
    const handle = window.setTimeout(() => { if (dirty.current) persist(); }, 700);
    return () => window.clearTimeout(handle);
  }, [answer, timer, mode, viewingSubmission, persist]);
  const persistRef = useRef(persist);
  persistRef.current = persist;
  useEffect(() => () => {
    if (dirty.current) persistRef.current();
  }, []);

  // 2026-11-23：防止连续点击重复提交，用户重写时清空旧正文和计时。
  function submit() {
    if (submitting.current || !wordCount || viewingSubmission || !desktopAvailable()) return;
    const text = answer.trim();
    const prior = pending.current;
    const value = prior?.answer === text ? prior : {
      id: crypto.randomUUID(), task: question.task, questionId: question.id, title: question.title,
      submittedAt: new Date().toISOString(), answer: text, elapsedMs: elapsed(), wordCount,
      bankId: folderId, file: question.file, code: question.code, category: question.category,
    };
    pending.current = value;
    submitting.current = true;
    save.mutate(value);
  }

  async function startOver() {
    dirty.current = false;
    await clearDraft();
    setDraft("");
    setTimer("ready");
    reset();
    save.reset();
  }

  const tabs = <>
    <Link to={practice} aria-current={mode === "practice" ? "page" : undefined}>作答</Link>
    <Link to={model} aria-current={mode === "model" ? "page" : undefined}>范文</Link>
    {submissions.length > 0 && <Link to={history} aria-current={mode === "history" ? "page" : undefined}>历史</Link>}
  </>;

  // 2026-11-21：写作题面和作答区使用正文剩余高度，AI 分析打开后三栏并排。
  return <section className="writing-session exercise-page">
    <div className="section-heading writing-session-heading">
      {/* 2026-11-21：题目名称与返回链接同行，右侧计时操作垂直对齐。 */}
      <div className="writing-heading-main">
        <Link className="back-link" to={back}><ArrowLeft size={16} aria-hidden="true" />返回写作题库</Link>
        <h2>{question.title}</h2>
      </div>
      <div className="table-actions">
        {/* 2026-12-03：仅在选中可收录内容时显示操作。 */}
        {/* {typingSelection && <button type="button" className="button secondary" onClick={() => setCaptureTyping(true)}>加入打字练习</button>} */}
        {/* 2026-12-03：写作选区收录到词汇中心。 */}
        {typingSelection && <button type="button" className="button secondary" onClick={() => setCaptureTyping(true)}>收录词汇</button>}
        {mode === "practice" && !viewingSubmission && <>
          <span className="time" role="timer" aria-label="作答计时"><Clock3 size={16} aria-hidden="true" />{formatClock(clock.elapsedMs)}</span>
          <button className="button secondary" type="button" disabled={save.isPending}
            onClick={() => { dirty.current = true; setTimer(timer === "running" ? "paused" : "running"); }}>
            {timer === "ready" ? "开始计时" : timer === "running" ? "暂停计时" : "继续计时"}
          </button>
        </>}
        {/* 2026-12-01：AI 分析入口固定在标题行，位于计时操作右侧。 */}
        <button type="button" className="button secondary" aria-expanded={analysisOpen}
          aria-controls={analysisOpen ? `${paneId}-analysis` : undefined}
          onClick={() => setAnalysisOpen((open) => !open)}>
          <Sparkles size={16} aria-hidden="true" />AI 分析
        </button>
      </div>
    </div>
    {/* 2026-12-03：复用听力工具栏的高亮、标记和取消操作。 */}
    <WritingHighlightActions root={layout} question={question} bankId={folderId}
      mountedContent={[mode, media.loading, media.urls, analyses.data, analysisOpen]} />
    {/* <div className="writing-paper" ref={layout}> */}
    {/* 2026-12-03：支持用鼠标或键盘选择写作材料。 */}
    <div className="writing-paper" ref={layout}
      onMouseUp={(event) => { if (desktopAvailable()) setTypingSelection(readTypingSelection(event.currentTarget, event.target)); }}
      onKeyUp={(event) => {
        if (desktopAvailable() && (event.shiftKey || event.key.startsWith("Arrow") || event.key.toLowerCase() === "a")) {
          setTypingSelection(readTypingSelection(event.currentTarget, event.target));
        }
      }}>
      <section className="paper-column writing-question-pane" aria-label="题目" style={{ flexGrow: weights.question }}>
        <h3>题目</h3>
        {/* <div lang="en"> */}
        {/* 2026-12-03：标识题面可收录区域。 */}
        {/* <div lang="en" data-typing-surface="question"> */}
        {/* 2026-12-03：题目范围使用固定锚点。 */}
        <div lang="en" data-typing-surface="question" data-writing-highlight="question">{media.loading ? <p className="muted" role="status">正在读取题图…</p>
          : <WritingText {...content.prompt} urls={media.urls} />}</div>
      </section>
      {splitter("question", "answer")}
      <section className="paper-column writing-editor" aria-label="作答和范文" style={{ flexGrow: weights.answer }}>
        <nav className="study-view-tabs" aria-label="写作题目视图">{tabs}</nav>
        {mode === "model" ? content.examples.length > 0 ? <div className="writing-examples" lang="en">
          {/* {content.examples.map((example, index) => <article key={index}> */}
          {/* 2026-12-03：范文注明来源区域。 */}
          {content.examples.map((example, index) => <article key={index} data-typing-surface="example">
            {(content.examples.length > 1 || example.band) &&
              <h3>范文{content.examples.length > 1 ? ` ${index + 1}` : ""}{example.band ? ` · Band ${example.band}` : ""}</h3>}
            {/* <WritingText {...example} urls={media.urls} /> */}
            {/* 2026-12-03：每篇范文单独定位，避免跨范文收录。 */}
            <div data-writing-highlight={`example:${index}`}><WritingText {...example} urls={media.urls} /></div>
          </article>)}
        </div> : <p className="muted" role="status">暂无范文。</p>
          : mode === "history" ? <div className="writing-history">
            {/* {submissions.length === 0 ? <p className="muted">暂无提交记录。</p> : submissions.map((item, index) => <details key={item.id} className="writing-history-item" open={index === 0}> */}
            {/* 2026-12-03：优先打开出处对应的提交详情。 */}
            {submissions.length === 0 ? <p className="muted">暂无提交记录。</p> : submissions.map((item, index) => <details key={item.id}
              className="writing-history-item" open={sourceSubmission ? item.id === sourceSubmission : index === 0}
              onToggle={(event) => {
                const open = event.currentTarget.open;
                setOpenedSubmissionId((current) => open ? item.id : current === item.id ? undefined : current);
              }}>
              <summary>
                <span>{dateText(item.submittedAt)}</span>
                <span>{item.wordCount ?? writingWordCount(item.answer)} 词</span>
                <span>{item.elapsedMs ? formatClock(item.elapsedMs) : "—"}</span>
              </summary>
              {/* <div className="writing-history-answer" lang="en">{item.answer}</div> */}
              {/* 2026-12-03：保留实际选中的历史作文提交 ID。 */}
              <div className="writing-history-answer" lang="en" data-typing-surface="submission" data-typing-submission={item.id}>{item.answer}</div>
            </details>)}
          </div>
          : <>
            {/* 2026-11-23：保存后的正文可查看，作答区下方提供提交和重新作答。 */}
            {submissionsError && <p className="notice danger" role="alert">{errorText(submissionsError)}</p>}
            {save.error && <p className="notice danger" role="alert">{errorText(save.error)}</p>}
            <textarea className="writing-answer" aria-label="作文作答" placeholder="在此输入作文" lang="en"
              // 2026-12-03：只读提交可收录，正在写作的草稿保持原作答交互。
              data-typing-surface={viewingSubmission ? "submission" : undefined} data-typing-submission={viewingSubmission ? latest.id : undefined}
              readOnly={viewingSubmission || save.isPending} value={answer}
              onChange={(event) => { dirty.current = true; setDraft(event.currentTarget.value); }} />
            <div className="writing-answer-footer">
              {viewingSubmission ? <>
                <span className="muted" role="status">已提交 · {dateText(latest?.submittedAt)}</span>
                <button type="button" className="button secondary" disabled={save.isPending} onClick={() => void startOver()}>重新作答</button>
              </> : <button type="button" className="button primary" onClick={submit}
                disabled={!desktopAvailable() || !wordCount || save.isPending}>
                {save.isPending ? "正在提交…" : "提交作文"}
              </button>}
              <output className="writing-word-count">已写 {wordCount} 词</output>
            </div>
            {!viewingSubmission && draftError && <p className="notice danger" role="alert">草稿未保存：{draftError}</p>}
          </>}
      </section>
      {analysisOpen && <>
        {splitter("answer", "analysis")}
        <aside id={`${paneId}-analysis`} className="paper-column writing-analysis-pane" aria-label="AI 分析"
          style={{ flexGrow: weights.analysis }}>
          <WritingAnalysisPanel question={question} submission={latest} viewing={viewingSubmission} />
        </aside>
      </>}
    </div>
    {/* 2026-12-03：独立弹窗维护收录内容。 */}
    {captureTyping && typingSelection && <TypingCaptureDialog selection={typingSelection} question={question} bankId={folderId}
      onClose={() => { setCaptureTyping(false); setTypingSelection(undefined); }} />}
  </section>;
}
