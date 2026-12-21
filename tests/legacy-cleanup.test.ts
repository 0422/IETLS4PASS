// 2026-11-28：使用合成原版备份验证成绩和资料的兼容入口。
import assert from "node:assert/strict";
import { test } from "node:test";
// import { projectAchievements } from "../src/domain/achievements";
// import { readBackupInput } from "../src/domain/legacyWorkspace";
// 2027-01-11：在标准 Node 测试入口加载 Vite 使用的无后缀源码导入。
import { registerHooks } from "node:module";
const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (/^\.{1,2}\//.test(specifier) && !/\.[\w]+$/.test(specifier)
    && (context.parentURL?.includes("/src/domain/") || context.parentURL === import.meta.url)) {
    return nextResolve(`${specifier}.ts`, context);
  }
  return nextResolve(specifier, context);
} });
const { projectAchievements } = await import("../src/domain/achievements");
const { readBackupInput } = await import("../src/domain/legacyWorkspace");
hooks.deregister();

// 2026-12-20：总览精简成绩与原始明细必须在同一时间解锁同一批成就。
test("overview reading types preserve achievement dates across repeated and cross-bank attempts", () => {
  const records = ["east", "west", "east"].map((bankId, i) => ({
    id: String(i), bankId, kind: "reading" as const, title: "legacy", source: "legacy" as const, examId: "same",
    submittedAt: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(), elapsedMs: 42000, points: 3, possible: 3,
    details: ["word", "word", "type" + i].map((type, index) => ({
      type, questionId: String(index), label: String(index), userAnswer: "a", correctAnswer: "a", points: 1, possible: 1,
    })),
  }));
  const compact = records.map(({ details, ...rest }) => ({ ...rest, readingTypes: [...new Set(details.map(d => d.type))] }));
  const full = projectAchievements(records);
  assert(full.has("reading_types_3"));
  assert.deepEqual(projectAchievements(compact), full);
});

const time = "2026-11-28T00:00:00Z";
const passage = (id: string) => ({ id, examId: `p1-${id}`, type: "reading", submittedAt: time, libraryConfigurationId: null });
const draft = (id: string) => ({ id, kind: "reading_draft", examId: `p1-${id}`, libraryConfigurationId: null, answers: { q1: "clock" }, updatedAt: time });

test("legacy v1 excludes the parent and its flat child and keeps independent results", () => {
  const child = passage("child");
  const independent = passage("separate");
  const parent = { ...passage("old"), kind: "suite", children: [child, { id: independent.id, examId: "p2-other" }] };
  const input = readBackupInput({ records: [parent, child, independent] });
  assert.equal(input.source, "legacy-records");
  assert.equal(input.ignored, 2);
  assert.deepEqual(input.backup.records.map((item) => item.id), ["legacy:separate"]);
  // assert.throws(() => readBackupInput({ records: [parent, child] }));
  // 2026-12-20：全略过仍可预览，并核对原版和桌面端共有的套题信号。
  const retired = readBackupInput({ records: [parent, child] });
  assert.deepEqual(retired.recordSkips, { suite: 1, suiteChild: 1 });
  assert.equal(retired.backup.records.length, 0);
  const mixed = readBackupInput({ records: [
    { ...passage("keep"), children: [] }, { ...passage("a"), type: "SUITE" },
    { ...passage("b"), sessionId: "suite:b" }, { ...passage("c"), raw: { pendingResult: { suiteId: "s" } } },
  ] });
  assert.deepEqual(mixed.backup.records.map(r => r.id), ["legacy:keep"]);
  assert.deepEqual(mixed.recordSkips, { suite: 3 });
});

