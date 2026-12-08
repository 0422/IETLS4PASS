// 2026-12-01：9988 听写训练的选择页，按单元或按易丢分专项进入常速/慢速听写。
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { desktopAvailable, errorText } from "../../services/desktop";
import { Pagination } from "../Pagination";
import { useFitRows } from "../useFitRows";
// 2026-12-04：在练习列表显示上次完整听写和剩余错题。
import { attemptCorrect, practiceKey, useAnswerWordAttempts } from "./attempts";
import { ANSWER_WORDS_HINT, ANSWER_WORDS_MISSING, useAnswerWordIndex } from "./useAnswerWordBank";
import type { AnswerWordEntry } from "./useAnswerWordBank";

// 名称里的 {64个数字} 已在词条列显示，列表里去掉。
function displayName(name: string) {
  return name.replace(/\{[^}]*\}/, "").replace(/\s+/g, " ").trim();
}

export function PracticeCatalog() {
  const [search] = useSearchParams();
  const index = useAnswerWordIndex();
  // 2026-12-04：读取各单元或专项的最新练习状态。
  const attempts = useAnswerWordAttempts();
  const kind = search.get("kind") === "category" ? "category" : "unit";
  const [page, setPage] = useState(0);
  const fit = useFitRows();
  const pageSize = fit.count;
  const entries = kind === "unit" ? index.data?.units ?? [] : index.data?.categories ?? [];
  const pageCount = Math.max(Math.ceil(entries.length / pageSize), 1);
  const current = Math.min(page, pageCount - 1);
  const visible = entries.slice(current * pageSize, current * pageSize + pageSize);

  useEffect(() => { setPage(0); }, [kind]);

  function link(entry: AnswerWordEntry, speed: "normal" | "slow") {
    const query = new URLSearchParams({ view: "dictation", kind, code: entry.code, speed });
    return `?${query}`;
  }

  // 2026-12-04：结果页和错题练习通过同一个听写页面打开。
  function savedLink(entry: AnswerWordEntry, mode: "result" | "replay") {
    return `?${new URLSearchParams({ view: "dictation", kind, code: entry.code, mode })}`;
  }

  if (!desktopAvailable()) return <section className="card empty">
    <p>请在桌面应用中开始 9988 听写训练。</p>
  </section>;
  // if (index.isLoading) return <p className="muted">正在读取训练目录…</p>;
  // if (index.error) return <p className="notice danger" role="alert">{errorText(index.error)}</p>;
  // 2026-12-04：目录与最近练习读取完成后再显示训练表。
  if (index.isLoading || attempts.isLoading) return <p className="muted">正在读取训练目录…</p>;
  const failure = index.error ?? attempts.error;
  if (failure) return <p className="notice danger" role="alert">{errorText(failure)}</p>;
  if (!entries.length) return <section className="card empty"><p>{ANSWER_WORDS_MISSING}</p><p className="muted">{ANSWER_WORDS_HINT}</p></section>;

  return <>
    <nav className="listening-books" aria-label="训练方式">
      <Link to="?view=practice&kind=unit" aria-current={kind === "unit" ? "page" : undefined}>按单元</Link>
      <Link to="?view=practice&kind=category" aria-current={kind === "category" ? "page" : undefined}>按易丢分专项</Link>
    </nav>
    <div className="card answer-word-card">
      <div className="answer-word-list" ref={fit.ref}>
        <table className="answer-word-catalog">
          <thead><tr>
            <th scope="col">{kind === "unit" ? "单元" : "专项"}</th>
            <th scope="col">词条</th>
            {/* 2026-12-04：使用答对数和总题数展示最近一次完整听写。 */}
            <th scope="col">正确率</th>
            {/* <th scope="col">听写</th> */}
            {/* 2026-12-04：常速和慢速共用居中表头，结果操作单列。 */}
            <th scope="col" className="answer-word-speed">听写</th>
            {/* <th scope="col">结果</th> */}
            {/* 2026-12-04：结果表头与下方操作按钮共用居中对齐。 */}
            <th scope="col" className="answer-word-result">结果</th>
          </tr></thead>
          <tbody>
            {/* {visible.map((entry) => <tr key={entry.code}> */}
            {/* 2026-12-04：每行提供重新训练、查看结果及错题练习入口。 */}
            {visible.map((entry) => {
              const practice = attempts.data?.get(practiceKey(kind, entry.code));
              const latest = practice?.latest;
              return <tr key={entry.code}>
                <td>{displayName(entry.name)}</td>
                <td className="answer-word-count">{entry.count ?? ""}</td>
                <td className="answer-word-count">{latest ? `${attemptCorrect(latest)} / ${latest.words.length}` : "—"}</td>
                {/* <td className="answer-word-actions"> */}
                {/* 2026-12-04：将两个语速按钮作为一组与表头居中对齐。 */}
                <td className="answer-word-speed">
                  <div className="answer-word-speed-buttons">
                    <Link className="button secondary" to={link(entry, "normal")}>常速</Link>
                    {/* <Link className="button secondary" to={link(entry, "slow")}>慢速</Link> */}
                    {/* 2026-12-07：原慢速入口改为手动点播，兼容原链接参数。 */}
                    <Link className="button secondary" to={link(entry, "slow")}>点播</Link>
                  </div>
                </td>
                {/* <td className="answer-word-actions"> */}
                {/* 2026-12-04：居中排列结果操作，并缩短错题按钮的名称。 */}
                <td className="answer-word-actions answer-word-result">
                  {/*
                  <Link className="button secondary" to={link(entry, "normal")}>常速</Link>
                  <Link className="button secondary" to={link(entry, "slow")}>慢速</Link>
                  */}
                  {latest && <Link className="button secondary" to={savedLink(entry, "result")}>查看</Link>}
                  {/* {Boolean(practice?.pending.length) && <Link className="button secondary" to={savedLink(entry, "replay")}>错题练习</Link>} */}
                  {Boolean(practice?.pending.length) && <Link className="button secondary" to={savedLink(entry, "replay")}>错题</Link>}
                </td>
                {/* </tr>)} */}
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      <Pagination page={current} pageCount={pageCount} onChange={setPage} label="训练分页" />
    </div>
  </>;
}
