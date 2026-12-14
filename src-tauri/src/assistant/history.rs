// 2026-12-08：AI 会话以备忘录式两级树管理，整理操作与对话正文分开存储。
use rusqlite::{params, Error, ErrorCode};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::store::Database;

// use super::Result;
// 2026-12-13：手动归档使用与新会话相同的模块清单。
use super::{valid_origin_module, Result};

#[derive(Serialize)]
pub struct Folder {
    id: i64,
    name: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum HistoryAction {
    CreateFolder { name: String },
    RenameFolder { folder_id: i64, name: String },
    DeleteFolder { folder_id: i64 },
    RenameSession { session_id: String, title: String },
    MoveSession { session_id: String, folder_id: Option<i64> },
    // 2026-12-13：允许给按日期归档的旧会话指定模块。
    MoveSessionToModule { session_id: String, module: String },
    DeleteSession { session_id: String },
}

#[tauri::command]
pub fn list_assistant_folders(db: State<'_, Database>) -> Result<Vec<Folder>> {
    let connection = db.lock()?;
    let mut query = connection.prepare("SELECT id, name FROM assistant_folders ORDER BY name, id")
        .map_err(|error| error.to_string())?;
    let rows = query.query_map([], |row| Ok(Folder { id: row.get(0)?, name: row.get(1)? }))
        .map_err(|error| error.to_string())?;
    rows.collect::<rusqlite::Result<_>>().map_err(|error| error.to_string())
}

fn clean_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
        return Err("请输入有效名称，最多 120 个字符。".into());
    }
    Ok(name)
}

fn mutation_error(error: Error, constraint_message: &str) -> String {
    if matches!(&error, Error::SqliteFailure(code, _) if code.code == ErrorCode::ConstraintViolation) {
        return constraint_message.into();
    }
    error.to_string()
}

#[tauri::command]
pub fn manage_assistant_history(db: State<'_, Database>, action: HistoryAction) -> Result<()> {
    // let connection = db.lock()?;
    // 2026-12-13：模块归档与移出自建文件夹在同一事务内保存。
    let mut connection = db.lock()?;
    match action {
        HistoryAction::CreateFolder { name } => {
            connection.execute("INSERT INTO assistant_folders (name) VALUES (?1)", [clean_name(&name)?])
                .map_err(|error| mutation_error(error, "已有同名文件夹。"))?;
        }
        HistoryAction::RenameFolder { folder_id, name } => {
            connection.execute("UPDATE assistant_folders SET name = ?1 WHERE id = ?2", params![clean_name(&name)?, folder_id])
                .map_err(|error| mutation_error(error, "已有同名文件夹。"))?;
        }
        HistoryAction::DeleteFolder { folder_id } => {
            connection.execute("DELETE FROM assistant_folders WHERE id = ?1", [folder_id])
                .map_err(|error| mutation_error(error, "请先移出文件夹中的会话。"))?;
        }
        HistoryAction::RenameSession { session_id, title } => {
            connection.execute("UPDATE assistant_sessions SET title = ?1 WHERE id = ?2", params![clean_name(&title)?, session_id])
                .map_err(|error| error.to_string())?;
        }
        HistoryAction::MoveSession { session_id, folder_id: Some(folder_id) } => {
            connection.execute(
                "INSERT INTO assistant_session_folders (session_id, folder_id) VALUES (?1, ?2)
                 ON CONFLICT(session_id) DO UPDATE SET folder_id = excluded.folder_id",
                params![session_id, folder_id],
            ).map_err(|error| mutation_error(error, "会话或文件夹已不存在。"))?;
        }
        HistoryAction::MoveSession { session_id, folder_id: None } => {
            connection.execute("DELETE FROM assistant_session_folders WHERE session_id = ?1", [session_id])
                .map_err(|error| error.to_string())?;
        }
        // 2026-12-13：保存用户选定的归档模块，日期和消息继续从原会话读取。
        HistoryAction::MoveSessionToModule { session_id, module } => {
            if !valid_origin_module(&module) { return Err("目标模块不存在。".into()); }
            let transaction = connection.transaction().map_err(|error| error.to_string())?;
            transaction.execute(
                "INSERT INTO assistant_session_modules (session_id, origin_module) VALUES (?1, ?2)
                 ON CONFLICT(session_id) DO UPDATE SET origin_module = excluded.origin_module",
                params![session_id, module],
            ).map_err(|error| mutation_error(error, "会话已不存在。"))?;
            transaction.execute("DELETE FROM assistant_session_folders WHERE session_id = ?1", [&session_id])
                .map_err(|error| error.to_string())?;
            transaction.commit().map_err(|error| error.to_string())?;
        }
        HistoryAction::DeleteSession { session_id } => {
            connection.execute("DELETE FROM assistant_sessions WHERE id = ?1", [session_id])
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}
