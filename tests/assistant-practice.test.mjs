// 2026-12-20：直接在 Node 中加载四科查询和题库服务，验证查询不需要页面或全局题源缓存。
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import ts from "typescript";

// 2026-12-20：共享 Node 进程时独立加载这组服务，避免复用其他用例的模拟 IPC 或覆盖其模块。
const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (!specifier.startsWith(".") || (!context.parentURL?.includes("/src/") && context.parentURL !== import.meta.url)) {
    return nextResolve(specifier, context);
  }
  if (specifier.endsWith(".json")) return { ...nextResolve(specifier, context), importAttributes: { type: "json" } };
  const resolved = nextResolve(specifier.endsWith(".ts") ? specifier : specifier + ".ts", context);
  return resolved.url.includes("/src/services/") ? { ...resolved, url: resolved.url + "?assistant-practice" } : resolved;
} });
const { createPracticeReader } = await import("../src/services/assistantPractice.ts");
const { sourceRequest } = await import("../src/services/listeningBank.ts");
// 2026-12-21：用独立题面核对作答、交卷和题库查询的页面信息边界。
const { assistantListeningPage } = await import("../src/services/listeningBank.ts");
const { readSpeakingCatalog } = await import("../src/services/speakingBank.ts");
const { desktop } = await import("../src/services/desktop.ts");
hooks.deregister();

// 2026-12-21：作答中不能把未展示的答案、补充原文或分题解释发送给助手。
test("听力练习当前页面只提供可见题目与输入，交卷后恢复解析", () => {
  const row = { bankId: "bank", section: 1, title: "example", examId: "one" };
  const source = { graded: true, part: { questions: [{ prompt: "Name?", answer: "private-key", explanation: "hidden-why" }] },
    answerKey: { q1: "private-key" }, explanation: { questionExplanations: [{ text: "hidden-reason" }] } };
  const extra = { transcript: [{ text: "hidden-transcript" }], answerKey: { q2: "hidden-other" } };
  const live = assistantListeningPage(row, source, "正在作答", 5, { q1: "typed" }, undefined, extra, true);
  assert.equal(live.data.answers[0].answer, "typed");
  assert.equal(live.data.structuredQuestions[0].text, "Name?");
  assert.doesNotMatch(JSON.stringify(live), /private-key|hidden-/);
  const reviewed = assistantListeningPage(row, source, "已交卷", 5, {}, { id: "r",
    details: [{ questionId: "q1", correctAnswer: "private-key", userAnswer: "typed" }] }, extra);
  for (const text of ["private-key", "hidden-why", "hidden-reason", "hidden-transcript"]) {
    assert.ok(JSON.stringify(reviewed).includes(text), text);
  }
});

test("助手题库查询的值、类型和重新导出只引用领域与服务模块", () => {
  const source = readFileSync(new URL("../src/services/assistantPractice.ts", import.meta.url), "utf8");
  for (const { fileName } of ts.preProcessFile(source).importedFiles) {
    assert.match(fileName, /^(?:\.\/|\.\.\/domain\/)[\w/-]+$/);
    assert.ok(existsSync(new URL("../src/services/" + fileName + ".ts", import.meta.url)), fileName);
  }
});

test("听力同号不同库和旧题号按作答定位，每轮只读一次，换库后重新读取", async t => {
  const calls = [];
  let bank = "west";
  const paper = name => ({ id: name, value: {
    title: "Cambridge 19 Test 1 Section 1",
    parts: [{ part: 1, questions: [{ prompt: name, answer: name + "-key" }] }],
  } });
  t.mock.method(desktop, "bankFolders", async () => []);
  t.mock.method(desktop, "documents", async collection => {
    calls.push(collection);
    return collection === "listening" ? [paper("east"), paper(bank)] : [];
  });
  t.mock.method(desktop, "records", async () => {
    calls.push("records");
    return ["east", bank].map((bankId, i) => ({
      id: "record-" + i, kind: "listening", title: "Section 1", bankId,
      examId: i ? "cambridge-19-1-1" : bankId, submittedAt: "2026-12-01T00:00:00Z",
      answers: { q1: bankId + "-answer" }, points: 0, possible: 10,
    }));
  });
  const query = i => ({ kind: "detail", subject: "listening", recordId: "record-" + i });
  const reader = createPracticeReader();
  const [old, current] = await Promise.all([reader(query(0)), reader(query(1))]);
  assert.equal(old.structuredQuestions[0].text, "east");
  assert.equal(current.structuredQuestions[0].text, "west");
  assert.equal(current.standardAnswers[0].answer, "west-key");
  assert.equal(JSON.stringify(current).includes("east-answer"), false);
  bank = "south";
  assert.deepEqual(await reader(query(1)), current);
  assert.deepEqual(calls.sort(), ["listening", "listening-highlights", "records"]);
  const next = await createPracticeReader()(query(1));
  assert.equal(next.structuredQuestions[0].text, "south");
  assert.equal(next.answers[0].answer, "south-answer");
  assert.equal(calls.filter(op => op === "records").length, 2);
  assert.deepEqual(sourceRequest({ bankId: bank, examId: "exam", section: 2,
    source: { type: "folder", entry: { file: "book/part2.json" } } }),
    { bankId: bank, examId: "exam", section: 2, relative: "book/part2.json" });
});

test("口语目录按修订号复用传入结果，助手新一轮不继承页面缓存或其他科目", async t => {
  const folders = [{ id: "a", kind: "speaking", title: "A" }, { id: "b", kind: "reading", title: "B" }];
  let revision = "1";
  t.mock.method(desktop, "bankFolders", async () => folders);
  const scans = t.mock.method(desktop, "scanBank", async id => {
    assert.equal(id, "a");
    return { revision, files: ["sample.JSON", "ignore.txt"] };
  });
  const reads = t.mock.method(desktop, "bankText", async () => "\uFEFF" + JSON.stringify({
    format: "ietls4pass-speaking-v1", part: 2,
    topics: [{ id: "sample", category: "事物", title: "topic " + revision, questions: ["Why?"] }],
  }));
  const docs = t.mock.method(desktop, "documents", async () => []);
  const previous = await readSpeakingCatalog();
  assert.equal((await readSpeakingCatalog(previous))[0], previous[0]);
  assert.equal(reads.mock.callCount(), 1);
  const query = { kind: "progress", subject: "speaking" };
  const first = createPracticeReader();
  const result = await first(query);
  assert.equal(result.rows[0].itemId, "speaking:2:sample");
  assert.equal(result.rows[0].title, "topic 1");
  revision = "2";
  assert.deepEqual(await first(query), result);
  assert.equal((await createPracticeReader()(query)).rows[0].title, "topic 2");
  assert.equal(scans.mock.callCount(), 4);
  assert.equal(reads.mock.callCount(), 3);
  assert.deepEqual(docs.mock.calls.map(c => c.arguments[0]), ["speaking-sessions", "speaking-sessions"]);
});
