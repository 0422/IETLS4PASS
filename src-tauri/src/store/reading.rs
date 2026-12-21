// 2026-11-19：让草稿、提交和文章复习更新使用一致的 SQLite 事务及身份校验。
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;
use super::{key, message, read_json, CommandResult, Database};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriterRevision {
    writer_id: String,
    revision: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanChange {
    id: String,
    expected_revision: i64,
    value: Value,
}

// 2026-11-21：口语存档复用工作区 JSON 文档的事务读取。
pub(super) fn document(connection: &Connection, collection: &str, id: &str) -> CommandResult<Option<Value>> {
    let entry: Option<String> = connection.query_row(
        "SELECT document_json FROM workspace_documents WHERE collection = ?1 AND id = ?2",
        params![collection, id], |row| row.get(0),
    ).optional().map_err(message)?;
    // entry.map(read_json).transpose()
    // 2026-12-10：录音读取保留原调用接口，所需字节来自独立附件。
    entry.map(|entry| {
        let mut value = read_json(entry)?;
        super::audio::hydrate(connection, collection, id, &mut value)?;
        Ok(value)
    }).transpose()
}

// 2026-11-21：口语存档复用工作区 JSON 文档的事务写入。
pub(super) fn write_document(connection: &Connection, collection: &str, id: &str, value: &Value) -> CommandResult<()> {
    // 2026-12-10：录音的 JSON 文档只写入引用关系和评估结果。
    let mut metadata;
    let mut wav = None;
    let value = if super::audio::is_audio(collection) && value.get("wav").is_some() {
        let encoded = value["wav"].as_str().ok_or("录音格式无效。")?;
        wav = Some(super::speaking::recording_bytes(encoded)?);
        metadata = value.clone();
        if let Some(fields) = metadata.as_object_mut() { fields.remove("wav"); }
        &metadata
    } else { value };
    connection.execute(
        "INSERT INTO workspace_documents(collection, id, document_json) VALUES (?1, ?2, ?3)
         ON CONFLICT(collection, id) DO UPDATE SET document_json = excluded.document_json",
        params![collection, id, value.to_string()],
    ).map_err(message)?;
    // 2026-12-10：附件与元数据使用调用方的同一 SQLite 事务。
    if let Some(wav) = wav { super::audio::attach(connection, collection, id, &wav)?; }
    Ok(())
}

pub(super) fn stored_record(connection: &Connection, id: &Value) -> CommandResult<Option<Value>> {
    let entry: Option<String> = connection.query_row(
        "SELECT record_json FROM practice_records WHERE id = ?1", [id.as_str()], |row| row.get(0),
    ).optional().map_err(message)?;
    entry.map(read_json).transpose()
}

// 2026-12-19：发送前和写报告的事务中都核对原交卷记录，旧成绩只读，不补造题面摘要。
pub(crate) fn check_analysis_source(connection: &Connection, record_id: &str, source_hash: &str) -> CommandResult<()> {
    let record = stored_record(connection, &json!(record_id))?.ok_or("关联的阅读成绩已不存在。")?;
    if record["kind"] != "reading" || source_hash.is_empty() || record["readingSourceHash"] != source_hash
        || record["details"].as_array().is_none_or(Vec::is_empty) {
        return Err("本次交卷的阅读题面或判分无法核验，请查看历史成绩。".into());
    }
    Ok(())
}

// 2026-11-28：重复提交只能回传已通过历史来源校验的成绩。
pub(super) fn accepted_record(connection: &Connection, id: &Value) -> CommandResult<Value> {
    super::read_records(connection)?.into_iter().find(|record| record["id"] == *id)
        .ok_or_else(|| "已存成绩不属于当前支持的单练习记录。".into())
}

pub(super) fn has_writer(connection: &Connection, id: &str) -> CommandResult<bool> {
    connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM reading_draft_writers WHERE draft_id = ?1)", [id], |row| row.get(0),
    ).map_err(message)
}

// 2026-11-28：只使用当前可回放的单篇阅读成绩及其复习资料。
pub(super) fn has_replay_source(connection: &Connection, id: &Value) -> CommandResult<bool> {
    Ok(super::read_records(connection)?.iter().any(|record| record["kind"] == "reading" && record["id"] == *id))
}

