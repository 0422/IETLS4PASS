/*
// 2026-12-01：9988 听写记录，完整听写下面挂着它的多轮错词复盘。
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { desktopAvailable, errorText } from "../../services/desktop";
import { Pagination } from "../Pagination";
import { useFitRows } from "../useFitRows";
import { attemptCorrect, attemptWrong, formatSubmittedAt, useAnswerWordAttempts } from "./attempts";
import type { AnswerWordAttempt } from "./attempts";

interface HistoryRow {
  attempt: AnswerWordAttempt;
  round?: number;
}

export function History() {
  const attempts = useAnswerWordAttempts();
  const fit = useFitRows();
  const pageSize = fit.count;
  const [page, setPage] = useState(0);

  const rows = useMemo(() => {
    const all = attempts.data?.map((document) => document.value) ?? [];
    const byId = new Map(all.map((attempt) => [attempt.id, attempt]));
    // 复盘可以一轮接一轮，统一挂到最初那次完整听写下面。
    const rootOf = (attempt: AnswerWordAttempt) => {
      let current = attempt;
      const seen = new Set<string>([current.id]);
      while (current.parentId && byId.has(current.parentId) && !seen.has(current.parentId)) {
        current = byId.get(current.parentId)!;
        seen.add(current.id);
      }
      return current;
    };
    const replay = new Map<string, AnswerWordAttempt[]>();
    for (const attempt of all) {
      if (!attempt.parentId) continue;
      const root = rootOf(attempt).id;
      const group = replay.get(root);
      if (group) group.push(attempt);
      else replay.set(root, [attempt]);
    }
    const parents = all.filter((attempt) => !attempt.parentId)
      .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
    return parents.flatMap((attempt): HistoryRow[] => [
      { attempt },
      ...(replay.get(attempt.id) ?? [])
        .sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt))
        .map((child, index) => ({ attempt: child, round: index + 1 })),
    ]);
  }, [attempts.data]);

  const pageCount = Math.max(Math.ceil(rows.length / pageSize), 1);
  const current = Math.min(page, pageCount - 1);
  const visible = rows.slice(current * pageSize, current * pageSize + pageSize);

  if (!desktopAvailable()) return <section className="card empty"><p>请在桌面应用中查看听写记录。</p></section>;
  if (attempts.isLoading) return <p className="muted">正在读取听写记录…</p>;
  if (attempts.error) return <p className="notice danger" role="alert">{errorText(attempts.error)}</p>;
  if (!rows.length) return <section className="card empty"><p>还没有听写记录。</p></section>;

  return <div className="card answer-word-card">
    <div className="answer-word-list" ref={fit.ref}>
      <table className="answer-word-history">
        <thead><tr>
          <th scope="col">训练</th>
          <th scope="col">提交时间</th>
          <th scope="col">正确</th>
          <th scope="col">操作</th>
        </tr></thead>
        <tbody>
          {visible.map(({ attempt, round }) => {
            const wrong = attemptWrong(attempt).length;
            return <tr key={attempt.id}>
              <td className={round ? "answer-word-history-replay" : undefined}>
                {round ? `复盘 ${round}` : attempt.name}
              </td>
              <td className="answer-word-history-time">{formatSubmittedAt(attempt.submittedAt)}</td>
              <td className="answer-word-count">{attemptCorrect(attempt)} / {attempt.words.length}</td>
              <td className="answer-word-actions">
                {wrong > 0 && <Link className="button secondary"
                  to={`?view=dictation&kind=${attempt.kind}&code=${attempt.code}&speed=${attempt.speed}&replay=${attempt.id}`}>复盘</Link>}
              </td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    <Pagination page={current} pageCount={pageCount} onChange={setPage} label="记录分页" />
  </div>;
}
*/

