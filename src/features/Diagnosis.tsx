// 2026-12-19：本次请求、报告版本与保存操作绑定到当前学习工作区。
// 2026-12-19：以下注释保留旧场景表格和写作分组入口，当前四科共五个视图，写作分大小作文。
import { useWorkspace } from "../components/WorkspaceGuard";
// // 2026-11-29：学习诊断按场景筛选听力分析，并在表格下方生成场景总体分析。
// import { useEffect, useMemo, useState } from "react";
// import { useQuery, useQueryClient } from "@tanstack/react-query";
// import { BookOpen, Headphones, Mic, NotebookPen } from "lucide-react";
// import { dateText } from "../domain/records";
// import { listeningScenes } from "../domain/listening";
// import type { ListeningScene } from "../domain/listening";
// import { desktop, desktopAvailable, errorText } from "../services/desktop";
// import { useFolderBankSync } from "../services/folderBanks";
// import { NoteMarkdown } from "../components/NoteMarkdown";
// import { ListeningReportInline } from "./aiTeacher/ListeningTeacher";
// import type { ListeningReportData } from "./aiTeacher/ListeningTeacher";
// import type { ListeningDiagnosisEntry } from "./aiTeacher/useListeningDiagnosis";
// import { useListeningDiagnosis } from "./aiTeacher/useListeningDiagnosis";
// // 2026-12-02：写作视图按 Task 与题型/话题汇总已保存的单次 AI 分析。
// import { WritingDiagnosis } from "./WritingDiagnosis";

// const views = [
//   { key: "listening", label: "听力", icon: Headphones },
//   { key: "speaking", label: "口语", icon: Mic },
//   { key: "reading", label: "阅读", icon: BookOpen },
//   { key: "writing", label: "写作", icon: NotebookPen },
// ] as const;
// type View = (typeof views)[number]["key"];
// type SceneFilter = ListeningScene | "全部";

// const pageSize = 6;
// interface SavedSceneAnalysis { content: string; generatedAt: string }

// function scoreText(entry: ListeningDiagnosisEntry) {
//   const { points, possible } = entry.record;
//   return points != null && possible != null ? `${points}/${possible}` : "—";
// }

// function clip(text: string, length: number) {
//   return text.length > length ? `${text.slice(0, length)}…` : text;
// }

// // 2026-11-29：把多个 Section 的已保存分析压缩成一段可控长度的摘要，避免一次发送过多原文。
// function buildSceneDigest(scene: SceneFilter, entries: ListeningDiagnosisEntry[]) {
//   const sections = entries.map((entry) => {
//     const data = entry.report.subjectData as ListeningReportData;
//     const summary = data.narrative?.summary?.statement ?? "";
//     const findings = entry.report.findings.filter((item) => item.valence === "weakness")
//       .map((item) => clip(item.statement, 180)).slice(0, 3);
//     const highlights = (data.narrative?.highlights ?? []).map((item) => clip(item.explanation, 120)).slice(0, 2);
//     const tips = data.tips.map((item) => clip(item.action, 120)).slice(0, 2);
//     return [
//       `## ${entry.record.title}（${scoreText(entry)}）`,
//       summary && `总结：${clip(summary, 220)}`,
//       findings.length > 0 && `主要问题：\n- ${findings.join("\n- ")}`,
//       highlights.length > 0 && `高亮笔记：\n- ${highlights.join("\n- ")}`,
//       tips.length > 0 && `建议：\n- ${tips.join("\n- ")}`,
//     ].filter(Boolean).join("\n");
//   });
//   const header = `场景：${scene}\n已分析 Section：${entries.length}\n下面是每个 Section 的 AI 分析摘要。请归纳该场景反复出现的薄弱点、优先训练顺序和可执行练习，不要逐条复述。\n\n`;
//   const limit = 16_000 - header.length;
//   let body = sections.join("\n\n");
//   if (body.length > limit) body = `${body.slice(0, limit)}\n\n（其余 Section 因输入长度限制未发送）`;
//   return `${header}${body}`;
// }

