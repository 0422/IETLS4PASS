// 2026-11-29：听力目录只保留作答和查看，答完题后在同一页显示答案、解析和精听。
// 2026-11-29：移除独立的「详解」入口，交互只保留作答和已交卷两种状态。
// 2026-11-19：听力首页只读取题库和练习状态。
import { useQuery } from "@tanstack/react-query";
import { Headphones } from "lucide-react";
// import { Link, Navigate, useSearchParams } from "react-router-dom";
// 2026-12-13：题型和页码保存在题库地址中，回看后可返回原分类。
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import type { ReactNode } from "react";
// 2026-11-20：分类链接和题目列表共用场景识别规则。
// 2026-11-20：场景和顺序视图复用单节操作与成绩。
// 2026-11-29：两种题库视图复用同一份题型摘要。
// import { latestListeningResult, listeningPaperQuestionTypes, listeningRows, listeningScene, listeningScenes } from "../domain/listening";
// 2026-12-13：三种视图的题型列与题型筛选共用题库摘要。
import { latestListeningResult, listeningQuestionTypes, listeningRowQuestionTypes, listeningRows, listeningScene, listeningScenes } from "../domain/listening";
import type { ListeningDocument, ListeningDraft, ListeningQuestionType, ListeningRow, ListeningScene } from "../domain/listening";
import { desktop, desktopAvailable, documentsKey, errorText, recordsKey } from "../services/desktop";
import { ListeningSection } from "./ListeningSection";
// 2026-11-20：读取求职和经营管理的真题目录。
// 2026-11-20：顺序视图按册列出四个 Test。
import { listeningBooks, listeningCatalogGroups, listeningOrderGroups } from "../domain/listeningCatalog";
// 2026-11-19：在题库列表自动同步目录，作答期间保持当前题源。
import { useFolderBankSync } from "../services/folderBanks";
// 2026-12-13：按题型列表沿用工作区的动态行数和分页控件。
import { Pagination } from "./Pagination";
import { useFitRows } from "./useFitRows";
// 2026-12-13：顺序、场景、题型三种列表使用统一的剑雅册数设置。
import { isVisibleCambridgeBook } from "../domain/cambridgeBookVisibility";
import { useShowCambridgeBooks5To9 } from "../services/practiceCatalogSettings";

// 2026-11-19：分类栏只展示实际场景和「全部」。
// 2026-11-20：分类栏仅显示指定场景，保留未筛选的题库视图。
type Category = ListeningScene | "全部";
// 2026-12-13：题型视图保留原目录中缺少题型标签的资料。
type TypeCategory = ListeningQuestionType | "未标注";
type TypeCatalogLocation = { category: TypeCategory; page: number };
const typeCategories = [...listeningQuestionTypes, "未标注"] as const;

