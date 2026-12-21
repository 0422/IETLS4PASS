// 2026-12-16：五个视图共用最新提交筛选和报告摘要，历史分析仍供范文及词汇来源使用。
import type { PracticeRecord } from "./types";
import type { SpeakingAnalysis } from "./speakingAnalysis";
// 2026-12-20：精简口语资料与完整会话复用同一版本判定，完整诊断仍能取到原报告。
import type { SpeakingSession, SpeakingSummary } from "./speakingPractice";
import type { WritingAnalysis, WritingSubmission } from "./writing";
// import type { SessionAnalysisReport } from "./aiTeacher/contracts";
// 2026-12-20：听力汇总只依赖模型报告的文本摘要。
import type { ListeningReportFields } from "./aiTeacher/contracts";

// 2026-12-16：视图名及存储键由前端与 Rust 共用。
import diagnosisViews from "../../shared/contracts/ai-teacher/diagnosis-views.json" with { type: "json" };
export { diagnosisViews };
export type DiagnosisView = keyof typeof diagnosisViews;
export interface ReadingAnalysis {
  // 2026-12-19：新阅读报告关联交卷版本，历史报告按原记录 ID 展示。
  readingSourceHash?: string;
  recordId: string;
  createdAt: string;
  content: string;
}
export interface DiagnosisSource {
  // 2026-12-20：进行中的口语练习可提供单独反馈，不计为正式提交。
  sessionStatus?: "进行中" | "已完成";
  id: string;
  title: string;
  createdAt: string;
  content: string;
}
export interface StudySummary {
  view: DiagnosisView;
  count: number;
  createdAt: string;
  content: string;
  sources: string[];
}

// 2026-12-16：必须先选最新作答再关联报告，不能因本次未批改而把旧报告算入汇总。
export function newestBy<T>(values: readonly T[], key: (item: T) => string, time: (item: T) => string): T[] {
  const latest = new Map<string, T>();
  for (const item of values) {
    const id = key(item);
    const previous = latest.get(id);
    if (!previous || Date.parse(time(item)) > Date.parse(time(previous))) latest.set(id, item);
  }
  return [...latest.values()].sort((a, b) => Date.parse(time(b)) - Date.parse(time(a)));
}

export function recordIdentity(record: PracticeRecord) {
  return JSON.stringify([record.kind, record.bankId, record.examId || record.id]);
}

export function accuracy(record: PracticeRecord) {
  return record.points != null && record.possible != null && record.possible > 0
    ? `正确率 ${Math.round(record.points / record.possible * 1000) / 10}%（${record.points}/${record.possible}）`
    : "未提供正确率";
}

// 2026-12-20：助手只读取同次交卷的本机正确率和已有 AI 报告节选，不展开题源、答案或批注。
export function readingFeedback(record: PracticeRecord, report: ReadingAnalysis) {
  // 2026-12-21：助手使用与诊断相同的报告状态，避免新作答引用缺失题面版本的旧反馈。
  // if (record.kind !== "reading" || report.recordId !== record.id || !report.content.trim()
  //   || (report.readingSourceHash && report.readingSourceHash !== record.readingSourceHash)) return undefined;
  if (record.kind !== "reading" || readingReportState(record, report) !== "已分析") return undefined;
  return { localAccuracy: accuracy(record), aiFeedback: excerpt(report.content, 1600).slice(0, 1600), createdAt: report.createdAt };
}

// 2026-12-20：阅读诊断与同题历史按本次作答核验报告，不把旧报告当作新素材。
export function readingReportState(record: PracticeRecord, report?: ReadingAnalysis) {
  if (report && report.recordId !== record.id) return "来源不匹配";
  if (!report?.content?.trim()) return "待分析";
  if (report.readingSourceHash !== record.readingSourceHash) return "报告过期";
  return "已分析";
}

export function readingSources(records: PracticeRecord[], reports: ReadingAnalysis[]): DiagnosisSource[] {
  const index = new Map(reports.map((a) => [a.recordId, a]));
  return newestBy(records.filter((r) => r.kind === "reading"), recordIdentity, (r) => r.submittedAt)
    .flatMap((r) => {
      const report = index.get(r.id);
      // return report?.content.trim() ? [{ ...report, id: r.id, title: r.title + " · " + accuracy(r) }] : [];
      return report && readingReportState(r, report) === "已分析"
        ? [{ id: r.id, createdAt: report.createdAt, content: report.content, title: r.title + " · " + accuracy(r) }] : [];
    });
}

