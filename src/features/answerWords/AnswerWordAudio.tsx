// 2026-12-01：9988 答案词的配套音频，按章节列出音轨并分页播放。
import { Pause, Play, SkipBack, SkipForward, Volume2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { desktopAvailable, errorText } from "../../services/desktop";
import { resourceFile } from "../../services/resourceDirectories";
import { Pagination } from "../Pagination";
import { useFitRows } from "../useFitRows";
// import { ANSWER_WORDS_HINT, ANSWER_WORDS_MISSING, useAnswerWordChapters } from "./useAnswerWordBank";
// 2027-01-11：录音缺失时保留章节清单，并可重试同一条音轨。
import { ANSWER_WORD_AUDIO_ERROR, ANSWER_WORDS_HINT, ANSWER_WORDS_MISSING, useAnswerWordChapters } from "./useAnswerWordBank";

function clock(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}

// 章节名在标签里去掉书名前缀，保持三个标签同排。
function chapterLabel(name: string) {
  return name.replace("9988雅思听力", "").replace(/\s+/g, " ").trim();
}

export function AnswerWordAudio() {
  const [search] = useSearchParams();
  const chapters = useAnswerWordChapters();
  const player = useRef<HTMLAudioElement>(null);
  const playWhenReady = useRef(false);
  const [selected, setSelected] = useState(0);
  const [page, setPage] = useState(0);
  const [track, setTrack] = useState({ time: 0, duration: 0, playing: false });
  const [problem, setProblem] = useState("");
  const fit = useFitRows();
  const pageSize = fit.count;

  // 章节按 chapters.json 里出现的顺序分组，保持与站点一致。
  const groups = useMemo(() => {
    const map = new Map<string, { name: string; file: string }[]>();
    for (const item of chapters.data?.tracks ?? []) {
      const list = map.get(item.chapter);
      if (list) list.push({ name: item.name, file: item.file });
      else map.set(item.chapter, [{ name: item.name, file: item.file }]);
    }
    return [...map].map(([chapter, tracks]) => ({ chapter, tracks }));
  }, [chapters.data]);

  const requested = Number(search.get("chapter") ?? "1");
  const chapter = Math.min(Math.max(Number.isFinite(requested) ? requested : 1, 1), Math.max(groups.length, 1)) - 1;
  const tracks = groups[chapter]?.tracks ?? [];
  const index = Math.min(selected, Math.max(tracks.length - 1, 0));
  const current = tracks[index];
  const file = current && resourceFile("answer-words", current.file);
  const pageCount = Math.max(Math.ceil(tracks.length / pageSize), 1);
  const currentPage = Math.min(page, pageCount - 1);
  const visible = tracks.slice(currentPage * pageSize, currentPage * pageSize + pageSize);

  useEffect(() => { setSelected(0); setPage(0); }, [chapter]);

  function sync(audio: HTMLAudioElement) {
    setTrack({
      time: audio.currentTime,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      playing: !audio.paused && !audio.ended,
    });
  }

  function select(next: number, autoPlay: boolean) {
    playWhenReady.current = autoPlay;
    setProblem("");
    setSelected(next);
    setPage(Math.floor(next / pageSize));
  }

  function choose(next: number) {
    if (next !== index) {
      select(next, true);
      return;
    }
    const audio = player.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setProblem("暂时无法播放这段音频。"));
    else audio.pause();
  }

  function step(delta: number) {
    const next = index + delta;
    if (next < 0 || next >= tracks.length) return;
    select(next, true);
  }

  if (!desktopAvailable()) return <section className="card empty">
    <Volume2 size={24} aria-hidden="true" /><p>请在桌面应用中播放 9988 答案词音频。</p>
  </section>;
  if (chapters.isLoading) return <p className="muted">正在读取音频清单…</p>;
  if (chapters.error) {
    const message = errorText(chapters.error);
    return message === ANSWER_WORDS_MISSING
      ? <section className="card empty"><Volume2 size={24} aria-hidden="true" /><p>{message}</p></section>
      : <p className="notice danger" role="alert">{message}</p>;
  }
  if (!groups.length) return <section className="card empty">
    <Volume2 size={24} aria-hidden="true" /><p>{ANSWER_WORDS_MISSING}</p><p className="muted">{ANSWER_WORDS_HINT}</p>
  </section>;

  return <>
    <div className="answer-word-toolbar">
      <nav className="listening-books" aria-label="音频章节">
        {groups.map((group, position) => <Link key={group.chapter} to={`?view=audio&chapter=${position + 1}`}
          aria-current={position === chapter ? "page" : undefined}>{chapterLabel(group.chapter)}</Link>)}
      </nav>
      <div className="listening-player">
        <audio ref={player} src={file} preload="metadata"
          onLoadedMetadata={({ currentTarget }) => {
            sync(currentTarget);
            if (playWhenReady.current) {
              playWhenReady.current = false;
              void currentTarget.play().catch(() => setProblem("暂时无法播放这段音频。"));
            }
          }}
          onTimeUpdate={({ currentTarget }) => sync(currentTarget)}
          onPlay={({ currentTarget }) => sync(currentTarget)}
          onPause={({ currentTarget }) => sync(currentTarget)}
          onEnded={({ currentTarget }) => sync(currentTarget)}
          // onError={() => setProblem("暂时无法播放这段音频。")} />
          onError={() => setProblem(ANSWER_WORD_AUDIO_ERROR)} />
        <div className="listening-track">
          <button type="button" className="listening-play-toggle" aria-label={track.playing ? "暂停播放" : "播放"}
            title={track.playing ? "暂停播放" : "播放"} onClick={() => choose(index)}>
            {track.playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
          </button>
          <input type="range" min={0} max={track.duration || 1} step="any" value={track.time}
            aria-label="播放进度" disabled={!track.duration} onChange={(event) => {
              const audio = player.current;
              if (!audio) return;
              audio.currentTime = Number(event.currentTarget.value);
              sync(audio);
            }} />
          <span className="listening-time">{clock(track.time)} / {clock(track.duration)}</span>
        </div>
        <div className="listening-player-actions">
          <button type="button" className="button secondary" disabled={index <= 0} onClick={() => step(-1)}>
            <SkipBack size={16} aria-hidden="true" />上一段
          </button>
          <button type="button" className="button secondary" disabled={index >= tracks.length - 1} onClick={() => step(1)}>
            下一段<SkipForward size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
    {/* {problem && <p className="notice danger" role="alert">{problem}</p>} */}
    {/* 2027-01-11：用户补齐当前录音后可以直接重载。 */}
    {problem && <p className="notice danger" role="alert">{problem} <button className="text-button" type="button"
      onClick={() => { setProblem(""); player.current?.load(); }}>重新加载音频</button></p>}
    <div className="card answer-word-card">
      <div className="answer-word-list" ref={fit.ref}>
        <table className="answer-word-tracks">
          <thead><tr><th scope="col">音轨</th><th scope="col">操作</th></tr></thead>
          <tbody>
            {visible.map((item, offset) => {
              const position = currentPage * pageSize + offset;
              return <tr key={item.file} aria-current={position === index}>
                <td>{item.name}</td>
                <td><button type="button" className="button secondary"
                  aria-label={`${position === index && track.playing ? "暂停" : "播放"} ${item.name}`} onClick={() => choose(position)}>
                  {position === index && track.playing ? "暂停" : "播放"}
                </button></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      <Pagination page={currentPage} pageCount={pageCount} onChange={setPage} label="音轨分页" />
    </div>
  </>;
}
