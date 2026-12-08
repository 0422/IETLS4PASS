-- 2026-12-08：本地会话按轮保存，追加检查点用于安全重试同一条写入。
CREATE TABLE IF NOT EXISTS assistant_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assistant_turns (
    position INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT UNIQUE NOT NULL,
    session_id TEXT NOT NULL REFERENCES assistant_sessions(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER)),
    user_text TEXT NOT NULL,
    reply TEXT NOT NULL,
    append_text TEXT,
    targets_json TEXT NOT NULL DEFAULT '[]',
    target_id TEXT,
    target_path TEXT,
    before_revision TEXT,
    after_revision TEXT,
    applied_label TEXT
);

CREATE INDEX IF NOT EXISTS assistant_turns_session_position
ON assistant_turns(session_id, position);

-- 2026-12-08：已有会话默认位于根目录，移动时才写入文件夹归属。
CREATE TABLE IF NOT EXISTS assistant_folders (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE
);

CREATE TABLE IF NOT EXISTS assistant_session_folders (
    session_id TEXT PRIMARY KEY REFERENCES assistant_sessions(id) ON DELETE CASCADE,
    folder_id INTEGER NOT NULL REFERENCES assistant_folders(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS assistant_session_folders_folder
ON assistant_session_folders(folder_id);

-- 2026-12-08: 保存会话首条消息对应的本机日期，之后续聊也保留原归档日期。
CREATE TABLE IF NOT EXISTS assistant_session_dates (
    session_id TEXT PRIMARY KEY REFERENCES assistant_sessions(id) ON DELETE CASCADE,
    local_day TEXT NOT NULL
);

-- 2026-12-08: 已有会话按实际首条消息回填，已有归档日期及手动目录关联继续保留。
INSERT OR IGNORE INTO assistant_session_dates (session_id, local_day)
SELECT s.id, date(t.created_at, 'unixepoch', 'localtime')
FROM assistant_sessions s
LEFT JOIN assistant_session_dates d ON d.session_id = s.id
JOIN assistant_turns t ON t.position = (
    SELECT first_turn.position FROM assistant_turns first_turn
    WHERE first_turn.session_id = s.id ORDER BY first_turn.position LIMIT 1
)
WHERE d.session_id IS NULL;
