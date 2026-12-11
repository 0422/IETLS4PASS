// 2026-11-28：一次性 Schema 9 清理。按已审计的归档形状核对全库备份，再删除精确匹配的四行。
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const [mode, path, backupOption, backupPath, ...extra] = process.argv.slice(2);
const ensure = (condition, reason) => { if (!condition) throw new Error(reason); };
const marked = (value) => value?.kind === "suite" || value?.suiteId != null || value?.suitePosition != null
  || ["id", "attemptId", "recordId", "sessionId"].some((key) => typeof value?.[key] === "string" && /^(?:legacy:)?suite:/.test(value[key]))
  || ["raw", "metadata", "realData", "readingTiming", "pendingResult"].some((key) => value?.[key] && marked(value[key]));
const identifier = (name) => `"${name.replaceAll('"', '""')}"`;
const isTarget = (row, value) => row.collection === "interrupted" && typeof value.suiteId === "string" && value.suiteId.trim()
  && Number.isInteger(value.suitePosition) && value.readingTiming?.suiteId === value.suiteId
  && value.readingTiming?.suitePosition === value.suitePosition && value.pendingResult == null;
const emptyAnswer = (answer) => answer == null || (typeof answer === "string" && !answer.trim())
  || (Array.isArray(answer) && answer.every((item) => item == null || typeof item === "string" && !item.trim()));
const object = (value) => value && typeof value === "object" && !Array.isArray(value);

function checkDatabase(db) {
  const integrity = db.prepare("PRAGMA integrity_check").all();
  ensure(db.prepare("PRAGMA user_version").get().user_version === 9, "清理仅支持已审计的 Schema 9。");
  ensure(integrity.length === 1 && integrity[0].integrity_check === "ok", "SQLite 完整性校验失败。");
  ensure(db.prepare("PRAGMA foreign_key_check").all().length === 0, "SQLite 外键校验失败。");
}

function inventory(db) {
  const docs = db.prepare("SELECT collection, id, document_json FROM workspace_documents").all();
  const records = db.prepare("SELECT id, record_json FROM practice_records").all();
  const writers = db.prepare("SELECT draft_id, attempt_id FROM reading_draft_writers").all();
  const interrupted = docs.filter((row) => row.collection === "interrupted");
  const targets = [];
  const retained = [];
  const targetRefs = new Set();
  const suites = new Set();
  for (const row of interrupted) {
    const value = JSON.parse(row.document_json);
    ensure(object(value.answers) && value.pendingResult == null, "中断归档包含未知作答形状或待提交结果。");
    if (!marked(value) && !/^(?:legacy:)?suite:/.test(row.id)) {
      ensure(Object.values(value.answers).some((answer) => !emptyAnswer(answer)), "普通归档与审计的非空作答不一致。");
      retained.push(row);
      continue;
    }
    ensure(isTarget(row, value) && Object.values(value.answers).every(emptyAnswer), "旧归档标记或作答与审计不一致。");
    targets.push(row);
    suites.add(value.suiteId);
    for (const id of [row.id, value.id, value.suiteId]) if (typeof id === "string" && id) targetRefs.add(id);
  }
  ensure(retained.length === 1 && (targets.length === 0 || targets.length === 4 && suites.size === 4), "归档数量或套题身份与审计不一致。");
  if (targets.length === 0) return { targets, retained };

  function refersToTargets(value) {
    if (typeof value === "string") return targetRefs.has(value);
    if (!value || typeof value !== "object") return false;
    return Object.entries(value).some(([key, item]) => targetRefs.has(key) || refersToTargets(item));
  }
  const activeDocs = docs.filter((row) => row.collection !== "interrupted").concat(retained);
  ensure(records.length === 1 && JSON.parse(records[0].record_json).kind === "listening"
    && db.prepare("SELECT count(*) AS n FROM workspace_backups").get().n === 0
    && docs.filter((row) => row.collection === "drafts").length === 2
    && docs.filter((row) => row.collection === "listening-drafts").length === 3 && writers.length === 2,
  "现有成绩、草稿、写入者或回退点数量与审计不一致。");
  ensure(!activeDocs.some((row) => row.collection === "suites" || targetRefs.has(row.id)
    || refersToTargets(JSON.parse(row.document_json)) || (["drafts", "listening-drafts"].includes(row.collection) && marked(JSON.parse(row.document_json))))
    && !records.some((row) => targetRefs.has(row.id) || marked(JSON.parse(row.record_json)) || refersToTargets(JSON.parse(row.record_json)))
    && !writers.some((row) => targetRefs.has(row.draft_id) || targetRefs.has(row.attempt_id)),
  "发现额外旧格式记录或关联 ID，需要人工核对，已停止删除。");
  return { targets, retained };
}