// pub(super) fn remove_replay_data(connection: &Connection, id: &str) -> CommandResult<()> {
// connection.execute(
// "DELETE FROM workspace_documents WHERE (collection = 'annotations' AND id = ?1)
// OR (collection = 'review-plans' AND json_extract(document_json, '$.recordId') = ?1)", [id],
// ).map_err(message)?;
// Ok(())
// }
// 2026-12-20：批删已退役，停用仅该命令使用的关联回放删除逻辑。
// 2026-12-20：旧批删不再受理回放删除。

pub(super) fn remove_writer(connection: &Connection, id: &str) -> CommandResult<()> {
    connection.execute("DELETE FROM reading_draft_writers WHERE draft_id = ?1", [id]).map_err(message)?;
    Ok(())
}

// 2026-11-28：继续按 30 天清理可续做的单篇草稿。
pub(super) fn prune_stale_drafts(connection: &Connection) -> CommandResult<()> {
    // 2026-11-28：旧数据库中的归档由清理边界处理，过期维护只删除正常草稿。
    let mut query = connection.prepare(
        "SELECT id, document_json FROM workspace_documents WHERE collection = 'drafts'
         AND julianday(json_extract(document_json, '$.updatedAt')) <= julianday('now', '-30 days')",
    ).map_err(message)?;
    let stale = query.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(message)?.collect::<Result<Vec<_>, _>>().map_err(message)?;
    for (id, raw) in stale {
        if !super::legacy::retired_draft(&id, &read_json(raw)?) {
            connection.execute("DELETE FROM workspace_documents WHERE collection = 'drafts' AND id = ?1", [&id])
                .map_err(message)?;
        }
    }
    connection.execute(
        "DELETE FROM reading_draft_writers WHERE NOT EXISTS
         (SELECT 1 FROM workspace_documents WHERE collection = 'drafts' AND id = draft_id)", [],
    ).map_err(message)?;
    Ok(())
}

