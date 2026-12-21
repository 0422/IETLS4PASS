// 2026-11-19：听力每个 Section 独立保存草稿，提交与清理在同一事务中完成。
use super::{add_record, key, message, read_json, reading::stored_record, CommandResult, Database};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::Deserialize;
use serde_json::Value;
use tauri::State;

#[derive(Deserialize)]
pub struct DraftRevision { id: String, revision: u64 }

fn current_draft(connection: &Connection, id: &str) -> CommandResult<Option<Value>> {
    let raw: Option<String> = connection.query_row(
        "SELECT document_json FROM workspace_documents WHERE collection = 'listening-drafts' AND id = ?1",
        [id], |row| row.get(0),
    ).optional().map_err(message)?;
    raw.map(read_json).transpose()
}

fn matching(current: &Value, expected: &DraftRevision) -> bool {
    current["id"].as_str() == Some(expected.id.as_str()) && current["revision"].as_u64() == Some(expected.revision)
}

// 2026-11-28：听力草稿和单独保存的高亮使用同一选区校验。
pub(super) fn valid_highlights(value: &Value) -> bool {
    value.as_array().is_some_and(|highlights| highlights.iter().all(|highlight| {
        let range = highlight["start"].as_u64().zip(highlight["end"].as_u64());
        highlight["blockId"].as_str().is_some_and(|id| !id.is_empty())
            && range.is_some_and(|(start, end)| start < end)
            && highlight["text"].as_str().is_some_and(|text| !text.is_empty())
            && highlight.get("learning").is_none_or(|mark| mark["source"].as_str().is_some_and(|source|
                crate::ai_teacher::listening::valid_mark(mark,source,highlight)))
    }))
}

// 2026-12-21：单遍和自由练习使用同一草稿，不能把已拖动或已播放结束的记录重新声明为首次。
fn valid_playback(value: &Value) -> bool {
    matches!(value["mode"].as_str(), Some("free" | "single"))
        && ["played", "finished", "paused", "adjusted", "manual", "resumed"].iter().all(|k| value[*k].is_boolean())
        && (value["played"] == true || (value["finished"] == false && value["paused"] == false))
        && (value["mode"] != "single" || value["adjusted"] == false)
}

fn compatible_playback(before: &Value, after: &Value) -> bool {
    if before.is_null() { return after.is_null() || after["mode"] == "free"; }
    !after.is_null()
        && ["played", "paused", "adjusted", "manual", "resumed"].iter().all(|k| before[*k] != true || after[*k] == true)
        && (after["mode"] == "free" || (before["mode"] == "single"
            && (before["finished"] != true || after["finished"] == true)))
}

pub(super) fn valid_draft(value: &Value) -> bool {
    ["id", "examId", "bankId", "startedAt"].iter().all(|field| value[*field].as_str().is_some_and(|text| !text.is_empty()))
        && value["revision"].as_u64().is_some_and(|revision| revision > 0)
        && value["elapsedMs"].as_u64().is_some()
        && value["position"].as_f64().is_some_and(|position| position >= 0.0)
        // 2026-11-23：旧草稿可省略题面高亮，存在时校验标题块标识、选区和文字。
        && value.get("questionHighlights").map_or(true, valid_highlights)
        && value.get("listeningSourceHash").is_none_or(|hash| hash.as_str().is_some_and(crate::ai_teacher::listening::valid_digest))
        // 2026-12-21：历史草稿仍可打开，新增练习条件按字段核对。
        && value.get("playback").is_none_or(valid_playback)
        && value["answers"].is_object()
}

