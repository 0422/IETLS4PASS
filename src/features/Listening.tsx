// 2026-11-29：听力目录只保留作答和查看，答完题后在同一页显示答案、解析和精听。
// 2026-11-29：移除独立的「详解」入口，交互只保留作答和已交卷两种状态。
// 2026-11-19：听力首页只读取题库和练习状态。
import { useQuery } from "@tanstack/react-query";
import { Headphones } from "lucide-react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
// 2026-11-20：分类链接和题目列表共用场景识别规则。
// 2026-11-20：场景和顺序视图复用单节操作与成绩。
// 2026-11-29：两种题库视图复用同一份题型摘要。
import { latestListeningResult, listeningPaperQuestionTypes, listeningRows, listeningScene, listeningScenes } from "../domain/listening";
import type { ListeningDocument, ListeningDraft, ListeningQuestionType, ListeningRow, ListeningScene } from "../domain/listening";
import { desktop, desktopAvailable, documentsKey, errorText, recordsKey } from "../services/desktop";
import { ListeningSection } from "./ListeningSection";
// 2026-11-20：读取求职和经营管理的真题目录。
// 2026-11-20：顺序视图按册列出四个 Test。
import { listeningBooks, listeningCatalogGroups, listeningOrderGroups } from "../domain/listeningCatalog";
// 2026-11-19：在题库列表自动同步目录，作答期间保持当前题源。
import { useFolderBankSync } from "../services/folderBanks";

// 2026-11-19：分类栏只展示实际场景和「全部」。
// 2026-11-20：分类栏仅显示指定场景，保留未筛选的题库视图。
type Category = ListeningScene | "全部";

// 2026-11-20：选中的书号随练习链接保留，退出后可返回同一册。
// 2026-11-27：已交卷记录用回看模式打开，答案和解析在练习页内展示。
function listeningLink(scene: Category, id?: string, mode?: "restart" | "result", book?: number) {
  const search = new URLSearchParams();
  if (book !== undefined) {
    search.set("view", "order");
    search.set("book", String(book));
  }
  // 2026-11-29：显式写入分类，scene=全部 表示用户清除了筛选。
  search.set("scene", scene);
  if (id) search.set("section", id);
  if (mode) search.set("mode", mode);
  return `/listening${search.size ? `?${search}` : ""}`;
}

