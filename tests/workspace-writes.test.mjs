// 2026-12-19：离页、关窗和备份等待本地提交，手动稿与待发送录音只登记离开提示。
import assert from "node:assert/strict";
import test from "node:test";
import {
  // 2026-12-19：真题授权同时限定到工作区、连接和模型。
  practiceModelKey,
  flushWorkspaceWrites, hasWorkspaceChanges, registerWorkspaceDraft, registerWorkspaceWriter,
  trackWorkspaceWrite, workspaceDrafts,
} from "../src/services/workspaceWrites.ts";

test("同一连接、地址及模型在新工作区需要重新授权，旧格式不会自动生效", () => {
  const model = { id: 3, baseUrl: "http://127.0.0.1:36780", model: "mock" };
  const grant = practiceModelKey("initial", model);
  // 2026-12-20：同工作区同接收方，未明确同意发送报告的旧授权仍不匹配。
  assert.notEqual(grant, JSON.stringify(["initial", model.id, model.baseUrl, model.model]));
  assert.notEqual(grant, JSON.stringify([model.id, model.baseUrl, model.model]));
  assert.notEqual(grant, practiceModelKey("replaced", model));
  assert.notEqual(grant, practiceModelKey("initial", { ...model, model: "another" }));
  assert.equal(grant, practiceModelKey("initial", model));
});

test("等待写入不会擅自保存手动稿，也不会丢弃待发送录音", async (t) => {
  let writes = 0;
  const manual = { label: "讲解", save: async () => { writes++; } };
  const recording = { label: "录音" };
  const removeManual = registerWorkspaceDraft(manual);
  const removeRecording = registerWorkspaceDraft(recording);
  t.after(removeManual);
  t.after(removeRecording);
  assert.equal(hasWorkspaceChanges(), true);
  await flushWorkspaceWrites();
  assert.deepEqual(workspaceDrafts(), [manual, recording]);
  assert.equal(writes, 0);
  removeRecording();
  await trackWorkspaceWrite(workspaceDrafts()[0].save());
  removeManual();
  assert.equal(writes, 1);
  assert.equal(hasWorkspaceChanges(), false);
});

test("侧栏笔记还在延迟期时离页也要等待，普通关窗回调不单独拦截导航", async (t) => {
  const unregister = registerWorkspaceWriter(async () => {});
  t.after(unregister);
  assert.equal(hasWorkspaceChanges(), false);
  let saved;
  let draft = "初稿";
  const remove = registerWorkspaceWriter(async () => { saved = draft; }, true);
  t.after(remove);
  draft = "最后一次输入";
  assert.equal(hasWorkspaceChanges(), true);
  await flushWorkspaceWrites();
  assert.equal(saved, draft);
  remove();
  assert.equal(hasWorkspaceChanges(), false);
});

test("提交后立即备份与关窗，两个等待方都要看到排队中的最后一次写入", async () => {
  const first = Promise.withResolvers();
  const last = Promise.withResolvers();
  const saved = [];
  trackWorkspaceWrite(first.promise.then(() => {
    saved.push("首答");
    trackWorkspaceWrite(last.promise.then(() => saved.push("复练")));
  }));
  const backup = flushWorkspaceWrites().then(() => saved.slice());
  const close = flushWorkspaceWrites().then(() => saved.slice());
  first.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(hasWorkspaceChanges(), true);
  last.resolve();
  assert.deepEqual(await backup, ["首答", "复练"]);
  assert.deepEqual(await close, ["首答", "复练"]);
  assert.equal(hasWorkspaceChanges(), false);
});

test("写入失败会阻止离开，随后可重新提交", async () => {
  const attempt = Promise.withResolvers();
  trackWorkspaceWrite(attempt.promise);
  const leaving = flushWorkspaceWrites();
  attempt.reject(new Error("测试写入失败"));
  await assert.rejects(leaving, /测试写入失败/);
  assert.equal(hasWorkspaceChanges(), false);
  const retry = trackWorkspaceWrite(Promise.resolve("成功"));
  await flushWorkspaceWrites();
  assert.equal(await retry, "成功");
});
