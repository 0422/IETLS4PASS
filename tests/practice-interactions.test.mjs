// 2026-12-20：按听力与写作原始输入验证标注身份、相邻栏限幅及发音两入口的选项。
import assert from "node:assert/strict";
import test from "node:test";
import { sameHighlightRange, updateHighlight } from "../src/domain/highlights.ts";
import { assessmentModelOptions } from "../src/domain/pronunciation.ts";
import { resizePair } from "../src/hooks/usePaneResize.ts";

test("听力题干和原文按学习 ID 更新，写作按区间升级生词，互不覆盖", () => {
  const range = { blockId: "q1", start: 1, end: 5, text: "tree" };
  const first = { ...range, learning: { id: "a", note: "old" } };
  const other = { ...range, learning: { id: "b" } };
  const next = { ...first, start: 3, learning: { id: "a", note: "new" } };
  for (const source of ["question", "transcript"]) {
    const updated = { ...next, learning: { ...next.learning, source } };
    const saved = updateHighlight(Object.freeze([first, other]), updated);
    assert.deepEqual(saved, [{ ...first, learning: updated.learning }, other]);
    assert.equal(saved[1], other);
    assert.deepEqual(updateHighlight([other], updated), [other, updated]);
    assert.equal(first.learning.note, "old");
  }
  const old = { ...range, surface: "question", vocabulary: false, createdAt: "t" };
  const word = { ...old, vocabulary: true };
  const example = { ...old, blockId: "example:0", surface: "example" };
  assert(sameHighlightRange(word, first));
  assert(!sameHighlightRange(word, example));
  assert(!sameHighlightRange(word, { ...range, text: "book" }));
  assert.deepEqual(updateHighlight([old, example], word), [example, word]);
  assert.deepEqual(updateHighlight([], word), [word]);
});

test("拖动与方向键共用相邻栏限幅，保留总权重", () => {
  for (const [left, right] of [[4, 3], [4, 6], [6, 3], [1.5, 1.5]]) {
    for (const delta of [-99, -0.3, 0, 0.3, 41 / 964 * 10, 99]) {
      const expected = Math.min(Math.max(left + delta, 1.5), left + right - 1.5);
      assert.deepEqual(resizePair(left, right, delta), [expected, left + right - expected]);
    }
  }
});

test("检测中和不可用只禁用本机模型，恢复后可选，不显示停用项", () => {
  const models = [
    { id: "local", providerId: "pronunciada", enabled: true, name: "本机" },
    { id: "off", enabled: false },
    { id: "remote", providerId: "remote", enabled: true, name: "其他" },
  ];
  assert.deepEqual(assessmentModelOptions([], undefined), []);
  for (const [state, label] of [[undefined, "本机 · 检测中"], [false, "本机 · 需运行环境"], [true, "本机"]]) {
    assert.deepEqual(assessmentModelOptions(models, state), [
      { id: "local", label, disabled: state !== true },
      { id: "remote", label: "其他", disabled: false },
    ]);
  }
});