// 2026-12-19：验证原版同题号跨库导入时只有内置题库使用搬迁别名。
test("legacy reading aliases preserve the original bank and record identity", () => {
  const main = passage("old");
  const other = { ...main, id: "other", libraryConfigurationId: "external" };
  const { backup } = readBackupInput({ records: [main, other] }, { [main.examId]: "p1-new" });
  assert.deepEqual(backup.records.map(({ id, bankId, examId }) => [id, bankId, examId]), [
    ["legacy:old", "main", "p1-new"],
    ["legacy:other", "legacy-bank:external", main.examId],
  ]);
});

test("retired copies do not change statistics for the accepted practice records", () => {
  const reading = Array.from({length: 8}, (_, index) => passage(`reading-${index}`));
  const listening = { ...passage("listening"), type: "listening", examId: "cambridge-20-1-1" };
  const child = passage("old-child");
  const parent = { ...passage("old-parent"), kind: "suite", children: [child] };
  const { backup } = readBackupInput({ records: [...reading, listening, parent, child] });
  const achievements = projectAchievements(backup.records);
  assert.equal(backup.records.length, 9);
  assert.ok(achievements.has("reading_first") && achievements.has("listening_first"));
  assert.ok(!achievements.has("practice_bronze"));
});

function checksum(value: unknown) {
  const stable = (item: unknown): string => Array.isArray(item) ? `[${item.map(stable).join(",")}]`
    : item !== null && typeof item === "object" ? `{${Object.entries(item).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1)
      .map(([key, v]) => `${JSON.stringify(key)}:${stable(v)}`).join(",")}}` : JSON.stringify(item);
  let result = 2166136261;
  const text = stable(value);
  for (let i = 0; i < text.length; i++) result = Math.imul(result ^ text.charCodeAt(i), 16777619);
  return `fnv1a-${(result >>> 0).toString(16).padStart(8, "0")}`;
}

test("legacy v2 verifies the source and restores only current records and resumable drafts", () => {
  const payload = (data: unknown) => ({ data, revision: 1, operationId: "fixture", updatedAt: time, checksum: checksum(data) });
  const layer = (data: unknown) => ({ ...payload(data), state: "present", schemaVersion: 2 });
  const good = draft("good-draft");
  const nested = { ...draft("old-draft"), readingTiming: { suiteId: "old" } };
  const child = passage("child");
  const parent = { ...passage("parent"), metadata: { suiteId: "old" }, children: [child] };
  const goodRecord = passage("good-record");
  const ids = [parent.id, child.id, goodRecord.id];
  const entities = {
    practiceSummaries: [parent, child, goodRecord].map((row) => ({ recordId: row.id, ...payload(row) })),
    practiceDetails: ids.map((recordId) => ({ recordId, ...payload({ recordId, metadata: null, children: null }) })),
    practiceAnnotations: ids.map((recordId) => ({ recordId, ...payload({ recordId }) })),
  };
  const envelopes = { "recovery.interrupted": layer({ old: nested }), "recovery.drafts": layer([good, nested, draft(child.id)]),
    "settings.values": layer({ theme: "dark" }) };
  const root = { format: "ielts-atlas-data-v2", schemaVersion: 2, scope: "full", entities, envelopes, checksum: checksum({ envelopes, entities }) };
  const input = readBackupInput(root);
  assert.equal(input.source, "legacy-v2");
  assert.equal(input.ignored, 2);
  assert.deepEqual(input.documentSkips, { retiredCollection: 1, retiredDraft: 2 });
  assert.deepEqual(input.recordSkips, { suite: 1, suiteChild: 1 });
  assert.deepEqual(input.backup.records.map((item) => item.id), ["legacy:good-record"]);
  assert.deepEqual(input.backup.documents.filter((item) => item.collection === "drafts").map((item) => item.id), ["main:p1-good-draft"]);
  assert.deepEqual(input.backup.documents.find((item) => item.id === "legacy-import:recovery.drafts")?.value, [good]);
  assert.ok(!input.backup.documents.some((item) => item.id === "legacy-import:recovery.interrupted"));
  assert.throws(() => readBackupInput({ ...root, checksum: "wrong" }), /总校验值/);
});
