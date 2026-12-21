// 2026-11-28：从正式的单篇成绩回放作答，保存批注和复习反馈。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
// 2026-12-19：批注以最后实际保存的快照为准，背题模式不登记。
import { saveStatus, useWorkspaceDraft } from "../../components/WorkspaceGuard";
import { trackWorkspaceWrite } from "../../services/workspaceWrites";
// 2026-12-20：诊断直接进入指定作答并保留返回状态，从历史查看时不显示计划反馈。
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { dateText } from "../../domain/records";
// 2026-12-21：回放阅读解析本身不推进计划。
// import { planForFeedback, reviewPlanId } from "../../domain/readingReview";
// import type { ReviewPlan, ReviewQuality } from "../../domain/readingReview";
import { reviewPlanId, type ReviewPlan } from "../../domain/readingReview";
import { ObjectiveRetest } from "../ObjectiveRetest";
// 2026-12-21：回放可反复进入复测，阅读锚点与单题操作都使用原题号。
import { PracticeFeedback } from "../PracticeFeedback";
import { scoreReading } from "../../domain/scoring";
// import type { PracticeRecord, ReadingAnnotations, ReadingAsset } from "../../domain/types";
// 2026-12-19：回放先核验题面，缺失或变更时只呈现当次保存的资料。
import type { ReactNode } from "react";
import type { PracticeRecord, ReadingAnnotations } from "../../domain/types";
import { readingVersion, type VersionedReading } from "../../domain/readingVersion";
import { MAIN_BANK, mainMedia } from "../../services/banks";
import { desktop, desktopAvailable, documentsKey, errorText, recordsKey } from "../../services/desktop";
// 2026-12-08：阅读回放按选择的成绩记录提供上下文。
import { assistantPracticeData, useAssistantPageContext } from "../../services/assistantContext";
import { AnswerReview } from "./AnswerReview";
import { emptyAnnotations, ReadingNotes } from "./ReadingNotes";
import { ReadingPaper } from "./ReadingPaper";
// 2026-12-16：已保存的篇目可在题面旁查看单篇分析。
import { ReadingAnalysisPanel } from "./ReadingAnalysisPanel";
import { accuracy } from "../../domain/studyDiagnosis";
// 2026-11-19：回放及背题保留相同的阅读词典入口。
import { ReadingDictionary } from "./ReadingDictionary";
import { selectedHighlight } from "./passageHighlights";
import { showReadingLocation } from "./readingHtml";

export function ReadingBackLink() {
  const [params] = useSearchParams();
  const { state } = useLocation();
  // 2026-12-20：从阅读生词定位原文时保留词表返回入口。
  if (params.get("from") === "vocabulary") return <Link className="back-link" replace to="/vocabulary?list=reading">返回阅读生词</Link>;
  return params.get("from") === "diagnosis"
    ? <Link className="back-link" replace to="/ai-examiner/diagnosis?view=reading" state={state}>返回阅读诊断</Link>
    : <Link className="back-link" to="/library">返回阅读题库</Link>;
}

// 2026-11-19：目录题库回放使用原目录题图。
// export function ReadingReplay({ asset, bankId, recordId, media }: {
// asset: ReadingAsset; bankId: string; recordId?: string; media?: (key: string) => string | undefined;
export function HistoricalReading({ record, current, notes }: {
  record: PracticeRecord; current?: string; notes?: string;
}) {
  const version = readingVersion(record, current);
  const reason = version === "unverified" ? "题面未核验，缺少可识别的交卷摘要"
    : version === "changed" ? "题面已变化" : "当前题面不可用";
  return <section className="practice">
    {/* <Link className="back-link" to="/library">返回阅读题库</Link> */}
    <ReadingBackLink />
    <h1>{record.title}</h1>
    <p>历史成绩 · {dateText(record.submittedAt)} · {accuracy(record)}</p>
    <p className="notice">{reason}。仅展示历史记录，无法重新分析。</p>
    {notes && <p style={{ whiteSpace: "pre-wrap" }}>{notes}</p>}
    <ReadingAnalysisPanel record={record} open />
    {!!record.details?.length && <AnswerReview details={record.details} />}
  </section>;
}

