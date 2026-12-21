// 2026-11-19：校验、预览与事务恢复共用同一份数据模型，覆盖前生成可回退快照。
use super::{add_record, collection, key, message, read_documents, read_records,
    CommandResult, Database, Document, EvidenceBlobBackup, ModelConnectionBackup, TeacherAttemptBackup,
    TeacherBackup, WorkspaceBackup};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use rusqlite::{params, Connection, OptionalExtension, ToSql, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
// 2026-12-20：预览与执行共用同一份按来源筛选的恢复数据，先验原包再统计并发冲突。
use std::collections::HashSet;
use std::collections::{HashMap, BTreeMap};
use tauri::State;
// 2026-12-10：桌面备份使用原生文件选择和 Rust 缓冲读写，避免在 WebView 反复复制大文件。
use std::{fs::{self, File, OpenOptions}, io::{BufRead, BufReader, BufWriter, Write}, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

// 2026-12-10：助手历史按完整会话进行快照、校验及恢复。
pub(super) mod assistant;

const FORMAT: &str = "ietls4pass-backup-v1";

fn hash(value: &Value) -> String {
    fn feed(hash: &mut Sha256, value: &Value) {
        match value {
            Value::Array(items) => {
                hash.update(b"[");
                for item in items { feed(hash, item); }
                hash.update(b"]");
            }
            Value::Object(fields) => {
                hash.update(b"{");
                let mut keys = fields.keys().collect::<Vec<_>>();
                keys.sort_unstable();
                for key in keys {
                    hash.update(json!(key).to_string().as_bytes());
                    feed(hash, &fields[key]);
                }
                hash.update(b"}");
            }
            Value::Number(number) => {
                // 用浏览器 JSON 同样可表达的数值，统一整数写法和小数写法。
                let number = number.as_f64().unwrap_or_default();
                let number = if number == 0.0 { 0.0 } else { number };
                hash.update(b"#");
                hash.update(number.to_bits().to_be_bytes());
            }
            _ => hash.update(value.to_string().as_bytes()),
        }
    }
    let mut hash = Sha256::new();
    feed(&mut hash, value);
    format!("sha256-{:x}", hash.finalize())
}

// 2026-12-02：校验值仍只覆盖成绩和工作区文档，旧备份可以继续验签；教师和模型单独参与恢复预览令牌。
fn content_hash(backup: &WorkspaceBackup) -> String {
    // hash(&json!([backup.format, backup.records, backup.documents]))
    // 2026-12-10：旧版计算方式保留，新版校验覆盖全部数据段。
    if backup.checksum_version == Some(2) {
        // hash(&json!([backup.format, 2, backup.records, backup.documents, backup.teacher, backup.models, backup.assistant]))
        // 2026-12-10：完整校验也覆盖可移机的题库标识。
        hash(&json!([backup.format, 2, backup.records, backup.documents, backup.teacher, backup.models, backup.assistant, backup.bank_sources]))
    } else {
        hash(&json!([backup.format, backup.records, backup.documents]))
    }
}

fn has_table(connection: &Connection, name: &str) -> CommandResult<bool> {
    connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
        [name], |row| row.get(0),
    ).map_err(message)
}

fn json_row(connection: &Connection, sql: &str, params: &[&dyn ToSql]) -> CommandResult<Option<Value>> {
    let mut statement = connection.prepare(sql).map_err(message)?;
    let text: Option<String> = statement.query_row(params, |row| row.get(0)).optional().map_err(message)?;
    text.map(|text| serde_json::from_str(&text).map_err(message)).transpose()
}

fn json_rows(connection: &Connection, sql: &str, params: &[&dyn ToSql]) -> CommandResult<Vec<Value>> {
    let mut statement = connection.prepare(sql).map_err(message)?;
    let rows = statement.query_map(params, |row| row.get::<_, String>(0)).map_err(message)?;
    let mut values = Vec::new();
    for row in rows {
        values.push(serde_json::from_str(&row.map_err(message)?).map_err(message)?);
    }
    Ok(values)
}

// 2026-12-02：教师数据按表投影成 JSON，任务只导出已结束的状态，避免恢复出失效的租约。
const ATTEMPT_SQL: &str = "SELECT json_object(
    'attemptId', attempt_id, 'subject', subject, 'nativeStore', native_store, 'nativeId', native_id,
    'nativeDigest', native_digest, 'adapterVersion', adapter_version, 'questionKey', question_key,
    'captureSourceVersion', capture_source_version, 'completedAtMs', completed_at_ms,
    'completionBasis', completion_basis, 'summaryJson', summary_json, 'indexedAtMs', indexed_at_ms,
    'nextAnalysisVersion', next_analysis_version)
    FROM learning_attempts WHERE attempt_id = ?1";
const SNAPSHOTS_SQL: &str = "SELECT json_object(
    'snapshotId', snapshot_id, 'attemptId', attempt_id, 'manifestHash', manifest_hash,
    'nativeDigest', native_digest, 'sourceVersion', source_version, 'quality', quality,
    'manifestJson', manifest_json, 'createdAtMs', created_at_ms)
    FROM learning_evidence_snapshots WHERE attempt_id = ?1 ORDER BY created_at_ms, snapshot_id";
const ITEMS_SQL: &str = "SELECT json_object(
    'snapshotId', item.snapshot_id, 'evidenceId', item.evidence_id, 'kind', item.kind,
    'storage', item.storage, 'contentHash', item.content_hash, 'blobHash', item.blob_hash,
    'locatorJson', item.locator_json, 'policy', item.policy)
    FROM learning_evidence_items item
    JOIN learning_evidence_snapshots snapshot ON snapshot.snapshot_id = item.snapshot_id
    WHERE snapshot.attempt_id = ?1 ORDER BY item.snapshot_id, item.evidence_id";
const JOBS_SQL: &str = "SELECT json_object(
    'jobId', job_id, 'attemptId', attempt_id, 'snapshotId', snapshot_id, 'versionNo', version_no,
    'requestId', request_id, 'requestDigest', request_digest, 'inputHash', input_hash, 'mode', mode,
    'state', state, 'phase', phase, 'dispatchState', dispatch_state, 'runCount', run_count,
    'remoteCount', remote_count, 'leaseToken', lease_token, 'leaseUntilMs', lease_until_ms,
    'nextRunAtMs', next_run_at_ms, 'revision', revision, 'errorCode', error_code,
    'requestJson', request_json, 'telemetryJson', telemetry_json,
    'createdAtMs', created_at_ms, 'updatedAtMs', updated_at_ms)
    FROM ai_analysis_jobs WHERE attempt_id = ?1
      AND state IN ('succeeded', 'failed', 'canceled', 'interrupted')
    ORDER BY version_no, job_id";
const REPORTS_SQL: &str = "SELECT json_object(
    'reportId', report_id, 'jobId', job_id, 'attemptId', attempt_id, 'snapshotId', snapshot_id,
    'versionNo', version_no, 'schemaVersion', schema_version, 'taxonomyVersion', taxonomy_version,
    'reportHash', report_hash, 'reportJson', report_json, 'createdAtMs', created_at_ms)
    FROM ai_session_reports WHERE attempt_id = ?1 ORDER BY version_no, report_id";
const OBSERVATIONS_SQL: &str = "SELECT json_object(
    'observationId', observation_id, 'reportId', report_id, 'attemptId', attempt_id,
    'taxonomyCode', taxonomy_code, 'questionId', question_id, 'findingId', finding_id,
    'reliability', reliability, 'evidenceIdsJson', evidence_ids_json)
    FROM ai_weakness_observations WHERE attempt_id = ?1 ORDER BY observation_id";

fn read_blobs(connection: &Connection) -> CommandResult<Vec<EvidenceBlobBackup>> {
    if !has_table(connection, "learning_evidence_blobs")? { return Ok(Vec::new()); }
    let mut statement = connection.prepare(
        "SELECT content_hash, byte_length, data, created_at_ms FROM learning_evidence_blobs
         WHERE content_hash IN
           (SELECT DISTINCT blob_hash FROM learning_evidence_items WHERE blob_hash IS NOT NULL)
         ORDER BY content_hash",
    ).map_err(message)?;
    let rows = statement.query_map([], |row| Ok((
        row.get::<_, String>(0)?, row.get::<_, i64>(1)?, row.get::<_, Vec<u8>>(2)?, row.get::<_, i64>(3)?,
    ))).map_err(message)?;
    let mut blobs = Vec::new();
    for row in rows {
        let (content_hash, byte_length, data, created_at_ms) = row.map_err(message)?;
        blobs.push(EvidenceBlobBackup {
            content_hash, byte_length: byte_length.max(0) as u64,
            data: STANDARD.encode(data), created_at_ms,
        });
    }
    Ok(blobs)
}

