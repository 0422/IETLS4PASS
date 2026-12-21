// 2026-12-03：打字大厅连接有效词表、本机轮次、按模式统计和错词复练。
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-12-19：只等当前打字记录落盘和刷新缓存，重试继续使用同一份轮次快照。
import { trackWorkspaceWrite } from "../services/workspaceWrites";
import { useWorkspaceDraft } from "../components/WorkspaceGuard";
// 2026-12-03：主操作和记录入口沿用应用的线性图标。
// import { ArrowRight, ClipboardList, History } from "lucide-react";
// 2026-12-08：题面用扬声器按钮播放当前词。
import { ArrowRight, ClipboardList, History, Volume2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { dateText } from "../domain/records";
import { advanceTypingTurn, hintTypingTurn, mergeTypingWords, prepareTypingWords, startTypingSession, submitTypingTurn,
  typingReview, typingStats, type TypingConfig, type TypingDismissal, type TypingMode, type TypingReview,
  type TypingSession, type TypingSource, type TypingWord } from "../domain/typing";
import { typingText, type TypingError } from "../domain/typingDifference";
import { vocabularyListIds, type VocabularyListId } from "../domain/vocabulary";
// 2026-12-03：写作练习来源由词汇中心提供有效词条。
import { writingVocabularyLists } from "../domain/writingVocabulary";
import { desktop, desktopAvailable, documentsKey, errorText, type Collection, type Document } from "../services/desktop";
import { useVocabularyEntries, vocabularyListLabels } from "./useVocabularyEntries";

const sourceLabels: Record<TypingSource, string> = {
  "writing-word": "写作收录词汇", "writing-error": "写作拼写错词", vocabulary: "词汇表", "typing-error": "打字易错词",
};
const modeLabels: Record<TypingMode, string> = { copy: "看词跟打", meaning: "看义拼写" };
const orderLabels: Record<TypingConfig["order"], string> = { random: "随机", errors: "错词优先", new: "未练习优先", recent: "最近收录优先" };
const errorLabels: Record<TypingError, string> = {
  omission: "字母遗漏", replacement: "字母替换", extra: "多余字母", duplicate: "字母重复", transpose: "字母顺序颠倒", other: "其他字符差异",
};
const initialConfig: TypingConfig = {
  source: "writing-word", mode: "copy", listId: "ielts_core", count: 20, order: "random", repeatErrors: true, recordSpeed: false,
};
const typingWriteKey = ["typing-practice-write"];
type TypingWrite = { collection: "typing-sessions"; value: TypingSession } | { collection: "typing-dismissals"; value: TypingDismissal };
type View = "home" | "exercise" | "result" | "history" | "review";

// 2026-12-03：保留旧轮次配置中的来源值，并在出题时定位当前词表。
function sourceVocabularyList(config: TypingConfig): VocabularyListId | undefined {
  if (config.source === "writing-word" || config.source === "writing-error") return writingVocabularyLists[config.source];
  if (config.source === "vocabulary") return vocabularyListIds.find((id) => id === config.listId);
}

function useTypingDocuments<T>(collection: Collection) {
  return useQuery({ queryKey: documentsKey(collection), queryFn: () => desktop.documents<T>(collection), enabled: desktopAvailable() });
}

function ModeSelect({ value, onChange }: { value: TypingMode; onChange: (mode: TypingMode) => void }) {
  return <label>训练模式<select value={value} onChange={(event) => onChange(event.target.value as TypingMode)}>
    <option value="copy">看词跟打</option><option value="meaning">看义拼写</option>
  </select></label>;
}

function Summary({ sessions }: { sessions: TypingSession[] }) {
  const stats = typingStats(sessions);
  const percent = (value: number, total: number) => total ? `${(100 * value / total).toFixed(1)}%` : "—";
  return <dl className="typing-metrics">
    <div><dt>首答正确率</dt><dd>{percent(stats.correct, stats.answered)}{stats.answered > 0 && ` · ${stats.correct}/${stats.answered}`}</dd></div>
    <div><dt>字符准确率</dt><dd>{percent(stats.length - stats.distance, stats.length)}</dd></div>
    <div><dt>错误次数</dt><dd>{stats.errors}</dd></div>
    <div><dt>最长连续首答正确</dt><dd>{stats.longest}</dd></div>
    <div><dt>跳过</dt><dd>{stats.skipped}</dd></div>
    {stats.mismatches > 0 && <div><dt>目标词不匹配</dt><dd>{stats.mismatches}</dd></div>}
    {stats.hinted > 0 && <div><dt>提示后答对</dt><dd>{stats.hintedCorrect}/{stats.hinted}</dd></div>}
    <div><dt>回练答对</dt><dd>{stats.repeatCorrect}/{stats.repeats}</dd></div>
    {stats.repeatHinted > 0 && <div><dt>提示后回练答对</dt><dd>{stats.repeatHintedCorrect}/{stats.repeatHinted}</dd></div>}
    {sessions.some((session) => session.config.recordSpeed) && <div><dt>字符/分钟</dt>
      <dd>{stats.speedMs ? Math.round(stats.speedChars * 60_000 / stats.speedMs) : "—"}</dd></div>}
  </dl>;
}

function markedText(value: string, indices: number[]) {
  return Array.from(value, (char, index) => indices.includes(index) ? <mark key={index}>{char}</mark> : char);
}

function maskedContext(value: string, word: TypingWord) {
  // 2026-12-03：语境保留目标位置，遮住已知词形，避免看义题直接显示答案。
  const forms = [word.target, ...(word.acceptedSpellings ?? []), ...word.origins.map((origin) => origin.wrong ?? "")].filter(Boolean)
    .sort((a, b) => b.length - a.length).map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return value.replace(new RegExp(`(?<![\\p{L}])(?:${forms.join("|")})(?![\\p{L}])`, "giu"), "____");
}

function Exercise({ session, busy, onUpdate, onHome }: {
  session: TypingSession; busy: boolean; onUpdate: (value: TypingSession) => void; onHome: () => void;
}) {
  const turn = session.turns[session.cursor];
  const word = session.words[turn.wordIndex];
  const attempt = turn.attempts[0];
  const [typed, setTyped] = useState("");
  // 2026-12-08：跟踪真实输入光标，让退格和方向键也能在字槽上反馈。
  const [caret, setCaret] = useState(0);
  const started = useRef<number>();
  const backspaces = useRef(0);
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const context = word.context || word.origins.find((origin) => origin.context)?.context;
  const baseNumber = session.turns.slice(0, session.cursor + 1).filter((item) => !item.repeat).length;
  // 2026-12-08：按目标长度显示字槽，较长的变体或误输仍可完整输入和判分。
  const letters = Array.from((attempt?.entered ?? typed).normalize("NFC"));
  const slotCount = Math.max(Array.from(word.target.normalize("NFC")).length, letters.length);
  const copy = session.config.mode === "copy";
  const completed = session.turns.filter((item) => !item.repeat && (item.skipped || item.attempts.length)).length;
  const canSpeak = "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  useEffect(() => {
    if (busy) return;
    if (attempt) next.current?.focus();
    else input.current?.focus();
  }, [attempt, busy, turn.hinted]);
  function nextTurn(skip: boolean) { onUpdate(advanceTypingTurn(session, skip, new Date().toISOString())); }
  function submit() {
    if (busy || composing.current || !typingText(typed)) return;
    const elapsed = started.current === undefined ? 0 : Math.round(performance.now() - started.current);
    onUpdate(submitTypingTurn(session, typed, elapsed, backspaces.current, new Date().toISOString()));
  }
  /* return <section className="card typing-exercise">
    <div className="table-actions">
      <button type="button" className="button secondary" disabled={busy} onClick={onHome}>返回配置</button>
      <span>{modeLabels[session.config.mode]} · {baseNumber}/{session.words.length}{turn.repeat && " · 回练"}</span>
    </div>
    {session.config.mode === "copy" ? <p className="typing-prompt" lang="en">{word.target}</p> : <div className="typing-prompt">
      <p>{maskedContext(word.meaning ?? "", word)} {word.partOfSpeech && <small className="muted">{word.partOfSpeech}</small>}</p>
      {context && <p className="muted" lang="en">{maskedContext(context, word)}</p>}
      {turn.hinted && <p className="muted" lang="en">{Array.from(word.target)[0]}…</p>}
    </div>}
    {!attempt ? <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <input ref={input} lang="en" aria-label="输入拼写" value={typed} disabled={busy} maxLength={Math.max(240, word.target.length)}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
        onPaste={(event) => event.preventDefault()} onDrop={(event) => event.preventDefault()}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onChange={(event) => {
          if (started.current === undefined && event.target.value.length) started.current = performance.now();
          setTyped(event.target.value);
        }} onKeyDown={(event) => {
          if (event.key === "Enter" && (event.nativeEvent.isComposing || composing.current || event.keyCode === 229 || event.repeat)) event.preventDefault();
          if (event.key === "Backspace" && !event.nativeEvent.isComposing && !composing.current) backspaces.current++;
        }} />
      <div className="table-actions">
        <button className="button primary" disabled={busy || !typingText(typed)}>提交</button>
        <button type="button" className="button secondary" disabled={busy} onClick={() => nextTurn(true)}>跳过</button>
        {session.config.mode === "meaning" && !turn.hinted && <button type="button" className="text-button" disabled={busy}
          onClick={() => onUpdate(hintTypingTurn(session))}>首字母提示</button>}
      </div>
    </form> : <> */
  // 2026-12-08：主页面内使用字槽收集答案，题面下方展示音标、释义和本轮进度。
  return <section className="card typing-exercise" aria-label="当前练习">
    <div className="typing-exercise-header">
      <span>{modeLabels[session.config.mode]} · {baseNumber}/{session.words.length}{turn.repeat && " · 回练"}</span>
      <div className="table-actions">
        <button type="button" className="text-button" disabled={busy} onClick={onHome}>暂停练习</button>
        <button type="button" className="text-button" disabled={busy}
          onClick={() => onUpdate({ ...session, finishedAt: new Date().toISOString() })}>结束本轮</button>
      </div>
    </div>
    <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <div className="typing-spelling">
        <label className="typing-slots">
          {!attempt && <input ref={input} lang="en" aria-label="输入拼写" aria-describedby="typing-question typing-keyboard"
            value={typed} disabled={busy} maxLength={Math.max(240, word.target.length)} enterKeyHint="done"
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
            onPaste={(event) => event.preventDefault()} onDrop={(event) => event.preventDefault()}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onSelect={(event) => {
              const { value, selectionStart } = event.currentTarget;
              setCaret(Array.from(value.slice(0, selectionStart ?? value.length).normalize("NFC")).length);
            }}
            onChange={(event) => {
              const { value, selectionStart } = event.currentTarget;
              if (started.current === undefined && value.length) started.current = performance.now();
              setTyped(value);
              setCaret(Array.from(value.slice(0, selectionStart ?? value.length).normalize("NFC")).length);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.nativeEvent.isComposing || composing.current || event.keyCode === 229 || event.repeat)) event.preventDefault();
              if (event.key === "Backspace" && !event.nativeEvent.isComposing && !composing.current) backspaces.current++;
            }} />}
          <span className="typing-slot-row" aria-hidden="true" lang="en">
            {Array.from({ length: slotCount }, (_, index) => <span className="typing-slot" key={index}
              data-current={!attempt && index === caret ? "" : undefined}>{letters[index] ?? ""}</span>)}
          </span>
        </label>
        {canSpeak && <button className="text-button typing-speak" type="button" aria-label="朗读当前词" title="朗读当前词" onClick={() => {
          const speech = new SpeechSynthesisUtterance(word.target);
          speech.lang = "en-GB";
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(speech);
          if (!attempt && !busy) input.current?.focus();
        }}><Volume2 size={22} aria-hidden="true" /></button>}
      </div>
      {word.phonetic && <p className="muted typing-phonetic" lang="en">{word.phonetic}</p>}
      <div id="typing-question" className="typing-prompt">
        {copy && <p lang="en">{word.target}</p>}
        {word.meaning && <p>{copy ? word.meaning : maskedContext(word.meaning, word)}{word.partOfSpeech && <> <small className="muted">{word.partOfSpeech}</small></>}</p>}
        {!copy && context && <p className="muted" lang="en">{maskedContext(context, word)}</p>}
        {!copy && turn.hinted && <p className="muted" lang="en">{Array.from(word.target)[0]}…</p>}
      </div>
      {!attempt && <div className="table-actions typing-exercise-actions">
        <span id="typing-keyboard" className="muted">Enter 提交</span>
        <button type="button" className="text-button" disabled={busy} onClick={() => nextTurn(true)}>跳过</button>
        {!copy && !turn.hinted && <button type="button" className="text-button" disabled={busy}
          onClick={() => onUpdate(hintTypingTurn(session))}>首字母提示</button>}
      </div>}
    </form>
    {attempt && <>
      <div className="typing-feedback" role="status">
        <strong>{attempt.outcome === "correct" ? "正确" : attempt.outcome === "target-mismatch" ? "目标词不匹配" : "与目标写法有差异"}</strong>
        {attempt.hinted && <span className="muted">已使用提示</span>}
        <div>实际输入 <b lang="en">{attempt.entered}</b></div>
        {attempt.outcome !== "correct" && <div>目标写法 <b lang="en">{word.target}</b></div>}
        {attempt.outcome === "difference" && <>
          <div className="typing-difference" lang="en">
            <span aria-label="目标差异">{markedText(attempt.difference.target, attempt.difference.targetMarks)}</span>
            <span aria-label="输入差异">{markedText(attempt.difference.input, attempt.difference.inputMarks)}</span>
          </div>
          <span className="muted">{[...new Set(attempt.difference.errors)].map((kind) => errorLabels[kind]).join(" · ")}</span>
        </>}
      </div>
      <button ref={next} type="button" className="button primary" disabled={busy} onKeyDown={(event) => {
        if (event.key === "Enter" && event.repeat) event.preventDefault();
      }} onClick={() => nextTurn(false)}>下一题</button>
    </>}
    {/* 2026-12-08：进度条按已作答或已跳过的原题计算，回练不挤占原题进度。 */}
    <progress className="typing-progress" aria-label="本轮进度" value={completed} max={session.words.length} />
  </section>;
}

