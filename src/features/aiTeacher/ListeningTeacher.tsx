// 2027-01-11?????????????????????
// 2026-11-29：只保留听力结果页的 AI 分析面板和内联报告，旧版完整报告页已删除。
// import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-12-20：历史按需翻页，只读旧作答；当前展示由后端选定的模型版本。
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { dateText } from "../../domain/records";
// 2026-12-16：限制为本节最新作答，单击展开后最多自动请求一次。
import { useRef } from "react";
// 2026-12-21：先核对后端生成的资料预览，再由用户确认。
import { useWorkspace } from "../../components/WorkspaceGuard";
import { recordsKey } from "../../services/desktop";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
// 2026-12-21：从可核验的听力发现进入同次作答的独立复测。
import { retestPath } from "../PracticeFeedback";
import { desktop, desktopAvailable, documentsKey, errorText } from "../../services/desktop";
import { listeningRows, latestListeningResult } from "../../domain/listening";
import type { ListeningDocument, ListeningRow } from "../../domain/listening";
import type { PracticeRecord } from "../../domain/types";
// 2026-12-20：分析和作答共用相同的题源身份及文件路径。
import { sourceRequest } from "../../services/listeningBank";
import type { EvidenceKind, Job, ModelCall, SessionAnalysisReport, SubjectData } from "../../domain/aiTeacher/contracts";
import baseline from "../../../shared/contracts/ai-teacher/taxonomy/listening.v1.json";
import additions from "../../../shared/contracts/ai-teacher/taxonomy/listening.v2.json";

const statusKey = ["teacher-listening", "status"] as const;
const statesKey = ["teacher-listening", "states"] as const;
const overviewKey = (id: string) => ["teacher-listening", "overview", id] as const;
const kinds: Partial<Record<EvidenceKind, string>> = {
  objective_result: "总分与逐题判分", user_answer: "用户作答", question: "题目及选项",
  answer_key: "标准及可接受答案", explanation: "题库解析", transcript_sentence: "听力原文", annotation: "学习标注及备注",
};
const taxonomy = new Map([...baseline.entries, ...additions.entries].map((entry) => [entry.code, entry.labels.zh ?? entry.code]));
const active = (state?: Job["state"] | null) => state === "queued" || state === "running" || state === "retry_wait" || state === "cancel_requested";

export function useListeningTeacher() {
  return useQuery({ queryKey: statusKey, queryFn: desktop.teacher.listeningStatus, enabled: desktopAvailable() });
}

export function useListeningTeacherStates(enabled: boolean) {
  return useQuery({
    queryKey: statesKey, queryFn: desktop.teacher.states, enabled,
    refetchInterval: (query) => Object.values(query.state.data ?? {}).some((row) => active(row.state)) ? 1500 : false,
  });
}

function useReplayRow(record: PracticeRecord, enabled: boolean) {
  const list = useQuery({
    queryKey: documentsKey("listening"),
    queryFn: () => desktop.documents<ListeningDocument>("listening"),
    enabled,
  });
  const matches = listeningRows(list.data ?? []).filter((row) => latestListeningResult(row, [record])?.id === record.id);
  return matches.length === 1 ? matches[0] : undefined;
}

function reportSource(report: SessionAnalysisReport) {
  return report.mode === "model" ? "AI 教师报告" : "本机规则报告";
}

// 2026-12-20：概览只带一条全模式历史，展开后继续读取更早的版本。
function ListeningHistory({ attemptId, firstVersion }: { attemptId: string; firstVersion: number }) {
  const [open, setOpen] = useState(false);
  const history = useInfiniteQuery({
    queryKey: ["teacher-listening", "reports", attemptId, firstVersion],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => desktop.teacher.reports(attemptId, pageParam),
    getNextPageParam: (page) => page.nextCursor, enabled: open,
  });
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>本次作答的报告历史</summary>
    {history.data?.pages.flatMap((page) => page.reports).map((item) =>
      item.attemptId === attemptId && item.subjectData.subject === "listening" && <details key={item.reportId}>
        <summary>第 {item.version} 版 · {reportSource(item)} · {dateText(item.createdAt)}</summary>
        <ListeningReportInline report={item} data={item.subjectData} />
      </details>)}
    {history.error && <p role="alert">{errorText(history.error)}</p>}
    {history.isFetching ? <p role="status">正在读取历史报告…</p> : history.hasNextPage &&
      <button type="button" className="text-button" onClick={() => void history.fetchNextPage()}>查看更早版本</button>}
  </details>;
}