fn read_teacher(connection: &Connection) -> CommandResult<TeacherBackup> {
    if !has_table(connection, "learning_attempts")? { return Ok(TeacherBackup::default()); }
    let mut attempt_ids = Vec::new();
    {
        let mut statement = connection.prepare(
            "SELECT attempt_id FROM learning_attempts ORDER BY indexed_at_ms, attempt_id",
        ).map_err(message)?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0)).map_err(message)?;
        for row in rows { attempt_ids.push(row.map_err(message)?); }
    }
    let mut attempts = Vec::new();
    for attempt_id in attempt_ids {
        let Some(attempt) = json_row(connection, ATTEMPT_SQL, &[&attempt_id])? else { continue };
        attempts.push(TeacherAttemptBackup {
            attempt,
            snapshots: json_rows(connection, SNAPSHOTS_SQL, &[&attempt_id])?,
            items: json_rows(connection, ITEMS_SQL, &[&attempt_id])?,
            jobs: json_rows(connection, JOBS_SQL, &[&attempt_id])?,
            reports: json_rows(connection, REPORTS_SQL, &[&attempt_id])?,
            observations: json_rows(connection, OBSERVATIONS_SQL, &[&attempt_id])?,
        });
    }
    Ok(TeacherBackup { attempts, blobs: read_blobs(connection)? })
}

fn read_models(connection: &Connection) -> CommandResult<Vec<ModelConnectionBackup>> {
    if !has_table(connection, "ai_model_connections")? { return Ok(Vec::new()); }
    let mut statement = connection.prepare(
        "SELECT name, base_url, model, models_json, generation_parameters_json, timeout_seconds, active
         FROM ai_model_connections ORDER BY id",
    ).map_err(message)?;
    let rows = statement.query_map([], |row| Ok((
        row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?,
        row.get::<_, Option<String>>(3)?, row.get::<_, Option<String>>(4)?,
        row.get::<_, i64>(5)?, row.get::<_, i64>(6)?,
    ))).map_err(message)?;
    let mut models = Vec::new();
    for row in rows {
        let (name, base_url, model, models_json, parameters_json, timeout_seconds, active) = row.map_err(message)?;
        models.push(ModelConnectionBackup {
            name, base_url, model,
            models: models_json.as_deref().map(serde_json::from_str::<Value>)
                .transpose().map_err(message)?.unwrap_or_else(|| Value::Array(Vec::new())),
            generation_parameters: parameters_json.as_deref().map(serde_json::from_str::<Value>)
                .transpose().map_err(message)?.unwrap_or_else(|| Value::Object(Default::default())),
            timeout_seconds: timeout_seconds.max(5) as u32,
            active: active != 0,
        });
    }
    Ok(models)
}

pub(super) fn snapshot(connection: &Connection) -> CommandResult<WorkspaceBackup> {
    let mut backup = WorkspaceBackup {
        format: FORMAT.into(), records: read_records(connection)?,
        documents: read_documents(connection, None)?,
        teacher: read_teacher(connection)?,
        models: read_models(connection)?,
        // 2026-12-10：导出助手会话及目录，并校验全部数据段。
        assistant: Some(assistant::snapshot(connection)?),
        // 2026-12-10：只备份题库逻辑标识，本机路径留在目录绑定中。
        bank_sources: if has_table(connection, "bank_folders")? { super::bank::backup_sources(connection)? } else { Vec::new() },
        checksum_version: Some(2),
        checksum: None,
    };
    backup.checksum = Some(content_hash(&backup));
    Ok(backup)
}

fn required_key(value: &Value) -> CommandResult<&str> {
    let value = value.as_str().ok_or_else(|| "备份缺少数据标识".to_string())?;
    key(value)?;
    Ok(value)
}

fn validate_record(record: &Value) -> CommandResult<&str> {
    let id = required_key(&record["id"])?;
    let kind = record["kind"].as_str().unwrap_or_default();
    if !matches!(kind, "reading" | "listening") || !record["title"].is_string() || !record["submittedAt"].is_string()
    {
        return Err("备份中有无效的成绩记录".into());
    }
    for field in ["answers", "annotations", "readingTiming"] {
        if !record[field].is_null() && !record[field].is_object() { return Err("备份中的作答详情结构无效".into()); }
    }
    if !record["details"].is_null() && !record["details"].is_array() {
        return Err("备份中的逐题结果结构无效".into());
    }
    Ok(id)
}

fn validate_document(document: &Document) -> CommandResult<()> {
    collection(&document.collection)?;
    // key(&document.id)?;
    // 2026-12-10：备份恢复接受已带题库前缀的写作草稿键。
    super::document_key(&document.collection, &document.id)?;
    let value = &document.value;
    let valid = match document.collection.as_str() {
        "drafts" => value["answers"].is_object() && value["id"].is_string()
            && value["examId"].is_string() && value["bankId"].is_string(),
        // 2026-11-19：移机备份时同时校验听力草稿。
        "listening-drafts" => super::listening::valid_draft(value),
        // 2026-11-21：恢复备份时验证口语会话及文档标识。
        "speaking-sessions" => super::speaking::valid_session(value) && value["id"].as_str() == Some(document.id.as_str()),
        // 2026-11-23：恢复备份时核对正式作文的正文和题目标识。
        "writing-submissions" => super::valid_writing_submission(document),
        // 2026-12-01：写作草稿和 AI 批改同样按字段校验后恢复。
        "writing-drafts" => super::valid_writing_draft(document),
        "writing-analyses" => super::valid_writing_analysis(document),
        // 2026-12-03：恢复时保留写作高亮的文本范围与出处。
        "writing-highlights" => super::valid_writing_highlights(value),
        // 2026-12-02：写作诊断的汇总报告随工作区备份迁移。
        "writing-diagnoses" => super::valid_writing_diagnosis(document),
        // 2026-12-16：沿用保存时的来源数和报告标识校验。
        "reading-analyses" | "study-summaries" => super::valid_study_report(document),
        // 2026-12-21：备份校验与实时写入使用同一份复测契约。
        "practice-followups" => super::valid_followup(document),
        // 2026-12-03：备份和恢复校验打字记录中的题目快照和当前进度。
        name if super::typing::is_collection(name) => super::typing::valid_document(document),
        // 2026-11-21：恢复口语录音时校验附件格式。
        super::speaking::AUDIO_COLLECTION => super::speaking::valid_audio(value),
        // 2026-12-03：核对发音录音和作答资料后再允许备份恢复。
        super::pronunciation::AUDIO => value["wav"].as_str().is_some_and(|wav| super::speaking::recording_bytes(wav).is_ok()),
        super::pronunciation::ATTEMPTS => value["id"].as_str() == Some(document.id.as_str())
            && value["exerciseId"].as_str().is_some_and(|id| key(id).is_ok()) && value["createdAt"].is_string()
            && (value["audioId"].is_null() || value["audioId"].as_str().is_some_and(|id| key(id).is_ok())),
        // 2026-11-29：恢复备份时核对口语分析结果与文档标识。
        "speaking-analyses" => super::speaking::valid_analysis(value) && value["id"].as_str() == Some(document.id.as_str()),
        // 2026-11-28：题面和精听高亮按文字范围数组保存。
        "listening-highlights" => super::listening::valid_highlights(value),
        "banks" => value["title"].is_string() && value["assets"].is_object(),
        "settings" => true,
        _ => value.is_object(),
    };
    if !valid { return Err(format!("备份中的 {} 资料结构无效", document.collection)); }
    Ok(())
}

fn json_text(value: &Value) -> bool {
    value.as_str().is_some_and(|text| serde_json::from_str::<Value>(text).is_ok())
}