// // 2026-11-29：弹窗只展示当前报告的内联教学内容，不再跳转旧完整报告页。
// function DiagnosisReportDialog({ entry, onClose }: { entry: ListeningDiagnosisEntry; onClose: () => void }) {
//   const { record, report } = entry;
//   const data = report.subjectData as ListeningReportData;
//   return <div className="diagnosis-modal-backdrop" onPointerDown={(event) => {
//     if (event.target === event.currentTarget) onClose();
//   }}>
//     <section className="card diagnosis-modal" role="dialog" aria-modal="true" aria-label="AI 分析结果">
//       <div className="diagnosis-modal-heading">
//         <div>
//           <h2>{record.title}</h2>
//           <p className="muted">{dateText(record.submittedAt)} · 得分 {scoreText(entry)} · 第 {report.version} 版分析</p>
//         </div>
//         <button type="button" className="text-button" onClick={onClose}>关闭</button>
//       </div>
//       <div className="diagnosis-modal-body">
//         <ListeningReportInline report={report} data={data} />
//       </div>
//     </section>
//   </div>;
// }

// export function Diagnosis() {
//   const [view, setView] = useState<View>("listening");
//   const [scene, setScene] = useState<SceneFilter>("求职");
//   const [page, setPage] = useState(0);
//   const [selected, setSelected] = useState<ListeningDiagnosisEntry>();
//   const [analysis, setAnalysis] = useState("");
//   const [analysisSavedAt, setAnalysisSavedAt] = useState("");
//   const [analysisError, setAnalysisError] = useState("");
//   const [analyzing, setAnalyzing] = useState(false);
//   const cache = useQueryClient();
//   const saved = useQuery({
//     queryKey: ["diagnosis-scene-analysis", scene],
//     queryFn: async () => (await desktop.documents<SavedSceneAnalysis>("listening-scene-analyses"))
//       .find((document) => document.id === scene)?.value,
//     enabled: desktopAvailable() && view === "listening",
//   });
//   const { entries, isLoading, error } = useListeningDiagnosis();
//   // 2026-11-29：源目录编号变化后，在诊断页也触发一次听力目录同步，及时刷新场景映射。
//   useFolderBankSync("listening", view === "listening");
//   // 同一真题可能练过多次，诊断表按真题展示最新一次分析。
//   const rows = useMemo(() => {
//     const latest = new Map<string, ListeningDiagnosisEntry>();
//     for (const entry of entries) {
//       const key = `${entry.record.bankId ?? ""}:${entry.record.examId ?? entry.record.title}`;
//       const previous = latest.get(key);
//       if (!previous || Date.parse(entry.record.submittedAt) > Date.parse(previous.record.submittedAt)) latest.set(key, entry);
//     }
//     return [...latest.values()].sort((left, right) => Date.parse(right.record.submittedAt) - Date.parse(left.record.submittedAt));
//   }, [entries]);
//   const sceneRows = useMemo(() => scene === "全部" ? rows : rows.filter((entry) => entry.scene === scene), [rows, scene]);
//   const pageCount = Math.max(1, Math.ceil(sceneRows.length / pageSize));
//   const currentPage = Math.min(page, pageCount - 1);
//   const pageRows = sceneRows.slice(currentPage * pageSize, currentPage * pageSize + pageSize);
//   const currentView = views.find((item) => item.key === view)!;
//   const Icon = currentView.icon;
//   useEffect(() => {
//     setPage(0);
//     setSelected(undefined);
//     setAnalysisError("");
//     setAnalysis("");
//     setAnalysisSavedAt("");
//   }, [scene, view]);
//   useEffect(() => {
//     if (view !== "listening") return;
//     setAnalysis(saved.data?.content ?? "");
//     setAnalysisSavedAt(saved.data?.generatedAt ?? "");
//   }, [saved.data, view]);
//   async function analyzeScene() {
//     if (!sceneRows.length || analyzing) return;
//     setAnalyzing(true);
//     setAnalysisError("");
//     try {
//       const result = await desktop.generateText({
//         promptIds: ["ai-teacher-scene.md"],
//         messages: [{ role: "user", content: buildSceneDigest(scene, sceneRows) }],
//       });
//       const value: SavedSceneAnalysis = { content: result.content, generatedAt: new Date().toISOString() };
//       setAnalysis(value.content);
//       setAnalysisSavedAt("");
//       try {
//         // 同一场景使用同一个文档 id，重新生成会覆盖旧结果。
//         await desktop.put("listening-scene-analyses", scene, value);
//         cache.setQueryData(["diagnosis-scene-analysis", scene], value);
//         setAnalysisSavedAt(value.generatedAt);
//       } catch (reason) {
//         setAnalysisError(errorText(reason));
//       }
//     } catch (reason) {
//       setAnalysisError(errorText(reason));
//     } finally {
//       setAnalyzing(false);
//     }
//   }
//   return <div className="diagnosis-page">
//     <div className="diagnosis-tabs" role="tablist" aria-label="AI 分析科目">
//       {views.map(({ key, label, icon: ViewIcon }) => <button key={key} type="button" role="tab"
//         aria-selected={view === key} className={view === key ? "diagnosis-tab active" : "diagnosis-tab"}
//         onClick={() => setView(key)}>
//         <ViewIcon size={16} aria-hidden="true" />{label}
//       </button>)}
//     </div>
//     {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
//     {view === "writing" ? <WritingDiagnosis /> : view !== "listening" ? <section className="card empty" aria-label={`${currentView.label}诊断`}>
//       <Icon size={24} aria-hidden="true" />
//       <p>{currentView.label}诊断将在后续版本开放。</p>
//     </section> : isLoading ? <p className="card">正在读取听力分析结果…</p> : <>
//       <div className="diagnosis-layout">
//         <nav className="diagnosis-scenes" aria-label="诊断场景">
//           <button type="button" className={scene === "全部" ? "active" : undefined} onClick={() => setScene("全部")}>全部</button>
//           {listeningScenes.map((category) => <button key={category} type="button"
//             className={scene === category ? "active" : undefined}
//             onClick={() => setScene(category)}>{category}</button>)}
//         </nav>
//         <div className="diagnosis-main">
//           <section className="card diagnosis-results" aria-label="听力诊断结果">
//             <div className="section-heading">
//               <span className="muted">共 {sceneRows.length} 个真题</span>
//             </div>
//             {sceneRows.length === 0 ? <p className="muted">该场景暂无带 AI 分析的听力练习。</p> : <>
//               <div className="diagnosis-table-wrap">
//                 <table className="diagnosis-table">
//                   <thead><tr>
//                     <th scope="col">真题</th><th scope="col">完成时间</th><th scope="col">得分</th>
//                     <th scope="col">薄弱项</th><th scope="col">分析时间</th><th scope="col">操作</th>
//                   </tr></thead>
//                   <tbody>{pageRows.map((entry) => <tr key={entry.report.reportId} tabIndex={0}
//                     onClick={() => setSelected(entry)}
//                     onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSelected(entry); } }}>
//                     <td><b>{entry.record.title}</b></td>
//                     <td>{dateText(entry.record.submittedAt)}</td>
//                     <td>{scoreText(entry)}</td>
//                     <td>{entry.report.weaknesses.length ? `${entry.report.weaknesses.length} 项` : "—"}</td>
//                     <td>{dateText(entry.report.createdAt)}</td>
//                     <td><button type="button" className="text-button" onClick={(event) => {
//                       event.stopPropagation(); setSelected(entry);
//                     }}>查看分析</button></td>
//                   </tr>)}</tbody>
//                 </table>
//               </div>
//               <nav className="diagnosis-pagination" aria-label="诊断分页">
//                 <button type="button" className="button secondary" disabled={currentPage === 0}
//                   onClick={() => setPage((value) => Math.max(0, value - 1))}>上一页</button>
//                 <span>第 {currentPage + 1} / {pageCount} 页</span>
//                 <button type="button" className="button secondary" disabled={currentPage >= pageCount - 1}
//                   onClick={() => setPage((value) => Math.min(pageCount - 1, value + 1))}>下一页</button>
//               </nav>
//             </>}
//           </section>
//           <section className="card diagnosis-scene-analysis" aria-label="场景总体分析">
//             <div className="section-heading diagnosis-analysis-heading">
//               <p className="muted">基于上方 {sceneRows.length} 个 Section 已保存的 AI 分析结果生成，不会重新判分。</p>
//               <button type="button" className="button primary" disabled={!sceneRows.length || analyzing}
//                 onClick={() => void analyzeScene()}>{analyzing ? "正在生成…" : analysis ? "重新生成" : "生成总体分析"}</button>
//             </div>
//             {analysisError && <p className="notice danger" role="alert">{analysisError}</p>}
//             {analysis ? <>
//               <div className="scene-analysis-content"><NoteMarkdown content={analysis} /></div>
//               {analysisSavedAt && <p className="muted scene-analysis-saved">已保存 · {dateText(analysisSavedAt)}</p>}
//             </> : !analyzing && <p className="muted">点击按钮归纳该场景的共性薄弱点、优先训练顺序和可执行练习。</p>}
//           </section>
//         </div>
//       </div>
//     </>}
//     {selected && <DiagnosisReportDialog entry={selected} onClose={() => setSelected(undefined)} />}
//   </div>;
// }

