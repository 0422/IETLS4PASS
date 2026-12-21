// 2026-12-20：按实际调用表达式核对诊断策略，注释中的旧封装不能算作调用方。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import policy from "../shared/contracts/ipc/diagnostics.json" with { type: "json" };
import { reportDiagnostic, diagnosticReport, clearDiagnostics } from "../src/services/diagnostics.ts";

const source = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");

test("IPC 注册、业务调用、诊断自身与兼容命令分别有明确策略", () => {
  const handler = source("src-tauri/src/main.rs").split("generate_handler![")[1].split("]")[0];
  const registered = [...handler.matchAll(/^\s*(?:\w+::)+(\w+)\s*,/gm)].map(m => m[1]);
  const calls = new Set(), diagnostics = new Set();
  for (const name of ["desktop", "diagnostics"]) {
    const file = ts.createSourceFile(name + ".ts", source("src/services/" + name + ".ts"), ts.ScriptTarget.Latest);
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const callee = node.expression.text, arg = node.arguments[0];
        if (callee === "call") {
          assert.ok(ts.isStringLiteral(arg), "业务命令应显式登记");
          calls.add(arg.text);
        }
        if (callee === "invoke") {
          if (ts.isStringLiteral(arg)) diagnostics.add(arg.text);
          else assert.ok(name === "desktop" && ts.isIdentifier(arg) && arg.text === "command");
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
  assert.deepEqual([...calls].sort(), [...policy.commands].sort());
  assert.deepEqual(registered.sort(), [...policy.commands, ...policy.ignored].sort());
  assert.equal(new Set(registered).size, registered.length);
  assert.deepEqual([...diagnostics].sort(), ["clear_diagnostics", "configure_diagnostics", "diagnostic_report", "record_diagnostic"]);
  for (const name of [...diagnostics, "delete_records", "export_workspace", "read_workspace_backup"]) {
    assert.ok(policy.ignored.includes(name) && !calls.has(name), name);
  }
});

test("诊断只发送操作名、结果和分类，未知操作不进内存，详细记录过期后只收错误", async t => {
  const oldWindow = globalThis.window, oldTauri = globalThis.isTauri;
  t.after(() => { globalThis.window = oldWindow; globalThis.isTauri = oldTauri; });
  const sent = [];
  let preference = { enabled: true, detailedUntil: null };
  let offline = false;
  globalThis.isTauri = true;
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command, args) => {
    if (command === "diagnostic_report") return { preference, events: [], version: "test" };
    assert.equal(command, "record_diagnostic");
    sent.push(args);
    if (offline) throw Error("synthetic offline");
  } } };
  const secret = "C:\\fixture\\private.wav key-fake 录音正文";
  reportDiagnostic(secret);
  reportDiagnostic("record_diagnostic");
  reportDiagnostic("list_documents", "ok");
  assert.equal(sent.length, 0);
  for (const [code, failure] of [
    ["conflict", Error("版本冲突 " + secret)], ["timeout", "请求超时 " + secret], ["invalid", "格式无效 " + secret],
    ["denied", "不允许通过通用接口保存 " + secret], ["network", "连接失败 " + secret],
    ["storage", "数据库写入失败 " + secret], ["cancelled", "已取消 " + secret],
    ["unavailable", { code: "unavailable", body: secret }], ["unknown", { code: secret }],
  ]) {
    reportDiagnostic("commit_writing_submission", "error", failure);
    assert.deepEqual(sent.at(-1), { operation: "commit_writing_submission", result: "error", errorCode: code });
  }
  preference = { enabled: true, detailedUntil: new Date(Date.now() + 60000).toISOString() };
  await diagnosticReport();
  reportDiagnostic("list_documents", "ok");
  assert.deepEqual(sent.at(-1), { operation: "list_documents", result: "ok" });
  preference = { enabled: true, detailedUntil: "2000-01-01T00:00:00Z" };
  await diagnosticReport();
  const count = sent.length;
  reportDiagnostic("list_records", "ok");
  assert.equal(sent.length, count);
  offline = true;
  reportDiagnostic("teacher_start_analysis", "error", secret);
  reportDiagnostic(secret);
  const { memory } = await diagnosticReport();
  assert.equal(memory.length, 1);
  assert.equal(memory[0].errorCode, "unknown");
  assert.equal(JSON.stringify({ sent, memory }).includes("private.wav"), false);
  await clearDiagnostics(false);
  assert.deepEqual((await diagnosticReport()).memory, []);
});
