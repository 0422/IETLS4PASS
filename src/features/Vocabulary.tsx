// 2026-11-19：接入上游词表，以间隔复习生成到期队列并保存本机单词状态。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookText, RefreshCw, Volume2 } from "lucide-react";
// 2026-11-20：复习与分页浏览复用同一份已应用本机编辑的词表。
// 2026-11-23：订阅后台删除队列，离开词汇页时提前提交剩余写入。
// import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
// 2026-12-03：有效词表的查询和即时删除状态移入共享 Hook。
// import { useEffect, useState } from "react";
// 2026-12-19：仅手动认领的旧学习状态可进入本库。
import { useEffect, useMemo, useState } from "react";
// 2026-12-01：听力真题生词作为下拉框中的可选项，并由查询参数直接定位。
// import { useSearchParams } from "react-router-dom";
// 2026-12-03：从当前词表进入打字配置。
import { Link, useSearchParams } from "react-router-dom";
import type { WordProgress } from "../domain/types";
// import { vocabularyEntries, vocabularyListIds } from "../domain/vocabulary";
// 2026-12-03：页面使用共享 Hook 返回的有效词条。
import { vocabularyListIds } from "../domain/vocabulary";
import type { VocabularyEdit, VocabularyListId } from "../domain/vocabulary";
// import { listeningVocabularyWords } from "../domain/listeningVocabulary";
// import { readWordList } from "../services/banks";
// 2026-11-19：阅读生词与原词表共用轮内学习和到期复习。
import { desktop, desktopAvailable, documentsKey, downloadFile, errorText } from "../services/desktop";
import { claimListeningState, listeningStateId, listeningVocabularyStorageKey, normalizeWord, readLegacyListeningVocabulary } from "../domain/listeningVocabulary";
import { trackWorkspaceWrite } from "../services/workspaceWrites";
import { useWorkspace } from "../components/WorkspaceGuard";
// 2026-11-23：删除和编辑保存共用本地查询缓存的更新逻辑。
// import { applyVocabularyEdits, vocabularyEditsKey, vocabularyRemovals } from "../services/vocabularyRemovals";
// import type { ReadingWord } from "./reading/ReadingDictionary";
// import { useListeningVocabulary } from "./useListeningVocabulary";
// 2026-12-03：编辑和离页刷盘继续保留在词汇页。
import { applyVocabularyEdits, vocabularyRemovals } from "../services/vocabularyRemovals";
// import { useVocabularyEntries } from "./useVocabularyEntries";
// 2026-12-03：下拉选项与打字训练共用词表登记和名称。
import { useVocabularyEntries, vocabularyListLabels } from "./useVocabularyEntries";
import { VocabularyBrowser } from "./VocabularyBrowser";
// 2026-12-21：提取复习计算，错词必须先独立拼写，普通词卡保留翻面学习。
import { reviewWord, spellingHint, spellingMatches, type ReviewChoice } from "../domain/vocabularyReview";
import type { VocabularyEntry } from "../domain/vocabulary";
import { typingDifference } from "../domain/typingDifference";
import type { Document } from "../services/desktop";

/* 2026-12-21：复习间隔和错词校验统一由 vocabularyReview 计算，旧算法保留供核对。
const grades = { wrong: 0, hard: 3, good: 4, easy: 5 } as const;
type Grade = keyof typeof grades;
// 2026-11-19：词汇练习使用 IELTS 核心词表和阅读生词。
type Round = { progress: WordProgress; count: number; verification: boolean; due: number };

function schedule(previous: WordProgress | undefined, grade: Grade): WordProgress {
  const now = new Date();
  const quality = grades[grade];
  const firstEase = { wrong: 2.5, hard: 1.8, good: 2.5, easy: 2.8 }[grade];
  const initial = previous?.easeFactor ?? firstEase;
  const adjust = 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02);
  const easeFactor = Math.min(3, Math.max(1.3, initial + (quality < 3 ? -0.2 : previous ? adjust : 0)));
  const repetitions = quality < 3 ? 0 : (previous?.repetitions ?? 0) + 1;
  const interval = repetitions === 0 ? 1 : repetitions === 1 ? 6 : Math.max(1, Math.round((previous?.interval ?? 1) * easeFactor));
  const next = new Date(now);
  next.setDate(next.getDate() + interval);
  return { easeFactor, repetitions, interval, nextReview: next.toISOString(), lastReviewed: now.toISOString() };
}
*/
type Round = NonNullable<WordProgress["pendingRound"]> & { due: number };

