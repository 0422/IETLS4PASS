// 2026-12-08：页面注册结构化快照，助手只在发送消息时读取当前提供者。
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { Answer, Answers, Explanation, PracticeRecord, ReadingExam } from "../domain/types";

export type AssistantAttempt =
  // | { kind: "reading" | "listening"; bankId: string; examId: string; recordId?: string }
  // 2026-12-08：听力旧版题库 ID 仍能匹配同一节的历史提交。
  // | { kind: "reading" | "listening"; bankId: string; examId: string; legacyExamId?: string; recordId?: string }
  // 2026-12-19：阅读比较只允许附加同版历史判分。
  | { kind: "reading"; bankId: string; examId: string; recordId?: string; readingSourceHash?: string }
  | { kind: "listening"; bankId: string; examId: string; legacyExamId?: string; recordId?: string }
  | { kind: "writing"; task: "1" | "2"; questionId: string; bankId: string; recordId?: string }
  | { kind: "speaking"; topicId: string; recordId?: string };

export interface AssistantPageContext {
  module: "reading" | "listening" | "writing" | "speaking" | "notes";
  title: string;
  data: Record<string, unknown>;
  attempt?: AssistantAttempt;
}

type Provider = { label: string; read: () => AssistantPageContext | undefined };
let active: Provider | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(provider: Provider | undefined) {
  active = provider;
  listeners.forEach((listener) => listener());
}

export function useAssistantPageContext(label: string | undefined, read: Provider["read"]) {
  const latest = useRef(read);
  useLayoutEffect(() => { latest.current = read; });
  useLayoutEffect(() => {
    if (!label) return;
    const provider = { label, read: () => latest.current() };
    publish(provider);
    return () => { if (active === provider) publish(undefined); };
  }, [label]);
}

// export function useAssistantPageLabel() {
//   return useSyncExternalStore(subscribe, () => active?.label, () => undefined);
// }
// 2026-12-12：按页面提供者识别附带范围，同为“听力”的不同题页也会更新状态。
export function useAssistantPageProvider() {
  return useSyncExternalStore(subscribe, () => active, () => undefined);
}

// export function readAssistantPageContext() {
//   return active?.read();
// }
// 2026-12-12：发送时只读取仍处于当前页面的已授权资料。
export function readAssistantPageContext(provider: Provider) {
  return active === provider ? provider.read() : undefined;
}

// 2026-12-08：正文保留段落，省略 HTML 标签和媒体内容。
export function assistantText(value: string | undefined, limit: number) {
  const text = value?.trim();
  return text && text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function plainHtml(value: string | undefined) {
  if (!value) return "";
  const template = document.createElement("template");
  template.innerHTML = value;
  template.content.querySelectorAll("script, style, iframe, object").forEach((node) => node.remove());
  template.content.querySelectorAll("input, textarea").forEach((node) => node.replaceWith(" ____ "));
  template.content.querySelectorAll("select").forEach((node) => {
    const options = [...node.options].map((option) => option.text.trim()).filter(Boolean);
    node.replaceWith(` ____ (${options.join(" / ")}) `);
  });
  template.content.querySelectorAll("br, p, li, tr, h1, h2, h3").forEach((node) => node.after("\n"));
  return template.content.textContent?.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim() ?? "";
}

function answerPreview(answer: Answer) {
  return answer === null ? null : assistantText(Array.isArray(answer) ? answer.join(" / ") : answer, 140);
}

// 2026-12-08：用同一套题号、题干和作答快照支持阅读与听力，提交后才附带该次评分。
export function assistantPracticeData(
  exam: ReadingExam | undefined,
  answers: Answers,
  result: PracticeRecord | undefined,
  focus?: string,
  explanation?: Explanation | null,
  // 2026-12-12：听力题组需要容纳完整说明与选项，默认仍沿用既有预览长度。
  questionTextLimit = 1100,
) {
  const groups = [...(exam?.questionGroups ?? [])];
  if (focus) {
    const index = groups.findIndex(({ questionIds }) => questionIds.includes(focus));
    if (index > 0) groups.unshift(...groups.splice(index, 1));
  }
  const display = exam?.questionDisplayMap;
  const details = result?.details?.slice(0, 50).map((item) => ({
    questionId: item.questionId, question: item.label, answer: answerPreview(item.userAnswer),
    correct: answerPreview(item.correctAnswer), points: item.points, possible: item.possible,
  }));
  const explanations = explanation?.questionExplanations?.flatMap((group) => [
    ...(group.text ? [{ question: group.sectionTitle, text: assistantText(group.text, 240) }] : []),
    ...(group.items ?? []).map((item) => ({
      question: item.questionNumber ?? item.questionId, text: assistantText(item.text, 240),
    })),
  ]).slice(0, 32);
  return {
    focus: focus ? { id: focus, question: display?.[focus] ?? focus } : undefined,
    passage: assistantText(exam?.passage.blocks.map(({ html }) => plainHtml(html)).join("\n"), 4200),
    questions: groups.slice(0, 14).map((group) => ({
      ids: group.questionIds.slice(0, 50),
      numbers: group.questionIds.slice(0, 50).map((id) => display?.[id] ?? id),
      // text: assistantText([plainHtml(group.leadHtml), plainHtml(group.bodyHtml)].filter(Boolean).join("\n"), 1100),
      // 2026-12-12：按当前模块需要保留题组文本。
      text: assistantText([plainHtml(group.leadHtml), plainHtml(group.bodyHtml)].filter(Boolean).join("\n"), questionTextLimit),
    })),
    answers: Object.entries(answers).slice(0, 50).map(([id, answer]) => ({
      id, question: display?.[id] ?? id, answer: answerPreview(answer),
    })),
    result: result && { points: result.points, possible: result.possible, elapsedMs: result.elapsedMs, details },
    explanations,
  };
}
