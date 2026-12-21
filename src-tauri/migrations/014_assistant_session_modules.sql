-- 2026-12-12：单独存放新会话的来源模块，已有会话的正文和日期可原样读取。
CREATE TABLE IF NOT EXISTS assistant_session_modules (
    session_id TEXT PRIMARY KEY REFERENCES assistant_sessions(id) ON DELETE CASCADE,
    origin_module TEXT NOT NULL
);
