// 2026-12-16：只读取所选视图需要的本机材料，不把旧提交或原始会话发给汇总模型。
import { desktop } from "./desktop";
// 2026-12-20：先选每题最近一次提交，再取该次有效的听力模型版。
// import { currentListeningReport } from "../domain/aiTeacher/contracts";
// 2026-12-20：排除同题旧作答后仅查询汇总所需字段，维持来源顺序。
// 2026-12-21：从同一批本机记录产生全量练习统计和已分析子集，避免重复读取。
// import { latestListeningAttempts } from "../domain/studyDiagnosis";
import { latestListeningRecords, summaryRequests } from "../domain/studyDiagnosis";
import { indexWritingQuestions, readWritingCatalog } from "./writingBank";
import { listeningRows } from "../domain/listening";
import type { ListeningDocument } from "../domain/listening";
import type { WritingAnalysis, WritingSubmission } from "../domain/writing";
import type { SpeakingAnalysis } from "../domain/speakingAnalysis";
import type { SpeakingSession } from "../domain/speakingPractice";
// import { listeningSource, newestBy, readingSources, recordIdentity, speakingSources, writingSources,
// 2026-12-20：阅读先按题库与题号选最新记录，再核验题面和报告，状态与汇总共用这一批快照。
import { newestBy, readingReportState, recordIdentity, listeningSource, readingSources, speakingSources, writingSources,
  summaryRequest, sourceVersions } from "../domain/studyDiagnosis";
import type { DiagnosisSource, DiagnosisView, ReadingAnalysis, StudySummary } from "../domain/studyDiagnosis";
import { MAIN_BANK, readBankIndex, readingAsset, type ImportedBank } from "./banks";
import { readingSourceHash, readingVersion } from "../domain/readingVersion";
import type { PracticeRecord } from "../domain/types";

// export async function loadDiagnosisSources(view: DiagnosisView): Promise<DiagnosisSource[]> {
// if (view === "reading") {
// const [records, reports] = await Promise.all([desktop.records(), desktop.documents<ReadingAnalysis>("reading-analyses")]);
// return readingSources(records, reports.map((doc) => doc.value));
// }
export async function loadReadingDiagnosis() {
  const [records, reports, banks, index] = await Promise.all([
    desktop.records(), desktop.documents<ReadingAnalysis>("reading-analyses"),
    desktop.documents<ImportedBank>("banks"), readBankIndex().catch(() => undefined),
  ]);
  const byRecord = new Map(reports.map(({ id, value }) => [id, value]));
  const aliases = new Map(banks.map(({ id, value }) => [id, value.catalog?.aliases]));
  aliases.set(MAIN_BANK, index?.aliases);
  function canonical(record: PracticeRecord) {
    const map = aliases.get(record.bankId ?? MAIN_BANK);
    return record.examId && map && Object.hasOwn(map, record.examId) ? map[record.examId] : record.examId;
  }
  const latest = newestBy(records.filter((r) => r.kind === "reading"),
    (r) => recordIdentity({ ...r, examId: canonical(r) }), (r) => r.submittedAt);

  async function inspect(record: PracticeRecord) {
    const report = byRecord.get(record.id);
    const status = readingReportState(record, report);
    const id = canonical(record);
    if (!record.bankId || !id || readingVersion(record) === "unverified") {
      return { record, status: "来源未核验", reason: "缺少原题标识或交卷摘要，仅可回看历史。" };
    }
    if (report && report.recordId !== record.id) {
      return { record, status, reason: "报告与作答 ID 不一致，已排除。" };
    }
    // 2026-12-20：主库回放需要目录解析旧题号，目录不可读时不以同名文件代替。
    if (record.bankId === MAIN_BANK && !index) {
      return { record, status: "题源不可用", reason: "无法读取默认阅读题库目录，请检查绑定后刷新。" };
    }
    try {
      const paper = await readingAsset(record.bankId, id, banks);
      if (paper.resourceOnly || paper.exam.examId !== record.examId
          || readingVersion(record, await readingSourceHash(paper.exam)) !== "match") {
        return { record, status: "来源不匹配", reason: "当前题面与交卷版本不一致，仅可回看历史。" };
      }
    } catch {
      return { record, status: "题源不可用", reason: "请检查阅读题库绑定，恢复后刷新。" };
    }
    if (status === "待分析" && !record.details?.length) {
      return { record, status: "缺少判分", reason: "缺少逐题判分，仅可回看本机成绩。" };
    }
    const reason = status === "报告过期" ? "报告版本与交卷摘要不一致，请重新分析。"
      : status === "待分析" ? "本次尚无有效报告，不沿用上次分析。" : "";
    return { record, status, reason };
  }
  const reading = [];
  for (let i = 0; i < latest.length; i += 6) {
    reading.push(...await Promise.all(latest.slice(i, i + 6).map(inspect)));
  }
  const eligible = reading.filter((item) => item.status === "已分析").map((item) => item.record);
  return { reading, sources: readingSources(eligible, eligible.map((record) => byRecord.get(record.id)!)) };
}

