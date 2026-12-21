// 2026-12-20：旧写作汇总只供回看与导出。生成由五视图的 SummaryPanel 负责。
import { useQuery } from "@tanstack/react-query";
import { NoteMarkdown } from "../components/NoteMarkdown";
import { dateText } from "../domain/records";
import type { WritingDiagnosisReport } from "../domain/writingDiagnosis";
import { desktop, desktopAvailable, documentsKey, downloadFile, errorText } from "../services/desktop";

export function HistoricalWritingReports({ task }: { task: "1" | "2" }) {
  const history = useQuery({
    queryKey: documentsKey("writing-diagnoses"), enabled: desktopAvailable(),
    queryFn: () => desktop.documents<WritingDiagnosisReport>("writing-diagnoses"),
  });
  if (history.error) return <p role="alert">旧版写作报告读取失败。{errorText(history.error)}</p>;
  const reports = history.data?.filter(({ value }) => value.task === task)
    .sort((a, b) => b.value.createdAt.localeCompare(a.value.createdAt));
  if (!reports?.length) return null;
  return <details>
    <summary>旧版写作报告（{reports.length}）· 仅供回看</summary>
    {reports.map(({ id, value }) => <details key={id}>
      <summary>{dateText(value.createdAt)} · {value.category || "整体汇总"} · {value.practiceCount} 次练习</summary>
      <p className="muted">{value.model} · {value.skillName} · {value.skillVersion}</p>
      <button type="button" className="button secondary" onClick={() => downloadFile(
        `Task${task}-历史报告-${value.createdAt.replace(/[^0-9]/g, "")}.md`, value.reportMarkdown, "text/markdown;charset=utf-8",
      )}>导出 Markdown</button>
      <NoteMarkdown content={value.reportMarkdown} />
    </details>)}
  </details>;
}

