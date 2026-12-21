// 2026-11-21：管理本机文本模型连接，列表只返回密钥配置状态。
// 2026-11-21：序列化保存模型列表和高级参数，调用时读取当前连接。
use std::collections::HashSet;

use rusqlite::{params, types::Type, OptionalExtension, Row};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{State, Url};

use super::{message, CommandResult, Database};
use crate::llm::{GenerationParameters, TextModel};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelConnection {
    id: i64,
    name: String,
    base_url: String,
    model: String,
    active: bool,
    // 2026-12-20：连接列表仅在密钥不可用时提供固定的重新配置提示，不返回密钥或密文。
    has_api_key: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    credential_error: Option<String>,
    // 2026-11-21：列表不返回密钥，提供模型列表、默认参数和超时。
    models: Vec<String>,
    generation_parameters: GenerationParameters,
    // 2026-11-21：使用当前 rusqlite 支持的整数类型读取请求超时。
    timeout_seconds: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDraft {
    id: Option<i64>,
    name: String,
    base_url: String,
    model: String,
    api_key: String,
    // 2026-12-19：只有改址时明确选择无密钥，才可解除原服务的凭据关联。
    #[serde(default)]
    no_api_key: bool,
    // 2026-11-21：保存连接时一并校验和写入文本模型选项。
    models: Vec<String>,
    generation_parameters: Value,
    // 2026-11-21：请求超时以支持 SQLite 参数绑定的 u32 保存。
    timeout_seconds: u32,
}

// 2026-11-21：SQLite 的 JSON 列在存储层还原为列表或对象。
fn json_column<T: DeserializeOwned>(row: &Row<'_>, index: usize) -> rusqlite::Result<T> {
    let value: String = row.get(index)?;
    serde_json::from_str(&value)
        .map_err(|error| rusqlite::Error::FromSqlConversionFailure(index, Type::Text, Box::new(error)))
}

// 2026-12-20：DPAPI 上下文固定连接及完整地址，换账户、换地址或版本未知均要求重新配置。
const KEY_UNAVAILABLE: &str = "当前 Windows 账户无法读取此连接的 API Key，请在 AI 模型设置中重新配置。";
const KEY_PENDING: &str = "API Key 安全迁移未完成，已保留原凭据。请重启重试或在 AI 模型设置中重新配置。";
const KEY_SAVE_FAILED: &str = "无法使用当前 Windows 账户保护并验证 API Key，未保存更改。请检查系统凭据后重新配置。";

fn key_context(id: i64, base_url: &str) -> String {
    format!("ietls4pass:text-model:v1:{id}:{base_url}")
}

fn unseal(id: i64, base_url: &str, version: i64, ciphertext: &[u8]) -> CommandResult<String> {
    if version != 1 { return Err(KEY_UNAVAILABLE.into()); }
    let bytes = super::pronunciation_secret::transform_bound(ciphertext, false, key_context(id, base_url).as_bytes())
        .map_err(|_| KEY_UNAVAILABLE)?;
    String::from_utf8(bytes).map_err(|_| KEY_UNAVAILABLE.into())
}

// 2026-12-20：只有从未配置密钥的连接可按无密钥使用，业务请求永远不读取旧表中的明文。
fn read_key(db: &rusqlite::Connection, id: i64, expected_url: Option<&str>) -> CommandResult<Option<String>> {
    let (url, pending, version, ciphertext) = db.query_row(
        "SELECT c.base_url, old.connection_id IS NOT NULL, p.version, p.ciphertext
         FROM ai_model_connections c
         LEFT JOIN ai_model_credentials old ON old.connection_id = c.id
         LEFT JOIN ai_model_protected_credentials p ON p.connection_id = c.id
         WHERE c.id = ?1", [id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?,
            r.get::<_, Option<i64>>(2)?, r.get::<_, Option<Vec<u8>>>(3)?)),
    ).optional().map_err(|_| KEY_UNAVAILABLE)?.ok_or("模型连接已不存在。")?;
    if pending { return Err(KEY_PENDING.into()); }
    if expected_url.is_some_and(|expected| expected != url) { return Err(KEY_UNAVAILABLE.into()); }
    match (version, ciphertext) {
        (None, None) => Ok(None),
        (Some(v), Some(data)) => unseal(id, &url, v, &data).map(Some),
        _ => Err(KEY_UNAVAILABLE.into()),
    }
}