// 2026-12-21：首次作答前不展示目标词，核对后复用打字练习的差异位置和已有复习保存按钮。
function RecallCard({ entry, hint, disabled, onReview }: {
  entry: VocabularyEntry; hint: string; disabled: boolean; onReview: (choice: ReviewChoice) => void;
}) {
  const [answer, setAnswer] = useState("");
  const [recall, setRecall] = useState<WordProgress["lastRecall"]>();
  const diff = recall === "different" && entry.word.length <= 120 ? typingDifference(entry.word, answer) : undefined;
  return <section className="card flashcard" aria-label="错词复习">
    <BookText size={22} />
    <h2>回忆拼写</h2>
    <p>{hint}</p>
    {!recall ? <form className="table-actions" onSubmit={(event) => {
      event.preventDefault();
      if (answer.trim() && !disabled) setRecall(spellingMatches(entry, answer) ? "correct" : "different");
    }}>
      <input lang="en" aria-label="写出目标词" value={answer} maxLength={120} disabled={disabled}
        autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
        onChange={(event) => setAnswer(event.target.value)} />
      <button className="button primary" type="submit" disabled={disabled || !answer.trim()}>核对拼写</button>
      <button type="button" className="text-button" disabled={disabled} onClick={() => setRecall("revealed")}>没想起，查看答案</button>
    </form> : <>
      <p role="status">{recall === "correct" ? "独立拼对了" : recall === "revealed" ? "已查看答案" : "与本词条的可接受拼写不同"}</p>
      {recall !== "revealed" && <p>你的输入 · <span lang="en">{answer}</span></p>}
      <p>目标词 · <strong lang="en">{Array.from(entry.word, (char, i) =>
        diff?.targetMarks.includes(i) ? <mark key={i}>{char}</mark> : char)}</strong></p>
      {entry.example && <p lang="en" className="muted">{entry.example}</p>}
      <div className="flashcard-actions">
        {recall === "correct" ? ([["hard", "困难"], ["good", "一般"], ["easy", "简单"]] as const).map(([grade, label]) =>
          <button className="button secondary" key={grade} type="button" disabled={disabled}
            onClick={() => onReview({ grade, recall })}>{label}</button>)
          : <button className="button primary" type="button" disabled={disabled}
              onClick={() => onReview({ grade: "wrong", recall })}>保存并明天再练</button>}
      </div>
    </>}
  </section>;
}

