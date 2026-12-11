// 2027-01-11：验证录音匹配使用安全的相对路径和稳定题号，独立于题库中的音频存在状态。
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  // 2027-01-11：Node 测试同时解析导出题型所用的计分模块。
  if (context.parentURL?.includes("/src/domain/") && ["./listening", "./listeningExport", "./scoring"].includes(specifier)) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
} });
const { listeningAudioPaths, sourceEntries } = await import("../src/domain/bankSource.ts");
hooks.deregister();

test("音频目录支持原相对路径、题源同名和稳定题号", () => {
  const paths = listeningAudioPaths("cambridge-20-1-1", "剑雅20/Test 1/Test 1_Section 1.json", "track.m4a");
  assert.equal(paths[0], "剑雅20/Test 1/track.m4a");
  assert.ok(paths.includes("剑雅20/Test 1/Test 1_Section 1.mp3"));
  assert.ok(paths.includes("cambridge-20-1-1.wav"));
  assert.ok(!paths.includes("Test 1_Section 1.mp3"));
  for (const invalid of ["C:/audio/track.mp3", "https://host/track.mp3", "/other/track.mp3", "../track.mp3"]) {
    assert.ok(!listeningAudioPaths("cambridge-20-1-1", "book/paper.json", invalid).some((path) => path.endsWith("track.mp3")));
  }
});

test("清单缺录音时仍有原题号、题面和相对音频提示", () => {
  const entries = sourceEntries({ test: { examId: "paper-20", title: "剑雅20 Test 1 Section 1",
    filename: "paper.html", audioFilename: "audio/track.mp3" } }, ["paper.html"], "", "listening");
  assert.equal(entries.length, 1);
  assert.equal(entries[0].examId, "paper-20");
  assert.equal(entries[0].file, "paper.html");
  assert.equal(entries[0].audio, undefined);
  assert.equal(entries[0].audioHint, "audio/track.mp3");
});

// 2027-01-11：已迁移录音先匹配当前 Test，旧目录的明确录音名保留备用。
test("剑雅 12 保留题源 ID 并优先使用重编号后的录音", () => {
  const paths = listeningAudioPaths("cambridge-12-1-1", "剑雅听力导出/剑雅12/Test 1/Test 1_Section 1.json", "Test 5_Section 1.mp3");
  assert.equal(paths[0], "剑雅听力导出/剑雅12/Test 1/Test 1_Section 1.mp3");
  assert.ok(paths.includes("剑雅听力导出/剑雅12/Test 1/Test 5_Section 1.mp3"));
});