const highlightFocus = { vocabulary: "词汇", phrase: "搭配", grammar: "语法", meaning: "语义", pronunciation: "发音", listening_strategy: "听力策略" } as const;
const highlightBasis = { text_explanation: "文本教学", hypothesis: "待验证", insufficient: "证据不足" } as const;

// 2026-11-29：显示配置、HTTP 和模型输出故障。
const modelErrors: Record<string, string> = {
  MODEL_API_KEY_MISSING: "当前启用的模型没有 API Key。请在「设置 → AI 模型」中保存密钥。",
  MODEL_DESTINATION_INVALID: "模型 Base URL 必须是可用于授权预览的 HTTPS 地址。",
  MODEL_UNAVAILABLE: "当前启用的模型无法使用。请核对「设置 → AI 模型」。",
  MODEL_HTTP_BAD_REQUEST: "模型拒绝了请求参数或输入长度。请检查模型名称、生成参数和发送范围。",
  MODEL_HTTP_AUTH: "模型服务拒绝鉴权，请检查 API Key 和该模型的调用权限。",
  MODEL_HTTP_BALANCE: "模型服务提示余额不足。",
  MODEL_HTTP_NOT_FOUND: "模型接口或模型不存在，请检查 Base URL 和模型名称。",
  MODEL_HTTP_RATE_LIMIT: "模型服务达到额度或请求频率限制。",
  MODEL_HTTP_REJECTED: "模型服务拒绝了请求，请检查配置及提供商状态。",
  MODEL_NOT_SENT: "任务未发送，请重新预览发送范围。",
  MODEL_CONTENT_MISSING: "模型已响应，但没有返回教学分析正文。",
  MODEL_CONTENT_FILTERED: "模型服务拦截了回复，未保存分析报告。",
  MODEL_ENVELOPE_INVALID: "模型服务返回的内容无法按文本补全接口解析。",
  MODEL_RESPONSE_BUDGET: "模型响应超过应用可读取的大小上限。",
  MODEL_OUTPUT_TRUNCATED: "回复达到输出上限，未生成完整报告。请检查模型的 max_tokens 或推理设置后重新分析。",
  MODEL_REPORT_EMPTY: "模型没有返回可用的教学分析，未保存报告。",
  MODEL_ITEM_INVALID: "模型返回的项目格式不符合报告要求。",
  MODEL_SECTION_INVALID: "模型未提供本部分需要的数据结构。",
  MODEL_JSON_INVALID: "模型返回的内容不是有效 JSON，本次分析未保存。可直接重新分析。",
  MODEL_SCHEMA_INVALID: "模型返回的 JSON 结构不符合报告协议，本次分析未保存。可直接重新分析。",
  MODEL_RESULT_ID_MISMATCH: "模型返回的练习或证据版本与本次授权不一致，未保存报告。",
  MODEL_INPUT_BUDGET: "所选证据超过当前模型的输入预算，请减少授权范围。",
  TEACHER_SCOPE_EMPTY: "没有可发送的文本证据，请检查所选范围。",
  REPORT_RETEST_UNEXPECTED: "非 hypothesis 发现不应填写 verifyBy，已略过。",
  REPORT_EVIDENCE_QUESTION_MISSING: "逐题发现缺少该题号对应的证据，已略过。",
  REPORT_STRENGTH_UNSUPPORTED: "报告只保留需要加强的内容，优势发现已略过。",
  REPORT_HIGHLIGHT_INVALID: "标注分析格式有误、缺少讲解或关联了不可用的发现项。",
  REPORT_HIGHLIGHT_SCOPE_INVALID: "模型引用了重复或未授权的学习标注，未保存报告。",
  REPORT_LISTENING_NARRATIVE_INVALID: "综合评价缺少有效关联，或说明文字不符合要求。",
  REPORT_TIP_INVALID: "模型的训练建议未关联有效发现，未保存报告。",
  REPORT_FINDING_UNKNOWN: "引用的教学发现不存在或未通过校验。",
  REPORT_FINDING_TEXT_INVALID: "模型返回的发现项说明为空、过长或包含不支持的内容，未保存报告。",
  REPORT_MODEL_FACT_NOT_ALLOWED: "模型把自身推断写成了程序确认的客观事实，未保存报告。",
  REPORT_HYPOTHESIS_RETEST_MISSING: "模型提出了待验证的错因，缺少具体复测方法，未保存报告。",
  REPORT_HYPOTHESIS_RETEST_INVALID: "模型给出的复测方法包含不支持的内容，未保存报告。",
  REPORT_INSUFFICIENT_VALENCE_INVALID: "模型在证据不足时给出了优势或薄弱点判断，未保存报告。",
  REPORT_EVIDENCE_UNKNOWN: "模型引用了本次证据中不存在的内容，未保存报告。",
  REPORT_EVIDENCE_OUT_OF_SCOPE: "模型引用了本次授权范围以外的证据，未保存报告。",
  REPORT_MODALITY_UNSUPPORTED: "模型声称分析了未提供的录音或图片，未保存报告。",
  REPORT_HIGHLIGHT_COVERAGE_MISSING: "模型没有交代全部已发送的学习标注，未保存报告。",
  REPORT_LIMIT: "返回项目超过本部分可保存的数量上限。",
  TAXONOMY_CODE_UNKNOWN: "模型选用了未登记的薄弱点分类。",
  TAXONOMY_OBSERVATION_INVALID: "薄弱点分类、判断强度和教学发现不匹配。",
  TAXONOMY_EVIDENCE_INSUFFICIENT: "模型选用的薄弱点分类缺少所需证据，未保存报告。",
  TAXONOMY_QUESTION_INVALID: "模型把薄弱点关联到了无效题号，未保存报告。",
};

