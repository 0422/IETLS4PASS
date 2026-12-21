// 2026-11-19：按题库来源、分篇、练习状态和关键词浏览完整阅读题库。
// 2026-11-19：题库配置切换保存至本机，目录题库支持资源状态和重开。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-11-20：阅读题库保留单篇练习、续做和回放入口。
import { BookOpen, Search } from "lucide-react";
// 2026-11-23：打开当前篇目的得分历史浮层，复用正式提交记录。
// 2026-12-20：练习次数和得分均可进入同一份按作答 ID 定位的历史。
// import { useMemo, useState } from "react";
// 2026-12-20：筛选写入当前路由，滚动和焦点只在本次阅读往返中恢复。
import { useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { ReadingHistory } from "./reading/ReadingHistory";
// import { Link } from "react-router-dom";
import { Link, useSearchParams } from "react-router-dom";
// 2026-11-19：题库显示按题目和来源保存的复习计划，以及有原始作答的回放入口。
import { dateText, usableScore } from "../domain/records";
// import { reviewPlanId, type ReviewPlan } from "../domain/readingReview";
import { readingPlansFor, type ReviewPlan } from "../domain/readingReview";
import type { PracticeDraft } from "../domain/types";
import { importedEntries, MAIN_BANK, readingRecordsFor, useBankIndex, useCustomBanks, useSelectedReadingBank } from "../services/banks";
import { desktop, desktopAvailable, documentsKey, errorText, recordsKey } from "../services/desktop";
// 2026-11-19：在阅读题库中更新已绑定的本机文件。
import { useFolderBankSync } from "../services/folderBanks";

export interface LibraryPosition {
  bankId: string;
  query: string;
  examId: string;
  row: number;
  top: number;
  left: number;
}

// export function Library() {
export function Library({ position }: { position: MutableRefObject<LibraryPosition | null> }) {
  const [returning, setReturning] = useState(() => position.current);
  const [params, setParams] = useSearchParams();
  const table = useRef<HTMLTableElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const restored = useRef(false);
  const index = useBankIndex();
  const cache = useQueryClient();
  const banks = useCustomBanks();
  const sync = useFolderBankSync("reading");
  const records = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled: desktopAvailable() });
  const drafts = useQuery({ queryKey: documentsKey("drafts"), queryFn: () => desktop.documents<PracticeDraft>("drafts"), enabled: desktopAvailable() });
  const plans = useQuery({ queryKey: documentsKey("review-plans"), queryFn: () => desktop.documents<ReviewPlan>("review-plans"), enabled: desktopAvailable() });
  const preference = useSelectedReadingBank();
  const bankId = preference.data && (preference.data === MAIN_BANK || banks.data?.some((bank) => bank.id === preference.data))
    ? preference.data : MAIN_BANK;
  const switchBank = useMutation({
    mutationFn: (id: string) => desktop.put("settings", "reading-bank", id),
    // onSuccess: () => cache.invalidateQueries({ queryKey: documentsKey("settings") }),
    onSuccess: async () => {
      position.current = null;
      setReturning(null);
      setParams({}, { replace: true });
      await cache.invalidateQueries({ queryKey: documentsKey("settings") });
    },
  });
  // const [category, setCategory] = useState("all");
  // const [status, setStatus] = useState("all");
  // const [search, setSearch] = useState("");
  // const [sort, setSort] = useState("source");
  const origin = returning?.bankId === bankId ? returning : null;
  const raw = !params.size && origin ? new URLSearchParams(origin.query) : params;
  const filters = raw.has("bank") && raw.get("bank") !== bankId ? new URLSearchParams() : raw;
  const category = ["P1", "P2", "P3"].find((value) => value === filters.get("category")) ?? "all";
  const status = ["new", "draft", "complete", "due"].find((value) => value === filters.get("status")) ?? "all";
  const sort = ["title", "difficulty"].find((value) => value === filters.get("sort")) ?? "source";
  const search = filters.get("q") ?? "";
  function queryFor(values: { category?: string; status?: string; sort?: string; q?: string }) {
    const next = { category, status, sort, q: search, ...values };
    const query = new URLSearchParams();
    if (next.category !== "all") query.set("category", next.category);
    if (next.status !== "all") query.set("status", next.status);
    if (next.sort !== "source") query.set("sort", next.sort);
    if (next.q) query.set("q", next.q);
    if (query.size) query.set("bank", bankId);
    return query;
  }
  function filter(values: Parameters<typeof queryFor>[0]) {
    setReturning(null);
    setParams(queryFor(values), { replace: true });
  }
  // 2026-11-23：得分弹窗独立于列表布局，并随正式成绩刷新。
  const [scoreExam, setScoreExam] = useState<{ id: string; title: string } | null>(null);
  // const scoreDialog = useRef<HTMLDialogElement>(null);

  const chosenBank = banks.data?.find((bank) => bank.id === bankId);
  const entries = bankId === MAIN_BANK ? index.data?.entries ?? [] : chosenBank ? importedEntries(chosenBank.value) : [];
  const attempted = useMemo(() => readingRecordsFor(bankId, records.data ?? [], index.data, banks.data ?? []),
    [bankId, records.data, index.data, banks.data]);
  // const scoreHistory = scoreExam ? attempted.get(scoreExam.id) ?? [] : [];

  const inProgress = new Set((drafts.data ?? []).filter((draft) => draft.value.bankId === bankId)
    .map((draft) => draft.value.examId));
  const stateOf = (id: string) => inProgress.has(id) ? "draft" : attempted.has(id) ? "complete" : "new";
  // const replaySources = new Set((records.data ?? []).map((record) => record.id));
  // const review = new Map(plans.data?.filter(({ value }) => replaySources.has(value.recordId)).map(({ id, value }) => [id, value] as const));
  const review = useMemo(() => readingPlansFor(bankId, attempted, plans.data ?? []), [bankId, attempted, plans.data]);
  const dueTime = Date.now();
  // const lookup = (examId: string) => review.get(reviewPlanId(bankId, examId));
  const lookup = (examId: string) => review.get(examId);
  const due = (examId: string) => Date.parse(lookup(examId)?.nextReview ?? "") <= dueTime;
  const visible = entries.filter((entry) => (category === "all" || entry.category === category)
    && (status === "all" || (status === "due" ? due(entry.examId) : status === stateOf(entry.examId)))
    && [entry.title, entry.examId, entry.frequency, entry.filename, entry.pdfFilename].some((value) => value?.toLowerCase().includes(search.trim().toLowerCase())));
  if (sort === "title") visible.sort((a, b) => a.title.localeCompare(b.title, "en"));
  if (sort === "difficulty") visible.sort((a, b) => (a.difficultyScore ?? Infinity) - (b.difficultyScore ?? Infinity));
  const error = index.error || banks.error || records.error || drafts.error || plans.error || preference.error || switchBank.error
    || sync.error || sync.data?.[0];

  // 2026-12-20：等待实际题库和最新计划就绪，避免在旧列表上抢先定位。
  const query = queryFor({}).toString();
  const pending = [preference, banks, sync, index, plans, records, drafts].some((result) => result.isFetching);
  useLayoutEffect(() => {
    if (pending || switchBank.isPending || preference.error || banks.error) return;
    if (params.toString() !== query) setParams(query, { replace: true });
    if (restored.current) return;
    restored.current = true;
    position.current = null;
    const list = table.current;
    if (!list || !origin || origin.query !== query) return;
    const exact = visible.findIndex((entry) => entry.examId === origin.examId);
    const row = list.tBodies[0].rows[exact < 0 ? Math.min(origin.row, visible.length - 1) : exact];
    const main = list.closest("main");
    if (main) main.scrollTop = origin.top;
    if (list.parentElement) list.parentElement.scrollLeft = origin.left;
    const target = row?.querySelector<HTMLAnchorElement>(status === "due" ? ".reading-review-link" : ".exam-link");
    if (!target) searchInput.current?.focus();
    else {
      target.focus({ preventScroll: true });
      if (exact < 0) target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [pending, switchBank.isPending, preference.error, banks.error, params, query, setParams, origin, position, visible, status]);
  const reviewed = origin && status === "due" && !due(origin.examId) ? lookup(origin.examId) : undefined;

  return <>
    <div className="filter-bar filter-with-actions library-filters">
      {/* <label className="search-field"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索标题或题目编号" aria-label="搜索题目" /></label> */}
      <label className="search-field"><Search size={18} /><input ref={searchInput} value={search} onChange={(event) => filter({ q: event.target.value })} placeholder="搜索标题或题目编号" aria-label="搜索题目" /></label>
      <label className="filter-choice">题库<select value={bankId} disabled={switchBank.isPending} onChange={(event) => switchBank.mutate(event.target.value)}>
        <option value={MAIN_BANK}>默认阅读题库</option>
        {banks.data?.map((bank) => <option key={bank.id} value={bank.id}>{bank.value.title}</option>)}
      </select></label>
      {/* <label>分篇<select value={category} onChange={(event) => setCategory(event.target.value)}> */}
      <label>分篇<select value={category} onChange={(event) => filter({ category: event.target.value })}>
        <option value="all">全部</option><option>P1</option><option>P2</option><option>P3</option>
      </select></label>
      {/* <label>进度<select value={status} onChange={(event) => setStatus(event.target.value)}> */}
      <label>进度<select value={status} onChange={(event) => filter({ status: event.target.value })}>
        <option value="all">全部</option><option value="new">待练习</option><option value="draft">进行中</option><option value="complete">已练习</option>
        <option value="due">到期复习</option>
      </select></label>
      {/* <label>排序<select value={sort} onChange={(event) => setSort(event.target.value)}> */}
      <label>排序<select value={sort} onChange={(event) => filter({ sort: event.target.value })}>
        <option value="source">题库顺序</option><option value="title">标题</option><option value="difficulty">难度分升序</option>
      </select></label>
    </div>
    {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
    {/* <div className="list-caption"><b>{visible.length}</b> / {entries.length} 篇阅读</div> */}
    <div className="list-caption"><b>{visible.length}</b> / {entries.length} 篇阅读
      {reviewed && <span role="status"> · {reviewed.title} 下次复习 {dateText(reviewed.nextReview)}</span>}
    </div>
    <div className="card table-scroll">
      {/* <table> */}
      <table ref={table}>
        {/* 2026-11-23：成绩列按时间显示最近一次提交，点击可查看该篇各次得分。 */}
        {/* <thead><tr><th>篇目</th><th>分篇</th><th>频率</th><th>进度</th><th>得分</th><th>操作</th></tr></thead> */}
        {/* 2026-12-09：操作列按四科题库共用的方式对齐。 */}
        <thead><tr><th>篇目</th><th>分篇</th><th>频率</th><th>进度</th><th>得分</th><th className="catalog-action-heading">操作</th></tr></thead>
        {/* <tbody>{visible.map((entry) => { */}
        <tbody>{visible.map((entry, row) => {
          const route = `/reading/${encodeURIComponent(bankId)}/${encodeURIComponent(entry.examId)}`;
          const plan = lookup(entry.examId);
          const local = chosenBank?.value.catalog?.entries.find((row) => row.examId === entry.examId);
          const attempts = attempted.get(entry.examId);
          const latest = attempts?.[0];
          const score = latest && usableScore(latest) ? `${latest.points} / ${latest.possible}` : "—";
          // 2026-12-09：明确区分纯资料、桌面草稿和可开始作答的篇目。
          const isPdf = local?.kind === "pdf";
          const resuming = !isPdf && inProgress.has(entry.examId);
          const actionLabel = isPdf ? "查看资料" : resuming ? "继续作答" : "开始作答";
          // 2026-12-21：到期入口从空答卷开始，普通回放不再调整间隔。
          // const replayLabel = due(entry.examId) ? "回放 · 已到期" : "回放";
          const replayLabel = due(entry.examId) ? "到期复测" : "回放";
          // return <tr key={entry.examId}>
          return <tr key={entry.examId} onClickCapture={(event) => {
            if (!(event.target instanceof Element) || !event.target.closest("a,button")) return;
            position.current = { bankId, query, examId: entry.examId, row,
              top: event.currentTarget.closest("main")?.scrollTop ?? 0, left: table.current?.parentElement?.scrollLeft ?? 0 };
          }}>
            <td><Link className="exam-link" to={route}><BookOpen size={17} /><span>{entry.title}</span></Link></td>
            <td><span className="category">{entry.category}</span></td>
            <td>{entry.frequency ?? "—"}</td>
            {/* <td>{stateOf(entry.examId) === "draft" ? "进行中" : attempts ? `已练 ${attempts.length} 次` : "待练习"}</td> */}
            <td>{resuming && "进行中 "}{attempts ? <button type="button" className="text-button" aria-haspopup="dialog"
              onClick={() => setScoreExam({ id: entry.examId, title: entry.title })}>历史 · {attempts.length} 次</button>
              : !resuming && "待练习"}</td>
            <td className="reading-score">{latest ? <button type="button" className="text-button" aria-haspopup="dialog"
              aria-label={`${entry.title}，最近得分 ${score}，查看提交历史`} onClick={() => {
                setScoreExam({ id: entry.examId, title: entry.title });
                // scoreDialog.current?.showModal();
              }}>{score}</button> : score}</td>
            {/* <td><div className="table-actions">
              <Link to={route}>{local?.kind === "pdf" ? "查看资料" : inProgress.has(entry.examId) ? "继续" : "练习"}</Link>
              {local?.kind !== "pdf" && <Link to={`${route}?mode=study`}>背题</Link>}
              {plan && <Link to={`${route}?mode=replay&record=${encodeURIComponent(plan.recordId)}`}
                title={`下次复习 ${dateText(plan.nextReview)}`}>{due(entry.examId) ? "回放 · 已到期" : "回放"}</Link>}
            </div></td> */}
            {/* 2026-12-09：把作答或资料入口放在首位，背题与回放使用轻量操作样式。 */}
            <td><div className="catalog-row-actions">
              <Link className="catalog-action catalog-action-main" data-resuming={resuming || undefined} to={route}
                aria-label={`${actionLabel}：${entry.title}`}>{actionLabel}</Link>
              {!isPdf && <Link className="catalog-action" to={`${route}?mode=study`}
                aria-label={`背题：${entry.title}`}>背题</Link>}
              {/* {plan && <Link className="catalog-action" to={`${route}?mode=replay&record=${encodeURIComponent(plan.recordId)}`} */}
              {/* 2026-12-21：到期前不自动跳转到复测。 */}
              {/* {plan && <Link className="catalog-action reading-review-link" to={`${route}?mode=replay&record=${encodeURIComponent(plan.recordId)}`} */}
              {plan && <Link className="catalog-action reading-review-link" to={`${route}?mode=replay&record=${encodeURIComponent(plan.recordId)}${due(entry.examId) ? "&retest=1" : ""}`}
                title={`下次复习 ${dateText(plan.nextReview)}`} aria-label={`${replayLabel}：${entry.title}`}>
                {replayLabel}
              </Link>}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
      {!visible.length && <p className="empty">{index.isLoading ? "正在读取题库…" : "没有符合条件的阅读题目。"}</p>}
    </div>
    {/* 2026-11-23：查看某篇完整成绩，打开时不改变列表行高。 */}
    {/* <dialog ref={scoreDialog} className="card reading-score-dialog" aria-labelledby="reading-score-title" onClose={() => setScoreExam(null)}>
      <div className="section-heading">
        <h2 id="reading-score-title">得分记录</h2>
        <button type="button" className="button secondary" onClick={() => scoreDialog.current?.close()}>关闭</button>
      </div>
      {scoreExam && <>
        <p className="muted">{scoreExam.title}</p>
        {scoreHistory.length ? <table>
           <thead><tr><th scope="col">提交时间</th><th scope="col">得分</th></tr></thead>
           2026-12-19：从各次阅读成绩直接查看该次回放与已有报告。
          <thead><tr><th scope="col">提交时间</th><th scope="col">得分</th><th scope="col">历史记录</th></tr></thead>
          <tbody>{scoreHistory.map((record) => <tr key={record.id}>
            <td>{dateText(record.submittedAt)}</td>
            <td className="reading-score">{usableScore(record) ? `${record.points} / ${record.possible}` : "—"}</td>
            <td><Link to={`/reading/${encodeURIComponent(record.bankId ?? MAIN_BANK)}/${encodeURIComponent(record.examId ?? scoreExam.id)}?mode=replay&record=${encodeURIComponent(record.id)}`}>查看回放</Link></td>
          </tr>)}</tbody>
        </table> : <p className="empty">没有可用的提交记录。</p>}
      </>}
    </dialog> */}
    {scoreExam && <ReadingHistory bankId={bankId} examId={scoreExam.id} title={scoreExam.title} onClose={() => setScoreExam(null)} />}
  </>;
}
