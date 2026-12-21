// 2026-12-10：核验新版批改报告的分数、引用及拼写，把可见报告与附录分开保存。
import type { WritingAnalysis, WritingSubmission } from "./writing";
import { verifyTask1WritingSpelling } from "./writingSpelling";

const dimensions = ["TA", "CC", "LR", "GRA"] as const;
type Dimension = typeof dimensions[number];
type Scores = Record<Dimension, number | null>;
const kinds = ["Evidence", "Error", "Awkward", "Enhancement", "Content"] as const;
type Kind = typeof kinds[number];

interface Citation {
  quote: string;
  kind: Kind;
  dimensions: Dimension[];
  key: boolean;
  subtype?: string;
  correct?: string;
  context?: string;
}

export interface WritingVisualEvidence {
  kind: "images" | "structured" | "none";
  imageCount: number;
  reason: "image_missing" | "no_image" | "text_model" | "image_unavailable" | null;
}

interface Task1Reply {
  content: string;
  model: string;
  finishReason: string | null;
  evidence: WritingVisualEvidence;
  promptRevisions: Record<string, string>;
  configuredModel: string;
}

export interface WritingTask1Verification {
  version: 2;
  scores: Scores;
  mean: number | null;
  overall: number | null;
  citations: Citation[];
  invalidQuotes: number;
  invalidDimensions: Dimension[];
  scoreCorrected: boolean;
  evidence: WritingVisualEvidence;
  promptRevisions: Record<string, string>;
  configuredModel: string;
}

function normalized(value: string) {
  return value.normalize("NFC").replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/gu, "").replace(/\s+/gu, " ");
}

// 2026-12-10：原文匹配保留大小写、词形和标点，防止引文只匹配到单词的一部分。
// 2026-12-21：两类作文都用相同词界检查，避免把词中一段字母当成引用证据。
// function quoteOffsets(essay: string, quote: string) {
export function quoteOffsets(essay: string, quote: string) {
  const positions: number[] = [];
  if (!quote) return positions;
  const wordChar = /[\p{L}\p{N}\p{M}]/u;
  const startsWord = /^[\p{L}\p{N}\p{M}]/u.test(quote);
  const endsWord = /[\p{L}\p{N}\p{M}]$/u.test(quote);
  for (let at = essay.indexOf(quote); at >= 0; at = essay.indexOf(quote, at + 1)) {
    const before = /.$/u.exec(essay.slice(0, at))?.[0] ?? "";
    const after = /^./u.exec(essay.slice(at + quote.length))?.[0] ?? "";
    if ((!startsWord || !wordChar.test(before)) && (!endsWord || !wordChar.test(after))) positions.push(at);
  }
  return positions;
}

function fail(detail: string): never { throw new Error(`Task 1 V2 报告校验失败。${detail} 请重新分析。`); }

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function dimension(value: unknown): value is Dimension { return dimensions.some((key) => key === value); }

function parseCitation(value: unknown): Citation {
  const { quote, kind, dimensions: affected, key, subtype, correct, context } = object(value);
  const type = kinds.find((value) => kind === value);
  if (typeof quote !== "string" || !normalized(quote).trim() || !type || !Array.isArray(affected) ||
      !affected.every(dimension) || typeof key !== "boolean" || (key && !affected.length) ||
      (type === "Enhancement" && (key || affected.length))) {
    return fail("引用附录格式或类别有误。");
  }
  if (type === "Error" && subtype === "spelling" && (typeof correct !== "string" || !correct.trim() ||
      typeof context !== "string" || !normalized(context).trim())) {
    return fail("拼写证据缺少更正或原文语境。");
  }
  return { quote, kind: type, dimensions: [...new Set(affected)], key,
    subtype: typeof subtype === "string" ? subtype : undefined,
    correct: typeof correct === "string" ? correct : undefined,
    context: typeof context === "string" ? context : undefined };
}

function scoresFrom(value: unknown, evidence: WritingVisualEvidence): Scores {
  const raw = object(value);
  const scores = {} as Scores;
  for (const name of dimensions) {
    const band = raw[name];
    if (name === "TA" && band === null) { scores[name] = null; continue; }
    if (typeof band !== "number" || !Number.isInteger(band) || band < 0 || band > 9) {
      return fail(`${name} 的分数须为 0–9 的整数，或在 TA 无法评估时为空。`);
    }
    scores[name] = band;
  }
  if (evidence.kind === "none" && scores.TA !== null) return fail("模型在缺少图表证据时给出了 TA 分数。");
  return scores;
}