// 2026-12-04：原记录视图按单元或专项显示累计错题，同一题只占一行。
// import { useState } from "react";
// 2026-12-04：累计错题共用一个播放器，重听图标沿用听写结果页的样式。
import { Volume2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { resourceFile } from "../../services/resourceDirectories";
import { Link, useSearchParams } from "react-router-dom";
import { desktopAvailable, errorText } from "../../services/desktop";
import { Pagination } from "../Pagination";
import { useFitRows } from "../useFitRows";
import { practiceKey, useAnswerWordAttempts } from "./attempts";
import type { AnswerWordPractice } from "./attempts";
import { ANSWER_WORDS_HINT, ANSWER_WORDS_MISSING, useAnswerWordIndex } from "./useAnswerWordBank";

export function MistakeHistory() {
  const [search, setSearch] = useSearchParams();
  const index = useAnswerWordIndex();
  const attempts = useAnswerWordAttempts();
  const kind = search.get("kind") === "category" ? "category" : "unit";
  const entries = (kind === "unit" ? index.data?.units : index.data?.categories) ?? [];
  const selected = entries.find((entry) => entry.code === search.get("code")) ?? entries[0];
  const practice = selected ? attempts.data?.get(practiceKey(kind, selected.code)) : undefined;

  if (!desktopAvailable()) return <section className="card empty"><p>请在桌面应用中查看累计错题。</p></section>;
  if (index.isLoading || attempts.isLoading) return <p className="muted">正在读取累计错题…</p>;
  const failure = index.error ?? attempts.error;
  if (failure) {
    const message = errorText(failure);
    if (message !== ANSWER_WORDS_MISSING) return <p className="notice danger" role="alert">{message}</p>;
  }

  const sequenceLabel = kind === "unit" ? "单元序号" : "专项序号";
  return <>
    <div className="answer-word-toolbar filter-with-actions">
      <nav className="listening-books" aria-label="错题范围">
        <Link to="?view=mistakes&kind=unit" aria-current={kind === "unit" ? "page" : undefined}>按单元</Link>
        <Link to="?view=mistakes&kind=category" aria-current={kind === "category" ? "page" : undefined}>按易丢分专项</Link>
      </nav>
      {selected && <label className="filter-choice answer-word-mistake-picker">
        <span>{sequenceLabel}</span>
        <select value={selected.code} onChange={(event) => setSearch({ view: "mistakes", kind, code: event.target.value })}>
          {entries.map((entry) => {
            const name = entry.name.replace(/\{[^}]*\}/g, "").trim();
            const sequence = kind === "category" ? entry.categoryNumber : entry.code;
            return <option key={entry.code} value={entry.code}>
              {sequence !== undefined && !name.includes(String(sequence)) ? `${sequence} · ${name}` : name}
            </option>;
          })}
        </select>
      </label>}
    </div>
    {selected ? <MistakeTable key={practiceKey(kind, selected.code)} practice={practice} />
      : <section className="card empty"><p>{ANSWER_WORDS_MISSING}</p><p className="muted">{ANSWER_WORDS_HINT}</p></section>}
  </>;
}

// 2026-12-04：按原题序号展示汇总，重复答错的题在题目后显示次数。
function MistakeTable({ practice }: { practice?: AnswerWordPractice }) {
  const [page, setPage] = useState(0);
  // 2026-12-04：切换题目时复用音频元素，并显示播放失败提示。
  const audio = useRef<HTMLAudioElement>(null);
  const [audioError, setAudioError] = useState("");
  const fit = useFitRows();
  const rows = Object.values(practice?.mistakes ?? {}).sort((a, b) => a.word.number - b.word.number);
  const pageCount = Math.max(Math.ceil(rows.length / fit.count), 1);
  const current = Math.min(page, pageCount - 1);
  const visible = rows.slice(current * fit.count, (current + 1) * fit.count);
  // if (!rows.length) return <section className="card empty"><p>当前练习暂无累计错题。</p></section>;
  // 2026-12-04：离开累计错题或切换单元时停止播放。
  const hasMistakes = rows.length > 0;
  useEffect(() => {
    const element = audio.current;
    return () => element?.pause();
  }, [hasMistakes]);
  if (!hasMistakes) return <section className="card empty"><p>当前练习暂无累计错题。</p></section>;

  // 2026-12-04：重听使用词库原音频，快速切换题目时忽略上一次播放中断。
  function listen(file: string) {
    const element = audio.current;
    if (!element) return;
    setAudioError("");
    element.src = resourceFile("answer-words", file);
    void element.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setAudioError("暂时无法播放这段音频。");
    });
  }

  return <div className="card answer-word-card">
    {/* 2026-12-04：列表各行使用同一播放器。 */}
    <audio hidden ref={audio} />
    {audioError && <p className="notice danger" role="alert">{audioError}</p>}
    <div className="answer-word-list" ref={fit.ref}>
      <table>
        <thead><tr><th scope="col">序号</th><th scope="col">题目</th></tr></thead>
        <tbody>
          {visible.map(({ word, count }) => <tr key={word.wordId}>
            <td className="answer-word-count">{word.number}</td>
            {/* <td>{word.text}{count > 1 && <span className="muted"> *{count}</span>}</td> */}
            {/* 2026-12-04：在答案和累计次数旁提供单题重听。 */}
            <td>
              {word.text}{count > 1 && <span className="muted"> *{count}</span>}
              {word.audio && <button type="button" className="text-button answer-word-mistake-audio"
                aria-label={`重听 ${word.text}`} onClick={() => listen(word.audio)}>
                <Volume2 size={14} aria-hidden="true" />
              </button>}
            </td>
          </tr>)}
        </tbody>
      </table>
    </div>
    <Pagination page={current} pageCount={pageCount} onChange={setPage} label="累计错题分页" />
  </div>;
}