function SessionDetails({ session }: { session: TypingSession }) {
  return <details className="card typing-record">
    <summary>{dateText(session.startedAt)} · {modeLabels[session.config.mode]} · {sourceLabels[session.config.source]}
      {session.config.source === "vocabulary" && ` · ${vocabularyListLabels[session.config.listId as VocabularyListId]}`}
      {!session.finishedAt && " · 进行中"}</summary>
    <Summary sessions={[session]} />
    <p className="muted">{session.words.length} 题 · {orderLabels[session.config.order]} · {session.config.repeatErrors ? "自动回练" : "关闭自动回练"}</p>
    <ol>{session.turns.filter((turn) => turn.skipped || turn.attempts.length).map((turn, index) => <li key={index}>
      <b lang="en">{session.words[turn.wordIndex].target}</b>{turn.repeat && " · 回练"}{turn.skipped && " · 跳过"}
      {turn.attempts.map((attempt, attemptIndex) => <div key={attemptIndex}>
        <span lang="en">{attempt.entered}</span> · {attempt.outcome === "correct" ? "正确" : attempt.outcome === "target-mismatch"
          ? "目标词不匹配" : [...new Set(attempt.difference.errors)].map((kind) => errorLabels[kind]).join("、")}
        {attempt.hinted && " · 已使用提示"} · {(attempt.elapsedMs / 1000).toFixed(1)} 秒 · 退格 {attempt.backspaces} 次
        {attempt.outcome === "difference" && <div className="typing-difference" lang="en">
          <span aria-label="目标差异">{markedText(attempt.difference.target, attempt.difference.targetMarks)}</span>
          <span aria-label="输入差异">{markedText(attempt.difference.input, attempt.difference.inputMarks)}</span>
        </div>}
      </div>)}
      <span className="muted">{[...new Set(session.words[turn.wordIndex].origins.map((origin) => origin.label))].join(" · ")}</span>
    </li>)}</ol>
  </details>;
}

