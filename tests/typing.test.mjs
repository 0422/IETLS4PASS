// 2026-12-03：直接测试打字领域逻辑和 SQLite 轮次恢复，无需编译 Tauri。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { typingDifference } from "../src/domain/typingDifference.ts";
import { vocabularyEntries } from "../src/domain/vocabulary.ts";

const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === "./typingDifference" && context.parentURL?.endsWith("/src/domain/typing.ts")) {
    return nextResolve("./typingDifference.ts", context);
  }
  // 2026-12-03：直接加载写作词表投影和恢复规则进行兼容测试。
  // 2026-12-03：新旧写作词表测试也加载共享的听力归一化。
  if ((["./typingDifference", "./vocabulary", "./listeningVocabulary"].includes(specifier) && context.parentURL?.endsWith("/src/domain/writingVocabulary.ts"))
    || (specifier === "./scoring" && context.parentURL?.endsWith("/src/domain/listeningVocabulary.ts"))) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
} });
const { advanceTypingTurn, hintTypingTurn, mergeTypingWords, prepareTypingWords, startTypingSession, submitTypingTurn,
  typingReview, typingStats } = await import("../src/domain/typing.ts");
const { writingVocabularyWords, writingVocabularyEntryId, writingCaptureDestination } = await import("../src/domain/writingVocabulary.ts");
hooks.deregister();

const at = (second) => new Date(Date.UTC(2026, 11, 3, 0, 0, second)).toISOString();
const origin = { kind: "writing-word", label: "写作题目", createdAt: at(1) };
const word = (target, meaning = "测试释义") => ({ target, meaning, origins: [origin] });
const config = { source: "writing-word", mode: "copy", listId: "ielts_core", count: 20, order: "recent", repeatErrors: true, recordSpeed: true };
const session = (words, changes = {}, alternatives = []) => startTypingSession("round-1", { ...config, ...changes }, words, alternatives, at(0));
const answer = (value, entered, second = 1) => submitTypingTurn(value, entered, 1000, 2, at(second));

test("识别六类差异，保留准确的双侧标记和稳定的对齐顺序", () => {
  const examples = [
    ["environment", "enviroment", "omission", [6], []],
    ["form", "farm", "replacement", [1], [1]],
    ["cat", "caxt", "extra", [], [2]],
    ["cat", "caat", "duplicate", [], [1]],
    ["the", "teh", "transpose", [1, 2], [1, 2]],
    ["well-known", "well known", "other", [4], [4]],
  ];
  for (const [target, input, kind, targetMarks, inputMarks] of examples) {
    const result = typingDifference(target, input);
    assert.deepEqual(result, typingDifference(target, input));
    assert.equal(result.distance, 1);
    assert.deepEqual(result.errors, [kind]);
    assert.deepEqual(result.targetMarks, targetMarks);
    assert.deepEqual(result.inputMarks, inputMarks);
  }
  assert.equal(typingDifference("Café", "  CAFE\u0301  ").distance, 0);
  assert.equal(typingDifference("data set", "dataset").distance, 1);
  assert.equal(typingDifference("data set", "data  set").distance, 1);
});

test("看词依照目标写法，看义接受已配置变体并区分其他已知词", () => {
  const colour = { ...word("colour", "颜色"), acceptedSpellings: ["color"] };
  assert.equal(answer(session([colour]), "color").turns[0].attempts[0].outcome, "difference");
  const independent = session([colour], { mode: "meaning" }, ["shade"]);
  const correct = answer(independent, "color");
  assert.equal(correct.turns[0].attempts[0].outcome, "correct");
  assert.equal(typingStats([correct]).distance, 0);
  const mismatch = answer(independent, "shade");
  assert.equal(mismatch.turns[0].attempts[0].outcome, "target-mismatch");
  assert.equal(typingStats([mismatch]).mismatches, 1);
  assert.equal(typingStats([mismatch]).errors, 0);
  assert.equal(typingReview([mismatch], "meaning", []).reviews.size, 0);
  const hinted = answer(hintTypingTurn(independent), "colour");
  assert.equal(hinted.turns[0].attempts[0].hinted, true);
  assert.equal(typingStats([hinted]).hintedCorrect, 1);
  assert.equal(typingStats([hinted]).answered, 0);
  assert.equal(typingStats([hinted]).length, 0);
});

