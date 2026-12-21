// 2026-12-10：Task 1 V2 的确定性校验回归。评分文本为协议样例，不代表真实模型输出。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("./") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/domain/")) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
} });
const { writingTask1Document } = await import("../src/domain/writingTask1V2.ts");
const { parseWritingVisual, writingChartFiles } = await import("../src/domain/writingVisual.ts");
const { writingAnalysisRequest, writingTask1Request } = await import("../src/domain/writingAnalysis.ts");
const { writingAnalysisCaptures } = await import("../src/domain/writingVocabularySources.ts");
// const { writingReportScores, writingDiagnosisPayload } = await import("../src/domain/writingDiagnosis.ts");
// 2026-12-20：正式汇总只测五视图的入参，旧统计另列为兼容用例。
const { writingSources, summaryRequest } = await import("../src/domain/studyDiagnosis.ts");
function summaryItem(analysis) {
  const sources = writingSources("1", [submission], [analysis], (s) => s.questionId);
  return JSON.parse(summaryRequest("task1", sources).messages[0].content).报告[0];
}
hooks.deregister();

const question = { id: "chart", file: "Task 1/图表/chart.json", code: "sample", book: 18, test: 2, task: "1", title: "图表",
  category: "柱状图", prompt: { text: "The chart compares three time periods.", html: "" }, images: [], examples: [], topics: [] };
const submission = { id: "submitted", task: "1", questionId: "chart", title: "图表", bankId: "bank", file: question.file,
  answer: "This example uses a cafe\u0301 name.\r\nThe number reached\u00a0a peak. The figure experience a drop.\n\nThe enviroment improved. The enviroment changed. We recieve support.",
  submittedAt: "2026-12-10T09:00:00Z" };
const withImages = { kind: "images", imageCount: 2, reason: null };

// 2026-12-10：模拟带逐字原文标记的新版附录，以及继续使用原语法的自定义模板。
function example({ evidence = withImages, scores = { TA: 7, CC: 7, LR: 7, GRA: 8 }, mean = 7.25, overall = 7.5,
  citations = [], citationFormat, reason = "论据和判档理由。", detail = "中文教学建议。" } = {}) {
  const band = (value) => value === null ? "无法可靠评估" : String(value);
  const markdown = [
    "### 0. 本题的关键得分点", "", "不需要解释这些现象产生的原因，也不需要逐一罗列所有数据。", "",
    "### 1. 评分", "", `AI 练习估分：${overall === null ? band(null) : `Band ${overall}`}`, `原始均值：${band(mean)}`, "",
    "| 维度 | Band | 原文证据与判档理由 | 达到下一档的关键差距 |", "|---|---|---|---|",
    ...Object.entries(scores).map(([name, value]) => `| ${name} | ${band(value)} | ${name === "GRA" ? reason : "中文说明"} | 中文说明 |`), "",
    "### 2. 总体评价", "中文说明。", "### 3. 内容与结构评价", "中文说明。", "### 4. 用词评价与示例", detail,
    "### 5. 用句评价与示例", "中文说明。", "### 6. 本次提升建议", "中文说明。",
  ].join("\n");
  return { content: `${markdown}\n\n<!-- writing-task1-v2 -->\n\`\`\`json\n${JSON.stringify({ scores, mean, overall, citations, citation_format: citationFormat })}\n\`\`\``,
    evidence, finishReason: "stop", promptRevisions: { "writing-coach-task1-v2.md": "revision" }, model: "example", configuredModel: "example-model" };
}

const numericPanel = { kind: "chart", title: "Number of households", unit: "million households", periods: ["2007", "2011"],
  series: [{ label: "Example group", values: [{ value: 25, approximate: true }, { value: 28, approximate: false }] }] };

