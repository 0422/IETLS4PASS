// 2026-12-19：本次请求、报告版本与保存操作绑定到当前学习工作区。
// 2026-12-16：交卷和回放共用阅读分析侧栏，先读本机报告，仅在主动打开且无报告时请求模型。
import { useWorkspace } from "../../components/WorkspaceGuard";
// import { useEffect, useRef } from "react";
// 2026-12-19：仅在用户逐次确认资料范围和接收服务后发送，历史报告独立于生成资格。
import { readingSourceHash, readingVersion, type VersionedReading } from "../../domain/readingVersion";
import { MAIN_BANK, readingAsset, type ImportedBank } from "../../services/banks";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NoteMarkdown } from "../../components/NoteMarkdown";
// 2026-12-20：报告绑定作答及题面版本，保存后刷新阅读诊断，过期正文只供回看。
import { accuracy, newestBy, readingReportState, recordIdentity } from "../../domain/studyDiagnosis";
import type { ReadingAnalysis } from "../../domain/studyDiagnosis";
import type { PracticeRecord, ReadingExam } from "../../domain/types";
import { desktop, desktopAvailable, documentsKey, errorText, recordsKey } from "../../services/desktop";
// import type { Document } from "../../services/desktop";
import type { AiModelConnection, Document } from "../../services/desktop";

const reportsKey = documentsKey("reading-analyses");

function plain(html = "") {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("style,script,iframe").forEach((item) => item.remove());
  template.content.querySelectorAll("p,br,li,tr,td,div").forEach((item) => item.before(" "));
  return (template.content.textContent ?? "").replace(/\s+/gu, " ").trim();
}

function readingPrompt(exam: ReadingExam, record: PracticeRecord) {
  const passage = exam.passage.blocks.map(({ html }) => plain(html)).filter(Boolean).join("\n");
  const questions = exam.questionGroups.map((group) => ({
    题号: group.questionIds, 题型: group.kind, 题目: plain(group.leadHtml) + " " + plain(group.bodyHtml),
  }));
  return {
    promptIds: ["reading-analysis.md"],
    messages: [{ role: "user" as const, content: JSON.stringify({
      // 篇目: record.title, 本机成绩: accuracy(record), 逐题判分: record.details,
      // 阅读原文: passage, 题组: questions,
      篇目: record.title, 本机成绩: accuracy(record),
      逐题判分: record.details?.map(({ questionId, label, userAnswer, correctAnswer, points, possible, type }) =>
        ({ questionId, label, userAnswer, correctAnswer, points, possible, type })),
      阅读原文: passage, 题目说明: plain(exam.meta.questionIntroHtml), 题组: questions,
    }) }],
  };
}

// export function ReadingAnalysisPanel({ exam, record, open }: {
// exam: ReadingExam; record: PracticeRecord; open: boolean;
const scope = "发送 1 次请求，包含篇名、原文、题目与题号、本次作答、参考答案、逐题判分和总成绩。不发送批注、图片或其他练习。";

