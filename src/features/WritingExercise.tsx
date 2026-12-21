// 2027-01-11?????????????????????
// 2026-11-21：双栏展示写作题面和图表，作答、范文共用当前内容与计时器。
// 2026-11-23：作文提交后持久化，并更新总览订阅的记录。
// 2026-12-01：保存用时、词数和题源，未提交正文自动留作草稿。
// 2026-12-01：AI 分析改为作答页右侧面板，题面、作答/范文和分析三栏宽度可拖拽调整。
import { useMutation, useQueryClient } from "@tanstack/react-query";
// import { ArrowLeft, Clock3, Sparkles } from "lucide-react";
// 2026-12-10：写作工具栏加入做题笔记入口。
// import { ArrowLeft, Clock3, NotebookPen, Sparkles } from "lucide-react";
// 2026-12-12：笔记图标由共用的侧栏笔记按钮提供。
// import { ArrowLeft, Clock3, Sparkles } from "lucide-react";
// 2026-12-17：侧栏新增题目讲解和范文分析入口，写作页不再打开做题笔记。
import { ArrowLeft, BookOpen, Clock3, FileText, Sparkles } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
// 2026-12-20：复用分栏拖动和释放，写作继续仅测量相邻可见栏。
import type { PointerEvent as ReactPointerEvent } from "react";
import { usePaneResize } from "../hooks/usePaneResize";
// import { Link } from "react-router-dom";
// 2026-12-03：从词汇出处跳转时按提交 ID 打开对应作文。
// import { Link, useSearchParams } from "react-router-dom";
// 2026-12-11：作答区取消历史视图，不再按查询参数选择旧提交。
import { Link } from "react-router-dom";
import { localImageRefs, parent, safeRelative } from "../domain/bankSource";
import { dateText } from "../domain/records";
// 2027-01-11：旧格式作答按原题号和已核验的文件别名关联。
// import { sameWritingSource, writingQuestionKey, writingWordCount } from "../domain/writing";
// 2026-12-16：小作文范文按正文匹配同题批改。
// import { sameWritingSource, writingExampleAnalyses, writingQuestionKey, writingWordCount } from "../domain/writing";
// 2026-12-17：讲解与范文分析改为题源字段，不再从提交批改记录匹配范文讲解。
import { sameWritingSource, writingQuestionKey, writingWordCount } from "../domain/writing";
// 2026-12-10：作文暂存与交卷接入应用关闭前的写入等待。
// 2026-12-20：Task 2 草稿和交卷固定开始编辑时的提交版本，冲突后仅重读，不丢弃正文。
import { registerWorkspaceWriter, trackWorkspaceWrite } from "../services/workspaceWrites";
import { useWorkspace } from "../components/WorkspaceGuard";
import type { WritingDraft, WritingQuestion, WritingSubmission } from "../domain/writing";
// 2026-12-21：修订保留上稿来源与本轮目标，对照只取本题本库的已核验报告。
import { comparableWritingScores, firstChange, revisionParent } from "../domain/writingRevision";
import { writingFeedback } from "../domain/studyDiagnosis";
type WritingInitial = Pick<WritingDraft, "answer" | "elapsedMs" | "previousId" | "revisionOf" | "revisionGoal">
  & { editing: boolean; draftId?: string };
import { desktop, desktopAvailable, errorText, type Document } from "../services/desktop";
// 2026-12-08：写作页提供当前题面、作文和已加载的批改。
import { assistantText, useAssistantPageContext } from "../services/assistantContext";
import { useFolderMedia } from "../services/folderBanks";
// import { useWritingAnalyses, useWritingDrafts, useWritingSubmissions, writingSubmissionsKey } from "../services/writingBank";
// 2026-12-10：作文提交事务完成后同步更新草稿缓存。
import { useWritingAnalyses, useWritingDrafts, useWritingSubmissions, writingDraftsKey, writingSubmissionsKey } from "../services/writingBank";
// import { WritingAnalysisPanel } from "./WritingAnalysisPanel";
// 2026-12-16：范文只展示报告正文，批改操作仍由作答页提供。
// import { WritingAnalysisPanel, WritingAnalysisReport } from "./WritingAnalysisPanel";
// 2026-12-10：右栏笔记直接编辑备忘录中的文件。
// import { useNoteEditor, NoteEditorPanel, NotePicker } from "./notes/NoteEditor";
// 2026-12-12：写作沿用听力和口语的侧栏笔记按钮。
// import { useNoteEditor, NoteEditorPanel, NotePicker, PracticeNoteButton } from "./notes/NoteEditor";
// 2026-12-17：题目讲解可编辑保存，范文分析以内置资料在侧栏只读展示；沿用原有右侧文档布局。
import { WritingAnalysisPanel } from "./WritingAnalysisPanel";
import { WritingExampleAnalysisPanel, WritingExplanationPanel } from "./WritingExplanation";
// 2026-12-03：写作选区直接进入打字练习收录。
import { readTypingSelection, TypingCaptureDialog } from "./TypingCapture";
// 2026-12-03：题面、范文和批改正文支持持久化高亮。
import { WritingHighlightActions } from "./WritingHighlights";
import { readingFragment } from "./reading/readingHtml";
import { formatClock, usePracticeClock } from "./reading/usePracticeClock";

// type WritingMode = "practice" | "model" | "history";
// 2026-12-11：作答区仅提供作答和范文视图。
type WritingMode = "practice" | "model";
type TimerState = "ready" | "running" | "paused";
// 2026-12-01：三块区域固定顺序，AI 分析按需展开在作答区右侧。
type WritingPane = "question" | "answer" | "analysis";
// const writingPaneOrder: WritingPane[] = ["question", "answer", "analysis"];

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
  // 2026-12-10：送批改的图只取自原题，排除另栏范文里的配图。
  const originalPrompt = document.createElement("template");
  originalPrompt.innerHTML = question.prompt.html;
  const chartSources = Array.from(originalPrompt.content.querySelectorAll("img"), (image) => image.getAttribute("src") ?? "");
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
    chartSources,
  };
}

