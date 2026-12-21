// 2026-12-19：本次请求、报告版本与保存操作绑定到当前学习工作区。
// 2027-01-11?????????????????????
import { useWorkspace } from "../components/WorkspaceGuard";
// 2026-12-21：确认模型、资料和教学目标后再申请批改。
import { confirmAnalysis } from "../domain/analysisApproval";
import { useExamPlan } from "./ExamPlanSettings";
// 2026-12-21：展示和后续诊断使用一致的证据边界。
import { writingFeedback } from "../domain/studyDiagnosis";
// 2026-12-01：写作批改在作答页右侧面板展示，结果按提交标识保存。
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
// 2026-12-20：Task 2 按提交和请求版本发布，失败回执单独保存，重读冲突结果时不重发。
// import { dateText } from "../domain/records";
import { dateText } from "../domain/records";
import { writingSubmissionsKey } from "../services/writingBank";
import type { LlmCompletion } from "../services/desktop";
import type { WritingAnalysis, WritingQuestion, WritingSubmission } from "../domain/writing";
import { writingWordCount } from "../domain/writing";
// import { writingAnalysisDocument, writingAnalysisRequest } from "../domain/writingAnalysis";
// 2026-12-10：新版 Task 1 结果在保存前核对引用和分数。
// import { writingAnalysisDocument, writingAnalysisRequest, writingTask1Request } from "../domain/writingAnalysis";
import { checkTask2Reply, writingAnalysisDocument, writingAnalysisRequest, writingTask1Request } from "../domain/writingAnalysis";
import { writingTask1Document } from "../domain/writingTask1V2";
import { desktop, desktopAvailable, errorText, type Document } from "../services/desktop";
import { useWritingAnalyses, writingAnalysesKey } from "../services/writingBank";
import { NoteMarkdown } from "../components/NoteMarkdown";