// 2026-12-02：教师备份按尝试校验关联关系，恢复前就能给出明确错误。
fn validate_teacher(teacher: &TeacherBackup) -> CommandResult<()> {
    if teacher.is_empty() { return Ok(()); }
    let mut blobs = HashSet::new();
    for blob in &teacher.blobs {
        if blob.content_hash.len() != 64 || !blob.content_hash.chars().all(|ch| ch.is_ascii_hexdigit()) {
            return Err("备份中的教师证据标识无效".into());
        }
        if blob.byte_length > 1_048_576 { return Err("备份中的教师证据超过大小上限".into()); }
        let bytes = STANDARD.decode(&blob.data).map_err(|_| "备份中的教师证据不是有效编码".to_string())?;
        if bytes.len() as u64 != blob.byte_length { return Err("备份中的教师证据长度不符".into()); }
        if !blobs.insert(blob.content_hash.as_str()) { return Err("备份中有重复的教师证据".into()); }
    }
    let mut attempts = HashSet::new();
    for bundle in &teacher.attempts {
        let attempt = &bundle.attempt;
        let attempt_id = required_key(&attempt["attemptId"])?;
        if !attempts.insert(attempt_id) { return Err("备份中有重复的教师尝试".into()); }
        if !matches!(attempt["subject"].as_str(), Some("listening" | "reading" | "speaking" | "writing"))
            || !attempt["nativeStore"].is_string() || !attempt["nativeId"].is_string()
            || !attempt["nativeDigest"].is_string() || !attempt["adapterVersion"].is_string()
            || !json_text(&attempt["summaryJson"]) || attempt["indexedAtMs"].as_i64().is_none()
            || attempt["nextAnalysisVersion"].as_i64().is_none() {
            return Err("备份中的教师尝试结构无效".into());
        }
        let mut snapshots = HashSet::new();
        for snapshot in &bundle.snapshots {
            let snapshot_id = required_key(&snapshot["snapshotId"])?;
            if snapshot["attemptId"].as_str() != Some(attempt_id) || !snapshots.insert(snapshot_id) {
                return Err("备份中的教师证据快照关联无效".into());
            }
            if !snapshot["manifestHash"].is_string() || !snapshot["nativeDigest"].is_string()
                || !json_text(&snapshot["manifestJson"]) || snapshot["createdAtMs"].as_i64().is_none() {
                return Err("备份中的教师证据快照结构无效".into());
            }
        }
        for item in &bundle.items {
            required_key(&item["evidenceId"])?;
            if !snapshots.contains(item["snapshotId"].as_str().unwrap_or_default()) {
                return Err("备份中的教师证据缺少所属快照".into());
            }
            if !matches!(item["storage"].as_str(), Some("copy" | "reference")) || !json_text(&item["locatorJson"]) {
                return Err("备份中的教师证据结构无效".into());
            }
            if let Some(blob) = item["blobHash"].as_str() {
                if !blobs.contains(blob) { return Err("备份缺少教师证据内容".into()); }
            }
        }
        let mut jobs = HashSet::new();
        for job in &bundle.jobs {
            let job_id = required_key(&job["jobId"])?;
            if job["attemptId"].as_str() != Some(attempt_id) || !jobs.insert(job_id) {
                return Err("备份中的教师任务关联无效".into());
            }
            if !matches!(job["state"].as_str(), Some("succeeded" | "failed" | "canceled" | "interrupted"))
                || !snapshots.contains(job["snapshotId"].as_str().unwrap_or_default())
                || !json_text(&job["requestJson"]) || !json_text(&job["telemetryJson"]) {
                return Err("备份中的教师任务结构无效".into());
            }
        }
        let mut reports = HashSet::new();
        for report in &bundle.reports {
            let report_id = required_key(&report["reportId"])?;
            if report["attemptId"].as_str() != Some(attempt_id) || !reports.insert(report_id)
                || !jobs.contains(report["jobId"].as_str().unwrap_or_default())
                || !json_text(&report["reportJson"]) {
                return Err("备份中的教师报告结构无效".into());
            }
        }
        for observation in &bundle.observations {
            required_key(&observation["observationId"])?;
            if observation["attemptId"].as_str() != Some(attempt_id)
                || !reports.contains(observation["reportId"].as_str().unwrap_or_default())
                || !json_text(&observation["evidenceIdsJson"]) {
                return Err("备份中的薄弱点观察结构无效".into());
            }
        }
    }
    Ok(())
}

// 2026-12-02：模型配置只校验非敏感字段，恢复时不会覆盖本机密钥。
fn validate_models(models: &[ModelConnectionBackup]) -> CommandResult<()> {
    for model in models {
        if model.name.trim().is_empty() || model.base_url.trim().is_empty() || model.model.trim().is_empty() {
            return Err("备份中的模型配置缺少名称或地址".into());
        }
        if !(5..=600).contains(&model.timeout_seconds)
            || !model.models.is_array() || !model.generation_parameters.is_object() {
            return Err("备份中的模型配置参数无效".into());
        }
    }
    Ok(())
}

// 2026-11-28：先核对旧备份原件的校验值，再选取本项目仍支持的记录。
// fn prepare_restore(mut backup: WorkspaceBackup) -> CommandResult<WorkspaceBackup> {
// 2026-12-20：先统计不合格输入，再单列可接纳项中保留本机版本的同键冲突。
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Counts {
    original: usize,
    accepted: usize,
    skipped: usize,
    conflicts: usize,
    planned: usize,
    reasons: BTreeMap<&'static str, usize>,
    conflict_reasons: BTreeMap<&'static str, usize>,
}

impl Counts {
    fn skip(&mut self, reason: &'static str) {
        self.skipped += 1;
        *self.reasons.entry(reason).or_default() += 1;
    }
    fn include(&mut self, conflict: Option<&'static str>, blocked: Option<&'static str>) -> bool {
        if let Some(reason) = conflict {
            self.conflicts += 1;
            *self.conflict_reasons.entry(reason).or_default() += 1;
        } else if let Some(reason) = blocked {
            self.skip(reason);
        } else {
            self.planned += 1;
            self.accepted += 1;
            return true;
        }
        if conflict.is_some() { self.accepted += 1; }
        false
    }
}

// fn prepare_restore(mut backup: WorkspaceBackup, records: &mut Counts, documents: &mut Counts) -> CommandResult<WorkspaceBackup> {
// 2026-12-20：原包校验与当前数据库无关，预览、执行均在获取连接前完成。
fn verify_archive(backup: &WorkspaceBackup) -> CommandResult<()> {
    if backup.format != FORMAT { return Err("备份格式不受支持".into()); }
    // 2026-12-10：识别旧版与完整校验，避免未知版本误按旧规则通过。
    if backup.checksum_version.is_some() && (backup.checksum_version != Some(2) || backup.checksum.is_none()) {
        return Err("备份校验版本不受支持或缺少校验值。".into());
    }
    if let Some(checksum) = &backup.checksum {
        // if checksum != &content_hash(&backup) { return Err("备份校验失败，文件内容可能发生过变化".into()); }
        if checksum != &content_hash(backup) { return Err("备份校验失败，文件内容可能发生过变化".into()); }
    }
    validate_teacher(&backup.teacher)?;
    validate_models(&backup.models)?;
    // 2026-12-10：助手会话和文件夹在恢复预览之前完成结构校验。
    if let Some(archive) = &backup.assistant { assistant::validate(archive)?; }
    // 2026-12-10：旧档没有题库清单时，从明确带题库号的已有记录恢复重连选项。
    // if backup.checksum_version.is_none() && backup.bank_sources.is_empty() {
    // backup.bank_sources = super::bank::legacy_backup_sources(&backup);
    // }
    // 2026-12-20：只根据最终接纳的旧档资料推断待重连题库，避免被拒绝的组产生额外写入。
    // 对未携带题库清单的旧档，在分组核验结束后再推断。
    // 2026-12-10：确认题库来源元数据支持安全重连。
    super::bank::validate_backup_sources(&backup.bank_sources)?;
    Ok(())
}

// 2026-12-20：令牌仍绑定过滤前的完整输入，包括没有校验值的旧档。
fn verified_source_hash(backup: &WorkspaceBackup) -> CommandResult<String> {
    verify_archive(backup)?;
    Ok(hash(&json!(backup)))
}

// 2026-12-20：只过滤已经验证过的原包，预览及恢复不再重算随即失效的中间校验值。
fn filter_restore(mut backup: WorkspaceBackup, records: &mut Counts, documents: &mut Counts) -> CommandResult<WorkspaceBackup> {
    // let original_counts = (backup.records.len(), backup.documents.len());
    // // 2026-11-28：保留合法混合备份，同时清除退役子成绩及其资料的显式引用。
    // let retired_ids = super::legacy::retain_records(&mut backup.records);
    // backup.documents.retain_mut(|document| super::legacy::retain_document(document, &retired_ids));
    // let counts = (backup.records.len(), backup.documents.len());
    // if original_counts != (0, 0) && counts == (0, 0) {
    // return Err("此备份没有可恢复的当前练习记录或资料。".into());
    // }
    // 2026-12-20：在校验原文件后区分退役主体、关联子项和资料，保留同号异题。
    let parents = backup.records.iter().filter(|r| super::legacy::retired_record(r)).count();
    let before = backup.records.len();
    let retired_ids = super::legacy::retain_records(&mut backup.records);
    for _ in 0..parents { records.skip("suite"); }
    for _ in parents..before - backup.records.len() { records.skip("suiteChild"); }
    backup.documents.retain_mut(|d| {
        // 2026-12-20：损坏或空的录音不作为可用附件，后续归属核验会同时阻止缺录音的主体。
        if super::audio::is_audio(&d.collection) && validate_document(d).is_err() {
            documents.skip("invalidAudio");
            return false;
        }
        if super::legacy::retain_document(d, &retired_ids) { return true; }
        documents.skip(match d.collection.as_str() {
            "suites" | "interrupted" => "retiredCollection",
            "settings" => "retiredArchive",
            "drafts" | "listening-drafts" => "retiredDraft",
            _ => "retiredLink",
        });
        false
    });
    let mut ids = HashSet::new();
    for record in &backup.records {
        if !ids.insert(validate_record(record)?) { return Err("备份中有重复的成绩标识".into()); }
    }
    let mut ids = HashSet::new();
    for document in &backup.documents {
        // validate_document(document)?;
        if !super::audio::is_audio(&document.collection) { validate_document(document)?; }
        if !ids.insert((&document.collection, &document.id)) { return Err("备份中有重复的资料标识".into()); }
    }
    Ok(backup)
}

