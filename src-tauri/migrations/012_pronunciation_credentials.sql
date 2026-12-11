-- 2026-12-10：按模型和服务地址保存本机发音密钥，工作区覆盖与回退无需搬运密文。
CREATE TABLE IF NOT EXISTS pronunciation_credentials (
    model_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    ciphertext TEXT NOT NULL,
    PRIMARY KEY (model_id, provider_id, endpoint)
);

INSERT OR IGNORE INTO pronunciation_credentials (model_id, provider_id, endpoint, ciphertext)
SELECT d.id, json_extract(m.value, '$.providerId'), json_extract(m.value, '$.endpoint'), json_extract(d.document_json, '$')
FROM workspace_documents d
JOIN workspace_documents s ON s.collection = 'settings' AND s.id = 'pronunciation-models'
JOIN json_each(s.document_json, '$.models') m ON json_extract(m.value, '$.id') = d.id
WHERE d.collection = 'pronunciation-private' AND json_type(d.document_json) = 'text'
  AND json_type(m.value, '$.providerId') = 'text' AND json_type(m.value, '$.endpoint') = 'text';

DELETE FROM workspace_documents
WHERE collection = 'pronunciation-private' AND EXISTS (
    SELECT 1 FROM pronunciation_credentials WHERE model_id = workspace_documents.id
);