// 2026-12-20：练习页、助手和学情共用口语版本判定，无修订号的历史报告按消息数核验。
// export function speakingReportCurrent(session: SpeakingSession, report: SpeakingAnalysis) {
export type SpeakingReportSummary = Pick<SpeakingAnalysis,
  "sessionId" | "topicId" | "messages" | "sessionRevision"
> & { hasContent: boolean };

export function speakingReportCurrent(session: SpeakingSummary, report: SpeakingAnalysis | SpeakingReportSummary) {
  // return report.sessionId === session.id && report.topicId === session.topicId && report.messages === session.messages.length
  // 2026-12-20：没有回答或正文的记录不能算作当前有效的口语反馈。
  // return Boolean(report.content?.trim()) && session.messages.some((message) => message.role === "user")
  const hasContent = "content" in report ? Boolean(report.content?.trim()) : report.hasContent;
  return hasContent && session.messages.some((message) => message.role === "user")
    && report.sessionId === session.id && report.topicId === session.topicId && report.messages === session.messages.length
    // && (report.sessionRevision == null || report.sessionRevision === session.revision);
    // 2026-12-20：暂停或恢复计时不会改变问答，旧库仍按会话修订号核对。
    && (report.sessionRevision == null || (report.sessionRevision >= (session.messageRevision ?? session.revision)
      && report.sessionRevision <= session.revision));
}

// 2026-12-20：会话进度与报告有效性分别判断，历史仅供原练习回看。
// export function speakingReportStatus(session: SpeakingSession, report?: SpeakingAnalysis) {
export function speakingReportStatus(session: SpeakingSummary, report?: SpeakingAnalysis | SpeakingReportSummary) {
  return {
    sessionStatus: session.phase === "finished" ? "已完成" : "进行中",
    reportStatus: !report ? "暂无报告" : speakingReportCurrent(session, report) ? "报告有效" : "报告过期",
  } as const;
}

// export function speakingSources(sessions: SpeakingSession[], reports: SpeakingAnalysis[]): DiagnosisSource[] {
// export function speakingSamples(sessions: SpeakingSession[], reports: SpeakingAnalysis[]) {
export function speakingSamples<S extends SpeakingSummary, R extends SpeakingAnalysis | SpeakingReportSummary>(sessions: S[], reports: R[]) {
  const index = new Map(reports.map((a) => [a.sessionId, a]));
  const answered = sessions.filter((item) => item.messages.some((message) => message.role === "user"));
  // return newestBy(answered, (item) => item.topicId, (item) => item.startedAt).flatMap((session) => {
  return newestBy(answered, (item) => item.topicId, (item) => item.startedAt).map((session) => {
    const report = index.get(session.id);
    return { session, report, ...speakingReportStatus(session, report) };
  });
}

export function speakingSources(sessions: SpeakingSession[], reports: SpeakingAnalysis[]): DiagnosisSource[] {
  return speakingSamples(sessions, reports).flatMap(({ session, report, sessionStatus, reportStatus }) => {
    // return report?.content.trim() && report.topicId === session.topicId && report.messages === session.messages.length
    // return report?.content.trim() && speakingReportCurrent(session, report)
    //   ? [{ id: session.id, title: `Part ${session.part} · ${session.title}`, content: report.content, createdAt: report.createdAt }]
    return report && reportStatus === "报告有效"
      ? [{ id: session.id, sessionStatus, title: `Part ${session.part} · ${session.title} · ${sessionStatus}`, content: report.content, createdAt: report.createdAt }]
      : [];
  });
}

