// 2026-11-20：写作练习沿用口语的顶部切换，小作文进入时按柱状图筛选。
import { NotebookPen } from "lucide-react";
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
// 2026-11-23：题库去重和学习进度共用题目标识。
// 2027-01-11：页面旧链接与历史索引采用同一文件迁移别名。
import { sameWritingSource, writingQuestionKey } from "../domain/writing";
// 2026-11-21：从本机写作目录读取分类列表，并打开同题的作答与范文视图。
import { desktopAvailable, errorText } from "../services/desktop";
// 2026-12-02：已批改的题目在列表里直接显示为“已作答”。
// import { useWritingAnalyses, useWritingCatalog } from "../services/writingBank";
// 2026-12-09：题库按草稿和正式提交显示与详情页一致的操作。
// import { useWritingCatalog, useWritingDrafts, useWritingSubmissions } from "../services/writingBank";
// 2026-12-10：列表按题库区分同号题及其草稿。
import { indexWritingQuestions, useWritingCatalog, useWritingDrafts, useWritingSubmissions } from "../services/writingBank";
import { WritingExercise } from "./WritingExercise";
// 2026-12-13：写作列表按系统设置筛选剑雅册号，保留原题号索引供旧记录回看。
import { isVisibleCambridgeBook } from "../domain/cambridgeBookVisibility";
import { useShowCambridgeBooks5To9 } from "../services/practiceCatalogSettings";

const tasks = [
  { id: "1", label: "小作文" },
  { id: "2", label: "大作文" },
] as const;

const charts = [
  { id: "bar", label: "柱状图" },
  { id: "table", label: "表格" },
  { id: "line", label: "曲线图" },
  { id: "pie", label: "饼状图" },
  { id: "mixed", label: "混合图" },
  { id: "map", label: "地图" },
  // 2026-11-21：导出的 Task 1 包含流程图。
  { id: "process", label: "流程图" },
] as const;

// 2026-11-20：大作文按话题和题型独立筛选，两组都从全部开始。
const essayFilters = [
  { key: "topic", label: "话题", options: [
    { id: "all", label: "全部" },
    { id: "education", label: "教育类" },
    { id: "technology", label: "科技类" },
    { id: "culture", label: "传统与文化类" },
    { id: "urban-global", label: "城市化与全球化" },
    { id: "government", label: "政府类" },
    { id: "environment", label: "环境类" },
    { id: "media", label: "媒体类" },
    { id: "social", label: "社会生活类" },
    { id: "abstract", label: "抽象类" },
  ] },
  { key: "type", label: "题型", options: [
    { id: "all", label: "全部" },
    { id: "opinion", label: "同意与否题" },
    { id: "advantages", label: "利弊比较题" },
    { id: "discussion", label: "双边讨论题" },
    { id: "report", label: "报告类" },
  ] },
] as const;