// 2026-12-20：只有读取或导出回退点时才需要给清理后的完整档案重新生成校验值。
fn prepare_stored_backup(backup: WorkspaceBackup) -> CommandResult<WorkspaceBackup> {
    verify_archive(&backup)?;
    let mut backup = filter_restore(backup, &mut Counts::default(), &mut Counts::default())?;
    if backup.checksum.is_some() {
        backup.checksum = Some(content_hash(&backup));
    }
    Ok(backup)
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode { Merge, Replace }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    can_apply: bool,
    records: Counts,
    documents: Counts,
    teachers: Counts,
    omitted_documents: BTreeMap<String, usize>,
    token: String,
    verified: bool,
    // 2026-12-10：预览准确说明校验和及助手会话的覆盖范围。
    checksum_version: Option<u8>,
    incoming_assistant_sessions: Option<usize>,
    existing_assistant_sessions: usize,
    incoming_records: usize,
    incoming_documents: usize,
    // 2026-12-02：教师分析与模型配置也进入恢复预览。
    incoming_teacher_attempts: usize,
    incoming_models: usize,
    existing_records: usize,
    existing_documents: usize,
    conflicting_records: usize,
    conflicting_documents: usize,
}

// fn preview(current: &WorkspaceBackup, backup: &WorkspaceBackup, mode: Mode) -> Preview {
// let records: HashSet<_> = current.records.iter().filter_map(|record| record["id"].as_str()).collect();
// let documents: HashSet<_> = current.documents.iter().map(|item| (&item.collection, &item.id)).collect();
// Preview {
// // token: hash(&json!([&current.checksum, content_hash(backup), mode,
// //     &current.teacher, &backup.teacher, &current.models, &backup.models])),
// // 2026-12-10：预览令牌在旧备份中也纳入新增数据段，防止预览后内容变化。
// token: hash(&json!([&current.checksum, content_hash(backup), mode,
// &current.teacher, &backup.teacher, &current.models, &backup.models, &backup.assistant, &backup.bank_sources])),
// verified: backup.checksum.is_some(),
// checksum_version: backup.checksum_version,
// incoming_assistant_sessions: backup.assistant.as_ref().map(assistant::AssistantArchive::session_count),
// existing_assistant_sessions: current.assistant.as_ref().map_or(0, assistant::AssistantArchive::session_count),
// incoming_records: backup.records.len(), incoming_documents: backup.documents.len(),
// incoming_teacher_attempts: backup.teacher.attempts.len(), incoming_models: backup.models.len(),
// existing_records: current.records.len(), existing_documents: current.documents.len(),
// conflicting_records: backup.records.iter().filter_map(|record| record["id"].as_str()).filter(|id| records.contains(id)).count(),
// conflicting_documents: backup.documents.iter().filter(|item| documents.contains(&(&item.collection, &item.id))).count(),
// }
// }
// 2026-12-20：按原始成绩或会话归属建立关联，库级标注、独立设置及历史汇总沿用原键。
const RECORDS: &str = "practice_records";
type Source<'a> = (&'a str, &'a str);

fn source_of<'a>(d: &'a Document, recordings: &HashMap<&str, &'a str>) -> Option<Source<'a>> {
    let id = d.id.as_str();
    Some(match d.collection.as_str() {
        "annotations" | "reading-analyses" => (RECORDS, id),
        // 2026-12-21：复测必须随来源成组导入，防止合并到同编号异题。
        "practice-followups" => (RECORDS, id),
        "review-plans" => (RECORDS, d.value["recordId"].as_str()?),
        "listening-highlights" => (RECORDS, super::legacy::listening_attempt(id)?),
        "writing-analyses" => ("writing-submissions", d.value["submissionId"].as_str()?),
        "speaking-analyses" | "speaking-audio" => ("speaking-sessions", d.value["sessionId"].as_str()?),
        super::pronunciation::AUDIO => (super::pronunciation::ATTEMPTS, recordings.get(id).copied().unwrap_or(id)),
        "speaking-sessions" | "writing-submissions" | super::pronunciation::ATTEMPTS => (&d.collection, id),
        _ => return None,
    })
}

fn contents(backup: &WorkspaceBackup) -> HashMap<Source<'_>, &Value> {
    backup.records.iter().filter_map(|r| Some(((RECORDS, r["id"].as_str()?), r)))
        .chain(backup.documents.iter().map(|d| ((d.collection.as_str(), d.id.as_str()), &d.value))).collect()
}

fn teacher_source(bundle: &TeacherAttemptBackup) -> Source<'_> {
    (bundle.attempt["nativeStore"].as_str().unwrap_or_default(), bundle.attempt["nativeId"].as_str().unwrap_or_default())
}

