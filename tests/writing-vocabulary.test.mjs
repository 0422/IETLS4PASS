// 2026-12-03：写作词表的历史证据、结构化批改、高亮来源和计数回归测试。
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("./") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/domain/")) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
} });
const { writingSpellingErrors } = await import("../src/domain/writingSpelling.ts");
// const { writingAnalysisDocument } = await import("../src/domain/writingAnalysis.ts");
// 2026-12-20：使用同一解析入口验证 Task 2 正文和拼写附录完整性。
const { writingAnalysisDocument, checkTask2Reply } = await import("../src/domain/writingAnalysis.ts");
const { writingHighlightCaptures, writingAnalysisCaptures } = await import("../src/domain/writingVocabularySources.ts");
const { writingVocabularyWords, writingCaptureDestination } = await import("../src/domain/writingVocabulary.ts");
const { vocabularyEntries } = await import("../src/domain/vocabulary.ts");
const { writingVocabularySelection } = await import("../src/domain/writingHighlights.ts");
hooks.deregister();

test("Task 2 正常终止与缺省终止均校验正文和附录", () => {
  const body = Array.from({ length: 7 }, (_, i) => `### ${i}. 反馈\n\n本节内容。`).join("\n");
  const marker = "\n<!-- writing-spelling-errors -->\n";
  const full = body + marker + "[]";
  // 2026-12-20：桌面回归，正文引用章节编号或使用粗体列表不应被重复计数。
  assert.doesNotThrow(() => checkTask2Reply(full.replace("本节内容。", "第 0 节合成评语。\n**1. 例句**"), "stop"));
  assert.doesNotThrow(() => checkTask2Reply(full.replaceAll(/### (\d)\. 反馈/g, "**第 $1 节 反馈**"), "stop"));
  for (const reason of ["stop", undefined, null, "end_turn"]) assert.doesNotThrow(() => checkTask2Reply(full, reason));
  assert.doesNotThrow(() => checkTask2Reply(body + marker + "```json\n[]\n```", "stop"));
  for (const reason of ["length", "max_tokens", "content_filter", "tool_calls", "error"]) {
    assert.throws(() => checkTask2Reply(full, reason), /截断|异常终止/);
  }
  for (const content of ["", "中文片段", full.replace("### 3.", ""), body, full.replace(/本节内容。\n<!--/, "<!--"),
    body + marker + "[", body + marker + "```json\n[]", body + marker + "{}"]) {
    assert.throws(() => checkTask2Reply(content, "stop"));
  }
});

const source = { id: "essay", questionId: "q", bankId: "bank", file: "q.json", task: "2", title: "Task 2" };
const essay = { ...source, answer: "The enviroment matters. The enviroment needs care. We recieve aid. A student likes colour." };

// 2026-12-21：用同一份合成作文检查越界评分、算术矛盾与错误的原文依据。
test("大作文按四个有原文依据的整数分项重算，证据不足只保留教学反馈", () => {
  const body = (section) => Array.from({length:7},(_,i)=>`### ${i}. 反馈\n\n${i===1 ? section : "教学内容"}`).join("\n")
    + "\n<!-- writing-spelling-errors -->\n[]";
  const rubric = "| TR | 7 | 观点 \`The enviroment\` | 深入 |\n| CC | 6 | 衔接 \`matters\` | 展开 |\n"
    + "| LR | 6 | 搭配 \`needs care\` | 多样 |\n| GRA | 6 | 语法 \`A student\` | 改句 |";
  assert.throws(()=>checkTask2Reply(body("TR 10 / 9，CC 5，LR 5，GRA 5，估分 9.0")),/0–9/);
  assert.throws(()=>checkTask2Reply(body(rubric.replace("TR | 7","TR | 6.5"))),/整数/);
  assert.throws(()=>checkTask2Reply(body(rubric).replace("[]","[1]")),/附录/);
  const full = body("单篇 Band 9.0\n" + rubric);
  checkTask2Reply(full);
  const valid = writingAnalysisDocument(essay,full,"model");
  assert.equal(valid.task2Score.mean,6.25);
  assert.equal(valid.task2Score.overall,6.5);
  assert.doesNotMatch(valid.content,/9\.0/);
  // 2026-12-21：错引单词的一部分、缺失下一档差距都只能保留教学反馈。
  for (const bad of [full.replace("needs care","invented quote"),full.replace("GRA","TR"),body("没有评分依据"),
    full.replace("matters","matter"), full.replace("深入","")]) {
    const result = writingAnalysisDocument(essay,bad,"model");
    assert.equal(result.task2Score,null);
    assert.doesNotMatch(result.content,/invented quote|9\.0/);
    assert.match(result.content,/教学内容/);
  }
});
const text = "### 4. 用词评价与示例\n\n| 原表达及位置 | 类型 | 推荐表达 | 原因 |\n|---|---|---|---|\n"
  + "| `enviroment`（第1段） | Error（拼写） | `environment` | 漏字 |\n"
  + "| `recieve` | Error | `receive` | 拼写错误，字母颠倒 |\n"
  + "| student | 拼写错误 | students | 复数 |\n"
  + "| colour | 拼写 | color | 美式写法 |\n"
  + "| aid | Enhancement | help | 更好 |\n"
  + "| invented | 拼写 | invent | 不在作文中 |\n### 5. 用句评价与示例\n| matters | 拼写 | matter | 主谓一致 |";
const report = { ...source, submissionId: source.id, content: text, createdAt: "2026-12-03T09:00:00Z" };

test("旧 Markdown 仅提取明确标注的拼写错误，并验证每一处原文词的位置", () => {
  const errors = writingSpellingErrors(report, essay);
  assert.deepEqual(errors.map(({ wrong, correct }) => [wrong, correct]), [
    ["enviroment", "environment"], ["enviroment", "environment"], ["recieve", "receive"],
  ]);
  assert(errors.every(({ start, wrong }) => essay.answer.slice(start, start + wrong.length) === wrong));
  assert.deepEqual(writingSpellingErrors({ ...report, submissionId: "other" }, essay), []);
});

test("结构化附录全文定位，报告正文不变，重复批改与重复附录不增加同一位置次数", () => {
  const markdown = "### 1. 评分\n\n示例评分正文。";
  const pair = { wrong: "enviroment", correct: "environment", context: "The enviroment needs care." };
  const appendix = [pair, pair, { wrong: "enviroment", correct: "environment", context: "假的语境" },
    { wrong: "colour", correct: "color", context: "A student likes colour." }];
  const structured = writingAnalysisDocument(essay, `${markdown}\n\n<!-- writing-spelling-errors -->\n\`\`\`json\n${JSON.stringify(appendix)}\n\`\`\``, "fixture");
  assert.equal(structured.content, markdown);
  assert.equal(structured.spellingErrors.length, 1);
  assert.equal(structured.spellingErrors[0].start, essay.answer.lastIndexOf("enviroment"));
  const regraded = writingAnalysisDocument(essay, `${markdown}\n<!-- writing-spelling-errors -->\n[]`, "fixture", structured);
  const captures = writingAnalysisCaptures([structured, regraded], [essay]);
  assert.equal(writingVocabularyWords(captures, "writing_errors")[0].origins.length, 1);
  assert.equal(writingSpellingErrors({ ...structured, spellingErrors: [{ ...structured.spellingErrors[0], wrong: "environ" }] }, essay).length, 0);
});

test("高亮、手动和词典合并，重复来源去重，不依赖 AI 且删除规则持续生效", () => {
  const mark = { blockId: "question", start: 0, end: 16, text: "public transport", context: "Use public transport.",
    surface: "question", vocabulary: true, createdAt: report.createdAt };
  const document = { ...source, marks: [mark, { ...mark, start: 30, end: 46 }, { ...mark, start: 60, vocabulary: false }] };
  const highlights = writingHighlightCaptures([document]);
  const manual = { ...highlights[0], id: "manual", word: { ...highlights[0].word, meaning: "公共交通", origins: [
    { ...highlights[0].word.origins[0], collectedBy: "manual" },
  ] } };
  const dictionary = { "public transport": { t: "公交", p: "fixture phonetics", x: "Try public transport." } };
  const words = writingVocabularyWords([...highlights, manual, manual], "writing_words", dictionary);
  assert.equal(words.length, 1);
  assert.equal(words[0].origins.length, 2);
  assert.equal(words[0].meaning, "公共交通");
  assert.equal(words[0].phonetic, "fixture phonetics");
  const edits = [{ id: words[0].entryId, value: { kind: "remove" } }];
  assert.equal(vocabularyEntries("writing_words", words, edits).length, 0);
  assert.equal(writingCaptureDestination(highlights, edits, "writing-word", "public transport").removed.kind, "remove");
  assert.equal(writingVocabularyWords(writingHighlightCaptures([{ ...document, marks: [] }]), "writing_words").length, 0);
  assert(writingVocabularySelection("public transport"));
  assert(!writingVocabularySelection("公共交通 public transport"));
});