test("首答只保存一次，自动回练隔三题，复练正确不覆盖首答", () => {
  let round = session(["cat", "dog", "horse", "bird"].map((target) => word(target)));
  round = answer(round, "caat");
  assert.equal(answer(round, "cat", 2), round);
  round = advanceTypingTurn(round, false, at(2));
  assert.deepEqual(round.turns.map(({ wordIndex }) => wordIndex), [0, 1, 2, 3, 0]);
  round = advanceTypingTurn(answer(round, "dog", 3), false, at(4));
  round = advanceTypingTurn(round, true, at(5));
  round = advanceTypingTurn(answer(round, "bird", 6), false, at(7));
  round = advanceTypingTurn(answer(round, "cat", 8), false, at(9));
  assert.equal(round.finishedAt, at(9));
  assert.equal(round.turns[0].attempts[0].entered, "caat");
  assert.equal(round.turns[4].attempts[0].outcome, "correct");
  assert.deepEqual(typingStats([round]), { correct: 2, answered: 3, skipped: 1, errors: 1, longest: 1, length: 11, distance: 1,
    repeats: 1, repeatCorrect: 1, repeatHinted: 0, repeatHintedCorrect: 0, hinted: 0, hintedCorrect: 0, mismatches: 0, speedChars: 11, speedMs: 3000 });
  assert.equal(typingReview([round], "copy", []).reviews.get("cat").priority, 1);
  assert.equal(typingReview([round], "meaning", []).reviews.size, 0);
});

test("间隔不足和关闭自动回练时保留错词记录，跳过与提示回练独立统计", () => {
  const short = session([word("cat"), word("bird")]);
  const disabled = session(["cat", "dog", "horse", "bird"].map((target) => word(target)), { repeatErrors: false });
  for (const round of [short, disabled]) {
    const next = advanceTypingTurn(answer(round, "caat"), false, at(2));
    assert.equal(next.turns.length, round.words.length);
    assert.equal(typingReview([next], "copy", []).reviews.get("cat").priority, 2);
  }
  let meaning = session(["cat", "dog", "horse", "bird"].map((target) => word(target)), { mode: "meaning" });
  meaning = advanceTypingTurn(answer(meaning, "caat"), false, at(2));
  for (const second of [3, 4, 5]) meaning = advanceTypingTurn(meaning, true, at(second));
  const repeat = answer(hintTypingTurn(meaning), "cat", 6);
  assert.equal(typingStats([repeat]).repeatHintedCorrect, 1);
  assert.equal(typingStats([repeat]).repeatCorrect, 0);
  assert.equal(typingReview([repeat], "meaning", []).reviews.get("cat").priority, 2);
});

test("移出队列保留旧记录，取最近移出时间，新的错误可以重新入队", () => {
  const older = answer(session([word("cat")]), "caat", 1);
  const later = answer(session([word("cat")]), "ct", 5);
  const dismissals = [{ mode: "copy", target: "cat", at: at(3) }, { mode: "copy", target: "cat", at: at(2) }];
  const archived = typingReview([older], "copy", dismissals).reviews.get("cat");
  assert.equal(archived.priority, 0);
  assert.equal(archived.errors, 1);
  const reopened = typingReview([later, older], "copy", dismissals).reviews.get("cat");
  assert.equal(reopened.errors, 2);
  assert.equal(reopened.wrong, "ct");
  assert.equal(reopened.priority, 2);
  assert.deepEqual([...reopened.spellings], [["caat", 1], ["ct", 1]]);
});

test("按模式过滤候选，保留多来源并按配置排序，词表使用编辑后的条目", () => {
  const effective = vocabularyEntries("ielts_core", [{ word: "colour", meaning: "颜色", acceptedSpellings: ["color"] },
    { word: "removed", meaning: "删除" }, { word: "original", meaning: "旧释义", acceptedSpellings: ["old"] }], [
    { id: "ielts_core:colour", value: { kind: "replace", word: { word: "colour", meaning: "颜色（新释义）" } } },
    { id: "ielts_core:removed", value: { kind: "remove" } },
    { id: "ielts_core:original", value: { kind: "replace", word: { word: "updated", meaning: "新释义" } } },
  ]);
  assert.deepEqual(effective.map((entry) => entry.word), ["colour", "updated"]);
  assert.deepEqual(effective[0].acceptedSpellings, ["color"]);
  assert.equal(effective[1].acceptedSpellings, undefined);
  const words = mergeTypingWords([...effective.map((entry) => ({ target: entry.word, meaning: entry.meaning,
    origins: [{ kind: "vocabulary", label: "IELTS 核心词表", entryId: entry.id }] })),
  { ...word("Colour"), origins: [{ ...origin, createdAt: at(3) }] }, word("no clue", "")]);
  assert.equal(words[0].origins.length, 2);
  assert.equal(words[0].meaning, "颜色（新释义）");
  const choose = (settings, practiced = new Set(), reviews = new Map()) =>
    prepareTypingWords(words, { ...config, mode: "meaning", ...settings }, practiced, reviews, () => 0).map((item) => item.target);
  assert.deepEqual(choose({ order: "recent" }), ["colour", "updated"]);
  assert.deepEqual(choose({ order: "new" }, new Set(["colour"])), ["updated", "colour"]);
  assert.deepEqual(choose({ order: "errors" }, new Set(), new Map([["updated", { priority: 2 }]])), ["updated", "colour"]);
  assert.deepEqual(choose({ order: "random", count: 1 }), ["updated"]);
});