// 2026-12-20：只在原始来源可核对时补缺；内容不一致的报告、录音或正文使整组停止合并。
// fn plan_restore(connection: &Connection, current: &WorkspaceBackup, mut backup: WorkspaceBackup, mode: Mode)
// 2026-12-20：锁内只比较本次事务的工作区快照，原包摘要由调用方在锁外计算。
fn plan_restore(connection: &Connection, current: &WorkspaceBackup, mut backup: WorkspaceBackup, mode: Mode, raw_hash: String)
    -> CommandResult<(Preview, WorkspaceBackup)> {
    let merging = matches!(mode, Mode::Merge);
    let mut records = Counts { original: backup.records.len(), ..Counts::default() };
    let mut documents = Counts { original: backup.documents.len(), ..Counts::default() };
    let mut teachers = Counts { original: backup.teacher.attempts.len(), ..Counts::default() };
    let mut omitted = BTreeMap::new();
    // 绑定未筛选的原始输入，连被排除的行也不能在预览后悄悄改变。
    // let raw_hash = hash(&json!(backup));
    // backup = prepare_restore(backup, &mut records, &mut documents)?;
    backup = filter_restore(backup, &mut records, &mut documents)?;
    let incoming = contents(&backup);
    let local = if merging { contents(current) } else { HashMap::new() };
    let mut conflicts = HashMap::new();
    let mut blocked = HashMap::new();
    if merging {
        // snapshot 不包括已退役行或失去来源的批注，但其主键仍实际占用。
        let mut occupied = connection.prepare("SELECT 'practice_records', id FROM practice_records
            UNION ALL SELECT collection, id FROM workspace_documents
            UNION ALL SELECT 'plan-source', json_extract(document_json,'$.recordId') FROM workspace_documents
             WHERE collection='review-plans' AND json_type(document_json,'$.recordId')='text'").map_err(message)?;
        let rows = occupied.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(message)?;
        // 2026-12-20：比对真实占用的键，避免仅凭已筛选的导出数据误判空位。
        let keys = rows.collect::<Result<Vec<_>, _>>().map_err(message)?;
        let keys: HashSet<_> = keys.iter().map(|(c, id)| (c.as_str(), id.as_str())).collect();
        for (&key, value) in &incoming {
            if keys.contains(&key) {
                conflicts.insert(key, match local.get(&key) {
                    Some(old) if old == value => "identical",
                    Some(_) => "different",
                    None => "hidden",
                });
            }
            // 本机孤立批注和复习计划不会进入导出，不能让同号新成绩重新认领。
            if key.0 == RECORDS && !local.contains_key(&key)
                && (keys.contains(&("annotations", key.1)) || keys.contains(&("plan-source", key.1))) {
                blocked.insert(key, "groupConflict");
            }
        }
    }
    let mut recordings = HashMap::new();
    for d in &backup.documents {
        let owner = (d.collection.as_str(), d.id.as_str());
        let value = &d.value;
        if d.collection == super::pronunciation::ATTEMPTS {
            if let Some(id) = value["audioId"].as_str() {
                if let Some(previous) = recordings.insert(id, d.id.as_str()) {
                    blocked.insert((super::pronunciation::ATTEMPTS, previous), "audioMismatch");
                    blocked.insert(owner, "audioMismatch");
                }
                if !incoming.contains_key(&(super::pronunciation::AUDIO, id)) { blocked.insert(owner, "missingAudio"); }
            }
        } else if d.collection == "speaking-sessions" {
            for id in value["messages"].as_array().into_iter().flatten().filter_map(|m| m["audioId"].as_str()) {
                match incoming.get(&(super::speaking::AUDIO_COLLECTION, id)) {
                    None => { blocked.insert(owner, "missingAudio"); }
                    Some(audio) if audio["sessionId"] != d.id => { blocked.insert(owner, "audioMismatch"); }
                    _ => {}
                }
            }
        }
    }
    for d in &backup.documents {
        let Some(source) = source_of(d, &recordings) else { continue };
        let Some(original) = incoming.get(&source) else {
            blocked.insert(source, "missingSource");
            continue;
        };
        let value = &d.value;
        let mismatch = match d.collection.as_str() {
            "speaking-analyses" => {
                let compatible = super::speaking::analysis_current(original, value);
                // 覆盖时允许原包自带、可识别为历史的旧反馈，不与本机不同版本拼接。
                value["topicId"] != original["topicId"] || value["part"] != original["part"]
                    || value["startedAt"] != original["startedAt"] || (merging && !compatible)
            }
            // 2026-12-20：批改按文档键读取，引用与文档键都必须指向同一份提交。
            "writing-analyses" => value["submissionId"] != d.id || value["task"] != original["task"]
                || value["questionId"] != original["questionId"]
                || (!value["submittedAt"].is_null() && value["submittedAt"] != original["submittedAt"]),
            "reading-analyses" => original["kind"] != "reading"
                || (!value["readingSourceHash"].is_null() && value["readingSourceHash"] != original["readingSourceHash"]),
            "annotations" | "review-plans" => original["kind"] != "reading",
            "listening-highlights" => original["kind"] != "listening",
            // 2026-12-21：题源、科目和题号任一变化都不能沿用结果。
            "practice-followups" => !super::followup_matches(d, original),
            "speaking-audio" => {
                if !original["messages"].as_array().is_some_and(|ms| ms.iter().any(|m| m["audioId"] == d.id)) {
                    blocked.insert(source, "audioMismatch");
                }
                false
            }
            super::pronunciation::AUDIO => {
                if original["audioId"] != d.id { blocked.insert(source, "audioMismatch"); }
                false
            }
            _ => false,
        };
        if mismatch { blocked.insert(source, "version"); }
        if conflicts.get(&(d.collection.as_str(), d.id.as_str())).is_some_and(|r| *r != "identical") {
            blocked.insert(source, "groupConflict");
        }
    }
    for (&source, &reason) in &conflicts {
        if reason != "identical" { blocked.insert(source, "groupConflict"); }
    }
    // 旧库可能仅存报告；不能让后来导入的同号主体意外认领它。
    if merging {
        for d in &current.documents {
            if let Some(source) = source_of(d, &recordings) {
                if !local.contains_key(&source) && incoming.contains_key(&source)
                    && conflicts.get(&(d.collection.as_str(), d.id.as_str())) != Some(&"identical") {
                    blocked.insert(source, "groupConflict");
                }
            }
        }
    }
    let mut teacher_conflicts = HashMap::new();
    // 2026-12-20：教师报告与其证据按原生作答核验，不能按同名证据直接复用不同内容。
    let local_teachers: HashMap<_, _> = current.teacher.attempts.iter().map(|b| (teacher_source(b), b)).collect();
    // 2026-12-20：本机仅余教师报告时，拒绝让新导入的同号作答认领无法比对的历史结果。
    if merging {
        for &source in local_teachers.keys() {
            if !local.contains_key(&source) && incoming.contains_key(&source) {
                blocked.insert(source, "groupConflict");
            }
        }
    }
    let local_attempts: HashMap<_, _> = current.teacher.attempts.iter()
        .filter_map(|b| Some((b.attempt["attemptId"].as_str()?, b))).collect();
    let local_blobs: HashMap<_, _> = current.teacher.blobs.iter().map(|b| (&b.content_hash, &b.data)).collect();
    let different_blobs: HashSet<_> = backup.teacher.blobs.iter()
        .filter(|b| local_blobs.get(&b.content_hash).is_some_and(|data| **data != b.data))
        .map(|b| b.content_hash.as_str()).collect();
    let mut seen = HashMap::new();
    for bundle in &backup.teacher.attempts {
        let source = teacher_source(bundle);
        let attempt = &bundle.attempt;
        if seen.insert(source, ()).is_some() { return Err("备份中有重复的教师作答来源。".into()); }
        let Some(original) = incoming.get(&source) else { blocked.insert(source, "missingSource"); continue; };
        let subject: crate::ai_teacher::Subject = serde_json::from_value(attempt["subject"].clone()).map_err(message)?;
        if source.0 != subject.store() || (source.0 == RECORDS && original["kind"] != attempt["subject"])
            || (merging && attempt["adapterVersion"] == "1" && !crate::ai_teacher::adapt_attempt(subject, source.1, original)
                .is_ok_and(|a| a.origin.digest == attempt["nativeDigest"] && a.attempt_id == attempt["attemptId"])) {
            blocked.insert(source, "version");
        }
        if merging {
            if bundle.items.iter().filter_map(|item| item["blobHash"].as_str()).any(|id| different_blobs.contains(id)) {
                blocked.insert(source, "groupConflict");
            }
            if let Some(old) = local_teachers.get(&source).or_else(|| local_attempts.get(attempt["attemptId"].as_str()?)) {
                let same = old.attempt == bundle.attempt && old.snapshots == bundle.snapshots && old.items == bundle.items
                    && old.jobs == bundle.jobs && old.reports == bundle.reports && old.observations == bundle.observations;
                teacher_conflicts.insert(source, if same { "identical" } else { "different" });
                if !same { blocked.insert(source, "groupConflict"); }
            }
        }
    }
    let keep_records: Vec<_> = backup.records.iter().map(|r| {
        let key = (RECORDS, r["id"].as_str().unwrap());
        records.include(conflicts.get(&key).copied(), blocked.get(&key).copied())
    }).collect();
    let keep_docs: Vec<_> = backup.documents.iter().map(|d| {
        let key = (d.collection.as_str(), d.id.as_str());
        let mut reason = source_of(d, &recordings).and_then(|s| blocked.get(&s).copied());
        if d.collection == "writing-highlights" && d.value["marks"].as_array().into_iter().flatten()
            .filter_map(|m| m["submissionId"].as_str()).any(|id| blocked.contains_key(&("writing-submissions", id))) {
            reason = Some("groupConflict");
        }
        let keep = documents.include(conflicts.get(&key).copied(), reason);
        if !keep { *omitted.entry(d.collection.clone()).or_insert(0usize) += 1; }
        keep
    }).collect();
    let keep_teachers: Vec<_> = backup.teacher.attempts.iter().map(|bundle| {
        let key = teacher_source(bundle);
        teachers.include(teacher_conflicts.get(&key).copied(), blocked.get(&key).copied())
    }).collect();
    let token = hash(&json!([current.checksum, raw_hash, mode, records, documents, teachers,
        keep_records, keep_docs, keep_teachers]));
    let can_apply = (records.original + documents.original + teachers.original == 0
        || records.accepted + documents.accepted + teachers.accepted > 0)
        && (merging || (blocked.is_empty() && !documents.reasons.contains_key("invalidAudio")));
    let mut keep = keep_records.into_iter();
    backup.records.retain(|_| keep.next().unwrap());
    let mut keep = keep_docs.into_iter();
    backup.documents.retain(|_| keep.next().unwrap());
    let mut keep = keep_teachers.into_iter();
    backup.teacher.attempts.retain(|_| keep.next().unwrap());
    // if teachers.planned < teachers.original {
    // let needed: HashSet<_> = backup.teacher.attempts.iter().flat_map(|bundle| &bundle.items)
    // .filter_map(|item| item["blobHash"].as_str()).collect();
    // backup.teacher.blobs.retain(|b| needed.contains(b.content_hash.as_str()));
    // }
    // 2026-12-20：证据按实际写入的证据项取用，预览不再按是否有跳过项决定副本范围。
    // 证据副本在 insert_teacher 内依接纳后的引用按需写入。
    if backup.checksum_version.is_none() && backup.bank_sources.is_empty() {
        backup.bank_sources = super::bank::legacy_backup_sources(&backup);
        super::bank::validate_backup_sources(&backup.bank_sources)?;
    }
    let preview = Preview {
        token, can_apply,
        verified: backup.checksum.is_some(), checksum_version: backup.checksum_version,
        incoming_assistant_sessions: backup.assistant.as_ref().map(assistant::AssistantArchive::session_count),
        existing_assistant_sessions: current.assistant.as_ref().map_or(0, assistant::AssistantArchive::session_count),
        incoming_records: records.accepted, incoming_documents: documents.accepted,
        incoming_teacher_attempts: teachers.accepted, incoming_models: backup.models.len(),
        existing_records: current.records.len(), existing_documents: current.documents.len(),
        conflicting_records: records.conflicts, conflicting_documents: documents.conflicts,
        records, documents, teachers, omitted_documents: omitted,
    };
    Ok((preview, backup))
}

#[tauri::command]
pub fn preview_workspace_restore(db: State<'_, Database>, backup: WorkspaceBackup, mode: Mode) -> CommandResult<Preview> {
    // 2026-12-10：原版兼容入口和桌面文件入口共用恢复预览。
    preview_restore(db.inner(), backup, mode)
}

// 2026-12-10：备份内容在 Rust 内验证及比较。
fn preview_restore(db: &Database, backup: WorkspaceBackup, mode: Mode) -> CommandResult<Preview> {
    // let backup = prepare_restore(backup)?;
    // let mut connection = db.lock()?;
    // let transaction = connection.transaction().map_err(message)?;
    // let preview = preview(&snapshot(&transaction)?, &backup, mode);
    // 2026-12-20：预览时先验证输入，缩短其他读写对同一连接的等待。
    let raw_hash = verified_source_hash(&backup)?;
    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    // let (preview, _) = plan_restore(&transaction, &snapshot(&transaction)?, backup, mode)?;
    let (preview, _) = plan_restore(&transaction, &snapshot(&transaction)?, backup, mode, raw_hash)?;
    transaction.commit().map_err(message)?;
    Ok(preview)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    // 2026-12-19：只有覆盖会更换工作区，合并保留原授权与运行中的任务。
    generation: Option<String>,
    added_records: usize,
    added_documents: usize,
    // 2026-12-02：教师分析与模型配置的写入数量。
    added_teacher_attempts: usize,
    added_models: usize,
    // 2026-12-10：返回实际恢复的助手会话数量。
    added_assistant_sessions: usize,
    rollback_id: Option<i64>,
}

fn required_text<'a>(value: &'a Value, field: &str) -> CommandResult<&'a str> {
    value[field].as_str().ok_or_else(|| format!("备份中的教师数据缺少 {field}"))
}