function taskError(code: string) {
  if (modelErrors[code]) return modelErrors[code];
  if (code.startsWith("REPORT_") || code.startsWith("TAXONOMY_")) return `模型输出未通过证据校验，未保存报告（${code}）。`;
  if (code === "MODEL_OUTCOME_UNKNOWN") return "远端是否已执行未知。再次发起可能产生新的请求，需要重新确认。";
  if (code.includes("SEMANTIC") || code.includes("SCHEMA") || code.includes("JSON")) return "输出或证据校验未通过，原成绩和已保存报告完整保留。";
  if (code.includes("PREVIEW") || code.includes("CONFIRMATION") || code.includes("DESTINATION")) return "授权、题源或模型配置已变化，请重新预览范围。";
  if (code.includes("MODEL")) return "模型请求未能完成，请检查模型配置和请求状态。";
  if (code.startsWith("TEACHER_")) return "教师任务未能完成，请重新分析或查看模型设置。";
  return code || "分析任务未能完成。";
}

// 2026-11-29：只取模型实际返回的 Token 用量。
function tokenSummary(calls: ModelCall[] | undefined) {
  const call = [...(calls ?? [])].reverse().find((item) => item.usage);
  if (!call?.usage) return "";
  const value = (count: number | null) => count?.toLocaleString() ?? "未知";
  return `输入 ${value(call.usage.promptTokens)} / 输出 ${value(call.usage.completionTokens)} / 总计 ${value(call.usage.totalTokens)} Token`;
}

export type ListeningReportData = Extract<SubjectData, { subject: "listening" }>;