test("T09：无可靠图表，TA 和总分保存为 null，各语言维度继续纳入诊断", () => {
  const evidence = { kind: "none", imageCount: 0, reason: "text_model" };
  const reply = example({ evidence, scores: { TA: null, CC: 7, LR: 6, GRA: 8 }, mean: null, overall: null });
  const result = writingTask1Document(submission, reply);
  assert.equal(result.task1V2.mean, null);
  assert.equal(result.task1V2.overall, null);
  assert.match(result.content, /AI 练习估分：无法可靠评估/);
  // const scores = writingReportScores(result);
  // const payload = writingDiagnosisPayload({ task: "1", mode: "overall", category: "" }, [{ topics: [], scores }]);
  // assert.equal(payload.statistics.scored_practice_count, 0);
  // assert.equal(payload.statistics.average_band, null);
  // assert.deepEqual(payload.statistics.average_scores, { CC: 7, LR: 6, GRA: 8 });
  // assert.deepEqual(payload.practice_records[0].scores, { TA: null, CC: 7, LR: 6, GRA: 8, overall: null });
  const item = summaryItem(result);
  assert.match(item.题目, /TA 和总分无法可靠评估/);
  assert.match(item.单题分析, /LR \| 6/);
  assert.match(item.单题分析, /AI 练习估分：无法可靠评估/);
  assert.throws(() => writingTask1Document(submission, example({ evidence })), /缺少图表证据/);
});

test("T13：按四个整数评分计算原始均值和半分，并标记模型返回的冲突", () => {
  const result = writingTask1Document(submission, example({ overall: 7, mean: 7 }));
  assert.deepEqual([result.task1V2.mean, result.task1V2.overall, result.task1V2.scoreCorrected], [7.25, 7.5, true]);
  assert.match(result.content, /AI 练习估分：Band 7\.5/);
  assert.match(result.content, /原始均值：7\.25/);
  assert.doesNotMatch(result.content, /writing-task1-v2/);
  assert.throws(() => writingTask1Document(submission, example({ scores: { TA: 7, LR: 7, CC: 7.5, GRA: 8 } })), /整数/);
  assert.throws(() => writingTask1Document(submission, { ...example(), finishReason: "length" }), /截断/);
});

test("保留原词、词形、大小写和标点；允许 Unicode 格式、空白与换行归一化", () => {
  const result = writingTask1Document(submission, example({
    citations: [
      { quote: "café name. The number reached a peak", kind: "Evidence", dimensions: ["CC"], key: true },
      { quote: "The figure experienced a drop.", kind: "Error", subtype: "grammar", dimensions: ["GRA"], key: true },
      { quote: "reache", kind: "Awkward", dimensions: [], key: false },
      { quote: "Café", kind: "Enhancement", dimensions: [], key: false },
    ], reason: "评分使用 `The figure experienced a drop.`", detail: "有效引文 `café name.\nThe number reached a peak`，未登记的真实引文 `number reached`。",
  }));
  assert.equal(result.task1V2.citations.length, 1);
  // 2026-12-10：附录未登记的真实引文按提交原文核对，不列为异常。
  assert.equal(result.task1V2.invalidQuotes, 3);
  assert.match(result.content, /`number reached`/);
  assert.deepEqual(result.task1V2.invalidDimensions, ["GRA"]);
  assert.match(result.content, /\[原文引用未通过校验\]/);
  assert.doesNotMatch(result.content, /experienced/);
  // assert.equal(writingReportScores(result).overall, null);
  // assert.equal(writingReportScores(result).dimensions.GRA, null);
  assert.match(summaryItem(result).题目, /引用.*GRA.*总分/);
  assert.doesNotMatch(summaryItem(result).单题分析, /experienced/);
});

test("同一段真实原文以长短不同的引文呈现时保留分数，兼容旧模板", () => {
  const citation = { quote: "The number reached a peak.", kind: "Evidence", dimensions: ["GRA"], key: true };
  const result = writingTask1Document(submission, example({ citations: [citation], reason: "评分用 `reached a peak` 和 `figure experience`。" }));
  assert.match(result.content, /`reached a peak` 和 `figure experience`/);
  assert.equal(result.task1V2.invalidQuotes, 0);
  // assert.equal(writingReportScores(result).dimensions.GRA, 8);
  // assert.equal(writingReportScores(result).overall, 7.5);
  assert.doesNotMatch(summaryItem(result).题目, /无法可靠评估|未通过校验/);
  assert.match(summaryItem(result).单题分析, /Band 7\.5/);
  assert.deepEqual(result.spellingErrors, []);
});

