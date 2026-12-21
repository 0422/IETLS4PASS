// 2026-12-20：以合成计划和收录记录核验总览到期范围及阅读多出处兼容性。
import assert from "node:assert/strict";
import test from "node:test";
import { planForCompletion, readingPlansFor } from "../src/domain/readingReview.ts";
import { readingVocabularyWords, scheduledWords, vocabularyEntries } from "../src/domain/vocabulary.ts";

test("阅读复习按库和原作答定位，同题再次作答不借用其他题的计划", () => {
  const plan = (id, bankId, examId) => planForCompletion({ id, kind: "reading", bankId, examId, points: 5, possible: 10,
    source: "desktop", submittedAt: "2026-12-01T10:00:00Z", title: examId });
  const attempts = new Map([["1", [{ id: "new" }, { id: "old" }]], ["2", [{ id: "other" }]]]);
  const plans = [plan("old", "a", "1"), plan("east", "b", "1"), plan("new", "a", "2"), plan("missing", "a", "3")];
  assert.deepEqual([...readingPlansFor("a", attempts, plans)], [["1", plans[0].value]]);
  assert.equal(readingPlansFor("b", attempts, plans).size, 0);
});

test("到期按词条而非出处计数，排除未来、无效、删除和排队删除的进度", () => {
  const now = Date.parse("2026-12-01T10:00:00Z");
  const word = (id, time) => ({ id, value: { nextReview: new Date(time).toISOString() } });
  const groups = scheduledWords([word("reading:lake", now), word("reading:bird", now - 1),
    word("reading:new", now + 1), word("reading:removed", now), word("reading:pending", now),
    word("retired:lake", now), word("awl:lake", now), { id: "awl:blank", value: { nextReview: "" } }],
  [{ id: "reading:removed", value: { kind: "remove" } }], new Set(["reading:pending"]), now);
  assert.deepEqual([...groups], [["reading", { count: 2, first: now - 1 }], ["awl", { count: 1, first: now }]]);
});

test("同词多篇和跨库同号保留原收录 ID，原三列导出、拼写区分和编辑删除键不变", () => {
  const source = (id, bankId, examId, word) => ({ id, value: { bankId, examId, word, title: bankId + examId,
    selectedText: word, meaning: id, savedAt: "2026-12-01T00:00:00Z" } });
  const docs = [source("opaque/1", "a", "1", "lake"), source("case", "a", "1", "Lake"),
    source("second", "a", "2", "lake"), source("third", "b", "1", "lake")];
  const words = readingVocabularyWords(docs);
  const entries = (value) => vocabularyEntries("reading", words, value ? [{ id: "reading:lake", value }] : []);
  const legacy = [...new Map(docs.map(({ value }) => [value.word, value])).values()];
  const lines = (rows) => rows.map(({ word, meaning, title }) => [word, meaning, title]);
  assert.deepEqual(lines(entries()), lines(legacy));
  const edited = entries({ kind: "replace", word: { word: "pond", meaning: "池塘" } });
  assert.equal(edited[0].id, "reading:lake");
  assert.equal(edited[0].word, "pond");
  assert.deepEqual(edited[0].readingSources.map(({ id, bankId, examId }) => [id, bankId, examId]),
    [["opaque/1", "a", "1"], ["second", "a", "2"], ["third", "b", "1"]]);
  assert.deepEqual(entries({ kind: "remove" }).map(({ id }) => id), ["reading:Lake"]);
  assert.equal(docs.length, 4);
});