export async function loadDiagnosisSources(view: Exclude<DiagnosisView, "reading">): Promise<DiagnosisSource[]> {
  if (view === "speaking") {
    const [sessions, reports] = await Promise.all([desktop.documents<SpeakingSession>("speaking-sessions"),
      desktop.documents<SpeakingAnalysis>("speaking-analyses")]);
    return speakingSources(sessions.map((doc) => doc.value), reports.map((doc) => doc.value));
  }
  if (view === "task1" || view === "task2") {
    const task = view === "task1" ? "1" : "2";
    const [submitted, reports] = await Promise.all([desktop.documents<WritingSubmission>("writing-submissions"),
      desktop.documents<WritingAnalysis>("writing-analyses")]);
    const items = submitted.map((doc) => doc.value).filter((s) => s.task === task);
    // 2026-12-16：兼容无题库标识的旧记录，只有这种情况才需要扫描原题。
    const folders = items.some((s) => !s.bankId) ? await readWritingCatalog() : [];
    const index = indexWritingQuestions(folders);
    return writingSources(task, items, reports.map((doc) => doc.value), index.recordKey);
  }

  // 2026-12-21：旧调用仍返回可汇总报告。模型服务不可用时本机作答也可单独查看。
  const result = await loadListeningDiagnosis();
  if (result.problem) throw result.problem;
  return result.sources;
}

export async function loadListeningDiagnosis() {
  // const [records, states, documents] = await Promise.all([desktop.records(), desktop.teacher.states(),
  const [records, documents] = await Promise.all([desktop.records(),
    desktop.documents<ListeningDocument>("listening")]);
  // const aliases = new Map<string, string>();
  // for (const row of listeningRows(documents)) {
  // if (row.legacyExamId) aliases.set(JSON.stringify([row.bankId, row.legacyExamId]), row.examId);
  // }
  // const latest = newestBy(records.filter((r) => r.kind === "listening"), (r) => recordIdentity({
  // ...r, examId: aliases.get(JSON.stringify([r.bankId, r.examId])) ?? r.examId,
  // }), (r) => r.submittedAt).filter((r) => states[r.id]?.hasReport);
  // const sources: DiagnosisSource[] = [];
  // for (let offset = 0; offset < latest.length; offset += 8) {
  // const batch = await Promise.all(latest.slice(offset, offset + 8).map(async (r) => {
  // // const { history } = await desktop.teacher.overview(r.id);
  // // const report = history.reports.find((item) => item.mode === "model");
  // const report = currentListeningReport(r.id, await desktop.teacher.overview(r.id));
  // return report ? listeningSource(r, report) : [];
  // }));
  // sources.push(...batch.flat());
  // }
  // return sources;
  // 2026-12-21：保留未分析、已过期和本机判分条目；汇总只发送当前有效的模型分析。
  // const latest = latestListeningAttempts(records, listeningRows(documents), states);
  // const reports = await desktop.teacher.listeningReports(latest.map((r) => r.id), "diagnosis");
  // return latest.flatMap((record) => {
  //   const report = reports.get(record.id)?.report;
  //   return report ? listeningSource(record, report) : [];
  const rows = listeningRows(documents);
  const latest = latestListeningRecords(records, rows);
  const sources: DiagnosisSource[] = [];
  const status = new Map<string, string>();
  let problem: Error | undefined;
  try {
    const states = await desktop.teacher.states();
    const ids = latest.filter((item) => states[item.id]?.hasReport).map((item) => item.id);
    const reports = await desktop.teacher.listeningReports(ids, "diagnosis");
    for (const record of latest) {
      const entry = reports.get(record.id);
      const current = !entry?.stale && entry?.report ? listeningSource(record, entry.report) : [];
      sources.push(...current);
      status.set(record.id, current.length ? "已分析" : entry?.stale ? "报告过期" : "待分析");
    }
  } catch (reason) {
    problem = reason instanceof Error ? reason : new Error(String(reason));
    sources.length = 0;
  }
  const listening = latest.map((record) => {
    const matches = rows.filter((row) => row.bankId === record.bankId &&
      (row.examId === record.examId || !!row.legacyExamId && row.legacyExamId === record.examId));
    return { record, rowId: matches.length === 1 ? matches[0].id : undefined,
      status: problem ? "报告不可用" : status.get(record.id) ?? "待分析" };
  });
  return { sources, listening, problem };
}