// 2026-12-16：汇总按视图独立读取和保存，刷新只读本机，切换视图不串用报告。
// 2026-12-20：阅读展示实际可用素材和排除原因，只能从已核验的作答标识跳转。
import { useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { readingReplayPath } from "../services/banks";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Headphones, Mic, NotebookPen, RefreshCw, Sparkles } from "lucide-react";
import { accuracy, diagnosisViews, sourceVersions } from "../domain/studyDiagnosis";
import type { DiagnosisView, StudySummary } from "../domain/studyDiagnosis";
import { dateText } from "../domain/records";
import { desktop, desktopAvailable, errorText } from "../services/desktop";
// import { generateStudySummary, loadDiagnosisSources } from "../services/studyDiagnosis";
// 2026-12-20：汇总进度按工作区和视图保留，切换标签后仍可停止并回看已完成的批次。
import { generateStudySummary, loadDiagnosisSources, loadReadingDiagnosis, summaryTarget, type SummaryProgress } from "../services/studyDiagnosis";
import { HistoricalWritingReports } from "./WritingDiagnosis";
import { NoteMarkdown } from "../components/NoteMarkdown";
// 2026-12-21：本机错题统计和可用 AI 报告分列，避免把送评样本当成全部作答。
import { objectiveBreakdown, summaryRequests } from "../domain/studyDiagnosis";
// 2026-12-21：学情统计显示各节的听音条件，可单独检查单遍训练的失分。
import { listeningConditions, playbackOf } from "../domain/listening";
import { listeningResultLabels } from "../domain/listeningExport";
import { loadListeningDiagnosis } from "../services/studyDiagnosis";
import type { PracticeRecord } from "../domain/types";
import { retestPath, usePracticeFollowups } from "./PracticeFeedback";
import { causes, followupOutcomes } from "../domain/practiceFollowup";

