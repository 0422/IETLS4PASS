// 2026-12-19：合成题源覆盖 A11 题面变更、序列化顺序和旧成绩兼容。
import assert from "node:assert/strict";
import test from "node:test";
import { readingSourceHash, readingVersion } from "../src/domain/readingVersion.ts";

const paper = {
  examId: "reading-a",
  meta: { title: "Birds", category: "P1", questionIntroHtml: "Choose ONE word" },
  passage: { blocks: [{ blockId: "p1", kind: "paragraph", html: "A tall tree." }] },
  questionGroups: [{ groupId: "g", kind: "completion", questionIds: ["q1", "q2"], bodyHtml: "A ____ ____." }],
  questionOrder: ["q1", "q2"],
  questionDisplayMap: { q1: "1", q2: "2" },
  answerKey: { q1: "tall", q2: ["tree", "oak"] },
};

test("reading version is stable across JSON reordering and unrelated changes", async () => {
  const original = await readingSourceHash(paper);
  assert.match(original, /^reading-v1:[a-f0-9]{64}$/);
  const reordered = { ...paper, answerKey: { q2: ["tree", "oak"], q1: "tall" },
    questionDisplayMap: { q2: "2", q1: "1" }, meta: { ...paper.meta, frequency: "high" } };
  assert.equal(readingVersion({ readingSourceHash: original }, await readingSourceHash(reordered)), "match");
});

test("reading detects changes in presentation, question identity and scoring inputs", async () => {
  const record = { readingSourceHash: await readingSourceHash(paper) };
  for (const change of [
    (p) => p.passage.blocks[0].html = "A small tree.",
    (p) => p.meta.questionIntroHtml = "Choose TWO words",
    (p) => p.questionGroups[0].bodyHtml = "A new question",
    (p) => p.questionGroups[0].questionIds.reverse(),
    (p) => p.questionOrder.reverse(),
    (p) => p.questionDisplayMap.q1 = "11",
    (p) => p.scoringGroups = [{ ...p.questionGroups[0], allowOptionReuse: true }],
    (p) => p.answerKey.q2.pop(),
  ]) {
    const altered = structuredClone(paper);
    change(altered);
    assert.equal(readingVersion(record, await readingSourceHash(altered)), "changed", String(change));
  }
});

test("reading never backfills an unknown submission or substitutes a missing source", async () => {
  const hash = await readingSourceHash(paper);
  const old = Object.freeze({ points: 1, possible: 2 });
  assert.equal(readingVersion(old, hash), "unverified");
  assert.equal(readingVersion({ readingSourceHash: "unknown" }, hash), "unverified");
  // 2026-12-19：兼容缺失或不完整的交卷版本字段。
  assert.equal(readingVersion({ readingSourceHash: "reading-v1:partial" }, hash), "unverified");
  assert.equal(readingVersion({ readingSourceHash: 1 }, hash), "unverified");
  assert.equal(readingVersion({ readingSourceHash: hash }), "unavailable");
});
