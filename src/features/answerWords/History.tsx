// 2026-12-01：9988 听写记录，完整听写下面挂着它的多轮错词复盘。
import { useMemo, useRef, useState } from "react";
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
  const list = useRef<HTMLDivElement>(null);
  const pageSize = useFitRows(list);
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
    <div className="answer-word-list" ref={list}>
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