test("显式原文标记只核验逐字引文，改写和示例保留，真正错误的关键引文仍剔除", () => {
  const result = writingTask1Document(submission, example({ citationFormat: "explicit-v1",
    reason: "原句是【原文】`reached a peak`，教学改写 `peaked sharply`，不实引文【原文】`reached its peak`。",
    detail: "新例句 `The number briefly flattened out.`。",
  }));
  assert.match(result.content, /原句是`reached a peak`，教学改写 `peaked sharply`/);
  assert.match(result.content, /新例句 `The number briefly flattened out\.`/);
  assert.doesNotMatch(result.content, /【原文】/);
  assert.equal(result.task1V2.invalidQuotes, 1);
  assert.deepEqual(result.task1V2.invalidDimensions, ["GRA"]);
  // assert.equal(writingReportScores(result).dimensions.GRA, null);
  assert.match(summaryItem(result).题目, /GRA/);
  assert.deepEqual(result.spellingErrors, []);
});

test("T08/T12：仅校验通过的明确拼写错误进入词汇，语法、增强和内容分开", () => {
  const result = writingTask1Document(submission, example({ citations: [
    { quote: "enviroment", kind: "Error", subtype: "spelling", dimensions: [], key: false, correct: "environment", context: "The enviroment improved." },
    { quote: "recieve", kind: "Error", subtype: "spelling", dimensions: [], key: false, correct: "receive", context: "We recieve\n support." },
    { quote: "experience", kind: "Error", subtype: "spelling", dimensions: [], key: false, correct: "experienced", context: "The figure experience a drop." },
    { quote: "number", kind: "Enhancement", dimensions: [], key: false, correct: "numer" },
    { quote: "a peak", kind: "Content", dimensions: ["TA"], key: false },
    { quote: "enviroment", kind: "Error", subtype: "spelling", dimensions: [], key: false, correct: "environment", context: "I saw the enviroment." },
  ] }));
  assert.deepEqual(result.spellingErrors.map(({ wrong, start }) => [wrong, start]), [
    ["enviroment", submission.answer.indexOf("enviroment")], ["recieve", submission.answer.indexOf("recieve")],
  ]);
  assert.deepEqual(writingAnalysisCaptures([result], [submission]).map(({ word }) => word.target), ["environment", "receive"]);
});

test("T14：旧报告继续解析，重批保留旧版本与已收录词汇，最新报告仅保留本轮证据", () => {
  const old = { id: submission.id, submissionId: submission.id, task: submission.task, questionId: submission.questionId,
    title: submission.title, createdAt: "2026-12-09T08:00:00Z", model: "earlier",
    content: "### 1. 评分\nBand 6.5\n|TA|6|说明|\n### 4. 用词评价\n|enviroment|Error（拼写）|environment|拼写错误|" };
  const saved = structuredClone(old);
  // assert.equal(writingReportScores(old).overall, 6.5);
  assert.match(summaryItem(old).单题分析, /Band 6\.5/);
  const current = writingTask1Document(submission, example(), old);
  assert.deepEqual(old, saved);
  assert.deepEqual(current.previousVersions, [old]);
  assert.deepEqual(current.spellingErrors, []);
  assert.equal(writingAnalysisCaptures([current], [submission]).length, 2);
});

// 2026-12-16：核对模块合并后的文档调用。
test("T15：大作文使用合并模板并保留文本请求变量", () => {
  const task2 = writingAnalysisRequest({ ...question, task: "2" }, { ...submission, task: "2" }, 261);
  // assert.deepEqual(task2.promptIds, ["IELTS-Writing-Task2-Skill.md", "writing-coach.md"]);
  // 2026-12-16：大作文按合并后的单文档提交。
  assert.deepEqual(task2.promptIds, ["writing-task2.md"]);
  assert.equal(task2.variables.word_count, "261");
  assert.equal(task2.variables.visual, task2.variables.source);
});

