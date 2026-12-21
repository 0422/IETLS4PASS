// 2026-11-21：考官和考生使用紧凑语音条，考官文字可逐条展开。
// import { AudioLines, Play, Square } from "lucide-react";
// 2026-12-08：在自己的语音条左侧提供发音评估入口。
import { AudioLines, Play, Speech, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { SpeakingMessage } from "../domain/speakingPractice";
// 2026-12-21：对话与分析展示同一来源标注。
import { speakingBasis } from "../domain/speakingPractice";
import { desktop, errorText } from "../services/desktop";
// 2026-12-08：评估卡片和原录音播放共享对应的录音标识。
import type { SpeakingAudioInterval } from "../domain/speakingPronunciation";
import { SpeakingPronunciationDialog } from "./SpeakingPronunciationDialog";

interface ContextMenu {
  index: number;
  x: number;
  y: number;
  anchor: HTMLButtonElement;
}

interface Props {
  // 2026-12-08：用会话和附件标识读取当前回答的诊断结果。
  sessionId: string;
  messages: SpeakingMessage[];
  finished: boolean;
  hasVoice: boolean;
  canPlay: boolean;
  playingQuestion?: number;
  playingAudio?: string;
  // 2026-11-27：练习记录回看显示考官文字，可只播放已保存的录音。
  onQuestion?: (text: string, index: number) => void;
  // onAudio: (id: string) => void;
  // 2026-12-08：普通语音播放使用整段，弹窗可回听单词区间。
  onAudio: (id: string, interval?: SpeakingAudioInterval) => void;
  onStopAudio: () => void;
}

// export function SpeakingMessages({ messages, finished, hasVoice, canPlay, playingQuestion, playingAudio, onQuestion, onAudio }: Props) {
// 2026-12-08：对话区维护当前正在查看评估结果的录音。
export function SpeakingMessages({ sessionId, messages, finished, hasVoice, canPlay, playingQuestion, playingAudio,
  onQuestion, onAudio, onStopAudio }: Props) {
  const [visible, setVisible] = useState(() => new Map<number, boolean>());
  const [menu, setMenu] = useState<ContextMenu>();
  // 2026-12-08：关闭弹窗后保留当前对话位置。
  const [assessmentAudio, setAssessmentAudio] = useState<string>();
  const menuAction = useRef<HTMLButtonElement>(null);
  // 2026-11-29：练习结束后无条件显示考官文本，之前的隐藏操作不再生效。
  const isVisible = (index: number) => finished || !hasVoice || (visible.get(index) ?? false);

  useEffect(() => {
    if (!menu) return;
    menuAction.current?.focus();
    const dismiss = () => setMenu(undefined);
    const outside = (event: PointerEvent) => {
      if (event.target !== menuAction.current) dismiss();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss();
        menu.anchor.focus();
      }
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", closeOnEscape);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);

  function openMenu(index: number, anchor: HTMLButtonElement, x: number, y: number) {
    setMenu({ index, anchor, x: Math.max(6, Math.min(x, window.innerWidth - 144)), y: Math.max(6, Math.min(y, window.innerHeight - 54)) });
  }

  return <>
    {messages.map((item, index) => {
      const examiner = item.role === "assistant";
      const isPlaying = examiner ? playingQuestion === index : Boolean(item.audioId && playingAudio === item.audioId);
      return <article className={`speaking-message ${item.role}`} key={index}>
        <b>{examiner ? "考官" : "我"}</b>
        {/* {(examiner ? hasVoice : item.audioId) && <button className="speaking-voice-bar" type="button" } */}
        {/* 2026-12-08：评估和播放各用独立按钮，考官语音条沿用现有播放动作。 */}
        {(examiner ? hasVoice : item.audioId) && <div className="speaking-voice-row">
          {!examiner && item.audioId && <button type="button" className="text-button speaking-voice-assessment"
            aria-haspopup="dialog" aria-label="查看这条录音的发音评估" title="发音评估" disabled={!canPlay}
            onClick={() => setAssessmentAudio(item.audioId)}><Speech size={18} aria-hidden="true" /></button>}
          <button className="speaking-voice-bar" type="button"
            data-playing={isPlaying || undefined} disabled={!canPlay}
            aria-label={isPlaying ? "停止播放" : examiner ? "播放考官问题" : "播放我的录音"}
            aria-haspopup={examiner && !finished ? "menu" : undefined}
            title={examiner ? (finished ? "点击播放考官问题" : "点击播放，右键可显示或隐藏文本") : "点击播放原录音"}
            onClick={() => examiner ? onQuestion?.(item.content, index) : item.audioId && onAudio(item.audioId)}
            onContextMenu={examiner && !finished ? (event) => {
              event.preventDefault();
              openMenu(index, event.currentTarget, event.clientX, event.clientY);
            } : undefined}
            onKeyDown={examiner && !finished ? (event) => {
              if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
              event.preventDefault();
              const rect = event.currentTarget.getBoundingClientRect();
              openMenu(index, event.currentTarget, rect.left, rect.bottom + 4);
            } : undefined}>
            {isPlaying ? <Square size={13} fill="currentColor" aria-hidden="true" /> : <Play size={13} fill="currentColor" aria-hidden="true" />}
            <AudioLines size={21} aria-hidden="true" />
            {!examiner && item.durationMs != null && <span>{Math.max(1, Math.ceil(item.durationMs / 1000))}″</span>}
          </button>
          {/* 2026-12-21：保留右键菜单，提供鼠标和键盘都可发现的单题文本开关。 */}
          {examiner && !finished && <button className="text-button" type="button" aria-expanded={isVisible(index)}
            onClick={() => setVisible((previous) => new Map(previous).set(index, !isVisible(index)))}>
            {isVisible(index) ? "隐藏文本" : "显示文本"}</button>}
        </div>}
        {/* 2026-12-21：标明文字的来源，键入和校对内容不可当作实际发音。 */}
        {!examiner && <small className="muted">{speakingBasis(item)}</small>}
        {(!examiner || isVisible(index)) && <p lang="en">{item.content}</p>}
      </article>;
    })}
    {/* 2026-12-08：弹窗脱离滚动的对话区，关闭时停止片段回听。 */}
    {assessmentAudio && createPortal(<SpeakingPronunciationDialog key={assessmentAudio} sessionId={sessionId} audioId={assessmentAudio}
      onClose={() => { onStopAudio(); setAssessmentAudio(undefined); }}
      onReplay={(interval) => onAudio(assessmentAudio, interval)} />, document.body)}
    {menu && createPortal(<div className="speaking-voice-menu" role="menu" aria-label="考官问题" style={{ left: menu.x, top: menu.y }}>
      <button ref={menuAction} type="button" role="menuitem" onClick={() => {
        setVisible((previous) => new Map(previous).set(menu.index, !isVisible(menu.index)));
        setMenu(undefined);
        menu.anchor.focus();
      }}>{isVisible(menu.index) ? "隐藏文本" : "显示文本"}</button>
    </div>, document.body)}
  </>;
}

// 2026-11-21：历史语音按需读取，切换、取消或退出时释放临时播放资源。
export function useSpeakingPlayback(onError: (message: string) => void) {
  const [playing, setPlaying] = useState<string>();
  // const current = useRef<{ id: string; audio?: HTMLAudioElement; url?: string }>();
  // 2026-12-08：区分正在播放的整条录音与某个词的片段。
  const current = useRef<{ id: string; interval?: SpeakingAudioInterval; audio?: HTMLAudioElement; url?: string }>();

  function clear() {
    const active = current.current;
    current.current = undefined;
    active?.audio?.pause();
    if (active?.url) URL.revokeObjectURL(active.url);
  }

  function stop() {
    clear();
    setPlaying(undefined);
  }

  useEffect(() => clear, []);

  // async function play(sessionId: string, audioId: string) {
  //   const wasPlaying = current.current?.id === audioId;
  // 2026-12-08：再次点击同一个片段时停止，切换单词时跳到新位置。
  async function play(sessionId: string, audioId: string, interval?: SpeakingAudioInterval) {
    const wasPlaying = current.current?.id === audioId && current.current.interval?.start === interval?.start
      && current.current.interval?.end === interval?.end;
    stop();
    if (wasPlaying) return;
    // const request: NonNullable<typeof current.current> = { id: audioId };
    // 2026-12-08：异步读取录音时保留这次选择的时间区间。
    const request: NonNullable<typeof current.current> = { id: audioId, interval };
    current.current = request;
    setPlaying(audioId);

    function finish() {
      if (current.current === request) stop();
    }
    try {
      const bytes = await desktop.speakingAudio(sessionId, audioId);
      if (current.current !== request) return;
      request.url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
      const audio = new Audio(request.url);
      request.audio = audio;
      audio.onended = finish;
      // 2026-12-08：单词回听保留少量前后语境，避免把词首或词尾截掉。
      if (interval) {
        audio.currentTime = Math.max(0, interval.start - 0.12);
        audio.ontimeupdate = () => { if (audio.currentTime >= interval.end + 0.12) finish(); };
      }
      audio.onerror = () => {
        if (current.current !== request) return;
        finish();
        onError("口语录音播放失败。");
      };
      await audio.play();
    } catch (reason) {
      if (current.current !== request) return;
      finish();
      onError(errorText(reason));
    }
  }

  return { playing, play, stop };
}