// 2026-11-29：只展示需要加强的地方和考察点，不总结做对的部分。
// 2026-12-21：过期或历史报告只供阅读，不产生新任务。
// export function ListeningReportInline({ report, data }: { report: SessionAnalysisReport; data: ListeningReportData }) {
export function ListeningReportInline({ report, data, retry }: {
  report: SessionAnalysisReport; data: ListeningReportData; retry?: (id: string) => string | undefined;
}) {
  const narrative = data.narrative;
  const weaknesses = report.findings.filter((item) => item.valence === "weakness");
  const weaknessLabels = [...new Set(report.weaknesses.map((item) => taxonomy.get(item.code) ?? item.code))];
  const structured = narrative?.highlights ?? [];
  // 中性发现多数也是高亮讲解，并入高亮笔记，避免和结构化高亮重复成两块。
  const extraHighlights = report.findings.filter((item) => item.valence === "neutral"
    && !structured.some((entry) => entry.evidenceIds.some((id) => item.evidenceIds.includes(id))));
  const questionLabel = (ids: string[]) => ids.map((id) => id.replace(/^q/, "")).join("、");
  const hasContent = Boolean(narrative?.summary?.statement) || weaknesses.length > 0 || weaknessLabels.length > 0
    || structured.length > 0 || extraHighlights.length > 0 || data.tips.length > 0;
  if (!hasContent) {
    return <p className="muted" role="status">模型没有给出可用的加强项。</p>;
  }
  return <div className="listening-report-inline">
    {weaknessLabels.length > 0 && <div className="listening-weakness-tags" role="status">
      <span>薄弱项</span>{weaknessLabels.map((label) => <b key={label}>{label}</b>)}
    </div>}
    {narrative?.summary?.statement && <p>{narrative.summary.statement}</p>}
    {weaknesses.length > 0 && <section>
      {/* <h3>需要加强</h3> */}
      {/* 2026-12-16：按四科共用的单题报告结构呈现。 */}
      <h3>错题成因分析</h3>
      <ul>{weaknesses.map((item) => <li key={item.id}>{item.statement}
        {/* 2026-12-21：把需要验证的假设与已确认的错答区分开。 */}
        {item.kind === "hypothesis" && <small>（待核实）</small>}
        {/* 2026-12-16：推测需要给出核实方法。 */}
        {item.verifyBy && <p className="muted">核实方法 · {item.verifyBy}</p>}
        {/* 2026-12-21：对有明确来源的题号提供复测入口。
        {item.questionIds.length > 0 && <small>题 {questionLabel(item.questionIds)}</small>}</li>)}</ul> */}
        {item.questionIds.length > 0 && <small>{item.questionIds.map((id) => {
          const path = retry?.(id);
          return path ? <Link key={id} to={path}>复测第 {questionLabel([id])} 题 </Link>
            : <span key={id}>第 {questionLabel([id])} 题 </span>;
        })}</small>}</li>)}</ul>
    </section>}
    {/* {(structured.length > 0 || extraHighlights.length > 0) && <section><h3>高亮笔记</h3> */}
    {/* 2026-12-16：没有高亮时也能从已有薄弱项提炼复习考点。 */}
    {(structured.length > 0 || extraHighlights.length > 0 || weaknessLabels.length > 0) && <section>
      <h3>需复习的词汇、短语与考点</h3>
      {weaknessLabels.length > 0 && <p>{weaknessLabels.join("、")}</p>}
      {structured.map((item, index) => <div className="listening-highlight-teaching" key={index}>
        <b>{highlightFocus[item.focus]} · {highlightBasis[item.basis]}</b>
        <p>{item.explanation}</p>
        {item.pronunciation && <p className="muted">发音说明 · {item.pronunciation}</p>}
        <p className="muted">练习 · {item.practice}</p>
      </div>)}
      {extraHighlights.map((item) => <div className="listening-highlight-teaching" key={item.id}>
        <p>{item.statement}</p>
        {item.questionIds.length > 0 && <small className="muted">题 {questionLabel(item.questionIds)}</small>}
      </div>)}
    </section>}
    {data.tips.length > 0 && <section>
      {/* <h3>练习建议</h3> */}
      {/* 2026-12-16：按四科共用的单题报告结构呈现。 */}
      <h3>提高方向建议</h3>
      <ol>{data.tips.map((tip, index) => <li key={index}><b>{tip.action}</b>
        <p className="muted">检验 · {tip.successCriterion}</p></li>)}</ol>
    </section>}
  </div>;
}

