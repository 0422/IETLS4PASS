// 2027-01-11?????????????????????
// 2026-12-11：泛听按人物进入素材播放页，并可在同一页面编辑备忘录。
// import { useQuery } from "@tanstack/react-query";
// import { ArrowLeft, NotebookPen, UserRound } from "lucide-react";
// import { useId, useState } from "react";
// import { Link, useSearchParams } from "react-router-dom";
// 2026-12-11：人物卡片可新增或删除，破坏性操作放入原生确认弹窗。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
// import { ArrowLeft, NotebookPen, Plus, Trash2, UserRound } from "lucide-react";
// 2026-12-11：人物卡片随素材目录出现，首页只保留卡片删除操作。
// import { ArrowLeft, NotebookPen, Trash2, UserRound } from "lucide-react";
// 2026-12-12：泛听音频沿用听力模块的播放和音量控件样式。
// import { ArrowLeft, NotebookPen, Pause, Play, Trash2, UserRound, Volume2, VolumeX } from "lucide-react";
// 2026-12-20：卡片管理包含隐藏、恢复显示和永久删除，入口使用中性图标。
// import { ArrowLeft, MoreHorizontal, NotebookPen, Pause, Play, UserRound, Volume2, VolumeX } from "lucide-react";
// 2026-12-21：资源树可折叠和手动刷新，媒体控件在单一播放器内管理。
import { ArrowLeft, MoreHorizontal, NotebookPen, PanelLeft, RefreshCw, UserRound } from "lucide-react";
// import { useEffect, useId, useRef, useState } from "react";
// 2026-12-11：素材树随素材清单更新，编辑笔记时复用已计算的层级。
import { useEffect, useId, useMemo, useRef, useState } from "react";
// 2026-12-12：从媒体事件读取实际播放进度和控件状态。
// import type { SyntheticEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
// import { extensiveMaterials, type ExtensiveMaterial } from "../domain/extensiveListening";
// import { extensiveMaterials, extensiveMaterialTree, type ExtensiveFolder, type ExtensiveMaterial } from "../domain/extensiveListening";
// 2026-12-11：左侧列表显示主题，播放器标题沿用原来的素材名称。
import { extensiveMaterials, extensiveMaterialTitle, extensiveMaterialTree, type ExtensiveFolder, type ExtensiveMaterial } from "../domain/extensiveListening";
// import { desktop, desktopAvailable, errorText, type ExtensiveListeningPerson } from "../services/desktop";
import { desktop, desktopAvailable, errorText, type ExtensiveListeningCatalog, type ExtensiveListeningPerson } from "../services/desktop";
// import { extensiveListeningKey, resourceFile } from "../services/resourceDirectories";
// 2026-12-21：同一人物下的多首媒体共用偏好和离曲等待。
import { extensiveListeningKey } from "../services/resourceDirectories";
import { MaterialPlayer } from "./extensive/MaterialPlayer";
import { useListeningPreferences } from "./extensive/useListening";
import "./extensive/listening.css";
import { trackWorkspaceWrite } from "../services/workspaceWrites";
// import { NoteMarkdown } from "../components/NoteMarkdown";
import { useNoteEditor, NoteEditorPanel, NotePicker } from "./notes/NoteEditor";
// 2026-12-12：播放器与听力真题使用相同的时间显示格式。
// import { formatClock } from "./reading/usePracticeClock";

const page = "/extensive-listening";
const initialPeople = ["邹韵", "特朗普", "希拉里", "伊丽莎白二世"];

