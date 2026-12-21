// 2026-12-01：9988 听写训练，按站点时序逐词播放，结束后可改判并支持错词复盘。
import { Check, Volume2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { desktopAvailable, errorText } from "../../services/desktop";
// 2026-12-19：将提交、复练和改判的实际写入登记到统一等待集合。
import { trackWorkspaceWrite } from "../../services/workspaceWrites";
import { useWorkspaceDraft } from "../../components/WorkspaceGuard";
import { resourceFile } from "../../services/resourceDirectories";
// import { answerWordAttemptsKey, saveAnswerWordAttempt, useAnswerWordAttempts } from "./attempts";
// import type { AnswerWordAnswer, AnswerWordAttempt } from "./attempts";
// 2026-12-04：完整听写、查看和错题练习共用每个练习的最新状态。
import { answerWordAttemptsKey, attemptWrong, practiceKey, saveAnswerWordPractice, updateAnswerWordPractice, useAnswerWordAttempts } from "./attempts";
import type { AnswerWordAnswer, AnswerWordAttempt, AnswerWordPractice } from "./attempts";
import { CURRENCY, accepts, shuffleIndexes } from "./dictationRules";
import { ANSWER_WORDS_HINT, ANSWER_WORDS_MISSING, useAnswerWordItem } from "./useAnswerWordBank";
import type { AnswerWordWord } from "./useAnswerWordBank";

const CHECK_SECONDS = 120;
// 2026-12-07：完整听写和错题练习共用 5 秒开场准备时间。
const START_SECONDS = 5;

function displayName(name: string) {
  return name.replace(/\{[^}]*\}/, "").replace(/\s+/g, " ").trim();
}

