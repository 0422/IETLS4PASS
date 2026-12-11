// 2026-12-10：SQLite 用 BLOB 保存录音，兼容旧工作区和 JSON 备份的 Base64 表示。
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use super::{message, reading, speaking, CommandResult};

pub(super) fn is_audio(collection: &str) -> bool {
    matches!(collection, speaking::AUDIO_COLLECTION | super::pronunciation::AUDIO)
}

pub(super) fn hydrate(connection: &Connection, collection: &str, id: &str, value: &mut Value) -> CommandResult<()> {
    // if !is_audio(collection) || value.get("wav").is_some() { return Ok(()); }
    // 2026-12-10：旧版非法元数据保留原样供备份校验报告。
    if !is_audio(collection) || !value.is_object() || value.get("wav").is_some() { return Ok(()); }
    let bytes: Option<Vec<u8>> = connection.query_row("SELECT wav FROM workspace_audio_blobs WHERE collection = ?1 AND id = ?2",
        params![collection, id], |row| row.get(0)).optional().map_err(message)?;
    if let Some(bytes) = bytes { value["wav"] = Value::String(STANDARD.encode(bytes)); }
    Ok(())
}

pub(super) fn attach(connection: &Connection, collection: &str, id: &str, wav: &[u8]) -> CommandResult<()> {
    connection.execute("INSERT INTO workspace_audio_blobs (collection, id, wav) VALUES (?1, ?2, ?3)
        ON CONFLICT(collection, id) DO UPDATE SET wav = excluded.wav", params![collection, id, wav]).map_err(message)?;
    Ok(())
}

pub(super) fn migrate(connection: &Connection) -> CommandResult<()> {
    let mut cursor = 0_i64;
    let mut query = connection.prepare("SELECT rowid, collection, id, document_json FROM workspace_documents
        WHERE rowid > ?1 AND collection IN ('speaking-audio', 'pronunciation-audio')
        AND CASE WHEN json_valid(document_json) THEN json_type(document_json, '$.wav') END = 'text'
        ORDER BY rowid LIMIT 16").map_err(message)?;
    loop {
        let rows = query.query_map([cursor], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?,
            row.get::<_, String>(2)?, row.get::<_, String>(3)?))).map_err(message)?
            .collect::<rusqlite::Result<Vec<_>>>().map_err(message)?;
        if rows.is_empty() { return Ok(()); }
        for (row, collection, id, text) in rows {
            cursor = row;
            let value: Value = serde_json::from_str(&text).map_err(message)?;
            if value["wav"].as_str().is_some_and(|wav| speaking::recording_bytes(wav).is_ok()) {
                reading::write_document(connection, &collection, &id, &value)?;
            }
        }
    }
}