const icons = { listening: Headphones, speaking: Mic, reading: BookOpen, task1: NotebookPen, task2: NotebookPen };

export function Diagnosis() {
  // const [view, setView] = useState<DiagnosisView>("listening");
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<DiagnosisView>(params.get("view") === "reading" ? "reading" : "listening");
  function selectView(id: DiagnosisView) {
    setView(id);
    if (id === "reading" || params.has("view")) {
      const next = new URLSearchParams(params);
      if (id === "reading") next.set("view", id);
      else next.delete("view");
      setParams(next, { replace: true });
    }
  }
  return <div className="diagnosis-page study-diagnosis">
    <nav className="diagnosis-tabs" aria-label="AI 分析科目">
      {(Object.keys(diagnosisViews) as DiagnosisView[]).map((id) => {
        const Icon = icons[id];
        return <button key={id} type="button" className={id === view ? "diagnosis-tab active" : "diagnosis-tab"}
          aria-pressed={id === view} onClick={() => selectView(id)}><Icon size={16} aria-hidden="true" />{diagnosisViews[id]}</button>;
      })}
    </nav>
    <SummaryPanel key={view} view={view} />
  </div>;
}

// 2026-12-20：只保留阅读视图的筛选和滚动位置，返回时以重新读取的本机状态为准。
function ReadingMaterials({ items, count, loading }: {
  items: Awaited<ReturnType<typeof loadReadingDiagnosis>>["reading"]; count: number; loading: boolean;
}) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [pending, setPending] = useState(state?.pending === true);
  const list = useRef<HTMLDivElement>(null);
  const restore = useRef(state);
  useLayoutEffect(() => {
    if (loading || !restore.current || !list.current) return;
    list.current.scrollTop = restore.current.listTop;
    const panel = list.current.closest(".study-diagnosis-report");
    if (panel) panel.scrollTop = restore.current.panelTop;
    restore.current = null;
  }, [loading]);
  const rows = pending ? items.filter((item) => item.status !== "已分析") : items;
  return <section className="reading-materials" aria-label="阅读诊断素材">
    <div className="section-heading">
      <strong>有效素材 {count} / {items.length} 篇 · 已排除 {items.length - count} 篇</strong>
      <label><input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> 只看待处理</label>
    </div>
    <p className="muted">每篇只取最近一次提交。打开作答不会发送 AI 请求。</p>
    <div className="table-scroll" ref={list}>
      {!items.length ? <p>尚无阅读作答。<Link to="/library">打开阅读题库</Link></p>
        : !rows.length ? <p role="status">所有篇目均已分析。</p>
        : <table>
          <thead><tr><th>最近作答</th><th>报告状态</th><th>操作</th></tr></thead>
          <tbody>{rows.map(({ record, status, reason }) => {
            const path = readingReplayPath(record);
            return <tr key={record.id}>
              <td><strong>{record.title}</strong><br /><small>{dateText(record.submittedAt)} · {accuracy(record)}</small></td>
              <td>{status}{reason && <small className="muted">{reason}</small>}</td>
              <td>{path ? <button type="button" className="text-button" onClick={() =>
                navigate(path + "&from=diagnosis&analysis=1", { state: { pending, listTop: list.current?.scrollTop,
                  panelTop: list.current?.closest(".study-diagnosis-report")?.scrollTop } })}>
                {status === "已分析" ? "查看报告" : "查看作答"}</button> : "缺少题号"}</td>
            </tr>;
          })}</tbody>
        </table>}
    </div>
  </section>;
}

