// 2026-11-23：总览展示四科已提交次数、学习活动和题库完成进度。
// 2026-12-20：目录和报告单独刷新时复用活动日期，避免反复解析同一批提交时间。
import { useQuery } from "@tanstack/react-query";
// import { useMemo } from "react";
// 2026-12-20：从现有复习计划和词汇进度选出最早到期的一组，保留设置原入口。
import { useMemo, useState, useSyncExternalStore } from "react";
import { readingPlansFor, type ReviewPlan } from "../domain/readingReview";
import { scheduledWords, type VocabularyEdit } from "../domain/vocabulary";
import type { WordProgress } from "../domain/types";
import { vocabularyEditsKey, vocabularyRemovals } from "../services/vocabularyRemovals";
import { vocabularyListLabels } from "./useVocabularyEntries";
// 2026-11-27：学习成就随总览展示，并从旧链接读取展开状态。
// import { BookOpen, CheckCheck, CircleCheck, Headphones, Layers, Mic, NotebookPen, Tags } from "lucide-react";
// 2026-12-09：每科保留一个图标，9988 答案词用分组标题区分统计口径。
import { BookOpen, Headphones, Mic, NotebookPen } from "lucide-react";
// import { useSearchParams } from "react-router-dom";
import { Link, useSearchParams } from "react-router-dom";
import { listeningRows, type ListeningDocument } from "../domain/listening";
import { mergeSpeakingTopics, speakingTopicId } from "../domain/speaking";
// 2026-11-29：总览复用口语和写作的正式提交条件。
import { isSubmittedSpeakingSession } from "../domain/speakingPractice";
// 2026-12-20：共用成就统计查询，不再为进度和活动卡加载答题正文。
import { useOverviewHistory } from "./useOverviewHistory";
// 2026-12-20：口语反馈单列，累计提交和学习日历仍只计算已结束且有回答的会话。
import { useSpeakingDiagnosis } from "./useSpeakingDiagnosis";
// import { writingQuestionKey } from "../domain/writing";
import { MAIN_BANK, importedEntries, readingRecordsFor, useBankIndex, useCustomBanks, useSelectedReadingBank } from "../services/banks";
import { desktop, desktopAvailable, documentsKey, errorText } from "../services/desktop";
import { useFolderBankSync } from "../services/folderBanks";
// import { useWritingCatalog, useWritingSubmissions } from "../services/writingBank";
// 2026-12-10：写作进度沿用按题库区分同号题的索引。
import { indexWritingQuestions, useWritingCatalog } from "../services/writingBank";
import { useSpeakingCatalog } from "./SpeakingBank";
// 2026-11-23：总览继续提供四科提交日期，活动卡独立处理日期范围和排版。
import { LearningActivity } from "./LearningActivity";
// 2026-11-27：学习成就置于总览最底部。
import { Achievements } from "./Achievements";
// 2026-12-02：总览展示 9988 答案词的练习进度。
import { useAnswerWordProgress } from "./answerWords/useAnswerWordProgress";
// 2026-12-13：三科总览的题库覆盖范围与系统设置和目录列表一致。
import { isVisibleCambridgeBook } from "../domain/cambridgeBookVisibility";
import { useShowCambridgeBooks5To9 } from "../services/practiceCatalogSettings";
// 2026-12-21：沿用现有到期区，把复测直接带回原题，空计划也提供一个可执行的练习目标。
import { useEffect } from "react";
import { useExamPlan } from "./ExamPlanSettings";
import { retestPath, usePracticeFollowups } from "./PracticeFeedback";
import { causes, pendingFollowups, suggestedPractice } from "../domain/practiceFollowup";
import { dateText } from "../domain/records";