// 2026-12-20：保存和升级共用调用方的写事务。读回实际写入的密文，逐字节核对成功后才撤销旧值。
fn store_key(tx: &rusqlite::Transaction<'_>, id: i64, base_url: &str, key: &str) -> CommandResult<()> {
    let encrypted = super::pronunciation_secret::transform_bound(key.as_bytes(), true, key_context(id, base_url).as_bytes())
        .map_err(|_| KEY_SAVE_FAILED)?;
    tx.execute(
        "INSERT INTO ai_model_protected_credentials (connection_id, version, ciphertext) VALUES (?1, 1, ?2)
         ON CONFLICT(connection_id) DO UPDATE SET version = 1, ciphertext = excluded.ciphertext",
        params![id, encrypted],
    ).map_err(|_| KEY_SAVE_FAILED)?;
    let (version, stored) = tx.query_row(
        "SELECT version, ciphertext FROM ai_model_protected_credentials WHERE connection_id = ?1", [id],
        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Vec<u8>>(1)?)),
    ).map_err(|_| KEY_SAVE_FAILED)?;
    if unseal(id, base_url, version, &stored).map_err(|_| KEY_SAVE_FAILED)? != key {
        return Err(KEY_SAVE_FAILED.into());
    }
    tx.execute("DELETE FROM ai_model_credentials WHERE connection_id = ?1", [id]).map_err(|_| KEY_SAVE_FAILED)?;
    // 2026-12-20：旧值清理被忽略时也不能提交同一连接的两套凭据。
    if tx.query_row("SELECT EXISTS(SELECT 1 FROM ai_model_credentials WHERE connection_id = ?1)", [id],
        |r| r.get::<_, bool>(0)).map_err(|_| KEY_SAVE_FAILED)? {
        return Err(KEY_SAVE_FAILED.into());
    }
    Ok(())
}

// 2026-12-20：只转换仍有关联连接的旧凭据。未完成的旧记录本身就是下次启动的重试依据。
pub(super) fn migrate_credentials(db: &mut rusqlite::Connection) -> CommandResult<()> {
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|_| KEY_PENDING)?;
    let ids = {
        let mut query = tx.prepare(
            "SELECT c.id FROM ai_model_connections c JOIN ai_model_credentials old ON old.connection_id = c.id ORDER BY c.id",
        ).map_err(|_| KEY_PENDING)?;
        let rows = query.query_map([], |row| row.get::<_, i64>(0)).map_err(|_| KEY_PENDING)?;
        rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|_| KEY_PENDING)?
    };
    for id in ids {
        let (url, key) = tx.query_row(
            "SELECT c.base_url, old.api_key FROM ai_model_connections c
             JOIN ai_model_credentials old ON old.connection_id = c.id
             WHERE c.id = ?1 AND NOT EXISTS (SELECT 1 FROM ai_model_protected_credentials WHERE connection_id = c.id)",
            [id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        ).map_err(|_| KEY_PENDING)?;
        store_key(&tx, id, &url, &key)?;
    }
    tx.commit().map_err(|_| KEY_PENDING.into())
}