const overallLine = /^\s*[-*]?\s*\**AI\s*练习估分\**\s*[:：]\s*(.*)$/iu;
const meanLine = /^\s*[-*]?\s*\**原始均值\**\s*[:：]\s*(.*)$/u;
const scoreRow = /^(\s*\|\s*\**(TA|CC|LR|GRA)(?=[\s（(*|])[^|]*\|)\s*([^|]*)(\|.*)$/u;

function displayedBand(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;
  const text = value.replace(/[*_`]/gu, "").trim();
  if (/^无法(?:可靠)?评估$/u.test(text)) return null;
  return /^(?:Band\s*)?[0-9](?:\.\d+)?$/iu.test(text) ? Number(text.replace(/^Band\s*/iu, "")) : undefined;
}

function reconciledMarkdown(markdown: string, scores: Scores, overall: number | null, mean: number | null) {
  const headings = [...markdown.matchAll(/^#{1,6}[ \t]+([0-6])[.、．)）](?=[ \t\S]).*$/gmu)];
  if (headings.length !== 7 || headings.some((heading, index) => Number(heading[1]) !== index)) {
    return fail("可见报告须按顺序包含 0–6 节。");
  }
  if (!markdown.slice(0, headings[1].index).trimEnd().endsWith("不需要解释这些现象产生的原因，也不需要逐一罗列所有数据。")) {
    return fail("第 0 节缺少规定的结尾。");
  }
  const start = headings[1].index;
  const end = headings[2].index;
  const seen = new Set<string>();
  let corrected = false;
  function record(name: string, raw: string, expected: number | null, format: (band: number) => string) {
    if (seen.has(name)) return fail(`第 1 节出现重复评分字段 ${name}。`);
    seen.add(name);
    if (displayedBand(raw) !== expected) corrected = true;
    return expected === null ? "无法可靠评估" : format(expected);
  }
  const section = markdown.slice(start, end).split("\n").map((line) => {
    const overallMatch = overallLine.exec(line);
    if (overallMatch) return `AI 练习估分：${record("overall", overallMatch[1], overall, (value) => `Band ${value.toFixed(1)}`)}  `;
    const meanMatch = meanLine.exec(line);
    if (meanMatch) return `原始均值：${record("mean", meanMatch[1], mean, String)}  `;
    const row = scoreRow.exec(line);
    if (!row || !dimension(row[2])) return line;
    return `${row[1]} ${record(row[2], row[3], scores[row[2]], String)} ${row[4]}`;
  }).join("\n");
  if (seen.size !== 6) return fail("第 1 节缺少分项评分、原始均值或总分。");
  return { content: markdown.slice(0, start) + section + markdown.slice(end), corrected };
}

// function matchCitations(markdown: string, essay: string, citations: Citation[]) {
// 2026-12-10：正文直接以提交的作文为准，附录负责分类和关键评分证据。
function matchCitations(markdown: string, essay: string, citations: Citation[], explicitQuotes: boolean) {
  const source = normalized(essay);
  const verified: Citation[] = [];
  // const approved = new Set<string>();
  const declared = new Set<string>();
  const invalid = new Set<string>();
  const invalidDimensions = new Set<Dimension>();
  const needsSpelling = citations.some(({ kind, subtype }) => kind === "Error" && subtype === "spelling");
  const positions = needsSpelling ? [...essay.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)].map((word) => ({
    word: word[0], original: word.index, normalized: normalized(essay.slice(0, word.index)).length,
  })) : [];
  const spelling: Parameters<typeof verifyTask1WritingSpelling>[1] = [];
  for (const citation of citations) {
    const quote = normalized(citation.quote).trim();
    // 2026-12-10：已声明为原文的片段仍须核验，普通格式的改写与例句不纳入引用。
    declared.add(quote);
    let found = quoteOffsets(source, quote).length > 0;
    if (found && citation.kind === "Error" && citation.subtype === "spelling" && citation.context && citation.correct) {
      const context = normalized(citation.context).trim();
      const occurrences = quoteOffsets(source, context);
      const matched = positions.filter((token) => normalized(token.word) === quote && occurrences.some((start) =>
        token.normalized >= start && token.normalized + quote.length <= start + context.length));
      found = matched.length > 0;
      if (found) spelling.push({ wrong: quote, correct: citation.correct.trim(), positions: new Set(matched.map((token) => token.original)) });
    }
    if (!found) {
      invalid.add(quote);
      if (citation.key) citation.dimensions.forEach((name) => invalidDimensions.add(name));
      continue;
    }
    // approved.add(quote);
    verified.push(citation);
  }

  // 2026-12-10：换行引用使用同一归一化规则，评分表中无法核对的引文标记对应分项。
  const scoringStart = markdown.search(/^#{1,6}[ \t]+1[.、．)）]/mu);
  const scoringEnd = markdown.search(/^#{1,6}[ \t]+2[.、．)）]/mu);
  // const content = markdown.replace(/`([^`]+)`/gu, (original: string, value: string, offset: number) => {
  // 2026-12-10：识别明确标注的原文，同时兼容只用反引号的已自定义旧版 Prompt。
  const content = markdown.replace(/(【原文】[ \t]*)?`([^`]+)`/gu, (original: string, marker: string | undefined, value: string, offset: number) => {
    const quote = normalized(value).trim();
    // if (approved.has(quote)) return original;
    // 2026-12-10：在作文中定位成功的短引文无需在附录原样重复。
    if (!marker && explicitQuotes && !declared.has(quote)) return original;
    if (quoteOffsets(source, quote).length > 0) return `\`${value}\``;
    invalid.add(quote);
    if (offset >= scoringStart && offset < scoringEnd) {
      const start = markdown.lastIndexOf("\n", offset) + 1;
      const row = scoreRow.exec(markdown.slice(start, markdown.indexOf("\n", offset)));
      if (row && dimension(row[2])) invalidDimensions.add(row[2]);
    }
    return "[原文引用未通过校验]";
  });
  const otherKinds = new Set(verified.filter((item) => item.kind !== "Evidence" &&
    !(item.kind === "Error" && item.subtype === "spelling")).map(({ quote }) => normalized(quote).trim()));
  const spellingErrors = verifyTask1WritingSpelling(essay, spelling.filter(({ wrong }) => !otherKinds.has(wrong)));
  return { content, verified, invalidQuotes: invalid.size, invalidDimensions: [...invalidDimensions], spellingErrors };
}

export function writingTask1Document(submission: WritingSubmission, reply: Task1Reply, prior?: WritingAnalysis): WritingAnalysis {
  if (reply.finishReason === "length") return fail("模型回复被长度限制截断。");
  const block = /\n\s*<!--\s*writing-task1-v2\s*-->\s*```json\s*([\s\S]*?)\s*```\s*$/iu.exec(reply.content);
  if (!block) return fail("模型没有返回完整的 0–6 节报告和校验附录。");
  const markdown = reply.content.slice(0, block.index).trim().replace(/\r\n/gu, "\n");
  if (/```/u.test(markdown)) return fail("可见报告不能包含代码块。");
  let parsed: unknown;
  try { parsed = JSON.parse(block[1]); } catch { return fail("校验附录不是有效的 JSON。"); }
  const raw = object(parsed);
  if (!Array.isArray(raw.citations) || raw.citations.length > 250) return fail("校验附录缺少引用列表或超出上限。");
  const scores = scoresFrom(raw.scores, reply.evidence);
  const mean = scores.TA === null ? null : dimensions.reduce((total, name) => total + (scores[name] ?? 0), 0) / 4;
  const overall = mean === null ? null : Math.round(mean * 2) / 2;
  const report = reconciledMarkdown(markdown, scores, overall, mean);
  // const checked = matchCitations(report.content, submission.answer, raw.citations.map(parseCitation));
  // 2026-12-10：新版明确标注原文，未更新的自定义模板继续按旧语法校验。
  const explicitQuotes = raw.citation_format === "explicit-v1" || /【原文】[ \t]*`/u.test(report.content);
  const checked = matchCitations(report.content, submission.answer, raw.citations.map(parseCitation), explicitQuotes);
  const scoreCorrected = report.corrected || displayedBand(raw.mean) !== mean || displayedBand(raw.overall) !== overall;
  // 2026-12-10：重批保留旧版本，且不把旧词表条目误作新报告的拼写证据。
  let previousVersions: WritingAnalysis["previousVersions"];
  if (prior) {
    const { previousVersions: history, ...previous } = prior;
    previousVersions = [...(history ?? []), previous];
  }
  return {
    id: submission.id, submissionId: submission.id, task: submission.task, questionId: submission.questionId,
    title: submission.title, createdAt: new Date().toISOString(), content: checked.content, model: reply.model,
    spellingErrors: checked.spellingErrors, previousVersions,
    task1V2: { version: 2, scores, mean, overall, citations: checked.verified, invalidQuotes: checked.invalidQuotes,
      invalidDimensions: checked.invalidDimensions, scoreCorrected, evidence: reply.evidence,
      promptRevisions: reply.promptRevisions, configuredModel: reply.configuredModel },
  };
}
