// 2026-12-01：9988 听写训练的选择页，按单元或按易丢分专项进入常速/慢速听写。
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { desktopAvailable, errorText } from "../../services/desktop";
import { Pagination } from "../Pagination";
import { useFitRows } from "../useFitRows";
import { ANSWER_WORDS_HINT, ANSWER_WORDS_MISSING, useAnswerWordIndex } from "./useAnswerWordBank";
import type { AnswerWordEntry } from "./useAnswerWordBank";

// 名称里的 {64个数字} 已在词条列显示，列表里去掉。
function displayName(name: string) {
  return name.replace(/\{[^}]*\}/, "").replace(/\s+/g, " ").trim();
}

export function PracticeCatalog() {
  const [search] = useSearchParams();
  const index = useAnswerWordIndex();
  const list = useRef<HTMLDivElement>(null);
  const kind = search.get("kind") === "category" ? "category" : "unit";
  const [page, setPage] = useState(0);
  const pageSize = useFitRows(list);
  const entries = kind === "unit" ? index.data?.units ?? [] : index.data?.categories ?? [];
  const pageCount = Math.max(Math.ceil(entries.length / pageSize), 1);
  const current = Math.min(page, pageCount - 1);
  const visible = entries.slice(current * pageSize, current * pageSize + pageSize);

  useEffect(() => { setPage(0); }, [kind]);

  function link(entry: AnswerWordEntry, speed: "normal" | "slow") {
    const query = new URLSearchParams({ view: "dictation", kind, code: entry.code, speed });
    return `?${query}`;
  }

  if (!desktopAvailable()) return <section className="card empty">
    <p>请在桌面应用中开始 9988 听写训练。</p>
  </section>;
  if (index.isLoading) return <p className="muted">正在读取训练目录…</p>;
  if (index.error) return <p className="notice danger" role="alert">{errorText(index.error)}</p>;
  if (!entries.length) return <section className="card empty"><p>{ANSWER_WORDS_MISSING}</p><p className="muted">{ANSWER_WORDS_HINT}</p></section>;

  return <>
    <nav className="listening-books" aria-label="训练方式">
      <Link to="?view=practice&kind=unit" aria-current={kind === "unit" ? "page" : undefined}>按单元</Link>
      <Link to="?view=practice&kind=category" aria-current={kind === "category" ? "page" : undefined}>按易丢分专项</Link>
    </nav>
    <div className="card answer-word-card">
      <div className="answer-word-list" ref={list}>
        <table className="answer-word-catalog">
          <thead><tr>
            <th scope="col">{kind === "unit" ? "单元" : "专项"}</th>
            <th scope="col">词条</th>
            <th scope="col">听写</th>
          </tr></thead>
          <tbody>
            {visible.map((entry) => <tr key={entry.code}>
              <td>{displayName(entry.name)}</td>
              <td className="answer-word-count">{entry.count ?? ""}</td>
              <td className="answer-word-actions">
                <Link className="button secondary" to={link(entry, "normal")}>常速</Link>
                <Link className="button secondary" to={link(entry, "slow")}>慢速</Link>
              </td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <Pagination page={current} pageCount={pageCount} onChange={setPage} label="训练分页" />
    </div>
  </>;
}