// 2026-11-29：听力结果页右侧的分析面板；只保留当前使用数据和内联分析结果。
// export function ListeningAnalysisPanel({ record, sourceToken, sourceLoading = false, embedded = false }: {
//   record: PracticeRecord; sourceToken?: string; sourceLoading?: boolean; embedded?: boolean;
// }) {
// 2026-12-16：旧回放只保留题面和成绩，避免展示或重批该题的历史分析。
export function ListeningAnalysisPanel(props: {
  row: ListeningRow; record: PracticeRecord; sourceToken?: string; sourceLoading?: boolean; embedded?: boolean;
}) {
  const records = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled: desktopAvailable() });
  if (records.error) return <p className="notice danger" role="alert">{errorText(records.error)}</p>;
  if (!records.data) return <p role="status">正在核对交卷记录…</p>;
  const latest = latestListeningResult(props.row, [...records.data].sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt)));
  // if (latest?.id !== props.record.id) return <p className="muted">请打开本节最新一次作答查看 AI 分析。</p>;
  if (latest?.id !== props.record.id) return <PastListeningReports recordId={props.record.id} />;
  return <CurrentListeningAnalysis key={props.record.id} {...props} />;
}

// 2026-12-20：早期作答只允许查看该次已有报告，不进入生成流程。
function PastListeningReports({ recordId }: { recordId: string }) {
  const overview = useQuery({ queryKey: overviewKey(recordId), queryFn: () => desktop.teacher.overview(recordId) });
  if (overview.error) return <p role="alert">{errorText(overview.error)}</p>;
  const first = overview.data?.history.reports[0];
  return first ? <ListeningHistory attemptId={first.attemptId} firstVersion={first.version} /> :
    <p className="muted">{overview.isLoading ? "正在读取历史报告…" : "本次作答没有已保存的报告。"}</p>;
}