// export function WritingAnalysisPanel({ question, submission, viewing }: {
// 2026-12-10：历史提交只手动发起重批，题图绑定当前题源。
// export function WritingAnalysisPanel({ question, submission, viewing, historical, bankId, files, chartSources }: {
// 2026-12-10：笔记显示时保留现有分析任务，但不发起新的自动批改。
// export function WritingAnalysisPanel({ question, submission, viewing, historical, bankId, files, chartSources, active }: {
// 2026-12-11：分析栏只处理作答页关联的最近一次提交。
// export function WritingAnalysisPanel({ question, submission, viewing, bankId, files, chartSources, active }: {
// 2026-12-21：取消打开面板时发起模型请求。
// export function WritingAnalysisPanel({ question, submission, viewing, bankId, files, chartSources, active, history, allowAutomatic }: {
export function WritingAnalysisPanel({ question, submission, viewing, bankId, files, chartSources, active, history }: {
  history?: readonly WritingSubmission[];
  // allowAutomatic: boolean;
  question: WritingQuestion;
  // 2026-12-01：面板按最近一次正式提交批改，未提交时只给出提示。
  submission?: WritingSubmission;
  // 2026-12-01：中间区域正在显示这篇提交时为 true，重新作答期间只展示上次结果。
  viewing: boolean;
  // historical: boolean;
  active: boolean;
  bankId: string;
  files: string[];
  chartSources: string[];
}) {
  const cache = useQueryClient();
  // 2026-12-21：复用工作区确认交互，切换提交后旧确认无效。
  // const workspaceId = useWorkspace().generation;
  const { generation: workspaceId, confirm } = useWorkspace();
  const plan = useExamPlan();
  const target = plan.data?.bands.writing ?? 7;
  const analyses = useWritingAnalyses();
  const analysis = useMemo(() => (analyses.data ?? []).map(({ value }) => value)
    .filter((value) => value.submissionId === submission?.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0],
    [analyses.data, submission?.id]);
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState("");
  // 2026-12-01：同一次提交只自动批改一次，失败后由用户手动重试。
  // 2026-12-21：在选择或关闭作文时撤销尚未发送的授权。
  // const automatic = useRef("");
  const visibleId = useRef<string>();
  useEffect(() => {
    visibleId.current = active && viewing ? submission?.id : undefined;
    return () => { visibleId.current = undefined; };
  }, [active, viewing, submission?.id]);
  const enabled = desktopAvailable();

  // const grade = useCallback(async () => {
  // 2026-12-21：只有用户再次明确点击才会发起重批。
  // const grade = useCallback(async (auto = false) => {
  const grade = useCallback(async () => {
    if (!submission || grading) return;
    setGrading(true);
    setError("");
    let requestId: string | undefined;
    let received: LlmCompletion | undefined;
    let publishing = false;
    try {
      // 2026-12-21：本机预览不请求模型，取消确认不创建批改记录或失败回执。
      const models = await desktop.aiModels();
      if (visibleId.current !== submission.id) return;
      const analysisApproval = await confirmAnalysis(models, confirm, `《${submission.title}》`,
        `包含题目、题源说明、本次作文、字数、用时与教学目标 ${target.toFixed(1)}。`
        + (question.task === "1" ? "视题源和模型能力包含题图或结构化图表数据。" : "")
        + "不发送笔记和历史作文。");
      if (!analysisApproval || visibleId.current !== submission.id) return;
      const words = submission.wordCount ?? writingWordCount(submission.answer);
      // const reply = await desktop.generateText(writingAnalysisRequest(question, submission, words));
      // if (!reply.content.trim()) throw new Error("模型没有返回批改内容。");
      // if (!/[\u3400-\u9fff]/.test(reply.content)) throw new Error("模型返回了全英文内容，未保存。请重新分析。");
      // const value = writingAnalysisDocument(submission, reply.content, reply.model, analysis);
      // 2026-12-10：Task 2 继续使用现有接口和解析，新版 Task 1 独立发送材料并核验报告。
      let value: WritingAnalysis;
      if (question.task === "1") {
        // const reply = await desktop.gradeWritingTask1(writingTask1Request(question, submission, words, bankId, files, chartSources));
        // 2026-12-21：题图发送也绑定已确认的模型。
        // const reply = await desktop.gradeWritingTask1(writingTask1Request(question, submission, words, bankId, files, chartSources), workspaceId);
        const reply = await desktop.gradeWritingTask1({
          ...writingTask1Request(question, submission, words, bankId, files, chartSources, target), analysisApproval,
        }, workspaceId);
        value = writingTask1Document(submission, reply, analysis);
      } else {
        // const reply = await desktop.generateText(writingAnalysisRequest(question, submission, words));
        // const reply = await desktop.generateText(writingAnalysisRequest(question, submission, words), workspaceId);
        // // if (!reply.content.trim()) throw new Error("模型没有返回批改内容。");
        // if (!reply.content.trim() || reply.finishReason === "length") throw new Error("未收到完整的批改内容，请重试。");
        // if (!/[\u3400-\u9fff]/.test(reply.content)) throw new Error("模型返回了全英文内容，未保存。请重新分析。");
        // value = writingAnalysisDocument(submission, reply.content, reply.model, analysis);
        if (submission.task !== "2" || submission.questionId !== question.id || (submission.bankId && submission.bankId !== bankId)) {
          throw new Error("当前题目与提交的作文不一致。");
        }
        requestId = await desktop.beginReport(workspaceId, {
          kind: "task2", id: submission.id, submittedAt: submission.submittedAt, questionId: submission.questionId,
          // 2026-12-21：本次请求已经人工确认。
          // bankId: submission.bankId, answer: submission.answer, automatic: auto,
          bankId: submission.bankId, answer: submission.answer, automatic: false,
          expectedCreatedAt: analysis?.createdAt, expectedRequestId: analysis?.requestId,
        });
        // 2026-12-21：独立发送本次作答和目标。
        // received = await desktop.generateText(writingAnalysisRequest(question, submission, words), workspaceId);
        received = await desktop.generateText({ ...writingAnalysisRequest(question, submission, words, target), analysisApproval }, workspaceId);
        checkTask2Reply(received.content, received.finishReason);
        value = { ...writingAnalysisDocument(submission, received.content, received.model, analysis),
          submittedAt: submission.submittedAt, requestId };
      }
      // await desktop.put("writing-analyses", value.id, value);
      // 2026-12-10：Task 1 重批在保存前核对版本，Task 2 保留原保存入口。
      // if (question.task === "1") await desktop.saveWritingTask1Analysis(value, analysis?.createdAt ?? null);
      if (question.task === "1") await desktop.saveWritingTask1Analysis(value, analysis?.createdAt ?? null, workspaceId);
      // else await desktop.put("writing-analyses", value.id, value);
      // else await desktop.put("writing-analyses", value.id, value, null, { generation: workspaceId, expectedCreatedAt: analysis?.createdAt });
      else {
        publishing = true;
        await desktop.put("writing-analyses", value.id, value, null, { generation: workspaceId, expectedCreatedAt: analysis?.createdAt });
        await cache.invalidateQueries({ queryKey: writingAnalysesKey });
        return;
      }
      cache.setQueryData<Document<WritingAnalysis>[]>(writingAnalysesKey, (records) => [
        ...(records ?? []).filter(({ id }) => id !== value.id),
        { collection: "writing-analyses", id: value.id, value },
      ]);
    } catch (reason) {
      setError(errorText(reason));
      // 2026-12-10：报告并发更新或存储错误后重新核对当前缓存。
      // if (question.task === "1") void cache.invalidateQueries({ queryKey: writingAnalysesKey });
      if (requestId && !publishing) {
        try {
          await desktop.saveWritingFailure(workspaceId, submission.id, {
            requestId, createdAt: new Date().toISOString(), reason: errorText(reason),
            model: received?.model, finishReason: received?.finishReason, content: received?.content,
          });
        } catch (failure) {
          setError(`${errorText(reason)} 失败回执未保存：${errorText(failure)}`);
        }
      }
      if (question.task === "2") void cache.invalidateQueries({ queryKey: writingSubmissionsKey });
      void cache.invalidateQueries({ queryKey: writingAnalysesKey });
    } finally {
      setGrading(false);
    }
  // }, [cache, grading, question, submission]);
  // 2026-12-03：读取当前提交的既有拼写证据。
  // }, [analysis, cache, grading, question, submission]);
  // 2026-12-10：写作题图的来源随本轮请求固定。
  // }, [analysis, bankId, cache, chartSources, files, grading, question, submission]);
  // 2026-12-21：显式确认取代打开时的自动批改。
  // }, [analysis, bankId, cache, chartSources, files, grading, question, submission, workspaceId]);
  }, [analysis, bankId, cache, chartSources, files, grading, question, submission, workspaceId, confirm, target]);
  /*

  // 2026-12-01：打开面板即为当前提交请求一次批改，已有结果直接展示。
  useEffect(() => {
    // if (!submission || !viewing || analyses.isLoading || analysis || grading) return;
    // 2026-12-10：旧提交只在点击开始或重新分析后请求模型。
    // if (!submission || !viewing || historical || analyses.isLoading || analyses.error || analysis || grading) return;
    // 2026-12-10：仅当用户能看到分析栏时才自动开始批改。
    // if (!active || !submission || !viewing || historical || analyses.isLoading || analyses.error || analysis || grading) return;
    // 2026-12-11：作答页仍只在查看已提交作文时自动开始批改。
    if (!active || !submission || !viewing || analyses.isLoading || analyses.error || analysis || grading) return;
    if (automatic.current === submission.id) return;
    if (!allowAutomatic || submission.gradingFailures?.length) return;
    automatic.current = submission.id;
    // void grade();
    void grade(true);
  // }, [analysis, analyses.isLoading, grading, grade, submission, viewing]);
  // 2026-12-10：历史切换和读取失败时不触发自动重批。
  // }, [analysis, analyses.error, analyses.isLoading, grading, grade, historical, submission, viewing]);
  // 2026-12-10：切回分析栏时重新检查是否需要首次批改。
  // }, [active, analysis, analyses.error, analyses.isLoading, grading, grade, historical, submission, viewing]);
  // 2026-12-11：作答页已取消历史视图，不再依赖历史状态。
  // }, [active, analysis, analyses.error, analyses.isLoading, grading, grade, submission, viewing]);
  }, [active, allowAutomatic, analysis, analyses.error, analyses.isLoading, grading, grade, submission, viewing]);
  */

  return <section className="writing-analysis">
    <div className="writing-analysis-heading">
      <h3>AI 分析</h3>
      {/* 2026-12-02：批改时间和模型跟在标题右侧，正文直接进入结果。 */}
      {/* {analysis && <span className="muted writing-analysis-meta">
        {dateText(analysis.createdAt)}{analysis.model ? ` · ${analysis.model}` : ""}
      </span>} */}
      {/* 2026-12-11：省去每份报告的批改时间和模型信息。 */}
      {/* {viewing && <button type="button" className="text-button writing-analysis-action" disabled={!enabled || grading}
        onClick={() => void grade()}>{grading ? "正在分析…" : analysis ? "重新分析" : "开始分析"}</button>} */}
      {/* 2026-12-10：拿到既有报告后才允许覆盖当前版本。 */}
      {/* 2026-12-21：目标分数加载完成后才发送，禁止错用默认目标。 */}
      {/* {viewing && <button type="button" className="text-button writing-analysis-action" disabled={!enabled || !submission || grading || analyses.isLoading || Boolean(analyses.error)} */}
      {viewing && <button type="button" className="text-button writing-analysis-action" disabled={!enabled || !submission || grading || analyses.isLoading || !!analyses.error || plan.isLoading}
        onClick={() => void grade()}>{grading ? "正在分析…" : analysis ? "重新分析" : submission?.gradingFailures?.length ? "重试批改" : "开始分析"}</button>}
    </div>
    {!submission ? <p className="muted" role="status">提交作文后，可以在这里查看 AI 评分与评价。</p> : <>
      {/* 2026-12-10：手动重批前可核对当前选择的历史作文。 */}
      {/* {historical && <p className="muted">历史提交 · {dateText(submission.submittedAt)}</p>} */}
      {!viewing && <p className="muted">{analysis
        ? "本次作答尚未提交，下面是上一次提交的分析。"
        : "本次作答尚未提交，提交后可以在这里查看分析。"}</p>}
      {error && <p className="notice danger" role="alert">{error}{" "}
        <Link to="/settings/ai-models">打开 AI 模型设置</Link></p>}
      {analyses.error && <p className="notice danger" role="alert">{errorText(analyses.error)}</p>}
      {/* 2026-12-21：失败时不隐瞒教学目标的回退。 */}
      {plan.error && <p className="notice">目标读取失败，本次按默认教学目标 7.0 提供建议。</p>}
      {/* {grading && <p className="muted" role="status">正在把题目、作文和评分标准发给模型，请稍候…</p>} */}
      {/* 2026-12-11：按钮已显示批改进度，只有按钮不可见时才显示简短进度。 */}
      {grading && !viewing && <p className="muted" role="status">正在分析…</p>}
      {/* {analysis ? <NoteMarkdown content={analysis.content} /> */}
      {/* 2026-12-03：分析正文选区保留其实际关联的提交。 */}
      {/* 2026-12-03：解析范围按提交定位，重开面板后只恢复仍能匹配原文的高亮。 */}
      {/* {analysis ? <div data-typing-surface="analysis" data-typing-submission={analysis.submissionId}
        data-writing-highlight={`analysis:${analysis.submissionId}`}><NoteMarkdown content={analysis.content} /></div> */}
      {/* 2026-12-11：分析报告各节默认收起，收到新报告时重置展开状态。 */}
      {/* {analysis ? <div data-typing-surface="analysis" data-typing-submission={analysis.submissionId}
        data-writing-highlight={`analysis:${analysis.submissionId}`}>
        <NoteMarkdown key={`${analysis.submissionId}:${analysis.createdAt}`} content={analysis.content} foldSections />
      </div> */}
      {/* 2026-12-16：作答页保留原有分节折叠，范文页单独使用报告正文。 */}
      {analysis ? <WritingAnalysisReport analysis={analysis} foldSections />
        // : analyses.isLoading ? <p className="muted" role="status">正在读取批改记录…</p>
        // : !grading && !error && viewing && <p className="muted" role="status">还没有分析结果。</p>}
        // 2026-12-11：空报告由「开始分析」按钮提示，保留读取中的状态反馈。
        : analyses.isLoading ? <p className="muted" role="status">正在读取批改记录…</p> : null}
      {/* 2026-12-20：按原作答分组回看成功和失败版本，失败内容仅作纯文本显示。 */}
      {/* 2026-12-21：两个任务均可查看上次原作答，即使未送评也保留对照。 */}
      {/* {question.task === "2" && [submission, ...(history ?? [])].map((item) => { */}
      {[submission, ...(history ?? [])].map((item) => {
        const saved = item.id === submission.id ? analysis : analyses.data?.find(({ id }) => id === item.id)?.value;
        const versions = [...(saved?.previousVersions ?? [])].reverse();
        const failures = [...(item.gradingFailures ?? [])].reverse();
        if (item.id !== submission.id && saved) versions.unshift(saved);
        // if (!versions.length && !failures.length) return null;
        if (!versions.length && !failures.length && item.id === submission.id) return null;
        return <details key={item.id} className="writing-history-item">
          <summary>历史批改 · 作答于 {dateText(item.submittedAt)}（成功 {versions.length}，失败 {failures.length}）</summary>
          <p style={{ whiteSpace: "pre-wrap" }}>{item.answer}</p>
          {versions.map((version, index) => <details key={version.requestId ?? index}>
            <summary>{dateText(version.createdAt)} · {version.model}</summary>
            {/* 2026-12-21：历史报告同样识别证据缺失。 */}
            {/* <NoteMarkdown content={version.content} /> */}
            <WritingAnalysisReport analysis={version} foldSections />
          </details>)}
          {failures.map((failure) => <details key={failure.requestId}>
            <summary>未发布 · {dateText(failure.createdAt)} · {failure.finishReason || "失败"}</summary>
            <p>{failure.reason} {failure.model}</p>
            <p style={{ whiteSpace: "pre-wrap" }}>{failure.content || "未收到正文"}</p>
          </details>)}
        </details>;
      })}
      {/* 2026-12-10：分析面板只展示当前提交的最新报告，旧报告数据留档。 */}
      {/* {analysis?.previousVersions?.length ? <details className="writing-history-item">
        <summary>以往的批改报告（{analysis.previousVersions.length}）</summary>
        {[...analysis.previousVersions].reverse().map((version, index) => <details key={`${version.createdAt}:${index}`} className="writing-history-item">
          <summary>{dateText(version.createdAt)}{version.model ? ` · ${version.model}` : ""}</summary>
          {version.task1V2?.invalidQuotes ? <p className="notice">{version.task1V2.invalidQuotes} 条原文引用未通过校验。</p> : null}
          <NoteMarkdown content={version.content} />
        </details>)}
      </details> : null} */}
    </>}
  </section>;
}