// 2026-12-21：不能只在标题提醒模型忽略不可靠分数。按校验结果实际移除该评分节和散落的估分。
export function writingFeedback(report: WritingAnalysis) {
  const check = report.task1V2;
  // 2026-12-21：按分项排除，缺图仍保留可验证的三个语言维度，兼容未使用新版协议的历史小作文。
  if (report.task === "1") {
    if (!check) return report.content;
    const excluded = new Set(check.invalidDimensions ?? []);
    if (check.scores?.TA == null || check.evidence?.kind === "none") excluded.add("TA");
    if (!excluded.size && check.overall != null) return report.content;
    const usable = report.content.split(/\r?\n/u).filter((line) => {
      const plain = line.replace(/[*_`]/gu, "");
      if (!/\d/u.test(plain)) return true;
      if (/(?:总分|均值|平均|估分|overall|band)\s*[:：|=]?\s*\d|\d(?:\.\d+)?\s*分/iu.test(plain)) return false;
      return ![...excluded].some((dimension) => new RegExp(`\\b${dimension}\\b`, "iu").test(plain));
    }).join("\n").trim();
    return usable || "本次评分未通过核验，无可用的语言反馈。";
  }
  if (report.task2Score) return report.content;
  const content = report.content
    .replace(/^[ \t]*(?:#{1,6}\s*\**|\*\*)(?:第\s*)?1(?:\s*节|[.．、:：)）]|[ \t])[\s\S]*?(?=^[ \t]*(?:#{1,6}\s*\**|\*\*)(?:第\s*)?[2-6](?:\s*节|[.．、:：)）]|[ \t])|(?![\s\S]))/gmu, "")
    .split(/\r?\n/u)
    .filter((line) => !(/(?:\b(?:TR|CC|TA|LR|GRA|overall|band)\b|总分|估分|评分|分项|均值|预估|[0-9]\s*分)/iu.test(line) && /\d/u.test(line)))
    .join("\n").trim();
  return content || "本次评分未通过核验，无可用的语言反馈。";
}

export function writingSources(task: "1" | "2", submissions: WritingSubmission[], reports: WritingAnalysis[],
  recordKey: (item: WritingSubmission) => string | null | undefined): DiagnosisSource[] {
  const source = submissions.filter((s) => s.task === task && recordKey(s));
  const index = new Map(newestBy(reports.filter((a) => a.task === task), (a) => a.submissionId,
    (a) => a.createdAt).map((a) => [a.submissionId, a]));
  return newestBy(source, (s) => recordKey(s)!, (s) => s.submittedAt).flatMap((s) => {
    const report = index.get(s.id);
    if (!report?.content.trim() || report.questionId !== s.questionId) return [];
    // const check = report.task1V2;
    // const warning = [check?.scores.TA === null ? "TA 和总分无法可靠评估。" : "",
    // check?.invalidQuotes ? `存在未通过校验的引用，忽略未经核实的引文及 ${check.invalidDimensions.join("、")} 相关评分。` : ""].join("");
    // 2026-12-20：五视图的写作材料保留语言反馈，同时标出缺分和未核验引用的限制。
    const check = task === "1" ? report.task1V2 : undefined;
    const warning = [
      check && (check.scores?.TA == null || check.evidence?.kind === "none") ? "TA 和总分无法可靠评估。"
        : check && check.overall == null ? "总分缺失，请勿推算。" : "",
      check?.invalidQuotes ? "存在未通过校验的引用，请忽略未经核实的引文。" : "",
      check?.invalidDimensions?.length ? `忽略 ${check.invalidDimensions.join("、")} 相关评分和总分。` : "",
    ].join("");
    // 2026-12-21：仅汇总已核实的成绩与教学反馈，旧报告保留在本机。
    // return [{ id: s.id, title: [s.title, s.category, warning].filter(Boolean).join(" · "),
    //   createdAt: report.createdAt, content: report.content }];
    const content = writingFeedback(report);
    return [{ id: s.id, title: [s.title, s.category, warning, content !== report.content && "评分已排除，仅参考教学反馈"].filter(Boolean).join(" · "),
      createdAt: report.createdAt, content }];
  });
}

// export function listeningSource(record: PracticeRecord, report: SessionAnalysisReport): DiagnosisSource[] {
// 2026-12-20：仅学情按题库和题号别名取最新作答，先定作答再检查是否有报告。
export function latestListeningAttempts(records: PracticeRecord[],
  rows: readonly { bankId: string; examId: string; legacyExamId?: string }[],
  states: Record<string, { hasReport: boolean }>) {
  // 2026-12-21：先保留每节最近一次正式作答用于本地统计，AI 汇总另行筛选有效报告。
  return latestListeningRecords(records, rows).filter((r) => states[r.id]?.hasReport);
}

export function latestListeningRecords(records: PracticeRecord[],
  rows: readonly { bankId: string; examId: string; legacyExamId?: string }[]) {
  const aliases = new Map<string, string>();
  for (const row of rows) {
    if (row.legacyExamId) aliases.set(JSON.stringify([row.bankId, row.legacyExamId]), row.examId);
  }
  return newestBy(records.filter((r) => r.kind === "listening"), (r) => recordIdentity({
    ...r, examId: aliases.get(JSON.stringify([r.bankId, r.examId])) ?? r.examId,
  // }), (r) => r.submittedAt).filter((r) => states[r.id]?.hasReport);
  }), (r) => r.submittedAt);
}

// 2026-12-21：按可用逐题分值加权；成绩来源和模型报告覆盖量分开计算。
export function objectiveBreakdown(records: readonly PracticeRecord[]) {
  const byType = new Map<string, { type: string; points: number; possible: number; mistakes: number }>();
  let scored = 0;
  for (const record of records) {
    const rows = record.details ?? [];
    if (!rows.length || rows.some((row) => !Number.isSafeInteger(row.possible) || row.possible <= 0
      || !Number.isSafeInteger(row.points) || row.points < 0 || row.points > row.possible)
      || rows.reduce((sum, row) => sum + row.points, 0) !== record.points
      || rows.reduce((sum, row) => sum + row.possible, 0) !== record.possible) continue;
    scored++;
    for (const row of rows) {
      const type = row.type || "other";
      const item = byType.get(type) ?? { type, points: 0, possible: 0, mistakes: 0 };
      item.points += row.points;
      item.possible += row.possible;
      if (row.points < row.possible) item.mistakes++;
      byType.set(type, item);
    }
  }
  const groups = [...byType.values()].sort((a, b) => (b.possible - b.points) - (a.possible - a.points));
  return { scored, groups, points: groups.reduce((n, row) => n + row.points, 0),
    possible: groups.reduce((n, row) => n + row.possible, 0) };
}

export function summaryRequests(size: number) {
  if (!Number.isSafeInteger(size) || size <= 0) return 0;
  let total = 1;
  while (size > 100) {
    size = Math.ceil(size / 100);
    total += size;
  }
  return total;
}

export function listeningSource(record: PracticeRecord, report: ListeningReportFields["diagnosis"]): DiagnosisSource[] {
  const data = report.subjectData;
  if (data.subject !== "listening" || report.mode !== "model") return [];
  // 2026-12-21：只保留题号和复测方法，避免合并为没有出处的长期结论。
  // const content = [data.narrative?.summary?.statement,
  //   ...report.findings.map((f) => `${f.kind === "hypothesis" ? "待核实：" : ""}${f.statement}`),
  const content = [data.narrative?.summary?.statement,
    ...report.findings.map((f) => [
      f.questionIds?.length && f.questionIds.join("、"), `${f.kind === "hypothesis" ? "待核实：" : ""}${f.statement}`,
      f.kind === "hypothesis" && f.verifyBy,
    ].filter(Boolean).join(" · ")),
    ...(data.narrative?.highlights ?? []).map((h) => h.explanation + " " + h.practice),
    ...data.tips.map((t) => t.action + " " + t.successCriterion)].filter(Boolean).join("\n");
  return content.trim() ? [{ id: report.reportId, title: record.title + " · " + accuracy(record),
    createdAt: report.createdAt, content }] : [];
}

export function sourceVersions(sources: DiagnosisSource[]) {
  return sources.map((s) => s.id + ":" + s.createdAt).sort();
}

// 2026-12-16：长报告按节取摘录，每份都保留，避免整段截断使最后几道题完全缺席。
function excerpt(content: string, budget: number) {
  const text = content.trim();
  if (text.length <= budget) return text;
  const sections = text.split(/\n(?=#{1,6}\s)/u);
  const allowance = Math.floor(budget / sections.length);
  if (allowance >= 80 && sections.length > 1) {
    return sections.map((part) => part.length > allowance ? part.slice(0, allowance - 2) + "…" : part).join("\n");
  }
  const half = Math.floor((budget - 3) / 2);
  return text.slice(0, half) + "\n…\n" + text.slice(-half);
}

export function summaryRequest(view: DiagnosisView, sources: DiagnosisSource[]) {
  if (!sources.length) throw new Error("请先在做题页完成一次 AI 分析。");
  const budget = Math.floor(48000 / sources.length);
  // 2026-12-16：分组由请求层完成，不要求用户手动拆分素材。
  // if (budget < 120) throw new Error("单次素材过多，请先分批整理报告。");
  // 2026-12-21：只提供报告日期，不传时间戳和私有记录 ID，避免把报告顺序当作训练进度。
  // const reports = sources.map(({ title, content }, index) => ({
  const reports = sources.map(({ title, content, createdAt }, index) => ({
    报告日期: /^\d{4}-\d{2}-\d{2}/u.exec(createdAt)?.[0],
    序号: index + 1, 题目: title, 单题分析: excerpt(content, budget),
  }));
  return {
    promptIds: ["study-summary.md"],
    messages: [{ role: "user" as const, content: JSON.stringify({
      科目: diagnosisViews[view], 素材数量: reports.length, 含节选: sources.some((s) => s.content.length > budget), 报告: reports,
      // 2026-12-21：明确同题只选最近作答，未分析与已过期记录不能用来推断进步。
      取样限制: "只含各题最近作答的有效报告。报告日期可能晚于作答，不据此推断提分或复练效果。"
        + (view === "listening" ? "听力报告重点覆盖错题和困难标注，不能据此判断整体优势。" : ""),
    }) }],
  };
}