export function ReadingReplay({ asset, bankId, requestedId, recordId, media, children }: {
  asset?: VersionedReading; bankId: string; requestedId: string; recordId?: string;
  media?: (key: string) => string | undefined; children?: ReactNode;
}) {
  const enabled = desktopAvailable() && Boolean(recordId);
  const [params] = useSearchParams();
  const history = params.get("history") === "1";
  // 2026-12-21：同一回放中看过答案后只允许普通回看，不可通过重开自评重复延期。
  const entryKey = useLocation().key;
  const [revealed, setRevealed] = useState<string>();
  const mainUrl = useCallback((file: string) => bankId === MAIN_BANK ? mainMedia(file) : undefined, [bankId]);
  const records = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled });
  // const plans = useQuery({ queryKey: documentsKey("review-plans"), queryFn: () => desktop.documents<ReviewPlan>("review-plans"), enabled });
  const plans = useQuery({ queryKey: documentsKey("review-plans"), queryFn: () => desktop.documents<ReviewPlan>("review-plans"), enabled: enabled && !history });
  const notes = useQuery({ queryKey: documentsKey("annotations"), queryFn: () => desktop.documents<ReadingAnnotations>("annotations"), enabled });
  const record = records.data?.find((item) =>
    // item.kind === "reading" && item.id === recordId && item.examId === asset.exam.examId && item.bankId === bankId);
    // const plan = plans.data?.find(({ id }) => id === reviewPlanId(bankId, asset.exam.examId))?.value;
    item.kind === "reading" && item.id === recordId && (item.bankId ?? MAIN_BANK) === bankId
    && (!item.examId || item.examId === requestedId || item.examId === asset?.exam.examId));
  const plan = plans.data?.find(({ id }) => id === reviewPlanId(bankId, asset?.exam.examId ?? requestedId))?.value;
  const initial = notes.data?.find(({ id }) => id === recordId)?.value ?? record?.annotations ?? emptyAnnotations;
  // const error = records.error || plans.error || notes.error;
  const error = records.error || (!history && plans.error) || notes.error;
  // if (recordId && error) return <p className="notice danger" role="alert">{errorText(error)}</p>;
  if (recordId && error) return <p className="notice danger" role="alert">{errorText(error)} <ReadingBackLink /></p>;
  if (recordId && (records.isLoading || plans.isLoading || notes.isLoading)) return <p className="muted">正在读取回放…</p>;
  // 2026-11-21：失效回放的返回入口使用新模块名。
  // 2026-11-28：回放和异常入口统一返回阅读题库。
  // if (recordId && !record) return <p className="notice">此回放记录已失效或来源与题目不一致。<Link to="/library">返回阅读题库</Link></p>;
  if (recordId && !record) return <p className="notice">此回放记录已失效或来源与题目不一致。<ReadingBackLink /></p>;
  // return <ReadOnlyPaper asset={asset} bankId={bankId} record={record} initial={initial}
  // plan={plan?.recordId === record?.id ? plan : undefined} mediaUrl={media} />;
  const current = asset?.resourceOnly ? undefined : asset?.readingSourceHash;
  if (record && readingVersion(record, current) !== "match") {
    return <HistoricalReading record={record} current={current} notes={initial.notes} />;
  }
  if (!asset) return null;
  // 2026-12-21：先核验原作答和题面版本。复测期间不挂载旧答案、解析、标注及助手快照。
  if (record && !history && params.get("retest") === "1" && revealed !== entryKey) {
    const requested = params.get("question") ?? undefined;
    return <section className="practice">
      <ReadingBackLink />
      <h1>{asset.exam.meta.title}</h1>
      <ObjectiveRetest key={JSON.stringify([record.id, requested])} exam={asset.exam} record={record}
        marked={initial.markedQuestions} requested={requested} plan={plan}
        reveal={() => setRevealed(entryKey)}
        renderPaper={(input) => <ReadingPaper {...input} exam={asset.exam} mediaUrl={media ?? mainUrl}
          disableAnswerAutocomplete onCoverage={() => {}} />} />
    </section>;
  }
  return <>{children}<ReadOnlyPaper asset={asset} bankId={bankId} record={record} initial={initial}
    plan={!history && plan?.recordId === record?.id ? plan : undefined} mediaUrl={media} /></>;
}

