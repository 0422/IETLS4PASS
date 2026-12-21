-- 2026-12-20：两个删除入口仅撤销对应作答。快照和证据项随外键级联删除。
DROP TRIGGER IF EXISTS teacher_remove_practice;
DROP TRIGGER IF EXISTS teacher_remove_submission;
DROP TRIGGER IF EXISTS teacher_release_evidence_copy;

CREATE TRIGGER teacher_remove_practice AFTER DELETE ON practice_records BEGIN
    DELETE FROM learning_attempts WHERE native_store = 'practice_records' AND native_id = OLD.id;
END;

CREATE TRIGGER teacher_remove_submission AFTER DELETE ON workspace_documents
WHEN OLD.collection IN ('speaking-sessions', 'writing-submissions') BEGIN
    DELETE FROM learning_attempts WHERE native_store = OLD.collection AND native_id = OLD.id;
END;

-- 2026-12-20：仅检查刚失去引用的哈希，不扫描清理历史孤立副本。引用型资料没有 blob_hash。
CREATE TRIGGER teacher_release_evidence_copy AFTER DELETE ON learning_evidence_items
WHEN OLD.blob_hash IS NOT NULL BEGIN
    DELETE FROM learning_evidence_blobs
    WHERE learning_evidence_blobs.content_hash = OLD.blob_hash
      AND NOT EXISTS (
          SELECT 1 FROM learning_evidence_items AS item
          WHERE item.blob_hash = learning_evidence_blobs.content_hash
      );
END;
