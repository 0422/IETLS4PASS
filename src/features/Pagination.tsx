// 2026-12-01：列表分页，页码可直接输入跳转，外观与词表分页一致。
import { useState } from "react";

export function Pagination({ page, pageCount, onChange, label }: {
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
  label: string;
}) {
  const [input, setInput] = useState<string>();
  const pages = Math.max(pageCount, 1);
  function jump(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = Number(input);
    if (!Number.isInteger(value) || value < 1 || value > pages) return;
    onChange(value - 1);
    setInput(undefined);
  }
  return <nav className="pagination" aria-label={label}>
    <button type="button" className="button secondary" disabled={page <= 0} onClick={() => onChange(page - 1)}>上一页</button>
    <form className="pagination-jump" onSubmit={jump}>
      <span aria-hidden="true">第</span>
      <input type="text" name="page" inputMode="numeric" enterKeyHint="go" autoComplete="off"
        size={String(pages).length} value={input ?? String(page + 1)}
        aria-label={`页码，共 ${pages} 页，输入后按回车跳转`} title={`输入 1 到 ${pages} 的页码后按回车`}
        disabled={pages === 1}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setInput(event.currentTarget.value)}
        onBlur={() => setInput(undefined)} />
      <span aria-hidden="true">/ {pages} 页</span>
    </form>
    <span className="sr-only" role="status">第 {page + 1} / {pages} 页</span>
    <button type="button" className="button secondary" disabled={page >= pages - 1} onClick={() => onChange(page + 1)}>下一页</button>
  </nav>;
}