test("SQLite 文档往返保留题序、待回练、当前题提示及首答，恢复不会重复计数", () => {
  let round = session(["cat", "dog", "horse", "bird", "fox"].map((target) => word(target)), { mode: "meaning" });
  round = advanceTypingTurn(answer(round, "caat", 1), false, at(2));
  round = hintTypingTurn(round);
  const database = new DatabaseSync(":memory:");
  try {
    database.exec(readFileSync(new URL("../src-tauri/migrations/001_practice.sql", import.meta.url), "utf8"));
    const put = database.prepare(`INSERT INTO workspace_documents (collection, id, document_json) VALUES (?, ?, ?)
      ON CONFLICT(collection, id) DO UPDATE SET document_json = excluded.document_json`);
    put.run("typing-sessions", round.id, JSON.stringify(round));
    put.run("typing-sessions", round.id, JSON.stringify(round));
    const records = database.prepare("SELECT document_json FROM workspace_documents WHERE collection = ?").all("typing-sessions");
    assert.equal(records.length, 1);
    const restored = JSON.parse(records[0].document_json);
    assert.deepEqual(restored, round);
    assert.equal(restored.cursor, 1);
    assert.equal(restored.turns[4].repeat, true);
    assert.equal(restored.turns[1].hinted, true);
    const resumed = answer(restored, "dog", 3);
    assert.equal(typingStats([resumed]).answered, 1);
    assert.equal(typingStats([resumed]).errors, 1);
    assert.equal(typingStats([resumed]).hintedCorrect, 1);
  } finally { database.close(); }
});

// 2026-12-03：旧收录没有归组键时直接读取，写作词表与打字历史共用原始数据。
test("旧写作收录无需迁移，按词表和目标写法去重并保留每条出处", () => {
  const first = { id: "z", word: { target: "Colour", meaning: "颜色", context: "Choose a colour.", origins: [
    { ...origin, surface: "example", file: "a.json", context: "Choose a colour.", questionId: "a" },
  ] } };
  const second = { id: "a", word: { target: " colour ", meaning: "色彩", origins: [
    { ...origin, surface: "submission", submissionId: "essay-2", createdAt: at(2), context: "Use colour carefully." },
  ] } };
  const error = { id: "e", word: { target: "colour", origins: [
    { ...origin, kind: "writing-error", surface: "analysis", submissionId: "essay-3", wrong: "colur", context: "Change the colur." },
  ] } };
  const words = writingVocabularyWords([second, error, first], "writing_words");
  assert.equal(words.length, 1);
  assert.equal(words[0].meaning, "颜色");
  assert.deepEqual(words[0].origins.map((item) => [item.questionId, item.submissionId, item.surface, item.context]), [
    ["a", undefined, "example", "Choose a colour."], [undefined, "essay-2", "submission", "Use colour carefully."],
  ]);
  const errors = writingVocabularyWords([second, error, first], "writing_errors");
  assert.equal(errors.length, 1);
  assert.equal(errors[0].origins[0].wrong, "colur");
  assert.equal(errors[0].origins[0].submissionId, "essay-3");
  assert.notEqual(words[0].entryId, errors[0].entryId);
  assert(Buffer.byteLength(writingVocabularyEntryId("writing_words", "é".repeat(120))) <= 240);
});

test("目标写法相同时保留两个管理 ID，打字只出一道基础题", () => {
  const captures = ["colour", "color"].map((target, index) => ({ id: `capture-${index}`, word: word(target) }));
  const words = writingVocabularyWords(captures, "writing_words");
  const entries = vocabularyEntries("writing_words", words, [{ id: words[0].entryId,
    value: { kind: "replace", word: { word: "color", meaning: "颜色" } } }]);
  assert.equal(entries.length, 2);
  assert.notEqual(entries[0].id, entries[1].id);
  assert.equal(writingCaptureDestination(captures, [], "writing-word", "color").id, entries[1].id);
  const typing = entries.map((entry) => ({ target: entry.word, meaning: entry.meaning,
    origins: [{ ...origin, entryId: entry.id }] }));
  const questions = prepareTypingWords(typing, config, new Set(), new Map());
  assert.equal(questions.length, 1);
  assert.deepEqual(questions[0].origins.map(({ entryId }) => entryId), entries.map(({ id }) => id));
});