export function Listening() {
  // 2026-11-19：分类和练习入口由链接驱动。
  const [search] = useSearchParams();
  const sync = useFolderBankSync("listening", !search.has("section") && !search.has("exam"));
  const enabled = desktopAvailable();
  const documents = useQuery({ queryKey: documentsKey("listening"), queryFn: () => desktop.documents<ListeningDocument>("listening"), enabled });
  const saved = useQuery({ queryKey: documentsKey("listening-drafts"), queryFn: () => desktop.documents<ListeningDraft>("listening-drafts"), enabled });
  const history = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled });
  const rows = listeningRows(documents.data ?? []);
  // 2026-11-29：按场景视图默认展示求职，scene=全部 时显示未筛选的全部题目。
  const requestedScene = search.get("scene");
  const scene: Category = requestedScene === "全部" ? "全部" : listeningScene(requestedScene ?? undefined) ?? "求职";
  // 2026-11-20：首次切到顺序视图选中剑雅20，保留当前场景供切回。
  const book = search.get("view") === "order"
    ? listeningBooks.find((item) => String(item) === search.get("book")) ?? listeningBooks[0] : undefined;
  const back = listeningLink(scene, undefined, undefined, book);
  const id = search.get("section");
  const bank = search.get("bank");
  const exam = search.get("exam");
  const open = rows.find((row) => row.id === id || (!id && row.bankId === bank && row.legacyExamId === exam));
  const mode = search.get("mode") ?? "practice";
  // 2026-11-19：只显示题库、草稿和成绩读取错误。
  const error = documents.error || saved.error || history.error || sync.error || sync.data?.[0];
  const drafts = new Map((saved.data ?? []).map((document) => [document.id, document.value]));
  // 2026-11-27：列表和回看共用交卷记录，以提交时间选出最近一次。
  const results = [...(history.data ?? [])].sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
  // 2026-12-10：同一节有多份题源时，优先保留可续做或有交卷记录的已关联题库。
  const recordedSources = new Set(results.filter(({ kind, bankId, examId }) => kind === "listening" && bankId && examId)
    .map(({ bankId, examId }) => JSON.stringify([bankId, examId])));
  const catalogRows = rows.map((row) => ({ row, priority: drafts.get(row.id)?.examId === row.examId ? 2
    : Number(recordedSources.has(JSON.stringify([row.bankId, row.examId])) || (row.legacyExamId !== undefined
      && recordedSources.has(JSON.stringify([row.bankId, row.legacyExamId])))) }))
    .sort((first, second) => second.priority - first.priority).map(({ row }) => row);

  // 2026-11-29：旧独立精听链接回到题库，由查看页打开精听。
  if (mode === "listen") return <Navigate replace to={back} />;

  if (open) {
    // 2026-11-27：回看只读取正式交卷记录，保留本节未交卷的草稿。
    // 2026-11-29：只有 /listening?mode=result 读取已交卷记录，旧 review 链接按作答处理。
  const practice = mode !== "result";
    if (practice && saved.isLoading) return <p className="muted">正在读取听力草稿…</p>;
    if (practice && saved.error) return <p className="notice danger" role="alert">{errorText(saved.error)} <Link to={back}>返回听力题库</Link></p>;
    // 2026-11-28：报告回到指定提交时，始终使用该次练习。
    const attemptId = search.get("attempt");
    const result = mode === "result" ? latestListeningResult(open, attemptId ? results.filter((record) => record.id === attemptId) : results) : undefined;
    if (mode === "result" && !result) {
      if (history.isLoading) return <p className="muted">正在读取交卷记录…</p>;
      return <p className="notice" role="status">{history.error ? errorText(history.error) : "本节暂无交卷记录。"} <Link to={back}>返回听力题库</Link></p>;
    }
    // 2026-11-27：题面和录音分开存放时，优先使用同册同节的精听资料。
    const alternateAudio = !result || open.book === undefined ? undefined : listeningOrderGroups(open.book, rows)
      .find(({ test }) => test === open.test)?.items.find(({ row }) => row?.section === open.section)?.audioRow;
    const intensiveRow = alternateAudio ?? open;
    const draft = drafts.get(open.id);
    // 2026-11-29：切换交卷记录时重新绑定本次练习的播放和标注状态。
    return <ListeningSection key={`${open.id}:${result?.id ?? (practice ? "practice" : mode)}`} row={open} mode={mode} draft={draft}
      back={back} result={result} intensiveRow={intensiveRow} />;
  }
  if (id || (bank && exam)) {
    if (documents.isLoading) return <p className="muted">正在读取听力题库…</p>;
    return <p className="notice" role="status">{documents.error ? errorText(documents.error) : "目录中找不到该 Section。"} <Link to={back}>返回听力题库</Link></p>;
  }

  const matching = scene === "全部" ? rows : rows.filter((row) => row.scene === scene);
  // const order = book !== undefined ? listeningOrderGroups(book, rows) : [];
  // 2026-12-10：顺序视图可以直接打开已恢复的草稿或回看。
  const order = book !== undefined ? listeningOrderGroups(book, catalogRows) : [];
  // 2026-11-20：顶栏切换题库视图，按顺序时在顶部横排显示各册。
  const views = <nav className="study-view-tabs" aria-label="听力题库视图">
    <Link to={listeningLink(scene, undefined, undefined, book ?? listeningBooks[0])} aria-current={book !== undefined ? "page" : undefined}>按顺序</Link>
    <Link to={listeningLink(scene)} aria-current={book === undefined ? "page" : undefined}>按场景</Link>
  </nav>;
  // 2026-11-29：在我的结果前显示本节的题型。
  const catalogHead = <thead><tr>
    <th scope="col">听力真题</th><th scope="col" className="listening-question-types">题型</th>
    <th scope="col">我的结果</th>
    {/* <th scope="col">练习答题</th> */}
    {/* 2026-12-09：与其他题库统一操作列名称。 */}
    <th scope="col" className="catalog-action-heading">操作</th>
  </tr></thead>;
  if (book !== undefined) return <>
    {views}
    <nav className="listening-books" aria-label="剑雅册数">
      {listeningBooks.map((item) => <Link key={item} to={listeningLink(scene, undefined, undefined, item)}
        aria-current={item === book ? "page" : undefined}>剑雅{item}</Link>)}
    </nav>
    {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
    {order.length ? <div className="card table-scroll listening-catalog">
      <table>
        {catalogHead}
        {order.map(({ test, items }) => <tbody key={test}>
          <tr className="listening-book-heading"><th colSpan={4}>Test {test}</th></tr>
          {items.map(({ key, title, row, subtitle }) => row
            ? <ListeningCatalogRow key={key} row={row} scene={scene} book={book} displayTitle={title} subtitle={subtitle}
                inProgress={drafts.get(row.id)?.examId === row.examId} result={latestListeningResult(row, results)} />
            : null)}
        </tbody>)}
      </table>
    </div> : <section className="card empty">
      <Headphones size={24} aria-hidden="true" />
      <p>{documents.isLoading ? "正在读取听力题库…" : "本册暂无题源资料。"}</p>
    </section>}
  </>;
  // 2026-11-20：预设目录和普通列表共用草稿、成绩与练习入口。
  // const groups = scene === "全部" ? undefined : listeningCatalogGroups(scene, rows);
  // 2026-12-10：按场景分组也优先使用有进度的题源。
  const groups = scene === "全部" ? undefined : listeningCatalogGroups(scene, catalogRows);
  const renderRow = (row: ListeningRow, displayTitle?: string) => <ListeningCatalogRow key={row.id} row={row}
    scene={scene} displayTitle={displayTitle} inProgress={drafts.get(row.id)?.examId === row.examId}
    result={latestListeningResult(row, results)} />;
  // 2026-11-20：听力分类放在左列，题目和读取状态放在右列。
  // 2026-11-20：按场景视图沿用原有列表，在其上方显示视图切换。
  return <>
    {views}
    <div className="listening-layout">
    {/* 2026-11-19：首页顶部直接显示场景导航。 */}
    <nav className="listening-scenes" aria-label="听力场景">
      {/* 2026-11-20：按指定顺序显示 16 个分类，再点当前分类可清除筛选。 */}
      {listeningScenes.map((category) => <Link key={category} to={listeningLink(scene === category ? "全部" : category)}
        aria-current={scene === category ? "page" : undefined} title={scene === category ? "再次点击清除筛选" : undefined}>
        {category}
      </Link>)}
    </nav>
    {/* 2026-11-20：表格、空状态和错误提示共用右列。 */}
    <div>
      {error && <p className="notice danger" role="alert">{errorText(error)}</p>}
      {/* 2026-11-29：只展示实际有题源的条目，缺失的预设节不再显示占位行。 */}
      {groups?.length || matching.length ? <div className="card table-scroll listening-catalog"><table>
        {/* 2026-11-20：表头明确标出听力练习的操作列。 */}
        {catalogHead}
        {groups?.length ? groups.map(({ book, items }) => <tbody key={book ?? "other"}>
          <tr className="listening-book-heading"><th colSpan={4}>{book === undefined ? "其他资料" : `剑雅${book}`}</th></tr>
          {items.map(({ title, row }) => row ? renderRow(row, title) : null)}
        </tbody>) : <tbody>{matching.map((row) => renderRow(row))}</tbody>}
      </table></div> : <section className="card empty">
        <Headphones size={24} />
        {/* 2026-11-19：空题库引导到设置中的本地目录选择器。 */}
        <p>{documents.isLoading ? "正在读取听力题库…" : rows.length ? "该场景下暂无题目。" : "请在设置中选择本机听力目录。"}</p>
      </section>}
    </div>
    </div>
  </>;
}