// 2026-12-21：保留原播放器供核对，实际音视频统一从 extensive/MaterialPlayer 进入。
// // 2026-12-12：进度条只读取媒体当前时间，播放缓存仍由本机媒体元素管理。
// function MaterialAudio({ url, onErrorChange }: { url: string; onErrorChange: (hasError: boolean) => void }) {
//   const player = useRef<HTMLAudioElement>(null);
//   const [track, setTrack] = useState({ time: 0, duration: 0, playing: false, volume: 1, muted: false, rate: 1 });
//
//   function updateTrack(audio: HTMLAudioElement) {
//     const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
//     setTrack({
//       time: audio.currentTime, duration, playing: !audio.paused && !audio.ended,
//       volume: audio.volume, muted: audio.muted, rate: audio.playbackRate,
//     });
//   }
//
//   function syncTrack(event: SyntheticEvent<HTMLAudioElement>) {
//     updateTrack(event.currentTarget);
//   }
//
//   function togglePlayback() {
//     const audio = player.current;
//     if (!audio) return;
//     if (audio.paused) void audio.play().catch(() => onErrorChange(true));
//     else audio.pause();
//   }
//
//   const playbackLabel = track.playing ? "暂停播放" : "播放";
//   const silent = track.muted || track.volume === 0;
//   const volumeLabel = silent ? "恢复声音" : "静音";
//   // 2026-12-12：时长尚未读出时仍显示实际已播放时间，等时长就绪后开放定位。
//   const progress = track.duration ? Math.min(track.time, track.duration) : 0;
//   const timeLabel = `${formatClock(track.time * 1000)} / ${track.duration ? formatClock(track.duration * 1000) : "--:--"}`;
//   return <div className="listening-player extensive-audio-controls" role="group" aria-label="泛听音频控制">
//     <audio ref={player} src={url} preload="metadata"
//       onLoadedMetadata={syncTrack} onDurationChange={syncTrack}
//       onTimeUpdate={syncTrack} onSeeked={syncTrack}
//       onPlay={syncTrack} onPause={syncTrack} onEnded={syncTrack}
//       onVolumeChange={syncTrack} onRateChange={syncTrack}
//       onPlaying={() => onErrorChange(false)} onError={() => onErrorChange(true)} />
//     <div className="listening-track">
//       <button type="button" className="listening-play-toggle" onClick={togglePlayback} aria-label={playbackLabel} title={playbackLabel}>
//         {track.playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
//       </button>
//       <input type="range" min={0} max={track.duration || 1} step="any" value={progress} aria-label="播放进度"
//         aria-valuetext={timeLabel}
//         disabled={!track.duration} onChange={(event) => {
//           const audio = player.current;
//           if (!audio) return;
//           audio.currentTime = event.currentTarget.valueAsNumber;
//           updateTrack(audio);
//         }} />
//       <span className="listening-time">{timeLabel}</span>
//     </div>
//     <div className="listening-player-actions">
//       <div className="listening-volume">
//         <button type="button" className="button secondary" aria-label={volumeLabel} title={volumeLabel} onClick={() => {
//           const audio = player.current;
//           if (!audio) return;
//           audio.muted = !silent;
//           if (silent && audio.volume === 0) audio.volume = 1;
//           updateTrack(audio);
//         }}>
//           {silent ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
//         </button>
//         <input type="range" min={0} max={1} step={0.01} value={silent ? 0 : track.volume} aria-label="音量" onChange={(event) => {
//           const audio = player.current;
//           if (!audio) return;
//           audio.volume = event.currentTarget.valueAsNumber;
//           audio.muted = false;
//           updateTrack(audio);
//         }} />
//       </div>
//       <label>语速 <select value={track.rate} onChange={(event) => {
//         const audio = player.current;
//         if (!audio) return;
//         audio.playbackRate = Number(event.currentTarget.value);
//         updateTrack(audio);
//       }}>
//         {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
//       </select></label>
//     </div>
//   </div>;
// }
//
// function MaterialPlayer({ material }: { material: ExtensiveMaterial }) {
//   const [video, setVideo] = useState(Boolean(material.video));
//   const [mediaError, setMediaError] = useState(false);
//   const [revealed, setRevealed] = useState(false);
//   const transcriptId = useId();
//   const path = (video ? material.video : material.audio) ?? "";
//   const url = resourceFile("extensive-listening", path);
//   const transcript = useQuery({
//     queryKey: [...extensiveListeningKey, "transcript", material.transcript],
//     enabled: revealed && Boolean(material.transcript),
//     queryFn: async ({ signal }) => {
//       const result = await fetch(resourceFile("extensive-listening", material.transcript ?? ""), { signal });
//       if (!result.ok) throw new Error("无法读取原文，请检查素材目录。");
//       return result.text();
//     },
//   });
//
//   return <>
//     <div className="section-heading">
//       <h3>{material.title}</h3>
//       {material.audio && material.video && <div className="table-actions" aria-label="播放方式" role="group">
//         <button type="button" className="button secondary" aria-pressed={!video} onClick={() => { setVideo(false); setMediaError(false); }}>音频</button>
//         <button type="button" className="button secondary" aria-pressed={video} onClick={() => { setVideo(true); setMediaError(false); }}>视频</button>
//       </div>}
//     </div>
//     {/* {video ? <video key={url} src={url} controls preload="metadata" onError={() => setMediaError(true)} />
//       : <audio key={url} src={url} controls preload="metadata" onError={() => setMediaError(true)} />} */}
//     {/* 2026-12-12：泛听音频使用实际播放时间驱动的进度条。 */}
//     {video ? <video key={url} src={url} controls preload="metadata" onError={() => setMediaError(true)} />
//       : <MaterialAudio key={url} url={url} onErrorChange={setMediaError} />}
//     {mediaError && <p className="notice danger" role="alert">无法播放此素材，请检查文件或编码格式。</p>}
//     {material.transcript && <section className="extensive-transcript" aria-label="听力原文">
//       <button type="button" className="button secondary" aria-controls={transcriptId} aria-expanded={revealed}
//         onClick={() => setRevealed((value) => !value)}>{revealed ? "遮盖原文" : "显示原文"}</button>
//       <div id={transcriptId} hidden={!revealed}>
//         {revealed && (transcript.isLoading ? <p className="muted" role="status">正在读取原文…</p>
//           : transcript.error ? <p className="notice danger" role="alert">{errorText(transcript.error)}</p>
//             : transcript.data && (material.transcript.toLowerCase().endsWith(".md")
//               ? <NoteMarkdown content={transcript.data} /> : <p className="extensive-transcript-text">{transcript.data}</p>))}
//       </div>
//     </section>}
//   </>;
// }