// 2026-12-04：用模式区分完整听写、查看提交结果和错题练习。
// export function Dictation({ kind, code, speed, replayId }: {
export function Dictation({ kind, code, speed, mode }: {
  kind: "unit" | "category";
  code: string;
  speed: "normal" | "slow";
  // replayId?: string;
  mode: "full" | "result" | "replay";
}) {
  const item = useAnswerWordItem(kind, code);
  const attempts = useAnswerWordAttempts();
  const cache = useQueryClient();
  const audio = useRef<HTMLAudioElement>(null);
  const advance = useRef(0);
  const startedAt = useRef(new Date().toISOString());
  const record = useRef<AnswerWordAttempt | null>(null);
  // 2026-12-04：复盘使用进入练习时的题目，改判根据本轮提交前的状态重新计算。
  const replaySource = useRef<AnswerWordPractice | undefined>(undefined);
  const beforeSubmission = useRef<AnswerWordPractice | undefined>(undefined);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const rows = useRef<Array<HTMLDivElement | null>>([]);
  const [order, setOrder] = useState<number[] | null>(null);
  // const [phase, setPhase] = useState<"ready" | "playing" | "finished" | "submitted">("ready");
  // 2026-12-07：用独立阶段显示开场倒计时，结束后才开始播放。
  const [phase, setPhase] = useState<"ready" | "countdown" | "playing" | "finished" | "submitted">("ready");
  const [startRemaining, setStartRemaining] = useState(START_SECONDS);
  const [position, setPosition] = useState(-1);
  const [values, setValues] = useState<string[]>([]);
  const [remaining, setRemaining] = useState(0);
  const [result, setResult] = useState<AnswerWordAnswer[] | null>(null);
  // const [attemptId, setAttemptId] = useState("");
  const [saved, setSaved] = useState<"idle" | "saving" | "ok" | "error">("idle");
  const [problem, setProblem] = useState("");

  // const parent = replayId ? attempts.data?.find((document) => document.value.id === replayId)?.value : undefined;
  // 复盘的词表来自上一次记录，缓存引用避免输入时反复重播当前词。
  // const words = useMemo(() => replayId
  //   ? parent ? parent.words.filter((word) => !word.correct && !word.selfJudgment) : []
  //   : item.data?.words ?? [], [parent, replayId, item.data]);
  // 2026-12-04：查看直接读取快照，复盘只读取当前待订正题。
  const key = practiceKey(kind, code);
  const practice = attempts.data?.get(key);
  const viewing = mode === "result";
  const replay = mode === "replay";
  const source = replaySource.current ?? practice;
  const words = useMemo(() => (replay ? source?.pending : item.data?.words) ?? [], [replay, source, item.data]);
  const playbackSpeed = replay ? source?.latest.speed ?? speed : speed;
  // 2026-12-07：旧链接和记录中的 slow 对应点播，错题练习沿用原作答方式。
  const pointPlayback = playbackSpeed === "slow";
  const played = order ? order.map((index) => words[index]).filter(Boolean) : [];
  // const interval = (item.data?.interval ?? 5) + (speed === "slow" ? 1 : 0);
  // const loading = replayId ? attempts.isLoading : item.isLoading;
  // const failure = replayId ? attempts.error : item.error;
  // const label = displayName(parent?.name ?? item.data?.name ?? code);
  // 2026-12-04：查看与复盘可使用已保存的题目，完整听写需要词库。
  // const interval = (item.data?.interval ?? 5) + (playbackSpeed === "slow" ? 1 : 0);
  // 2026-12-07：只有常速连播使用题间隔。
  const interval = item.data?.interval ?? 5;
  const loading = attempts.isLoading || (mode === "full" && item.isLoading);
  const failure = attempts.error ?? (mode === "full" ? item.error : null);
  const label = displayName((mode === "full" ? item.data?.name : source?.latest.name) ?? code);

  // 2026-12-04：播放与输入框聚焦分开，只有切词时才移动光标。
  useEffect(() => {
    // if (phase !== "playing" || position < 0 || !order) return;
    // 2026-12-07：点播由输入框点击直接触发，跳过自动播放。
    if (pointPlayback || phase !== "playing" || position < 0 || !order) return;
    const word = words[order[position]];
    const element = audio.current;
    if (!word || !element) return;
    element.src = resourceFile("answer-words", word.audio);
    // element.playbackRate = speed === "slow" ? 0.85 : 1;
    // 2026-12-04：复盘延续完整听写使用的语速。
    // element.playbackRate = playbackSpeed === "slow" ? 0.85 : 1;
    // 2026-12-07：常速连播和点播都使用 1 倍速。
    element.playbackRate = 1;
    void element.play().catch(() => setProblem("暂时无法播放这段音频。"));
    // rows.current[position]?.scrollIntoView({ block: "nearest" });
  // }, [phase, position, order, words, speed]);
  // }, [phase, position, order, words, playbackSpeed]);
  // 2026-12-07：按作答方式决定是否自动播放。
  }, [phase, position, order, words, pointPlayback]);

  // 2026-12-04：切换到当前播放词时聚焦对应输入框，便于直接作答。
  useEffect(() => {
    // if (phase !== "playing" || position < 0) return;
    // 2026-12-07：点播时保留用户点击的输入框和光标位置。
    if (pointPlayback || phase !== "playing" || position < 0) return;
    inputs.current[position]?.focus({ preventScroll: true });
    rows.current[position]?.scrollIntoView({ block: "nearest" });
  // }, [phase, position]);
  // 2026-12-07：自动聚焦仅用于连播。
  }, [phase, position, pointPlayback]);

  // 2026-12-07：倒计时结束后定位首题，离开页面时取消开场计时。
  useEffect(() => {
    if (phase !== "countdown") return;
    const ticker = window.setInterval(() => setStartRemaining((value) => Math.max(1, value - 1)), 1000);
    const playback = window.setTimeout(() => {
      // setPosition(0);
      // 2026-12-07：点播倒计时结束后只开放输入框，等待用户选题。
      if (!pointPlayback) setPosition(0);
      startedAt.current = new Date().toISOString();
      setPhase("playing");
    }, START_SECONDS * 1000);
    return () => {
      window.clearInterval(ticker);
      window.clearTimeout(playback);
    };
  // }, [phase]);
  // 2026-12-07：准备阶段结束时按当前作答方式处理首题。
  }, [phase, pointPlayback]);

  // 结束后的检查缓冲时间，走完自动提交。
  useEffect(() => {
    if (phase !== "finished") return;
    const timer = window.setInterval(() => setRemaining((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);
  useEffect(() => {
    if (phase === "finished" && remaining === 0) submit();
  }, [phase, remaining]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    window.clearTimeout(advance.current);
    audio.current?.pause();
  }, []);

  function start() {
    // const indexes = item.data?.randomable === false && !replayId ? words.map((_, index) => index) : shuffleIndexes(words.length);
    // 2026-12-04：锁定复盘题单，防止记录刷新改变当前作答。
    if (replay) replaySource.current = practice;
    const indexes = item.data?.randomable === false && !replay ? words.map((_, index) => index) : shuffleIndexes(words.length);
    setOrder(indexes);
    setValues(words.map(() => ""));
    // setPosition(0);
    // startedAt.current = new Date().toISOString();
    // setPhase("playing");
    // 2026-12-07：点击开始先进入准备阶段，作答计时从首题开始。
    setPhase("countdown");
  }

  function finish() {
    window.clearTimeout(advance.current);
    setRemaining(CHECK_SECONDS);
    setPhase("finished");
  }

  function submit() {
    window.clearTimeout(advance.current);
    audio.current?.pause();
    const answers: AnswerWordAnswer[] = played.map((word, index) => ({
      ...word,
      input: values[index] ?? "",
      correct: accepts(word, values[index] ?? ""),
      // 2026-12-12：复盘历史错词时，本次结果也只采用自动判分。
      selfJudgment: false,
    }));
    const attempt: AnswerWordAttempt = {
      id: crypto.randomUUID(),
      kind,
      code,
      // name: displayName(parent?.name ?? item.data?.name ?? code),
      // speed,
      // parentId: replayId,
      // 2026-12-07：保留旧记录字段，复盘据此恢复作答方式。
      name: label,
      speed: playbackSpeed,
      startedAt: startedAt.current,
      submittedAt: new Date().toISOString(),
      words: answers,
    };
    record.current = attempt;
    // setAttemptId(attempt.id);
    setResult(answers);
    setPhase("submitted");
    // setSaved("saving");
    // void saveAnswerWordAttempt(attempt).then(() => {
    //   setSaved("ok");
    //   void cache.invalidateQueries({ queryKey: answerWordAttemptsKey });
    // }, () => setSaved("error"));
    // 2026-12-04：提交时保存最新快照，复盘仅推进错题状态和累计数据。
    beforeSubmission.current = practice;
    persist(attempt);
  }

  /* 2026-12-12：停用交卷后的人工改判，提交结果以自动判分为准。
  // 时间/日期/价格类答案允许人工改判，改判结果同步写回记录。
  function judge(index: number) {
    const current = record.current;
    if (!current) return;
    const words = current.words.map((word, position) => position === index ? { ...word, selfJudgment: !word.selfJudgment } : word);
    const next = { ...current, words };
    record.current = next;
    setResult(words);
    // setSaved("saving");
    // void saveAnswerWordAttempt(next).then(() => {
    //   setSaved("ok");
    //   void cache.invalidateQueries({ queryKey: answerWordAttemptsKey });
    // }, () => setSaved("error"));
    // 2026-12-04：重新汇总本轮判定，改判时避免重复计数。
    persist(next);
  }
  */

  // 2026-12-04：保存完成后同步列表、结果页和错题页读取的缓存。
  function persist(attempt: AnswerWordAttempt) {
    const next = updateAnswerWordPractice(beforeSubmission.current, attempt, replay);
    setSaved("saving");
    // void saveAnswerWordPractice(next).then(async () => {
    // 2026-12-19：沿用同一首答基准和提交标识，缓存更新后才结束等待。
    const write = trackWorkspaceWrite(saveAnswerWordPractice(next).then(async () => {
      await cache.cancelQueries({ queryKey: answerWordAttemptsKey });
      cache.setQueryData<Map<string, AnswerWordPractice>>(answerWordAttemptsKey, (previous) => new Map(previous).set(key, next));
      setSaved("ok");
    // }, () => setSaved("error"));
    }));
    void write.catch(() => setSaved("error"));
    return write;
  }
  const failed = saved === "error" ? record.current : undefined;
  useWorkspaceDraft(failed ? { label: "9988 听写记录保存失败", save: () => persist(failed) } : undefined);

  // 音频结束：等「间隔 + 该词的额外时长」再放下一词，最后一词结束后进入缓冲。
  function ended() {
    // if (phase !== "playing" || position < 0 || !order) return;
    // 2026-12-07：点播播完即停，交卷由用户触发。
    if (pointPlayback || phase !== "playing" || position < 0 || !order) return;
    const word = words[order[position]];
    if (!word) return;
    if (position + 1 >= order.length) { finish(); return; }
    const wait = Math.max((interval + word.extraSeconds) * 1000, 300);
    advance.current = window.setTimeout(() => setPosition((value) => value + 1), wait);
  }

  // 2026-12-07：点播和交卷后的重听共用单词播放。
  function listen(word: AnswerWordWord) {
    const element = audio.current;
    if (!element) return;
    // 2026-12-07：重新选题时清除旧播放提示。
    setProblem("");
    element.src = resourceFile("answer-words", word.audio);
    element.playbackRate = 1;
    // void element.play().catch(() => setProblem("暂时无法播放这段音频。"));
    // 2026-12-07：快速切题或交卷中断播放时不显示音频错误。
    void element.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setProblem("暂时无法播放这段音频。");
    });
  }

  // Tab / Enter 跳到下一个空位，和听力机考一致。
  function next(event: React.KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.key !== "Tab" && event.key !== "Enter") return;
    if (event.key === "Tab" && event.shiftKey) return;
    const target = inputs.current[index + 1];
    if (!target) return;
    event.preventDefault();
    target.focus();
  }

  if (!desktopAvailable()) return <section className="card empty"><p>请在桌面应用中开始听写。</p></section>;
  if (loading) return <p className="muted">正在读取训练资料…</p>;
  if (failure) {
    const message = errorText(failure);
    return message === ANSWER_WORDS_MISSING
      ? <section className="card empty"><p>{message}</p></section>
      : <p className="notice danger" role="alert">{message}</p>;
  }
  // if (!words.length) return <section className="card empty">
  //   <p>{replayId ? "这条记录没有需要复盘的错词。" : ANSWER_WORDS_MISSING}</p>
  //   {!replayId && <p className="muted">{ANSWER_WORDS_HINT}</p>}
  // </section>;
  // 2026-12-04：区分查看、复盘与完整听写各自的空状态。
  if (viewing ? !practice : !words.length) return <section className="card empty">
    <Link className="back-link" to={`?view=practice&kind=${kind}`}>返回听写训练</Link>
    <p>{viewing ? "这个练习还没有提交结果。" : replay ? "这个练习没有需要复盘的错词。" : ANSWER_WORDS_MISSING}</p>
    {mode === "full" && <p className="muted">{ANSWER_WORDS_HINT}</p>}
  </section>;

  // const submitted = phase === "submitted";
  // const answers = result ?? [];
  // 2026-12-04：查看模式复用交卷布局，并显示当前可复盘的剩余题数。
  const submitted = viewing || phase === "submitted";
  const answers = viewing ? practice?.latest.words ?? [] : result ?? [];
  const correct = answers.filter((word) => word.correct || word.selfJudgment).length;
  // const wrong = answers.filter((word) => !word.correct && !word.selfJudgment).length;
  // 2026-12-04：回看完整答卷时，复盘入口按仍未订正的词数显示。
  const wrong = viewing ? practice?.pending.length ?? 0 : record.current ? attemptWrong(record.current).length : 0;
  const visible: Array<AnswerWordWord & Partial<AnswerWordAnswer>> = submitted ? answers : played;

  return <>
    {/*
    <Link className="back-link" to={`?view=${replayId ? "history" : "practice"}&kind=${kind}`}>返回{replayId ? "听写记录" : "听写训练"}</Link>
    <div className="section-heading">
      <h2>{replayId ? `${label} · 复盘` : label}</h2>
      {submitted && <span className="muted">对 {correct} / {answers.length}</span>}
    </div>
    <div className="listening-player">
      <audio ref={audio} onEnded={ended} onError={() => setProblem("暂时无法播放这段音频。")} />
      <div className="listening-track">
        <span className="listening-time">
          {phase === "ready" ? `${words.length} 词` : submitted ? "" : `${Math.min(position + 1, words.length)} / ${words.length}`}
        </span>
      </div>
      <div className="listening-player-actions">
        {phase === "ready" && <button type="button" className="button primary" onClick={start}>开始</button>}
        {phase === "finished" && <button type="button" className="button primary" onClick={submit}>提交（{remaining}）</button>}
        {submitted && saved === "ok" && wrong > 0 && <Link className="button primary"
          to={`?view=dictation&kind=${kind}&code=${code}&speed=${speed}&replay=${attemptId}`}>错词复盘（{wrong}）</Link>}
      </div>
    </div>
    */}
    {/* 2026-12-04：将返回、标题、进度或得分和操作按钮合并到同一行。 */}
    <audio hidden ref={audio} onEnded={ended} onError={() => setProblem("暂时无法播放这段音频。")} />
    <div className="section-heading dictation-heading">
      {/* <Link className="back-link" to={`?view=${replayId ? "history" : "practice"}&kind=${kind}`}>返回{replayId ? "听写记录" : "听写训练"}</Link>
      <h2>{replayId ? `${label} · 复盘` : label}</h2> */}
      {/* 2026-12-04：结果页和错题练习均返回听写训练列表。 */}
      <Link className="back-link" to={`?view=practice&kind=${kind}`}>返回听写训练</Link>
      <h2>{replay ? `${label} · 复盘` : label}</h2>
      <span className="listening-time">
        {/* {submitted ? `对 ${correct} / ${answers.length}` : phase === "ready"
          ? `${words.length} 词` : `${Math.min(position + 1, words.length)} / ${words.length}`} */}
        {/* 2026-12-07：首题播放前显示词数，开场等待由旁边的倒计时提示。 */}
        {submitted ? `对 ${correct} / ${answers.length}` : position < 0
          ? `${words.length} 词` : `${Math.min(position + 1, words.length)} / ${words.length}`}
      </span>
      {/* {phase === "ready" && <button type="button" className="button primary" onClick={start}>开始</button>} */}
      {/* 2026-12-04：查看已提交结果时隐藏开始按钮。 */}
      {/* 2026-12-19：交卷结果显示和数据库确认分别反馈。 */}
      {submitted && !viewing && (saved === "saving" || saved === "ok") &&
        <span className="muted" role="status">{saved === "saving" ? "保存中…" : "已保存"}</span>}
      {!submitted && phase === "ready" && <button type="button" className="button primary" onClick={start}>开始</button>}
      {/* 2026-12-07：提示距离首题播放还有几秒。 */}
      {/* {phase === "countdown" && <span className="listening-time" role="status">{startRemaining} 秒后播放</span>} */}
      {/* 2026-12-07：点播倒计时提示何时可以选题，并提供手动交卷。 */}
      {phase === "countdown" && <span className="listening-time" role="status">{startRemaining} 秒后{pointPlayback ? "可点播" : "播放"}</span>}
      {pointPlayback && phase === "playing" && <>
        <span className="listening-time">点击输入框播放</span>
        <button type="button" className="button primary" onClick={submit}>提交</button>
      </>}
      {phase === "finished" && <button type="button" className="button primary" onClick={submit}>提交（{remaining}）</button>}
      {/* {submitted && saved === "ok" && wrong > 0 && <Link className="button primary"
        to={`?view=dictation&kind=${kind}&code=${code}&speed=${speed}&replay=${attemptId}`}>错词复盘（{wrong}）</Link>} */}
      {/* 2026-12-04：使用同一个错题练习入口，继续复盘时重建页面。 */}
      {submitted && (viewing || saved === "ok") && wrong > 0 && <Link className="button primary"
        to={`?view=dictation&${new URLSearchParams({ kind, code, mode: "replay", round: record.current?.id ?? "" })}`}>错词复盘（{wrong}）</Link>}
    </div>
    {/* {saved === "error" && <p className="notice danger" role="alert">听写记录保存失败。</p>} */}
    {/* 2026-12-04：保存失败时可重新写入本轮结果，避免重新答题或重复计数。 */}
    {saved === "error" && <p className="notice danger" role="alert">
      听写记录保存失败。{" "}
      <button type="button" className="text-button" onClick={() => { if (record.current) persist(record.current); }}>重试</button>
    </p>}
    {problem && <p className="notice danger" role="alert">{problem}</p>}
    <div className="card dictation-grid-card">
      <div className="dictation-grid">
        {visible.map((word, index) => {
          const ok = Boolean(word.correct || word.selfJudgment);
          return <div key={`${word.wordId}:${index}`} className="dictation-cell"
            data-current={phase === "playing" && index === position} data-state={submitted ? (ok ? "ok" : "bad") : undefined}
            ref={(element) => { rows.current[index] = element; }}>
            <span className="dictation-index">{index + 1}</span>
            {word.currency > 0 && <span className="dictation-currency">{CURRENCY[word.currency]}</span>}
            <input ref={(element) => { inputs.current[index] = element; }} type="text" autoComplete="off" spellCheck={false}
              value={submitted ? word.input ?? "" : values[index] ?? ""} aria-label={`第 ${index + 1} 个答案`}
              disabled={phase !== "playing" && phase !== "finished"}
              onClick={() => {
                // 2026-12-07：点击任意答案框，播放该题的音频并标记所选题目。
                if (!pointPlayback || phase !== "playing") return;
                setPosition(index);
                listen(word);
              }}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setValues((current) => {
                  const nextValues = [...current];
                  nextValues[index] = value;
                  return nextValues;
                });
              }}
              onKeyDown={(event) => next(event, index)} />
            {submitted && <span className="dictation-mark">
              {ok ? <Check size={15} aria-label="正确" /> : <X size={15} aria-label="错误" />}
            </span>}
            {/*
            {submitted && !word.correct && <span className="dictation-key">{word.text}
              <button type="button" className="text-button" aria-label={`重听 ${word.text}`} onClick={() => listen(word)}>
                <Volume2 size={14} aria-hidden="true" />
              </button>
              {word.tags.includes("C2") && <button type="button" className="text-button"
                disabled={saved === "saving"} onClick={() => judge(index)}>{word.selfJudgment ? "撤销" : "判对"}</button>}
            </span>}
            */}
            {/* 2026-12-04：将正确答案和重听按钮独立居中，人工改判另占一行。 */}
            {submitted && !word.correct && <>
              <span className="dictation-key">
                <span>{word.text}</span>
                <button type="button" className="text-button" aria-label={`重听 ${word.text}`} onClick={() => listen(word)}>
                  <Volume2 size={14} aria-hidden="true" />
                </button>
              </span>
              {/* {word.tags.includes("C2") && <span className="dictation-key"> */}
              {/* 2026-12-04：保存的结果快照可查看与重听，即时交卷页保留人工改判。 */}
              {/* 2026-12-12：错题只提供正确答案与重听，移除人工改判入口。
              {!viewing && word.tags.includes("C2") && <span className="dictation-key">
                <button type="button" className="text-button" disabled={saved === "saving"}
                  onClick={() => judge(index)}>{word.selfJudgment ? "撤销" : "判对"}</button>
              </span>}
              */}
            </>}
          </div>;
        })}
      </div>
    </div>
  </>;
}
