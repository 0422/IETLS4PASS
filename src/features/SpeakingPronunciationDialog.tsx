// 2026-12-08：语音条的评估入口打开本机分析卡片，展示从整段到单词和音素的结果。
import { queryOptions, useQuery } from "@tanstack/react-query";
import { Play, X } from "lucide-react";
import { useEffect, useRef } from "react";
import type { SpeakingAudioInterval, SpeakingPronunciationResult } from "../domain/speakingPronunciation";
import { desktop, errorText } from "../services/desktop";

export const speakingPronunciationQuery = (sessionId: string, audioId: string) => queryOptions({
  queryKey: ["speaking-reply-pronunciation", sessionId, audioId],
  queryFn: () => desktop.assessSpeakingReply(sessionId, audioId),
  staleTime: Infinity,
  retry: false,
  retryOnMount: false,
});

const audioIssues: Record<string, string> = {
  clipped: "音量过大，录音出现削波",
  too_noisy: "背景噪声较多",
  too_quiet: "录音声音太小",
  too_short: "与转写相比，有效语音偏短",
  mostly_silence: "录音里有较长的静音",
  not_heard: "没有听到能和转写对应的语音",
};

const stressName: Record<number, string> = { 0: "非重读", 1: "主重音", 2: "次重音" };
const number = (value: number | null | undefined, suffix = "") =>
  typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(1)}${suffix}` : "—";
const scaled = (value: number | null | undefined, suffix: string) =>
  typeof value === "number" ? number(value * 100, suffix) : "—";

function Details({ data, onReplay }: { data: SpeakingPronunciationResult; onReplay: (interval: SpeakingAudioInterval) => void }) {
  const audio = data.audio;
  const issues = [...new Set([...(audio?.issues ?? []), ...data.warnings].map((issue) => audioIssues[issue] ?? issue))];
  const metrics: [string, string][] = [
    ["发音总评", scaled(data.scores.total, " / 100")],
    ["准确度", scaled(data.scores.accuracy, " / 100")],
    ["流利度", scaled(data.scores.fluency ?? data.fluency, " / 100")],
    ["韵律", scaled(data.scores.prosodic, " / 100")],
    ["整段可接受概率", scaled(data.prob, "%")],
    ["完整度", scaled(data.completeness, "%")],
    ["母语相似度", scaled(data.nativeness, "%")],
  ];

  return <>
    {audio?.retry_recommended && <p className="notice" role="status">录音质量可能影响评分，建议重录。</p>}
    <dl className="speaking-pronunciation-metrics">
      {metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <section aria-label="评估参考文本">
      <h3>参考转写</h3>
      <p className="speaking-pronunciation-transcript" lang="en">{data.text}</p>
    </section>
    <section aria-label="单词和音素评分">
      <h3>逐词发音</h3>
      <div className="speaking-pronunciation-words">
        {data.words.map((word, index) => <details key={index}
          data-review={word.omitted || (word.prob < 0.8) || undefined}>
          <summary>
            <b lang="en">{word.text}</b>
            <span>{word.omitted ? "疑似漏词" : scaled(word.score, " / 100")}</span>
          </summary>
          <div className="speaking-pronunciation-word">
            <div className="table-actions">
              <span className="muted">可接受概率 {scaled(word.prob, "%")}</span>
              {!word.omitted && word.end > word.start && word.start >= 0 && <button type="button" className="text-button"
                onClick={() => onReplay(word)}><Play size={14} aria-hidden="true" /> 回听单词</button>}
            </div>
            {word.phones.length > 0 && <ul aria-label="音素评分" className="speaking-pronunciation-phones">
              {word.phones.map((phone, phoneIndex) => <li key={phoneIndex}>
                <b lang="en">/{phone.ipa}/</b> <span>{scaled(phone.score, " / 100")}</span>
                <small className="muted">可接受概率 {scaled(phone.prob, "%")}</small>
              </li>)}
            </ul>}
            {word.stress_prob != null && <p className="muted">单词重音匹配 {scaled(word.stress_prob, "%")}</p>}
            {word.syllables.map((syllable, syllableIndex) => syllable.stress_prob != null && <p className="muted" key={syllableIndex}>
              第 {syllableIndex + 1} 音节{syllable.stress_expected != null && ` · 目标${stressName[syllable.stress_expected] ?? ""}`}
              {" · "}重音匹配 {scaled(syllable.stress_prob, "%")}
            </p>)}
          </div>
        </details>)}
        {data.words.length === 0 && <p className="muted">暂无可定位的单词。</p>}
      </div>
    </section>
    <section aria-label="录音质量">
      <h3>录音质量</h3>
      {issues.length ? <ul className="speaking-pronunciation-issues">{issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
        : <p className="muted">{audio ? "未检测到明显的录音质量问题。" : "暂无录音质量数据。"}</p>}
      {audio && <dl className="speaking-pronunciation-metrics">
        <div><dt>录音时长</dt><dd>{number(audio.duration_s, " 秒")}</dd></div>
        <div><dt>有效语音</dt><dd>{number(audio.speech_s, " 秒")}</dd></div>
        <div><dt>信噪比</dt><dd>{number(audio.snr_db, " dB")}</dd></div>
        <div><dt>峰值电平</dt><dd>{number(audio.peak_dbfs, " dBFS")}</dd></div>
        <div><dt>削波占比</dt><dd>{scaled(audio.clipped_share, "%")}</dd></div>
      </dl>}
    </section>
  </>;
}

export function SpeakingPronunciationDialog({ sessionId, audioId, onClose, onReplay }: {
  sessionId: string;
  audioId: string;
  onClose: () => void;
  onReplay: (interval: SpeakingAudioInterval) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const result = useQuery(speakingPronunciationQuery(sessionId, audioId));
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  return <dialog ref={dialog} className="card reading-score-dialog speaking-pronunciation-dialog" onClose={onClose}
    aria-labelledby="speaking-pronunciation-title">
    <header className="section-heading">
      <div><h2 id="speaking-pronunciation-title">发音评估</h2>
        <span className="muted">本机 Pronunciada{result.data?.version && ` · ${result.data.version}`}</span></div>
      <button type="button" className="text-button speaking-pronunciation-close" aria-label="关闭发音评估"
        onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
    </header>
    {result.isFetching && <p className="muted" role="status">正在分析这条录音…</p>}
    {result.isError && <div>
      <p className="notice danger" role="alert">{errorText(result.error)}</p>
      <button type="button" className="button secondary" disabled={result.isFetching} onClick={() => void result.refetch()}>重试评估</button>
    </div>}
    {result.data && <Details data={result.data} onReplay={onReplay} />}
  </dialog>;
}