// 2026-12-11：分类默认只展开当前播放素材所在的路径，其余目录按需展开。
interface MaterialTreeProps { folder: ExtensiveFolder; selected?: ExtensiveMaterial; onSelect: (id: string) => void }

function MaterialBranch(props: MaterialTreeProps) {
  const { folder, selected } = props;
  const [open, setOpen] = useState(() => selected?.folder === folder.path || Boolean(selected?.folder.startsWith(`${folder.path}/`)));
  return <li><details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{folder.title}</summary>
    {open && <MaterialTree {...props} />}
  </details></li>;
}

function MaterialTree({ folder, selected, onSelect }: MaterialTreeProps) {
  return <ul className="extensive-material-tree">
    {folder.folders.map((child) => <MaterialBranch key={child.path} folder={child} selected={selected} onSelect={onSelect} />)}
    {folder.materials.map((item) => <li key={item.id}>
      <button type="button" className="note-tree-label" aria-pressed={item.id === selected?.id}
        // onClick={() => onSelect(item.id)}>{item.title}</button>
        // 2026-12-11：使用主题作为列表标签，点击仍按原素材 ID 定位。
        // onClick={() => onSelect(item.id)}>{extensiveMaterialTitle(item.title)}</button>
        // 2026-12-21：完整相对路径可区分相同标题或不同编码的节目。
        title={item.id} onClick={() => onSelect(item.id)}>{extensiveMaterialTitle(item.title)}</button>
    </li>)}
  </ul>;
}