#[tauri::command]
pub fn list_ai_models(db: State<'_, Database>) -> CommandResult<Vec<ModelConnection>> {
    let connection = db.lock()?;
    let mut statement = connection.prepare(
        // 2026-11-21：同时读取配置页用于编辑和切换的字段。
        // "SELECT c.id, c.name, c.base_url, c.model, c.active, s.connection_id IS NOT NULL,
        // c.models_json, c.generation_parameters_json, c.timeout_seconds
        // FROM ai_model_connections c LEFT JOIN ai_model_credentials s ON s.connection_id = c.id
        "SELECT c.id, c.name, c.base_url, c.model, c.active,
                c.models_json, c.generation_parameters_json, c.timeout_seconds
         FROM ai_model_connections c
         ORDER BY c.active DESC, c.id",
    ).map_err(message)?;
    // let rows = statement.query_map([], |row| Ok(ModelConnection {
    // id: row.get(0)?, name: row.get(1)?, base_url: row.get(2)?, model: row.get(3)?,
    // active: row.get(4)?, has_api_key: row.get(5)?,
    // // 2026-11-21：将模型列表与参数原样提供给设置页。
    // models: json_column(row, 6)?, generation_parameters: json_column(row, 7)?, timeout_seconds: row.get(8)?,
    // })).map_err(message)?;
    let rows = statement.query_map([], |row| {
        let id = row.get(0)?;
        let base_url: String = row.get(2)?;
        let key = read_key(&connection, id, Some(&base_url));
        Ok(ModelConnection {
            id, name: row.get(1)?, base_url, model: row.get(3)?, active: row.get(4)?,
            has_api_key: matches!(key, Ok(Some(_))), credential_error: key.err(),
            models: json_column(row, 5)?, generation_parameters: json_column(row, 6)?, timeout_seconds: row.get(7)?,
        })
    }).map_err(message)?;
    rows.collect::<rusqlite::Result<Vec<_>>>().map_err(message)
}

