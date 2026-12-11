// 2026-11-21：解析本地写作导出，保留题面、分类、图表引用和范文。
// 2026-12-10：题库可以提供结构化图表证据，作为没有可用原图输入时的依据。
import { parseWritingVisual, type WritingStructuredVisual } from "./writingVisual";

export type WritingTask = "1" | "2";

interface WritingText {
  html: string;
  text: string;
}

export interface WritingQuestion {
  id: string;
  file: string;
  task: WritingTask;
  title: string;
  code: string;
  book: number;
  test: number;
  category: string;
  topics: string[];
  prompt: WritingText;
  images: { url: string; file: string }[];
  // 2026-12-10：只有通过完整性校验的题库数据才参与评分。
  visual?: WritingStructuredVisual;
  examples: (WritingText & { band?: string })[];
}

// 2026-11-23：正式提交存正文和时间，题库与统计共用 Task 和题号标识。
export interface WritingSubmission {
  id: string;
  task: WritingTask;
  questionId: string;
  title: string;
  answer: string;
  submittedAt: string;
  // 2026-12-01：补存本次用时、词数和题源，历史回看不再依赖当前题库。
  elapsedMs?: number;
  wordCount?: number;
  bankId?: string;
  file?: string;
  code?: string;
  category?: string;
}

// 2026-12-01：未提交的正文和计时按题目保存，离开后可以继续。
export interface WritingDraft {
  id: string;
  task: WritingTask;
  questionId: string;
  title: string;
  bankId: string;
  file: string;
  answer: string;
  elapsedMs: number;
  updatedAt: string;
}

// 2026-12-01：AI 批改按提交标识保存，重新批改覆盖同一次提交的结果。
export interface WritingAnalysis {
  id: string;
  submissionId: string;
  task: WritingTask;
  questionId: string;
  title: string;
  createdAt: string;
  model: string;
  content: string;
  // 2026-12-03：正文继续为 Markdown，可选拼写证据随原有单次批改保存。
  spellingErrors?: import("./writingSpelling").WritingSpellingError[];
  // 2026-12-10：结构化评分和旧报告版本随原分析文档保存，兼容旧数据。
  task1V2?: import("./writingTask1V2").WritingTask1Verification;
  previousVersions?: Omit<WritingAnalysis, "previousVersions">[];
}

// export function writingQuestionKey(task: WritingTask, id: string) {
//   return `${task}:${id}`;
// }
// 2026-12-10：题库内的题号参与身份，旧题号键仍用于匹配历史资料。
export function writingQuestionKey(task: WritingTask, id: string, bankId?: string) {
  return bankId ? `${bankId}:${task}:${id}` : `${task}:${id}`;
}

// 2026-12-01：作答题、草稿和历史共用同一套词数规则。
export function writingWordCount(answer: string) {
  return answer.match(/[\p{L}\p{N}]+(?:['’\u2010\u2011-][\p{L}\p{N}]+|(?<=\p{N})[.,]\p{N}+)*/gu)?.length ?? 0;
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
const identifier = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) ? String(value) : text(value);
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

export function writingFileTask(file: string): WritingTask | undefined {
  const task = /^Task\s*([12])\/.+\.json$/i.exec(file)?.[1];
  return task === "1" || task === "2" ? task : undefined;
}

// 2027-01-11：已核验的旧题源文件名用于兼容历史链接及旧备份。
export function sameWritingSource(current: string, requested: string) {
  return current === requested || (requested === "Task 2/是否同意/C8T3W2_剑雅8 Test 3.json"
    && current === "Task 2/同意与否题/C8T3W2_剑雅8 Test 3.json");
}

export function parseWritingQuestion(value: unknown, file: string): WritingQuestion {
  const input = object(value);
  const meta = object(input.meta);
  const task = writingFileTask(file);
  const sourceTask = /^Task\s*([12])$/i.exec(text(meta.task))?.[1];
  if (!task || task !== sourceTask) throw new Error("写作题的 Task 编号与所在目录不一致。");

  const title = text(meta.book) || [text(meta.level1), text(meta.level2)].filter(Boolean).join(" ");
  const code = text(meta.code);
  const id = identifier(meta.questionId) || file;
  const [, book, test] = /剑雅\s*(\d+)\s*Test\s*(\d+)/i.exec(title) ?? [];
  const declaredCategory = text(meta.category) || file.split("/").slice(1, -1).at(0) || "";
  const category = declaredCategory === "是否同意" ? "同意与否题" : declaredCategory;
  const topics = [...new Set(list(meta.topics).map(text).filter(Boolean).flatMap((topic) =>
    topic === "教育与科技类" ? ["教育类", "科技类"] : [topic]))];

  const body = object(input.prompt);
  const prompt = { html: list(body.blocks).map((value) => text(object(value).html)).filter(Boolean).join("\n"), text: text(body.text) };
  if (!prompt.html && !prompt.text) throw new Error("写作题源中没有题面。");
  const images = list(body.images).flatMap((value) => {
    const image = object(value);
    const url = text(image.url);
    const file = text(image.file);
    // return url && file ? [{ url, file }] : [];
    // 2026-12-10：允许题库仅列本机图像文件，不依赖外部 URL。
    return file && (url || task === "1") ? [{ url: url || file, file }] : [];
  });
  const examples = list(input.modelAnswer).flatMap((value) => {
    const example = object(value);
    const html = text(example.html);
    const content = text(example.text);
    return html || content ? [{ html, text: content, band: identifier(example.band) || undefined }] : [];
  });
  // return { id, file, task, title: title || code || id, code, book: Number(book) || 0, test: Number(test) || 0,
  //   category, topics, prompt, images, examples };
  // 2026-12-10：不合格或缺失的结构化数据继续作为无证据处理。
  return { id, file, task, title: title || code || id, code, book: Number(book) || 0, test: Number(test) || 0,
    category, topics, prompt, images, examples, visual: task === "1" ? parseWritingVisual(body.visual) : undefined };
}
