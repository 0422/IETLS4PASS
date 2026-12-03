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

test("示范素材是可读的 WAV 音频，最小对立词使用不同音频", () => {
  const audio = new Map();
  for (const exercise of exercises.filter(({ audio }) => audio)) {
    const file = readFileSync(new URL(".." + exercise.audio.replace("/pronunciation-audio/", "/public/pronunciation-audio/"), import.meta.url));
    assert.equal(file.toString("ascii", 0, 4), "RIFF");
    assert.equal(file.toString("ascii", 8, 12), "WAVE");
    assert.equal(file.readUInt32LE(24), 16000);
    assert(file.length > 1000);
    audio.set(exercise.id, file);
  }
  assert.notDeepEqual(audio.get("vowel-ship"), audio.get("vowel-sheep"));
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
    const backupQuery = rust.match(/"SELECT collection, id, document_json FROM workspace_documents\s+WHERE collection <> \?2 AND \(\?1 IS NULL OR collection = \?1\) ORDER BY collection, id"/)?.[0];
    assert(backupQuery);
    const rows = db.prepare(backupQuery.slice(1, -1).replaceAll(/\?[12]/g, (param) => "$arg" + param[1]))
      .all({ $arg1: null, $arg2: "pronunciation-private" });
    assert.deepEqual(rows.map(({ id }) => id), ["attempt-1", "existing", "pronunciation-models"]);
    assert.equal(db.prepare("SELECT record_json FROM practice_records WHERE id = ?").get("ielts-record").record_json, '{"score":7}');
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  } finally { db.close(); }
});