// 2026-12-21：复测导航沿用实际题库行，不按标题寻找音频。
// function CurrentListeningAnalysis({ record, sourceToken, sourceLoading = false, embedded = false }: {
function CurrentListeningAnalysis({ record, row: openedRow, sourceToken, sourceLoading = false, embedded = false }: {
  row: ListeningRow;
  record: PracticeRecord; sourceToken?: string; sourceLoading?: boolean; embedded?: boolean;
}) {
  const status = useListeningTeacher();
  const enabled = Boolean(status.data?.enabled);
  const row = useReplayRow(record, enabled && !sourceToken);
  // 2026-12-21：已离开本次作答时丢弃尚未确认的预览。
  const { confirm } = useWorkspace();
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const cache = useQueryClient();
  const overview = useQuery({
    queryKey: overviewKey(record.id), queryFn: () => desktop.teacher.overview(record.id), enabled,
    refetchInterval: (query) => active(query.state.data?.history.activeJob?.state) ? 1000 : false,
  });
  const [chosen, setChosen] = useState<EvidenceKind[] | null>(null);
  const [sourceProblem, setSourceProblem] = useState("");
  const [captured, setCaptured] = useState("");
  const reports = overview.data?.history.reports ?? [];
  // const latest = reports.find((item) => reportSource(item) === "AI 教师报告");
  const latest = overview.data?.modelReport;
  const report = latest?.subjectData.subject === "listening" ? latest.subjectData : undefined;
  const job = overview.data?.history.activeJob ?? overview.data?.history.lastJob;
  const available = (Object.keys(kinds) as EvidenceKind[])
    .map((kind) => ({ kind, label: kinds[kind] ?? kind, count: overview.data?.shareable[kind] ?? 0 }))
    .filter((item) => item.count > 0);
  // 2026-12-21：学习标注与个人备注必须主动勾选。
  // const selected = (chosen ?? available.map((item) => item.kind)).filter((kind) => available.some((item) => item.kind === kind));
  const selected = (chosen ?? available.map((item) => item.kind).filter((kind) => kind !== "annotation"))
    .filter((kind) => available.some((item) => item.kind === kind));
  const invalidate = async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: overviewKey(record.id) }),
      // 2026-12-20：模型报告更新时同步重新定位词表内的多次作答。
      cache.invalidateQueries({ queryKey: ["teacher-listening", "overview", "vocabulary"] }),
      cache.invalidateQueries({ queryKey: statesKey }),
    ]);
  };
  useEffect(() => {
    if (!enabled || sourceLoading || overview.isLoading || overview.data?.quality === "at_attempt" || (!sourceToken && !row)) return;
    const key = `${record.id}:${sourceToken ?? row?.id}`;
    if (captured === key) return;
    setCaptured(key);
    void (async () => {
      const token = sourceToken ?? (row ? (await desktop.teacher.openListeningSource(sourceRequest(row))).token : undefined);
      if (token) await desktop.teacher.captureListening(record.id, token);
      await cache.invalidateQueries({ queryKey: overviewKey(record.id) });
      // 2026-12-20：补齐题源见证可能改变原模型报告的有效性。
      await cache.invalidateQueries({ queryKey: ["teacher-listening", "overview", "vocabulary"] });
    })().catch(() => setSourceProblem("题源见证不可用，分析会复用已保存证据或已存事实。"));
  }, [cache, captured, enabled, overview.data?.quality, overview.isLoading, record.id, row, sourceLoading, sourceToken]);
  useEffect(() => {
    if (latest?.reportId) void cache.invalidateQueries({ queryKey: statesKey });
  }, [cache, latest?.reportId]);
  const run = useMutation({
    mutationFn: async () => {
      setSourceProblem("");
      try {
        const token = sourceToken ?? (row ? (await desktop.teacher.openListeningSource(sourceRequest(row))).token : undefined);
        if (token) await desktop.teacher.captureListening(record.id, token);
      } catch {
        setSourceProblem("题源见证不可用，本次会复用已保存证据或仅分析已存事实。");
      }
      const preview = await desktop.teacher.prepare({ subject: "listening", nativeId: record.id, mode: "model", evidenceKinds: selected });
      // 2026-12-21：展示实际外发内容，不允许预览额外包含未勾选的资料。
      if (!mounted.current) return;
      const scope = [...new Set(preview.externalEvidence.map(([, kind]) => kind))];
      if (!preview.destination || !scope.length || scope.some((kind) => !selected.includes(kind))) {
        throw new Error("无法确认本次发送范围，请重新选择资料。");
      }
      const { model, origin } = preview.destination;
      const message = `《${record.title}》将交给 ${model}（${origin}）。\n`
        + `发送 ${scope.map((kind) => kinds[kind] ?? kind).join("、")}，共 ${preview.externalEvidenceCount} 项。`
        + `省略 ${preview.omittedEvidenceCount} 项，最多 ${preview.maxRequests} 次模型请求。`;
      if (!await confirm(message, "确认发送") || !mounted.current) return;
      return desktop.teacher.start(preview.attemptId, preview.previewId, preview.previewId, true);
    },
    onSuccess: async () => { await invalidate(); },
  });
  const cancel = useMutation({
    mutationFn: (value: Job) => desktop.teacher.cancel(value.attemptId, value.jobId, value.revision),
    onSettled: invalidate,
  });
  // 2026-12-16：已有报告直接展示，已失败或取消的任务只允许手动重试。
  // 2026-12-21：打开栏位只展示已有结果与材料，绝不自动调用付费分析。
  /*
  const automatic = useRef(false);
  const { mutate } = run;
  const ready = enabled && status.data?.model && !sourceLoading && !overview.isFetching && !overview.error
    && overview.data && selected.length > 0 && !job && !latest && !run.isPending;
  useEffect(() => {
    if (!ready || automatic.current) return;
    automatic.current = true;
    mutate();
  }, [ready, mutate]);
  */
  // if (!enabled) return null;
  if (!enabled) return <p className="muted">{status.isLoading ? "正在读取分析设置…" : status.error
    ? errorText(status.error) : "听力 AI 分析尚未启用。"}</p>;
  const pending = run.isPending || cancel.isPending;
  const busy = active(job?.state);
  const tokens = tokenSummary(job?.modelCalls);
  const notices = [run.error, cancel.error, overview.error].filter(Boolean);
  // const previousReport = Boolean(report && latest && job && latest.jobId !== job.jobId);
  const failed = job?.state === "failed" || job?.state === "interrupted" || job?.state === "canceled";
  const previousReport = Boolean(report && latest && job && latest.jobId !== job.jobId && (busy || failed));
  const hasResult = Boolean(report && latest) || Boolean(tokens) || Boolean(job?.errorCode);
  return <>
    <section className={embedded ? "listening-teacher-panel listening-teacher-embedded" : "card listening-teacher-panel"}
      aria-labelledby="listening-analysis-heading">
      <div className="section-heading"><h2 id="listening-analysis-heading">{embedded ? "使用数据" : "AI 教师分析"}</h2>
        <div className="listening-analysis-actions">
          {status.data?.mock && <span className="teacher-state">隔离验收模式 · 模拟模型</span>}
          {available.length > 0 && (busy && job
            ? <button type="button" className="button secondary" disabled={pending || job.state === "cancel_requested"}
              onClick={() => cancel.mutate(job)}>取消分析</button>
            : <button type="button" className="button primary"
              // 2026-12-21：更新证据过程中不要使用旧预览。
              // disabled={!status.data?.model || pending || sourceLoading || !overview.data || !selected.length}
              disabled={!status.data?.model || pending || sourceLoading || !overview.data || overview.isFetching || !!overview.error || !selected.length}
              onClick={() => run.mutate()}>{latest ? "重新分析" : "开始 AI 分析"}</button>)}
        </div>
      </div>
      {status.data?.modelError && <p className="notice danger" role="alert">{taskError(status.data.modelError)}
        {" "}<Link to="/settings/ai-models">打开 AI 模型设置</Link></p>}
      {sourceLoading && <p className="muted" role="status">正在保存本次题源证据…</p>}
      {sourceProblem && <p className="notice" role="status">{sourceProblem}</p>}
      {/* {overview.data?.stale && <p className="muted">学习标注或题源已变化，重新分析会生成新版本。</p>} */}
      {overview.data?.stale && <p className="notice">作答、标注或题源已变化。下方模型报告已过期，仅供回看。</p>}
      {notices.map((error, index) => <p className="notice danger" role="alert" key={index}>{taskError(errorText(error))}</p>)}
      <fieldset className="teacher-scope" aria-label={embedded ? "使用数据" : undefined}>
        {!embedded && <legend>使用数据</legend>}
        {available.length > 0 ? <div className="teacher-scope-options">
          {available.map(({ kind, label, count }) => <label key={kind}>
            <input type="checkbox" checked={selected.includes(kind)} disabled={pending || busy}
              onChange={(event) => setChosen(event.target.checked ? [...selected, kind] : selected.filter((item) => item !== kind))} />
            {label}（{count}）
          </label>)}
        </div> : <p className="muted" role="status">{overview.isLoading ? "正在读取可用证据…" : "暂无可发送的文本证据。"}</p>}
      </fieldset>
    </section>
    {hasResult && <section className={embedded ? "listening-teacher-result listening-teacher-embedded" : "card listening-teacher-result"}
      aria-labelledby="listening-result-heading">
      <div className="section-heading"><h2 id="listening-result-heading">分析结果</h2>
        {tokens && <span className="muted listening-teacher-tokens" title="模型返回的 Token 用量">{tokens}</span>}</div>
      {job?.errorCode && <p className="notice danger" role="alert">{taskError(job.errorCode)}</p>}
      {previousReport && <p className="muted" role="status">以下为上次保存的分析结果{failed ? "，本次分析未保存" : ""}。</p>}
      {/* 2026-12-21：只链接题号与当前判分明细一致的发现。 */}
      {/* {report && latest && <ListeningReportInline report={latest} data={report} />} */}
      {report && latest && <ListeningReportInline report={latest} data={report}
        retry={(id) => !overview.data?.stale && record.details?.some((r) => r.questionId === id)
          ? retestPath(record, openedRow.id, id) : undefined} />}
    </section>}
    {reports[0] && <ListeningHistory attemptId={reports[0].attemptId} firstVersion={reports[0].version} />}
  </>;
}