fn required_number(value: &Value, field: &str) -> CommandResult<i64> {
    value[field].as_i64().ok_or_else(|| format!("备份中的教师数据缺少 {field}"))
}

// 2026-12-02：教师数据按尝试整包写入；本机已有同一练习时保留本机版本。
fn insert_teacher(connection: &Connection, teacher: &TeacherBackup) -> CommandResult<usize> {
    // if teacher.is_empty() { return Ok(0); }
    if teacher.attempts.is_empty() { return Ok(0); }
    if !has_table(connection, "learning_attempts")? || !has_table(connection, "ai_session_reports")? {
        return Err("当前数据库不支持恢复教师报告。".into());
    }
    // for blob in &teacher.blobs {
    // let data = STANDARD.decode(&blob.data).map_err(|_| "备份中的教师证据不是有效编码".to_string())?;
    // connection.execute(
    // "INSERT OR IGNORE INTO learning_evidence_blobs (content_hash, byte_length, data, created_at_ms)
    // VALUES (?1, ?2, ?3, ?4)",
    // params![blob.content_hash, blob.byte_length as i64, data, blob.created_at_ms],
    // ).map_err(message)?;
    // }
    // 2026-12-20：先接纳作答与快照，再按引用取副本；同一哈希最多写一次。
    let mut pending: HashMap<_, _> = teacher.blobs.iter().map(|b| (b.content_hash.as_str(), b)).collect();
    let mut added = 0;
    for bundle in &teacher.attempts {
        let attempt = &bundle.attempt;
        let attempt_id = required_text(attempt, "attemptId")?;
        let native_store = required_text(attempt, "nativeStore")?;
        let native_id = required_text(attempt, "nativeId")?;
        let exists: bool = connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM learning_attempts
             WHERE attempt_id = ?1 OR (native_store = ?2 AND native_id = ?3))",
            params![attempt_id, native_store, native_id], |row| row.get(0),
        ).map_err(message)?;
        if exists { continue; }
        // connection.execute(
        // "INSERT OR IGNORE INTO learning_attempts
        // (attempt_id, subject, native_store, native_id, native_digest, adapter_version, question_key,
        // capture_source_version, completed_at_ms, completion_basis, summary_json, indexed_at_ms,
        // next_analysis_version)
        // VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
        connection.execute(
            "INSERT INTO learning_attempts
             (attempt_id, subject, native_store, native_id, native_digest, adapter_version, question_key,
              capture_source_version, completed_at_ms, completion_basis, summary_json, indexed_at_ms,
              next_analysis_version)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![attempt_id, required_text(attempt, "subject")?, native_store, native_id,
                required_text(attempt, "nativeDigest")?, required_text(attempt, "adapterVersion")?,
                attempt["questionKey"].as_str(), attempt["captureSourceVersion"].as_str(),
                attempt["completedAtMs"].as_i64(), required_text(attempt, "completionBasis")?,
                required_text(attempt, "summaryJson")?, required_number(attempt, "indexedAtMs")?,
                required_number(attempt, "nextAnalysisVersion")?],
        ).map_err(message)?;
        for snapshot in &bundle.snapshots {
            // connection.execute(
            // "INSERT OR IGNORE INTO learning_evidence_snapshots
            // (snapshot_id, attempt_id, manifest_hash, native_digest, source_version, quality,
            // manifest_json, created_at_ms)
            // VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            connection.execute(
                "INSERT INTO learning_evidence_snapshots
                 (snapshot_id, attempt_id, manifest_hash, native_digest, source_version, quality,
                  manifest_json, created_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![required_text(snapshot, "snapshotId")?, attempt_id,
                    required_text(snapshot, "manifestHash")?, required_text(snapshot, "nativeDigest")?,
                    snapshot["sourceVersion"].as_str(), required_text(snapshot, "quality")?,
                    required_text(snapshot, "manifestJson")?, required_number(snapshot, "createdAtMs")?],
            ).map_err(message)?;
        }
        // for item in &bundle.items {
        // connection.execute(
        // "INSERT OR IGNORE INTO learning_evidence_items
        // (snapshot_id, evidence_id, kind, storage, content_hash, blob_hash, locator_json, policy)
        // VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        // 2026-12-20：同键只复用相同字节。引用写入失败时由外层恢复事务一并回滚。
        for item in &bundle.items {
            if let Some(blob) = item["blobHash"].as_str().and_then(|hash| pending.remove(hash)) {
                let data = STANDARD.decode(&blob.data).map_err(|_| "备份中的教师证据不是有效编码".to_string())?;
                let inserted = connection.execute(
                    "INSERT INTO learning_evidence_blobs (content_hash, byte_length, data, created_at_ms)
                     VALUES (?1, ?2, ?3, ?4) ON CONFLICT(content_hash) DO NOTHING",
                    params![blob.content_hash, blob.byte_length as i64, data, blob.created_at_ms],
                ).map_err(message)?;
                if inserted == 0 {
                    // 历史孤立副本不在导出清单里，实际复用前也要核对内容。
                    let same: bool = connection.query_row(
                        "SELECT data = ?2 FROM learning_evidence_blobs WHERE content_hash = ?1",
                        params![blob.content_hash, data], |row| row.get(0),
                    ).map_err(message)?;
                    if !same { return Err("教师证据哈希相同但内容不同，已停止恢复。".into()); }
                }
            }
            connection.execute(
                "INSERT INTO learning_evidence_items
                 (snapshot_id, evidence_id, kind, storage, content_hash, blob_hash, locator_json, policy)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![required_text(item, "snapshotId")?, required_text(item, "evidenceId")?,
                    required_text(item, "kind")?, required_text(item, "storage")?,
                    item["contentHash"].as_str(), item["blobHash"].as_str(),
                    required_text(item, "locatorJson")?, required_text(item, "policy")?],
            ).map_err(message)?;
        }
        for job in &bundle.jobs {
            connection.execute(
                "INSERT OR IGNORE INTO ai_analysis_jobs
                 (job_id, attempt_id, snapshot_id, version_no, request_id, request_digest, input_hash, mode,
                  state, phase, dispatch_state, run_count, remote_count, lease_token, lease_until_ms,
                  next_run_at_ms, revision, error_code, request_json, telemetry_json, created_at_ms,
                  updated_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                  ?18, ?19, ?20, ?21, ?22)",
                params![required_text(job, "jobId")?, required_text(job, "attemptId")?,
                    required_text(job, "snapshotId")?, required_number(job, "versionNo")?,
                    required_text(job, "requestId")?, required_text(job, "requestDigest")?,
                    required_text(job, "inputHash")?, required_text(job, "mode")?,
                    required_text(job, "state")?, required_text(job, "phase")?,
                    required_text(job, "dispatchState")?, required_number(job, "runCount")?,
                    required_number(job, "remoteCount")?, job["leaseToken"].as_str(),
                    job["leaseUntilMs"].as_i64(), job["nextRunAtMs"].as_i64(),
                    required_number(job, "revision")?, job["errorCode"].as_str(),
                    required_text(job, "requestJson")?, required_text(job, "telemetryJson")?,
                    required_number(job, "createdAtMs")?, required_number(job, "updatedAtMs")?],
            ).map_err(message)?;
        }
        for report in &bundle.reports {
            connection.execute(
                "INSERT OR IGNORE INTO ai_session_reports
                 (report_id, job_id, attempt_id, snapshot_id, version_no, schema_version,
                  taxonomy_version, report_hash, report_json, created_at_ms)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![required_text(report, "reportId")?, required_text(report, "jobId")?,
                    required_text(report, "attemptId")?, required_text(report, "snapshotId")?,
                    required_number(report, "versionNo")?, required_number(report, "schemaVersion")?,
                    required_text(report, "taxonomyVersion")?, required_text(report, "reportHash")?,
                    required_text(report, "reportJson")?, required_number(report, "createdAtMs")?],
            ).map_err(message)?;
        }
        for observation in &bundle.observations {
            connection.execute(
                "INSERT OR IGNORE INTO ai_weakness_observations
                 (observation_id, report_id, attempt_id, taxonomy_code, question_id, finding_id,
                  reliability, evidence_ids_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![required_text(observation, "observationId")?,
                    required_text(observation, "reportId")?, required_text(observation, "attemptId")?,
                    required_text(observation, "taxonomyCode")?, observation["questionId"].as_str(),
                    required_text(observation, "findingId")?, required_text(observation, "reliability")?,
                    required_text(observation, "evidenceIdsJson")?],
            ).map_err(message)?;
        }
        added += 1;
    }
    Ok(added)
}

