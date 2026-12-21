// 2026-12-03：在不编译桌面应用的情况下验证课程引用、能力门槛、素材和隔离存储结构。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { assessmentAvailability, courseProgress } from "../src/domain/pronunciation.ts";
import { courseById, courseSections, exercises, exerciseById, ruleById } from "../src/domain/pronunciationCatalog.ts";

test("四个分区、全部课程入口和各类题型的数据引用有效", () => {
  assert.deepEqual(courseSections.map(({ courses }) => courses.length), [3, 10, 4, 7]);
  assert.equal(courseById.size, 24);
  assert.equal(exerciseById.size, exercises.length);
  const exerciseKinds = new Set(exercises.map(({ kind }) => kind));
  assert.deepEqual([...exerciseKinds].sort(), ["assessment", "imitation", "knowledge", "listening", "recognition"]);
  for (const course of courseById.values()) {
    for (const id of course.groups.flatMap(({ exerciseIds }) => exerciseIds)) assert(exerciseById.has(id), id);
  }
  for (const exercise of exercises) {
    assert(exercise.ruleIds.every((id) => ruleById.has(id)), exercise.id);
    if (exercise.options) assert(exercise.options[exercise.correctOption], exercise.id);
  }
});

test("跨课程复用同一次有效作答、重练不增加进度、空课程没有虚构进度", () => {
  const completed = new Set(["vowel-ship", "vowel-ship", "retired"]);
  assert.deepEqual(courseProgress(courseById.get("vowels"), exerciseById, completed), { done: 1, total: 2, percent: 50 });
  assert.deepEqual(courseProgress(courseById.get("contrast"), exerciseById, completed), { done: 1, total: 2, percent: 50 });
  assert.deepEqual(courseProgress(courseById.get("linking"), exerciseById, completed), { done: 0, total: 0, percent: 0 });
});

test("仅支持且已验证的能力可以用于当前题，离线或未启用模型保持可辨识", () => {
  const required = ["reduction"];
  const model = { enabled: true, capabilities: { reduction: "unverified", phoneme: "supported" } };
  assert.deepEqual(assessmentAvailability(undefined, required), { state: "offline" });
  assert.deepEqual(assessmentAvailability({ ...model, enabled: false }, required), { state: "offline" });
  assert.deepEqual(assessmentAvailability(model, required), { state: "missing", missing: required });
  assert.deepEqual(assessmentAvailability({ ...model, capabilities: { reduction: "unsupported" } }, required),
    { state: "missing", missing: required });
  assert.deepEqual(assessmentAvailability({ ...model, capabilities: { reduction: "supported" } }, required), { state: "ready" });
});

// 2026-12-20：移除静态示范后仍按原题 ID 朗读，辨音词与判分选项必须对应。
test("发音练习保留原题和朗读文本，不依赖静态音频", () => {
  const spoken = exercises.filter(({ kind }) => kind !== "knowledge");
  assert.deepEqual(Object.fromEntries(spoken.map(({ id, reference }) => [id, reference])), {
    "vowel-ship": "ship", "vowel-sheep": "sheep",
    "stress-photograph": "photograph", "stress-photography": "photography",
    "weak-to-listen": "I need to leave.", "weak-to-assess": "I need to leave.",
  });
  for (const item of spoken) {
    assert.equal(item.locale, "en-US");
    assert.equal("audio" in item, false);
    if (item.kind === "listening") assert.equal(item.options[item.correctOption].split(" ")[0], item.reference);
  }
});

test("在内存工作区测试新命名空间及备份过滤查询，不访问用户数据库", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(readFileSync(new URL("../src-tauri/migrations/001_practice.sql", import.meta.url), "utf8"));
    db.prepare("INSERT INTO practice_records VALUES (?, ?, ?)").run("ielts-record", "2026-12-03", '{"score":7}');
    const insertDocument = db.prepare("INSERT INTO workspace_documents VALUES (?, ?, ?)");
    insertDocument.run("settings", "existing", '{"theme":"dark"}');
    insertDocument.run("settings", "pronunciation-models", '{"selectedId":"model-a"}');
    insertDocument.run("pronunciation-attempts", "attempt-1", '{"exerciseId":"weak-to-assess"}');
    insertDocument.run("pronunciation-private", "model-a", '"ciphertext-fixture"');
    const rust = readFileSync(new URL("../src-tauri/src/store.rs", import.meta.url), "utf8");
    // const backupQuery = rust.match(/"SELECT collection, id, document_json FROM workspace_documents\s+WHERE collection <> \?2 AND \(\?1 IS NULL OR collection = \?1\) ORDER BY collection, id"/)?.[0];
    // 2026-12-20：按集合的索引查询与完整备份均须排除私有凭据。
    const backupQuery = rust.match(/"SELECT collection, id, document_json FROM workspace_documents\s+WHERE \?1 IS NULL AND collection <> \?2 ORDER BY collection, id"/)?.[0];
    const byCollection = rust.match(/"SELECT collection, id, document_json FROM workspace_documents\s+WHERE collection = \?1 AND collection <> \?2 ORDER BY collection, id"/)?.[0];
    assert(byCollection);
    const read = db.prepare(byCollection.slice(1, -1).replaceAll(/\?[12]/g, (param) => "$arg" + param[1]));
    assert.deepEqual(read.all({ $arg1: "pronunciation-private", $arg2: "pronunciation-private" }), []);
    assert.deepEqual(read.all({ $arg1: "settings", $arg2: "pronunciation-private" }).map(({ id }) => id),
      ["existing", "pronunciation-models"]);
    assert(backupQuery);
    const rows = db.prepare(backupQuery.slice(1, -1).replaceAll(/\?[12]/g, (param) => "$arg" + param[1]))
      .all({ $arg1: null, $arg2: "pronunciation-private" });
    assert.deepEqual(rows.map(({ id }) => id), ["attempt-1", "existing", "pronunciation-models"]);
    assert.equal(db.prepare("SELECT record_json FROM practice_records WHERE id = ?").get("ielts-record").record_json, '{"score":7}');
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  } finally { db.close(); }
});