// export function WritingExercise({ question, folderId, files, mode, back, practice, model, history }: {
// 2026-12-10：缺少题库标识的旧提交在题号可唯一归属时继续展示。
// export function WritingExercise({ question, folderId, files, mode, back, practice, model, history, uniqueQuestion }: {
// 2026-12-11：题目页面不再接收历史入口。
export function WritingExercise({ question, folderId, files, mode, back, practice, model, uniqueQuestion }: {
  question: WritingQuestion;
  folderId: string;
  uniqueQuestion: boolean;
  files: string[];
  mode: WritingMode;
  back: string;
  practice: string;
  model: string;
  // history: string;
}) {
  // 2026-12-01：先取正式提交和草稿，再按题目决定进入作答、回看还是继续上次草稿。
  const submissions = useWritingSubmissions();
  const drafts = useWritingDrafts();
  // const questionSubmissions = useMemo(() => (submissions.data ?? [])
  // 2026-12-11：作答与批改只在题目页面读取最新提交。
  // const latest = useMemo(() => (submissions.data ?? [])
  // 2026-12-16：保留同一题库的同题提交，重新作答后仍能找到范文对应的报告。
  const questionSubmissions = useMemo(() => (submissions.data ?? [])
    .map(({ value }) => value)
    // .filter((value) => value.task === question.task && value.questionId === question.id)
    // 2026-12-10：正式提交优先按题库匹配，旧数据可用文件路径和唯一题号回看。
    .filter((value) => value.task === question.task && value.questionId === question.id
      && (value.bankId ? value.bankId === folderId : uniqueQuestion && (!value.file || sameWritingSource(question.file, value.file))))
    // .sort((left, right) => right.submittedAt.localeCompare(left.submittedAt)),
    // 2026-12-11：保留最近一次提交供作答页查看。
    // .sort((left, right) => right.submittedAt.localeCompare(left.submittedAt))[0],
    // 2026-12-16：最新作答仍排第一，其他提交只用于匹配范文。
    // .sort((left, right) => right.submittedAt.localeCompare(left.submittedAt)),
    .sort((left, right) => right.submittedAt.localeCompare(left.submittedAt) || (question.task === "2" ? right.id.localeCompare(left.id) : 0)),
    // [submissions.data, question.task, question.id]);
    [submissions.data, question.task, question.id, question.file, folderId, uniqueQuestion]);
  // 2026-12-16：草稿和作答页继续以最近一次提交为准。
  const latest = questionSubmissions[0];
  const savedDraft = useMemo(() => (drafts.data ?? [])
    .map(({ value }) => value)
    // .filter((value) => value.task === question.task && value.questionId === question.id)
    // 2026-12-10：旧草稿同样带题库标识，避免跨题库恢复。
    .filter((value) => value.task === question.task && value.questionId === question.id && value.bankId === folderId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0],
    // [drafts.data, question.task, question.id]);
    [drafts.data, question.task, question.id, folderId]);
  // const [initial, setInitial] = useState<{ answer: string; elapsedMs: number; editing: boolean }>();
  // 2026-12-10：记住此次恢复的旧草稿标识，以便提交时一并清理。
  // const [initial, setInitial] = useState<{ answer: string; elapsedMs: number; editing: boolean; draftId?: string }>();
  // 2026-12-21：恢复上次未完成的修订。
  // const [initial, setInitial] = useState<{ answer: string; elapsedMs: number; editing: boolean; draftId?: string; previousId?: string | null }>();
  const [initial, setInitial] = useState<WritingInitial>();
  useEffect(() => {
    if (initial || drafts.isLoading || submissions.isLoading) return;
    setInitial({
      answer: savedDraft?.answer ?? "",
      elapsedMs: savedDraft?.elapsedMs ?? 0,
      // editing: Boolean(savedDraft) || questionSubmissions.length === 0,
      // 2026-12-11：有草稿时恢复草稿，否则优先打开最新提交。
      editing: Boolean(savedDraft) || !latest,
      // 2026-12-10：只清理当前题库实际恢复过的旧草稿。
      draftId: savedDraft?.id,
      revisionOf: savedDraft?.revisionOf, revisionGoal: savedDraft?.revisionGoal,
      previousId: savedDraft?.previousId === undefined ? latest?.id ?? null : savedDraft.previousId,
    });
  // }, [initial, drafts.isLoading, submissions.isLoading, savedDraft, questionSubmissions.length]);
  // 2026-12-11：初始化依赖实际展示的提交。
  }, [initial, drafts.isLoading, submissions.isLoading, savedDraft, latest]);

  if (!initial) return null;
  return <WritingSession key={`${question.file}:${initial.editing ? 1 : 0}:${initial.elapsedMs}`}
    question={question} folderId={folderId} files={files} mode={mode} back={back} practice={practice} model={model}
    // history={history} initial={initial} submissions={questionSubmissions} submissionsError={submissions.error} />;
    // 2026-12-11：作答会话只接收最近一次提交。
    // initial={initial} latest={latest} submissionsError={submissions.error} />;
    // 2026-12-16：把按题库筛选过的提交传给范文讲解。
    initial={initial} submissions={questionSubmissions} submissionsError={submissions.error} />;
}