fn writer_state(connection: &Connection, id: &str, writer_id: &str) -> CommandResult<(String, i64)> {
    connection.query_row(
        "SELECT attempt_id, revision FROM reading_draft_writers WHERE draft_id = ?1 AND writer_id = ?2",
        params![id, writer_id], |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional().map_err(message)?.ok_or_else(|| "草稿已由其他页面打开或结束，请重新打开本篇。".into())
}

fn same_attempt(a: &Value, b: &Value) -> bool {
    ["id", "examId", "bankId"].iter().all(|field| a[*field] == b[*field])
}

pub(super) fn check_frozen_draft(
    connection: &Connection, id: &str, record: &Value, writer: Option<&WriterRevision>,
) -> CommandResult<()> {
    let Some(writer) = writer else {
        return if has_writer(connection, id)? { Err("读取最新草稿后再提交。".into()) } else { Ok(()) };
    };
    let (attempt, revision) = writer_state(connection, id, &writer.writer_id)?;
    if record["id"] != attempt || revision != writer.revision
        || document(connection, "drafts", id)?.is_none_or(|value| value["pendingResult"] != *record) {
        return Err("冻结的草稿与提交不匹配，请重试。".into());
    }
    Ok(())
}

#[tauri::command]
pub fn open_reading_draft(
    db: State<'_, Database>, id: String, writer_id: String, seed: Value,
) -> CommandResult<Value> {
    key(&id)?;
    key(&writer_id)?;
    // 2026-11-19：来源标识需要在接管草稿并移动新草稿值后继续使用。
    let exam = seed["examId"].as_str().ok_or_else(|| "缺少题目标识".to_string())?.to_owned();
    let bank = seed["bankId"].as_str().ok_or_else(|| "缺少题库标识".to_string())?.to_owned();
    if id != format!("{bank}:{exam}") || super::legacy::retired_draft(&id, &seed) {
        return Err("草稿题目标识不一致".into());
    }
    let mut db = db.lock()?;
    let tx = db.transaction().map_err(message)?;
    prune_stale_drafts(&tx)?;
    let draft = document(&tx, "drafts", &id)?;
    let recovered = draft.is_some();
    let draft = draft.unwrap_or(seed);
    let attempt = draft["id"].as_str().ok_or_else(|| "草稿缺少练习标识".to_string())?;
    key(attempt)?;
    if super::legacy::retired_draft(&id, &draft) || draft["examId"].as_str() != Some(exam.as_str()) || draft["bankId"].as_str() != Some(bank.as_str())
        || stored_record(&tx, &draft["id"])?.is_some() {
        return Err("草稿身份与当前题目不匹配。".into());
    }
    write_document(&tx, "drafts", &id, &draft)?;
    tx.execute(
        "INSERT INTO reading_draft_writers(draft_id, attempt_id, writer_id, revision) VALUES (?1, ?2, ?3, 0)
         ON CONFLICT(draft_id) DO UPDATE SET attempt_id = excluded.attempt_id, writer_id = excluded.writer_id, revision = 0",
        params![id, attempt, writer_id],
    ).map_err(message)?;
    tx.commit().map_err(message)?;
    Ok(json!({ "draft": draft, "recovered": recovered }))
}

#[tauri::command]
pub fn save_reading_draft(
    db: State<'_, Database>, id: String, writer: WriterRevision, draft: Value,
) -> CommandResult<()> {
    let mut db = db.lock()?;
    let tx = db.transaction().map_err(message)?;
    let (attempt, revision) = writer_state(&tx, &id, &writer.writer_id)?;
    let previous = document(&tx, "drafts", &id)?.ok_or_else(|| "草稿不存在".to_string())?;
    if draft["id"] != attempt || !same_attempt(&previous, &draft) || super::legacy::retired_draft(&id, &draft) {
        return Err("草稿身份已变化。".into());
    }
    if writer.revision < revision || (writer.revision == revision && draft != previous) {
        return Err("草稿版本已过期，请重新打开本篇。".into());
    }
    if writer.revision > revision {
        write_document(&tx, "drafts", &id, &draft)?;
        tx.execute("UPDATE reading_draft_writers SET revision = ?1 WHERE draft_id = ?2", params![writer.revision, id])
            .map_err(message)?;
    }
    tx.commit().map_err(message)
}

pub(super) fn apply_plan(connection: &Connection, change: PlanChange, record: Option<&Value>) -> CommandResult<()> {
    key(&change.id)?;
    let mut existing = document(connection, "review-plans", &change.id)?;
    if let Some(plan) = &existing {
        if !has_replay_source(connection, &plan["recordId"])? { existing = None; }
    }
    let attempt_id = &change.value["lastReviewAttemptId"];
    if !attempt_id.as_str().is_some_and(|id| !id.is_empty()) {
        return Err("复习反馈缺少标识。".into());
    }
    if let Some(plan) = &existing {
        if plan["appliedReviewAttemptIds"].as_array().is_some_and(|attempts| attempts.contains(attempt_id)) {
            // 2026-12-21：同一个到期版本重复提交时，只有内容完全一致才属于幂等重试。
            if record.is_none() && plan != &change.value { return Err("这次到期复测已提交，请查看最新计划。".into()); }
            return Ok(());
        }
    }
    let revision = existing.as_ref().and_then(|value| value["revision"].as_i64()).unwrap_or(0);
    let next_revision = revision.checked_add(1).ok_or_else(|| "复习计划版本溢出。".to_string())?;
    if revision != change.expected_revision || change.value["revision"].as_i64() != Some(next_revision) {
        return Err("复习计划已更新，请重新读取后再提交。".into());
    }
    let expected = record.or(existing.as_ref()).ok_or_else(|| "复习计划不存在。".to_string())?;
    if ["examId", "bankId"].iter().any(|field| expected[*field] != change.value[*field])
        || change.value["recordId"] != expected[if record.is_some() { "id" } else { "recordId" }] {
        return Err("复习计划与原题记录不匹配。".into());
    }
    let plan_key = json!([expected["bankId"], expected["examId"]]).to_string();
    if plan_key != change.id { return Err("复习计划索引与原题不匹配。".into()); }
    // 2026-12-21：仅到期的独立复测可以推进计划。正式交卷保持原事务与冻结作答检查。
    if record.is_none() {
        let source = stored_record(connection, &expected["recordId"])?.ok_or("复测原作答不存在。")?;
        validate_retest(expected, &source, &change.value, time::OffsetDateTime::now_utc())?;
    }
    write_document(connection, "review-plans", &change.id, &change.value)
}

// 2026-12-21：同一版本的计划按原作答和真实题号复核一次，不读取或改写外部题库。
fn validate_retest(plan: &Value, source: &Value, next: &Value, now: time::OffsetDateTime) -> CommandResult<()> {
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};
    let due = OffsetDateTime::parse(plan["nextReview"].as_str().unwrap_or_default(), &Rfc3339)
        .map_err(|_| "原复习日期不可用。")?;
    if due > now { return Err("尚未到期，不能延长复习间隔。".into()); }
    let check = &next["lastRetest"];
    let rows = source["details"].as_array().ok_or("原作答缺少判分明细。")?;
    let ids = check["questionIds"].as_array().ok_or("复测缺少题号。")?;
    let id = format!("retest:{}:{}", plan["revision"], plan["recordId"].as_str().unwrap_or_default());
    if source["kind"] != "reading" || source["id"] != plan["recordId"] || check["recordId"] != source["id"]
        || next["lastReviewAttemptId"].as_str() != Some(id.as_str()) || ids.is_empty() || ids.len() > rows.len()
        || !next["appliedReviewAttemptIds"].as_array().is_some_and(|items| items.contains(&next["lastReviewAttemptId"])) {
        return Err("复测与到期作答不匹配。".into());
    }
    let mut possible = 0u64;
    for (index, question) in ids.iter().enumerate() {
        if !question.is_string() || ids[..index].contains(question) { return Err("复测题号无效。".into()); }
        let value = rows.iter().find(|row| &row["questionId"] == question)
            .and_then(|row| row["possible"].as_u64()).ok_or("原作答不存在该复测题。")?;
        possible = possible.checked_add(value).ok_or("复测分值溢出。")?;
    }
    if possible == 0 || check["possible"].as_u64() != Some(possible) || check["points"].as_u64().is_none_or(|n| n > possible)
        || (check["points"] != check["possible"] && (next["lastQuality"] != "hard" || next["interval"] != 1))
        || rows.iter().any(|row| row["points"] != row["possible"] && !ids.contains(&row["questionId"])) {
        return Err("复测缺少原错题或分值不一致。".into());
    }
    Ok(())
}