export function Vocabulary() {
  // 2026-11-20：进入时浏览词表，复习由工具栏开启。
  // 2026-12-01：支持 ?list=listening 直接打开听力真题生词。
  const [params, setParams] = useSearchParams();
  const requested = params.get("list");
  // 2026-12-01：词表直接由地址参数决定，侧栏或链接切换时自动同步。
  const list = vocabularyListIds.find((id) => id === requested) ?? "ielts_core";
  // const [reviewing, setReviewing] = useState(false);
  // 2026-12-20：从总览进入时仅复习到期词，返回词表恢复原有新词和复习混排。
  const scheduledOnly = params.get("review") === "due" && requested === list;
  const [reviewing, setReviewing] = useState(scheduledOnly);
  const [editing, setEditing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  // 2026-12-21：恢复未完成的新词练习，只有轮内间隔由本次页面管理。
  // const [rounds, setRounds] = useState<Record<string, Round>>({});
  const [turnsDue, setTurnsDue] = useState<Record<string, number>>({});
  const [turn, setTurn] = useState(0);
  const [spelling, setSpelling] = useState(false);
  const [typed, setTyped] = useState("");
  const [mistakes, setMistakes] = useState(0);
  const [feedback, setFeedback] = useState("");
  const cache = useQueryClient();
  /* 2026-11-19：静态词汇资源只加载 IELTS 核心词表。
  // 2026-11-20：538 考点词按独立标识缓存，和核心词表共享浏览与复习逻辑。
  // 2026-12-01：听力真题生词来自本机听力记录，由独立查询维护。
  const words = useQuery({ queryKey: ["words", list], queryFn: () => list === "reading" || list === "listening" ? [] : readWordList(list),
    enabled: list !== "reading" && list !== "listening", staleTime: Infinity });
  const reading = useQuery({ queryKey: documentsKey("reading-words"), queryFn: () => desktop.documents<ReadingWord>("reading-words"), enabled: desktopAvailable() && list === "reading" });
  const listening = useListeningVocabulary(list === "listening");
  // 2026-11-20：保留阅读生词按单词归并的取值顺序。
  const readingWords = useMemo(() => [...new Map((reading.data ?? []).map(({ value }) => [value.word, value])).values()], [reading.data]);
  // 2026-12-01：听力真题生词在词表下拉框中和静态词表共用浏览、编辑和删除流程。
  const listeningWords = useMemo(() => listeningVocabularyWords({ words: listening.words }), [listening.words]);
  // 2026-11-23：词表读取与后台删除写入使用同一个查询键。
  const editsKey = vocabularyEditsKey;
  const edits = useQuery({ queryKey: editsKey, queryFn: () => desktop.documents<VocabularyEdit>("vocabulary-edits"), enabled: desktopAvailable() });
  const pendingRemovals = useSyncExternalStore(vocabularyRemovals.subscribe, vocabularyRemovals.pending);
  */
  // 2026-12-03：词表读取与打字练习共享，保留现有听力刷新入口。
  // const { available, listening, loading, error: listError, editsReady, editsError } = useVocabularyEntries(list);
  // 2026-12-03：写作动态词表提供本地刷新入口。
  const { available, listening, writing, loading, error: listError, editsReady, editsError } = useVocabularyEntries(list);
  // 2026-12-19：只在词表页读取隔离旧数据。明确选择同名词，保留旧键原文，认领操作可重复检查。
  const workspace = useWorkspace();
  const [legacyKey, setLegacyKey] = useState("");
  const legacy = useMemo(() => list === "listening" ? readLegacyListeningVocabulary().words : [], [list]);
  const current = new Set(available.map((entry) => entry.id));
  const claimed = new Set(listening.states.map(({ key }) => key));
  const claimable = new Map(legacy.map((item) => [normalizeWord(item.word), item]));
  const matches = legacy.length ? listening.words.filter(({ word, key }) =>
    current.has(`listening:${word}`) && !claimed.has(key) && claimable.has(key)) : [];
  const claim = useMutation({
    mutationFn: async (key: string) => {
      const source = claimable.get(key);
      if (!source || !matches.some((word) => word.key === key)) return;
      const states = claimListeningState(listening.states, source);
      await desktop.put("settings", listeningStateId, states, null, { generation: workspace.generation });
    },
    onSuccess: async () => {
      setLegacyKey("");
      await cache.invalidateQueries({ queryKey: documentsKey("settings") });
    },
  });
  useEffect(() => () => { void vocabularyRemovals.flush(cache); }, [cache]);
  const update = useMutation({
    mutationFn: ({ id, value }: { id: string; value: VocabularyEdit }) => desktop.put("vocabulary-edits", id, value),
    // 2026-11-23：保存编辑时直接更新已变更的词条，避免全量重读。
    onSuccess: (_, { id, value }) => applyVocabularyEdits(cache, new Map([[id, value]])),
  });
  const progress = useQuery({
    queryKey: documentsKey("vocabulary"), queryFn: () => desktop.documents<WordProgress>("vocabulary"), enabled: desktopAvailable(),
  });
  const entries = new Map((progress.data ?? []).map((item) => [item.id, item.value]));
  // 2026-12-21：只从已落库的进度重建轮内状态，恢复时优先处理未完成的词。
  const rounds = useMemo(() => {
    const pending: Record<string, Round> = {};
    for (const { id, value } of progress.data ?? []) {
      if (value.pendingRound) pending[id] = { ...value.pendingRound, due: turnsDue[id] ?? 0 };
    }
    return pending;
  }, [progress.data, turnsDue]);
  const next = (value: string) => entries.get(value)?.nextReview ?? "";
  /* 2026-11-20：当前词表和复习队列同时应用改动，复习标识仍为原拼写。
  // 2026-11-23：先计算已保存的词表，再共享即时隐藏结果给列表、分页、复习和导出。
  // 2026-12-01：听力真题生词使用本机提取结果作为词表来源。
  const savedEntries = useMemo(() => vocabularyEntries(list,
    list === "reading" ? readingWords : list === "listening" ? listeningWords : words.data ?? [], edits.data ?? []),
    [list, readingWords, listeningWords, words.data, edits.data]);
  const available = useMemo(() => pendingRemovals.size
    ? savedEntries.filter(({ id }) => !pendingRemovals.has(id)) : savedEntries, [savedEntries, pendingRemovals]);
  */
  // const due = available.filter((item) => rounds[item.id] || !next(item.id) || Date.parse(next(item.id)) <= Date.now());
  const now = Date.now();
  const due = available.filter(({ id }) => rounds[id] || (!scheduledOnly && !next(id)) || Date.parse(next(id)) <= now);
  // 2026-11-19：尚未进入轮内复习的词从普通队列取。
  const word = due.find((item) => (rounds[item.id]?.due ?? Infinity) <= turn)
    ?? due.find((item) => !rounds[item.id]) ?? [...due].sort((a, b) => rounds[a.id].due - rounds[b.id].due)[0];
  const phase = word ? rounds[word.id] : undefined;
  const hint = reviewing && word ? spellingHint(word, list) : undefined;
  function resetCard() {
    setRevealed(false);
    setSpelling(false);
    setTyped("");
    setMistakes(0);
    setFeedback("");
  }
  const store = useMutation({
    /* 2026-12-21：仅保留一处间隔和进度算法，拼写错误优先于主观难度。
    mutationFn: async (choice: Grade) => {
      if (!word) return undefined;
      // 2026-11-20：改拼写后继续写入原条目的复习进度。
      const key = word.id;
      const previous = entries.get(key);
      const grade = choice === "wrong" ? "wrong" : mistakes >= 2 ? "hard" : choice === "easy" && mistakes ? "good" : choice;
      const learning = rounds[key];
      let nextRound: Round | undefined;
      let base = previous;
      const repeatAfter = () => turn + 1 + 3 + Math.floor(Math.random() * 6);
      if (!previous && !learning && (grade === "hard" || grade === "good")) {
        nextRound = { progress: { ...schedule(undefined, grade), repetitions: 0, interval: 1 }, count: 1, verification: false, due: repeatAfter() };
      } else if (learning) {
        const adjustment = grade === "easy" ? 0.15 : grade === "good" ? 0.05 : -0.1;
        base = { ...learning.progress, easeFactor: Math.max(1.3, Math.min(3, learning.progress.easeFactor + adjustment)) };
        if (learning.verification && grade !== "easy") nextRound = { progress: base, count: 1, verification: false, due: repeatAfter() };
        else if (!learning.verification && grade === "easy") nextRound = {
          progress: base, count: 0, verification: true, due: turn + 21 + Math.floor(Math.random() * 11),
        };
        else if (!learning.verification && learning.count + 1 < 12) nextRound = {
          progress: base, count: learning.count + 1, verification: false, due: repeatAfter(),
        };
      }
      // 2026-12-21：每次确认都保存，答错重置连续次数时保留累计次数。
      // if (!nextRound) await desktop.put("vocabulary", key, schedule(base, grade));
      const lastReviewed = new Date().toISOString();
      const value: WordProgress = {
        ...(nextRound ? nextRound.progress : schedule(base, grade)),
        lastReviewed,
        reviewCount: (previous?.reviewCount ?? (previous?.lastReviewed ? Math.max(1, previous.repetitions) : 0)) + 1,
        countIsMinimum: Boolean(previous && (previous.countIsMinimum || previous.reviewCount == null)),
        pendingRound: nextRound ? { count: nextRound.count, verification: nextRound.verification } : undefined,
      };
      if (nextRound) value.nextReview = lastReviewed;
      await desktop.put("vocabulary", key, value);
      return { key, nextRound };
    },
    */
    mutationFn: async (choice: ReviewChoice) => {
      if (!word || !progress.isSuccess) return;
      const key = word.id;
      const { value, due } = reviewWord(entries.get(key), choice, turn, choice.recall ? 0 : mistakes);
      await desktop.put("vocabulary", key, value);
      return { key, value, due };
    },
    onSuccess: async (outcome) => {
      if (outcome) {
        // 2026-12-21：先回填已确认的进度，避免延迟刷新时把上一张卡当作新题。
        const queryKey = documentsKey("vocabulary");
        await cache.cancelQueries({ queryKey });
        cache.setQueryData<Document<WordProgress>[]>(queryKey, (rows) => [
          ...(rows ?? []).filter(({ id }) => id !== outcome.key),
          { collection: "vocabulary", id: outcome.key, value: outcome.value },
        ]);
        // 2026-12-21：轮内只保留下一张卡的次序，避免用旧缓存覆盖复习状态。
        // setRounds((current) => {
        setTurnsDue((current) => {
          const next = { ...current };
          // if (outcome.nextRound) next[outcome.key] = outcome.nextRound;
          if (outcome.due != null) next[outcome.key] = outcome.due;
          else delete next[outcome.key];
          return next;
        });
        setTurn((count) => count + 1);
      }
      resetCard();
      // 2026-12-21：所有轮次均有已保存的状态。
      // if (!outcome?.nextRound) await cache.invalidateQueries({ queryKey: documentsKey("vocabulary") });
      await cache.invalidateQueries({ queryKey: documentsKey("vocabulary") });
    },
  });
  // 2026-12-01：词表随地址切换时退出复习和编辑，避免沿用上一张词表的卡片。
  useEffect(() => {
    // setReviewing(false);
    setReviewing(scheduledOnly);
    setEditing(false);
    update.reset();
    resetCard();
  // }, [list]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, scheduledOnly]);
  const canSpeak = "speechSynthesis" in window;
  // 2026-11-20：初次读取编辑记录时等待，避免先显示已删除的词。
  // 2026-12-01：听力真题生词已有本机结果时立即展示，后台继续整理新记录。
  // const loading = words.isLoading || reading.isLoading || edits.isLoading
  //   || (list === "listening" && listening.isLoading && !listening.words.length);
  // const error = words.error || reading.error || listening.error || edits.error || progress.error || store.error || update.error;
  // 2026-12-03：将共用词表的读取故障合并到原有错误提示。
  const error = listError || progress.error || store.error || update.error;
  // 2026-11-20：词汇页占满正文，工具栏下按实际剩余高度布局。
  return <div className="vocabulary-page">
    {/* 2026-11-19：移除词汇模块页头，直接显示词表选择。 */}
    {/* 2026-11-20：直接用下拉框选择词表，复习和导出放在同一行。 */}
    <div className="filter-bar vocabulary-toolbar"><select aria-label="词表" value={list} onChange={(event) => {
      // 2026-11-23：切换词表时提交当前累计的删除请求，切换本身不等待数据库。
      void vocabularyRemovals.flush(cache);
      const next = event.target.value as VocabularyListId;
      setParams(next === "ielts_core" ? {} : { list: next }, { replace: true });
      setReviewing(false);
      update.reset();
      resetCard();
    }} disabled={editing || update.isPending || store.isPending}>
      {/* <option value="ielts_core">IELTS 核心词表</option> */}
      {/* 2026-11-20：加入总表与七份详解整理的考点词。 */}
      {/* <option value="ielts_538">538 考点词</option> */}
      {/* 2026-11-20：两份相同的 AWL 资料合为一个选项。 */}
      {/* <option value="awl">AWL 学术词汇表</option> */}
      {/* 2026-11-19：词表选项限定为雅思学习资料。 */}
      {/* <option value="reading">阅读生词</option> */}
      {/* 2026-12-01：从听力做题记录和标注中整理的真题生词。 */}
      {/* <option value="listening">听力真题生词</option> */}
      {/* 2026-12-03：两个写作词表沿用既有学习和复习流程。 */}
      {vocabularyListIds.map((id) => <option value={id} key={id}>{vocabularyListLabels[id]}</option>)}
    </select>
      {/* 2026-11-20：分别标明待复习词数和当前词表总数。 */}
      {/* <span>待复习 {due.length} · 共 {available.length} 词</span> */}
      <span>{scheduledOnly ? "已到期" : "待复习"} {due.length} · 共 {available.length} 词</span>
      <div className="table-actions">
        {list === "reading" && <button type="button" className="button secondary" disabled={loading || !available.length} onClick={() =>
          downloadFile("ietls4pass-reading-words.txt", available.map((item) => `${item.word}\t${item.meaning}\t${item.title ?? ""}`).join("\n"), "text/plain;charset=utf-8")
        }>导出阅读生词</button>}
        {/* 2026-12-20：另提供显式的含出处导出，保留原三列文本导出。 */}
        {list === "reading" && <button type="button" className="button secondary" disabled={loading || !available.length} onClick={() =>
          downloadFile("ietls4pass-reading-sources.json", JSON.stringify(available.map(({ id, word, meaning, readingSources }) =>
            ({ id, word, meaning, sources: readingSources })), null, 2), "application/json;charset=utf-8")
        }>导出含出处 JSON</button>}
        {list === "listening" && <>
          <span className="muted">{listening.refreshedAt ? `上次刷新 ${new Date(listening.refreshedAt).toLocaleString("zh-CN")}` : "尚未刷新"}</span>
          <button type="button" className="button secondary" disabled={listening.isLoading} onClick={() => listening.refresh()}>
            <RefreshCw size={16} aria-hidden="true" />刷新词表
          </button>
        </>}
        {/* 2026-12-03：写作词表刷新只重新读取本机收录、高亮和已有批改。 */}
        {(list === "writing_words" || list === "writing_errors") && <>
          <span className="muted">{writing.refreshedAt ? `上次整理 ${new Date(writing.refreshedAt).toLocaleString("zh-CN")}` : "尚未整理"}</span>
          <button type="button" className="button secondary" disabled={writing.loading} onClick={() => void writing.refresh()}>
            <RefreshCw size={16} aria-hidden="true" />刷新词表
          </button>
        </>}
        {/* 2026-12-03：用当前有效词表打开打字配置。 */}
        {!editing && !reviewing && desktopAvailable() && !loading && !listError && available.length > 0 &&
          <Link className="button secondary" to={`/typing?list=${list}`}>用此词表练打字</Link>}
        {/* <button type="button" className="button primary" disabled={editing || update.isPending || store.isPending || (!reviewing && (loading || progress.isLoading || !due.length || Boolean(edits.error)))} */}
        {/* 2026-12-03：继续沿用原复习按钮的可用条件。 */}
        <button type="button" className="button primary" disabled={editing || update.isPending || store.isPending || (!reviewing && (loading || progress.isLoading || !due.length || Boolean(editsError)))}
          /* onClick={() => { resetCard(); setReviewing(!reviewing); }}>{reviewing ? "返回词表" : "开始复习"}</button> */
          onClick={() => {
            if (scheduledOnly) setParams({ list }, { replace: true });
            resetCard();
            setReviewing(!reviewing);
          }}>{reviewing ? "返回词表" : "开始复习"}</button>
      </div>
    </div>
    {legacy.length > 0 && !reviewing && <details className="notice">
      <summary>本机旧听力词表共 {legacy.length} 条，未自动并入本工作区</summary>
      <div className="table-actions">
        <button type="button" className="button secondary" onClick={() => {
          const raw = localStorage.getItem(listeningVocabularyStorageKey);
          if (raw) downloadFile("listening-vocabulary-legacy.json", raw, "application/json");
        }}>导出旧词表</button>
        {matches.length > 0 && <>
          <select aria-label="选择本工作区已有的同名词" value={legacyKey} onChange={(event) => setLegacyKey(event.target.value)}>
            <option value="">选择同名词</option>
            {matches.map(({ key, word }) => <option key={key} value={key}>{word}</option>)}
          </select>
          <button type="button" className="button secondary" disabled={!legacyKey || claim.isPending}
            onClick={async () => {
              if (await workspace.confirm(`将 ${legacyKey} 的旧累计次数、掌握状态和练习次数导入当前工作区？不会带入旧错答或上下文。`, "确认认领")) {
                void trackWorkspaceWrite(claim.mutateAsync(legacyKey)).catch(() => {});
              }
            }}>认领学习状态</button>
        </>}
        {claim.error && <span role="alert">{errorText(claim.error)}</span>}
        {claim.isSuccess && <span role="status">已导入所选词的学习状态，旧词表仍保留。</span>}
      </div>
    </details>}
    {!desktopAvailable() && <p className="notice">词表修改和复习进度需在桌面应用中保存。</p>}
    {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
    {/* 2026-11-20：词表区域在工具栏和提示下伸展，切换复习时仍保留分页。 */}
    <div className="vocabulary-browser-slot" hidden={reviewing}>
      {/* 2026-11-23：独立的删除队列不占用词条编辑的保存状态。 */}
      {loading ? <p className="card">正在读取词表…</p> : <VocabularyBrowser key={list} entries={available}
        /* editable={edits.isSuccess && desktopAvailable()} saving={update.isPending} */
        editable={editsReady && desktopAvailable()} saving={update.isPending}
        onUpdate={(id, value) => update.mutateAsync({ id, value })}
        onRemove={(id) => vocabularyRemovals.enqueue(cache, id)}
        onEditingChange={(active) => { update.reset(); setEditing(active); }} />}
    </div>
    {/* 2026-11-20：保留背词卡片与拼写训练，进入复习后显示。 */}
    {/* 2026-12-21：有可用提示的听力和写作错词先遮词复测，普通词和没有线索的词仍可查看。 */}
    {/* {reviewing && (word ? <section className="card flashcard"> */}
    {reviewing && (word && hint ? <RecallCard key={JSON.stringify([word.id, word.word, turn])}
      entry={word} hint={hint} disabled={!desktopAvailable() || !progress.isSuccess || store.isPending}
      onReview={(choice) => void trackWorkspaceWrite(store.mutateAsync(choice)).catch(() => {})} />
      : word ? <section className="card flashcard">
      <BookText size={22} />
      <h2 lang={spelling ? "zh" : "en"}>{spelling ? "拼写练习" : word.word}</h2><p className="muted">{spelling ? "" : word.phonetic}</p>
      {phase && <p className="muted">{phase.verification ? "轮内复习 · 简单词验证" : `轮内复习 · 第 ${phase.count} 次`}</p>}
      {canSpeak && !spelling && <button className="text-button" type="button" onClick={() => {
        const speech = new SpeechSynthesisUtterance(word.word); speech.lang = "en-GB"; window.speechSynthesis.speak(speech);
      }}><Volume2 size={17} />朗读</button>}
      {revealed ? <><p>{word.meaning}</p>{!spelling && <p lang="en" className="muted">{word.example}</p>}
        {spelling ? <form className="table-actions" onSubmit={(event) => {
          event.preventDefault();
          // 2026-12-21：翻卡后练习也识别词条明确给出的其他正确拼法。
          // const correct = typed.trim().toLowerCase() === word.word.trim().toLowerCase();
          const correct = spellingMatches(word, typed);
          if (!correct) setMistakes((value) => value + 1);
          setFeedback(correct ? "拼写正确" : "拼写需要再试");
        }}><input value={typed} onChange={(event) => setTyped(event.target.value)} aria-label="输入单词拼写" />
          {/* 2026-12-21：空答案不误记一次拼错。 */}
          {/* <button className="button secondary" type="submit">核对拼写</button><span role="status">{feedback}</span> */}
          <button className="button secondary" type="submit" disabled={!typed.trim()}>核对拼写</button><span role="status">{feedback}</span>
          <button type="button" className="text-button" onClick={() => setSpelling(false)}>显示单词</button></form>
          : <button type="button" className="text-button" onClick={() => setSpelling(true)}>试着拼写</button>}
        <div className="flashcard-actions">
          {([["wrong", "没想起"], ["hard", "困难"], ["good", "一般"], ["easy", "简单"]] as const).map(([grade, label]) =>
            // 2026-12-21：等待本次复习写入，未读取到的历史进度不能当成新词覆盖。
            // <button key={grade} className="button secondary" type="button" disabled={!desktopAvailable() || store.isPending} onClick={() => store.mutate(grade)}>{label}</button>)}
            <button key={grade} className="button secondary" type="button" disabled={!desktopAvailable() || !progress.isSuccess || store.isPending}
              onClick={() => void trackWorkspaceWrite(store.mutateAsync({ grade })).catch(() => {})}>{label}</button>)}
        </div></> : <button type="button" className="button primary" onClick={() => setRevealed(true)}>显示词义</button>}
    </section> : <p className="card">{loading || progress.isLoading ? "正在读取词表…" : "当前词表没有待复习的词。"}</p>)}
  </div>;
}