// 2026-12-21：不发请求即可看到完整判分记录和各题型失分，给出可直接验证的入口。
function ObjectiveStats({ records, retry }: {
  records: PracticeRecord[]; retry: (record: PracticeRecord, questionId: string) => string | undefined;
}) {
  // 2026-12-21：用本机复测回看练习结果，优先回到仍然错的题目，不把错因记录附到 AI 汇总。
  const attempts = usePracticeFollowups();
  const stats = objectiveBreakdown(records);
  if (!stats.scored) return null;
  const checks = followupOutcomes(records, (attempts.data ?? []).map(({ value }) => value));
  const focus = checks.focus.find(({ record, row }) => retry(record, row.questionId));
  const names = new Map(Object.entries({ "multiple-choice": "选择", "listening-set": "组合选择",
    // 2026-12-21：地图、匹配不能归为填空，分别统计两种选择题。
    ...Object.fromEntries(listeningResultLabels),
    "true-false-not-given": "判断", "yes-no-not-given": "观点判断", "fill-blank": "填空",
    "matching-information": "信息匹配", "matching-features": "特征匹配", "heading-matching": "段落标题",
    "matching-people-ideas": "人物观点匹配", "diagram-labelling": "示意图", "note-completion": "笔记填空",
    "sentence-completion": "句子填空", "summary-completion": "摘要填空", "flow-chart": "流程图",
    "table-completion": "表格填空", "short-answer": "简答", other: "未标注" }));
  return <details className="objective-stats" open>
    <summary>本机判分 · {accuracy({ points: stats.points, possible: stats.possible } as PracticeRecord)} · 完整明细 {stats.scored}/{records.length} 份</summary>
    <p className="muted">每题组只取最近一次交卷，包含未发送分析的作答，按原判分分值汇总。样本较少时可先复测，再用新题检验。</p>
    {records.some((record) => record.kind === "listening" && !playbackOf(record)) &&
      <small className="muted">含旧记录。早期听力得分可能将地图和匹配合并到填空，选择题未区分单选与多选。</small>}
    {attempts.error ? <p role="alert">复测记录读取失败。<button type="button" className="text-button"
      onClick={() => void attempts.refetch()}>重试</button></p> :
      attempts.isSuccess && checks.fixed + checks.repeated + checks.unchecked + checks.incomparable > 0 &&
      <section className="practice-feedback" aria-label="错题复测情况">
        <strong>最近一次同题复测</strong>
        <p>改对 {checks.fixed} 题 · 仍错 {checks.repeated} 题 · 未复测 {checks.unchecked} 题
          {!!checks.incomparable && ` · 判分规则不同或缺失 ${checks.incomparable} 题`}</p>
        {focus && <p><Link to={retry(focus.record, focus.row.questionId)!}>
          {focus.repeated ? "再练仍错题" : "先练一道错题"} · {focus.record.title} · 第 {focus.row.label} 题</Link>
          {focus.cause && ` · ${causes[focus.cause][0]}。${causes[focus.cause][1]}`}</p>}
        <small className="muted">只统计有题面版本的原失分题。每题取最后一次独立复测，结果不计入原成绩。</small>
      </section>}
    <div className="table-scroll"><table><thead><tr><th>题型</th><th>得分 / 总分</th><th>失分题数</th></tr></thead>
      <tbody>{stats.groups.map((g) => <tr key={g.type}><td>{names.get(g.type) ?? g.type}</td>
        <td>{g.points} / {g.possible}</td><td>{g.mistakes}</td></tr>)}</tbody></table></div>
  </details>;
}