function ReadOnlyPaper({ asset, bankId, record, initial, plan, mediaUrl }: {
  // asset: ReadingAsset; bankId: string; record?: PracticeRecord; initial: ReadingAnnotations; plan?: ReviewPlan;
  asset: VersionedReading; bankId: string; record?: PracticeRecord; initial: ReadingAnnotations; plan?: ReviewPlan;
  mediaUrl?: (key: string) => string | undefined;
}) {
  const cache = useQueryClient();
  const { exam, explanation } = asset;
  // 2026-12-16：阅读分析仅由工具栏主动展开。
  // const [analysisOpen, setAnalysisOpen] = useState(false);
  const [params] = useSearchParams();
  const [analysisOpen, setAnalysisOpen] = useState(params.get("analysis") === "1");
  const [annotations, setAnnotations] = useState(initial);
  const [savedAnnotations, setSavedAnnotations] = useState(initial);
  const [active, setActive] = useState("");
  const [error, setError] = useState("");
  // 2026-12-21：复习轮次由已提交的盲答和计划版本生成。
  // const [attemptId] = useState(() => crypto.randomUUID());
  // const [openedPlan] = useState(() => plan);
  const root = useRef<HTMLElement>(null);
  const media = useCallback((file: string) => bankId === MAIN_BANK ? mainMedia(file) : undefined, [bankId]);
  // 2026-12-21：旧回放自评保留供核对，结算迁至独立复测。
  /*
  const feedback = useMutation({
    mutationFn: async (quality: ReviewQuality) => {
      if (!openedPlan) return;
      const change = planForFeedback(openedPlan, quality, attemptId);
      await desktop.applyReviewFeedback(change);
      return change.value;
    },
    onSuccess: () => cache.invalidateQueries({ queryKey: documentsKey("review-plans") }),
  });
  */
  const saveNotes = useMutation({
    // mutationFn: async () => { if (record) await desktop.put("annotations", record.id, annotations); },
    // onSuccess: () => cache.invalidateQueries({ queryKey: documentsKey("annotations") }),
    // 2026-12-19：保存失败不推进基准，撤回到原内容不提示。
    mutationFn: async (value: ReadingAnnotations) => { if (record) await desktop.put("annotations", record.id, value); },
    onSuccess: (_, value) => {
      setSavedAnnotations(value);
      return cache.invalidateQueries({ queryKey: documentsKey("annotations") });
    },
  });
  const dirty = annotations !== savedAnnotations && JSON.stringify(annotations) !== JSON.stringify(savedAnnotations);
  useWorkspaceDraft(record && dirty && !saveNotes.isPending ? {
    label: "阅读回放批注有未保存的修改", save: () => saveNotes.mutateAsync(annotations),
  } : undefined);
  // const details = record?.details ?? scoreReading(exam, {});
  const details = record ? record.details ?? [] : scoreReading(exam, {});
  const answers = record?.answers ?? Object.fromEntries((record?.details ?? []).map(({ questionId, userAnswer }) => [questionId, userAnswer]));
  // 2026-12-08：回放上下文使用正在查看的提交，背题模式提供原题与已有解析。
  useAssistantPageContext("阅读", () => ({
    module: "reading", title: exam.meta.title,
    // attempt: { kind: "reading", bankId, examId: exam.examId, recordId: record?.id },
    attempt: { kind: "reading", bankId, examId: exam.examId, readingSourceHash: asset.readingSourceHash, recordId: record?.id },
    // data: { phase: record ? "回放" : "背题", ...assistantPracticeData(exam, answers, record, active, explanation) },
    // 2026-12-08：背题模式也提供页面上展示的参考答案。
    data: {
      phase: record ? "回放" : "背题",
      ...assistantPracticeData(exam, answers, record, active, explanation),
      referenceAnswers: record ? undefined : details.slice(0, 50).map(({ label, correctAnswer }) => ({
        question: label,
        answer: (Array.isArray(correctAnswer) ? correctAnswer.join(" / ") : correctAnswer)?.slice(0, 140),
      })),
    },
  }));
  // 2026-12-21：回放不锁定旧复习版本。
  // const stalePlan = openedPlan && plan?.revision !== openedPlan.revision;
  // 2026-11-19：再次修改批注时清除上一版的已保存提示。
  function editAnnotations(edit: (current: ReadingAnnotations) => ReadingAnnotations) {
    saveNotes.reset();
    setAnnotations(edit);
  }
  function navigateQuestion(id: string, note?: string) {
    setActive(id);
    if (root.current) showReadingLocation(root.current, id, note);
  }

  return <section className="practice" ref={root}>
    {/* <div className="page-heading"><div><Link className="back-link" to="/library">返回阅读题库</Link>
      <h1>{exam.meta.title}</h1><p>{record ? `作答回放 · ${dateText(record.submittedAt)}` : "背题与解析"}</p> */}
    <div className="page-heading"><div><ReadingBackLink />
      <h1>{exam.meta.title}</h1><p>{record ? `${params.get("history") === "1" ? "历史回放" : "作答回放"} · ${dateText(record.submittedAt)}` : "背题与解析"}</p>
    </div>
      {/* 2026-12-16：使用本机逐题判分，点击后展开分析侧栏。 */}
      {record && <button type="button" className="button secondary practice-pane-toggle" aria-expanded={analysisOpen}
        onClick={() => setAnalysisOpen((open) => !open)} title="使用本篇原文、题目与逐题判分进行分析">AI 分析</button>}
    </div>
    {/* 2026-12-21：复测错误只在独立答题界面反馈。 */}
    {/* {(error || feedback.error || saveNotes.error) && <p className="notice danger" role="alert">{error || errorText(feedback.error || saveNotes.error)}</p>} */}
    {(error || saveNotes.error) && <p className="notice danger" role="alert">{error || errorText(saveNotes.error)}</p>}
    {/* 2026-12-09：回放和背题沿用作答页的工具区，题号定位与标注各自成组。 */}
    {/* 2026-12-16：回放直接展示本机正确率。 */}
    {record && <p className="muted">{accuracy(record)}</p>}
    <div className="reading-study-tools">
      <nav className="question-navigation" aria-label="题目定位">
        {exam.questionOrder.map((id) => <button key={id} type="button" className={annotations.markedQuestions.includes(id) ? "marked" : ""}
          aria-current={active === id ? "true" : undefined} onClick={() => navigateQuestion(id)}>{exam.questionDisplayMap?.[id] ?? id.slice(1)}</button>)}
      </nav>
      {/* {record && <div className="table-actions reading-annotation-actions"> */}
      {record && <div className="table-actions reading-annotation-actions" role="group" aria-label="阅读标注">
        {/* <button className="button secondary" type="button" disabled={!active || saveNotes.isPending} onClick={() => editAnnotations((current) => ({ */}
        <button className="button secondary" type="button" disabled={!active || saveNotes.isPending}
          aria-pressed={Boolean(active && annotations.markedQuestions.includes(active))} onClick={() => editAnnotations((current) => ({
            ...current, markedQuestions: current.markedQuestions.includes(active)
              ? current.markedQuestions.filter((id) => id !== active) : [...current.markedQuestions, active],
          }))}>标记／取消当前题</button>
        <button className="button secondary" type="button" disabled={saveNotes.isPending} onPointerDown={(event) => event.preventDefault()} onClick={() => {
          const highlight = root.current && selectedHighlight(root.current);
          if (!highlight) { setError("请选择同一原文块中的文字。"); return; }
          setError("");
          editAnnotations((current) => current.highlights.some((item) => item.blockId === highlight.blockId && item.start === highlight.start && item.end === highlight.end)
            ? current : { ...current, highlights: [...current.highlights, highlight] });
        }}>高亮所选原文</button>
      </div>}
    </div>
    {/* 2026-12-16：原文和题目保持挂载，展开侧栏时保留定位和标注。 */}
    <div className={analysisOpen ? "reading-with-analysis" : "reading-analysis-closed"}>
    <ReadingPaper exam={exam} answers={answers} disabled mediaUrl={mediaUrl ?? media} highlights={annotations.highlights} onChange={() => {}} onCoverage={() => {}} />
      {/* {record && <ReadingAnalysisPanel key={record.id} exam={exam} record={record} open={analysisOpen} />} */}
      {record && <ReadingAnalysisPanel key={record.id} asset={asset} record={record} open={analysisOpen} />}
    </div>
    <ReadingDictionary root={root} bankId={bankId} examId={exam.examId} title={exam.meta.title} />
    {record && <ReadingNotes value={annotations} disabled={saveNotes.isPending}
      onNotes={(notes) => editAnnotations((current) => ({ ...current, notes }))}
      onClearHighlight={(i) => editAnnotations((current) => ({ ...current, highlights: current.highlights.filter((_, index) => index !== i) }))}
      // onSave={() => saveNotes.mutate()} />}
      onSave={() => void trackWorkspaceWrite(saveNotes.mutateAsync(annotations)).catch(() => {})} />}
    {/* {saveNotes.isSuccess && <p className="notice" role="status">回放批注已保存。</p>} */}
    {record && <p className="muted" role="status">回放批注{saveStatus(dirty, saveNotes.isPending, saveNotes.isError)}</p>}
    {/* 2026-12-21：复盘和原答案共享当前可验证作答。 */}
    {record && <PracticeFeedback key={record.id} record={record} marked={annotations.markedQuestions} locate={navigateQuestion} />}
    <AnswerReview details={details} explanation={explanation} onLocate={navigateQuestion} study={!record} />
    {/* 2026-12-21：保留原功能入口的解释，防止阅读解析被误计为已复测。 */}
    {plan && <p className="muted">下次独立复测 {dateText(plan.nextReview)} · 查看解析不改变复习日期。</p>}
    {/* {openedPlan && <div className="card reading-measurement">
      <h2>复习反馈</h2>
      {feedback.data ? <p role="status">下一次复习 {dateText(feedback.data.nextReview)}</p>
        : stalePlan ? <p>复习计划已变化，请从题库重新打开回放。</p>
        : <div className="table-actions">{([["hard", "困难"], ["good", "一般"], ["easy", "简单"]] as const).map(([quality, label]) =>
          <button className="button secondary" key={quality} type="button" disabled={feedback.isPending} onClick={() => feedback.mutate(quality)}>{label}</button>)}</div>}
    </div>} */}
  </section>;
}