export function Overview() {
  // 2026-11-27：保留旧成就及统计链接可直接定位的行为。
  const [search] = useSearchParams();
  const enabled = desktopAvailable();
  const cambridgeBooks = useShowCambridgeBooks5To9();
  const showBooks5To9 = cambridgeBooks.data ?? true;
  // const history = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled });
  const { records: history, speaking: speakingSessions, writing: writingSubmissions } = useOverviewHistory();
  const listeningCatalog = useQuery({ queryKey: documentsKey("listening"), queryFn: () => desktop.documents<ListeningDocument>("listening"), enabled });
  // const speakingSessions = useQuery({ queryKey: documentsKey("speaking-sessions"), queryFn: () => desktop.documents<SpeakingSession>("speaking-sessions"), enabled });
  // const writingSubmissions = useWritingSubmissions();

  const speakingCatalog = useSpeakingCatalog();
  const writingCatalog = useWritingCatalog(true);
  const readingIndex = useBankIndex();
  const readingBanks = useCustomBanks();
  const selectedReadingBank = useSelectedReadingBank();
  const readingBank = readingBanks.data?.find(({ id }) => id === selectedReadingBank.data);
  const listeningSync = useFolderBankSync("listening");
  const readingSync = useFolderBankSync("reading", Boolean(readingBank));
  // 2026-12-02：9988 的单元、专项覆盖和答对词数。
  const answerWords = useAnswerWordProgress();

  // 2026-11-23：只统计正式提交，口语按有回答的已结束会话计一次。
  // const records = history.data ?? [];
  // const listening = records.filter((record) => record.kind === "listening");
  // const reading = records.filter((record) => record.kind === "reading");
  const records = useMemo(() => history.data ?? [], [history.data]);
  const listening = useMemo(() => records.filter((record) => record.kind === "listening"), [records]);
  const reading = useMemo(() => records.filter((record) => record.kind === "reading"), [records]);
  // const speaking = (speakingSessions.data ?? []).map(({ value }) => value)
  //   .filter(isSubmittedSpeakingSession);
  // const sessions = (speakingSessions.data ?? []).map(({ value }) => value);
  // const speaking = sessions.filter(isSubmittedSpeakingSession);
  const sessions = useMemo(() => (speakingSessions.data ?? []).map(({ value }) => value), [speakingSessions.data]);
  const speaking = useMemo(() => sessions.filter(isSubmittedSpeakingSession), [sessions]);
  const feedback = useSpeakingDiagnosis(sessions);
  // const writing = (writingSubmissions.data ?? []).map(({ value }) => value);
  const writing = useMemo(() => (writingSubmissions.data ?? []).map(({ value }) => value), [writingSubmissions.data]);
  const submittedDates = useMemo(() => [
    ...records.map((record) => record.submittedAt),
    ...speaking.map((record) => record.updatedAt),
    ...writing.map((record) => record.submittedAt),
  ], [records, speaking, writing]);

  // 2026-11-23：按可作答题库去重，换来源后仍匹配同一个剑雅 Section。
  const listeningByExam = new Set(listening.map((record) => record.examId));
  const listeningBySource = new Set(listening.map((record) => JSON.stringify([record.bankId, record.examId])));
  const listeningItems = new Set<string>();
  const completedListening = new Set<string>();
  // 2026-12-21：复测导航复用已存在的题库索引。
  // for (const row of listeningRows(listeningCatalog.data ?? [])) {
  const availableListening = listeningRows(listeningCatalog.data ?? []);
  for (const row of availableListening) {
    // if (!row.potentialPractice) continue;
    // 2026-12-13：听力已完成节数与总节数从同一批可见的可作答题目计算。
    if (!row.potentialPractice || !isVisibleCambridgeBook(row.book, showBooks5To9)) continue;
    const cambridge = row.book !== undefined;
    const id = cambridge ? row.examId : row.id;
    listeningItems.add(id);
    if ((cambridge && listeningByExam.has(row.examId))
      || listeningBySource.has(JSON.stringify([row.bankId, row.examId]))
      || (row.legacyExamId && listeningBySource.has(JSON.stringify([row.bankId, row.legacyExamId])))) {
      completedListening.add(id);
    }
  }

  // 2026-11-23：口语按话题、写作按 Task 和题号，阅读按当前题库的可作答篇目统计。
  // const speakingItems = mergeSpeakingTopics((speakingCatalog.data ?? []).map((folder) => folder.topics));
  // 2026-12-13：口语先归并原有题目标识，再按目录同样的条件筛选。
  const allSpeakingItems = mergeSpeakingTopics((speakingCatalog.data ?? []).map((folder) => folder.topics));
  // const speakingItems = allSpeakingItems.filter((topic) => isVisibleCambridgeBook(topic.book, showBooks5To9));
  // 2026-12-20：季度题包与口语列表一致，仅历年题受剑雅册数开关影响。
  const speakingItems = allSpeakingItems.filter((topic) => topic.season || isVisibleCambridgeBook(topic.book, showBooks5To9));
  const completedSpeaking = new Set(speaking.map((session) => session.topicId));
  // const writingItems = new Set((writingCatalog.data ?? []).flatMap((folder) => folder.questions)
  //   .map((question) => writingQuestionKey(question.task, question.id)));
  // const completedWriting = new Set(writing.map((record) => writingQuestionKey(record.task, record.questionId)));
  // 2026-12-10：总览只统计能对应到当前题库的作文进度。
  const writingIndex = indexWritingQuestions(writingCatalog.data ?? []);
  // const writingItems = new Set(writingIndex.questions.keys());
  // 2026-12-13：分子分母只数可见作文。旧作文仍通过完整索引判断题号是否唯一。
  const writingItems = new Set([...writingIndex.questions]
    .filter(([, { question }]) => isVisibleCambridgeBook(question.book || question.title, showBooks5To9)).map(([id]) => id));
  const completedWriting = new Set(writing.flatMap((record) => {
    const key = writingIndex.recordKey(record);
    return key ? [key] : [];
  }));
  const readingEntries = readingBank ? importedEntries(readingBank.value) : readingIndex.data?.entries ?? [];
  const readingPdfs = new Set(readingBank?.value.catalog?.entries.filter((entry) => entry.kind === "pdf").map((entry) => entry.examId));
  const readingItems = new Set(readingEntries.filter((entry) => !readingPdfs.has(entry.examId)).map((entry) => entry.examId));
  const completedReading = readingRecordsFor(readingBank?.id ?? MAIN_BANK, reading, readingIndex.data, readingBanks.data ?? []);
  const bankId = readingBank?.id ?? MAIN_BANK;
  const plans = useQuery({ queryKey: documentsKey("review-plans"), queryFn: () => desktop.documents<ReviewPlan>("review-plans"), enabled });
  const words = useQuery({ queryKey: documentsKey("vocabulary"), queryFn: () => desktop.documents<WordProgress>("vocabulary"), enabled });
  const edits = useQuery({ queryKey: vocabularyEditsKey, queryFn: () => desktop.documents<VocabularyEdit>("vocabulary-edits"), enabled });
  const pendingRemovals = useSyncExternalStore(vocabularyRemovals.subscribe, vocabularyRemovals.pending);
  const [dismissed, setDismissed] = useState(false);
  // 2026-12-21：页面长时间打开时，刚到期的任务也会出现。
  // const now = Date.now();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const followups = usePracticeFollowups();
  const examPlan = useExamPlan();
  const suggested = suggestedPractice({
    listening: listening.map((row) => row.submittedAt), reading: reading.map((row) => row.submittedAt),
    speaking: speaking.map((row) => row.updatedAt), writing: writing.map((row) => row.submittedAt),
  }, examPlan.data);
  // 2026-12-20：一类计划读取失败时，仍可进入另一类已经确认的任务。
  const vocabularyError = words.error || edits.error;
  const readingError = plans.error || history.error || selectedReadingBank.error || readingBanks.error
    || (readingBank ? readingSync.error || readingSync.data?.[0] : readingIndex.error);
  const tasks = vocabularyError ? [] : [...scheduledWords(words.data ?? [], edits.data ?? [], pendingRemovals, now)].map(([list, group]) => ({
    first: group.first, label: `词汇 · ${vocabularyListLabels[list]} ${group.count} 词`, to: `/vocabulary?list=${list}&review=due`,
  }));
  const due = [...readingPlansFor(bankId, completedReading, plans.data ?? [])]
    .filter(([id, plan]) => readingItems.has(id) && Date.parse(plan.nextReview) <= now);
  if (!readingError && due.length) tasks.push({
    first: due.reduce((first, [, plan]) => Math.min(first, Date.parse(plan.nextReview)), Infinity),
    label: `阅读 · 当前题库 ${due.length} 篇`, to: `/library?status=due&bank=${encodeURIComponent(bankId)}`,
  });
  // 2026-12-21：同一套题可能在多个题库中存在，只在一条目录记录能定位时打开。
  const reminders = pendingFollowups(records, (followups.data ?? []).map(({ value }) => value));
  const upcoming = reminders.find(({ dueAt }) => Date.parse(dueAt) > now);
  let unavailable = 0;
  for (const { record, row, dueAt, cause } of reminders) {
    if (Date.parse(dueAt) > now) break;
    const sections = record.kind === "listening" ? availableListening.filter((entry) => entry.bankId === record.bankId
      && (entry.examId === record.examId || entry.legacyExamId === record.examId)) : [];
    const to = retestPath(record, sections.length === 1 ? sections[0].id : undefined, row.questionId);
    if (!to) { unavailable++; continue; }
    tasks.push({ first: Date.parse(dueAt), label: `${record.title} · 第 ${row.label} 题${cause ? ` · ${causes[cause][0]}` : ""}`, to });
  }
  tasks.sort((a, b) => a.first - b.first);
  const [priority, ...others] = tasks;
  // 2026-12-21：避免练习记录尚未加载时误导为新用户。
  // const loading = [plans, words, edits, history, selectedReadingBank, readingBanks, readingBank ? readingSync : readingIndex]
  const loading = [plans, words, edits, history, selectedReadingBank, readingBanks, readingBank ? readingSync : readingIndex,
    followups, listeningCatalog, speakingSessions, writingSubmissions, examPlan]
    .some((result) => result.isLoading);

  const recordsError = history.error || speakingSessions.error || writingSubmissions.error;
  // 2026-12-02：单元/专项覆盖进度与答对词数，分母来自资料包的 summary.json。
  /*
  const answerWordMetrics = [
    { label: "答案词单元进度", icon: Layers, count: answerWords.progress.unitsPracticed, total: answerWords.progress.units },
    { label: "答案词专项进度", icon: Tags, count: answerWords.progress.categoriesPracticed, total: answerWords.progress.categories },
    { label: "答案词单元答对", icon: CheckCheck, count: answerWords.progress.unitWordsCorrect, total: answerWords.progress.unitWords },
    { label: "答案词专项答对", icon: CircleCheck, count: answerWords.progress.categoryWordsCorrect, total: answerWords.progress.categoryWords },
  ];
  */
  // 2026-12-09：将 9988 的练习覆盖和答对词数分组，保留原有的四项数据。
  const answerWordMetrics = [
    { label: "练习覆盖", items: [
      { label: "单元", count: answerWords.progress.unitsPracticed, total: answerWords.progress.units },
      { label: "专项", count: answerWords.progress.categoriesPracticed, total: answerWords.progress.categories },
    ] },
    { label: "答对词数", items: [
      { label: "单元", count: answerWords.progress.unitWordsCorrect, total: answerWords.progress.unitWords },
      { label: "专项", count: answerWords.progress.categoryWordsCorrect, total: answerWords.progress.categoryWords },
    ] },
  ];
  // 2026-11-27：提交次数和题库进度共用单行卡片，进度只展示完成数和总数。
  // 2026-12-13：累计提交继续用完整历史，只有题库覆盖进度等待册数设置。
  const progress = [
    { label: "听力", icon: Headphones, count: history.data ? listening.length : null, total: listeningItems.size, completed: completedListening.size,
      // pendingCount: history.isLoading, pending: listeningCatalog.isLoading || listeningSync.isLoading, error: history.error || listeningCatalog.error || listeningSync.error || listeningSync.data?.[0] },
      pendingCount: history.isLoading, pending: cambridgeBooks.isLoading || listeningCatalog.isLoading || listeningSync.isLoading,
      error: cambridgeBooks.error || history.error || listeningCatalog.error || listeningSync.error || listeningSync.data?.[0] },
    { label: "口语", icon: Mic, count: speakingSessions.data ? speaking.length : null, total: speakingItems.length,
      completed: speakingItems.filter((topic) => completedSpeaking.has(speakingTopicId(topic))).length,
      // pendingCount: speakingSessions.isLoading, pending: speakingCatalog.isLoading, error: speakingSessions.error || speakingCatalog.error || (!speakingItems.length && speakingCatalog.data?.flatMap((folder) => folder.problems)[0]) },
      pendingCount: speakingSessions.isLoading, pending: cambridgeBooks.isLoading || speakingCatalog.isLoading,
      error: cambridgeBooks.error || speakingSessions.error || speakingCatalog.error
        // || (!speakingItems.length && speakingCatalog.data?.flatMap((folder) => folder.problems)[0]) },
        // 2026-12-13：判断目录读取失败时使用完整题库，筛选后的空列表仍显示正常的空状态。
        || (!allSpeakingItems.length && speakingCatalog.data?.flatMap((folder) => folder.problems)[0]) },
    { label: "写作", icon: NotebookPen, count: writingSubmissions.data ? writing.length : null, total: writingItems.size,
      completed: [...writingItems].filter((id) => completedWriting.has(id)).length,
      // pendingCount: writingSubmissions.isLoading, pending: writingCatalog.isLoading, error: writingSubmissions.error || writingCatalog.error || (!writingItems.size && writingCatalog.data?.flatMap((folder) => folder.problems)[0]) },
      pendingCount: writingSubmissions.isLoading, pending: cambridgeBooks.isLoading || writingCatalog.isLoading,
      error: cambridgeBooks.error || writingSubmissions.error || writingCatalog.error
        // || (!writingItems.size && writingCatalog.data?.flatMap((folder) => folder.problems)[0]) },
        || (!writingIndex.questions.size && writingCatalog.data?.flatMap((folder) => folder.problems)[0]) },
    { label: "阅读", icon: BookOpen, count: history.data ? reading.length : null, total: readingItems.size,
      completed: [...readingItems].filter((id) => completedReading.has(id)).length,
      pendingCount: history.isLoading, pending: selectedReadingBank.isLoading || readingBanks.isLoading || (readingBank ? readingSync.isLoading : readingIndex.isLoading),
      error: history.error || selectedReadingBank.error || readingBanks.error || (readingBank ? readingSync.error || readingSync.data?.[0] : readingIndex.error) },
  ];

  return <div className="study-overview">
    {enabled && <section className="card table-actions overview-review" aria-label="学习计划">
      <strong>到期复习</strong>
      {followups.error && <span role="alert">复测提醒读取失败 · {errorText(followups.error)}</span>}
      {unavailable > 0 && !loading && <span role="status">{unavailable} 条复测无法唯一定位，请检查对应题库绑定。</span>}
      {readingError && <span role="alert">阅读计划读取失败 · {errorText(readingError)}</span>}
      {vocabularyError && <span role="alert">词汇进度读取失败 · {errorText(vocabularyError)}</span>}
      {loading ? <span role="status">正在读取计划…</span>
        /* 2026-12-21：未到期时展示下一条提醒，避免误解为提醒没有保存。 */
        /* : !priority ? (!readingError && !vocabularyError && <span className="muted">当前题库和词表暂无到期安排</span>) */
        : !priority ? (!readingError && !vocabularyError && !followups.error && !unavailable && <span className="muted">
          {upcoming ? `下次单题复测 ${dateText(upcoming.dueAt)} · ${upcoming.record.title}` : "当前题库和词表暂无到期安排"}</span>)
        : <>
          {!dismissed && <>
            <Link className="button primary" to={priority.to}>先复习{priority.label}</Link>
            <button className="text-button" type="button" onClick={() => setDismissed(true)}>暂时忽略</button>
          </>}
          {(dismissed || others.length > 0) && <details>
            <summary>{dismissed ? "查看全部" : "其他到期任务"}（{dismissed ? tasks.length : others.length}）</summary>
            {(dismissed ? tasks : others).map((task) => <div key={task.to}><Link to={task.to}>{task.label}</Link></div>)}
          </details>}
        </>}
      <Link to="/settings/logs">考试目标设置</Link>
      {!loading && !recordsError && (!priority || dismissed) && <div className="overview-practice">
        <div><strong>{suggested.started ? "最近练得较少" : "先完成一次独立练习"} · {suggested.name}</strong>
          {suggested.target !== null && <span> · 目标 {suggested.target.toFixed(1)}</span>}
          <p>{suggested.step}</p></div>
        <Link className="button primary" to={suggested.path}>练{suggested.name} · 约 {suggested.minutes} 分钟</Link>
      </div>}
    </section>}
    {recordsError && <p className="notice danger" role="alert">{errorText(recordsError)}</p>}
    {/* 2026-11-27：两排指标都在学习活动前面，标题和数值保持同一行。 */}
    {/*
    <div className="metrics" role="group" aria-label="各科提交次数">
      {progress.map(({ label, icon: Icon, count }) => <div className="metric" key={label}>
        <Icon size={18} aria-hidden="true" /><span>{label}提交</span><strong>{count ?? "—"}{count !== null && <small> 次</small>}</strong>
      </div>)}
    </div>
    <div className="metrics" role="group" aria-label="各科练习进度">
      {progress.map(({ label, icon: Icon, completed, total, pendingCount, pending, error }) => <div className="metric" key={label}>
        <Icon size={18} aria-hidden="true" /><span>{label}进度</span>
        {error ? <span className="metric-status" role="status" title={errorText(error)}>读取失败</span>
          : pending || pendingCount ? <span className="metric-status" role="status">读取中…</span>
          : <strong>{completed}/{total}</strong>}
      </div>)}
    </div>
    <div className="metrics" role="group" aria-label="9988 答案词练习进度">
      {answerWordMetrics.map(({ label, icon: Icon, count, total }) => <div className="metric" key={label}>
        <Icon size={18} aria-hidden="true" /><span>{label}</span>
        {answerWords.error ? <span className="metric-status" role="status" title={errorText(answerWords.error)}>读取失败</span>
          : answerWords.loading ? <span className="metric-status" role="status">读取中…</span>
          : <strong>{total ? `${count}/${total}` : "—"}</strong>}
      </div>)}
    </div>
    */}
    {/* 2026-12-09：每科一张卡片，突出题库覆盖进度并保留累计提交次数。 */}
    <div className="overview-subjects" role="group" aria-label="各科练习进度">
      {progress.map(({ label, icon: Icon, count, completed, total, pendingCount, pending, error }) => (
        <section className="card overview-subject" key={label}>
          <h2><Icon size={18} aria-hidden="true" />{label}</h2>
          <div className="overview-subject-progress">
            {error ? <span className="muted" role="status" title={errorText(error)}>读取失败</span>
              : pending || pendingCount ? <span className="muted" role="status">读取中…</span>
              : total > 0 ? <>
                <div className="overview-subject-count"><span className="muted">已练习</span><strong>{completed} / {total}</strong></div>
                <progress value={completed} max={total} aria-label={`${label}题库练习进度`} />
              </> : <span className="muted">暂无可练习题目</span>}
          </div>
          <p className="overview-submissions">累计提交 <b>{count === null ? "—" : `${count} 次`}</b></p>
          {label === "口语" && speakingSessions.data && !feedback.isLoading && <small className="muted">
            {feedback.error ? "口语报告读取失败" : <>各话题最近作答 · 进行中 {feedback.entries.filter((e) => e.sessionStatus === "进行中").length}
              <br />报告有效 {feedback.entries.filter((e) => e.reportStatus === "报告有效").length}
              {" · "}过期 {feedback.entries.filter((e) => e.reportStatus === "报告过期").length}</>}
          </small>}
        </section>
      ))}
    </div>
    {/* 2026-12-09：将 9988 的四项指标放进同一区块，便于并排查看覆盖和正确答案。 */}
    <section className="card overview-answer-words" aria-labelledby="overview-answer-words-title">
      <h2 id="overview-answer-words-title">9988 答案词</h2>
      {answerWords.error ? <p className="muted" role="status" title={errorText(answerWords.error)}>读取失败</p>
        : answerWords.loading ? <p className="muted" role="status">读取中…</p>
        // 2026-12-20：未提供 9988 资料时指明绑定入口，缺少汇总时仍展示已有单元进度。
        : answerWords.missing ? <p className="muted" role="status">暂无答案词资料，可在设置 → 资源目录中配置。</p>
        : <div className="overview-answer-word-groups">
          {answerWordMetrics.map(({ label, items }) => <section key={label}>
            <h3>{label}</h3>
            <dl>{items.map(({ label: itemLabel, count, total }) => <div key={itemLabel}>
              <dt>{itemLabel}</dt><dd>{total ? `${count} / ${total}` : "—"}</dd>
            </div>)}</dl>
          </section>)}
        </div>}
    </section>
    {/* <LearningActivity submittedDates={[
      ...records.map((record) => record.submittedAt),
      ...speaking.map((record) => record.updatedAt),
      ...writing.map((record) => record.submittedAt),
    ]} /> */}
    <LearningActivity submittedDates={submittedDates} />
    {/* 2026-11-29：删除空的练习经验块，学习成就直接接在学习活动之后。 */}
    <Achievements reveal={search.get("section") === "achievements"} />
  </div>;
}