function ListeningMaterials({ items, count }: {
  items: Awaited<ReturnType<typeof loadListeningDiagnosis>>["listening"]; count: number;
}) {
  const [pending, setPending] = useState(false);
  const shown = items.filter((item) => !pending || item.status !== "已分析");
  // 2026-12-21：只筛选本机得分统计，不改变下方报告的覆盖率和发送范围。
  const [singleOnly, setSingleOnly] = useState(false);
  const single = items.filter(({ record }) => {
    const p = playbackOf(record);
    return p?.mode === "single" && p.finished && !p.adjusted && !p.paused && !p.resumed;
  });
  return <section className="reading-materials" aria-label="听力诊断素材">
    {/* <ObjectiveStats records={items.map(({ record }) => record)} /> */}
    {items.length > 0 && <label><input type="checkbox" checked={singleOnly} onChange={(event) => setSingleOnly(event.target.checked)} />
      本机统计只看单遍播完、未暂停或续做的练习（{single.length}/{items.length} 节）</label>}
    {singleOnly && !single.length && <p className="muted">暂无符合条件的单遍记录。可在听力开始作答前选择单遍练习。</p>}
    <ObjectiveStats records={(singleOnly ? single : items).map(({ record }) => record)}
      retry={(record, question) => retestPath(record, items.find((item) => item.record.id === record.id)?.rowId, question)} />
    <div className="section-heading"><strong>有效报告 {count} / {items.length} 节</strong>
      <label><input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> 只看待处理</label></div>
    <div className="table-scroll">
      {!items.length ? <p>尚无听力交卷。<Link to="/listening">选择一节听力</Link></p>
        : !shown.length ? <p>各节最近的作答均已分析。</p>
        : <table><thead><tr><th>最近作答</th><th>报告状态</th><th>操作</th></tr></thead>
          <tbody>{shown.map(({ record, rowId, status }) => {
            const path = rowId && `/listening?${new URLSearchParams({ section: rowId, mode: "result", attempt: record.id })}`;
            const retest = retestPath(record, rowId);
            // 2026-12-21：没有听音证据的历史记录不补推播放行为。
            const playback = playbackOf(record);
            // return <tr key={record.id}><td>{record.title}<br /><small>{dateText(record.submittedAt)} · {accuracy(record)}</small></td>
            return <tr key={record.id}><td>{record.title}<br /><small>{dateText(record.submittedAt)} · {accuracy(record)}<br />
              {playback ? listeningConditions(playback) : "未记录听音条件"}</small></td>
              <td>{status}</td><td>{path ? <><Link to={path}>查看作答</Link>{" "}
                {retest && <Link to={retest}>盲听复测</Link>}</> : "未找到唯一题源"}</td></tr>;
          })}</tbody></table>}
    </div>
  </section>;
}

