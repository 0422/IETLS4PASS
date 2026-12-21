-- 2026-12-20：仅保存用户级 DPAPI 密文。旧凭据由 Rust 在独立事务中验证后移除。
CREATE TABLE ai_model_protected_credentials (
    connection_id INTEGER PRIMARY KEY REFERENCES ai_model_connections(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version > 0),
    ciphertext BLOB NOT NULL CHECK (length(ciphertext) > 0)
) STRICT;
