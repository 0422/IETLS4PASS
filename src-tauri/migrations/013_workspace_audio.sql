-- 2026-12-10：录音以二进制保存，元数据文档删除时级联清理附件。
CREATE TABLE IF NOT EXISTS workspace_audio_blobs (
    collection TEXT NOT NULL CHECK (collection IN ('speaking-audio', 'pronunciation-audio')),
    id TEXT NOT NULL,
    wav BLOB NOT NULL,
    PRIMARY KEY (collection, id),
    FOREIGN KEY (collection, id) REFERENCES workspace_documents(collection, id) ON DELETE CASCADE
) STRICT;