#[tauri::command]
pub fn save_listening_draft(db: State<'_, Database>, draft_id: String, draft: Value, expected: Option<DraftRevision>) -> CommandResult<Value> {
    key(&draft_id)?;
    // 2026-11-28：单节写入与备份恢复使用同一旧草稿拦截条件。
    if !valid_draft(&draft) || super::legacy::retired_draft(&draft_id, &draft) { return Err("听力草稿结构无效".into()); }
    key(draft["id"].as_str().unwrap_or_default())?;
    let mut connection = db.lock()?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    let current = current_draft(&transaction, &draft_id)?;
    // 2026-12-21：续做只允许单遍转自由，不允许抹掉已发生的播放行为。
    if current.as_ref().is_some_and(|previous| previous["id"] == draft["id"]
        && !compatible_playback(&previous["playback"], &draft["playback"])) {
        return Err("本节练习方式或播放进度已改变，请重新打开草稿。".into());
    }
    // 2026-11-28：同一次草稿可丢失版本证明，不能换成另一个版本后仍标为原题。
    if current.as_ref().is_some_and(|previous| previous["id"] == draft["id"]
        && !draft["listeningSourceHash"].is_null() && previous["listeningSourceHash"] != draft["listeningSourceHash"]) {
        return Err("听力题源版本与草稿不符".into());
    }
    if current.as_ref() == Some(&draft) { return Ok(draft); }
    let revision = match (current.as_ref(), expected) {
        (None, None) => 1,
        (Some(current), Some(expected)) if matching(current, &expected) => expected.revision.saturating_add(1),
        _ => return Err("听力草稿已在其他页面更新，请返回列表重新继续做题".into()),
    };
    if draft["revision"].as_u64() != Some(revision) || stored_record(&transaction, &draft["id"])?.is_some() {
        return Err("听力草稿已变化或本次练习已提交".into());
    }
    transaction.execute(
        "INSERT INTO workspace_documents(collection, id, document_json) VALUES ('listening-drafts', ?1, ?2)
         ON CONFLICT(collection, id) DO UPDATE SET document_json = excluded.document_json",
        params![draft_id, draft.to_string()],
    ).map_err(message)?;
    transaction.commit().map_err(message)?;
    Ok(draft)
}

#[tauri::command]
pub fn commit_listening_section(db: State<'_, Database>, draft_id: String, mut record: Value, expected: DraftRevision) -> CommandResult<Value> {
    key(&draft_id)?;
    key(&expected.id)?;
    if record["kind"] != "listening" || record["possible"].as_u64() != Some(10)
        || !record["points"].as_u64().is_some_and(|points| points <= 10)
        || !record["details"].as_array().is_some_and(|details| details.len() == 10)
        || record["id"].as_str() != Some(expected.id.as_str())
    { return Err("听力 Section 成绩必须包含 10 道题".into()); }
    let mut connection = db.lock()?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    if stored_record(&transaction, &record["id"])?.is_some() {
        return super::reading::accepted_record(&transaction, &record["id"]);
    }
    let draft = current_draft(&transaction, &draft_id)?.ok_or_else(|| "听力草稿已结束，请返回列表".to_string())?;
    // 2026-12-21：成绩必须沿用最后一次已被数据库接受的练习条件。
    if draft["playback"] != record["raw"]["playback"] {
        return Err("交卷的听音条件与已保存草稿不一致，请重新打开。".into());
    }
    if super::legacy::retired_draft(&draft_id, &draft) || !matching(&draft, &expected) || draft["bankId"] != record["bankId"] || draft["examId"] != record["examId"]
        || draft["answers"] != record["answers"] {
        return Err("听力草稿已更新，请返回列表重新继续做题".into());
    }
    // 2026-11-28：题源见证来自冻结的草稿，评分和作答仍走原有事务。
    if let Some(fields) = record.as_object_mut() {
        fields.remove("listeningSourceHash");
        fields.remove("questionHighlights");
        if let Some(highlights)=draft.get("questionHighlights") {
            fields.insert("questionHighlights".into(),highlights.clone());
        }
        if let Some(hash) = draft["listeningSourceHash"].as_str().filter(|hash| crate::ai_teacher::listening::valid_digest(hash)) {
            fields.insert("listeningSourceHash".into(), Value::String(hash.into()));
        }
    }
    add_record(&transaction, &record)?;
    transaction.execute("DELETE FROM workspace_documents WHERE collection = 'listening-drafts' AND id = ?1", [draft_id]).map_err(message)?;
    transaction.commit().map_err(message)?;
    Ok(record)
}