// 2026-11-20：选中的书号随练习链接保留，退出后可返回同一册。
// 2026-11-27：已交卷记录用回看模式打开，答案和解析在练习页内展示。
// function listeningLink(scene: Category, id?: string, mode?: "restart" | "result", book?: number) {
// 2026-12-13：从题型页进入作答和回看时携带原题型、页码。
function listeningLink(scene: Category, id?: string, mode?: "restart" | "result", book?: number, typeCatalog?: TypeCatalogLocation) {
  const search = new URLSearchParams();
  // if (book !== undefined) {
  if (typeCatalog) {
    search.set("view", "type");
    search.set("type", typeCatalog.category);
    if (typeCatalog.page > 0) search.set("page", String(typeCatalog.page + 1));
  } else if (book !== undefined) {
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
  // 2026-12-13：列表按可见题库生成，作答和回看入口仍从完整题库按原题号定位。
  const cambridgeBooks = useShowCambridgeBooks5To9();
  const showBooks5To9 = cambridgeBooks.data ?? true;
  const visibleRows = rows.filter((row) => isVisibleCambridgeBook(row.book, showBooks5To9));
  const visibleBooks = listeningBooks.filter((number) => isVisibleCambridgeBook(number, showBooks5To9));
  // 2026-11-29：按场景视图默认展示求职，scene=全部 时显示未筛选的全部题目。
  const requestedScene = search.get("scene");
  const scene: Category = requestedScene === "全部" ? "全部" : listeningScene(requestedScene ?? undefined) ?? "求职";
  // 2026-11-20：首次切到顺序视图选中剑雅20，保留当前场景供切回。
  const book = search.get("view") === "order"
    // ? listeningBooks.find((item) => String(item) === search.get("book")) ?? listeningBooks[0] : undefined;
    // 2026-12-13：原先选中 5–9 时，关闭开关后回到可展示的第一册。
    ? visibleBooks.find((item) => String(item) === search.get("book")) ?? visibleBooks[0] : undefined;
  // const back = listeningLink(scene, undefined, undefined, book);
  // 2026-12-13：包括直接打开已保存链接时的题型与分页恢复。
  const requestedPage = Number(search.get("page"));
  const typeCatalog = search.get("view") === "type" ? {
    category: typeCategories.find((value) => value === search.get("type")) ?? listeningQuestionTypes[0],
    page: Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage - 1 : 0,
  } : undefined;
  const back = listeningLink(scene, undefined, undefined, book, typeCatalog);
  const id = search.get("section");
  const bank = search.get("bank");
  const exam = search.get("exam");
  const open = rows.find((row) => row.id === id || (!id && row.bankId === bank && row.legacyExamId === exam));
  const mode = search.get("mode") ?? "practice";
  // 2026-11-19：只显示题库、草稿和成绩读取错误。
  // const error = documents.error || saved.error || history.error || sync.error || sync.data?.[0];
  // 2026-12-13：题库设置读写错误沿用列表提示。
  const error = documents.error || saved.error || history.error || sync.error || sync.data?.[0] || cambridgeBooks.error;
  const drafts = new Map((saved.data ?? []).map((document) => [document.id, document.value]));
  // 2026-11-27：列表和回看共用交卷记录，以提交时间选出最近一次。
  const results = [...(history.data ?? [])].sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
  // 2026-12-10：同一节有多份题源时，优先保留可续做或有交卷记录的已关联题库。
  const recordedSources = new Set(results.filter(({ kind, bankId, examId }) => kind === "listening" && bankId && examId)
    .map(({ bankId, examId }) => JSON.stringify([bankId, examId])));
  // const catalogRows = rows.map((row) => ({ row, priority: drafts.get(row.id)?.examId === row.examId ? 2
  // 2026-12-13：按顺序和场景分组都从筛选过的列表匹配题源。
  const catalogRows = visibleRows.map((row) => ({ row, priority: drafts.get(row.id)?.examId === row.examId ? 2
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
    // 2026-12-12：题面和听力原文来自不同资料时，只关联同册、同 Test、同一节的导出题源。
    const assistantTranscriptRow = open.book !== undefined && open.test !== undefined ? rows.find((row) =>
      row.id !== open.id && row.book === open.book && row.test === open.test && row.section === open.section
      && row.source.type === "folder" && row.source.entry.exportedListening) : undefined;
    const draft = drafts.get(open.id);
    // 2026-11-29：切换交卷记录时重新绑定本次练习的播放和标注状态。
    // return <ListeningSection key={`${open.id}:${result?.id ?? (practice ? "practice" : mode)}`} row={open} mode={mode} draft={draft}
    //   back={back} result={result} intensiveRow={intensiveRow} />;
    // 2026-12-12：助手可读取同节原文，与精听侧栏的录音选择独立。
    return <ListeningSection key={`${open.id}:${result?.id ?? (practice ? "practice" : mode)}`} row={open} mode={mode} draft={draft}
      back={back} result={result} intensiveRow={intensiveRow} assistantTranscriptRow={assistantTranscriptRow} />;
  }
  if (id || (bank && exam)) {
    if (documents.isLoading) return <p className="muted">正在读取听力题库…</p>;
    return <p className="notice" role="status">{documents.error ? errorText(documents.error) : "目录中找不到该 Section。"} <Link to={back}>返回听力题库</Link></p>;
  }

  // const matching = scene === "全部" ? rows : rows.filter((row) => row.scene === scene);
  // 2026-12-13：首次读取设置时等待结果，避免短暂展示已隐藏册数。
  if (cambridgeBooks.isLoading) return <p className="muted" role="status">正在读取题库设置…</p>;
  const matching = scene === "全部" ? visibleRows : visibleRows.filter((row) => row.scene === scene);
  // const order = book !== undefined ? listeningOrderGroups(book, rows) : [];
  // 2026-12-10：顺序视图可以直接打开已恢复的草稿或回看。
  const order = book !== undefined ? listeningOrderGroups(book, catalogRows) : [];
  // 2026-11-20：顶栏切换题库视图，按顺序时在顶部横排显示各册。
  const views = <nav className="study-view-tabs" aria-label="听力题库视图">
    {/* <Link to={listeningLink(scene, undefined, undefined, book ?? listeningBooks[0])} aria-current={book !== undefined ? "page" : undefined}>按顺序</Link> */}
    <Link to={listeningLink(scene, undefined, undefined, book ?? visibleBooks[0])} aria-current={book !== undefined ? "page" : undefined}>按顺序</Link>
    {/* <Link to={listeningLink(scene)} aria-current={book === undefined ? "page" : undefined}>按场景</Link> */}
    {/* 2026-12-13：在按场景之后提供按题型浏览。 */}
    <Link to={listeningLink(scene)} aria-current={book === undefined && !typeCatalog ? "page" : undefined}>按场景</Link>
    <Link to={listeningLink(scene, undefined, undefined, undefined, typeCatalog ?? { category: listeningQuestionTypes[0], page: 0 })}
      aria-current={typeCatalog ? "page" : undefined}>按题型</Link>
  </nav>;
  // 2026-11-29：在我的结果前显示本节的题型。
  const catalogHead = <thead><tr>
    <th scope="col">听力真题</th><th scope="col" className="listening-question-types">题型</th>
    <th scope="col">我的结果</th>
    {/* <th scope="col">练习答题</th> */}
    {/* 2026-12-09：与其他题库统一操作列名称。 */}
    <th scope="col" className="catalog-action-heading">操作</th>
  </tr></thead>;
  // 2026-12-13：按题型视图复用原目录行，继续作答和回看使用原有记录。
  if (typeCatalog) return <div className="listening-type-page">
    {views}
    {/* <ListeningTypeCatalog rows={rows} scene={scene} location={typeCatalog} head={catalogHead} ... /> */}
    {/* 2026-12-13：按题型列表同步过滤旧册数。 */}
    <ListeningTypeCatalog rows={visibleRows} hasSources={rows.length > 0} scene={scene} location={typeCatalog} head={catalogHead}
      loading={documents.isLoading} error={error}
      renderRow={(row, location) => <ListeningCatalogRow key={row.id} row={row} scene={scene} typeCatalog={location}
        inProgress={drafts.get(row.id)?.examId === row.examId} result={latestListeningResult(row, results)} />} />
  </div>;
  if (book !== undefined) return <>
    {views}
    <nav className="listening-books" aria-label="剑雅册数">
      {/* {listeningBooks.map((item) => <Link key={item} to={listeningLink(scene, undefined, undefined, item)}
        aria-current={item === book ? "page" : undefined}>剑雅{item}</Link>)} */}
      {/* 2026-12-13：按顺序视图只显示启用册数入口。 */}
      {visibleBooks.map((item) => <Link key={item} to={listeningLink(scene, undefined, undefined, item)}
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

// 2026-12-13：每节真题进入它所属的所有题型，分页按右侧列表的实际高度计算。
// function ListeningTypeCatalog({ rows, scene, location, head, loading, error, renderRow }: {
// 2026-12-13：全部题源被隐藏时仍按题型空状态提示。
function ListeningTypeCatalog({ rows, hasSources, scene, location, head, loading, error, renderRow }: {
  rows: ListeningRow[]; scene: Category; location: TypeCatalogLocation; head: ReactNode;
  loading: boolean; error: unknown; renderRow: (row: ListeningRow, location: TypeCatalogLocation) => ReactNode;
  hasSources: boolean;
}) {
  const navigate = useNavigate();
  const fit = useFitRows(1, 80, "container");
  const grouped = new Map<TypeCategory, ListeningRow[]>(typeCategories.map((category) => [category, []]));
  for (const row of rows) {
    const types = listeningRowQuestionTypes(row);
    for (const category of new Set<TypeCategory>(types.length ? types : ["未标注"])) grouped.get(category)?.push(row);
  }
  const matches = grouped.get(location.category) ?? [];
  const pageCount = Math.max(1, Math.ceil(matches.length / fit.count));
  const page = Math.min(location.page, pageCount - 1);
  const visible = matches.slice(page * fit.count, (page + 1) * fit.count);
  function to(category: TypeCategory, page = 0) {
    return listeningLink(scene, undefined, undefined, undefined, { category, page });
  }
  return <div className="listening-layout listening-type-layout">
    <nav className="listening-scenes" aria-label="听力题型">
      {typeCategories.filter((category) => category !== "未标注" || category === location.category || grouped.get(category)?.length)
        .map((category) => <Link key={category} to={to(category)}
          aria-current={location.category === category ? "page" : undefined}>{category}</Link>)}
    </nav>
    <div className="listening-type-results">
      {Boolean(error) && <p className="notice danger" role="alert">{errorText(error)}</p>}
      {matches.length ? <div className="card listening-type-card">
        <div className="table-scroll listening-catalog listening-type-list" ref={fit.ref}>
          <table>{head}<tbody>{visible.map((row) => renderRow(row, { ...location, page }))}</tbody></table>
        </div>
        {pageCount > 1 && <Pagination page={page} pageCount={pageCount} onChange={(next) => navigate(to(location.category, next))}
          label="听力题型分页" />}
      </div> : <section className="card empty">
        <Headphones size={24} aria-hidden="true" />
        {/* <p>{loading ? "正在读取听力题库…" : rows.length ? "该题型下暂无真题。" : "请在设置中选择本机听力目录。"}</p> */}
        <p>{loading ? "正在读取听力题库…" : hasSources ? "该题型下暂无真题。" : "请在设置中选择本机听力目录。"}</p>
      </section>}
    </div>
  </div>;
}

// 2026-11-29：同节多种题型用斜线连接，缺少题型资料时保留列位置。
function ListeningQuestionTypes({ types }: { types?: readonly ListeningQuestionType[] }) {
  // return <td className="listening-question-types">{types?.length ? types.join("/")
  // 2026-12-13：窄窗口可悬停查看完整题型组合。
  const summary = types?.join("/");
  return <td className="listening-question-types" title={summary || undefined}>
    {summary || <span className="muted" aria-label="暂无题型资料">—</span>}
  </td>;
}

// 2026-11-20：书号已在组标题显示时，行标题仅展示 Test 和 Part。
// 2026-11-20：顺序视图的副标题可从同节导出的资料读取。
// function ListeningCatalogRow({ row, scene, inProgress, result, displayTitle, subtitle = row.subtitle, book }: {
// 2026-12-13：题型列表行保留页码，并为自适应分页使用一致的行高。
function ListeningCatalogRow({ row, scene, inProgress, result, displayTitle, subtitle = row.subtitle, book, typeCatalog }: {
  row: ListeningRow; scene: Category; inProgress: boolean; result: ReturnType<typeof latestListeningResult>;
  displayTitle?: string;
  // subtitle?: string; book?: number;
  subtitle?: string; book?: number; typeCatalog?: TypeCatalogLocation;
}) {
  // 2026-11-29：结构化练习直接读取题目，文件题源读取已扫描的目录索引。
  // const types = row.source.type === "paper"
  //   ? listeningPaperQuestionTypes(row.source.part) : row.source.entry.exportedListening?.questionTypes;
  // 2026-12-13：列表行与按题型筛选共用同一题型数据。
  const types = listeningRowQuestionTypes(row);
  return <tr>
    {/* 2026-11-20：副标题使用可用的本地资料内容。 */}
    {/* <td><b>{displayTitle ?? row.title}</b>{subtitle && <small>{subtitle}</small>}{inProgress && <small>进行中</small>}</td> */}
    {/* 2026-12-13：窄列的题名和副标题可完整悬停查看，避免长题名挤掉分页空间。 */}
    {typeCatalog ? <td>
      <b title={row.title}>{row.title}</b>
      <small title={subtitle}>{[subtitle, inProgress ? "进行中" : undefined].filter(Boolean).join(" · ")}</small>
    </td> : <td><b>{displayTitle ?? row.title}</b>{subtitle && <small>{subtitle}</small>}{inProgress && <small>进行中</small>}</td>}
    <ListeningQuestionTypes types={types} />
    <td className="listening-result">{result ? <Link
      // to={`${listeningLink(scene, row.id, "result", book)}&attempt=${encodeURIComponent(result.id)}`}
      to={`${listeningLink(scene, row.id, "result", book, typeCatalog)}&attempt=${encodeURIComponent(result.id)}`}
      title="查看本节最近一次结果">{result.points}/10</Link>
      : <span className="muted" aria-label="尚未提交">—</span>}</td>
    {/* 2026-11-20：已关联题源的条目使用与待添加条目一致的操作栏。 */}
    {/* 2026-11-27：用同一条记录决定成绩显示和回看入口。 */}
    {/* <td><ListeningActions scene={scene} row={row} inProgress={inProgress} book={book} hasResult={Boolean(result)} /></td> */}
    {/* 2026-12-13：所有入口返回同一题型和页码。 */}
    <td><ListeningActions scene={scene} row={row} inProgress={inProgress} book={book} typeCatalog={typeCatalog} hasResult={Boolean(result)} /></td>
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
// function ListeningActions({ scene, row, inProgress, book, hasResult }: {
//   scene: Category; row: ListeningRow; inProgress: boolean; book?: number; hasResult: boolean;
// 2026-12-13：开始作答和回看链接记录题型分类页的位置。
function ListeningActions({ scene, row, inProgress, book, typeCatalog, hasResult }: {
  scene: Category; row: ListeningRow; inProgress: boolean; book?: number; typeCatalog?: TypeCatalogLocation; hasResult: boolean;
}) {
  const label = inProgress ? "继续作答" : "开始作答";
  return <div className="catalog-row-actions">
    {row.potentialPractice ? <Link className="catalog-action catalog-action-main" data-resuming={inProgress || undefined}
      // to={listeningLink(scene, row.id, undefined, book)} aria-label={`${label}：${row.title}`}>{label}</Link>
      to={listeningLink(scene, row.id, undefined, book, typeCatalog)} aria-label={`${label}：${row.title}`}>{label}</Link>
      : <span className="catalog-action-unavailable" title="缺少可作答的本节题目">
        <button className="catalog-action catalog-action-main" type="button" disabled
          aria-label={`${row.title}缺少可作答的题目`}>不可作答</button>
      </span>}
    {/* {hasResult && <Link className="catalog-action" to={listeningLink(scene, row.id, "result", book)}
      aria-label={`回看结果：${row.title}`}>回看结果</Link>} */}
    {hasResult && <Link className="catalog-action" to={listeningLink(scene, row.id, "result", book, typeCatalog)}
      aria-label={`回看结果：${row.title}`}>回看结果</Link>}
  </div>;
}
