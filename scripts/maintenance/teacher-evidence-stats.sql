-- 2026-12-20：仅供已启用教师表的 SQLite 只读连接手动查询。只返回汇总，不读取证据正文。
-- 孤立副本没有证据项可供追溯，不能据此推断原记录或科目。字节数不含数据库页和索引。
WITH refs AS (
    SELECT item.blob_hash, COUNT(*) AS uses, COUNT(DISTINCT snap.attempt_id) AS attempts
    FROM learning_evidence_items AS item
    LEFT JOIN learning_evidence_snapshots AS snap ON snap.snapshot_id = item.snapshot_id
    WHERE item.blob_hash IS NOT NULL
    GROUP BY item.blob_hash
)
SELECT COUNT(*) AS total_copies,
       COUNT(*) FILTER (WHERE refs.blob_hash IS NULL) AS orphan_copies,
       COALESCE(SUM(copy.byte_length) FILTER (WHERE refs.blob_hash IS NULL), 0) AS orphan_bytes,
       COUNT(refs.blob_hash) AS referenced_copies,
       COUNT(*) FILTER (WHERE refs.attempts > 1) AS shared_copies,
       COALESCE(SUM(refs.uses), 0) AS live_references
FROM learning_evidence_blobs AS copy
LEFT JOIN refs ON refs.blob_hash = copy.content_hash;