// 2026-11-29：同节多种题型用斜线连接，缺少题型资料时保留列位置。
function ListeningQuestionTypes({ types }: { types?: readonly ListeningQuestionType[] }) {
  return <td className="listening-question-types">{types?.length ? types.join("/")
    : <span className="muted" aria-label="暂无题型资料">—</span>}</td>;
}

// 2026-11-20：书号已在组标题显示时，行标题仅展示 Test 和 Part。
// 2026-11-20：顺序视图的副标题可从同节导出的资料读取。
function ListeningCatalogRow({ row, scene, inProgress, result, displayTitle, subtitle = row.subtitle, book }: {
  row: ListeningRow; scene: Category; inProgress: boolean; result: ReturnType<typeof latestListeningResult>;
  displayTitle?: string;
  subtitle?: string; book?: number;
}) {
  // 2026-11-29：结构化练习直接读取题目，文件题源读取已扫描的目录索引。
  const types = row.source.type === "paper"
    ? listeningPaperQuestionTypes(row.source.part) : row.source.entry.exportedListening?.questionTypes;
  return <tr>
    {/* 2026-11-20：副标题使用可用的本地资料内容。 */}
    <td><b>{displayTitle ?? row.title}</b>{subtitle && <small>{subtitle}</small>}{inProgress && <small>进行中</small>}</td>
    <ListeningQuestionTypes types={types} />
    <td className="listening-result">{result ? <Link
      to={`${listeningLink(scene, row.id, "result", book)}&attempt=${encodeURIComponent(result.id)}`}
      title="查看本节最近一次结果">{result.points}/10</Link>
      : <span className="muted" aria-label="尚未提交">—</span>}</td>
    {/* 2026-11-20：已关联题源的条目使用与待添加条目一致的操作栏。 */}
    {/* 2026-11-27：用同一条记录决定成绩显示和回看入口。 */}
    <td><ListeningActions scene={scene} row={row} inProgress={inProgress} book={book} hasResult={Boolean(result)} /></td>
  </tr>;
}