export function WritingPractice() {
  const [search, setSearch] = useSearchParams();
  // 2026-11-21：题目路径与目录 ID 一起定位，兼容重复的导出题号标签。
  const questionFile = search.get("question");
  const folderId = search.get("folder");
  const catalog = useWritingCatalog(!questionFile);
  // 2026-12-13：题库列表与总览读取同一开关。
  const cambridgeBooks = useShowCambridgeBooks5To9();
  // 2026-12-02：列表按题目判断是否已有批改结果，作为“已作答”的入口标记。
  // const analyses = useWritingAnalyses();
  // const analyzed = useMemo(() => new Set((analyses.data ?? [])
  //   .map(({ value }) => writingQuestionKey(value.task, value.questionId))), [analyses.data]);
  // 2026-12-09：沿用详情页的题目标识，区分可继续的草稿与可回看的提交。
  const drafts = useWritingDrafts();
  const submissions = useWritingSubmissions();
  // const drafted = useMemo(() => new Set((drafts.data ?? [])
  //   .map(({ value }) => writingQuestionKey(value.task, value.questionId))), [drafts.data]);
  // const submitted = useMemo(() => new Set((submissions.data ?? [])
  //   .map(({ value }) => writingQuestionKey(value.task, value.questionId))), [submissions.data]);
  // 2026-12-10：来源明确的记录直接定位，旧记录只在题号可唯一匹配时定位。
  const questionIndex = useMemo(() => indexWritingQuestions(catalog.data ?? []), [catalog.data]);
  const drafted = useMemo(() => new Set((drafts.data ?? []).map(({ value }) => questionIndex.recordKey(value))), [drafts.data, questionIndex]);
  const submitted = useMemo(() => new Set((submissions.data ?? []).map(({ value }) => questionIndex.recordKey(value))), [submissions.data, questionIndex]);
  const recordsLoading = drafts.isLoading || submissions.isLoading;
  const task = tasks.find((item) => item.id === search.get("task")) ?? tasks[0];
  const chart = charts.find((item) => item.id === search.get("chart")) ?? charts[0];
  const smallEssay = task.id === "1";
  // 2026-11-20：从链接恢复两组选择，识别不到的值按全部显示。
  const filters = essayFilters.map(({ key, label, options }) => ({
    key, label, options,
    selected: options.find((option) => option.id === search.get(key)) ?? options[0],
  }));
  const activeFilters = filters.filter(({ selected }) => selected.id !== "all").map(({ selected }) => selected.label);
  const emptyMessage = smallEssay ? `暂无${chart.label}题目。`
    : activeFilters.length ? `暂无符合「${activeFilters.join(" · ")}」的题目。` : "暂无大作文题目。";

  // 2026-11-20：小作文和大作文共用按钮组，小作文显示一组图表题型。
  const filterGroups = smallEssay ? [{ key: "chart" as const, label: "题型", options: charts, selected: chart }] : filters;
  function setWritingFilter(key: (typeof filterGroups)[number]["key"], value: string) {
    if (key === "chart") {
      setSearch({ task: "1", chart: value });
      return;
    }
    setSearch((current) => {
      const next = new URLSearchParams(current);
      next.set("task", "2");
      if (value === "all") next.delete(key);
      else next.set(key, value);
      return next;
    });
  }

  // 2026-11-21：切换题目视图时保留列表类别，返回时恢复所选筛选条件。
  const listSearch = new URLSearchParams(search);
  // for (const key of ["question", "folder", "mode"]) listSearch.delete(key);
  // 2026-12-03：离开词汇出处指向的题目时清除提交定位。
  for (const key of ["question", "folder", "mode", "submission"]) listSearch.delete(key);
  // const link = (id: string, file: string, mode?: "model" | "history") => {
  // 2026-12-11：题目只提供作答和范文入口。
  const link = (id: string, file: string, mode?: "model") => {
    const next = new URLSearchParams(listSearch);
    next.set("folder", id);
    next.set("question", file);
    if (mode) next.set("mode", mode);
    return `/writing-practice?${next}`;
  };
  const back = `/writing-practice${listSearch.size ? `?${listSearch}` : ""}`;
  const folders = catalog.data ?? [];
  if (catalog.isLoading) return <p className="muted" role="status">正在读取写作题库…</p>;
  if (questionFile) {
    const folder = folders.find(({ id }) => id === folderId);
    // 2027-01-11：仍在使用旧目录的独立题库首先加载指向的原文件。
    const question = folder?.questions.find(({ file }) => file === questionFile)
      ?? folder?.questions.find(({ file }) => sameWritingSource(file, questionFile));
    if (!folder || !question) return <p className="notice" role="status">
      {catalog.error ? errorText(catalog.error) : "本地目录中找不到这道写作题。"} <Link to={back}>返回写作题库</Link>
    </p>;
    const view = search.get("mode");
    return <WritingExercise key={`${folder.id}:${question.file}`} question={question} folderId={folder.id} files={folder.files}
      // 2026-12-10：只在题号唯一时接纳没有题库标识的旧作文。
      uniqueQuestion={Boolean(questionIndex.matchesLegacy({ task: question.task, questionId: question.id }))}
      // mode={view === "model" ? "model" : view === "history" ? "history" : "practice"}
      // 2026-12-11：旧历史链接也落到正常作答页。
      mode={view === "model" ? "model" : "practice"}
      practice={link(folder.id, question.file)} model={link(folder.id, question.file, "model")}
      // history={link(folder.id, question.file, "history")} back={back} />;
      back={back} />;
  }

  // const unique = new Set<string>();
  // const questions = folders.flatMap(({ id, questions }) => questions.flatMap((question) => {
  //   const identity = writingQuestionKey(question.task, question.id);
  //   if (question.task !== task.id || unique.has(identity)) return [];
  //   unique.add(identity);
  //   return [{ bankId: id, question }];
  // }));
  // 2026-12-10：不同题库的同号题并列展示。
  // const questions = [...questionIndex.questions.values()].filter(({ question }) => question.task === task.id);
  // 2026-12-13：先按册数缩小题库，再计算分类的展示条数。
  if (cambridgeBooks.isLoading) return <p className="muted" role="status">正在读取题库设置…</p>;
  const questions = [...questionIndex.questions.values()].filter(({ question }) =>
    question.task === task.id && isVisibleCambridgeBook(question.book || question.title, cambridgeBooks.data ?? true));
  const visible = questions.filter(({ question }) => smallEssay ? question.category === chart.label
    : filters.every(({ key, selected }) => selected.id === "all"
      || (key === "topic" ? question.topics.includes(selected.label) : question.category === selected.label)))
    .sort((a, b) => b.question.book - a.question.book || a.question.test - b.question.test
      || a.question.title.localeCompare(b.question.title, "zh-CN"));
  const problems = folders.flatMap(({ problems }) => problems);

  return <>
    <nav className="study-view-tabs" aria-label="写作类型">
      {tasks.map((item) => <Link key={item.id} to={`/writing-practice?task=${item.id}`}
        aria-current={item.id === task.id ? "page" : undefined}>{item.label}</Link>)}
    </nav>
    {/* 2026-11-20：按两个独立按钮组展示大作文筛选选项。 */}
    {/* 2026-11-20：用同一套按钮样式和选中状态展示所有写作筛选。 */}
    <div className="filter-groups">
      {filterGroups.map(({ key, label, options, selected }, index) => <div key={key} className="filter-group" role="group" aria-label={label}>
        <span aria-hidden="true">{label}</span>
        <div className="filter-options">
          {options.map((option) => <button key={option.id} className="button secondary" type="button"
            aria-pressed={option.id === selected.id} onClick={() => setWritingFilter(key, option.id)}>{option.label}</button>)}
          {/* 2026-12-01：写作题数跟在最后一组筛选按钮的右侧，不再单独占一行。 */}
          {index === filterGroups.length - 1 && folders.length > 0 &&
            <span className="list-caption filter-count">{visible.length} / {questions.length} 道写作题</span>}
        </div>
      </div>)}
    </div>
    {/* 2026-11-21：展示当前筛选结果，题面和范文支持独立进入。 */}
    {/* {catalog.error && <p className="notice danger" role="alert">{errorText(catalog.error)}</p>} */}
    {/* 2026-12-13：设置读取失败时在写作列表提示。 */}
    {(catalog.error || cambridgeBooks.error) && <p className="notice danger" role="alert">{errorText(catalog.error ?? cambridgeBooks.error)}</p>}
    {problems.length > 0 && <details className="notice">
      <summary>{problems.length} 项写作题源读取失败</summary>
      <ul>{problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>
    </details>}
    {visible.length > 0 ? <div className="card table-scroll writing-catalog"><table>
      {/* <thead><tr><th>题目</th><th>分类</th><th>操作</th></tr></thead> */}
      {/* 2026-12-09：按共用的题库操作列样式对齐。 */}
      <thead><tr><th>题目</th><th>分类</th><th className="catalog-action-heading">操作</th></tr></thead>
      <tbody>{visible.map(({ bankId, question }) => {
        // 2026-12-02：批改过的题目把“作答”改为“已作答”，回车直接查看上次作答与分析。
        // const done = analyzed.has(writingQuestionKey(question.task, question.id));
        // 2026-12-09：同一题有草稿时优先续写，其次查看正式提交。
        // const key = writingQuestionKey(question.task, question.id);
        // 2026-12-10：作答入口只读取当前题库的草稿或提交状态。
        const key = writingQuestionKey(question.task, question.id, bankId);
        const resuming = !recordsLoading && drafted.has(key);
        const actionLabel = recordsLoading ? "打开题目"
          : resuming ? "继续作答" : submitted.has(key) ? "查看作答" : "开始作答";
        return <tr key={`${bankId}:${question.file}`}>
          <td>
            <Link to={link(bankId, question.file)}><strong>{question.title}</strong></Link>
            {question.prompt.text && <small className="writing-question-preview" lang="en">{question.prompt.text}</small>}
          </td>
          <td>{[question.category, ...question.topics].filter(Boolean).join(" · ")}</td>
          {/* <td><div className="table-actions writing-row-actions">
            <Link className="button secondary" to={link(bankId, question.file)}
              title={done ? "查看上次作答与 AI 分析" : undefined}>{done ? "已作答" : "作答"}</Link>
            <Link className="button secondary" to={link(bankId, question.file, "model")}>范文</Link>
          </div></td> */}
          {/* 2026-12-09：主入口写明打开后的动作，范文仍可直接进入。 */}
          <td><div className="catalog-row-actions">
            <Link className="catalog-action catalog-action-main" data-resuming={resuming || undefined}
              to={link(bankId, question.file)} aria-label={`${actionLabel}：${question.title}`}>{actionLabel}</Link>
            <Link className="catalog-action" to={link(bankId, question.file, "model")}
              aria-label={`查看范文：${question.title}`}>范文</Link>
          </div></td>
        </tr>;
      })}</tbody>
    </table></div> : <section className="card empty" aria-live="polite">
      <NotebookPen size={24} aria-hidden="true" />
      <p>{emptyMessage}</p>
      {!folders.length && desktopAvailable() && <Link to="/settings">选择写作目录</Link>}
    </section>}
  </>;
}
