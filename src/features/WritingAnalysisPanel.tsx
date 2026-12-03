// 2026-12-01：写作批改在作答页右侧面板展示，结果按提交标识保存。
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { dateText } from "../domain/records";
import type { WritingAnalysis, WritingQuestion, WritingSubmission } from "../domain/writing";
import { writingWordCount } from "../domain/writing";
import { writingAnalysisDocument, writingAnalysisRequest } from "../domain/writingAnalysis";
import { desktop, desktopAvailable, errorText, type Document } from "../services/desktop";
import { useWritingAnalyses, writingAnalysesKey } from "../services/writingBank";
import { NoteMarkdown } from "./NoteMarkdown";

export function WritingAnalysisPanel({ question, submission, viewing }: {
  question: WritingQuestion;
  // 2026-12-01：面板按最近一次正式提交批改，未提交时只给出提示。
  submission?: WritingSubmission;
  // 2026-12-01：中间区域正在显示这篇提交时为 true，重新作答期间只展示上次结果。
  viewing: boolean;
}) {
  const cache = useQueryClient();
  const analyses = useWritingAnalyses();
  const analysis = useMemo(() => (analyses.data ?? []).map(({ value }) => value)
    .filter((value) => value.submissionId === submission?.id)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0],
    [analyses.data, submission?.id]);
  const [grading, setGrading] = useState(false);
  const [error, setError] = useState("");
  // 2026-12-01：同一次提交只自动批改一次，失败后由用户手动重试。
  const automatic = useRef("");
  const enabled = desktopAvailable();

  const grade = useCallback(async () => {
    if (!submission || grading) return;
    setGrading(true);
    setError("");
    try {
      const words = submission.wordCount ?? writingWordCount(submission.answer);
      const reply = await desktop.generateText(writingAnalysisRequest(question, submission, words));
      if (!reply.content.trim()) throw new Error("模型没有返回批改内容。");
      // 2026-12-01：说明文字要求简体中文，全英文回复按失败处理，不写入批改记录。
      if (!/[\u3400-\u9fff]/.test(reply.content)) throw new Error("模型返回了全英文内容，未保存。请重新分析。");
      // const value = writingAnalysisDocument(submission, reply.content, reply.model);
      // 2026-12-03：同一作文重新分析时保留此前核实的拼写位置。
      const value = writingAnalysisDocument(submission, reply.content, reply.model, analysis);
      await desktop.put("writing-analyses", value.id, value);
      cache.setQueryData<Document<WritingAnalysis>[]>(writingAnalysesKey, (records) => [
        ...(records ?? []).filter(({ id }) => id !== value.id),
        { collection: "writing-analyses", id: value.id, value },
      ]);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setGrading(false);
    }
  // }, [cache, grading, question, submission]);
  // 2026-12-03：读取当前提交的既有拼写证据。
  }, [analysis, cache, grading, question, submission]);

  // 2026-12-01：打开面板即为当前提交请求一次批改，已有结果直接展示。
  useEffect(() => {
    if (!submission || !viewing || analyses.isLoading || analysis || grading) return;
    if (automatic.current === submission.id) return;
    automatic.current = submission.id;
    void grade();
  }, [analysis, analyses.isLoading, grading, grade, submission, viewing]);

  return <section className="writing-analysis">
    <div className="writing-analysis-heading">
      <h3>AI 分析</h3>
      {/* 2026-12-02：批改时间和模型跟在标题右侧，正文直接进入结果。 */}
      {analysis && <span className="muted writing-analysis-meta">
        {dateText(analysis.createdAt)}{analysis.model ? ` · ${analysis.model}` : ""}
      </span>}
      {viewing && <button type="button" className="text-button writing-analysis-action" disabled={!enabled || grading}
        onClick={() => void grade()}>{grading ? "正在分析…" : analysis ? "重新分析" : "开始分析"}</button>}
    </div>
    {!submission ? <p className="muted" role="status">提交作文后，可以在这里查看 AI 评分与评价。</p> : <>
      {!viewing && <p className="muted">{analysis
        ? "本次作答尚未提交，下面是上一次提交的分析。"
        : "本次作答尚未提交，提交后可以在这里查看分析。"}</p>}
      {error && <p className="notice danger" role="alert">{error}{" "}
        <Link to="/settings/ai-models">打开 AI 模型设置</Link></p>}
      {analyses.error && <p className="notice danger" role="alert">{errorText(analyses.error)}</p>}
      {grading && <p className="muted" role="status">正在把题目、作文和评分标准发给模型，请稍候…</p>}
      {/* {analysis ? <NoteMarkdown content={analysis.content} /> */}
      {/* 2026-12-03：分析正文选区保留其实际关联的提交。 */}
      {/* 2026-12-03：解析范围按提交定位，重开面板后只恢复仍能匹配原文的高亮。 */}
      {analysis ? <div data-typing-surface="analysis" data-typing-submission={analysis.submissionId}
        data-writing-highlight={`analysis:${analysis.submissionId}`}><NoteMarkdown content={analysis.content} /></div>
        : analyses.isLoading ? <p className="muted" role="status">正在读取批改记录…</p>
        : !grading && !error && viewing && <p className="muted" role="status">还没有分析结果。</p>}
    </>}
  </section>;
}
