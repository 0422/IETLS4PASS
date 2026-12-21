// 2026-11-21：按 Part 执行口语阶段、时长与轮次，本机保存结构化对话。
import type { SpeakingPart, SpeakingTopic } from "./speaking";
import { speakingTopicId } from "./speaking";
// 2026-11-21：每场练习记录选定的 Kokoro 音色。
import { defaultExaminerVoice } from "./kokoroSpeech";
import type { ExaminerVoice } from "./kokoroSpeech";

export type SpeakingPhase = "questions" | "prepare" | "long-turn" | "follow-up" | "finished";
export type SpeakingEndReason = "time" | "rounds" | "manual";
// 2026-11-29：严格计时按 Part 时长自动结束，练习模式放宽到兜底上限，Part 1 完全不计时。
export type SpeakingMode = "timed" | "practice" | "untimed";

export interface SpeakingMessage {
  role: "assistant" | "user";
  content: string;
  at: string;
  elapsedMs: number;
  phase: SpeakingPhase;
  model?: string;
  input?: "text" | "voice";
  durationMs?: number;
  // 2026-11-21：已提交的语音回答引用本机录音附件。
  audioId?: string;
}

export interface SpeakingSession {
  // 2026-12-20：最后一次问答或阶段变更的会话修订号，由存储事务维护。
  messageRevision?: number;
  id: string;
  revision: number;
  topicId: string;
  title: string;
  book?: string;
  part: SpeakingPart;
  startedAt: string;
  updatedAt: string;
  phase: SpeakingPhase;
  elapsedMs: number;
  phaseStartedMs: number;
  runningSince: number | null;
  messages: SpeakingMessage[];
  endReason?: SpeakingEndReason;
  // 2026-11-21：旧存档可缺少此字段，回放时使用默认音色。
  examinerVoice?: ExaminerVoice;
  // 2026-11-29：旧存档缺少此字段时按严格计时处理。
  mode?: SpeakingMode;
}

// 2026-11-27：总览计数和练习记录采用相同的口语完成条件。
// export function isSubmittedSpeakingSession(session: SpeakingSession) {
// 2026-12-20：总览只需每条消息的角色，提交判定继续复用同一条件。
export type SpeakingSummary = Pick<SpeakingSession,
  "id" | "topicId" | "revision" | "messageRevision" | "startedAt" | "updatedAt" | "phase" | "part" | "elapsedMs"
> & { messages: Pick<SpeakingMessage, "role">[] };

export function isSubmittedSpeakingSession(session: SpeakingSummary) {
  return session.phase === "finished" && session.messages.some(({ role }) => role === "user");
}

export const speakingLimits = {
  1: { totalMs: 300_000, rounds: 4 },
  2: { totalMs: 240_000, rounds: 2 },
  3: { totalMs: 300_000, rounds: 5 },
} as const;

// 2026-11-21：在新会话上固定考官音色和计时模式，历史回放沿用该次选择。
export function startSpeakingSession(topic: SpeakingTopic, now: number, examinerVoice: ExaminerVoice = defaultExaminerVoice,
  mode: SpeakingMode = "timed"): SpeakingSession {
  const time = new Date(now).toISOString();
  return {
    id: crypto.randomUUID(), revision: 0, topicId: speakingTopicId(topic), title: topic.title, book: topic.book,
    part: topic.part, startedAt: time, updatedAt: time, phase: topic.part === 2 ? "prepare" : "questions",
    elapsedMs: 0, phaseStartedMs: 0, runningSince: topic.part === 2 ? now : null, messages: [],
    // 2026-11-21：只存音色标识，考官语音按需在本机合成。
    examinerVoice,
    // 2026-11-29：Part 1 不计时，其余 Part 在开始时固定模式。
    mode: topic.part === 1 ? "untimed" : mode,
  };
}

// 2026-11-29：Part 1 不再计时，旧记录里的 Part 1 也按不计时处理。
export function speakingMode(session: SpeakingSession): SpeakingMode {
  if (session.part === 1) return "untimed";
  return session.mode ?? "timed";
}

export function speakingTimed(session: SpeakingSession) {
  return speakingMode(session) === "timed";
}

// 2026-11-29：Part 1 没有时间上限，练习模式不按考试时长计时但有兜底上限。
export const speakingPracticeFactor = 2;
export function speakingTimeLimit(session: SpeakingSession) {
  const mode = speakingMode(session);
  if (mode === "untimed") return Number.POSITIVE_INFINITY;
  const limit = speakingLimits[session.part].totalMs;
  return mode === "practice" ? limit * speakingPracticeFactor : limit;
}