export function ReadingAnalysisPanel({ asset, record, open }: {
  asset?: VersionedReading; record: PracticeRecord; open: boolean;
}) {
  const cache = useQueryClient();
  // const workspaceId = useWorkspace().generation;
  const { generation: workspaceId, confirm } = useWorkspace();
  const enabled = open && desktopAvailable();
  const records = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled, refetchOnMount: "always" });
  const reports = useQuery({ queryKey: reportsKey, queryFn: () => desktop.documents<ReadingAnalysis>("reading-analyses"), enabled });
  const latest = newestBy(records.data ?? [], recordIdentity, (r) => r.submittedAt)
    .find((item) => recordIdentity(item) === recordIdentity(record));
  // const current = latest?.id === record.id && exam.examId === record.examId;
  // const report = current ? reports.data?.find((doc) => doc.id === record.id)?.value : undefined;
  const current = latest?.id === record.id && !!asset && asset.exam.examId === record.examId
    && readingVersion(record, asset.readingSourceHash) === "match";
  // const report = reports.data?.find((doc) => doc.id === record.id && doc.value.recordId === record.id)?.value;
  const attached = reports.data?.find((doc) => doc.id === record.id)?.value;
  const report = attached?.recordId === record.id ? attached : undefined;
  const status = readingReportState(record, attached);
  const models = useQuery({ queryKey: ["ai-model-connections"], queryFn: desktop.aiModels,
    enabled: enabled && current, refetchOnMount: "always" });
  const model = models.data?.find((item) => item.active);
  const destination = model && `${model.name} · ${model.model}（${model.baseUrl}）`;
  const mutationKey = ["analyse-reading", record.id];
  const busy = useIsMutating({ mutationKey }) > 0;
  // const generation = useMutation({ mutationKey, mutationFn: async () => {
  // // const reply = await desktop.generateText(readingPrompt(exam, record));
  // const reply = await desktop.generateText(readingPrompt(exam, record), workspaceId);
  // if (!reply.content.trim() || reply.finishReason === "length") throw new Error("未收到完整的阅读分析，请重试。");
  // const value: ReadingAnalysis = { recordId: record.id, createdAt: new Date().toISOString(), content: reply.content.trim() };
  const generation = useMutation({ mutationKey, mutationFn: async ({ id, baseUrl, model }: Pick<AiModelConnection, "id" | "baseUrl" | "model">) => {
    if (!current || !record.examId || !record.bankId) throw new Error("仅可分析已核验的最近一次作答。");
    // 2026-12-19：侧栏打开后文件仍可能变化，重新读取并只发送通过核验的同一份题面。
    const banks = record.bankId === MAIN_BANK ? [] : await desktop.documents<ImportedBank>("banks");
    const paper = await readingAsset(record.bankId, record.examId, banks);
    const sourceHash = await readingSourceHash(paper.exam);
    if (paper.resourceOnly || readingVersion(record, sourceHash) !== "match") {
      throw new Error("题面已变化，未发送资料。请重新打开回放查看历史成绩和已有报告。");
    }
    const reply = await desktop.generateText({
      ...readingPrompt(paper.exam, record),
      readingApproval: { id, baseUrl, model, recordId: record.id, sourceHash },
    }, workspaceId);
    if (!reply.content.trim() || reply.finishReason === "length") throw new Error("未收到完整的阅读分析，请重试。");
    const value: ReadingAnalysis = { recordId: record.id, createdAt: new Date().toISOString(),
      content: reply.content.trim(), readingSourceHash: sourceHash };
    // await desktop.put("reading-analyses", record.id, value);
    await desktop.put("reading-analyses", record.id, value, null, { generation: workspaceId, expectedCreatedAt: report?.createdAt });
    return value;
  }, onSuccess: (value) => {
    cache.setQueryData<Document<ReadingAnalysis>[]>(reportsKey, (old) => [
      ...(old ?? []).filter((item) => item.id !== record.id), { collection: "reading-analyses", id: record.id, value },
    ]);
    void cache.invalidateQueries({ queryKey: ["diagnosis-sources", "reading"] });
  // } });
  // const loading = records.isFetching || reports.isFetching;
  // const error = records.error ?? reports.error ?? generation.error;
  // const automatic = useRef(false);
  // const ready = enabled && current && !loading && !busy && Boolean(record.details?.length);
  // const { mutate } = generation;
  // useEffect(() => {
  // if (!ready || error || report || automatic.current) return;
  // automatic.current = true;
  // mutate();
  // }, [ready, error, report, mutate]);
  }, onError: () => { void models.refetch(); } });
  const loading = records.isFetching || reports.isFetching || (current && models.isFetching);
  const error = records.error ?? reports.error ?? generation.error ?? (current && models.error);
  const ready = enabled && current && model && !loading && !busy && record.details?.length
    // && !records.error && !reports.error && !models.error;
    && status !== "来源不匹配" && !records.error && !reports.error && !models.error;
  async function analyse() {
    if (!ready || !model) return;
    const message = `《${record.title}》将交给 ${destination} 分析。${scope}`;
    if (await confirm(message, "确认发送")) {
      generation.mutate({ id: model.id, baseUrl: model.baseUrl, model: model.model });
    }
  }

  if (!open) return null;
  // return <aside className="paper-column reading-analysis-panel" aria-label="阅读 AI 分析">
  // 2026-12-19：历史页已有成绩，报告按内容高度显示，让原判分紧随报告。
  return <aside className={asset ? "paper-column reading-analysis-panel" : "card reading-analysis-panel"} aria-label="阅读 AI 分析">
    <div className="section-heading"><h3>AI 分析</h3>
      {/* {current && <button type="button" className="text-button" disabled={!ready || Boolean(records.error || reports.error)}
        onClick={() => mutate()}>{busy ? "正在分析…" : report ? "重新分析" : "开始分析"}</button>} */}
      {current && <button type="button" className="text-button" disabled={!ready}
        onClick={() => void analyse()}>{busy ? "正在分析…" : generation.error ? "重试分析" : report ? "重新分析" : "开始分析"}</button>}
    </div>
    {/* <p className="muted">{accuracy(record)}</p> */}
    {asset && <p className="muted">{accuracy(record)}</p>}
    {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
    {/* {loading ? <p role="status">正在读取提交记录…</p> : !current
      ? <p className="muted">仅支持该篇最近一次提交，请打开最新作答。</p>
      : !record.details?.length ? <p className="muted">本次记录缺少逐题判分。</p>
      : report ? <NoteMarkdown content={report.content} /> : null} */}
    {status === "报告过期" && <p className="notice">报告过期，以下内容仅供历史回看。</p>}
    {status === "来源不匹配" && <p role="alert" className="notice danger">报告与本次作答来源不匹配，已停止加载。</p>}
    {report && <NoteMarkdown content={report.content} />}
    {loading ? <p role="status">正在读取本机记录…</p> : !current
      ? (asset ? <p className="muted">仅支持分析该篇最近一次已核验的提交。</p>
        : !report && !error && <p className="muted">本次没有已保存的分析报告。</p>)
      : !record.details?.length ? <p className="muted">本次记录缺少逐题判分。</p>
      : !model ? <p className="muted">请先在模型设置中选择服务。</p>
      : <><p>接收服务 · {destination}</p><p className="muted">{scope}</p></>}
  </aside>;
}