// function WritingSession({ question, folderId, files, mode, back, practice, model, history, initial, submissions, submissionsError }: {
// 2026-12-11：移除会话内的历史列表状态。
// function WritingSession({ question, folderId, files, mode, back, practice, model, initial, latest, submissionsError }: {
// 2026-12-16：范文讲解使用同题提交，作答操作仍使用首条记录。
function WritingSession({ question, folderId, files, mode, back, practice, model, initial, submissions, submissionsError }: {
  question: WritingQuestion;
  folderId: string;
  files: string[];
  mode: WritingMode;
  back: string;
  practice: string;
  model: string;
  // history: string;
  // initial: { answer: string; elapsedMs: number; editing: boolean };
  // 2026-12-10：旧草稿标识仅在当前作答会话内使用。
  // initial: { answer: string; elapsedMs: number; editing: boolean; draftId?: string };
  // 2026-12-21：草稿元数据和初始化使用同一约束。
  // initial: { answer: string; elapsedMs: number; editing: boolean; draftId?: string; previousId?: string | null };
  initial: WritingInitial;
  // submissions: WritingSubmission[];
  // 2026-12-11：会话只使用最新提交。
  // latest?: WritingSubmission;
  // 2026-12-16：保留按时间倒序排列的当前题目提交。
  submissions: readonly WritingSubmission[];
  submissionsError: unknown;
}) {
  // 2026-12-03：历史页支持定位来源提交，普通进入仍打开最近一次。
  // const [params] = useSearchParams();
  // const sourceSubmission = submissions.find(({ id }) => id === params.get("submission"))?.id;
  const cache = useQueryClient();
  // const latest = submissions[0];
  // 2026-12-16：分开处理小作文范文讲解与最近一次作答。
  const latest = submissions[0];
  // 2026-12-21：改稿中允许放弃本次编辑，删除草稿前二次确认。
  // const workspaceId = useWorkspace().generation;
  const { generation: workspaceId, confirm } = useWorkspace();
  const previousId = useRef(initial.previousId);
  // 2026-12-21：改稿来源独立于并发写入所用的上一版本标识。
  const [revisionOf, setRevisionOf] = useState(initial.revisionOf);
  const [revisionGoal, setRevisionGoal] = useState(initial.revisionGoal ?? "");
  // 2026-12-21：等待放弃修订的持久化操作结束，防止编辑、提交或重复清理互相覆盖。
  const [clearingRevision, setClearingRevision] = useState(false);
  const inlineExplanation = mode === "model" && question.task === "1";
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
  // 2026-12-10：新建草稿按题库存放，交卷清理新键与本次恢复的旧键。
  const draftId = writingQuestionKey(question.task, question.id, folderId);
  const draftIds = initial.draftId && initial.draftId !== draftId ? [draftId, initial.draftId] : [draftId];
  const committing = useRef<Promise<unknown>>();
  const clearDraft = useCallback(async () => {
    await draftWrite.current;
    // await desktop.remove("writing-drafts", writingQuestionKey(question.task, question.id)).catch(() => {});
    // 2026-12-10：重新作答先清理本题草稿，清理失败时保留现有编辑内容。
    await trackWorkspaceWrite(Promise.all(draftIds.map((id) => desktop.remove("writing-drafts", id))));
    // 2026-12-21：同页来回切换不重新读到被放弃的旧修订。
    cache.setQueryData<Document<WritingDraft>[]>(writingDraftsKey, (all) => all?.filter((row) => !draftIds.includes(row.id)));
  // }, [question.task, question.id]);
  }, [draftId, initial.draftId]);
  // 2026-11-23：失败时保留作文和同一次提交的标识，重试可安全覆盖同一条记录。
  const save = useMutation({
    // mutationFn: (value: WritingSubmission) => desktop.put("writing-submissions", value.id, value),
    // 2026-12-10：等待旧写入结束，由桌面事务提交作文和草稿状态。
    mutationFn: async (value: WritingSubmission) => {
      await draftWrite.current;
      // await desktop.submitWriting(value, draftIds);
      await desktop.submitWriting(value, draftIds, workspaceId);
    },
    onSuccess: async (_, value) => {
      await cache.cancelQueries({ queryKey: writingSubmissionsKey });
      cache.setQueryData<Document<WritingSubmission>[]>(writingSubmissionsKey, (records) => [
        ...(records ?? []).filter(({ id }) => id !== value.id), { collection: "writing-submissions", id: value.id, value },
      ]);
      pending.current = null;
      previousId.current = value.id;
      dirty.current = false;
      // await clearDraft();
      // 2026-12-10：桌面已提交草稿清理，同步更新列表缓存。
      cache.setQueryData<Document<WritingDraft>[]>(writingDraftsKey, (documents) => documents?.filter(({ id }) => !draftIds.includes(id)));
      setDraft(null);
      setTimer("paused");
      void cache.invalidateQueries({ queryKey: writingSubmissionsKey });
      // 2026-12-10：重新读取数据库保留了较新的并发草稿。
      void cache.invalidateQueries({ queryKey: writingDraftsKey });
    },
    onSettled: () => { submitting.current = false; },
    onError: () => { if (question.task === "2") void cache.invalidateQueries({ queryKey: writingSubmissionsKey }); },
  });
  const clock = usePracticeClock(initial.editing ? initial.elapsedMs : 0,
    timer === "running" && mode === "practice" && !viewingSubmission && !save.isPending);
  const { elapsed, reset } = clock;
  const content = useMemo(() => writingContent(question, files), [question, files]);
  const media = useFolderMedia(folderId, content.resources);

  // 2026-12-01：AI 分析在右侧展开，默认权重与题面、作答保持均衡。
  // 2026-12-02：这次提交已有批改结果时，进入题目直接展开右侧分析，回看上次作答与分析。
  const analyses = useWritingAnalyses();
  // 2026-12-21：新稿未批改时仍能对照正文；从未核验的旧报告中不提取分数。
  const base = revisionParent(submissions, viewingSubmission ? latest?.revisionOf : revisionOf);
  const difference = useMemo(() => base && firstChange(base.answer, answer), [base, answer]);
  const checkedReport = (item?: WritingSubmission) => item && analyses.data?.find(({ value }) =>
    value.submissionId === item.id && value.task === item.task && value.questionId === item.questionId
    && (!value.submittedAt || value.submittedAt === item.submittedAt))?.value;
  const scores = viewingSubmission ? comparableWritingScores(checkedReport(base), checkedReport(latest)) : [];
  // 2026-12-16：范文只读现有报告，补做分析后随查询缓存刷新。
  // 2026-12-17：范文分析改由题源字段维护，旧的提交批改报告匹配停止使用。
  // const explanations = useMemo(() => inlineExplanation
  //   ? writingExampleAnalyses(question, submissions, (analyses.data ?? []).map(({ value }) => value))
  //   : [], [inlineExplanation, question, submissions, analyses.data]);
  // 2026-12-08：历史模式使用正在查看的提交，作答模式读取实时草稿。
  // const [openedSubmissionId, setOpenedSubmissionId] = useState<string>();
  // 2026-12-10：Task 1 历史重批以实际展开的提交为目标。
  // const historySubmission = submissions.find(({ id }) => id === (openedSubmissionId ?? sourceSubmission)) ?? latest;
  useAssistantPageContext("写作", () => {
    // const current = mode === "history"
    //   ? submissions.find(({ id }) => id === (openedSubmissionId ?? sourceSubmission)) ?? latest
    //   : viewingSubmission ? latest : undefined;
    // 2026-12-10：助手与批改面板共用当前历史提交。
    // const current = mode === "history" ? historySubmission : viewingSubmission ? latest : undefined;
    // 2026-12-11：助手仅关联作答页当前查看的提交。
    // const current = viewingSubmission ? latest : undefined;
    // const currentAnalysis = analyses.data?.find(({ value }) => value.submissionId === current?.id)?.value;
    // 2026-12-16：范文页助手只关联当前范文的讲解，避免混入另一次作答。
    // 2026-12-17：范文讲解并入题源，助手直接读取当前题目的讲解与范文分析。
    const current = inlineExplanation ? undefined : viewingSubmission ? latest : undefined;
    const currentAnalysis = inlineExplanation ? undefined
      : analyses.data?.find(({ value }) => value.submissionId === current?.id)?.value;
    const contextAnswer = inlineExplanation ? question.examples[0]?.text ?? "" : current?.answer ?? answer;
    const contextExplanation = inlineExplanation
      ? [question.explanation, question.examples[0]?.analysis].filter((part): part is string => Boolean(part)).join("\n\n")
      // 2026-12-21：当前页助手与学习诊断共用评分证据过滤。
      // : currentAnalysis?.content ?? "";
      : currentAnalysis ? writingFeedback(currentAnalysis) : "";
    // 2026-12-10：兼容仅提供富文本的题库，并把页面有图和已提供图表数据区分开。
    const questionText = assistantText(question.prompt.text, 5500)
      || assistantText(readingFragment(question.prompt.html, () => undefined).textContent ?? undefined, 5500);
    const questionImageCount = Math.max(question.images.length, question.prompt.html.match(/<img\b/gi)?.length ?? 0);
    return {
      module: "writing", title: question.title,
      attempt: { kind: "writing", task: question.task, questionId: question.id, bankId: folderId, recordId: current?.id },
      data: {
        // phase: mode === "model" ? "范文" : mode === "history" ? "历史提交" : viewingSubmission ? "已提交" : "正在作答",
        // 2026-12-11：当前页面只在范文、已提交和正在作答间切换。
        phase: mode === "model" ? "范文" : viewingSubmission ? "已提交" : "正在作答",
        task: question.task,
        // question: assistantText(question.prompt.text, 5500),
        // questionImageCount: question.images.length,
        // 2026-12-10：附带题号、题型和完整文字，缺少图表值时允许先给出构思。
        questionCode: question.code || question.id,
        questionType: assistantText(question.category, 120),
        question: questionText,
        questionImageCount,
        chartData: questionImageCount > 0 ? "页面有题图。本轮已附带题面文字和题型，图像及图表数值未附带。" : undefined,
        // answer: assistantText(current?.answer ?? answer, 10000),
        // wordCount: current?.wordCount ?? writingWordCount(current?.answer ?? answer),
        // 2026-12-16：按讲解对应的正文提供词数。
        answer: assistantText(contextAnswer, 10000),
        wordCount: current?.wordCount ?? writingWordCount(contextAnswer),
        analysis: assistantText(contextExplanation, 5500),
        examples: mode === "model" ? question.examples.slice(0, 2).map((example) => ({
          band: example.band, text: assistantText(example.text, 3500),
        })) : undefined,
      },
    };
  });
  const analyzed = useMemo(() => latest !== undefined && (analyses.data ?? [])
    .some(({ value }) => value.submissionId === latest.id), [analyses.data, latest]);
  // const [analysisOpen, setAnalysisOpen] = useState(analyzed && viewingSubmission);
  // 2026-12-10：笔记和分析共用原来的右栏及拖拽宽度，切换时保留编辑和分析状态。
  // const initiallyOpen = analyzed && viewingSubmission;
  // const [rightPane, setRightPane] = useState<"analysis" | "note" | null>(initiallyOpen ? "analysis" : null);
  // 2026-12-16：小作文范文页隐藏批改栏，保留笔记和返回作答页时的侧栏选择。
  // 2026-12-17：右侧承载 AI 分析、题目讲解和范文分析，旧做题笔记状态停止使用。
  const initiallyOpen = !inlineExplanation && analyzed && viewingSubmission;
  const [selectedPane, setRightPane] = useState<"analysis" | "explanation" | "exampleAnalysis" | null>(initiallyOpen ? "analysis" : null);
  const rightPane = inlineExplanation && selectedPane === "analysis" ? null : selectedPane;
  const [analysisMounted, setAnalysisMounted] = useState(initiallyOpen);
  const analysisOpen = rightPane === "analysis";
  const documentPaneOpen = rightPane === "explanation" || rightPane === "exampleAnalysis";
  // 2026-12-17：首次打开题目讲解后保留编辑草稿，切换 AI 分析时不卸载。
  const [explanationMounted, setExplanationMounted] = useState(false);
  // const [notePickerOpen, setNotePickerOpen] = useState(false);
  // const noteEditor = useNoteEditor();
  // const openedAnalysis = useRef(analyzed && viewingSubmission);
  // 2026-12-16：从范文首次进入作答时，按原规则展开已完成的批改。
  const openedAnalysis = useRef(initiallyOpen);
  useEffect(() => {
    // if (!analyzed || !viewingSubmission || openedAnalysis.current) return;
    // 2026-12-16：小作文讲解只在范文底部显示。
    if (inlineExplanation || !analyzed || !viewingSubmission || openedAnalysis.current) return;
    openedAnalysis.current = true;
    // setAnalysisOpen(true);
    // 2026-12-10：已有报告仍会自动展开，用户选择笔记后保留其面板选择。
    setAnalysisMounted(true);
    setRightPane("analysis");
  // }, [analyzed, viewingSubmission]);
  // 2026-12-16：切换到作答页时重新判断是否展开分析。
  }, [inlineExplanation, analyzed, viewingSubmission]);
  const paneId = useId();
  // const [weights, setWeights] = useState<Record<WritingPane, number>>({ question: 4, answer: 5, analysis: 4 });
  // 2026-12-09：桌面并排时给作答和范文栏更多空间。
  const [weights, setWeights] = useState<Record<WritingPane, number>>({ question: 4, answer: 6, analysis: 3 });
  const layout = useRef<HTMLDivElement>(null);
  // const drag = useRef<{ left: WritingPane; right: WritingPane; startX: number; leftWeight: number; rightWeight: number;
  // total: number; width: number }>();
  const { beginResize, moveResize, endResize, resizeByKeyboard } = usePaneResize(weights, setWeights);
  // const panes = writingPaneOrder.filter((key) => key !== "analysis" || analysisOpen);
  // 2026-12-01：拖动相邻两栏之间的分隔条，按当前总权重换算成两栏的弹性变化。
  function startResize(event: ReactPointerEvent<HTMLDivElement>, left: WritingPane, right: WritingPane) {
    // const container = layout.current;
    // if (!container) return;
    // 2026-12-09：按分隔线两侧的宽度计算拖动，分析移到下方时也能调整题面与作答的比例。
    const leftPane = event.currentTarget.previousElementSibling;
    const rightPane = event.currentTarget.nextElementSibling;
    if (!leftPane || !rightPane) return;
    // event.preventDefault();
    // event.currentTarget.setPointerCapture(event.pointerId);
    // // const total = panes.reduce((sum, key) => sum + (weights[key] ?? 1), 0);
    // const total = weights[left] + weights[right];
    // drag.current = { left, right, startX: event.clientX, leftWeight: weights[left] ?? 1,
    // // rightWeight: weights[right] ?? 1, total, width: container.getBoundingClientRect().width };
    // rightWeight: weights[right] ?? 1, total, width: leftPane.getBoundingClientRect().width + rightPane.getBoundingClientRect().width };
    // }
    const width = leftPane.getBoundingClientRect().width + rightPane.getBoundingClientRect().width;
    beginResize(event, left, right, weights[left] + weights[right], width);
  }
  // function moveResize(event: ReactPointerEvent<HTMLDivElement>) {
  // const current = drag.current;
  // if (!current) return;
  // const delta = (event.clientX - current.startX) / Math.max(1, current.width) * current.total;
  // const minimum = 1.5;
  // const nextLeft = Math.min(Math.max(current.leftWeight + delta, minimum), current.leftWeight + current.rightWeight - minimum);
  // setWeights((values) => ({ ...values, [current.left]: nextLeft,
  // [current.right]: current.leftWeight + current.rightWeight - nextLeft }));
  // }
  // function endResize(event: ReactPointerEvent<HTMLDivElement>) {
  // drag.current = undefined;
  // if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  // }
  // function resizeByKeyboard(delta: number, left: WritingPane, right: WritingPane) {
  // setWeights((values) => {
  // const leftValue = values[left] ?? 1;
  // const rightValue = values[right] ?? 1;
  // const next = Math.min(Math.max(leftValue + delta, 1.5), leftValue + rightValue - 1.5);
  // return { ...values, [left]: next, [right]: leftValue + rightValue - next };
  // });
  // }

  function splitter(left: WritingPane, right: WritingPane) {
    return <div key={`${left}:${right}`} className="writing-pane-splitter" role="separator" aria-orientation="vertical"
      // 2026-12-09：分析移动到下方时按右侧面板标识隐藏对应的分隔条。
      data-right-pane={right}
      tabIndex={0} aria-label="调整左右宽度"
      onPointerDown={(event) => startResize(event, left, right)}
      onPointerMove={moveResize}
      onPointerUp={endResize}
      onPointerCancel={endResize}
      onLostPointerCapture={endResize}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") { event.preventDefault(); resizeByKeyboard(-0.3, left, right); }
        if (event.key === "ArrowRight") { event.preventDefault(); resizeByKeyboard(0.3, left, right); }
      }} />;
  }

  // 2026-12-01：作答和计时变化后合并写入一份草稿，离开页面时再补一次。
  const current = useRef({ answer, timer });
  current.current = { answer, timer };
  const persist = useCallback((text = current.current.answer, ms = elapsed()) => {
    // if (!desktopAvailable() || viewingSubmission) return;
    // const id = writingQuestionKey(question.task, question.id);
    // if (!text.trim() && ms === 0) {
    //   void desktop.remove("writing-drafts", id).catch(() => {});
    //   return;
    // }
    // 2026-12-10：交卷期间暂停草稿写入，暂存和删除都进入同一队列。
    if (submitting.current) return committing.current;
    if (!desktopAvailable() || viewingSubmission) return;
    const value: WritingDraft = {
      // id, task: question.task, questionId: question.id, title: question.title, bankId: folderId,
      // 2026-12-10：持久化使用题库内的草稿标识。
      id: draftId, task: question.task, questionId: question.id, title: question.title, bankId: folderId,
      file: question.file, answer: text, elapsedMs: ms, updatedAt: new Date().toISOString(),
      // 2026-12-21：按现有草稿队列合并写入修订目标。
      revisionOf, revisionGoal: revisionOf ? revisionGoal.trim() || undefined : undefined,
      previousId: question.task === "2" ? previousId.current : undefined,
    };
    // draftWrite.current = draftWrite.current
    //   .then(() => desktop.put("writing-drafts", id, value))
    //   .then(() => setDraftError(""))
    //   .catch((reason) => setDraftError(errorText(reason)));
    // 2026-12-10：保留失败通知，也让关窗和备份收到实际写入结果。
    // const write = trackWorkspaceWrite(draftWrite.current.then(() => text.trim() || ms > 0
    const write = trackWorkspaceWrite(draftWrite.current.then(() => text.trim() || ms > 0 || revisionOf
      ? desktop.put("writing-drafts", draftId, value) : desktop.remove("writing-drafts", draftId)));
    // 2026-12-21：同一队列同步本地缓存，短时间内重开题目也能恢复刚保存的正文及目标。
    // draftWrite.current = write.then(() => setDraftError(""), (reason) => setDraftError(errorText(reason)));
    draftWrite.current = write.then(() => {
      cache.setQueryData<Document<WritingDraft>[]>(writingDraftsKey, (all) => {
        if (!all) return all;
        const rest = all.filter((row) => row.id !== draftId);
        return text.trim() || ms > 0 || revisionOf ? [...rest, { collection: "writing-drafts", id: draftId, value }] : rest;
      });
      setDraftError("");
    }, (reason) => setDraftError(errorText(reason)));
    return write;
  // }, [elapsed, folderId, question, viewingSubmission]);
  // }, [elapsed, folderId, question, viewingSubmission, draftId]);
  }, [elapsed, folderId, question, viewingSubmission, draftId, revisionOf, revisionGoal]);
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
  // 2026-12-10：关闭窗口前立即暂存当前正文、计时，或等待正在提交的作文。
  useEffect(() => registerWorkspaceWriter(async () => {
    if (submitting.current) await committing.current;
    else if (dirty.current) await persistRef.current();
  }), []);

  // 2026-11-23：防止连续点击重复提交，用户重写时清空旧正文和计时。
  // 2026-12-20：另一处重交后留在当前草稿，由用户核对并明确选择追加版本。
  const changed = question.task === "2" && !viewingSubmission && previousId.current !== (latest?.id ?? null);
  function submit() {
    // 2026-12-21：缺少原稿或正文相同的修订不能作为一次有效改稿提交。
    // if (submitting.current || !wordCount || viewingSubmission || !desktopAvailable()) return;
    if (submitting.current || clearingRevision || !wordCount || viewingSubmission || !desktopAvailable()
      || revisionOf && (!base || !difference)) return;
    if (changed) {
      previousId.current = latest?.id ?? null;
      pending.current = null;
      if (analysisOpen) setRightPane(null);
    }
    const text = answer.trim();
    const prior = pending.current;
    // 2026-12-21：目标发生变化时不能沿用上一次失败请求的旧内容。
    // const value = prior?.answer === text ? prior : {
    const goal = revisionOf ? revisionGoal.trim() || undefined : undefined;
    const value = prior?.answer === text && prior.revisionGoal === goal && prior.revisionOf === revisionOf ? prior : {
      id: crypto.randomUUID(), task: question.task, questionId: question.id, title: question.title,
      submittedAt: new Date().toISOString(), answer: text, elapsedMs: elapsed(), wordCount,
      bankId: folderId, file: question.file, code: question.code, category: question.category,
      revisionOf, revisionGoal: goal,
      previousId: question.task === "2" ? previousId.current : undefined,
    };
    pending.current = value;
    submitting.current = true;
    // save.mutate(value);
    // 2026-12-10：等待完整提交流程，供关窗和快照统一检查。
    committing.current = trackWorkspaceWrite(save.mutateAsync(value));
  }

  async function startOver() {
    // dirty.current = false;
    // await clearDraft();
    // 2026-12-10：草稿删除成功后再重置编辑器，失败时保留正文。
    try { await clearDraft(); }
    catch (reason) { setDraftError(errorText(reason)); return; }
    dirty.current = false;
    previousId.current = latest?.id ?? null;
    // 2026-12-21：空白作答不继承修订目标。
    setRevisionOf(undefined);
    setRevisionGoal("");
    pending.current = null;
    setDraft("");
    setTimer("ready");
    reset();
    save.reset();
  }

  // 2026-12-21：复制上稿建立新草稿，原文和原分析完全保留。查看批改不自动发送请求。
  function revise() {
    if (!latest || !viewingSubmission || submitting.current) return;
    pending.current = null;
    previousId.current = latest.id;
    dirty.current = true;
    setRevisionOf(latest.id);
    setRevisionGoal("");
    setDraft(latest.answer);
    setTimer("ready");
    reset();
    save.reset();
    if (analyzed) {
      setAnalysisMounted(true);
      setRightPane("analysis");
    }
  }

  async function abandonRevision() {
    if (!revisionOf || submitting.current || clearingRevision ||
      !await confirm("只放弃当前未提交的修订，已提交的作文与批改都保留。", "放弃修订")) return;
    setClearingRevision(true);
    dirty.current = false;
    try { await clearDraft(); }
    catch (reason) { dirty.current = true; setDraftError(errorText(reason)); return; }
    finally { setClearingRevision(false); }
    setDraft(null);
    setRevisionOf(undefined);
    setRevisionGoal("");
    pending.current = null;
    setTimer("paused");
    reset();
    save.reset();
  }

  // 2026-12-21：备份缺少原稿时，允许显式解除失效关联，保留当前正文和计时。
  async function keepAsDraft() {
    if (!revisionOf || base || viewingSubmission || submitting.current || submissionsError
      || !await confirm("原稿无法唯一定位。保留当前正文和计时，移除失效的原稿关联和修改目标，之后可独立提交。", "保留为独立草稿")) return;
    previousId.current = latest?.id ?? null;
    pending.current = null;
    dirty.current = true;
    setRevisionOf(undefined);
    setRevisionGoal("");
    save.reset();
  }

  const tabs = <>
    <Link to={practice} aria-current={mode === "practice" ? "page" : undefined}>作答</Link>
    <Link to={model} aria-current={mode === "model" ? "page" : undefined}>范文</Link>
    {/* {submissions.length > 0 && <Link to={history} aria-current={mode === "history" ? "page" : undefined}>历史</Link>} */}
  </>;

  // 2026-11-21：写作题面和作答区使用正文剩余高度，AI 分析打开后三栏并排。
  return <section className="writing-session exercise-page">
    <div className="section-heading writing-session-heading">
      {/* 2026-11-21：题目名称与返回链接同行，右侧计时操作垂直对齐。 */}
      <div className="writing-heading-main">
        {/* <Link className="back-link" to={back}><ArrowLeft size={16} aria-hidden="true" />返回写作题库</Link> */}
        {/* 2026-12-10：从作答页返回前保护未保存的笔记。 */}
        {/* 2026-12-17：写作页移除笔记交互，题目讲解采用显式保存。 */}
        {/* <Link className="back-link" to={back} onClick={(event) => { if (!noteEditor.canSwitch()) event.preventDefault(); }}> */}
        <Link className="back-link" to={back}>
          <ArrowLeft size={16} aria-hidden="true" />返回写作题库
        </Link>
        <h2>{question.title}</h2>
      </div>
      {/* 2026-12-10：高亮操作并入标题行，位于题名与 AI 分析工具之间。 */}
      <WritingHighlightActions root={layout} question={question} bankId={folderId}
        mountedContent={[mode, media.loading, media.urls, analyses.data, analysisOpen]} />
      {/* <div className="table-actions"> */}
      {/* 2026-12-09：计时单独成组，侧栏按钮用展开状态提示当前布局。 */}
      <div className="table-actions writing-session-tools">
        {/* 2026-12-03：仅在选中可收录内容时显示操作。 */}
        {/* {typingSelection && <button type="button" className="button secondary" onClick={() => setCaptureTyping(true)}>加入打字练习</button>} */}
        {/* 2026-12-03：写作选区收录到词汇中心。 */}
        {typingSelection && <button type="button" className="button secondary" onClick={() => setCaptureTyping(true)}>收录词汇</button>}
        {/* {mode === "practice" && !viewingSubmission && <> */}
        {mode === "practice" && !viewingSubmission && <div className="writing-timer-actions" role="group" aria-label="计时操作">
          <span className="time" role="timer" aria-label="作答计时"><Clock3 size={16} aria-hidden="true" />{formatClock(clock.elapsedMs)}</span>
          <button className="button secondary" type="button" disabled={save.isPending}
            onClick={() => { dirty.current = true; setTimer(timer === "running" ? "paused" : "running"); }}>
            {timer === "ready" ? "开始计时" : timer === "running" ? "暂停计时" : "继续计时"}
          </button>
        {/* </>} */}
        </div>}
        {/* 2026-12-10：两个右栏入口在工具区内相邻，窄窗口也作为一组换行。 */}
        {/* <div className="writing-side-pane-actions"> */}
        {/* 2026-12-12：用听力同款边框统一分组笔记和 AI 分析。 */}
        {/* 2026-12-17：做题笔记入口改为题源内的题目讲解。 */}
        <div className="practice-pane-actions" role="group" aria-label="侧栏面板">
          <span className="practice-pane-label" aria-hidden="true">侧栏</span>
          {/* 2026-12-10：笔记按钮弹出选择窗口，选中或新建后在右栏打开。 */}
          {/* <button type="button" className="button secondary practice-pane-toggle" aria-haspopup="dialog"
            aria-pressed={rightPane === "note"} disabled={!desktopAvailable() || noteEditor.save.isPending}
            onClick={() => setNotePickerOpen(true)}> */}
          {/* 2026-12-11：再次点击已选中的笔记按钮直接收起右栏，保留会话中的笔记草稿。 */}
          {/* <button type="button" className="button secondary practice-pane-toggle"
            aria-haspopup={rightPane === "note" ? undefined : "dialog"} aria-pressed={rightPane === "note"}
            aria-controls={rightPane === "note" ? `${paneId}-analysis` : undefined}
            disabled={!desktopAvailable() || (rightPane !== "note" && noteEditor.save.isPending)}
            onClick={() => {
              if (rightPane === "note") setRightPane(null);
              else setNotePickerOpen(true);
            }}>
            <NotebookPen size={16} aria-hidden="true" />笔记
          </button> */}
          {/* 2026-12-12：笔记仍通过原有选择器打开，收起后保留当前草稿。 */}
          {/* 2026-12-17：题目讲解直接展开当前题目的文档，不再弹出备忘录选择器。 */}
          {/* <PracticeNoteButton open={rightPane === "note"} paneId={`${paneId}-analysis`} saving={noteEditor.save.isPending}
            onToggle={() => {
              if (rightPane === "note") setRightPane(null);
              else setNotePickerOpen(true);
            }} /> */}
          <button type="button" className="button secondary practice-pane-toggle" aria-expanded={rightPane === "explanation"}
            aria-controls={rightPane === "explanation" ? `${paneId}-side` : undefined}
            disabled={!desktopAvailable()} onClick={() => {
              setExplanationMounted(true);
              setRightPane((pane) => pane === "explanation" ? null : "explanation");
            }}>
            <BookOpen size={16} aria-hidden="true" />题目讲解
          </button>
          {/* 2026-12-17：范文分析从范文底部移到侧栏，和内联文档一样按需展开。 */}
          <button type="button" className="button secondary practice-pane-toggle" aria-expanded={rightPane === "exampleAnalysis"}
            aria-controls={rightPane === "exampleAnalysis" ? `${paneId}-side` : undefined}
            onClick={() => setRightPane((pane) => pane === "exampleAnalysis" ? null : "exampleAnalysis")}>
            <FileText size={16} aria-hidden="true" />范文分析
          </button>
          {/* 2026-12-01：AI 分析入口固定在标题行，位于计时操作右侧。 */}
          {/* <button type="button" className="button secondary" aria-expanded={analysisOpen} */}
          {/* 2026-12-16：范文页只读讲解，开始分析和重新分析留在作答页。 */}
          {!inlineExplanation && <button type="button" className="button secondary practice-pane-toggle" aria-expanded={analysisOpen}
            aria-controls={analysisOpen ? `${paneId}-side` : undefined}
            // onClick={() => setAnalysisOpen((open) => !open)}>
            // 2026-12-10：点击 AI 分析可从笔记切回，已发出的批改继续执行。
            onClick={() => {
              openedAnalysis.current = true;
              setAnalysisMounted(true);
              setRightPane((pane) => pane === "analysis" ? null : "analysis");
            }}>
            <Sparkles size={16} aria-hidden="true" />AI 分析
          </button>}
        </div>
      </div>
    </div>
    {/* 2026-12-03：复用听力工具栏的高亮、标记和取消操作。 */}
    {/* <WritingHighlightActions root={layout} question={question} bankId={folderId}
      mountedContent={[mode, media.loading, media.urls, analyses.data, analysisOpen]} /> */}
    {/* <div className="writing-paper" ref={layout}> */}
    {/* 2026-12-03：支持用鼠标或键盘选择写作材料。 */}
    {/* 2026-12-09：按分析栏是否打开调整可用宽度，窄窗口将分析排在作答下方。 */}
    <div className="writing-paper" ref={layout}
      // data-analysis-open={analysisOpen || undefined}
      // 2026-12-10：笔记和分析共用原右栏的窄窗口布局。
      // 2026-12-17：题目讲解和 AI 分析继续共用该右栏。
      data-analysis-open={rightPane !== null || undefined}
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
            {/* 2026-12-16：已有分析在对应范文下方合并为一个默认收起的讲解块。 */}
            {/* 2026-12-17：范文分析改由侧栏只读展示，范文正文下方不再重复放置折叠块。 */}
            {/* {explanations[index] && <details className="writing-analysis-section writing-example-explanation" lang="zh-CN"
              key={explanations[index].submissionId}>
              <summary><h3>范文讲解</h3></summary>
              <div className="writing-analysis-section-body writing-analysis">
                <WritingAnalysisReport analysis={explanations[index]} />
              </div>
            </details>} */}
          </article>)}
        </div> : <p className="muted" role="status">暂无范文。</p>
          // : mode === "history" ? <div className="writing-history">
          //   {/* {submissions.length === 0 ? <p className="muted">暂无提交记录。</p> : submissions.map((item, index) => <details key={item.id} className="writing-history-item" open={index === 0}> */}
          //   {/* 2026-12-03：优先打开出处对应的提交详情。 */}
          //   {submissions.length === 0 ? <p className="muted">暂无提交记录。</p> : submissions.map((item, index) => <details key={item.id}
          //     className="writing-history-item" open={sourceSubmission ? item.id === sourceSubmission : index === 0}
          //     onToggle={(event) => {
          //       const open = event.currentTarget.open;
          //       setOpenedSubmissionId((current) => open ? item.id : current === item.id ? undefined : current);
          //     }}>
          //     <summary>
          //       <span>{dateText(item.submittedAt)}</span>
          //       <span>{item.wordCount ?? writingWordCount(item.answer)} 词</span>
          //       <span>{item.elapsedMs ? formatClock(item.elapsedMs) : "—"}</span>
          //     </summary>
          //     {/* <div className="writing-history-answer" lang="en">{item.answer}</div> */}
          //     {/* 2026-12-03：保留实际选中的历史作文提交 ID。 */}
          //     <div className="writing-history-answer" lang="en" data-typing-surface="submission" data-typing-submission={item.id}>{item.answer}</div>
          //   </details>)}
          // </div>
          // 2026-12-11：取消作答区历史列表，直接进入现有作答分支。
          : <>
            {/* 2026-11-23：保存后的正文可查看，作答区下方提供提交和重新作答。 */}
            {submissionsError && <p className="notice danger" role="alert">{errorText(submissionsError)}</p>}
            {save.error && <p className="notice danger" role="alert">{errorText(save.error)}</p>}
            {changed && <details className="notice">
              <summary>提交记录已更新。展开核对后，可将当前草稿另存为新版本。</summary>
              <p style={{ whiteSpace: "pre-wrap" }}>{latest?.answer ?? "当前没有已提交的作文。"}</p>
            </details>}
            {/* 2026-12-21：原稿和修改目标可回看，避免自动给出“已改善”的结论。 */}
            {!viewingSubmission && revisionOf && <label className="writing-revision-goal">本轮修改目标
              <input value={revisionGoal} maxLength={180} placeholder="例如，给第二段的观点补一个具体例子"
                disabled={save.isPending || clearingRevision} onChange={(event) => { dirty.current = true; setRevisionGoal(event.target.value); }} /></label>}
            {base && <details className="practice-compare writing-revision">
              <summary>对照原稿 · {dateText(base.submittedAt)} · {difference ? "查看改动" : "正文尚未变化"}</summary>
              {viewingSubmission && latest.revisionGoal && <p>本轮目标 · {latest.revisionGoal}</p>}
              {difference && <section>
                <b>首处变化附近</b>
                <p lang="en">− {difference.before || "（新增）"}</p>
                <p lang="en">+ {difference.after || "（删除）"}</p>
              </section>}
              {scores.length > 0 && <p>同模型练习估分 · {scores.map((row) =>
                `${row.dimension} ${row.before} → ${row.after}`).join(" · ")}。请逐项对照理由和原句。</p>}
              <b>原稿全文</b><p lang="en">{base.answer}</p>
            </details>}
            {!base && (viewingSubmission ? latest?.revisionOf : revisionOf) &&
              <p className="muted">无法核对原稿，当前作文仍完整保留。
                {!viewingSubmission && !submissionsError && <button type="button" className="text-button"
                  disabled={save.isPending || clearingRevision} onClick={() => void keepAsDraft()}>保留为独立草稿</button>}</p>}
            <textarea className="writing-answer" aria-label="作文作答" placeholder="在此输入作文" lang="en"
              // 2026-12-03：只读提交可收录，正在写作的草稿保持原作答交互。
              data-typing-surface={viewingSubmission ? "submission" : undefined} data-typing-submission={viewingSubmission ? latest.id : undefined}
              // 2026-12-21：放弃修订期间锁定正文，避免继续输入后被较早的操作清空。
              // readOnly={viewingSubmission || save.isPending} value={answer}
              readOnly={viewingSubmission || save.isPending || clearingRevision} value={answer}
              onChange={(event) => { dirty.current = true; setDraft(event.currentTarget.value); }} />
            <div className="writing-answer-footer">
              {viewingSubmission ? <>
                <span className="muted" role="status">已提交 · {dateText(latest?.submittedAt)}</span>
                <button type="button" className="button primary" disabled={save.isPending} onClick={revise}>基于上稿修改</button>
                <button type="button" className="button secondary" disabled={save.isPending} onClick={() => void startOver()}>重新作答</button>
              </> : <button type="button" className="button primary" onClick={submit}
                // 2026-12-21：无正文修改不能把同一稿重复计作修订。
                // disabled={!desktopAvailable() || !wordCount || save.isPending}>
                disabled={!desktopAvailable() || !wordCount || save.isPending || clearingRevision || !!revisionOf && (!base || !difference)}>
                {/* {save.isPending ? "正在提交…" : "提交作文"} */}
                {save.isPending ? "正在提交…" : changed ? "作为新版本提交" : "提交作文"}
              </button>}
              <output className="writing-word-count">已写 {wordCount} 词</output>
              {!viewingSubmission && revisionOf && latest && <button className="text-button" type="button"
                disabled={save.isPending || clearingRevision} onClick={() => void abandonRevision()}>放弃修订</button>}
            </div>
            {!viewingSubmission && draftError && <p className="notice danger" role="alert">草稿未保存：{draftError}</p>}
          </>}
      </section>
      {/* {analysisOpen && <>
        {splitter("answer", "analysis")}
        <aside id={`${paneId}-analysis`} className="paper-column writing-analysis-pane" aria-label="AI 分析"
          style={{ flexGrow: weights.analysis }}>
          <WritingAnalysisPanel question={question} bankId={folderId} files={files} chartSources={content.chartSources}
            submission={question.task === "1" && mode === "history" ? historySubmission : latest}
            viewing={question.task === "1" && mode === "history" ? Boolean(historySubmission) : viewingSubmission}
            historical={question.task === "1" && mode === "history"} />
        </aside>
      </>} */}
      {/* 2026-12-10：保持同一侧栏和分隔条，笔记与 AI 报告按当前选择切换。 */}
      {/* 2026-12-17：同一侧栏继续承载 AI 分析、题目讲解和范文分析。 */}
      {rightPane && splitter("answer", "analysis")}
      {/* <aside id={`${paneId}-analysis`} className="paper-column writing-analysis-pane" hidden={!rightPane} ...> */}
      {/* 2026-12-14：作文笔记复用听力和口语侧栏向正文传递剩余高度的布局。 */}
      <aside id={`${paneId}-side`} className={`paper-column writing-analysis-pane${documentPaneOpen ? " writing-document-pane" : ""}`}
        hidden={!rightPane}
        aria-label={rightPane === "explanation" ? "题目讲解" : rightPane === "exampleAnalysis" ? "范文分析" : "AI 分析"} style={{ flexGrow: weights.analysis }}>
        {analysisMounted && <div hidden={!analysisOpen}>
          {/* 2026-12-20：按提交隔离错误状态，冲突刷新得到的另一份作答只允许手动批改。 */}
          <WritingAnalysisPanel question={question} bankId={folderId} files={files} chartSources={content.chartSources}
            key={question.task === "2" ? latest?.id : undefined}
            // 2026-12-21：打开批改栏只回看，不代表同意发送。
            // allowAutomatic={question.task === "1" || previousId.current === latest?.id}
            // submission={question.task === "1" && mode === "history" ? historySubmission : latest}
            // viewing={question.task === "1" && mode === "history" ? Boolean(historySubmission) : viewingSubmission}
            // historical={question.task === "1" && mode === "history"} active={analysisOpen} />
            // 2026-12-11：批改栏与作答区使用同一次最新提交。
            // submission={latest} viewing={viewingSubmission} active={analysisOpen} />
            // 2026-12-16：保留进行中的批改，隐藏时不重复渲染同一报告的高亮锚点。
            // submission={inlineExplanation ? undefined : latest} viewing={viewingSubmission} active={analysisOpen} />
            // 2026-12-21：改稿时绑定原稿的分析，题目在另一窗口重新提交也不会串稿。
            // submission={inlineExplanation ? undefined : latest} history={question.task === "2" ? submissions.slice(1) : undefined} viewing={viewingSubmission} active={analysisOpen} />
            submission={inlineExplanation ? undefined : !viewingSubmission && revisionOf ? base : latest}
            history={viewingSubmission ? submissions.slice(1) : undefined} viewing={viewingSubmission} active={analysisOpen} />
        </div>}
        {/* 2026-12-17：保留题目讲解的编辑状态，切换 AI 分析或收起侧栏时不卸载。 */}
        {explanationMounted && <div className="writing-document-host" hidden={rightPane !== "explanation"}>
          <WritingExplanationPanel question={question} bankId={folderId} />
        </div>}
        {/* 2026-12-17：范文分析为只读内置资料，不保留编辑状态。 */}
        {rightPane === "exampleAnalysis" && <div className="writing-document-host">
          <WritingExampleAnalysisPanel question={question} />
        </div>}
      </aside>
    </div>
    {/* 2026-12-10：打开的是已选目录中的原文件，取消选择时保留当前右栏。 */}
    {/* 2026-12-17：题目讲解直接从当前题源展开，不再使用备忘录笔记选择器。 */}
    {/* {notePickerOpen && <NotePicker selectedId={noteEditor.selected?.id} canSwitch={noteEditor.canSwitch}
      onClose={() => setNotePickerOpen(false)} onSelect={(entry) => {
        noteEditor.open(entry);
        openedAnalysis.current = true;
        setRightPane("note");
        setNotePickerOpen(false);
      }} />} */}
    {/* 2026-12-03：独立弹窗维护收录内容。 */}
    {captureTyping && typingSelection && <TypingCaptureDialog selection={typingSelection} question={question} bankId={folderId}
      onClose={() => { setCaptureTyping(false); setTypingSelection(undefined); }} />}
  </section>;
}