// 2026-11-29：按场景和按顺序的目录行只保留答题和查看，答案与解析随交卷结果展示。
/*
function ListeningActions({ scene, row, inProgress, book, hasResult }: {
  scene: Category; row?: ListeningRow; inProgress?: boolean; book?: number; hasResult?: boolean;
}) {
  return <div className="table-actions listening-row-actions">
    <ListeningAction label="答题" to={row?.potentialPractice ? listeningLink(scene, row.id, undefined, book) : undefined}
      hint={inProgress ? "继续作答" : "开始作答"} unavailable="缺少可作答的本节题目" />
    <ListeningAction label="查看" to={row && hasResult ? listeningLink(scene, row.id, "result", book) : undefined}
      hint="回看最近一次交卷" unavailable="本节暂无交卷记录" />
  </div>;
}

function ListeningAction({ label, to, hint, unavailable }: { label: string; to?: string; hint: string; unavailable: string }) {
  if (to) return <Link className="button secondary" to={to} title={hint}>{label}</Link>;
  return <span className="listening-unavailable-action" title={unavailable}>
    <button type="button" className="button secondary" aria-label={`${label}，${unavailable}`} disabled>{label}</button>
  </span>;
}
*/

// 2026-12-09：将继续作答明确写在主要入口上，交卷后再提供回看操作。
function ListeningActions({ scene, row, inProgress, book, hasResult }: {
  scene: Category; row: ListeningRow; inProgress: boolean; book?: number; hasResult: boolean;
}) {
  const label = inProgress ? "继续作答" : "开始作答";
  return <div className="catalog-row-actions">
    {row.potentialPractice ? <Link className="catalog-action catalog-action-main" data-resuming={inProgress || undefined}
      to={listeningLink(scene, row.id, undefined, book)} aria-label={`${label}：${row.title}`}>{label}</Link>
      : <span className="catalog-action-unavailable" title="缺少可作答的本节题目">
        <button className="catalog-action catalog-action-main" type="button" disabled
          aria-label={`${row.title}缺少可作答的题目`}>不可作答</button>
      </span>}
    {hasResult && <Link className="catalog-action" to={listeningLink(scene, row.id, "result", book)}
      aria-label={`回看结果：${row.title}`}>回看结果</Link>}
  </div>;
}
