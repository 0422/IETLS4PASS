// 2026-12-01：9988 听写训练，按站点时序逐词播放，结束后可改判并支持错词复盘。
import { Check, Volume2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { desktopAvailable, errorText } from "../../services/desktop";
import { resourceFile } from "../../services/resourceDirectories";
import { answerWordAttemptsKey, saveAnswerWordAttempt, useAnswerWordAttempts } from "./attempts";
import type { AnswerWordAnswer, AnswerWordAttempt } from "./attempts";
import { CURRENCY, accepts, shuffleIndexes } from "./dictationRules";
import { ANSWER_WORDS_HINT, ANSWER_WORDS_MISSING, useAnswerWordItem } from "./useAnswerWordBank";
import type { AnswerWordWord } from "./useAnswerWordBank";

const CHECK_SECONDS = 120;

function displayName(name: string) {
  return name.replace(/\{[^}]*\}/, "").replace(/\s+/g, " ").trim();
}

export function Dictation({ kind, code, speed, replayId }: {
  kind: "unit" | "category";
  code: string;
  speed: "normal" | "slow";
  replayId?: string;
}) {
  const item = useAnswerWordItem(kind, code);
  const attempts = useAnswerWordAttempts();
  const cache = useQueryClient();
  const audio = useRef<HTMLAudioElement>(null);
  const advance = useRef(0);
  const startedAt = useRef(new Date().toISOString());
  const record = useRef<AnswerWordAttempt | null>(null);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const rows = useRef<Array<HTMLTableRowElement | null>>([]);
  const [order, setOrder] = useState<number[] | null>(null);
  const [phase, setPhase] = useState<"ready" | "playing" | "finished" | "submitted">("ready");
  const [position, setPosition] = useState(-1);
  const [values, setValues] = useState<string[]>([]);
  const [remaining, setRemaining] = useState(0);
  const [result, setResult] = useState<AnswerWordAnswer[] | null>(null);
  const [attemptId, setAttemptId] = useState("");
  const [saved, setSaved] = useState<"idle" | "saving" | "ok" | "error">("idle");
  const [problem, setProblem] = useState("");

  const parent = replayId ? attempts.data?.find((document) => document.value.id === replayId)?.value : undefined;
  // 复盘的词表来自上一次记录，缓存引用避免输入时反复重播当前词。
  const words = useMemo(() => replayId
    ? parent ? parent.words.filter((word) => !word.correct && !word.selfJudgment) : []
    : item.data?.words ?? [], [parent, replayId, item.data]);
  const played = order ? order.map((index) => words[index]).filter(Boolean) : [];
  const interval = (item.data?.interval ?? 5) + (speed === "slow" ? 1 : 0);
  const loading = replayId ? attempts.isLoading : item.isLoading;
  const failure = replayId ? attempts.error : item.error;
  const label = displayName(parent?.name ?? item.data?.name ?? code);

  // 每一词：设好音源后播放，并把当前行滚到可见位置。
  useEffect(() => {
    if (phase !== "playing" || position < 0 || !order) return;
    const word = words[order[position]];
    const element = audio.current;
    if (!word || !element) return;
    element.src = resourceFile("answer-words", word.audio);
    element.playbackRate = speed === "slow" ? 0.85 : 1;
    void element.play().catch(() => setProblem("暂时无法播放这段音频。"));
    rows.current[position]?.scrollIntoView({ block: "nearest" });
  }, [phase, position, order, words, speed]);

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
    const indexes = item.data?.randomable === false && !replayId ? words.map((_, index) => index) : shuffleIndexes(words.length);
    setOrder(indexes);
    setValues(words.map(() => ""));
    setPosition(0);
    startedAt.current = new Date().toISOString();
    setPhase("playing");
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
    }));
    const attempt: AnswerWordAttempt = {
      id: crypto.randomUUID(),
      kind,
      code,
      name: displayName(parent?.name ?? item.data?.name ?? code),
      speed,
      parentId: replayId,
      startedAt: startedAt.current,
      submittedAt: new Date().toISOString(),
      words: answers,
    };
    record.current = attempt;
    setAttemptId(attempt.id);
    setResult(answers);
    setPhase("submitted");
    setSaved("saving");
    void saveAnswerWordAttempt(attempt).then(() => {
      setSaved("ok");
      void cache.invalidateQueries({ queryKey: answerWordAttemptsKey });
    }, () => setSaved("error"));
  }

  // 时间/日期/价格类答案允许人工改判，改判结果同步写回记录。
  function judge(index: number) {
    const current = record.current;
    if (!current) return;
    const words = current.words.map((word, position) => position === index ? { ...word, selfJudgment: !word.selfJudgment } : word);
    const next = { ...current, words };
    record.current = next;
    setResult(words);
    setSaved("saving");
    void saveAnswerWordAttempt(next).then(() => {
      setSaved("ok");
      void cache.invalidateQueries({ queryKey: answerWordAttemptsKey });
    }, () => setSaved("error"));
  }

  // 音频结束：等「间隔 + 该词的额外时长」再放下一词，最后一词结束后进入缓冲。
  function ended() {
    if (phase !== "playing" || position < 0 || !order) return;
    const word = words[order[position]];
    if (!word) return;
    if (position + 1 >= order.length) { finish(); return; }
    const wait = Math.max((interval + word.extraSeconds) * 1000, 300);
    advance.current = window.setTimeout(() => setPosition((value) => value + 1), wait);
  }

  // 交卷后可以重听单个词的发音。
  function listen(word: AnswerWordWord) {
    const element = audio.current;
    if (!element) return;
    element.src = resourceFile("answer-words", word.audio);
    element.playbackRate = 1;
    void element.play().catch(() => setProblem("暂时无法播放这段音频。"));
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
  if (!words.length) return <section className="card empty">
    <p>{replayId ? "这条记录没有需要复盘的错词。" : ANSWER_WORDS_MISSING}</p>
    {!replayId && <p className="muted">{ANSWER_WORDS_HINT}</p>}
  </section>;

  const submitted = phase === "submitted";
  const answers = result ?? [];
  const correct = answers.filter((word) => word.correct || word.selfJudgment).length;
  const wrong = answers.filter((word) => !word.correct && !word.selfJudgment).length;
  const visible: Array<AnswerWordWord & Partial<AnswerWordAnswer>> = submitted ? answers : played;

  return <>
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
    {saved === "error" && <p className="notice danger" role="alert">听写记录保存失败。</p>}
    {problem && <p className="notice danger" role="alert">{problem}</p>}
    <div className="card table-scroll">
      <table className="dictation-table">
        <thead><tr>
          <th scope="col">序号</th><th scope="col">答案</th>
          {submitted && <><th scope="col">正确答案</th><th scope="col">结果</th></>}
        </tr></thead>
        <tbody>
          {visible.map((word, index) => <tr key={`${word.wordId}:${index}`} ref={(element) => { rows.current[index] = element; }}
            aria-current={phase === "playing" && index === position}>
            <td className="dictation-row-number">{index + 1}</td>
            <td><span className="dictation-answer">
              {word.currency > 0 && <span className="dictation-currency">{CURRENCY[word.currency]}</span>}
              <input ref={(element) => { inputs.current[index] = element; }} type="text" autoComplete="off" spellCheck={false}
                value={submitted ? word.input ?? "" : values[index] ?? ""} aria-label={`第 ${index + 1} 个答案`}
                disabled={phase !== "playing" && phase !== "finished"}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setValues((current) => {
                    const nextValues = [...current];
                    nextValues[index] = value;
                    return nextValues;
                  });
                }}
                onKeyDown={(event) => next(event, index)} />
            </span></td>
            {submitted && <>
              <td className="dictation-text">{word.text}
                <button type="button" className="text-button" aria-label={`重听 ${word.text}`} onClick={() => listen(word)}>
                  <Volume2 size={15} aria-hidden="true" />
                </button>
              </td>
              <td className="dictation-result">
                {word.correct || word.selfJudgment ? <Check size={16} aria-label="正确" /> : <X size={16} aria-label="错误" />}
                {!word.correct && word.tags.includes("C2") && <button type="button" className="text-button"
                  disabled={saved === "saving"} onClick={() => judge(index)}>{word.selfJudgment ? "撤销" : "判对"}</button>}
              </td>
            </>}
          </tr>)}
        </tbody>
      </table>
    </div>
  </>;
}