#[tauri::command]
pub fn save_ai_model(db: State<'_, Database>, draft: ModelDraft) -> CommandResult<()> {
    let name = draft.name.trim();
    let base_url = draft.base_url.trim();
    let api_key = draft.api_key.trim();
    // 2026-11-21：按用户输入顺序去重，若原模型移除则采用第一个可用项。
    if name.is_empty() || name.chars().count() > 100 || name.chars().any(char::is_control) {
        return Err("请填写有效的服务名称。".into());
    }
    let mut seen = HashSet::new();
    let models: Vec<&str> = draft.models.iter().map(|model| model.trim())
        .filter(|model| !model.is_empty() && seen.insert(*model)).collect();
    if models.is_empty() || models.iter().any(|model| model.chars().count() > 200 || model.chars().any(char::is_control)) {
        return Err("请至少填写一个有效的模型名称。".into());
    }
    let requested = draft.model.trim();
    let model = if models.contains(&requested) { requested } else { models[0] };
    let timeout = draft.timeout_seconds;
    if !(5..=600).contains(&timeout) {
        return Err("请求超时需为 5–600 秒。".into());
    }
    let models_json = serde_json::to_string(&models).map_err(message)?;
    let parameters = GenerationParameters::from_json(draft.generation_parameters)?;
    let parameters_json = serde_json::to_string(&parameters).map_err(message)?;
    // let parsed = Url::parse(base_url).map_err(|_| "请填写有效的 API 根地址。".to_string())?;
    // if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() || base_url.len() > 2048
    //     || !parsed.username().is_empty() || parsed.password().is_some() || parsed.query().is_some() || parsed.fragment().is_some()
    //     || base_url.chars().any(char::is_control) {
    //     return Err("API 根地址须使用 HTTP 或 HTTPS，且不能包含账户信息、查询参数或片段。".into());
    // }
    // 2026-12-10：保存模型和实际请求共用地址规则，避免将资料或密钥发到非本机明文地址。
    validate_text_endpoint(base_url)?;
    if api_key.len() > 4096 || api_key.chars().any(char::is_control) {
        return Err("API Key 格式无效。".into());
    }
    // 2026-12-19：拒绝同时提交密钥和无密钥选项。
    if draft.no_api_key && !api_key.is_empty() {
        return Err("选择无需 API Key 时请勿同时提交密钥。".into());
    }

    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    let id = if let Some(id) = draft.id {
        // 2026-12-19：在保存事务内核对完整根地址，不能依赖编辑页的缓存或仅比较主机名。
        let previous: String = transaction.query_row(
            "SELECT base_url FROM ai_model_connections WHERE id = ?1", [id], |row| row.get(0),
        ).optional().map_err(message)?.ok_or("模型连接已不存在。")?;
        if previous != base_url {
            if api_key.is_empty() && !draft.no_api_key {
                return Err("API 根地址已更改，请输入新服务的 API Key，或明确选择新服务无需 API Key。".into());
            }
            if draft.no_api_key {
                transaction.execute("DELETE FROM ai_model_credentials WHERE connection_id = ?1", [id]).map_err(message)?;
                // 2026-12-20：显式改为无密钥服务时同步解除受保护的凭据。
                transaction.execute("DELETE FROM ai_model_protected_credentials WHERE connection_id = ?1", [id]).map_err(message)?;
            }
        } else if draft.no_api_key {
            return Err("当前地址与已保存地址相同，请重新打开连接确认配置。".into());
        } else if api_key.is_empty() {
            // 2026-12-20：留空沿用前先验证可解封，失效密钥不能伪装成无密钥服务。
            read_key(&transaction, id, Some(&previous))?;
        }
        let updated = transaction.execute(
            // 2026-11-21：连接与其当前模型、高级设置在同一事务更新。
            "UPDATE ai_model_connections SET name = ?2, base_url = ?3, model = ?4,
                models_json = ?5, generation_parameters_json = ?6, timeout_seconds = ?7 WHERE id = ?1",
            params![id, name, base_url, model, models_json, parameters_json, timeout],
        ).map_err(message)?;
        if updated == 0 { return Err("模型连接已不存在。".into()); }
        id
    } else {
        transaction.execute(
            // 2026-11-21：新连接保存模型列表和默认生成参数，沿用首个连接启用逻辑。
            "INSERT INTO ai_model_connections (name, base_url, model, active, models_json, generation_parameters_json, timeout_seconds)
             VALUES (?1, ?2, ?3, NOT EXISTS (SELECT 1 FROM ai_model_connections WHERE active = 1), ?4, ?5, ?6)",
            params![name, base_url, model, models_json, parameters_json, timeout],
        ).map_err(message)?;
        transaction.last_insert_rowid()
    };
    if !api_key.is_empty() {
        // transaction.execute(
        // "INSERT INTO ai_model_credentials (connection_id, api_key) VALUES (?1, ?2)
        // ON CONFLICT(connection_id) DO UPDATE SET api_key = excluded.api_key",
        // params![id, api_key],
        // ).map_err(message)?;
        store_key(&transaction, id, base_url, api_key)?;
    }
    transaction.commit().map_err(message)
}

#[tauri::command]
pub fn select_ai_model(db: State<'_, Database>, id: i64) -> CommandResult<()> {
    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    // 2026-12-20：先核对目标凭据，失败时保留原活动连接。
    read_key(&transaction, id, None)?;
    transaction.execute("UPDATE ai_model_connections SET active = 0 WHERE active = 1 AND id <> ?1", [id]).map_err(message)?;
    let updated = transaction.execute("UPDATE ai_model_connections SET active = 1 WHERE id = ?1", [id]).map_err(message)?;
    if updated == 0 { return Err("模型连接已不存在。".into()); }
    transaction.commit().map_err(message)
}

// 2026-11-21：同一连接内切换当前模型只修改选中项，避免覆盖密钥和其他配置。
#[tauri::command]
pub fn set_ai_model_variant(db: State<'_, Database>, id: i64, model: String) -> CommandResult<()> {
    // let updated = db.lock()?.execute(
    // 2026-12-20：切换模型和调用模型使用相同的凭据判断。
    let connection = db.lock()?;
    read_key(&connection, id, None)?;
    let updated = connection.execute(
        "UPDATE ai_model_connections SET model = ?2 WHERE id = ?1
         AND EXISTS (SELECT 1 FROM json_each(ai_model_connections.models_json) WHERE value = ?2)",
        params![id, model],
    ).map_err(message)?;
    if updated == 0 { return Err("该模型已不在连接的可用列表中。".into()); }
    Ok(())
}

