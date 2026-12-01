// 2026-12-01：9988 答案词的视图切换：配套音频、听写训练和听写记录。
import { Link, useSearchParams } from "react-router-dom";
import { AnswerWordAudio } from "./AnswerWordAudio";
import { Dictation } from "./Dictation";
import { History } from "./History";
import { PracticeCatalog } from "./PracticeCatalog";

export function AnswerWords() {
  const [search] = useSearchParams();
  const view = search.get("view") ?? "audio";
  const code = search.get("code");
  const replayId = search.get("replay") ?? undefined;
  const kind = search.get("kind") === "category" ? "category" : "unit";
  const speed = search.get("speed") === "slow" ? "slow" : "normal";

  if (view === "dictation" && code) return <Dictation key={`${kind}:${code}:${speed}:${replayId ?? "full"}`}
    kind={kind} code={code} speed={speed} replayId={replayId} />;

  return <div className="answer-word-page">
    <nav className="study-view-tabs" aria-label="9988 答案词视图">
      <Link to="?view=audio" aria-current={view === "audio" ? "page" : undefined}>配套音频</Link>
      <Link to="?view=practice" aria-current={view === "practice" ? "page" : undefined}>听写训练</Link>
      <Link to="?view=history" aria-current={view === "history" ? "page" : undefined}>听写记录</Link>
    </nav>
    {view === "history" ? <History /> : view === "practice" ? <PracticeCatalog /> : <AnswerWordAudio />}
  </div>;
}