test("隔离 SQLite 验证旧收录、编辑、复习记录、删除与主动恢复依次兼容", () => {
  const database = new DatabaseSync(":memory:");
  const source = readFileSync(new URL("../src-tauri/src/store.rs", import.meta.url), "utf8");
  const productionDelete = source.match(/let mut insert = transaction\.prepare_cached\(\s*"(INSERT INTO workspace_documents[^"\n]*\n\s*VALUES \('vocabulary-edits', \?1, \?2\)\s*\n\s*ON CONFLICT\(collection, id\) DO UPDATE SET document_json = CASE[\s\S]*?)",/u)?.[1];
  assert(productionDelete);
  try {
    database.exec(readFileSync(new URL("../src-tauri/migrations/001_practice.sql", import.meta.url), "utf8"));
    const upsert = database.prepare(`INSERT INTO workspace_documents (collection, id, document_json) VALUES (?, ?, ?)
      ON CONFLICT(collection, id) DO UPDATE SET document_json = excluded.document_json`);
    const put = (collection, id, value) => upsert.run(collection, id, JSON.stringify(value));
    const get = (collection) => database.prepare("SELECT id, document_json FROM workspace_documents WHERE collection = ? ORDER BY id")
      .all(collection).map(({ id, document_json }) => ({ id, value: JSON.parse(document_json) }));
    const original = { id: "old", word: word("colour", "颜色") };
    const historicalRound = answer(session([original.word]), "colour");
    const backup = { documents: [{ collection: "typing-captures", id: original.id, value: original },
      { collection: "typing-sessions", id: historicalRound.id, value: historicalRound }] };
    for (const document of JSON.parse(JSON.stringify(backup)).documents) put(document.collection, document.id, document.value);
    const captures = () => get("typing-captures").map(({ value }) => value);
    const entries = () => vocabularyEntries("writing_words", writingVocabularyWords(captures(), "writing_words"), get("vocabulary-edits"));
    const id = entries()[0].id;
    const edited = { word: "color", meaning: "颜色（已编辑）" };
    put("vocabulary-edits", id, { kind: "replace", word: edited });
    const progress = { lastReviewed: at(3), nextReview: at(30), repetitions: 1, easeFactor: 2.5, interval: 6 };
    put("vocabulary", id, progress);
    assert.equal(entries()[0].word, "color");
    assert.equal(entries()[0].meaning, edited.meaning);
    assert.equal(entries()[0].id, id);
    assert.equal(get("typing-sessions")[0].value.words[0].target, "colour");
    const deleteWord = database.prepare(productionDelete);
    const removal = JSON.stringify({ kind: "remove" });
    deleteWord.run(id, removal);
    deleteWord.run(id, removal);
    assert.deepEqual(entries(), []);
    const destination = writingCaptureDestination(captures(), get("vocabulary-edits"), "writing-word", "color");
    assert.equal(destination.id, id);
    assert.deepEqual(destination.removed.previousWord, edited);
    assert.deepEqual(entries(), []);
    put("typing-captures", "new", { id: "new", entryKey: destination.entryKey, word: { ...word("color"),
      origins: [{ ...origin, submissionId: "essay-4", createdAt: at(4) }] } });
    assert.deepEqual(entries(), []);
    put("vocabulary-edits", id, { kind: "replace", word: destination.removed.previousWord });
    assert.equal(entries()[0].id, id);
    assert.equal(entries()[0].origins.length, 2);
    assert.equal(entries()[0].meaning, edited.meaning);
    assert.deepEqual(get("vocabulary")[0].value, progress);
    assert.deepEqual(get("typing-sessions")[0].value, historicalRound);
    const listeningId = "listening:example";
    put("vocabulary-edits", listeningId, { kind: "replace", word: { word: "sample", meaning: "示例" } });
    deleteWord.run(listeningId, removal);
    assert.deepEqual(get("vocabulary-edits").find((entry) => entry.id === listeningId).value, { kind: "remove" });
    assert.equal(get("typing-captures").length, 2);
  } finally { database.close(); }
});