test("T16：多图只从对应题目的已绑定目录读取，历史重批不会误用别题", () => {
  const images = [{ url: "https://example.test/chart.png", file: "chart_files/one.png" }];
  const files = ["Task 1/图表/chart_files/one.png", "Task 1/graphs/two.jpg", "other/one.png"];
  const actual = { ...question, images };
  const request = writingTask1Request(actual, submission, 120, "bank", files, [images[0].url, "../graphs/two.jpg"]);
  assert.deepEqual(request.imagePaths, files.slice(0, 2));
  assert.equal(request.unresolvedImages, false);
  assert.equal(request.variables.target_band, "7");
  assert.equal(request.variables.essay, submission.answer);
  assert.doesNotMatch(request.variables.source, /核对|\.png|https:/);
  assert.throws(() => writingTask1Request(actual, { ...submission, file: "other.json" }, 120, "bank", files, []), /不匹配/);
  assert.equal(writingChartFiles(actual, ["https://elsewhere.test/missing.png"], files).unresolvedImages, true);
  assert.equal(writingChartFiles(actual, ["one.png"], files).unresolvedImages, true);
});

test("图表必须标注单位、完整序列和近似值标记；地图和流程的引用关系必须完整", () => {
  const visual = { version: 1, complete: true, panels: [numericPanel] };
  assert.deepEqual(parseWritingVisual(visual), visual);
  assert.equal(parseWritingVisual({ ...visual, complete: false }), undefined);
  assert.equal(parseWritingVisual({ ...visual, panels: [{ ...numericPanel, unit: "" }] }), undefined);
  assert.equal(parseWritingVisual({ ...visual, panels: [{ ...numericPanel, series: [{ label: "Example group", values: [{ value: 1 }] }] }] }), undefined);
  const map = { kind: "map", title: "Campus", states: [{ label: "Today", items: [{ id: "entrance", label: "Entrance", location: "South" }], relations: [] }] };
  assert.deepEqual(parseWritingVisual({ ...visual, panels: [map] }).panels, [map]);
  assert.equal(parseWritingVisual({ ...visual, panels: [{ ...map, states: [{ ...map.states[0], relations: [{ from: "entrance", to: "absent", relation: "opposite" }] }] }] }), undefined);
  const process = { kind: "process", title: "Heating", cycle: false, starts: ["first"], ends: ["second"],
    steps: [{ id: "first", description: "Mix" }, { id: "second", description: "Heat" }], links: [{ from: "first", to: "second", relation: "then" }] };
  assert.deepEqual(parseWritingVisual({ ...visual, panels: [process] }).panels, [process]);
  assert.equal(parseWritingVisual({ ...visual, panels: [{ ...process, links: [] }] }), undefined);
});

// 2026-12-16：核对模块合并后的文档调用。
test("小作文合并模板先分隔规则和题目，再填入本次变量", async () => {
  const read = (file) => readFile(new URL(`../src-tauri/${file}`, import.meta.url), "utf8");
//   const [coach, skill, registry] = await Promise.all([read("default-prompts/writing-coach-task1-v2.md"),
//     read("default-prompts/IELTS-Writing-Task1-Skill-V2.md"), read("src/store/prompts.rs")]);
  // 2026-12-16：小作文在同一文件中保留系统规则和题目输入的分界。
  const [template, registry] = await Promise.all([read("default-prompts/writing/writing-task1.md"), read("src/store/prompts.rs")]);
  const [skill, coach, extra] = template.split("<!-- practice-input -->");
  assert(skill.trim() && coach.trim());
  assert.equal(extra, undefined);
  const { variables } = writingTask1Request(question, submission, 120, "bank", [], []);
  const supported = new Set([...Object.keys(variables), "visual"]);
  assert([...coach.matchAll(/\{\{(\w+)\}\}/g)].every((match) => supported.has(match[1])));
  assert.match(skill, /writing-task1-v2/);
//   assert.match(registry, /read\(WRITING_TASK1_V2_SKILL\)/);
//   assert.match(registry, /read\(WRITING_TASK1_V2_COACH\)/);
  // 2026-12-16：渲染题面之前由 Rust 拆分模板。
  assert.ok(registry.includes('template.content.split_once("<!-- practice-input -->")'));
});
