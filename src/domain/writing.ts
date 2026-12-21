// 2026-11-21：解析本地写作导出，保留题面、分类、图表引用和范文。
// 2026-12-10：题库可以提供结构化图表证据，作为没有可用原图输入时的依据。
import { parseWritingVisual, type WritingStructuredVisual } from "./writingVisual";

export type WritingTask = "1" | "2";

interface WritingText {
  html: string;
  text: string;
}

// 2026-12-17：每篇范文可保存独立的 Markdown 分析，随题源一同读取和编辑。
export interface WritingExample {
  html: string;
  text: string;
  band?: string;
  analysis: string;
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
  // 2026-12-17：题目讲解保存作答思路和范文讲解，随题目 JSON 维护。
  explanation: string;
  examples: WritingExample[];
}

// 2026-11-23：正式提交存正文和时间，题库与统计共用 Task 和题号标识。
// 2026-12-20：Task 2 失败回执随原作文保存，不进入成功报告和学情统计。
export interface GradingFailure {
  requestId: string;
  createdAt: string;
  reason: string;
  model?: string;
  finishReason?: string | null;
  content?: string;
}

export interface WritingSubmission {
  // 2026-12-21：明确区分基于原稿的修订和全新作答，修订目标只在本机查看。
  revisionOf?: string;
  revisionGoal?: string;
  previousId?: string | null;
  gradingFailures?: GradingFailure[];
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
  // 2026-12-21：恢复正文时也恢复本次修改的来源与核对目标。
  revisionOf?: string;
  revisionGoal?: string;
  // 2026-12-20：恢复草稿时仍以开始作答时的提交为基础。
  previousId?: string | null;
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
  // 2026-12-21：经本机核对的 Task 2 单篇成绩。null 表示只有教学反馈，旧记录没有这一字段。
  task2Score?: import("./writingAssessment").EssayScore | null;
  // 2026-12-20：Task 2 报告记录原作答时间和发布请求，历史数据仍按提交 ID 读取。
  submittedAt?: string;
  requestId?: string;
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

// 2026-12-17：范文分析改为题源中的可编辑字段，旧的提交报告匹配逻辑停止使用。
/*
// 2026-12-16：小作文按范文原文匹配批改。调用方已按题库筛选提交，并把最近的提交排在前面。
export function writingExampleAnalyses(question: WritingQuestion, submissions: readonly WritingSubmission[],
  analyses: readonly WritingAnalysis[]) {
  if (question.task !== "1") return [];
  const reports = new Map<string, WritingAnalysis>();
  for (const report of analyses) {
    if (report.task !== question.task || report.questionId !== question.id || !report.content.trim()) continue;
    const prior = reports.get(report.submissionId);
    if (!prior || report.createdAt > prior.createdAt) reports.set(report.submissionId, report);
  }
  const normalize = (text: string) => text.replace(/\r\n?/g, "\n").trim();
  return question.examples.map((example) => {
    const text = normalize(example.text);
    if (!text) return undefined;
    const source = submissions.find((item) => item.task === question.task && item.questionId === question.id
      && reports.has(item.id) && normalize(item.answer) === text);
    return source && reports.get(source.id);
  });
}
*/

// 2026-12-19：题库扫描和编辑使用同一读取规则，遇到历史双 BOM 提示检查原件，不原地修复。
export function parseWritingSource(source: string) {
  if (source.startsWith("\uFEFF\uFEFF")) throw new Error("题源含重复的 UTF-8 BOM，请先备份并检查原文件。");
  // const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  // const body = source.slice(bom.length);
  // const value: unknown = JSON.parse(body);
  const value: unknown = JSON.parse(source.replace(/^\uFEFF/, ""));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("写作题源格式无效。");
  return value as Record<string, unknown>;
}

// 2026-12-19：基于编辑时的原文生成无 BOM 正文，保留换行形式，磁盘前缀仅由 Rust 处理。
export function updateWritingExplanationDocument(source: string, content: string) {
  // const trailing = /\r?\n$/.exec(body)?.[0] ?? "";
  // let data = value as Record<string, unknown>;
  // 2026-12-19：只截取 JSON 结束后的原始空白，不修剪正文。
  const trailing = source.slice(source.trimEnd().length);
  let data = parseWritingSource(source);
  if (Object.hasOwn(data, "explanation")) {
    data.explanation = content;
  } else {
    // 2026-12-17：把新增讲解放在原始归档字段之前，方便后续人工维护。
    const next: Record<string, unknown> = {};
    let inserted = false;
    for (const [key, item] of Object.entries(data)) {
      if (key === "raw" && !inserted) { next.explanation = content; inserted = true; }
      next[key] = item;
    }
    if (!inserted) next.explanation = content;
    data = next;
  }
  const serialized = JSON.stringify(data, null, 1);
  if (!serialized) throw new Error("无法生成写作题源。");
  // const newline = body.includes("\r\n") ? "\r\n" : "\n";
  // return bom + serialized.replace(/\n/g, newline) + trailing;
  // 2026-12-19：只转换 JSON 排版换行，不改 Markdown 字符串内部的换行。
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  return serialized.replace(/\n/g, newline) + trailing;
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
    // 2026-12-17：读取范文自带的 Markdown 分析，缺失时由编辑面板从空内容开始维护。
    return html || content ? [{ html, text: content, band: identifier(example.band) || undefined, analysis: text(example.analysis) }] : [];
  });
  // return { id, file, task, title: title || code || id, code, book: Number(book) || 0, test: Number(test) || 0,
  //   category, topics, prompt, images, examples };
  // 2026-12-10：不合格或缺失的结构化数据继续作为无证据处理。
  return { id, file, task, title: title || code || id, code, book: Number(book) || 0, test: Number(test) || 0,
    category, topics, prompt, explanation: text(input.explanation), images, examples,
    visual: task === "1" ? parseWritingVisual(body.visual) : undefined };
}
