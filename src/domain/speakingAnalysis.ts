// 2026-11-29：口语 AI 分析按练习会话保存，学习诊断和多次练习对比共用同一份数据。
import type { SpeakingPart, SpeakingTopic } from "./speaking";
import { speakingTopicId } from "./speaking";
import type { SpeakingMode, SpeakingSession } from "./speakingPractice";
import { speakingMode, speakingTurns } from "./speakingPractice";
// 2026-12-21：评语按本轮真实陈述题卡和后续问答生成。
import { speakingMaterial } from "./speakingPractice";

export interface SpeakingAnalysis {
  // 2026-12-20：按会话版本和本次请求发布，旧报告仍可回看。
  sessionRevision?: number;
  requestId?: string;
  previousVersions?: Omit<SpeakingAnalysis, "previousVersions">[];
  // 2026-11-29：分析文档按会话标识保存，重新分析覆盖同一次练习的旧结果。
  id: string;
  sessionId: string;
  topicId: string;
  title: string;
  part: SpeakingPart;
  mode: SpeakingMode;
  startedAt: string;
  createdAt: string;
  model: string;
  rounds: number;
  // 2026-11-29：记录分析时的消息数，判断这次练习是否已有新的对话。
  messages: number;
  content: string;
}

export function speakingAnalysisDocument(topic: SpeakingTopic, session: SpeakingSession, content: string,
  model: string, createdAt = new Date().toISOString()): SpeakingAnalysis {
  return {
    id: session.id, sessionId: session.id, topicId: speakingTopicId(topic), title: topic.title, part: topic.part,
    mode: speakingMode(session), startedAt: session.startedAt, createdAt, model,
    rounds: speakingTurns(session).filter(({ answer }) => answer.trim()).length,
    messages: session.messages.length, content,
    // 2026-12-20：冻结分析请求实际使用的会话修订号。
    sessionRevision: session.revision,
  };
}

// 2026-11-29：单次分析的请求带上最近几次历史分析，让模型给出本轮改进效果。
// export function speakingCoachRequest(topic: SpeakingTopic, session: SpeakingSession,
//   previous: SpeakingAnalysis[] = []) {
// 2026-12-16：只把本轮对话交给口语单题分析。
// 2026-12-21：用已配置目标指导下一步练习，按实际文本来源限定反馈。
// export function speakingCoachRequest(topic: SpeakingTopic, session: SpeakingSession) {
export function speakingCoachRequest(topic: SpeakingTopic, session: SpeakingSession, target?: number | null) {
  // 2026-12-21：历史会话优先使用作答时的题卡内容。
  const material = speakingMaterial(topic);
  return {
    // promptIds: ["speaking-coach.md"],
    // 2026-12-16：按口语模块使用独立单次分析模板。
    promptIds: ["speaking-analysis.md"],
    variables: {
      part: String(topic.part),
      stage: session.phase,
      // topic_reference: JSON.stringify({ topic: topic.title, cueCard: topic.part === 2 ? topic.cueCard : undefined,
      //   referenceQuestions: topic.questions }),
      topic_reference: JSON.stringify({ topic: topic.title, cueCard: session.cueCard ?? material.cueCard,
        referenceQuestions: material.questions }),
      // transcript: JSON.stringify(speakingTurns(session).map(({ question, answer }, index) => ({
      //   round: index + 1, question, answer,
      target_band: target == null ? "" : String(target),
      transcript: JSON.stringify(speakingTurns(session).map(({ question, answer, basis }, index) => ({
        round: index + 1, question, answer, basis,
      })), null, 2),
      // 2026-11-29：没有历史练习时传“无”，由模板说明这是第一次分析。
//       previous: previous.length ? JSON.stringify(previous.map((item) => ({
//         startedAt: item.startedAt, mode: item.mode, rounds: item.rounds, analysis: item.content,
//       })), null, 2) : "无",
    },
  };
}

// 2026-11-29：多次练习对比把同一话题的各次分析按开始时间排序后交给陪练分析文档。
// export function speakingProgressRequest(topic: SpeakingTopic, analyses: SpeakingAnalysis[]) {
//   const attempts = [...analyses].sort((left, right) => left.startedAt.localeCompare(right.startedAt))
//     .map((analysis, index) => ({
//       attempt: index + 1, startedAt: analysis.startedAt, mode: analysis.mode, rounds: analysis.rounds,
//       analysis: analysis.content,
//     }));
//   return {
//     promptIds: ["speaking-progress.md"],
//     variables: {
//       part: String(topic.part),
//       topic_reference: JSON.stringify({ topic: topic.title, cueCard: topic.part === 2 ? topic.cueCard : undefined,
//         referenceQuestions: topic.questions }),
//       attempts: JSON.stringify(attempts, null, 2),
//     },
//   };
// }