// 2026-12-16：超长资料先分组归纳，同一个汇总模板完成最终诊断，任一批次失败都不覆盖上次报告。
// export async function generateStudySummary(view: DiagnosisView, sources: DiagnosisSource[]): Promise<StudySummary> {
// 2026-12-19：多批汇总沿用同一个代次，保存前复核已展示报告的版本。
// export async function generateStudySummary(view: DiagnosisView, sources: DiagnosisSource[], generation: string, expectedCreatedAt?: string): Promise<StudySummary> {
// 2026-12-20：按原有每百份分组，停止只阻止后续请求，已完成内容与正式报告分开。
// 2026-12-20：点击汇总即固定接收方和实际模板版本，后端在每次派发前复核。
type SummaryTarget = NonNullable<import("./desktop").LlmPromptRequest["summaryTarget"]>;
export interface SummaryProgress {
  target: SummaryTarget;
  total: number;
  completed: string[];
  controller: AbortController;
  problem?: string;
}

export async function summaryTarget({ id, baseUrl, model }: Pick<SummaryTarget, "id" | "baseUrl" | "model">): Promise<SummaryTarget> {
  const [system, study] = await Promise.all([desktop.readPrompt("system.md"), desktop.readPrompt("study-summary.md")]);
  return { id, baseUrl, model, promptRevisions: { "system.md": system.revision, "study-summary.md": study.revision } };
}

export async function generateStudySummary(view: DiagnosisView, sources: DiagnosisSource[], generation: string,
  expectedCreatedAt: string | undefined, target: SummaryTarget, update: (progress: SummaryProgress) => void): Promise<StudySummary> {
  // 2026-12-21：发送前说明请求数量，执行时也使用相同的分组算法。
  // let total = 1;
  // for (let size = sources.length; size > 100; ) {
  //   size = Math.ceil(size / 100);
  //   total += size;
  // }
  const total = summaryRequests(sources.length);
  const completed: string[] = [];
  const controller = new AbortController();
  const notify = () => update({ target, total, completed: [...completed], controller });
  let bytes = 0;
  let returnedModel: string | undefined;
  notify();
  async function summarize(items: DiagnosisSource[]) {
    // const reply = await desktop.generateText(summaryRequest(view, items));
    // const reply = await desktop.generateText(summaryRequest(view, items), generation);
    // if (!reply.content.trim() || reply.finishReason === "length") throw new Error("汇总报告为空或未生成完整，请重试。");
    // return reply.content.trim();
    if (controller.signal.aborted) throw new Error("已停止后续批次。");
    const reply = await desktop.generateText({ ...summaryRequest(view, items), summaryTarget: target }, generation);
    if (!reply.content.trim() || (reply.finishReason && reply.finishReason !== "stop")) {
      throw new Error("汇总报告为空或未生成完整，请重试。");
    }
    if (returnedModel && returnedModel !== reply.model) throw new Error("服务返回的模型发生变化，汇总已停止。");
    returnedModel = reply.model;
    bytes += new TextEncoder().encode(reply.content).length;
    if (bytes > 4 * 1024 * 1024) throw new Error("汇总正文累计超过 4 MiB，已停止后续批次。");
    const content = reply.content.trim();
    completed.push(content);
    notify();
    return content;
  }
  let inputs = sources;
  while (inputs.length > 100) {
    const groups: DiagnosisSource[] = [];
    for (let i = 0; i < inputs.length; i += 100) {
      const batch = inputs.slice(i, i + 100);
      groups.push({ id: String(i), createdAt: "", title: `第 ${groups.length + 1} 组（${batch.length} 份材料的归纳）`,
        content: await summarize(batch) });
    }
    inputs = groups;
  }
  const content = await summarize(inputs);
  const report = { view, content, count: sources.length, sources: sourceVersions(sources), createdAt: new Date().toISOString() };
  // await desktop.put("study-summaries", view, report);
  await desktop.put("study-summaries", view, report, null, { generation, expectedCreatedAt });
  return report;
}
