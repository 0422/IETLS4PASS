// 2026-11-19：口语题库从绑定的本机 JSON 加载，按 Part 和分类浏览。
// 2026-12-01：分类改为横向按钮筛选，题数贴在按钮行右侧，不再提供关键词搜索。
import { useQuery, useQueryClient } from "@tanstack/react-query";
// 2026-11-28：季度新题沿用原口语练习的空状态图标。
import { MessagesSquare } from "lucide-react";
// import { useMemo } from "react";
// 2026-12-08：只在进入口语模块时向桌面后台请求准备发音服务。
import { useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { mergeSpeakingTopics, parseSpeakingFile, speakingParts, speakingTopicId } from "../domain/speaking";
import type { SpeakingPart, SpeakingTopic } from "../domain/speaking";
// 2026-11-29：题库列表按话题显示练习状态。
import { isSubmittedSpeakingSession } from "../domain/speakingPractice";
import type { SpeakingSession } from "../domain/speakingPractice";
import { desktop, desktopAvailable, documentsKey, errorText } from "../services/desktop";
import { folderRefreshInterval } from "../services/folderBanks";
// 2026-11-21：真题详情复用独立的口语对话页面。
import { SpeakingPractice } from "./SpeakingPractice";
// 2026-12-13：只对历年真题应用系统册数开关。
import { isVisibleCambridgeBook } from "../domain/cambridgeBookVisibility";
import { useShowCambridgeBooks5To9 } from "../services/practiceCatalogSettings";

interface SpeakingFolder {
  id: string;
  revision: string;
  topics: SpeakingTopic[];
  problems: string[];
}

export const speakingCatalogKey = ["speaking-catalog"] as const;
// 2026-11-28：新视图与原季度口语链接共用同一个地址。
export const seasonalSpeakingPath = "/speaking?view=seasonal";

// 2026-11-23：总览和口语题库共用已加载的话题。
// 2026-11-28：季度新题视图只显示对应状态，进入历年真题时再扫描题库。
export function useSpeakingCatalog(browsing = true) {
  const cache = useQueryClient();
  return useQuery({
    queryKey: speakingCatalogKey, enabled: browsing && desktopAvailable(), retry: false,
    refetchInterval: folderRefreshInterval, refetchOnMount: "always", refetchOnWindowFocus: "always",
    // queryFn: async () => {
    // 2026-12-13：与真题资料查询复用口语题库扫描。
    queryFn: () => readSpeakingCatalog(cache.getQueryData<SpeakingFolder[]>(speakingCatalogKey)),
  });
}

// 2026-12-13：将口语题库的读取与页面订阅分开，允许助手按需调用。
export async function readSpeakingCatalog(cached?: SpeakingFolder[]) {
      const folders = (await desktop.bankFolders()).filter((folder) => folder.kind === "speaking");
      // const previous = new Map<string, SpeakingFolder>(cache.getQueryData<SpeakingFolder[]>(speakingCatalogKey)?.map((folder) => [folder.id, folder]));
      const previous = new Map<string, SpeakingFolder>(cached?.map((folder) => [folder.id, folder]));
      return Promise.all(folders.map(async ({ id, title }): Promise<SpeakingFolder> => {
        const prior = previous.get(id);
        try {
          const scan = await desktop.scanBank(id);
          if (prior && prior.revision === scan.revision) return prior;
          const topics: SpeakingTopic[] = [];
          const problems: string[] = [];
          for (const file of scan.files.filter((name) => /\.json$/i.test(name))) {
            try {
              const json: unknown = JSON.parse((await desktop.bankText(id, file)).replace(/^\uFEFF/, ""));
              topics.push(...parseSpeakingFile(json));
            } catch (reason) { problems.push(`${file} · ${errorText(reason)}`); }
          }
          return { id, revision: scan.revision, topics, problems };
        } catch (reason) {
          return { id, revision: "", topics: prior?.topics ?? [], problems: [`${title} · ${errorText(reason)}`] };
        }
      }));
    // },
  // });
}

// 2026-12-01：分类筛选只保留按钮，链接不再携带搜索词。
function speakingLink(part: SpeakingPart, category = "", topic = "") {
  const search = new URLSearchParams({ part: String(part) });
  if (category) search.set("category", category);
  if (topic) search.set("topic", topic);
  return `/speaking?${search}`;
}

export function SpeakingBank() {
  const [search, setSearch] = useSearchParams();
  // 2026-12-08：后台启动失败时仍可浏览和练习，发音评估时可重试。
  useEffect(() => {
    if (desktopAvailable()) void desktop.prepareSpeakingPronunciation().catch(() => undefined);
  }, []);
  // 2026-11-28：以查询参数区分季度新题，原有 Part 和话题链接继续进入历年真题。
  const seasonal = search.get("view") === "seasonal";
  const catalog = useSpeakingCatalog(!seasonal);
  const cambridgeBooks = useShowCambridgeBooks5To9();
  // 2026-11-29：口语会话用于判断每个话题的练习状态，与总览使用同一份数据。
  const sessions = useQuery({ queryKey: documentsKey("speaking-sessions"),
    queryFn: () => desktop.documents<SpeakingSession>("speaking-sessions"), enabled: desktopAvailable() });
  const states = useMemo(() => {
    const map = new Map<string, { attempts: number; running: boolean }>();
    for (const { value } of sessions.data ?? []) {
      const state = map.get(value.topicId) ?? { attempts: 0, running: false };
      // 2026-11-29：只有已结束且有回答的会话计入练习次数，进行中的会话单独标记。
      if (isSubmittedSpeakingSession(value)) state.attempts += 1;
      if (value.phase !== "finished") state.running = true;
      map.set(value.topicId, state);
    }
    return map;
  }, [sessions.data]);
  const part = speakingParts.find((item) => String(item) === search.get("part")) ?? 1;
  const views = <nav className="study-view-tabs speaking-view-tabs" aria-label="口语题库视图">
    <span className="speaking-view-label">历年真题：</span>
    {speakingParts.map((item) => <Link key={item} to={speakingLink(item)}
      aria-current={!seasonal && item === part ? "page" : undefined}>Part {item}</Link>)}
    <Link className="speaking-seasonal-tab" to={seasonalSpeakingPath} aria-current={seasonal ? "page" : undefined}>季度新题</Link>
  </nav>;
  if (seasonal) return <>
    {views}
    <section className="card empty"><MessagesSquare size={24} aria-hidden="true" /><p>暂无季度口语练习题目。</p></section>
  </>;

  // const category = search.get("category") ?? "";
  // 2026-12-13：旧册被隐藏后，可在剩余分类中继续浏览。
  const requestedCategory = search.get("category") ?? "";
  const topicId = search.get("topic");
  const folders = catalog.data ?? [];
  // const topics = mergeSpeakingTopics(folders.map((folder) => folder.topics)).filter((topic) => topic.part === part);
  const allTopics = mergeSpeakingTopics(folders.map((folder) => folder.topics)).filter((topic) => topic.part === part);
  const topics = allTopics.filter((topic) => isVisibleCambridgeBook(topic.book, cambridgeBooks.data ?? true));
  const categories = [...new Set(topics.map((topic) => topic.category))];
  const category = categories.includes(requestedCategory) ? requestedCategory : "";
  const visible = topics.filter((topic) => !category || topic.category === category);
  const problems = folders.flatMap((folder) => folder.problems);
  const back = speakingLink(part, category);

  // 2026-12-01：分类按钮直接写回地址栏参数，空值表示全部分类。
  function setCategory(value: string) {
    const next = new URLSearchParams(search);
    if (value) next.set("category", value); else next.delete("category");
    setSearch(next, { replace: true });
  }

  if (topicId && !catalog.isLoading && !catalog.error) {
    // const selected = topics.find((topic) => speakingTopicId(topic) === topicId);
    // 2026-12-13：已保存的旧册练习链接用完整索引定位原来的话题。
    const selected = allTopics.find((topic) => speakingTopicId(topic) === topicId);
    if (selected) return <SpeakingDetail topic={selected} back={back} />;
    // 2026-11-20：口语练习的返回文字与侧栏名称一致。
    // 2026-11-21：从真题话题返回时指向口语题库。
    return <p className="notice" role="status">找不到这个口语话题。 <Link to={back}>返回口语题库</Link></p>;
  }

  // 2026-12-13：首次进入目录，等册数设置加载后再渲染分类及题目。
  if (cambridgeBooks.isLoading) return <>{views}<p className="muted" role="status">正在读取题库设置…</p></>;
  return <>
    {views}
    {/* 2026-12-01：分类改成横向按钮，题数贴在按钮行右侧，和听力、写作的筛选交互一致。 */}
    {categories.length > 0 && <div className="filter-groups">
      <div className="filter-group" role="group" aria-label="分类">
        <span aria-hidden="true">分类</span>
        <div className="filter-options">
          <button type="button" className="button secondary" aria-pressed={!category}
            onClick={() => setCategory("")}>全部分类</button>
          {categories.map((name) => <button key={name} type="button" className="button secondary"
            aria-pressed={category === name} onClick={() => setCategory(name)}>{name}</button>)}
          <span className="list-caption filter-count">{visible.length} / {topics.length} 个话题</span>
        </div>
      </div>
    </div>}
    {/* {(catalog.error || sessions.error) && <p className="notice danger" role="alert">{errorText(catalog.error ?? sessions.error)}</p>} */}
    {/* 2026-12-13：设置读取错误沿用口语列表提示。 */}
    {(catalog.error || sessions.error || cambridgeBooks.error) && <p className="notice danger" role="alert">
      {errorText(catalog.error ?? sessions.error ?? cambridgeBooks.error)}
    </p>}
    {problems.length > 0 && <details className="notice"><summary>{problems.length} 项口语题源读取失败</summary>
      <ul>{problems.map((problem, index) => <li key={`${index}:${problem}`}>{problem}</li>)}</ul>
    </details>}
    {visible.length ? <div className="card table-scroll"><table>
      {/* <thead><tr><th>话题</th><th>分类</th><th>来源</th><th>状态</th><th>操作</th></tr></thead> */}
      {/* 2026-12-09：与四科题库的操作列对齐。 */}
      <thead><tr><th>话题</th><th>分类</th><th>来源</th><th>状态</th><th className="catalog-action-heading">操作</th></tr></thead>
      <tbody>{visible.map((topic) => {
        const id = speakingTopicId(topic);
        const to = speakingLink(part, category, id);
        // 2026-11-29：未练习、进行中和已练习次数共用同一份会话数据，状态只占一行。
        const state = states.get(id);
        const practiced = Boolean(state && state.attempts > 0);
        const status = state?.running ? "进行中" : practiced ? `已练习 ${state?.attempts ?? 0} 次` : "未练习";
        const statusClass = state?.running ? " running" : practiced ? "" : " muted";
        // 2026-12-09：话题行使用一个练习入口，避免标题和操作链接重复进入同一页面。
        const actionLabel = state?.running ? "继续练习" : practiced ? "再练一次" : "开始练习";
        // return <tr key={id}><td><Link to={to}>{topic.title}</Link></td><td>{topic.category}</td>
        return <tr key={id}><td><strong>{topic.title}</strong></td><td>{topic.category}</td>
          {/* 2026-11-21：详情页可直接开始口语练习。 */}
          <td>{topic.book || "—"}</td>
          <td><span className={`speaking-state${statusClass}`}>{status}</span></td>
          {/* <td><Link to={to}>{state?.running ? "继续练习" : practiced ? "再练一次" : "开始练习"}</Link></td></tr> */}
          {/* 2026-12-09：操作文字随会话状态区分开始、继续和再练。 */}
          <td><div className="catalog-row-actions">
            <Link className="catalog-action catalog-action-main" data-resuming={state?.running || undefined}
              to={to} aria-label={`${actionLabel}：${topic.title}`}>{actionLabel}</Link>
          </div></td></tr>;
      })}</tbody>
    </table></div> : <p className="card empty">{catalog.isLoading ? "正在读取口语题目…" : !folders.length
      ? "请在设置中选择口语目录或包含口语子目录的资料总目录。" : "当前筛选下没有口语话题。"}</p>}
  </>;
}

function SpeakingDetail({ topic, back }: { topic: SpeakingTopic; back: string }) {
  // 2026-11-21：主体为问答，题源按实际 Part 和阶段显示。
  return <section className="speaking-exercise exercise-page">
    {/* 2026-11-20：从话题详情返回口语练习列表。 */}
    {/* 2026-11-21：返回链接与移动后的口语题库名称一致。 */}
    {/* 2026-11-21：口语详情在同一行显示返回链接、话题和来源。 */}
    <header className="section-heading speaking-detail-heading">
      <Link className="back-link" to={back}>返回口语题库</Link>
      <h1>{topic.title}</h1>
      <p className="muted">{["Part " + topic.part, topic.category, topic.book].filter(Boolean).join(" · ")}</p>
    </header>
    {/* 2026-11-21：考试期间题目文字按需查看，结束后回看完整对话。 */}
    <SpeakingPractice key={speakingTopicId(topic)} topic={topic} />
  </section>;
}