export function speakingDeadline(session: SpeakingSession) {
  const mode = speakingMode(session);
  // 2026-11-29：不计时和练习模式都没有阶段截止时间，只在兜底上限处结束。
  if (mode === "untimed") return Number.POSITIVE_INFINITY;
  if (mode === "practice") return speakingTimeLimit(session);
  const limit = speakingLimits[session.part].totalMs;
  if (session.phase === "prepare") return Math.min(limit, session.phaseStartedMs + 60_000);
  if (session.phase === "long-turn") return Math.min(limit, session.phaseStartedMs + 120_000);
  return limit;
}

export function speakingElapsed(session: SpeakingSession, now: number) {
  const running = session.runningSince === null ? 0 : Math.max(0, now - session.runningSince);
  return Math.min(speakingDeadline(session), session.elapsedMs + running);
}

export function pauseSpeaking(session: SpeakingSession, now: number): SpeakingSession {
  return { ...session, elapsedMs: speakingElapsed(session, now), runningSince: null };
}

export function speakingRoundCount(session: SpeakingSession) {
  const phase = session.part === 2 ? "follow-up" : "questions";
  return session.messages.filter((item) => item.phase === phase && item.role === "user").length;
}

export function finishSpeaking(session: SpeakingSession, reason: SpeakingEndReason, now: number): SpeakingSession {
  return { ...pauseSpeaking(session, now), phase: "finished", endReason: reason };
}

// 2026-11-21：把答案写入会话后再确定追问或结束，转写时可恢复已暂停的时钟快照。
export function recordSpeakingAnswer(
  // 2026-11-21：确认后的文字与原录音一同关联到回答。
  session: SpeakingSession, content: string, input: "text" | "voice", now: number, duration?: number, audioId?: string,
): SpeakingSession {
  const paused = pauseSpeaking(session, now);
  const previous = paused.messages.at(-1);
  const turnStart = previous?.phase === paused.phase ? previous.elapsedMs : paused.phaseStartedMs;
  const message: SpeakingMessage = {
    role: "user", content: content.trim(), at: new Date(now).toISOString(), elapsedMs: paused.elapsedMs,
    phase: paused.phase, input, durationMs: duration ?? Math.max(0, paused.elapsedMs - turnStart),
    // 2026-11-21：键盘回答不创建音频引用。
    ...(input === "voice" && audioId ? { audioId } : {}),
  };
  const next: SpeakingSession = { ...paused, messages: [...paused.messages, message] };
  // 2026-11-29：练习模式放宽到兜底上限；不计时的 Part 1 不按轮数结束，由考生自己结束。
  if (next.elapsedMs >= speakingTimeLimit(next)) return finishSpeaking(next, "time", now);
  if (next.phase === "long-turn") return { ...next, phase: "follow-up", phaseStartedMs: next.elapsedMs };
  if (speakingMode(next) !== "untimed" && speakingRoundCount(next) >= speakingLimits[next.part].rounds) {
    return finishSpeaking(next, "rounds", now);
  }
  return next;
}

export function beginLongTurn(session: SpeakingSession, now: number): SpeakingSession {
  const prepared = pauseSpeaking(session, now);
  return { ...prepared, phase: "long-turn", phaseStartedMs: prepared.elapsedMs, runningSince: now };
}

// 2026-11-29：不计时的 Part 1 到达默认轮数后停止自动提问，由考生决定继续或结束。
export function speakingRoundLimit(session: SpeakingSession) {
  return speakingMode(session) === "untimed" && speakingRoundCount(session) >= speakingLimits[session.part].rounds;
}

export function awaitingQuestion(session: SpeakingSession) {
  const phase = session.phase;
  return (phase === "questions" || phase === "follow-up") && !session.endReason
    && !speakingRoundLimit(session)
    && session.messages.at(-1)?.role !== "assistant";
}


// 2026-11-29：AI 分析按轮次对齐考官提问与考生回答。
export interface SpeakingTurn {
  question: string;
  answer: string;
}

export function speakingTurns(session: SpeakingSession): SpeakingTurn[] {
  const turns: SpeakingTurn[] = [];
  for (const message of session.messages) {
    if (message.role === "assistant") {
      turns.push({ question: message.content, answer: "" });
      continue;
    }
    // 2026-11-29：Part 2 的陈述没有考官消息，单独成为一轮并标明无提问。
    const open = turns.at(-1);
    if (open && !open.answer) open.answer = message.content;
    else turns.push({ question: "", answer: message.content });
  }
  return turns;
}

// 2026-11-22：口语业务只传文档标识、题目数据与对话历史。
export function examinerRequest(topic: SpeakingTopic, session: SpeakingSession) {
  const stage = session.phase === "follow-up" ? "part_2_follow_up" : topic.part === 3 ? "part_3" : "part_1";
  return {
    promptIds: ["speaking-examiner.md"],
    variables: {
      part: String(topic.part),
      stage,
      topic_reference: JSON.stringify({ topic: topic.title, cueCard: topic.part === 2 ? topic.cueCard : undefined,
        referenceQuestions: topic.questions }),
    },
    messages: session.messages.map(({ role, content }) => ({ role, content })),
  };
}