// function PersonMaterials({ name, files, loading, error }: {
//   name: string; files: ExtensiveListeningPerson["files"]; loading: boolean; error: unknown;
// 2026-12-11：人物页面使用完整目录层级，并保留原有播放控件。
// function PersonMaterials({ name, files, folders, loading, error }: {
// 2026-12-21：把绑定快照传至当前素材。刷新和重新打开单曲都需释放上一轮任务。
// function PersonMaterials({ name, files, folders, loading, error, directory, refresh, refreshing }: {
// 2026-12-21：优先打开本合集最近实际学习的素材。目录更新时保留本次已经选中的文件。
function PersonMaterials({ name, files, folders, loading, error, directory, refresh, refreshing, recentAudio }: {
  recentAudio?: string | null;
  directory: string; refresh: () => Promise<unknown>; refreshing: boolean;
  name: string; files: ExtensiveListeningPerson["files"]; folders: string[]; loading: boolean; error: unknown;
}) {
  // const items = extensiveMaterials(files);
  const items = useMemo(() => extensiveMaterials(files), [files]);
  const tree = useMemo(() => extensiveMaterialTree(name, folders, items), [name, folders, items]);
  // const [selectedId, setSelectedId] = useState<string>();
  const [selectedId, setSelectedId] = useState(recentAudio);
  const material = items.find(({ id }) => id === selectedId) ?? items[0];
  useEffect(() => { if (material && selectedId !== material.id) setSelectedId(material.id); }, [material, selectedId]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const editor = useNoteEditor();
  const noteId = useId();
  // 2026-12-21：按最后一次点选切换。保存失败时留在原曲，避免丢掉最后一段进度。
  // const { prefs, change, error: prefError } = useListeningPreferences();
  // 2026-12-21：独立重试泛听偏好，保留当前音频、位置和本页改动。
  const { prefs, change, error: prefError, retry: retryPreferences } = useListeningPreferences();
  const leave = useRef<() => Promise<void>>();
  const switching = useRef(0);
  // 2026-12-21：离开人物页后忽略仍在等待保存的选曲请求。
  useEffect(() => () => { switching.current++; }, []);
  const [problem, setProblem] = useState("");
  const [navOpen, setNavOpen] = useState(() => window.innerWidth > 1040);
  const [revision, setRevision] = useState(0);
  // 2026-12-21：显式重试绕过缓存，外部文件变化仅让实际变更的一侧过期。
  const [force, setForce] = useState(false);
  function switchAfterSave(action: () => void) {
    const ticket = ++switching.current;
    setProblem("");
    void (leave.current?.() ?? Promise.resolve()).then(() => {
      if (ticket === switching.current) action();
    }, (reason) => { if (ticket === switching.current) setProblem(errorText(reason)); });
  }
  function refreshTrack(forceCheck: boolean) {
    switchAfterSave(() => { setForce(forceCheck); setRevision((value) => value + 1); });
  }
  function select(id: string) {
    switchAfterSave(() => {
      setForce(false);
      if (material?.id === id) setRevision((value) => value + 1);
      else {
        // 2026-12-21：笔记始终由用户点选。切曲先交给原编辑器保存，不在下一期自动展开上一期笔记。
        if (noteOpen && editor.canSwitch()) setNoteOpen(false);
        setRevision(0); setSelectedId(id);
      }
      if (window.innerWidth <= 1040) setNavOpen(false);
    });
  }

  return <section className="extensive-page exercise-page">
    <header className="section-heading extensive-heading">
      <div>
        <Link to={page} className="back-link" onClick={(event) => { if (!editor.canSwitch()) event.preventDefault(); }}>
          <ArrowLeft size={16} aria-hidden="true" />返回人物列表
        </Link>
        {/* 2026-12-21：长合集名称可悬停查看，窄窗不挤掉下方播放条。 */}
        {/* <h2>{name}</h2> */}
        <h2 title={name}>{name}</h2>
      </div>
      {/* 2026-12-21：目录与单曲分别提供刷新入口。 */}
      <div className="el-header-actions">
      <button className="button secondary" type="button" aria-pressed={navOpen} onClick={() => setNavOpen(!navOpen)}>
        <PanelLeft size={16} /> 素材
      </button>
      <button className="button secondary" type="button" disabled={refreshing}
        onClick={() => switchAfterSave(() => { setForce(true); setRevision((v) => v + 1); void refresh(); })}>
        <RefreshCw size={15} />刷新目录
      </button>
      <button type="button" className="button secondary practice-pane-toggle" aria-pressed={noteOpen}
        aria-haspopup={noteOpen ? undefined : "dialog"} aria-controls={noteOpen ? noteId : undefined}
        disabled={!desktopAvailable() || (!noteOpen && editor.save.isPending)}
        onClick={() => { if (noteOpen) setNoteOpen(false); else setPickerOpen(true); }}>
        <NotebookPen size={16} aria-hidden="true" />笔记
      </button>
      </div>
    </header>
    {/* <div className="extensive-layout" data-note-open={noteOpen || undefined}> */}
    {/* 2026-12-21：折叠时保留树的展开状态，窄窗口为原文和笔记腾出空间。 */}
    {/* {(problem || prefError || (material && !!error)) && <p className="el-error" role="alert">{problem || prefError || errorText(error)}</p>} */}
    {/* 2026-12-21：恢复偏好不需要重新加载整曲。 */}
    {(problem || prefError || (material && !!error)) && <p className="el-error" role="alert">
      {problem || prefError || errorText(error)}
      {!problem && prefError && <button type="button" className="button secondary" onClick={retryPreferences}>重试偏好</button>}
    </p>}
    <div className="extensive-layout" data-note-open={noteOpen || undefined} data-nav-open={navOpen || undefined}>
      {/* <nav className="card extensive-materials" aria-label={`${name}的泛听素材`}> */}
      <nav hidden={!navOpen} className="card extensive-materials" aria-label={`${name}的泛听素材`}>
        <h3>素材</h3>
        {/* {items.map((item) => <button key={item.id} type="button" className="note-tree-label"
          aria-pressed={item.id === material?.id} onClick={() => setSelectedId(item.id)}>{item.title}</button>)} */}
        {/* 2026-12-11：音视频使用所属子目录展示，展开目录即可选择其中的素材。 */}
        {/* {(tree.folders.length > 0 || tree.materials.length > 0) && <MaterialTree folder={tree} selected={material} onSelect={setSelectedId} />} */}
        {/* 2026-12-21：经过本曲保存和切换保护后再更新选中项。 */}
        {(tree.folders.length > 0 || tree.materials.length > 0) && <MaterialTree folder={tree} selected={material} onSelect={select} />}
        {!items.length && !loading && !error && <p className="muted">暂无音视频。</p>}
      </nav>
      <section className="card extensive-player" aria-label="素材播放">
        {/* 原入口 material ? <MaterialPlayer key={material.id} material={material} /> */}
        {/* 2026-12-21：媒体或手动刷新代次改变时同步卸载，旧原文不会闪回。 */}
        {material ? <MaterialPlayer key={JSON.stringify([directory, material.id, revision])} material={material}
          resumeAudio={material.audio === recentAudio || revision > 0}
          directory={directory} force={force} prefs={prefs} change={change} leave={leave}
          switchAfterSave={switchAfterSave} reload={() => refreshTrack(true)} onSourceChange={() => refreshTrack(false)} />
          : error ? <p className="notice danger" role="alert">{errorText(error)}</p>
            : loading ? <p className="muted" role="status">正在读取素材…</p>
              : <p className="muted">{desktopAvailable()
                ? <>把音频或视频放入泛听素材目录下的「{name}」文件夹。</>
                : "请在桌面应用中打开本机泛听素材。"}</p>}
      </section>
      {noteOpen && <aside className="card extensive-note" id={noteId} aria-label="泛听笔记"><NoteEditorPanel editor={editor} /></aside>}
    </div>
    {pickerOpen && <NotePicker folder="泛听笔记" selectedId={editor.selected?.id} canSwitch={editor.canSwitch}
      // onSelect={(entry) => { editor.open(entry); setNoteOpen(true); setPickerOpen(false); }} onClose={() => setPickerOpen(false)} />}
      // 2026-12-21：打开笔记时收起临时浮动的文件树，保留原文和固定控制栏。
      onSelect={(entry) => { editor.open(entry); setNavOpen(false); setNoteOpen(true); setPickerOpen(false); }} onClose={() => setPickerOpen(false)} />}
  </section>;
}

export function ExtensiveListening() {
  const [params] = useSearchParams();
  const name = params.get("person");
  const people = useQuery({ queryKey: extensiveListeningKey, queryFn: desktop.extensiveListeningPeople,
    // enabled: desktopAvailable(), refetchOnMount: "always", refetchOnWindowFocus: "always" });
    // 2026-12-21：阅读时由当前文件检查负责焦点恢复，无需每次聚焦都扫描整库。
    enabled: desktopAvailable(), refetchOnMount: "always", refetchOnWindowFocus: name ? false : "always" });
  // if (name) return <PersonMaterials key={name} name={name} loading={people.isLoading} error={people.error}
  //   files={people.data?.find((person) => person.name === name)?.files ?? []} />;
  // 2026-12-11：本机人物列表以当前卡片状态为准，旧链接回到人物首页。
  if (name) {
    const person = people.data?.people.find((person) => person.name === name);
    if (people.isSuccess && !person) return <Navigate to={page} replace />;
    // return <PersonMaterials key={name} name={name} loading={people.isLoading} error={people.error} files={person?.files ?? []} />;
    // 2026-12-11：按人物返回完整的素材及目录清单。
    // return <PersonMaterials key={name} name={name} loading={people.isLoading} error={people.error}
    // 2026-12-21：目录重绑时重新选择入口，不能沿用上个根的相对路径。
    return <PersonMaterials key={JSON.stringify([name, people.data?.directory])} name={name} loading={people.isLoading} error={people.error}
      recentAudio={person?.recentAudio}
      // 2026-12-21：刷新当前人物时复用原有 React Query 目录索引。
      directory={people.data?.directory ?? ""} refresh={people.refetch} refreshing={people.isFetching}
      files={person?.files ?? []} folders={person?.folders ?? []} />;
  }
  // return <PersonCards catalog={people.data} error={people.error} />;
  // 2026-12-20：换根或读取失败时不沿用旧目录的列表、确认框和操作反馈。
  return <PersonCards key={people.data?.directory} catalog={people.isError ? undefined : people.data} error={people.error}
    refreshing={people.isFetching} refresh={() => void people.refetch()} />;
}

// 2026-12-11：弹窗人员和目录快照在打开时确定，目录切换后不会误删新目录中的素材。
// type CardDialog = { kind: "add" } | { kind: "remove"; person: ExtensiveListeningPerson };
// type CardChange = { name: string; directory: string } & (
//   { kind: "add" } | { kind: "remove"; removeFiles: boolean; person: ExtensiveListeningPerson }
// );
// 2026-12-11：目录扫描代替手动添加，弹窗只需保留当前待删除卡片和目录。
type CardDialog = { person: ExtensiveListeningPerson; directory: string };
// type CardChange = CardDialog & { removeFiles: boolean };
type CardChange = (CardDialog & { removeFiles: boolean }) | { restore: string; directory: string };

// function PersonCards({ catalog, error }: { catalog?: ExtensiveListeningCatalog; error: unknown }) {
function PersonCards({ catalog, error, refreshing, refresh }: {
  catalog?: ExtensiveListeningCatalog; error: unknown; refreshing: boolean; refresh: () => void;
}) {
  const cache = useQueryClient();
  // const [dialog, setDialog] = useState<{ action: CardDialog; directory: string }>();
  // 2026-12-11：对话框状态直接记录待删除对象。
  const [dialog, setDialog] = useState<CardDialog>();
  const [notice, setNotice] = useState<string>();
  const change = useMutation({
    // mutationFn: (request: CardChange) => request.kind === "add"
    //   ? trackWorkspaceWrite(desktop.addExtensiveListeningPerson(request.name, request.directory)).then(() => null)
    //   : trackWorkspaceWrite(desktop.removeExtensiveListeningPerson(request.name, request.directory, request.removeFiles)),
    // 2026-12-11：卡片管理仅提交用户在删除弹窗做出的选择。
    // mutationFn: ({ person, directory, removeFiles }: CardChange) =>
    //   trackWorkspaceWrite(desktop.removeExtensiveListeningPerson(person.name, directory, removeFiles)),
    // 2026-12-20：恢复显示只写原名单，与隐藏和永久删除共享保存等待和刷新。
    mutationFn: (request: CardChange) => "restore" in request
      ? trackWorkspaceWrite(desktop.restoreExtensiveListeningPerson(request.restore, request.directory)).then(() => null)
      : trackWorkspaceWrite(desktop.removeExtensiveListeningPerson(request.person.name, request.directory, request.removeFiles)),
    onError: (_, request) => {
      if ("restore" in request) refresh();
    },
    onSuccess: async (warning, request) => {
      // if (request.kind === "remove" && request.removeFiles) {
      // 2026-12-11：连同文件删除时清理该人物已加载的原文。
      // if (request.removeFiles) {
      if ("removeFiles" in request && request.removeFiles) {
        for (const file of request.person.files) {
          if (file.kind === "transcript") cache.removeQueries({ queryKey: [...extensiveListeningKey, "transcript", file.path], exact: true });
        }
      }
      await cache.invalidateQueries({ queryKey: extensiveListeningKey, exact: true });
      // setNotice(warning ?? undefined);
      setNotice(warning ?? ("restore" in request ? `已恢复显示「${request.restore}」。`
        : request.removeFiles ? "已永久删除本地素材。" : `已隐藏「${request.person.name}」，可在已隐藏列表中恢复显示。`));
      setDialog(undefined);
    },
  });
  const enabled = desktopAvailable();
  // function open(action: CardDialog) {
  // 2026-12-11：卡片按钮只用于打开删除弹窗。
  function openRemoval(person: ExtensiveListeningPerson) {
    if (!catalog || change.isPending) return;
    change.reset();
    setNotice(undefined);
    // setDialog({ action, directory: catalog.directory });
    setDialog({ person, directory: catalog.directory });
  }

  // const names = [...new Set([...initialPeople, ...(people.data ?? []).map((person) => person.name)])];
  // 2026-12-11：只在网页预览中使用静态默认人物，桌面端由后端记住卡片的移除状态。
  // const people = catalog?.people ?? (enabled ? [] : initialPeople.map((name) => ({ name, files: [], hasFolder: false })));
  // 2026-12-11：浏览器预览人物仍使用空素材树。
  const people = catalog?.people ?? (enabled ? [] : initialPeople.map((name) => ({ name, files: [], folders: [], hasFolder: false })));
  return <section aria-label="泛听人物">
    {/* {people.error && <p className="notice danger" role="alert">{errorText(people.error)}</p>} */}
    {Boolean(error) && <p className="notice danger" role="alert">{errorText(error)}</p>}
    {/* {notice && <p className="notice danger" role="alert">{notice}</p>} */}
    {/* 2026-12-20：展示当前根和人物名，已缺失的目录只能刷新核对，不创建目录或恢复文件。 */}
    {notice && <p className={change.data ? "notice danger" : "notice"} role={change.data ? "alert" : "status"}>{notice}</p>}
    {!dialog && change.error && change.variables && "restore" in change.variables &&
      <p className="notice danger" role="alert">{errorText(change.error)}</p>}
    {enabled && <div className="section-heading">
      {catalog && <details className="extensive-hidden">
        <summary>已隐藏（{catalog.hidden.length}）</summary>
        <p className="extensive-person-path">当前素材目录 · {catalog.directory}</p>
        <p className="muted">{catalog.hidden.length
          ? "请核对当前路径下的同名文件夹。恢复显示只更改卡片可见性，无法找回已删除的文件。"
          : "当前目录没有已隐藏的人物。"}</p>
        {catalog.hidden.map(({ name, hasFolder }) => <div className="table-actions" key={name}>
          <strong className="extensive-person-path">{name}</strong>
          {!hasFolder && <span className="muted">目录不存在或不可用</span>}
          <button type="button" className="button secondary" disabled={!hasFolder || refreshing || change.isPending}
            aria-label={`恢复显示：${name}`} onClick={() => {
              setNotice(undefined);
              change.mutate({ restore: name, directory: catalog.directory });
            }}>恢复显示</button>
        </div>)}
      </details>}
      <button className="text-button" type="button" disabled={refreshing || change.isPending}
        onClick={() => { setNotice(undefined); change.reset(); refresh(); }}>{refreshing ? "正在刷新…" : "刷新目录"}</button>
    </div>}
    {/* {enabled && <div className="extensive-people-tools">
      <button type="button" className="button secondary" disabled={!catalog || change.isPending} onClick={() => open({ kind: "add" })}>
        <Plus size={16} aria-hidden="true" />添加人物
      </button>
    </div>} */}
    <div className="extensive-people">
      {/* {names.map((person) => <Link className="card extensive-person" to={`${page}?${new URLSearchParams({ person })}`} key={person}>
        <UserRound size={28} aria-hidden="true" /><h2>{person}</h2>
      </Link>)} */}
      {/* 2026-12-11：人物链接和删除按钮分开，删除不会进入素材页。 */}
      {people.map((person) => <div className="card extensive-person" key={person.name}>
        <Link className="extensive-person-link" to={`${page}?${new URLSearchParams({ person: person.name })}`}>
          <UserRound size={28} aria-hidden="true" /><h2>{person.name}</h2>
        </Link>
        {/* {enabled && <button type="button" className="text-button extensive-person-remove" aria-label={`删除${person.name}的卡片`} */}
        {enabled && <button type="button" className="text-button" aria-label={`管理卡片：${person.name}`} title="隐藏卡片或永久删除素材"
          // disabled={change.isPending} onClick={() => open({ kind: "remove", person })}>
          disabled={change.isPending} onClick={() => openRemoval(person)}>
          {/* <Trash2 size={16} aria-hidden="true" /> */}
          <MoreHorizontal size={18} aria-hidden="true" />
        </button>}
      </div>)}
    </div>
    {/* {dialog && <PersonCardDialog action={dialog.action} directory={dialog.directory} pending={change.isPending} error={change.error}
      onClose={() => setDialog(undefined)}
      onAdd={(name) => change.mutate({ kind: "add", name, directory: dialog.directory })}
      onRemove={(person, removeFiles) => change.mutate({ kind: "remove", name: person.name, directory: dialog.directory, person, removeFiles })} />} */}
    {/* 2026-12-11：人物卡片仅保留两种删除方式的确认弹窗。 */}
    {dialog && <PersonCardDialog {...dialog} pending={change.isPending} error={change.error}
      onClose={() => setDialog(undefined)} onRemove={(removeFiles) => change.mutate({ ...dialog, removeFiles })} />}
  </section>;
}

// function PersonCardDialog({ action, directory, pending, error, onClose, onAdd, onRemove }: {
//   action: CardDialog; directory: string; pending: boolean; error: unknown;
//   onClose: () => void; onAdd: (name: string) => void; onRemove: (person: ExtensiveListeningPerson, removeFiles: boolean) => void;
// }) {
// 2026-12-11：移除手动添加的表单和状态，确认仍显示人物和素材路径。
function PersonCardDialog({ person, directory, pending, error, onClose, onRemove }: CardDialog & {
  pending: boolean; error: unknown; onClose: () => void; onRemove: (removeFiles: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  // const [name, setName] = useState("");
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);
  const cancel = () => dialog.current?.close();
  return <dialog ref={dialog} className="card extensive-person-dialog" aria-labelledby={heading} onClose={onClose}
    onCancel={(event) => { if (pending) event.preventDefault(); }}>
    {/* {action.kind === "add" ? <form className="course-note-create" onSubmit={(event) => {
      event.preventDefault();
      if (name.trim() && !pending) onAdd(name.trim());
    }}>
      <h2 id={heading}>添加人物</h2>
      <label>人物名称<input autoFocus value={name} required disabled={pending} onChange={(event) => setName(event.target.value)} /></label>
      {Boolean(error) && <p className="notice danger" role="alert">{errorText(error)}</p>}
      <div className="table-actions">
        <button type="button" className="button secondary" disabled={pending} onClick={cancel}>取消</button>
        <button type="submit" className="button primary" disabled={pending || !name.trim()}>{pending ? "正在添加…" : "添加"}</button>
      </div>
    </form> : <> */}
      {/* <h2 id={heading}>删除「{action.person.name}」的卡片</h2>
      <p className="extensive-person-path">{`${directory.replace(/[\\/]$/, "")}${directory.includes("\\") ? "\\" : "/"}${action.person.name}`}</p>
      {action.person.hasFolder && <p className="muted">删除本地素材会移除该文件夹及其中所有内容。此操作无法撤销。</p>} */}
      {/* 2026-12-11：直接取待删除人物的信息展示。 */}
      {/* <h2 id={heading}>删除「{person.name}」的卡片</h2> */}
      <h2 id={heading}>管理「{person.name}」</h2>
      <p>隐藏卡片会保留本地文件，之后可以在「已隐藏」中恢复显示。</p>
      <p className="extensive-person-path">{`${directory.replace(/[\\/]$/, "")}${directory.includes("\\") ? "\\" : "/"}${person.name}`}</p>
      {person.hasFolder && <p className="muted">删除本地素材会移除该文件夹及其中所有内容。此操作无法撤销。</p>}
      {Boolean(error) && <p className="notice danger" role="alert">{errorText(error)}</p>}
      {/* {pending && <p className="muted" role="status">正在删除…</p>} */}
      {pending && <p className="muted" role="status">正在处理…</p>}
      <div className="table-actions">
        <button autoFocus type="button" className="button secondary" disabled={pending} onClick={cancel}>取消</button>
        {/* <button type="button" className="button secondary" disabled={pending} onClick={() => onRemove(action.person, false)}>只移除卡片</button>
        {action.person.hasFolder && <button type="button" className="button dangerous"
          disabled={pending} onClick={() => onRemove(action.person, true)}>删除卡片及本地素材</button>} */}
        {/* 2026-12-11：确认按钮只传递是否同时删除本地文件。 */}
        {/* <button type="button" className="button secondary" disabled={pending} onClick={() => onRemove(false)}>只移除卡片</button>
        {person.hasFolder && <button type="button" className="button dangerous"
          disabled={pending} onClick={() => onRemove(true)}>删除卡片及本地素材</button>} */}
        <button type="button" className="button secondary" disabled={pending} onClick={() => onRemove(false)}>隐藏卡片</button>
        {person.hasFolder && <button type="button" className="button dangerous"
          disabled={pending} onClick={() => onRemove(true)}>永久删除本地素材</button>}
      </div>
    {/* </>} */}
  </dialog>;
}