export function TypingPractice() {
  const [params] = useSearchParams();
  const requested = vocabularyListIds.find((id) => id === params.get("list"));
  const [config, setConfig] = useState<TypingConfig>(() => requested ? { ...initialConfig, source: "vocabulary", listId: requested } : initialConfig);
  const [view, setView] = useState<View>("home");
  const [viewedId, setViewedId] = useState<string>();
  const [pendingOnly, setPendingOnly] = useState(true);
  const cache = useQueryClient();
  // const captures = useTypingDocuments<TypingCapture>("typing-captures");
  const saved = useTypingDocuments<TypingSession>("typing-sessions");
  const dismissals = useTypingDocuments<TypingDismissal>("typing-dismissals");
  // const vocabulary = useVocabularyEntries(config.listId as VocabularyListId, config.source === "vocabulary");
  // 2026-12-03：用现有词汇辅助识别看义题输入的其他已知单词。
  // const core = useVocabularyEntries("ielts_core", config.mode === "meaning" && (config.source !== "vocabulary" || config.listId !== "ielts_core"));
  const busy = useIsMutating({ mutationKey: typingWriteKey }) > 0;
  const writing = useRef(false);
  // 2026-12-19：重试成功也要执行本次提交原有的进入练习或查看结果操作。
  const afterWrite = useRef<() => void>();
  const write = useMutation({ mutationKey: typingWriteKey, mutationFn: async ({ collection, value }: TypingWrite) => {
    await desktop.put(collection, value.id, value);
    const queryKey = documentsKey(collection);
    await cache.cancelQueries({ queryKey, exact: true });
    cache.setQueryData<Document<TypingWrite["value"]>[]>(queryKey, (data) => [
      ...(data ?? []).filter((record) => record.id !== value.id), { id: value.id, collection, value },
    ]);
  } });
  useEffect(() => {
    if (requested) setConfig((current) => ({ ...current, listId: requested, source: "vocabulary" }));
  }, [requested]);

  const sessions = useMemo(() => (saved.data ?? []).map(({ value }) => value)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [saved.data]);
  const active = sessions.find((session) => !session.finishedAt);
  const viewed = sessions.find((session) => session.id === viewedId);
  // 2026-12-08：练习进行中和配置共享主页面，暂停后只收起下方题面。
  const exerciseSession = view === "exercise" && viewed && !viewed.finishedAt ? viewed : undefined;
  const modeSessions = sessions.filter((session) => session.config.mode === config.mode);
  // 2026-12-03：首页显示近一周当前模式的成绩，记录页仍可查看完整历史。
  const recentSessions = modeSessions.filter((session) => Date.parse(session.startedAt) >= Date.now() - 7 * 24 * 60 * 60 * 1000);
  const { reviews, practiced } = useMemo(() => typingReview(sessions, config.mode, (dismissals.data ?? []).map(({ value }) => value)),
    [sessions, config.mode, dismissals.data]);
  const reviewList = [...reviews.values()].sort((a, b) => b.priority - a.priority || b.latestError.localeCompare(a.latestError));
  const pending = reviewList.filter((review) => review.priority > 0);
  const errorTotals = new Map<TypingError, number>();
  for (const review of reviewList) {
    for (const kind of review.kinds) errorTotals.set(kind, (errorTotals.get(kind) ?? 0) + 1);
  }
  /* const captured = (captures.data ?? []).map(({ value }) => value.word);
  const vocabularyWords = vocabulary.available.map((entry): TypingWord => ({
    target: entry.word, meaning: entry.meaning, partOfSpeech: entry.partOfSpeech, context: entry.example, acceptedSpellings: entry.acceptedSpellings,
    origins: [{ kind: "vocabulary", label: vocabularyListLabels[config.listId as VocabularyListId], listId: config.listId, entryId: entry.id,
      context: entry.example ?? entry.listening?.context, createdAt: entry.listening?.firstSeen ?? entry.savedAt }],
  }));
  const originIndex = new Map(mergeTypingWords([...captured, ...vocabularyWords]).map((word) => [typingText(word.target), word]));
  const withOrigins = (words: TypingWord[]) => mergeTypingWords(words.map((word) => {
    const related = originIndex.get(typingText(word.target));
    return related ? mergeTypingWords([word, related])[0] : word;
  }));
  const sourceWords = config.source === "vocabulary" ? vocabularyWords : config.source === "typing-error"
    ? pending.map((review) => review.word) : captured.filter((word) => word.origins.some((origin) => origin.kind === config.source));
  const candidates = withOrigins(sourceWords).filter((word) => config.mode === "copy" || word.meaning?.trim());
  const loading = saved.isLoading || captures.isLoading || dismissals.isLoading || core.loading || (config.source === "vocabulary" && vocabulary.loading);
  const problem = saved.error || captures.error || dismissals.error || (config.source === "vocabulary" && vocabulary.error) || write.error;
  const disabled = !desktopAvailable() || loading || busy || Boolean(saved.error || captures.error || dismissals.error);
  */
  // 2026-12-03：首页和结果页的词表来源都读取最新有效词条，练习中的题目仍来自快照。
  const settingsForSource = view === "result" && viewed ? viewed.config : config;
  const sourceList = sourceVocabularyList(settingsForSource);
  // const vocabulary = useVocabularyEntries(sourceList ?? "ielts_core", Boolean(sourceList) && (view === "home" || view === "result"));
  // 2026-12-08：练习展开时仍显示配置及其可用题数。
  const vocabulary = useVocabularyEntries(sourceList ?? "ielts_core", Boolean(sourceList) && (view === "home" || view === "exercise" || view === "result"));
  const core = useVocabularyEntries("ielts_core", settingsForSource.mode === "meaning" && sourceList !== "ielts_core" && view !== "exercise");
  const vocabularyWords = useMemo(() => sourceList ? vocabulary.available.map((entry): TypingWord => ({
    target: entry.word, meaning: entry.meaning, partOfSpeech: entry.partOfSpeech, context: entry.example,
    // 2026-12-08：新轮次保存词条音标，供内嵌题面和后续复练显示。
    phonetic: entry.phonetic,
    acceptedSpellings: entry.acceptedSpellings,
    origins: [{ kind: "vocabulary", label: vocabularyListLabels[sourceList], listId: sourceList, entryId: entry.id,
      context: entry.example ?? entry.listening?.context, createdAt: entry.listening?.firstSeen ?? entry.savedAt }, ...(entry.origins ?? [])],
  })) : [], [sourceList, vocabulary.available]);
  const sourceWords = sourceList ? vocabularyWords : pending.map((review) => review.word);
  const candidates = mergeTypingWords(sourceWords).filter((word) => settingsForSource.mode === "copy" || word.meaning?.trim());
  const loading = saved.isLoading || dismissals.isLoading || core.loading || vocabulary.loading;
  const problem = saved.error || dismissals.error || vocabulary.error || write.error;
  const disabled = !desktopAvailable() || busy || saved.isLoading || dismissals.isLoading || Boolean(saved.error || dismissals.error);
  const canStartFromList = !vocabulary.loading && !vocabulary.error && !core.loading;

  function persist(payload: TypingWrite, done?: () => void) {
    if (writing.current || busy) return;
    writing.current = true;
    afterWrite.current = done;
    // write.mutate(payload, { onSuccess: () => done?.(), onSettled: () => { writing.current = false; } });
    // 2026-12-19：在点击时同步登记，防止快速离页或备份早于 mutationFn。
    void trackWorkspaceWrite(write.mutateAsync(payload, { onSuccess: () => done?.(),
      onSettled: () => { writing.current = false; } })).catch(() => {});
  }
  const failedWrite = write.isError ? write.variables : undefined;
  useWorkspaceDraft(failedWrite ? { label: "打字练习记录保存失败", save: () => write.mutateAsync(failedWrite) } : undefined);

  function begin(settings: TypingConfig, words: TypingWord[], previous: string[] = []) {
    if (disabled || active || !words.length) return;
    // const known = settings.mode === "meaning" ? [...previous, ...captured.flatMap((word) => [word.target, ...(word.acceptedSpellings ?? [])]),
    // 2026-12-03：已知拼写也使用当前词表内容。
    const known = settings.mode === "meaning" ? [...previous,
      ...vocabularyWords.flatMap((word) => [word.target, ...(word.acceptedSpellings ?? [])]),
      ...core.available.flatMap((entry) => [entry.word, ...(entry.acceptedSpellings ?? [])])] : [];
    const value = startTypingSession(crypto.randomUUID(), settings, words, known, new Date().toISOString());
    persist({ collection: "typing-sessions", value }, () => { setViewedId(value.id); setView("exercise"); });
  }

  function update(value: TypingSession) {
    persist({ collection: "typing-sessions", value }, () => {
      if (value.finishedAt) { setViewedId(value.id); setView("result"); }
    });
  }

  function dismiss(review: TypingReview) {
    const id = `${config.mode}-${crypto.randomUUID()}`;
    persist({ collection: "typing-dismissals", value: { id, mode: config.mode, target: review.word.target, at: new Date().toISOString() } });
  }

  const returnHome = () => setView("home");
  return <div className="typing-page" aria-label="打字练习">
    {/* 2026-12-19：失败时继续提交同一条记录，不生成第二次作答。 */}
    {failedWrite && <button className="button secondary" type="button" disabled={busy}
      onClick={() => persist(failedWrite, afterWrite.current)}>重试保存</button>}
    {problem && <p className="notice danger" role="alert">{errorText(problem)}</p>}
    {!desktopAvailable() && <p className="notice" role="status">请在桌面应用中练习。</p>}
    {/* {view === "exercise" && viewed && !viewed.finishedAt ? <Exercise key={`${viewed.id}:${viewed.cursor}`} session={viewed}
      busy={busy} onUpdate={update} onHome={returnHome} /> : view === "result" && viewed ? <> } */}
    {/* 2026-12-08：答题不再替换主页面，记录与结算仍使用现有视图。 */}
    {view === "result" && viewed ? <>
      <section className="card"><Summary sessions={[viewed]} />
        <div className="table-actions">
          <button type="button" className="button secondary" onClick={returnHome}>返回配置</button>
          {/* <button type="button" className="button secondary" disabled={disabled || Boolean(active)}
            onClick={() => begin(viewed.config, viewed.words, viewed.alternatives)}>重新练习</button> */}
          {/* 2026-12-03：重新从词表开始时重新选题，删除的条目不从历史快照回流。 */}
          <button type="button" className="button secondary" disabled={disabled || Boolean(active) ||
            (Boolean(sourceList) && (!canStartFromList || !candidates.length))}
            onClick={() => {
              const review = typingReview(sessions, viewed.config.mode, (dismissals.data ?? []).map(({ value }) => value));
              begin(viewed.config, sourceList ? prepareTypingWords(candidates, viewed.config, review.practiced, review.reviews) : viewed.words);
            }}>重新练习</button>
          <button type="button" className="button primary" disabled={disabled || Boolean(active) ||
            !viewed.turns.some((turn) => turn.attempts.some((attempt) => attempt.outcome === "difference"))}
            onClick={() => begin({ ...viewed.config, source: "typing-error" }, viewed.words.filter((_, index) => viewed.turns.some((turn) =>
              turn.wordIndex === index && turn.attempts.some((attempt) => attempt.outcome === "difference"))), viewed.alternatives)}>只练错词</button>
        </div>
      </section>
      <SessionDetails session={viewed} />
    </> : view === "history" || view === "review" ? <>
      <div className="filter-bar"><button type="button" className="button secondary" onClick={returnHome}>返回配置</button>
        <ModeSelect value={config.mode} onChange={(mode) => setConfig({ ...config, mode })} />
        {view === "review" && <label><input type="checkbox" checked={pendingOnly} onChange={(event) => setPendingOnly(event.target.checked)} />仅待巩固</label>}
      </div>
      {view === "history" ? modeSessions.length ? modeSessions.map((session) => <SessionDetails key={session.id} session={session} />)
        : <p className="muted" role="status">暂无练习记录。</p> : <>
          {reviewList.length > 0 && <div className="table-actions">
            <button type="button" className="button primary" disabled={disabled || Boolean(active) || !pending.length}
              onClick={() => begin({ ...config, source: "typing-error" }, pending.map((review) => review.word).slice(0, config.count))}>只练待巩固词</button>
          </div>}
          {errorTotals.size > 0 && <dl className="card typing-metrics" aria-label="历史字符差异统计">
            {[...errorTotals].sort((a, b) => b[1] - a[1]).map(([kind, count]) =>
              <div key={kind}><dt>{errorLabels[kind]}</dt><dd>{count}</dd></div>)}
          </dl>}
          {(pendingOnly ? pending : reviewList).map((review) => <article className="card typing-record" key={typingText(review.word.target)}>
            <div className="typing-review-row"><div><b lang="en">{review.word.target}</b> · <span lang="en">{review.wrong}</span>
              <p className="muted">错误 {review.errors} 次 · {dateText(review.latestError)} · {[...new Set(review.kinds)].map((kind) => errorLabels[kind]).join("、")}</p>
              {review.spellings.size > 1 && <p className="muted">{[...review.spellings].map(([form, count]) => `${form} × ${count}`).join(" · ")}</p>}
              <p className="muted">{[...new Set(review.word.origins.map((origin) => origin.label))].join(" · ")}</p></div>
              <div className="table-actions">
                <button type="button" className="button secondary" disabled={disabled || Boolean(active)}
                  onClick={() => begin({ ...config, count: 1, source: "typing-error" }, [review.word])}>复练</button>
                {review.priority > 0 && <button type="button" className="text-button" disabled={disabled} onClick={() => dismiss(review)}>移出待巩固</button>}
              </div>
            </div>
          </article>)}
          {(pendingOnly ? pending : reviewList).length === 0 && <p className="muted" role="status">暂无{pendingOnly ? "待巩固词" : "错词记录"}。</p>}
        </>}
    </> : <section className="typing-home" aria-label="练习概览">
      {/* <section className="card" aria-label="学习统计">
        <div className="table-actions"><span>{modeLabels[config.mode]} · 近 7 天已结束 {recentSessions.filter((session) => session.finishedAt).length} 轮</span>
          <span>待巩固 {pending.length} 词</span></div>
        <Summary sessions={recentSessions} />
      </section> */}
      {/* 2026-12-03：有进行中轮次时将恢复操作放在配置和统计之前。 */}
      {/* {active && <section className="card table-actions" aria-label="未完成练习"> */}
      {/* {active && <section className="card table-actions typing-resume" aria-label="未完成练习">} */}
      {/* 2026-12-08：题面收起时提供恢复操作，已答的当前题也计入进度。 */}
      {active && !exerciseSession && <section className="card table-actions typing-resume" aria-label="未完成练习">
        {/* <span>{modeLabels[active.config.mode]} · 已完成 {active.turns.slice(0, active.cursor).filter((turn) => !turn.repeat).length}/{active.words.length} 题</span> */}
        <span>{modeLabels[active.config.mode]} · 已完成 {active.turns.filter((turn) => !turn.repeat && (turn.skipped || turn.attempts.length)).length}/{active.words.length} 题</span>
        <button type="button" className="button primary" disabled={disabled} onClick={() => { setViewedId(active.id); setView("exercise"); }}>继续练习</button>
        <button type="button" className="button secondary" disabled={disabled} onClick={() => update({ ...active, finishedAt: new Date().toISOString() })}>结束本轮</button>
      </section>}
      {/* <section className="card" aria-label="练习配置"> */}
      {/* 2026-12-03：配置分为条件、选项和开始操作三行区域。 */}
      <section className="card typing-setup" aria-label="练习配置">
        <div className="typing-config">
          <label>练习来源<select value={config.source} onChange={(event) => setConfig({ ...config, source: event.target.value as TypingSource })}>
            {Object.entries(sourceLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></label>
          {config.source === "vocabulary" && <label>词表<select value={config.listId}
            onChange={(event) => setConfig({ ...config, listId: event.target.value })}>
            {vocabularyListIds.map((id) => <option value={id} key={id}>{vocabularyListLabels[id]}</option>)}
          </select></label>}
          <ModeSelect value={config.mode} onChange={(mode) => setConfig({ ...config, mode })} />
          <label>练习数量<input type="number" min={1} max={200} value={config.count || ""} onChange={(event) => {
            const count = event.target.valueAsNumber;
            setConfig({ ...config, count: Number.isFinite(count) ? Math.min(200, Math.max(1, Math.trunc(count))) : 0 });
          }} /></label>
          <label>出题顺序<select value={config.order} onChange={(event) => setConfig({ ...config, order: event.target.value as TypingConfig["order"] })}>
            {/* <option value="random">随机</option><option value="errors">错词优先</option><option value="new">未练习优先</option><option value="recent">最近收录优先</option> */}
            {/* 2026-12-03：配置和历史使用同一组顺序标签。 */}
            {Object.entries(orderLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></label>
        </div>
        <div className="typing-options">
          <label className="typing-checkbox"><input type="checkbox" checked={config.repeatErrors}
            onChange={(event) => setConfig({ ...config, repeatErrors: event.target.checked })} />自动回练错词</label>
          <label className="typing-checkbox"><input type="checkbox" checked={config.recordSpeed}
            onChange={(event) => setConfig({ ...config, recordSpeed: event.target.checked })} />记录输入速度</label>
        </div>
        {/* <div className="table-actions"> */}
        {/* 2026-12-03：可用题数紧邻开始操作，空状态说明当前来源。 */}
        <div className="typing-start">
          <span className="muted" role="status">{loading ? "加载中…" : candidates.length ? `可练 ${candidates.length} 题`
            : config.source === "typing-error" && !pending.length ? "暂无待巩固词"
              : config.mode === "meaning" && sourceWords.length ? "当前来源暂无可用释义" : "当前来源暂无词条"}</span>
          {/* <button type="button" className="button primary" disabled={disabled || Boolean(active) || !candidates.length || !config.count ||
            (config.source === "vocabulary" && Boolean(vocabulary.error))} */}
          {/* 2026-12-03：所有词表入口统一等待有效词条加载。 */}
          <button type="button" className="button primary" disabled={disabled || Boolean(active) || !candidates.length || !config.count || !canStartFromList}
            onClick={() => begin(config, prepareTypingWords(candidates, config, practiced, reviews))}>开始练习<ArrowRight size={16} aria-hidden="true" /></button>
          {/* <button type="button" className="button secondary" onClick={() => setView("history")}>练习记录</button>
          <button type="button" className="button secondary" onClick={() => setView("review")}>错词与分析</button>
          <span className="muted" role="status">{loading ? "加载中…" : `可练 ${candidates.length} 题`}</span> */}
        </div>
      </section>
      {/* 2026-12-03：统计独立成列，记录与分析放在统计下方。 */}
      <section className="card typing-overview" aria-label="学习统计">
        <div className="typing-overview-period"><strong>{modeLabels[config.mode]}</strong>
          <span className="muted">近 7 天 · {recentSessions.filter((session) => session.finishedAt).length} 轮</span></div>
        <Summary sessions={recentSessions} />
        <div className="typing-overview-actions">
          <button type="button" className="text-button" onClick={() => setView("history")}><History size={16} aria-hidden="true" />练习记录</button>
          <button type="button" className="text-button" onClick={() => setView("review")}><ClipboardList size={16} aria-hidden="true" />错词与分析</button>
          <span className="muted">待巩固 {pending.length} 词</span>
        </div>
      </section>
      {/* 2026-12-08：题面独占主页面双栏下方的一行。 */}
      {exerciseSession && <Exercise key={`${exerciseSession.id}:${exerciseSession.cursor}`} session={exerciseSession}
        busy={busy} onUpdate={update} onHome={returnHome} />}
    </section>}
  </div>;
}