// 2026-12-16：作答和范文共享只读报告及校验提示，只有作答页按章节折叠。
export function WritingAnalysisReport({ analysis, foldSections = false }: {
  analysis: WritingAnalysis;
  foldSections?: boolean;
}) {
  // 2026-12-10：说明当前报告所用证据及其校验结果。
  const validation = analysis?.task1V2;
  // 2026-12-21：未通过校验的分项不能继续作为有效分数展示给学习者。
  const content = writingFeedback(analysis);
  const evidence = validation?.evidence;
  // const evidenceText = evidence?.kind === "images" ? `已随请求发送 ${evidence.imageCount} 张原始题图`
  //   : evidence?.kind === "structured" ? "已发送题库结构化图表数据"
  //   : evidence?.reason === "text_model" ? "当前模型未启用题图输入，题库也无完整结构化数据"
  //   : evidence?.reason === "image_missing" || evidence?.reason === "image_unavailable" ? "题图不全或无法读取，题库也无完整结构化数据"
  //   : "未提供可靠图表证据";
  // 2026-12-11：只有证据缺失并影响估分时才需要说明原因。
  const missingEvidence = evidence?.kind !== "none" ? ""
    : evidence.reason === "text_model" ? "当前模型未启用题图输入。"
    : evidence.reason === "image_missing" || evidence.reason === "image_unavailable" ? "题图不全或无法读取。"
    : "缺少可靠的图表证据。";

  return <>
    {/* 2026-12-10：图表证据与异常状态在报告顶部可见，原始 Markdown 仍在原位置。 */}
    {validation && <>
      {/* <p className="muted">Task 1 V2 · {evidenceText}。{validation.scores.TA === null && " TA 和总分无法可靠评估。"}</p> */}
      {/* 2026-12-11：成功发送题图无需提示，仅提醒无法可靠评估的情况。 */}
      {/* 2026-12-21：旧报告验证字段残缺时仍可查看有效的教学评语。 */}
      {/* {validation.scores.TA === null && <p className="notice" role="status">{missingEvidence}TA 和总分无法可靠评估。</p>} */}
      {validation.scores?.TA == null && <p className="notice" role="status">{missingEvidence}TA 和总分无法可靠评估。</p>}
      {validation.scoreCorrected && <p className="notice" role="status">模型回复中的分数有出入，已按分项评分复算并更新报告。</p>}
      {validation.invalidQuotes > 0 && <p className="notice danger" role="status">
        {validation.invalidQuotes} 条原文引用未通过校验，已排除出错词收录。
        {/* 2026-12-21：缺少分项列表时不解引用空值。 */}
        {/* {validation.invalidDimensions.length > 0 && ` ${validation.invalidDimensions.join("、")} 的评分依据存在异常，相关分数不计入学习诊断。`} */}
        {Array.isArray(validation.invalidDimensions) && validation.invalidDimensions.length > 0 &&
          ` ${validation.invalidDimensions.join("、")} 的评分依据存在异常，相关分数不计入学习诊断。`}
      </p>}
    </>}
    {content !== analysis.content && <p className="notice" role="status">未核验的分数已从学习反馈中排除，以下仅供复习。</p>}
    <div data-typing-surface="analysis" data-typing-submission={analysis.submissionId}
      data-writing-highlight={`analysis:${analysis.submissionId}`}>
      {/* <NoteMarkdown key={`${analysis.submissionId}:${analysis.createdAt}`} content={analysis.content} foldSections={foldSections} /> */}
      <NoteMarkdown key={`${analysis.submissionId}:${analysis.createdAt}`} content={content} foldSections={foldSections} />
    </div>
  </>;
}