function SummaryPanel({ view }: { view: DiagnosisView }) {
  const enabled = desktopAvailable();
  const cache = useQueryClient();
  // 2026-12-21：先核对素材和请求批次，再让用户确认接收模型。
  // const workspaceId = useWorkspace().generation;
  const { generation: workspaceId, confirm } = useWorkspace();
  const label = diagnosisViews[view];
  const key = ["study-summary", view] as const;
  const progressKey = ["study-summary-progress", workspaceId, view] as const;
  const { data: progress } = useQuery<SummaryProgress | null>({ queryKey: progressKey, enabled: false, gcTime: Infinity });
  const models = useQuery({ queryKey: ["ai-model-connections"], queryFn: desktop.aiModels, enabled, refetchOnMount: "always" });
  const model = models.data?.find((item) => item.active);
  const saved = useQuery({ queryKey: key, enabled, refetchOnMount: "always",
    queryFn: async () => (await desktop.documents<StudySummary>("study-summaries"))
      .find((item) => item.id === view && item.value.view === view)?.value ?? null });
  // const sources = useQuery({ queryKey: ["diagnosis-sources", view], queryFn: () => loadDiagnosisSources(view),
  const sources = useQuery({ queryKey: ["diagnosis-sources", view], queryFn: async () => view === "reading"
    // 2026-12-21：听力报告不可用时仍保留原始交卷和复测入口。
    ? { ...await loadReadingDiagnosis(), listening: undefined, problem: undefined }
    : view === "listening" ? { ...await loadListeningDiagnosis(), reading: undefined }
    : { sources: await loadDiagnosisSources(view), reading: undefined, listening: undefined, problem: undefined },
    // ? loadReadingDiagnosis() : { sources: await loadDiagnosisSources(view), reading: undefined },
    enabled, refetchOnMount: "always", retry: false });
  const generate = useMutation({ mutationKey: key, mutationFn: async () => {
    if (!model) throw new Error("请先选择用于汇总的模型。");
    const target = await summaryTarget(model);
    const result = await sources.refetch({ throwOnError: true });
    if (result.data?.problem) throw result.data.problem;
    // if (!result.data?.length) throw new Error("当前没有可汇总的单题分析。");
    if (!result.data?.sources.length) throw new Error("当前没有可汇总的单题分析。");
    const size = result.data.sources.length;
    if (!await confirm(`将 ${size} 份${label}报告或节选、题目标题与报告日期发给 ${model.name} · ${model.model}（${model.baseUrl}）。`
      + `预计发送 ${summaryRequests(size)} 次请求，可能产生费用。报告可能引用原作答，不另附录音、图片或笔记。`,
    "确认发送并汇总")) return null;
    // return generateStudySummary(view, result.data);
    // return generateStudySummary(view, result.data, workspaceId, saved.data?.createdAt);
    // return generateStudySummary(view, result.data, workspaceId, saved.data?.createdAt, target,
    return generateStudySummary(view, result.data.sources, workspaceId, saved.data?.createdAt, target,
      (value) => cache.setQueryData(progressKey, value));
  // 2026-12-16：长任务期间如有新提交，完成后立即核对汇总对应的单题版本。
  // }, onSuccess: (report) => {
  }, onError: (error) => {
    cache.setQueryData<SummaryProgress | null>(progressKey, (value) => value && { ...value, problem: errorText(error) });
    void models.refetch();
  }, onSuccess: (report) => {
    // 2026-12-21：取消发送不会清空已有报告和批次记录。
    if (!report) return;
    cache.setQueryData(progressKey, null);
    cache.setQueryData(key, report);
    void cache.invalidateQueries({ queryKey: ["diagnosis-sources", view] });
  } });
  const busy = useIsMutating({ mutationKey: key }) > 0;
  const loading = sources.isFetching || saved.isFetching;
  // 2026-12-21：标明报告读取错误，不把失败显示为零份。
  // const error = generate.error ?? saved.error ?? sources.error;
  const error = generate.error ?? saved.error ?? sources.error ?? sources.data?.problem;
  const report = saved.data;
  // const count = sources.data?.length ?? 0;
  const count = sources.data?.sources.length ?? 0;
  const changed = report && sources.data && !sources.error
    // && JSON.stringify(report.sources) !== JSON.stringify(sourceVersions(sources.data));
    && JSON.stringify(report.sources) !== JSON.stringify(sourceVersions(sources.data.sources));
  return <>
    <div className="study-diagnosis-tools">
      <button type="button" className="button primary" onClick={() => generate.mutate()}
        disabled={!enabled || !count || !model || models.isFetching || busy || loading || Boolean(sources.error)}>
        <Sparkles size={16} aria-hidden="true" />{busy ? "正在汇总…" : "汇总分析"}
      </button>
      {busy && progress && progress.completed.length + 1 < progress.total &&
        <button type="button" className="button secondary" disabled={progress.controller.signal.aborted} onClick={() => {
          progress.controller.abort();
          cache.setQueryData(progressKey, { ...progress, problem: "正在等待已发送的这一批返回。" });
        }}>{progress.controller.signal.aborted ? "已请求停止" : "停止后续批次"}</button>}
      <button type="button" className="button secondary" disabled={!enabled || busy || loading} onClick={() => {
        generate.reset();
        void sources.refetch();
        void saved.refetch();
      }}><RefreshCw size={16} aria-hidden="true" />刷新</button>
    </div>
    <section className="card study-diagnosis-report" aria-label={label + "学情诊断报告"} aria-busy={busy || loading}>
      <h2>{label}学情诊断报告</h2>
      {/* 2026-12-21：展示汇总范围和请求次数，报告不能代替完整的练习统计。 */}
      {enabled && count > 0 && <p className="muted">AI 汇总仅覆盖有效报告，可能偏向主动送评的题目。预计 {summaryRequests(count)} 次请求。</p>}
      {/* 2026-12-20：展示发送范围与目标，任务中的模型不跟随设置页变化。 */}
      {enabled && !busy && <p className="muted">{model ? `将发送 ${count} 份单题分析或节选至 ${model.name} · ${model.model}（${model.baseUrl}）`
        : models.isLoading ? "正在读取模型配置…" : models.error ? errorText(models.error) : "请先在设置中选择模型。"}</p>}
      {view === "reading" && !sources.error && sources.data?.reading &&
        /* 2026-12-21：未取得 AI 报告时也显示本机判分。
        <ReadingMaterials items={sources.data.reading} count={count} loading={sources.isFetching} />} */
        <><ObjectiveStats records={sources.data.reading.map(({ record }) => record)}
          retry={(record, question) => {
            const row = sources.data?.reading?.find((item) => item.record.id === record.id);
            if (!row || !["已分析", "待分析", "报告过期"].includes(row.status)) return;
            return retestPath(record, undefined, question);
          }} />
          <ReadingMaterials items={sources.data.reading} count={count} loading={sources.isFetching} /></>}
      {view === "listening" && sources.data?.listening &&
        <ListeningMaterials items={sources.data.listening} count={count} />}
      {/* 2026-12-20：区分口语有效报告与正式提交，过期报告留在原会话。 */}
      {/* {view === "speaking" && sources.data && <p className="muted">
        各话题最近一次有回答的练习中，报告有效 {count} 份（进行中 {sources.data.filter((s) => s.sessionStatus === "进行中").length}
        {" · "}已完成 {sources.data.filter((s) => s.sessionStatus === "已完成").length}）。过期报告仅在原会话中回看。
      </p>} */}
      {view === "speaking" && sources.data && <p className="muted">
        各话题最近一次有回答的练习中，报告有效 {count} 份（进行中 {sources.data.sources.filter((s) => s.sessionStatus === "进行中").length}
        {" · "}已完成 {sources.data.sources.filter((s) => s.sessionStatus === "已完成").length}）。过期报告仅在原会话中回看。
      </p>}
      {!enabled ? <p className="muted">请在桌面应用中查看本机分析。</p> : <>
        {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
        {/* {busy && <p role="status">正在归纳{label}单题报告，完成后将更新本视图。</p>} */}
        {busy && !progress && <p role="status">正在核对模板与素材…</p>}
        {progress && <div className="summary-progress">
          <p role="status">{busy && !progress.problem ? progress.completed.length < progress.total
            ? `正在处理第 ${progress.completed.length + 1} / ${progress.total} 批` : "正在保存汇总报告…"
            : `已完成 ${progress.completed.length} / ${progress.total} 批`}
            {" · "}{progress.target.model}（{progress.target.baseUrl}）</p>
          <progress aria-label="汇总批次" max={progress.total} value={progress.completed.length} />
          {busy && <p className="muted">停止后不再发送下一批。已发送的请求可能计费。</p>}
          {progress.problem && !error && <p role="status">{progress.problem}</p>}
          {progress.completed.length > 0 && <details><summary>查看已完成的批次（本次会话暂存，重新汇总时替换）</summary>
            {progress.completed.map((content, i) => <details key={i}><summary>第 {i + 1} 批</summary>
              <NoteMarkdown content={content} /></details>)}
          </details>}
        </div>}
        {report ? <>
          <p className="muted">来源素材 {report.count} 份 · {dateText(report.createdAt)}</p>
          {changed && <p className="notice" role="status">素材已变化，当前可用 {count} 份。下方为上次汇总结果。</p>}
          <NoteMarkdown content={report.content} />
        </> : !busy && !error && <p className="muted" role="status">{loading ? "正在读取分析…" : count
          ? `已有 ${count} 份单题分析，点击「汇总分析」生成学情诊断报告。`
          : view === "reading" ? "暂无可汇总的素材。可先查看上方作答，在本机复习或确认发送分析。"
          : "暂无可汇总的素材。请先在做题页对最近一次提交进行 AI 分析。"}</p>}
        {(view === "task1" || view === "task2") && <HistoricalWritingReports task={view === "task1" ? "1" : "2"} />}
      </>}
    </section>
  </>;
}
