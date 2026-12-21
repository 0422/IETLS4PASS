// 2026-12-20：在同一内存库覆盖两条原始删除路径、跨科共享、同作答多次引用和历史孤立副本。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const sql = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const migrate = sql("src-tauri/migrations/016_teacher_evidence_cleanup.sql");
const stats = sql("scripts/maintenance/teacher-evidence-stats.sql");
const hash = name => createHash("sha256").update(name).digest("hex");

for (const first of ["practice", "submission"]) {
  test("教师证据按最后一次引用释放，先删除 " + first, t => {
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    db.exec("PRAGMA foreign_keys=ON");
    db.exec(sql("src-tauri/migrations/001_practice.sql"));
    db.exec(sql("src-tauri/migrations/010_ai_teacher.sql"));
    db.exec(`INSERT INTO practice_records VALUES ('r','t','{}');
      INSERT INTO workspace_documents VALUES ('writing-submissions','w','{}'),('speaking-sessions','s','{}');`);
    for (const name of ["A", "B", "C", "old"]) {
      db.prepare("INSERT INTO learning_evidence_blobs VALUES (?,?,?,1)").run(hash(name), name.length, Buffer.from(name));
    }
    for (const [id, subject, store, copies] of [
      ["r","reading","practice_records",["A","B","B"]],
      ["w","writing","writing-submissions",["A","C"]],
      ["s","speaking","speaking-sessions",["A"]],
    ]) {
      db.prepare(`INSERT INTO learning_attempts
        (attempt_id,subject,native_store,native_id,native_digest,adapter_version,completion_basis,summary_json,indexed_at_ms)
        VALUES (?,?,?,?,?,'1','unavailable','{}',1)`).run(id,subject,store,id,hash(id));
      db.prepare("INSERT INTO learning_evidence_snapshots VALUES (?,?,?,?,NULL,'at_attempt','{}',1)")
        .run(id,id,hash(id),hash(id));
      for (const [index, name] of copies.entries()) {
        db.prepare("INSERT INTO learning_evidence_items VALUES (?,?,'question','copy',?,?,'{}','local_only')")
          .run(id,String(index),hash(name),hash(name));
      }
    }
    // reference 的 content_hash 即使与副本一致也不持有 blob_hash。
    db.prepare("INSERT INTO learning_evidence_items VALUES ('s','ref','audio','reference',?,NULL,'{}','local_only')").run(hash("B"));
    const data = () => db.prepare("SELECT content_hash,data FROM learning_evidence_blobs ORDER BY data").all().map(row => {
      const text = Buffer.from(row.data).toString();
      assert.equal(row.content_hash, hash(text));
      return text;
    });
    const counts = () => ({ ...db.prepare(stats).get() });
    const before = counts();
    assert.deepEqual(before, { total_copies:4, orphan_copies:1, orphan_bytes:3, referenced_copies:3, shared_copies:1, live_references:6 });
    db.exec("BEGIN;" + migrate + migrate + "COMMIT;");
    assert.deepEqual(counts(), before);
    const remove = {
      practice: "DELETE FROM practice_records WHERE id='r'",
      submission: "DELETE FROM workspace_documents WHERE collection='writing-submissions' AND id='w'",
    };
    db.exec("BEGIN;" + remove[first] + ";ROLLBACK;");
    assert.deepEqual(counts(), before);
    db.exec(remove[first]);
    assert.deepEqual(data(), first === "practice" ? ["A","C","old"] : ["A","B","old"]);
    db.exec(remove[first === "practice" ? "submission" : "practice"]);
    assert.deepEqual(data(), ["A","old"]);
    assert.equal(counts().shared_copies, 0);
    db.exec("DELETE FROM workspace_documents WHERE collection='speaking-sessions' AND id='s'");
    assert.deepEqual(data(), ["old"]);
    assert.equal(counts().live_references, 0);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  });
}
