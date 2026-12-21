// 2026-12-17：写作题目讲解和范文分析的题源字段与保存回写回归。
import assert from "node:assert/strict";
// 2026-12-19：独立验证发送给 Rust 的版本包含文件的全部 UTF-8 字节。
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("./") && !specifier.endsWith(".ts") && context.parentURL?.includes("/src/domain/")) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
} });
// 2026-12-19：以实际题库读取入口检查保存结果。
const { parseWritingQuestion, parseWritingSource, updateWritingExplanationDocument } = await import("../src/domain/writing.ts");
hooks.deregister();

const source = {
  meta: { task: "Task 2", code: "SYN1", questionId: "synthetic-1", book: "剑雅样例 Test 1", category: "双边讨论题" },
  prompt: { text: "Discuss both views.", blocks: [{ html: "<p>Discuss both views.</p>" }] },
  explanation: "## 作答思路\n\n先明确立场。",
  modelAnswer: [{ html: "<p>Essay</p>", text: "Essay", analysis: "## 范文分析\n\n结构清楚。" }],
};

test("解析题目讲解和每篇范文分析，缺失字段使用空字符串", () => {
  const question = parseWritingQuestion(source, "Task 2/双边讨论题/sample.json");
  assert.equal(question.explanation, "## 作答思路\n\n先明确立场。");
  assert.equal(question.examples[0].analysis, "## 范文分析\n\n结构清楚。");

  const legacy = parseWritingQuestion({
    meta: { task: "Task 2" },
    prompt: { text: "Write an essay." },
    modelAnswer: [{ html: "<p>Sample</p>", text: "Sample" }],
  }, "Task 2/双边讨论题/legacy.json");
  assert.equal(legacy.explanation, "");
  assert.equal(legacy.examples[0].analysis, "");
});

test("只更新讲解字段，保留键顺序、换行和其他题源字段", () => {
  const raw = "{\r\n \"meta\": { \"task\": \"Task 2\" },\r\n \"prompt\": { \"text\": \"Prompt\" },\r\n"
    + " \"modelAnswer\": [\r\n  {\r\n   \"text\": \"Essay\"\r\n  }\r\n ],\r\n \"raw\": {}\r\n}";
  const next = updateWritingExplanationDocument(raw, "## 讲解\n\n正文");
  assert.match(next, /\r\n "explanation": "## 讲解\\n\\n正文",\r\n "raw": \{\}/);
  assert(!/(?<!\r)\n/.test(next));
  const value = JSON.parse(next);
  assert.equal(value.explanation, "## 讲解\n\n正文");
  assert.equal(value.prompt.text, "Prompt");
  assert.deepEqual(Object.keys(value), ["meta", "prompt", "modelAnswer", "explanation", "raw"]);
});

test("保存题目讲解时保留题库内置的范文分析", () => {
  const raw = JSON.stringify({
    meta: { task: "Task 2" },
    modelAnswer: [{ text: "First", band: "7.5", analysis: "内置分析" }, { text: "Second" }],
  }, null, 1);
  const next = updateWritingExplanationDocument(raw, "新讲解\n\n第二段");
  const value = JSON.parse(next);
  assert.equal(value.explanation, "新讲解\n\n第二段");
  assert.equal(value.modelAnswer[0].analysis, "内置分析");
  assert.equal(value.modelAnswer[0].text, "First");
  assert.equal(value.modelAnswer[0].band, "7.5");
  assert.equal(value.modelAnswer[1].text, "Second");
});

/* 2026-12-19：原断言使两端各写一次 BOM，改为只允许桌面端恢复前缀。
test("保留题源 BOM 和末尾换行", () => {
  const raw = "\uFEFF{\r\n \"meta\": { \"task\": \"Task 2\" },\r\n \"modelAnswer\": []\r\n}\r\n";
  const next = updateWritingExplanationDocument(raw, "正文");
  assert(next.startsWith("\uFEFF{"));
  assert(next.endsWith("}\r\n"));
});
*/

