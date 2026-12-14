// 2026-11-23：总览展示四科已提交次数、学习活动和题库完成进度。
import { useQuery } from "@tanstack/react-query";
// 2026-11-27：学习成就随总览展示，并从旧链接读取展开状态。
// import { BookOpen, CheckCheck, CircleCheck, Headphones, Layers, Mic, NotebookPen, Tags } from "lucide-react";
// 2026-12-09：每科保留一个图标，9988 答案词用分组标题区分统计口径。
import { BookOpen, Headphones, Mic, NotebookPen } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { listeningRows, type ListeningDocument } from "../domain/listening";
import { mergeSpeakingTopics, speakingTopicId } from "../domain/speaking";
// 2026-11-29：总览复用口语和写作的正式提交条件。
import { isSubmittedSpeakingSession } from "../domain/speakingPractice";
import type { SpeakingSession } from "../domain/speakingPractice";
// import { writingQuestionKey } from "../domain/writing";
import { MAIN_BANK, importedEntries, readingRecordsFor, useBankIndex, useCustomBanks, useSelectedReadingBank } from "../services/banks";
import { desktop, desktopAvailable, documentsKey, errorText, recordsKey } from "../services/desktop";
import { useFolderBankSync } from "../services/folderBanks";
// import { useWritingCatalog, useWritingSubmissions } from "../services/writingBank";
// 2026-12-10：写作进度沿用按题库区分同号题的索引。
import { indexWritingQuestions, useWritingCatalog, useWritingSubmissions } from "../services/writingBank";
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

export function Overview() {
  // 2026-11-27：保留旧成就及统计链接可直接定位的行为。
  const [search] = useSearchParams();
  const enabled = desktopAvailable();
  const cambridgeBooks = useShowCambridgeBooks5To9();
  const showBooks5To9 = cambridgeBooks.data ?? true;
  const history = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled });
  const listeningCatalog = useQuery({ queryKey: documentsKey("listening"), queryFn: () => desktop.documents<ListeningDocument>("listening"), enabled });
  const speakingSessions = useQuery({ queryKey: documentsKey("speaking-sessions"), queryFn: () => desktop.documents<SpeakingSession>("speaking-sessions"), enabled });
  const writingSubmissions = useWritingSubmissions();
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
  const records = history.data ?? [];
  const listening = records.filter((record) => record.kind === "listening");
  const reading = records.filter((record) => record.kind === "reading");
  const speaking = (speakingSessions.data ?? []).map(({ value }) => value)
    .filter(isSubmittedSpeakingSession);
  const writing = (writingSubmissions.data ?? []).map(({ value }) => value);

  // 2026-11-23：按可作答题库去重，换来源后仍匹配同一个剑雅 Section。
  const listeningByExam = new Set(listening.map((record) => record.examId));
  const listeningBySource = new Set(listening.map((record) => JSON.stringify([record.bankId, record.examId])));
  const listeningItems = new Set<string>();
  const completedListening = new Set<string>();
  for (const row of listeningRows(listeningCatalog.data ?? [])) {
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
  const speakingItems = allSpeakingItems.filter((topic) => isVisibleCambridgeBook(topic.book, showBooks5To9));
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
        </section>
      ))}
    </div>
    {/* 2026-12-09：将 9988 的四项指标放进同一区块，便于并排查看覆盖和正确答案。 */}
    <section className="card overview-answer-words" aria-labelledby="overview-answer-words-title">
      <h2 id="overview-answer-words-title">9988 答案词</h2>
      {answerWords.error ? <p className="muted" role="status" title={errorText(answerWords.error)}>读取失败</p>
        : answerWords.loading ? <p className="muted" role="status">读取中…</p>
        : <div className="overview-answer-word-groups">
          {answerWordMetrics.map(({ label, items }) => <section key={label}>
            <h3>{label}</h3>
            <dl>{items.map(({ label: itemLabel, count, total }) => <div key={itemLabel}>
              <dt>{itemLabel}</dt><dd>{total ? `${count} / ${total}` : "—"}</dd>
            </div>)}</dl>
          </section>)}
        </div>}
    </section>
    <LearningActivity submittedDates={[
      ...records.map((record) => record.submittedAt),
      ...speaking.map((record) => record.updatedAt),
      ...writing.map((record) => record.submittedAt),
    ]} />
    {/* 2026-11-29：删除空的练习经验块，学习成就直接接在学习活动之后。 */}
    <Achievements reveal={search.get("section") === "achievements"} />
  </div>;
}
