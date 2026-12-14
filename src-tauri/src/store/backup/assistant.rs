// 2026-12-10：助手会话、归档日期和文件夹作为一个可独立恢复的备份段。
use std::collections::{HashMap, HashSet};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;

// 2026-12-12：会话备份沿用新会话的来源模块校验。
use crate::assistant::valid_origin_module;
use super::{has_table, key, message, CommandResult};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AssistantArchive {
    folders: Vec<Folder>,
    sessions: Vec<Session>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Folder { id: i64, name: String }

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    id: String,
    title: String,
    folder_id: Option<i64>,
    local_day: Option<String>,
    // 2026-12-12：旧备份省略该字段，重新计算校验值时保持旧格式。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin_module: Option<String>,
    turns: Vec<Turn>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Turn {
    id: String,
    created_at: i64,
    user_text: String,
    reply: String,
    append_text: Option<String>,
    targets: Value,
    target_id: Option<String>,
    target_path: Option<String>,
    before_revision: Option<String>,
    after_revision: Option<String>,
    applied_label: Option<String>,
}

pub(super) fn snapshot(connection: &Connection) -> CommandResult<AssistantArchive> {
    if !has_table(connection, "assistant_sessions")? { return Ok(AssistantArchive::default()); }
    let mut folders = connection.prepare("SELECT id, name FROM assistant_folders ORDER BY id").map_err(message)?;
    let folders = folders.query_map([], |row| Ok(Folder { id: row.get(0)?, name: row.get(1)? }))
        .map_err(message)?.collect::<rusqlite::Result<_>>().map_err(message)?;
    let mut turns = connection.prepare("SELECT session_id, id, created_at, user_text, reply, append_text, targets_json,
        target_id, target_path, before_revision, after_revision, applied_label FROM assistant_turns ORDER BY position").map_err(message)?;
    let mut grouped: HashMap<String, Vec<Turn>> = HashMap::new();
    let mut rows = turns.query([]).map_err(message)?;
    while let Some(row) = rows.next().map_err(message)? {
        let session_id = row.get(0).map_err(message)?;
        let targets: String = row.get(6).map_err(message)?;
        grouped.entry(session_id).or_default().push(Turn {
            id: row.get(1).map_err(message)?, created_at: row.get(2).map_err(message)?, user_text: row.get(3).map_err(message)?,
            reply: row.get(4).map_err(message)?, append_text: row.get(5).map_err(message)?,
            targets: serde_json::from_str(&targets).map_err(message)?, target_id: row.get(7).map_err(message)?,
            // target_path: row.get(8).map_err(message)?, before_revision: row.get(9).map_err(message)?,
            // 2026-12-10：原机绝对路径留在本地，历史仍保留目标及其写入状态。
            target_path: None, before_revision: row.get(9).map_err(message)?,
            after_revision: row.get(10).map_err(message)?, applied_label: row.get(11).map_err(message)?,
        });
    }
    // let mut sessions = connection.prepare("SELECT s.id, s.title, f.folder_id, d.local_day FROM assistant_sessions s
    //     LEFT JOIN assistant_session_folders f ON f.session_id = s.id
    //     LEFT JOIN assistant_session_dates d ON d.session_id = s.id ORDER BY s.id").map_err(message)?;
    // 2026-12-12：导出会话时同时保留手动文件夹、归档日期和来源模块。
    let mut sessions = connection.prepare("SELECT s.id, s.title, f.folder_id, d.local_day, m.origin_module FROM assistant_sessions s
        LEFT JOIN assistant_session_folders f ON f.session_id = s.id
        LEFT JOIN assistant_session_dates d ON d.session_id = s.id
        LEFT JOIN assistant_session_modules m ON m.session_id = s.id ORDER BY s.id").map_err(message)?;
    let sessions = sessions.query_map([], |row| {
        let id: String = row.get(0)?;
        let turns = grouped.remove(&id).unwrap_or_default();
        // Ok(Session { id, title: row.get(1)?, folder_id: row.get(2)?, local_day: row.get(3)?, turns })
        // 2026-12-12：从会话的归档元数据读取可选模块。
        Ok(Session { id, title: row.get(1)?, folder_id: row.get(2)?, local_day: row.get(3)?, origin_module: row.get(4)?, turns })
    }).map_err(message)?.collect::<rusqlite::Result<_>>().map_err(message)?;
    Ok(AssistantArchive { folders, sessions })
}

pub(super) fn validate(archive: &AssistantArchive) -> CommandResult<()> {
    let mut folder_ids = HashSet::new();
    let mut folder_names = HashSet::new();
    for folder in &archive.folders {
        if folder.id <= 0 || folder.name.trim().is_empty() || !folder_ids.insert(folder.id)
            || !folder_names.insert(folder.name.to_ascii_lowercase()) {
            return Err("备份中的助手文件夹无效或重复。".into());
        }
    }
    let mut sessions = HashSet::new();
    let mut turns = HashSet::new();
    for session in &archive.sessions {
        key(&session.id)?;
        if !sessions.insert(&session.id) || session.folder_id.is_some_and(|id| !folder_ids.contains(&id))
            || session.local_day.as_ref().is_some_and(|day| day.len() != 10 || !day.bytes().all(|byte| byte.is_ascii_digit() || byte == b'-')) {
            return Err("备份中的助手会话归属无效或重复。".into());
        }
        // 2026-12-12：恢复前校验备份中的可选来源模块。
        if session.origin_module.as_deref().is_some_and(|module| !valid_origin_module(module)) {
            return Err("备份中的助手会话来源模块无效。".into());
        }
        for turn in &session.turns {
            key(&turn.id)?;
            // if !turns.insert(&turn.id) || !turn.targets.is_array() { return Err("备份中的助手消息无效或重复。".into()); }
            // 2026-12-10：兼容旧候选数组和新会话的候选对象。
            if !turns.insert(&turn.id) || !(turn.targets.is_array() || turn.targets.is_object()) {
                return Err("备份中的助手消息无效或重复。".into());
            }
        }
    }
    Ok(())
}

impl AssistantArchive {
    pub(super) fn session_count(&self) -> usize { self.sessions.len() }
}

pub(super) fn restore(connection: &Connection, archive: AssistantArchive) -> CommandResult<usize> {
    if archive.folders.is_empty() && archive.sessions.is_empty() { return Ok(0); }
    let mut folder_ids = HashMap::new();
    for folder in archive.folders {
        connection.execute("INSERT INTO assistant_folders (name) VALUES (?1) ON CONFLICT(name) DO NOTHING", [&folder.name]).map_err(message)?;
        let id = connection.query_row("SELECT id FROM assistant_folders WHERE name = ?1", [&folder.name], |row| row.get::<_, i64>(0)).map_err(message)?;
        folder_ids.insert(folder.id, id);
    }
    let mut added = 0;
    for session in archive.sessions {
        if connection.execute("INSERT INTO assistant_sessions (id, title) VALUES (?1, ?2) ON CONFLICT(id) DO NOTHING",
            params![session.id, session.title]).map_err(message)? == 0 { continue; }
        if let Some(folder) = session.folder_id {
            let id = folder_ids.get(&folder).ok_or("助手会话的文件夹无法恢复。")?;
            connection.execute("INSERT INTO assistant_session_folders (session_id, folder_id) VALUES (?1, ?2)", params![session.id, id]).map_err(message)?;
        }
        if let Some(day) = session.local_day {
            connection.execute("INSERT INTO assistant_session_dates (session_id, local_day) VALUES (?1, ?2)", params![session.id, day]).map_err(message)?;
        }
        // 2026-12-12：恢复新会话时写回模块，查询时即可还原自动目录。
        if let Some(module) = session.origin_module {
            connection.execute("INSERT INTO assistant_session_modules (session_id, origin_module) VALUES (?1, ?2)",
                params![session.id, module]).map_err(message)?;
        }
        for turn in session.turns {
            connection.execute("INSERT INTO assistant_turns (id, session_id, created_at, user_text, reply, append_text, targets_json,
                target_id, target_path, before_revision, after_revision, applied_label) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![turn.id, session.id, turn.created_at, turn.user_text, turn.reply, turn.append_text, turn.targets.to_string(),
                    turn.target_id, turn.target_path, turn.before_revision, turn.after_revision, turn.applied_label]).map_err(message)?;
        }
        added += 1;
    }
    Ok(added)
}

pub(crate) fn clear(connection: &Connection) -> CommandResult<()> {
    if has_table(connection, "assistant_sessions")? {
        connection.execute_batch("DELETE FROM assistant_sessions; DELETE FROM assistant_folders;").map_err(message)?;
    }
    Ok(())
}