// 2026-12-10：HTTP 只用于回环地址，旧配置在请求发出前也按同一规则检查。
pub(crate) fn validate_text_endpoint(base_url: &str) -> CommandResult<()> {
    let url = Url::parse(base_url).map_err(|_| "请填写有效的 API 根地址。".to_string())?;
    let host = url.host_str().unwrap_or_default();
    let loopback = host.eq_ignore_ascii_case("localhost")
        || host.trim_matches(['[', ']']).parse::<std::net::IpAddr>().is_ok_and(|ip| ip.is_loopback());
    if (url.scheme() != "https" && !(url.scheme() == "http" && loopback)) || url.host_str().is_none()
        || base_url.len() > 2048 || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some() || base_url.chars().any(char::is_control) {
        return Err("远程 API 请使用 HTTPS。本机回环服务可使用 HTTP。地址中请省去账户信息、查询参数和片段。".into());
    }
    Ok(())
}

// // 2026-11-21：以一次查询取得当前配置和密钥，网络调用前释放数据库锁。
// 2026-12-20：读取配置后在同一数据库锁内按原地址解封；不将凭据带入连接列表或备份。
pub(crate) fn load_text_model(db: &Database, id: Option<i64>) -> CommandResult<TextModel> {
    let connection = db.lock()?;
    // connection.query_row(
    // "SELECT c.base_url, c.model, c.timeout_seconds, c.generation_parameters_json, s.api_key, c.id
    // FROM ai_model_connections c LEFT JOIN ai_model_credentials s ON s.connection_id = c.id
    // WHERE c.id = ?1 OR (?1 IS NULL AND c.active = 1)",
    // [id],
    // |row| Ok(TextModel {
    // base_url: row.get(0)?, model: row.get(1)?, timeout_seconds: row.get(2)?,
    // parameters: json_column(row, 3)?, api_key: row.get(4)?, connection_id: row.get(5)?,
    // }),
    // ).optional().map_err(message)?.ok_or_else(|| {
    // if id.is_some() { "模型连接已不存在。".into() } else { "请先在设置中启用一个文本模型连接。".into() }
    // })
    // }
    let mut profile = connection.query_row(
        "SELECT base_url, model, timeout_seconds, generation_parameters_json, id
         FROM ai_model_connections WHERE id = ?1 OR (?1 IS NULL AND active = 1)",
        [id],
        |row| Ok(TextModel {
            base_url: row.get(0)?, model: row.get(1)?, timeout_seconds: row.get(2)?,
            parameters: json_column(row, 3)?, api_key: None, connection_id: row.get(4)?,
        }),
    ).optional().map_err(message)?.ok_or_else(|| {
        if id.is_some() { "模型连接已不存在。" } else { "请先在设置中启用一个文本模型连接。" }
    })?;
    profile.api_key = read_key(&connection, profile.connection_id, Some(&profile.base_url))?;
    Ok(profile)
}

#[tauri::command]
pub fn delete_ai_model(db: State<'_, Database>, id: i64) -> CommandResult<()> {
    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    transaction.execute("DELETE FROM ai_model_credentials WHERE connection_id = ?1", [id]).map_err(message)?;
    // 2026-12-20：删除连接时同步删除两种本机凭据，兼容旧库回滚后的待迁移行。
    transaction.execute("DELETE FROM ai_model_protected_credentials WHERE connection_id = ?1", [id]).map_err(message)?;
    transaction.execute("DELETE FROM ai_model_connections WHERE id = ?1", [id]).map_err(message)?;
    transaction.execute(
        "UPDATE ai_model_connections SET active = 1
         WHERE id = (SELECT MIN(id) FROM ai_model_connections)
         AND NOT EXISTS (SELECT 1 FROM ai_model_connections WHERE active = 1)",
        [],
    ).map_err(message)?;
    transaction.commit().map_err(message)
}
