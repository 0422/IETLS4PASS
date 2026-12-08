// 2026-12-01：9988 答案词的视图切换：配套音频、听写训练和听写记录。
import { Link, useSearchParams } from "react-router-dom";
import { AnswerWordAudio } from "./AnswerWordAudio";
import { Dictation } from "./Dictation";
// import { History } from "./History";
// 2026-12-04：原听写记录视图改为按练习查看累计错题。
import { MistakeHistory } from "./History";
import { PracticeCatalog } from "./PracticeCatalog";

export function AnswerWords() {
  const [search] = useSearchParams();
  const view = search.get("view") ?? "audio";
  const code = search.get("code");
  // const replayId = search.get("replay") ?? undefined;
  // 2026-12-04：区分训练、查看结果和复盘，兼容旧复盘链接。
  const mode = search.get("mode") === "result" ? "result"
    : search.get("mode") === "replay" || search.has("replay") ? "replay" : "full";
  const round = search.get("round") ?? "";
  const mistakes = view === "mistakes" || view === "history";
  const kind = search.get("kind") === "category" ? "category" : "unit";
  const speed = search.get("speed") === "slow" ? "slow" : "normal";

  // if (view === "dictation" && code) return <Dictation key={`${kind}:${code}:${speed}:${replayId ?? "full"}`}
  //   kind={kind} code={code} speed={speed} replayId={replayId} />;
  // 2026-12-04：每次进入下一轮复盘都重新初始化作答。
  if (view === "dictation" && code) return <Dictation key={`${kind}:${code}:${speed}:${mode}:${round}`}
    kind={kind} code={code} speed={speed} mode={mode} />;

  return <div className="answer-word-page">
    <nav className="study-view-tabs" aria-label="9988 答案词视图">
      <Link to="?view=audio" aria-current={view === "audio" ? "page" : undefined}>配套音频</Link>
      <Link to="?view=practice" aria-current={view === "practice" ? "page" : undefined}>听写训练</Link>
      {/* <Link to="?view=history" aria-current={view === "history" ? "page" : undefined}>听写记录</Link> */}
      {/* 2026-12-04：第三个视图显示累计错题。 */}
      <Link to="?view=mistakes" aria-current={mistakes ? "page" : undefined}>累计错题</Link>
    </nav>
    {/* {view === "history" ? <History /> : view === "practice" ? <PracticeCatalog /> : <AnswerWordAudio />} */}
    {/* 2026-12-04：旧历史入口也引导到累计错题。 */}
    {mistakes ? <MistakeHistory /> : view === "practice" ? <PracticeCatalog /> : <AnswerWordAudio />}
  </div>;
}