// 2026-12-19：交叉验证缺讲解、图表、内嵌分析、换行及两次连续编辑。
test("连续保存两次只提交无 BOM 正文，原题图、题号、范文及换行保留", () => {
  const visual = { version: 1, complete: true, panels: [{ kind: "chart", title: "Sales", unit: "%",
    periods: ["2025"], series: [{ label: "A", values: [{ value: 10, approximate: false }] }] }] };
  const task1 = { meta: { task: "Task 1", questionId: 17 },
    prompt: { text: "Describe.", images: [{ file: "chart.png" }], visual },
    modelAnswer: source.modelAnswer, raw: { unknown: ["保留", 0, null] } };
  for (const bom of ["", "\uFEFF"]) for (const newline of ["\n", "\r\n"]) for (const end of ["", newline]) {
    let current = bom + JSON.stringify(task1, null, 1).replace(/\n/g, newline) + end;
    for (const explanation of ["第一版\n含\uFEFF字符", "  新讲解\r\n第二段  "]) {
      const body = updateWritingExplanationDocument(current, explanation);
      assert.equal(body[0], "{");
      assert.equal(body.endsWith("}" + end), true);
      assert.ok(body.match(/\r?\n/g).every((line) => line === newline));
      current = bom + body;
      const data = parseWritingSource(current);
      assert.deepEqual(data, { ...task1, explanation });
      const question = parseWritingQuestion(data, "Task 1/图表/sample.json");
      assert.equal(question.id, "17");
      assert.deepEqual(question.visual, visual);
      assert.equal(question.images[0].file, "chart.png");
      assert.equal(question.examples[0].analysis, source.modelAnswer[0].analysis);
    }
  }
  assert.throws(() => updateWritingExplanationDocument("\uFEFF\uFEFF{}", "新讲解"), /重复.*BOM/);
});

// 2026-12-19：只替换底层 IPC，验证编辑、失败重试和主动重载的版本传递。
test("保存和重试沿用编辑原文，主动重载才读取新版本", async () => {
  const mock = "data:text/javascript," + encodeURIComponent(
    "export const ipc = {}, isTauri = () => true, invoke = (...args) => ipc.call(...args);");
  const hooks = registerHooks({ resolve(name, context, next) {
    if (context.parentURL?.endsWith("/services/writingBank.ts")) {
      // if (name === "./folderBanks") return { shortCircuit: true, url: "data:text/javascript,export const folderRefreshInterval=30000" };
      // 2026-12-20：写作讲解测试的目录替身补齐并发查询选项，仍不访问真实目录。
      if (name === "./folderBanks") return { shortCircuit: true, url: "data:text/javascript,export const folderRefreshInterval=30000,bankFoldersQuery={}" };
      if (name === "../domain/writing" || name === "./desktop") return next(name + ".ts", context);
    }
    if (context.parentURL?.endsWith("/services/desktop.ts")) {
      // 2026-12-19：桌面客户端登记 AI 结果写入，Node 直接加载现有保存等待模块。
      if (name === "./workspaceWrites") return next(name + ".ts", context);
      if (name === "@tauri-apps/api/core") return { shortCircuit: true, url: mock };
      if (name === "./diagnostics") return { shortCircuit: true, url: "data:text/javascript,export function reportDiagnostic(){}" };
    }
    return next(name, context);
  } });
  let service;
  try { service = await import("../src/services/writingBank.ts"); } finally { hooks.deregister(); }
  const { ipc } = await import(mock);
  const file = "Task 2/讨论题/sample.json";
  const question = parseWritingQuestion(source, file);
  const opened = "\uFEFF" + JSON.stringify({ ...source, explanation: "  当前讲解\n" }) + "\r\n";
  let disk = opened;
  const calls = [];
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  ipc.call = async (command, args) => {
    calls.push(command);
    assert.equal(args.id, "fixture");
    assert.equal(args.relative, file);
    if (command === "read_bank_text") return disk;
    assert.equal(command, "save_writing_explanation");
    assert.deepEqual(JSON.parse(args.document), { ...source, explanation: "我的草稿" });
    if (args.expectedRevision !== hash(disk)) throw new Error("版本冲突");
  };
  const base = await service.openWritingExplanation("fixture", question);
  assert.equal(base.revision, hash(opened));
  assert.equal(base.content, "  当前讲解\n");
  disk = opened.replace("当前讲解", "外部改动");
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(service.saveWritingExplanation("fixture", file, base, "我的草稿"), /版本冲突/);
  }
  assert.deepEqual(calls, ["read_bank_text", "save_writing_explanation", "save_writing_explanation"]);
  const fresh = await service.openWritingExplanation("fixture", question);
  assert.equal(fresh.content, "  外部改动\n");
  assert.equal(await service.saveWritingExplanation("fixture", file, fresh, "我的草稿"), "我的草稿");
  disk = disk.replace("synthetic-1", "synthetic-2");
  await assert.rejects(service.openWritingExplanation("fixture", question), /题号/);
});