// 2026-12-20：停用旧页面及其专用生成、写入入口。
// // 2026-12-19：本次请求、报告版本与保存操作绑定到当前学习工作区。
// // 2027-01-11?????????????????????
// import { useWorkspace } from "../components/WorkspaceGuard";
// // 2026-12-02：学习诊断的写作视图，按 Task 和筛选范围汇总已保存的单次 AI 分析。
// import { useQueryClient } from "@tanstack/react-query";
// import { RefreshCw } from "lucide-react";
// import { useEffect, useMemo, useState } from "react";
// import { dateText } from "../domain/records";
// // import type { WritingAnalysis, WritingQuestion, WritingSubmission, WritingTask } from "../domain/writing";
// // 2026-12-10：诊断直接使用写作目录索引返回的题目类型。
// import type { WritingAnalysis, WritingSubmission, WritingTask } from "../domain/writing";
// // import { writingQuestionKey } from "../domain/writing";
// import {
//   // writingAnalysisScores, writingDiagnosisCategories, writingDiagnosisKey, writingDiagnosisPayload,
//   // 2026-12-10：新版记录读取结构化分数，维持历史 Markdown 兼容。
//   writingReportScores, writingDiagnosisCategories, writingDiagnosisKey, writingDiagnosisPayload,
//   writingDiagnosisPrompt, writingDiagnosisSkill,
// } from "../domain/writingDiagnosis";
// import type { WritingAnalysisScores, WritingDiagnosisMode, WritingDiagnosisReport, WritingDiagnosisRecord } from "../domain/writingDiagnosis";
// import { desktop, desktopAvailable, errorText, type Document } from "../services/desktop";
// import {
//   // useWritingAnalyses, useWritingCatalog, useWritingDiagnoses, useWritingSubmissions,
//   // 2026-12-10：写作诊断按提交的题库来源匹配话题与分类。
//   indexWritingQuestions, useWritingAnalyses, useWritingCatalog, useWritingDiagnoses, useWritingSubmissions,
//   writingAnalysesKey, writingCatalogKey, writingDiagnosesKey, writingSubmissionsKey,
// } from "../services/writingBank";
// import { NoteMarkdown } from "../components/NoteMarkdown";
// // 2026-12-02：写作诊断列表按卡片高度分页。
// import { useFitRows } from "./useFitRows";
//
// interface DiagnosisEntry {
//   analysis: WritingAnalysis;
//   submission: WritingSubmission;
//   code: string;
//   questionType: string;
//   topics: string[];
//   scores: WritingAnalysisScores;
// }
//
// // 2026-12-10：列表中明确解释新版报告总分缺失的原因。
// function entryBand(entry: DiagnosisEntry) {
//   const verification = entry.analysis.task1V2;
//   if (verification?.invalidDimensions.length) return "评分证据异常";
//   if (verification?.scores.TA === null) return "无法可靠评估";
//   return entry.scores.overall?.toFixed(1) ?? "—";
// }
//
// const allModes: { value: WritingDiagnosisMode; label: string }[] = [
//   { value: "overall", label: "全部" },
//   { value: "by_question_type", label: "按题型" },
//   { value: "by_topic", label: "按话题" },
// ];
//
// // 2026-12-02：Task 1 没有话题分类，只保留全部和按题型。
// function modeOptions(task: WritingTask) {
//   return allModes.filter(({ value }) => value !== "by_topic" || task === "2");
// }
//
// export function WritingDiagnosis() {
//   const cache = useQueryClient();
//   const workspaceId = useWorkspace().generation;
//   const submissions = useWritingSubmissions();
//   const analyses = useWritingAnalyses();
//   const catalog = useWritingCatalog(false);
//   const diagnoses = useWritingDiagnoses();
//   const [task, setTask] = useState<WritingTask>("1");
//   const [mode, setMode] = useState<WritingDiagnosisMode>("overall");
//   const [chosen, setChosen] = useState("");
//   const [selected, setSelected] = useState<DiagnosisEntry>();
//   const [analyzing, setAnalyzing] = useState(false);
//   const [refreshing, setRefreshing] = useState(false);
//   const [summaryError, setSummaryError] = useState("");
//   const [page, setPage] = useState(0);
//   const fit = useFitRows(5, 60, "container");
//   const pageSize = fit.count;
//   const loading = submissions.isLoading || analyses.isLoading;
//
//   // 2026-12-02：单次分析按提交关联题目，题型取提交时保存的分类，话题取当前题库。
//   const entries = useMemo(() => {
//     const submissionById = new Map((submissions.data ?? []).map(({ value }) => [value.id, value]));
//     // const questionByKey = new Map<string, WritingQuestion>();
//     // for (const folder of catalog.data ?? []) {
//     //   for (const question of folder.questions) questionByKey.set(writingQuestionKey(question.task, question.id), question);
//     // }
//     // 2026-12-10：同号题的题型与话题按实际提交来源找回。
//     const questionIndex = indexWritingQuestions(catalog.data ?? []);
//     const result: DiagnosisEntry[] = [];
//     for (const { value: analysis } of analyses.data ?? []) {
//       const submission = submissionById.get(analysis.submissionId);
//       if (!submission) continue;
//       // const question = questionByKey.get(writingQuestionKey(analysis.task, analysis.questionId));
//       // 2026-12-10：优先使用提交携带的题库，旧提交仅在唯一匹配时读取当前题目。
//       const key = questionIndex.recordKey(submission);
//       const question = key ? questionIndex.questions.get(key)?.question : undefined;
//       result.push({
//         analysis, submission,
//         code: submission.code || question?.code || "",
//         questionType: submission.category || question?.category || "",
//         topics: question?.topics ?? [],
//         // scores: writingAnalysisScores(analysis.content),
//         // 2026-12-10：禁止使用报告正文覆盖结构化空分和异常状态。
//         scores: writingReportScores(analysis),
//       });
//     }
//     return result.sort((left, right) => right.analysis.createdAt.localeCompare(left.analysis.createdAt));
//   }, [submissions.data, analyses.data, catalog.data]);
//
//   const taskEntries = useMemo(() => entries.filter((entry) => entry.analysis.task === task), [entries, task]);
//   const categories = useMemo(() => mode === "overall" ? []
//     : writingDiagnosisCategories(task, mode, taskEntries.map((entry) => mode === "by_topic" ? entry.topics : [entry.questionType]).flat()),
//     [task, mode, taskEntries]);
//   const category = categories.includes(chosen) ? chosen : categories[0] ?? "";
//   const options = modeOptions(task);
//   const rows = useMemo(() => {
//     if (mode === "overall") return taskEntries;
//     // 2026-12-02：按题型/话题汇总时还没有可选项，列表保持为空。
//     if (!category) return [];
//     return taskEntries.filter((entry) => mode === "by_topic" ? entry.topics.includes(category) : entry.questionType === category);
//   }, [taskEntries, mode, category]);
//
//   useEffect(() => {
//     if (task === "1" && mode === "by_topic") setMode("overall");
//   }, [task, mode]);
//   useEffect(() => {
//     setSelected(undefined);
//     setSummaryError("");
//     setPage(0);
//   }, [task, mode, category]);
//
//   const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
//   const currentPage = Math.min(page, pageCount - 1);
//   const pageRows = rows.slice(currentPage * pageSize, currentPage * pageSize + pageSize);
//
//   // 2026-12-02：汇总请求直接使用当前列表的记录，评分解析不到时不按零分计算。
//   const records = useMemo<WritingDiagnosisRecord[]>(() => rows.map((entry) => ({
//     practiceId: entry.analysis.id,
//     questionId: entry.code || entry.analysis.questionId,
//     questionType: entry.questionType,
//     topics: entry.topics,
//     submittedAt: entry.submission.submittedAt,
//     analysisAt: entry.analysis.createdAt,
//     scores: entry.scores,
//     // analysisReport: entry.analysis.content,
//     // 2026-12-10：原文引用异常的正文不再作为历史问题的证据来源。
//     analysisReport: entry.analysis.task1V2?.invalidQuotes ? "报告存在无法定位的原文引用，正文暂不参与问题归纳。"
//       : entry.analysis.content,
//     validation: entry.analysis.task1V2 ? { visualEvidence: entry.analysis.task1V2.evidence.kind,
//       invalidQuotes: entry.analysis.task1V2.invalidQuotes, invalidDimensions: entry.analysis.task1V2.invalidDimensions } : undefined,
//   })), [rows]);
//
//   // 2026-12-02：每种筛选范围读取最新一份报告，切换筛选不会自动调用模型。
//   const report = useMemo(() => {
//     const key = writingDiagnosisKey({ task, mode, category: mode === "overall" ? "" : category });
//     return (diagnoses.data ?? [])
//       .map(({ value }) => value)
//       .filter((value) => writingDiagnosisKey(value) === key)
//       .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
//   }, [diagnoses.data, task, mode, category]);
//   // 2026-12-02：报告生成后再出现的记录只提示重新汇总，不覆盖旧报告。
//   const reportIds = useMemo(() => new Set(report?.practiceIds ?? []), [report]);
//   const added = report ? records.filter((record) => !reportIds.has(record.practiceId)).length : 0;
//   const updated = report ? records.filter((record) => reportIds.has(record.practiceId)
//     && Date.parse(record.analysisAt) > Date.parse(report.createdAt)).length : 0;
//
//   const error = submissions.error ?? analyses.error ?? diagnoses.error;
//
//   function changeTask(next: WritingTask) {
//     setTask(next);
//     setChosen("");
//     // 2026-12-02：Task 1 不再支持按话题，切换时回到全部。
//     if (next === "1") setMode((current) => current === "by_topic" ? "overall" : current);
//   }
//   function changeMode(next: WritingDiagnosisMode) {
//     setMode(next);
//     setChosen("");
//   }
//
//   // 2026-12-02：刷新只同步已保存的提交、分析和题库分类，不调用模型。
//   async function refresh() {
//     if (refreshing) return;
//     setRefreshing(true);
//     try {
//       await Promise.all([
//         cache.invalidateQueries({ queryKey: writingSubmissionsKey }),
//         cache.invalidateQueries({ queryKey: writingAnalysesKey }),
//         cache.invalidateQueries({ queryKey: writingCatalogKey }),
//       ]);
//     } finally {
//       setRefreshing(false);
//     }
//   }
//
//   async function summarize() {
//     if (!records.length || analyzing) return;
//     setAnalyzing(true);
//     setSummaryError("");
//     try {
//       const scope = { task, mode, category: mode === "overall" ? "" : category } as const;
//       const skillName = writingDiagnosisSkill(task, mode);
//       // 2026-12-02：先读取 Skill 当前版本，报告里记录生成时依据的文档版本。
//       const skill = await desktop.readPrompt(skillName);
//       // const reply = await desktop.generateText({
//       // promptIds: [skillName],
//       // messages: [{ role: "user", content: writingDiagnosisPrompt(writingDiagnosisPayload(scope, records)) }],
//       // });
//       const reply = await desktop.generateText({
//         promptIds: [skillName],
//         messages: [{ role: "user", content: writingDiagnosisPrompt(writingDiagnosisPayload(scope, records)) }],
//       }, workspaceId);
//       // if (!reply.content.trim()) throw new Error("模型没有返回汇总内容。");
//       if (!reply.content.trim() || reply.finishReason === "length") throw new Error("未收到完整的汇总内容，请重试。");
//       if (!/[\u3400-\u9fff]/.test(reply.content)) throw new Error("模型返回了全英文内容，未保存。请重新汇总。");
//       const value: WritingDiagnosisReport = {
//         id: crypto.randomUUID(), task, mode, category: scope.category,
//         practiceIds: records.map((record) => record.practiceId),
//         analysisIds: records.map((record) => record.practiceId),
//         practiceCount: records.length,
//         reportMarkdown: reply.content,
//         skillName, skillVersion: skill.revision,
//         model: reply.model, createdAt: new Date().toISOString(),
//       };
//       // await desktop.put("writing-diagnoses", value.id, value);
//       await desktop.put("writing-diagnoses", value.id, value, null, { generation: workspaceId });
//       cache.setQueryData<Document<WritingDiagnosisReport>[]>(writingDiagnosesKey, (documents) => [
//         ...(documents ?? []).filter((document) => document.id !== value.id),
//         { collection: "writing-diagnoses", id: value.id, value },
//       ]);
//     } catch (reason) {
//       setSummaryError(errorText(reason));
//     } finally {
//       setAnalyzing(false);
//     }
//   }
//
//   return <div className="writing-diagnosis">
//     <div className="filter-bar writing-diagnosis-toolbar">
//       <label>Task
//         <select value={task} onChange={(event) => changeTask(event.currentTarget.value as WritingTask)}>
//           <option value="1">Task 1</option>
//           <option value="2">Task 2</option>
//         </select>
//       </label>
//       <label>范围
//         <select value={mode} onChange={(event) => changeMode(event.currentTarget.value as WritingDiagnosisMode)}>
//           {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
//         </select>
//       </label>
//       <div className="table-actions writing-diagnosis-actions">
//         <button type="button" className="button primary" disabled={!rows.length || analyzing || !desktopAvailable()}
//           onClick={() => void summarize()}>{analyzing ? "正在汇总…" : report ? "重新汇总" : "汇总分析"}</button>
//         <button type="button" className="button secondary" disabled={refreshing || loading} onClick={() => void refresh()}>
//           <RefreshCw size={16} aria-hidden="true" />{refreshing ? "同步中…" : "刷新"}
//         </button>
//       </div>
//     </div>
//     {/* 2026-12-02：按题型或话题汇总时，在筛选行下方选择具体分类。 */}
//     {mode !== "overall" && categories.length > 0 && <div className="filter-groups">
//       <div className="filter-group" role="group" aria-label={mode === "by_topic" ? "话题" : "题型"}>
//         <span aria-hidden="true">{mode === "by_topic" ? "话题" : "题型"}</span>
//         <div className="filter-options">
//           {categories.map((name) => <button key={name} type="button" className="button secondary"
//             aria-pressed={category === name} onClick={() => setChosen(name)}>{name}</button>)}
//         </div>
//       </div>
//     </div>}
//     {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
//     <section className="card diagnosis-results writing-diagnosis-list" aria-label="写作诊断记录">
//       {loading ? <p className="muted" role="status">正在读取写作分析结果…</p>
//         : rows.length === 0 ? <p className="muted">当前筛选下暂无可分析的练习记录。</p>
//         : <>
//           <div className="diagnosis-table-wrap" ref={fit.ref}>
//             <table className="diagnosis-table">
//               <thead><tr>
//                 <th scope="col">题目</th><th scope="col">题型</th>{task === "2" && <th scope="col">话题</th>}
//                 <th scope="col">得分</th><th scope="col">分析时间</th>
//               </tr></thead>
//               <tbody>{pageRows.map((entry) => <tr key={entry.analysis.id} tabIndex={0}
//                 onClick={() => setSelected(entry)}
//                 onKeyDown={(event) => {
//                   if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelected(entry); }
//                 }}>
//                 <td><b>{entry.analysis.title}</b><small>{entry.code || entry.analysis.questionId}</small></td>
//                 <td>{entry.questionType || "—"}</td>
//                 {task === "2" && <td>{entry.topics.join("、") || "—"}</td>}
//                 {/* <td>{entry.scores.overall?.toFixed(1) ?? "—"}</td> */}
//                 {/* 2026-12-10：没有可靠估分时展示原因。 */}
//                 <td>{entryBand(entry)}</td>
//                 <td>{dateText(entry.analysis.createdAt)}</td>
//               </tr>)}</tbody>
//             </table>
//           </div>
//           <nav className="diagnosis-pagination" aria-label="写作诊断分页">
//             <button type="button" className="button secondary" disabled={currentPage === 0}
//               onClick={() => setPage((value) => Math.max(0, value - 1))}>上一页</button>
//             <span>第 {currentPage + 1} / {pageCount} 页</span>
//             <button type="button" className="button secondary" disabled={currentPage >= pageCount - 1}
//               onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}>下一页</button>
//           </nav>
//         </>}
//     </section>
//     <section className="card diagnosis-scene-analysis writing-diagnosis-summary" aria-label="写作汇总分析">
//       <div className="section-heading diagnosis-analysis-heading">
//         <h2>总体汇总分析</h2>
//       </div>
//       {added > 0 && <p className="notice" role="status">有 {added} 条新增记录，建议重新汇总。</p>}
//       {updated > 0 && <p className="notice" role="status">有 {updated} 条单次分析已更新，当前报告依据的是旧版本。</p>}
//       {summaryError && <p className="notice danger" role="alert">{summaryError}</p>}
//       {analyzing && <p className="muted" role="status">正在汇总当前筛选的学习诊断…</p>}
//       {report ? <div className="writing-diagnosis-report">
//         <NoteMarkdown content={report.reportMarkdown} />
//         <p className="muted scene-analysis-saved">
//           已保存 · {dateText(report.createdAt)}{report.model ? ` · ${report.model}` : ""} · {report.practiceCount} 篇
//         </p>
//       </div> : !analyzing && <p className="muted">
//         {rows.length ? "点击「汇总分析」生成当前筛选的学习诊断报告。" : "当前筛选下暂无可以汇总的分析记录。"}
//       </p>}
//     </section>
//     {selected && <div className="diagnosis-modal-backdrop" onPointerDown={(event) => {
//       if (event.target === event.currentTarget) setSelected(undefined);
//     }}>
//       <section className="card diagnosis-modal" role="dialog" aria-modal="true" aria-label="单次 AI 分析">
//         <div className="diagnosis-modal-heading">
//           <div>
//             <h2>{selected.analysis.title}</h2>
//             <p className="muted">{selected.code || selected.analysis.questionId} · {selected.questionType || "—"}
//               {" · "}{dateText(selected.submission.submittedAt)}
//               {/* {" · "}得分 {selected.scores.overall?.toFixed(1) ?? "—"}</p> */}
//               {/* 2026-12-10：详情和列表使用同一已验证的总分状态。 */}
//               {" · "}得分 {entryBand(selected)}</p>
//           </div>
//           <button type="button" className="text-button" onClick={() => setSelected(undefined)}>关闭</button>
//         </div>
//         <div className="diagnosis-modal-body"><NoteMarkdown content={selected.analysis.content} /></div>
//       </section>
//     </div>}
//   </div>;
// }