#[tauri::command]
// 2026-12-21：到期计划与逐题结果原子保存，防止日期已推进但本次复测未保存。
// pub fn apply_review_feedback(db: State<'_, Database>, change: PlanChange) -> CommandResult<()> {
pub fn apply_review_feedback(db: State<'_, Database>, change: PlanChange, follow_up: super::Document,
    generation: String, expected_created_at: Option<String>) -> CommandResult<()> {
    let mut db = db.lock()?;
    let tx = db.transaction().map_err(message)?;
    super::require_generation(&tx, &generation)?;
    let check = &change.value["lastRetest"];
    let ids = check["questionIds"].as_array().ok_or("缺少独立复测题号。")?;
    let items = follow_up.value["items"].as_array().ok_or("缺少独立复测结果。")?;
    if change.value["recordId"] != follow_up.id || !super::valid_followup(&follow_up) {
        return Err("原练习与复测不一致。".into());
    }
    let mut points = 0u64;
    for id in ids {
        let item = items.iter().find(|item| &item["questionId"] == id
            && item["last"]["at"] == follow_up.value["createdAt"]).ok_or("逐题复测结果缺失。")?;
        points = points.checked_add(item["last"]["points"].as_u64().ok_or("复测分值无效。")?).ok_or("分值溢出。")?;
    }
    if check["points"].as_u64() != Some(points) { return Err("复测总分与逐题结果不一致。".into()); }
    apply_plan(&tx, change, None)?;
    super::save_followup(&tx, &follow_up, expected_created_at.as_deref())?;
    tx.commit().map_err(message)
}