fn has_active_model(connection: &Connection) -> CommandResult<bool> {
    connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM ai_model_connections WHERE active = 1)", [], |row| row.get(0),
    ).map_err(message)
}

// 2026-12-02：模型配置只补充本机缺失的连接，不覆盖已有配置，也不触碰本机密钥。
fn insert_models(connection: &Connection, models: &[ModelConnectionBackup]) -> CommandResult<usize> {
    if models.is_empty() { return Ok(0); }
    if !has_table(connection, "ai_model_connections")? {
        return Err("当前数据库不支持恢复模型配置。".into());
    }
    let mut added = 0;
    for model in models {
        let exists: bool = connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM ai_model_connections WHERE name = ?1 AND base_url = ?2)",
            params![model.name, model.base_url], |row| row.get(0),
        ).map_err(message)?;
        if exists { continue; }
        let active: i64 = if model.active && !has_active_model(connection)? { 1 } else { 0 };
        connection.execute(
            "INSERT INTO ai_model_connections
             (name, base_url, model, active, models_json, generation_parameters_json, timeout_seconds)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![model.name, model.base_url, model.model, active,
                serde_json::to_string(&model.models).map_err(message)?,
                serde_json::to_string(&model.generation_parameters).map_err(message)?,
                model.timeout_seconds],
        ).map_err(message)?;
        added += 1;
    }
    Ok(added)
}

fn merge(connection: &Connection, backup: WorkspaceBackup) -> CommandResult<Applied> {
    // let WorkspaceBackup { records, documents, teacher, models, .. } = backup;
    // 2026-12-10：助手资料随事务恢复，同标识会话保留本机版本。
    // let WorkspaceBackup { records, documents, teacher, models, assistant, .. } = backup;
    // 2026-12-10：恢复登记尚未绑定本机路径的题库。
    let WorkspaceBackup { records, documents, teacher, models, assistant, bank_sources, .. } = backup;
    let mut result = Applied {
        generation: None,
        // added_records: 0, added_documents: 0, added_teacher_attempts: 0, added_models: 0, rollback_id: None,
        // 2026-12-10：对无需恢复助手的文件返回零条会话。
        added_records: 0, added_documents: 0, added_teacher_attempts: 0, added_models: 0, added_assistant_sessions: 0, rollback_id: None,
    };
    for record in records {
        if add_record(connection, &record)? { result.added_records += 1; }
    }
    // 2026-11-21：先恢复消息，再恢复被保留会话所引用的录音。
    let (audio, documents): (Vec<_>, Vec<_>) = documents.into_iter()
        .partition(|document| document.collection == super::speaking::AUDIO_COLLECTION);
    for document in documents.into_iter().chain(audio) {
        if document.collection == super::speaking::AUDIO_COLLECTION {
            let session_id = required_key(&document.value["sessionId"])?;
            // if !super::speaking::references_audio(connection, session_id, &document.id)? { continue; }
            // 2026-12-20：预览已经决定写入的录音不再静默跳过。
            if !super::speaking::references_audio(connection, session_id, &document.id)? {
                return Err("录音与会话的关联已变化，请重新预览。".into());
            }
        }
        // result.added_documents += connection.execute(
        // 2026-12-10：恢复旧格式录音时，在同一事务把二进制移入附件表。
        let added = connection.execute(
            "INSERT INTO workspace_documents (collection, id, document_json)
             VALUES (?1, ?2, ?3) ON CONFLICT(collection, id) DO NOTHING",
            params![document.collection, document.id, document.value.to_string()],
        ).map_err(message)?;
        if added > 0 && super::audio::is_audio(&document.collection) {
            super::reading::write_document(connection, &document.collection, &document.id, &document.value)?;
        }
        result.added_documents += added;
    }
    result.added_teacher_attempts = insert_teacher(connection, &teacher)?;
    result.added_models = insert_models(connection, &models)?;
    // 2026-12-10：旧备份不带助手段时保留当前会话。
    if let Some(archive) = assistant { result.added_assistant_sessions = assistant::restore(connection, archive)?; }
    // 2026-12-10：保留原题库标识，用户在目标机器选择实际目录后即可继续使用原记录。
    super::bank::remember_unbound_sources(connection, bank_sources)?;
    Ok(result)
}

#[tauri::command]
pub fn apply_workspace_restore(db: State<'_, Database>, backup: WorkspaceBackup, mode: Mode, token: String) -> CommandResult<Applied> {
    // 2026-12-10：复用同一事务处理旧版导入、桌面文件以及本机回退点。
    apply_restore(db.inner(), backup, mode, token)
}

// 2026-12-10：文件内容重读后再次校验预览令牌，再执行事务。
fn apply_restore(db: &Database, backup: WorkspaceBackup, mode: Mode, token: String) -> CommandResult<Applied> {
    // let backup = prepare_restore(backup)?;
    // let mut connection = db.lock()?;
    // let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    // let current = snapshot(&transaction)?;
    // if preview(&current, &backup, mode).token != token {
    // 2026-12-20：应用时独立复验原包，当前数据、令牌复核与回退点仍在同一写事务。
    let raw_hash = verified_source_hash(&backup)?;
    let mut connection = db.lock()?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    let current = snapshot(&transaction)?;
    // let (plan, backup) = plan_restore(&transaction, &current, backup, mode)?;
    let (plan, backup) = plan_restore(&transaction, &current, backup, mode, raw_hash)?;
    if plan.token != token {
        return Err("工作区已变化，请重新生成恢复预览".into());
    }
    if !plan.can_apply { return Err("没有可恢复的独立资料，或备份关联不完整，已停止恢复。".into()); }
    let rollback_id = if matches!(mode, Mode::Replace) {
        let id = save_snapshot(&transaction, "before-replace", &current)?;
        let mut deletes = String::from(
            "DELETE FROM reading_draft_writers;
             DELETE FROM workspace_documents;
             DELETE FROM practice_records;",
        );
        // 2026-12-02：覆盖工作区时一并清空教师报告；模型连接与密钥保留本机。
        if has_table(&transaction, "learning_attempts")? {
            deletes.push_str(
                "
             DELETE FROM ai_weakness_observations;
             DELETE FROM ai_session_reports;
             DELETE FROM ai_analysis_jobs;
             DELETE FROM learning_evidence_items;
             DELETE FROM learning_evidence_snapshots;
             DELETE FROM learning_evidence_blobs;
             DELETE FROM learning_attempts;",
            );
        }
        transaction.execute_batch(&deletes).map_err(message)?;
        // 2026-12-10：有助手段的备份才覆盖助手数据，覆盖前的回退点包含当前会话。
        if backup.assistant.is_some() { assistant::clear(&transaction)?; }
        Some(id)
    } else { None };
    // let result = Applied { rollback_id,..merge(&transaction, backup)? };
    // 2026-12-19：快照没有代次，恢复同一份备份也会获得新标识。
    let generation = if rollback_id.is_some() { Some(super::advance_generation(&transaction)?) } else { None };
    let result = Applied { generation, rollback_id,..merge(&transaction, backup)? };
    // 2026-12-20：实际插入数不符时撤销整个事务，包括自动回退点和覆盖操作。
    if result.added_records != plan.records.planned || result.added_documents != plan.documents.planned
        || result.added_teacher_attempts != plan.teachers.planned {
        return Err("实际恢复数量与预览不符，已撤销本次恢复。".into());
    }
    transaction.commit().map_err(message)?;
    Ok(result)
}