function fingerprint(db, excluded = []) {
  const schema = db.prepare("SELECT name, type, sql FROM sqlite_schema ORDER BY name, type").all();
  const targetIds = new Set(excluded.map((row) => row.id));
  const encode = (value) => JSON.stringify(value, (_key, item) => typeof item === "bigint" ? `${item}n` : item);
  const hash = createHash("sha256");
  hash.update(encode(schema));
  for (const { name } of schema.filter(({ type }) => type === "table")) {
    const query = db.prepare(`SELECT * FROM ${identifier(name)}`);
    query.setReadBigInts(true);
    const rows = query.all().filter((row) => name !== "workspace_documents" || row.collection !== "interrupted" || !targetIds.has(row.id));
    hash.update(encode([name, rows.map(encode).sort()]));
  }
  return hash.digest("hex");
}

function run() {
  const apply = mode === "--apply";
  ensure(path && extra.length === 0 && (apply && backupOption === "--backup" && backupPath || mode === "--dry-run" && !backupOption),
    "用法：--dry-run <数据库> 或 --apply <数据库> --backup <已验证的 SQLite 备份>");
  const database = realpathSync(path);
  const verifiedBackup = apply ? realpathSync(backupPath) : null;
  if (verifiedBackup) {
    const targetStats = statSync(database, { bigint: true });
    const backupStats = statSync(verifiedBackup, { bigint: true });
    ensure(targetStats.dev !== backupStats.dev || targetStats.ino !== backupStats.ino, "写入目标与备份必须是不同的文件。");
  }

  const db = new DatabaseSync(database, { readOnly: !apply });
  try {
    db.exec(apply ? "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE" : "PRAGMA query_only=ON; BEGIN");
    checkDatabase(db);
    const { targets, retained } = inventory(db);
    if (apply && targets.length) {
      const saved = new DatabaseSync(verifiedBackup, { readOnly: true });
      try {
        saved.exec("PRAGMA query_only=ON; BEGIN");
        checkDatabase(saved);
        ensure(fingerprint(saved) === fingerprint(db), "备份与当前库快照不一致，请先生成并验证最新的全库备份。");
      } finally { saved.close(); }
      const expected = fingerprint(db, targets);
      const remove = db.prepare("DELETE FROM workspace_documents WHERE collection = 'interrupted' AND id = ? AND document_json = ?");
      for (const { id, document_json } of targets) ensure(remove.run(id, document_json).changes === 1, "归档已发生变化，删除已回滚。");
      checkDatabase(db);
      ensure(inventory(db).targets.length === 0 && fingerprint(db) === expected, "清理修改了范围外数据，删除已回滚。");
    }
    db.exec("COMMIT");
    console.log(JSON.stringify({ schema: 9, integrity: "ok", matched: targets.length, removed: apply ? targets.length : 0, retained: retained.length }));
  } finally { db.close(); }
}

try { run(); } catch (error) {
  console.error(error instanceof Error ? error.message : "数据库清理失败。");
  process.exitCode = 1;
}
