// 2026-12-20：以合成计划和收录记录核验总览到期范围及阅读多出处兼容性。
import assert from "node:assert/strict";
import test from "node:test";
import { planForCompletion, readingPlansFor } from "../src/domain/readingReview.ts";
// 2026-12-21：独立复测结算与看过解析的自评分离。
import { planForFeedback } from "../src/domain/readingReview.ts";

test("满分标记、真实错题安排复测，提前或没有答卷不能通过自评延期", () => {
  const row = {id:"read",kind:"reading",source:"desktop",bankId:"b",examId:"e",points:10,possible:10,
    submittedAt:"2026-12-20T08:00:00Z"};
  assert.equal(planForCompletion(row),undefined);
  assert.equal(planForCompletion({...row,annotations:{markedQuestions:["q1"]}}).value.interval,1);
  const plan = planForCompletion({...row,points:9}).value;
  const evidence = {recordId:"read",questionIds:["q1"],points:1,possible:1};
  const at = new Date(plan.nextReview);
  assert.throws(()=>planForFeedback(plan,"easy",evidence,new Date(+at-1)),/尚未到期/);
  for (const invalid of ["uuid",undefined,{...evidence,recordId:"other"},{...evidence,points:3},{...evidence,questionIds:[]}]) {
    assert.throws(()=>planForFeedback(plan,"easy",invalid,at),/复测/);
  }
  const failed = planForFeedback(plan,"easy",{...evidence,points:0},at);
  assert.equal(failed.value.interval,1);
  assert.equal(failed.value.lastQuality,"hard");
  const passed = planForFeedback(plan,"easy",evidence,at);
  assert.equal(passed.value.interval,6);
  assert.equal(passed.value.lastReviewAttemptId,failed.value.lastReviewAttemptId);
  assert.throws(()=>planForFeedback(passed.value,"easy",evidence,at),/尚未到期/);
  assert.equal(planForCompletion({...row,id:"retry",submittedAt:at.toISOString()},passed.value).value.nextReview,passed.value.nextReview);
  // 2026-12-21：重做只继承间隔，不得把之前答卷的复测明细挂到新成绩下。
  const retry = planForCompletion({...row,id:"retry",submittedAt:at.toISOString()},passed.value).value;
  assert.equal(retry.recordId, "retry");
  assert.equal(retry.reviewCount, passed.value.reviewCount);
  assert.equal(retry.lastRetest, undefined);
  assert.equal(passed.value.lastRetest.recordId, "read");
});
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