fn save_snapshot(connection: &Connection, source: &str, backup: &WorkspaceBackup) -> CommandResult<i64> {
    connection.execute(
        "INSERT INTO workspace_backups (source, records, documents, backup_json) VALUES (?1, ?2, ?3, ?4)",
        params![source, backup.records.len() as i64, backup.documents.len() as i64, serde_json::to_string(backup).map_err(message)?],
    ).map_err(message)?;
    Ok(connection.last_insert_rowid())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    id: i64,
    source: String,
    created_at: String,
    records: i64,
    documents: i64,
}

#[tauri::command]
pub fn list_workspace_backups(db: State<'_, Database>) -> CommandResult<Vec<BackupEntry>> {
    let connection = db.lock()?;
    let mut statement = connection.prepare(
        "SELECT id, source, created_at, records, documents
         FROM workspace_backups ORDER BY id DESC",
    ).map_err(message)?;
    let rows = statement.query_map([], |row| Ok(BackupEntry {
        id: row.get(0)?, source: row.get(1)?, created_at: row.get(2)?, records: row.get(3)?, documents: row.get(4)?,
    })).map_err(message)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(message)
}

#[tauri::command]
pub fn create_workspace_backup(db: State<'_, Database>) -> CommandResult<i64> {
    let mut connection = db.lock()?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    let id = save_snapshot(&transaction, "manual", &snapshot(&transaction)?)?;
    transaction.commit().map_err(message)?;
    Ok(id)
}

#[tauri::command]
pub fn read_workspace_backup(db: State<'_, Database>, id: i64) -> CommandResult<WorkspaceBackup> {
    // 2026-12-10：保留兼容入口，桌面回退点优先由 Rust 直接读取。
    stored_backup(db.inner(), id)
}

// 2026-12-10：备份下载、预览和恢复共用同一回退点读取逻辑。
fn stored_backup(db: &Database, id: i64) -> CommandResult<WorkspaceBackup> {
    let backup = raw_snapshot(db, id)?;
    // prepare_restore(backup, &mut Counts::default(), &mut Counts::default())
    // 2026-12-20：对外返回的历史快照仍可重新校验。
    prepare_stored_backup(backup)
}

// 2026-12-20：本机回退点进入预览前不能先清洗一次，否则会丢失原始数量和校验依据。
fn raw_snapshot(db: &Database, id: i64) -> CommandResult<WorkspaceBackup> {
    let json: Option<String> = db.lock()?.query_row(
        "SELECT backup_json FROM workspace_backups WHERE id = ?1", [id], |row| row.get(0),
    ).optional().map_err(message)?;
    let backup = serde_json::from_str(&json.ok_or_else(|| "本机回退点不存在".to_string())?).map_err(message)?;
    // prepare_restore(backup)
    Ok(backup)
}

#[tauri::command]
pub fn delete_workspace_backup(db: State<'_, Database>, id: i64) -> CommandResult<()> {
    db.lock()?.execute("DELETE FROM workspace_backups WHERE id = ?1", [id]).map_err(message)?;
    Ok(())
}

// 2026-12-10：只接受用户通过原生文件选择器选中的备份，前端使用不含路径的临时标识。
#[derive(Default)]
pub struct SelectedBackupFile(Mutex<Option<(String, PathBuf)>>);

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum BackupLocation { File { id: String }, Snapshot { id: i64 } }

#[tauri::command]
pub async fn choose_workspace_backup_file(app: AppHandle) -> CommandResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app.dialog().file().add_filter("桌面备份", &["json"]).blocking_pick_file() else { return Ok(None); };
        let path = file.into_path().map_err(message)?;
        let id = uuid::Uuid::new_v4().to_string();
        let state = app.state::<SelectedBackupFile>();
        *state.0.lock().map_err(|_| "备份文件选择状态暂不可用。")? = Some((id.clone(), path));
        Ok(Some(id))
    }).await.map_err(message)?
}

fn read_backup_location(app: &AppHandle, location: BackupLocation) -> CommandResult<WorkspaceBackup> {
    let db = app.state::<Database>();
    match location {
        // BackupLocation::Snapshot { id } => stored_backup(db.inner(), id),
        BackupLocation::Snapshot { id } => raw_snapshot(db.inner(), id),
        BackupLocation::File { id } => {
            let state = app.state::<SelectedBackupFile>();
            let path = state.0.lock().map_err(|_| "备份文件选择状态暂不可用。")?.as_ref()
                .filter(|(selected, _)| selected == &id).map(|(_, path)| path.clone()).ok_or("请重新选择备份文件。")?;
            let mut reader = BufReader::new(File::open(path).map_err(message)?);
            if reader.fill_buf().map_err(message)?.starts_with(&[0xef, 0xbb, 0xbf]) { reader.consume(3); }
            serde_json::from_reader(reader).map_err(|_| "桌面备份格式无效。原版文件请使用原版导入。".into())
        }
    }
}

#[tauri::command]
pub async fn preview_workspace_backup_location(app: AppHandle, location: BackupLocation, mode: Mode) -> CommandResult<Preview> {
    tauri::async_runtime::spawn_blocking(move || {
        let backup = read_backup_location(&app, location)?;
        preview_restore(app.state::<Database>().inner(), backup, mode)
    }).await.map_err(message)?
}

#[tauri::command]
pub async fn apply_workspace_backup_location(app: AppHandle, location: BackupLocation, mode: Mode, token: String) -> CommandResult<Applied> {
    tauri::async_runtime::spawn_blocking(move || {
        let backup = read_backup_location(&app, location)?;
        apply_restore(app.state::<Database>().inner(), backup, mode, token)
    }).await.map_err(message)?
}

#[tauri::command]
pub async fn export_workspace_backup_file(app: AppHandle, id: Option<i64>) -> CommandResult<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let name = id.map_or_else(|| "ietls4pass-backup.json".to_owned(), |id| format!("ietls4pass-snapshot-{id}.json"));
        let Some(file) = app.dialog().file().set_file_name(&name).add_filter("桌面备份", &["json"]).blocking_save_file()
            else { return Ok(false); };
        let path = file.into_path().map_err(message)?;
        let db = app.state::<Database>();
        let backup = if let Some(id) = id {
            stored_backup(db.inner(), id)?
        } else {
            let mut connection = db.lock()?;
            let transaction = connection.transaction().map_err(message)?;
            let backup = snapshot(&transaction)?;
            transaction.commit().map_err(message)?;
            backup
        };
        let temp = path.with_file_name(format!(".ietls4pass-{}.part", uuid::Uuid::new_v4()));
        let result = (|| -> CommandResult<()> {
            let file = OpenOptions::new().write(true).create_new(true).open(&temp).map_err(message)?;
            let mut writer = BufWriter::new(file);
            serde_json::to_writer(&mut writer, &backup).map_err(message)?;
            writer.flush().map_err(message)?;
            writer.get_ref().sync_all().map_err(message)?;
            drop(writer);
            fs::rename(&temp, &path).map_err(message)
        })();
        if result.is_err() { let _ = fs::remove_file(&temp); }
        result.map(|()| true)
    }).await.map_err(message)?
}

// 2026-11-28：原包先验签，再校验同计数但内容已清理的恢复结果。
#[cfg(test)]
#[test]
fn checksummed_archive_is_validated_before_cleanup() {
    let mut original = WorkspaceBackup {
        format: FORMAT.into(), records: vec![], teacher: TeacherBackup::default(), models: vec![], checksum: None,
        // 2026-12-10：保留旧版校验和清理顺序的测试夹具。
        assistant: None, checksum_version: None,
        // 2026-12-10：旧档没有题库绑定来源。
        bank_sources: vec![],
        documents: vec![Document {
            collection: "settings".into(), id: "legacy-import:recovery.drafts".into(),
            value: json!([{"suiteId": "retired"}, {"id": "ordinary"}]),
        }],
    };
    original.checksum = Some(content_hash(&original));
    // let sanitized = prepare_restore(original.clone()).unwrap();
    // let prepare = |backup| prepare_restore(backup, &mut Counts::default(), &mut Counts::default());
    // 2026-12-20：验证旧档重新导出后的校验值。
    let prepare = prepare_stored_backup;
    let sanitized = prepare(original.clone()).unwrap();
    assert_eq!(sanitized.documents[0].value, json!([{"id": "ordinary"}]));
    assert_ne!(sanitized.checksum, original.checksum);
    // assert!(prepare_restore(sanitized).is_ok());
    assert!(prepare(sanitized).is_ok());
    original.documents[0].value = json!([{"suiteId": "changed"}]);
    // assert!(prepare_restore(original).is_err());
    assert!(prepare(original).is_err());
}
