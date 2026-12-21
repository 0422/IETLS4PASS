// 2026-11-28：SQLite 只在领取、状态变更和报告落盘时使用短事务。
use super::{adapters::adapt_attempt, contracts::*, evidence::{Snapshot, Storage}, hash, model::{BoundPrompts, Destination}, report, taxonomy};
use rusqlite::{params, Connection, OptionalExtension, Row, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MIGRATION: &str = include_str!("../../migrations/010_ai_teacher.sql");
pub type Result<T> = std::result::Result<T, String>;
fn db<T>(result: rusqlite::Result<T>) -> Result<T> { result.map_err(|error| error.to_string()) }
fn encoded<T: Serialize>(value: &T) -> Result<String> { serde_json::to_string(value).map_err(|_| "TEACHER_ENCODING_INVALID".into()) }
fn decode<T: serde::de::DeserializeOwned>(value: &str) -> Result<T> { serde_json::from_str(value).map_err(|_| "TEACHER_STORAGE_INVALID".into()) }
fn label<T: Serialize>(value: T) -> String { json!(value).as_str().expect("enum label").to_owned() }

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |stamp| stamp.as_millis() as i64)
}

pub fn native_attempt(connection: &Connection, subject: Subject, id: &str) -> Result<(LearningAttempt, Value)> {
    let value = crate::store::teacher_native_record(connection, subject, id)?;
    let attempt = adapt_attempt(subject, id, &value)?;
    Ok((attempt, value))
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Prepared {
    pub attempt: LearningAttempt, pub snapshot_id: String, pub mode: Mode,
    pub preview_id: String, pub expires_at_ms: i64, pub input_hash: String,
    pub prompts: Option<BoundPrompts>, pub destination: Option<Destination>, pub granted: Vec<String>,
    // 2026-11-29：新任务冻结授权预算；旧任务记录保持可读和可校验。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_limits: Option<ModelLimits>,
}

// 2026-11-29：授权绑定实际输入上限和请求次数。
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelLimits {
    pub input_budget_bytes: usize,
    pub max_requests: u8,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Job {
    pub job_id: String, pub attempt_id: String, pub snapshot_id: String,
    pub state: String, pub phase: String, pub version: i64, pub revision: i64,
    pub error_code: Option<String>, pub retry_at_ms: Option<i64>, pub report_id: Option<String>,
    pub remote_count: i64, pub repair_attempted: bool,
    pub model_calls: Vec<ModelCall>,
}
// 2026-11-28：复用任务的 telemetry_json，只记录请求计数、耗时和服务端用量。
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelCallState { Responded, Rejected, Unknown, NotSent }

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelCall {
    pub elapsed_ms: u64,
    pub payload_bytes: usize,
    pub state: ModelCallState,
    pub usage: Option<crate::llm::TokenUsage>,
    // 2026-11-29：新增字段兼容已有任务和教师存档。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_budget_bytes: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub returned_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finish_reason: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Started { pub job: Job, pub reused: bool }
pub struct Lease {
    // 2026-12-19：复用教师任务租约，不让新工作区接收上次模型结果。
    pub generation: String,
    pub job: Job, pub request: Prepared, pub token: String, pub run_count: i64
}
const JOB_FIELDS: &str = "job_id,attempt_id,snapshot_id,state,phase,version_no,revision,error_code,next_run_at_ms,
    (SELECT report_id FROM ai_session_reports r WHERE r.job_id = ai_analysis_jobs.job_id),remote_count,
    coalesce(json_extract(telemetry_json,'$.repairAttempted'),0),coalesce(json_extract(telemetry_json,'$.modelCalls'),'[]')";
fn job_row(row: &Row<'_>) -> rusqlite::Result<Job> {
    let calls = serde_json::from_str(&row.get::<_, String>(12)?)
        .map_err(|error| rusqlite::Error::FromSqlConversionFailure(12, rusqlite::types::Type::Text, Box::new(error)))?;
    Ok(Job { job_id: row.get(0)?, attempt_id: row.get(1)?, snapshot_id: row.get(2)?, state: row.get(3)?,
        phase: row.get(4)?, version: row.get(5)?, revision: row.get(6)?, error_code: row.get(7)?,
        retry_at_ms: row.get(8)?, report_id: row.get(9)?, remote_count: row.get(10)?, repair_attempted: row.get(11)?,
        model_calls: calls })
}
pub fn get_job(connection: &Connection, attempt: &str, job: &str) -> Result<Job> {
    db(connection.query_row(&format!("SELECT {JOB_FIELDS} FROM ai_analysis_jobs WHERE attempt_id=?1 AND job_id=?2"),
        params![attempt,job], job_row).optional())?.ok_or("TEACHER_JOB_NOT_FOUND".into())
}

pub fn ensure_attempt(connection: &Connection, attempt: &LearningAttempt, now: i64) -> Result<()> {
    let previous: Option<String> = db(connection.query_row(
        "SELECT attempt_id FROM learning_attempts WHERE native_store=?1 AND native_id=?2",
        params![attempt.origin.store, attempt.origin.id], |row| row.get(0)).optional())?;
    if previous.is_some_and(|id| id != attempt.attempt_id) { return Err("TEACHER_ATTEMPT_ID_CONFLICT".into()); }
    let summary = json!({"title": attempt.title, "evidenceStatus": attempt.evidence_status, "objective": attempt.objective.as_ref().map(|score| json!([score.points,score.possible]))});
    db(connection.execute("INSERT INTO learning_attempts (attempt_id,subject,native_store,native_id,native_digest,adapter_version,question_key,completed_at_ms,completion_basis,summary_json,indexed_at_ms)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
        ON CONFLICT(attempt_id) DO UPDATE SET native_digest=excluded.native_digest, adapter_version=excluded.adapter_version,
        question_key=excluded.question_key, completed_at_ms=excluded.completed_at_ms, completion_basis=excluded.completion_basis,
        summary_json=excluded.summary_json",
        params![attempt.attempt_id,attempt.subject().as_str(),attempt.origin.store,attempt.origin.id,attempt.origin.digest,
            attempt.origin.adapter_version,attempt.question.key,attempt.completed_at_ms,label(attempt.completion_basis),encoded(&summary)?,now]))?;
    Ok(())
}

pub fn save_snapshot(connection: &Connection, attempt: &LearningAttempt, snapshot: &Snapshot, now: i64) -> Result<()> {
    snapshot.validate(attempt)?;
    let m = &snapshot.manifest;
    let manifest_hash = hash::json(&json!(m));
    let inserted = db(connection.execute("INSERT INTO learning_evidence_snapshots (snapshot_id,attempt_id,manifest_hash,native_digest,source_version,quality,manifest_json,created_at_ms)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT(snapshot_id) DO NOTHING",
        params![snapshot.snapshot_id,m.attempt_id,manifest_hash,m.native_digest,m.source_version,label(m.quality),encoded(m)?,now]))?;
    if inserted == 0 {
        find_snapshot(connection, &attempt.attempt_id, &snapshot.snapshot_id)?.validate(attempt)?;
        return Ok(());
    }
    for (digest, text) in &snapshot.blobs {
        db(connection.execute("INSERT INTO learning_evidence_blobs (content_hash,byte_length,data,created_at_ms)
            VALUES (?1,?2,?3,?4) ON CONFLICT(content_hash) DO NOTHING",
            params![digest,text.len() as i64,text.as_bytes(),now]))?;
    }
    for item in &m.items {
        let blob = (item.storage == Storage::Copy).then_some(&item.content_hash);
        db(connection.execute("INSERT INTO learning_evidence_items (snapshot_id,evidence_id,kind,storage,content_hash,blob_hash,locator_json,policy)
            VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
            params![snapshot.snapshot_id,item.evidence_id,label(item.kind),label(item.storage),item.content_hash,blob,encoded(item)?,label(item.policy)]))?;
    }
    Ok(())
}

pub fn find_snapshot(connection: &Connection, attempt: &str, id: &str) -> Result<Snapshot> {
    let text: String = db(connection.query_row("SELECT manifest_json FROM learning_evidence_snapshots
        WHERE snapshot_id=?1 AND attempt_id=?2", params![id,attempt], |row| row.get(0)).optional())?.ok_or("TEACHER_SNAPSHOT_NOT_FOUND")?;
    let mut statement = db(connection.prepare("SELECT DISTINCT b.content_hash,b.data FROM learning_evidence_items i
        JOIN learning_evidence_blobs b ON b.content_hash=i.blob_hash WHERE i.snapshot_id=?1"))?;
    let rows = db(statement.query_map([id], |row| Ok((row.get::<_,String>(0)?, row.get::<_,Vec<u8>>(1)?))))?;
    let mut blobs = std::collections::BTreeMap::new();
    for row in rows {
        let (key,value) = db(row)?;
        blobs.insert(key, String::from_utf8(value).map_err(|_| "EVIDENCE_BLOB_INVALID")?);
    }
    let snapshot = Snapshot { snapshot_id: id.into(), manifest: decode(&text)?, blobs };
    if snapshot.snapshot_id != format!("snap_{}", hash::json(&json!(snapshot.manifest))) {
        return Err("EVIDENCE_MANIFEST_INVALID".into());
    }
    for item in &snapshot.manifest.items { snapshot.resolve(&item.evidence_id)?; }
    Ok(snapshot)
}

// 2026-11-28：历史打开优先复用已保存的原版证据，当前参考不覆盖它。
pub fn best_snapshot(connection:&Connection,attempt:&LearningAttempt)->Result<Option<Snapshot>>{
    let id:Option<String>=db(connection.query_row("SELECT snapshot_id FROM learning_evidence_snapshots WHERE attempt_id=?1 AND native_digest=?2
        ORDER BY CASE quality WHEN 'at_attempt' THEN 0 WHEN 'current_reference' THEN 1 ELSE 2 END,
        CASE WHEN json_extract(manifest_json,'$.annotationRevision') IS NULL THEN 0 ELSE 1 END,
        created_at_ms DESC,snapshot_id LIMIT 1",params![attempt.attempt_id,attempt.origin.digest],|row|row.get(0)).optional())?;
    id.map(|id|find_snapshot(connection,&attempt.attempt_id,&id)).transpose()
}

pub fn listening_states(connection:&Connection)->Result<Value>{
    // 2026-11-29：旧本机事实记录保留在版本历史，列表按真实分析状态显示。
    let mut statement=db(connection.prepare("SELECT a.native_id,
        (SELECT j.state FROM ai_analysis_jobs j WHERE j.attempt_id=a.attempt_id AND j.mode='model' ORDER BY j.version_no DESC LIMIT 1),
        EXISTS(SELECT 1 FROM ai_session_reports r JOIN ai_analysis_jobs j ON j.job_id=r.job_id
            WHERE r.attempt_id=a.attempt_id AND j.mode='model')
        FROM learning_attempts a WHERE subject='listening'"))?;
    let rows=db(statement.query_map([],|row|Ok((row.get::<_,String>(0)?,row.get::<_,Option<String>>(1)?,row.get::<_,bool>(2)?))))?;
    let mut output=serde_json::Map::new();
    for row in rows {let (id,state,report)=db(row)?;output.insert(id,json!({"state":state,"hasReport":report}));}
    Ok(Value::Object(output))
}

pub fn request_digest(preview: &str, confirm: bool) -> String { hash::json(&json!([preview, confirm])) }

pub fn repeated(connection: &Connection, attempt: &str, request: &str, digest: &str) -> Result<Option<Started>> {
    let existing: Option<(String,String)> = db(connection.query_row("SELECT job_id,request_digest FROM ai_analysis_jobs WHERE attempt_id=?1 AND request_id=?2",
        params![attempt,request], |row| Ok((row.get(0)?,row.get(1)?))).optional())?;
    existing.map(|(job_id, saved)| {
        if saved != digest { return Err("TEACHER_REQUEST_CONFLICT".into()); }
        Ok(Started { job: get_job(connection, attempt, &job_id)?, reused: true })
    }).transpose()
}

pub fn enqueue(connection: &mut Connection, request: &Prepared, request_id: &str, confirm: bool, now: i64) -> Result<Started> {
    let tx = db(connection.transaction_with_behavior(TransactionBehavior::Immediate))?;
    let attempt_id = &request.attempt.attempt_id;
    let digest = request_digest(&request.preview_id, confirm);
    if let Some(reused) = repeated(&tx, attempt_id, request_id, &digest)? { return Ok(reused); }
    if now >= request.expires_at_ms { return Err("TEACHER_PREVIEW_EXPIRED".into()); }
    if (request.mode == Mode::Model) != confirm { return Err("TEACHER_CONFIRMATION_REQUIRED".into()); }
    verify_native(&tx, &request.attempt)?;
    let snapshot = find_snapshot(&tx, attempt_id, &request.snapshot_id)?;
    snapshot.validate(&request.attempt)?;
    if request.mode == Mode::Model { snapshot.projection(&request.granted)?; }
    let active: bool = db(tx.query_row("SELECT EXISTS(SELECT 1 FROM ai_analysis_jobs WHERE attempt_id=?1 AND
        state IN ('queued','running','retry_wait','cancel_requested'))", [attempt_id], |row| row.get(0)))?;
    if active { return Err("TEACHER_ATTEMPT_BUSY".into()); }
    let version: i64 = db(tx.query_row("UPDATE learning_attempts SET next_analysis_version=next_analysis_version+1
        WHERE attempt_id=?1 RETURNING next_analysis_version-1", [attempt_id], |row| row.get(0)))?;
    let id = uuid::Uuid::new_v4().to_string();
    db(tx.execute("INSERT INTO ai_analysis_jobs
        (job_id,attempt_id,snapshot_id,version_no,request_id,request_digest,input_hash,mode,state,phase,dispatch_state,request_json,created_at_ms,updated_at_ms)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,'queued','queued','not_sent',?9,?10,?10)",
        params![id,attempt_id,request.snapshot_id,version,request_id,digest,request.input_hash,label(request.mode),encoded(request)?,now]))?;
    let job = get_job(&tx, attempt_id, &id)?;
    db(tx.commit())?;
    Ok(Started { job, reused: false })
}

pub fn verify_native(connection: &Connection, expected: &LearningAttempt) -> Result<()> {
    let (actual, _) = native_attempt(connection, expected.subject(), &expected.origin.id)?;
    if actual.origin.digest != expected.origin.digest { return Err("TEACHER_NATIVE_CHANGED".into()); }
    Ok(())
}

pub fn recover(connection: &Connection, now: i64) -> Result<()> {
    db(connection.execute("UPDATE ai_analysis_jobs SET
        state = CASE WHEN state='cancel_requested' THEN 'canceled' WHEN mode='model' THEN 'interrupted'
            WHEN run_count<2 THEN 'queued' ELSE 'failed' END,
        phase=CASE WHEN state='running' AND mode='local_rules' AND run_count<2 THEN 'queued' ELSE 'done' END,
        error_code=CASE WHEN state='cancel_requested' THEN NULL WHEN mode='model' THEN 'MODEL_OUTCOME_UNKNOWN'
            WHEN run_count>=2 THEN 'TEACHER_ATTEMPTS_EXHAUSTED' ELSE NULL END,
        lease_token=NULL,lease_until_ms=NULL,next_run_at_ms=NULL,revision=revision+1,updated_at_ms=?1
        WHERE state IN ('running','cancel_requested') AND lease_until_ms<=?1", [now]))?;
    db(connection.execute("UPDATE ai_analysis_jobs SET state='interrupted',phase='done',
        error_code='TEACHER_CONFIRMATION_EXPIRED',next_run_at_ms=NULL,revision=revision+1,updated_at_ms=?1
        WHERE mode='model' AND state IN ('queued','retry_wait') AND json_extract(request_json,'$.expiresAtMs')<=?1", [now]))?;
    Ok(())
}

pub fn restart(connection: &Connection, now: i64) -> Result<()> {
    // 已持租约的任务由到期栅栏处理，避免另一个进程仍在执行时抢占。
    db(connection.execute("UPDATE ai_analysis_jobs SET state='interrupted',phase='done',error_code='TEACHER_CONFIRMATION_REQUIRED',
        next_run_at_ms=NULL,revision=revision+1,updated_at_ms=?1 WHERE mode='model' AND state IN ('queued','retry_wait')", [now]))?;
    recover(connection, now)
}

pub fn claim(connection: &mut Connection, now: i64) -> Result<Option<Lease>> {
    let tx = db(connection.transaction_with_behavior(TransactionBehavior::Immediate))?;
    recover(&tx, now)?;
    let next: Option<(String,String,i64,String)> = db(tx.query_row("SELECT job_id,attempt_id,run_count,request_json
        FROM ai_analysis_jobs WHERE (state='queued' OR (state='retry_wait' AND next_run_at_ms<=?1))
        AND NOT EXISTS(SELECT 1 FROM ai_analysis_jobs WHERE state IN ('running','cancel_requested'))
        ORDER BY created_at_ms,job_id LIMIT 1", [now],
        |row| Ok((row.get(0)?,row.get(1)?,row.get(2)?,row.get(3)?))).optional())?;
    let Some((id,attempt,count,raw)) = next else { db(tx.commit())?; return Ok(None); };
    let Ok(request) = decode(&raw) else {
        db(tx.execute("UPDATE ai_analysis_jobs SET state='failed',phase='done',error_code='TEACHER_STORAGE_INVALID',
            next_run_at_ms=NULL,revision=revision+1,updated_at_ms=?2 WHERE job_id=?1", params![id,now]))?;
        db(tx.commit())?;
        return Ok(None);
    };
    let token = uuid::Uuid::new_v4().to_string();
    db(tx.execute("UPDATE ai_analysis_jobs SET state='running',phase='preflight',run_count=run_count+1,
        lease_token=?2,lease_until_ms=?3,next_run_at_ms=NULL,revision=revision+1,updated_at_ms=?4,error_code=NULL WHERE job_id=?1",
        params![id,token,now+30_000,now]))?;
    let job = get_job(&tx, &attempt, &id)?;
    let generation = crate::store::generation_of(&tx)?;
    db(tx.commit())?;
    // Ok(Some(Lease { job, request, token, run_count:count+1 }))
    Ok(Some(Lease { generation, job, request, token, run_count:count+1 }))
}

pub fn phase(connection: &Connection, lease: &Lease, name: &str, now: i64) -> Result<bool> {
    set_phase(connection,lease,name,false,false,now)
}

pub fn dispatch(connection: &Connection, lease: &Lease, repair: bool, now: i64) -> Result<bool> {
    set_phase(connection,lease,"requesting",true,repair,now)
}

fn set_phase(connection: &Connection, lease: &Lease, name: &str, dispatch: bool, repair: bool, now: i64) -> Result<bool> {
    let changed = db(connection.execute("UPDATE ai_analysis_jobs SET phase=?3,
        remote_count=remote_count+?4,dispatch_state=CASE WHEN ?4=1 THEN 'maybe_sent' ELSE dispatch_state END,
        revision=revision+1,updated_at_ms=?5,lease_until_ms=?5+30000,
        telemetry_json=CASE WHEN ?6 THEN json_set(telemetry_json,'$.repairAttempted',1) ELSE telemetry_json END
        WHERE job_id=?1 AND lease_token=?2 AND state='running' AND lease_until_ms>?5 AND remote_count+?4<=2",
        params![lease.job.job_id,lease.token,name,i64::from(dispatch),now,repair]))?;
    Ok(changed == 1)
}

pub fn heartbeat(connection: &Connection, lease: &Lease, now: i64) -> Result<bool> {
    let changed = db(connection.execute("UPDATE ai_analysis_jobs SET lease_until_ms=?3+30000
        WHERE job_id=?1 AND lease_token=?2 AND state='running' AND lease_until_ms>?3", params![lease.job.job_id,lease.token,now]))?;
    Ok(changed == 1)
}

pub fn record_model_call(connection: &Connection, lease: &Lease, call: &ModelCall, now: i64) -> Result<()> {
    let updated = db(connection.execute("UPDATE ai_analysis_jobs SET telemetry_json=json_insert(
        json_insert(telemetry_json,'$.modelCalls',json('[]')), '$.modelCalls[#]', json(?3))
        WHERE job_id=?1 AND lease_token=?2 AND state IN ('running','cancel_requested') AND lease_until_ms>?4
        AND coalesce(json_array_length(telemetry_json,'$.modelCalls'),0)<remote_count",
        params![lease.job.job_id,lease.token,encoded(call)?,now]))?;
    if updated == 1 { Ok(()) } else { Err("TEACHER_LEASE_LOST".into()) }
}

pub fn finish(connection: &Connection, lease: &Lease, state: &str, code: Option<&str>, retry: Option<i64>, now: i64) -> Result<()> {
    db(connection.execute("UPDATE ai_analysis_jobs SET
        state=CASE WHEN state='cancel_requested' THEN 'canceled' ELSE ?3 END,
        phase=CASE WHEN state='running' AND ?3='retry_wait' THEN 'queued' ELSE 'done' END,
        error_code=CASE WHEN state='cancel_requested' THEN NULL ELSE ?4 END,
        next_run_at_ms=CASE WHEN state='running' THEN ?5 ELSE NULL END,
        lease_token=NULL,lease_until_ms=NULL,revision=revision+1,updated_at_ms=?6
        WHERE job_id=?1 AND lease_token=?2 AND lease_until_ms>?6 AND state IN ('running','cancel_requested')",
        params![lease.job.job_id,lease.token,state,code,retry,now]))?;
    Ok(())
}

pub fn cancel(connection: &mut Connection, attempt: &str, job: &str, revision: i64, now: i64) -> Result<Job> {
    let tx = db(connection.transaction_with_behavior(TransactionBehavior::Immediate))?;
    let previous = get_job(&tx,attempt,job)?;
    if !matches!(previous.state.as_str(), "queued" | "retry_wait" | "running") { return Ok(previous); }
    if previous.revision != revision { return Err("TEACHER_JOB_REVISION_CONFLICT".into()); }
    db(tx.execute("UPDATE ai_analysis_jobs SET
        state=CASE WHEN state='running' THEN 'cancel_requested' ELSE 'canceled' END,
        phase=CASE WHEN state='running' THEN phase ELSE 'done' END,
        next_run_at_ms=NULL,error_code=NULL,revision=revision+1,updated_at_ms=?3
        WHERE job_id=?1 AND attempt_id=?2", params![job,attempt,now]))?;
    let current = get_job(&tx,attempt,job)?;
    db(tx.commit())?;
    Ok(current)
}

pub fn commit_report(connection: &mut Connection, lease: &Lease, snapshot: &Snapshot, report: &SessionAnalysisReport, now: i64) -> Result<()> {
    validate_report(&lease.request.attempt, snapshot, report, &lease.request.granted)?;
    if report.job_id != lease.job.job_id || report.version != lease.job.version
        || report.mode != lease.request.mode || report.provenance.input_hash != lease.request.input_hash
        || report.provenance.prompt_fingerprint != lease.request.prompts.as_ref().map(|prompts| prompts.fingerprint.clone())
        || report.provenance.prompts.as_slice() != lease.request.prompts.as_ref().map_or(&[][..], |prompts| prompts.documents.as_slice())
        || report.provenance.model.as_ref() != lease.request.destination.as_ref().map(|destination| &destination.model) {
        return Err("REPORT_REQUEST_MISMATCH".into());
    }
    let tx = db(connection.transaction_with_behavior(TransactionBehavior::Immediate))?;
    crate::store::require_generation(&tx, &lease.generation)?;
    verify_native(&tx, &lease.request.attempt)?;
    let actual = get_job(&tx,&lease.job.attempt_id,&lease.job.job_id)?;
    if report.provenance.repair_used != actual.repair_attempted { return Err("REPORT_REQUEST_MISMATCH".into()); }
    let change = db(tx.execute("UPDATE ai_analysis_jobs SET state='succeeded',phase='done',dispatch_state='response_committed',
        lease_token=NULL,lease_until_ms=NULL,revision=revision+1,updated_at_ms=?3
        WHERE job_id=?1 AND lease_token=?2 AND state='running' AND lease_until_ms>?3",
        params![lease.job.job_id,lease.token,now]))?;
    if change != 1 { return Err("TEACHER_LEASE_LOST".into()); }
    insert_report(&tx, report, now)?;
    db(tx.commit())
}

fn insert_report(connection: &Connection, report: &SessionAnalysisReport, now: i64) -> Result<()> {
    db(connection.execute("INSERT INTO ai_session_reports
        (report_id,job_id,attempt_id,snapshot_id,version_no,schema_version,taxonomy_version,report_hash,report_json,created_at_ms)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![report.report_id,report.job_id,report.attempt_id,report.snapshot_id,report.version,report.schema_version,
            report.provenance.taxonomy_version,hash::json(&json!(report)),encoded(report)?,now]))?;
    for item in &report.weaknesses {
        let finding = report.findings.iter().find(|finding| finding.id == item.finding_id).ok_or("REPORT_FINDING_UNKNOWN")?;
        let id = hash::json(&json!([report.report_id,item]));
        db(connection.execute("INSERT INTO ai_weakness_observations
            (observation_id,report_id,attempt_id,taxonomy_code,question_id,finding_id,reliability,evidence_ids_json)
            VALUES (?1,?2,?3,?4,?5,?6,?7,?8)", params![
                id,report.report_id,report.attempt_id,item.code,item.question_id,item.finding_id,label(item.reliability),encoded(&finding.evidence_ids)?
            ]))?;
    }
    Ok(())
}

pub fn validate_report(attempt: &LearningAttempt, snapshot: &Snapshot, report: &SessionAnalysisReport, granted: &[String]) -> Result<()> {
    if !super::schema::report(&json!(report)){return Err("REPORT_SCHEMA_INVALID".into());}
    snapshot.validate(attempt)?;
    let s1=report.mode==Mode::Model && report.subject==Subject::Listening && report.provenance.prompts.len()==3;
    let version=if s1{taxonomy::LISTENING_VERSION}else{taxonomy::VERSION};
    let narrative=if s1{
        let SubjectData::Listening{narrative:Some(narrative),..}=&report.subject_data else{return Err("REPORT_LISTENING_NARRATIVE_INVALID".into());};
        report::validate_narrative(narrative,snapshot,&report.findings,granted)?;
        Some(narrative.clone())
    }else{None};
    if report.schema_version != 1 || report.attempt_id != attempt.attempt_id || report.snapshot_id != snapshot.snapshot_id
        || report.version <= 0 || report.subject != attempt.subject() || super::adapters::date(&report.created_at).is_none()
        || report.report_id != format!("rep_{}", hash::json(&json!([report.job_id,report.version])))
        || report.provenance.adapter_version != attempt.origin.adapter_version || report.provenance.taxonomy_version != version
        || !hash::valid(&report.provenance.input_hash)
        || report.facts != (Facts { completed_at: attempt.completed_at.clone(), objective: attempt.objective.clone() })
        || report.subject_data != report::listening_subject_data(attempt,snapshot,&report.findings,narrative,granted)
        || report.evidence_status != (EvidenceStatus { quality: snapshot.manifest.quality, missing: snapshot.manifest.missing.clone() }) {
        return Err("REPORT_FACTS_OR_IDENTITY_INVALID".into());
    }
    let provenance = &report.provenance;
    // 2026-11-29：略过说明只属于逐项校验的正式听力报告。
    if !s1 && !provenance.omissions.is_empty() { return Err("REPORT_PROVENANCE_INVALID".into()); }
    if report.mode == Mode::Model {
        if provenance.model.as_deref().is_none_or(str::is_empty)
            || provenance.prompt_fingerprint.as_deref().is_none_or(|hash| !super::hash::valid(hash))
            || provenance.prompts.len() != if s1{3}else{2} || provenance.prompts[0].id != crate::store::prompts::TEACHER_SYSTEM
            || provenance.prompts[1].id != crate::store::prompts::TEACHER_REPAIR
            || s1 && provenance.prompts[2].id!=crate::store::prompts::TEACHER_LISTENING
            || provenance.prompts.iter().any(|doc| doc.revision.is_empty() || !hash::valid(&doc.content_hash)) {
            return Err("REPORT_PROVENANCE_INVALID".into());
        }
        snapshot.projection(granted)?;
    } else if provenance.model.is_some() || provenance.prompt_fingerprint.is_some() || !provenance.prompts.is_empty()
        || provenance.repair_used || !granted.is_empty() {
        return Err("REPORT_PROVENANCE_INVALID".into());
    }
    let candidate = Candidate { findings: report.findings.clone(), weaknesses: report.weaknesses.clone() };
    if report.mode == Mode::LocalRules && candidate != report::local_candidate(attempt, snapshot) {
        return Err("REPORT_LOCAL_FACTS_INVALID".into());
    }
    report::validate_findings_version(attempt,snapshot,&candidate,(report.mode==Mode::Model).then_some(granted),version)
}

pub fn get_report(connection: &Connection, attempt: &str, id: &str) -> Result<SessionAnalysisReport> {
    let (text, checksum): (String,String) = db(connection.query_row("SELECT report_json,report_hash FROM ai_session_reports
        WHERE attempt_id=?1 AND report_id=?2", params![attempt,id], |row| Ok((row.get(0)?,row.get(1)?))).optional())?.ok_or("TEACHER_REPORT_NOT_FOUND")?;
    let report: SessionAnalysisReport = decode(&text)?;
    if hash::json(&json!(report)) != checksum { return Err("TEACHER_REPORT_HASH_INVALID".into()); }
    Ok(report)
}

// 2026-12-20：从本次作答已发布的模型报告中选最高版本，独立于全模式历史分页。
pub fn latest_listening_model(connection: &Connection, attempt: &str) -> Result<Option<SessionAnalysisReport>> {
    let row = db(connection.query_row(
        "SELECT r.report_id, r.snapshot_id, r.version_no FROM ai_session_reports r
         JOIN ai_analysis_jobs j ON j.job_id = r.job_id AND j.attempt_id = r.attempt_id
         WHERE r.attempt_id = ?1 AND j.mode = 'model' ORDER BY r.version_no DESC LIMIT 1",
        [attempt], |r| Ok((r.get::<_,String>(0)?, r.get::<_,String>(1)?, r.get::<_,i64>(2)?)),
    ).optional())?;
    let Some((id, snapshot, version)) = row else { return Ok(None); };
    let report = get_report(connection, attempt, &id)?;
    if report.subject != Subject::Listening || report.mode != Mode::Model || report.attempt_id != attempt
        || report.report_id != id || report.snapshot_id != snapshot || report.version != version {
        return Err("REPORT_PROVENANCE_INVALID".into());
    }
    Ok(Some(report))
}

#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct History { pub reports: Vec<SessionAnalysisReport>, pub next_cursor: Option<i64>, pub active_job: Option<Job>, pub last_job: Option<Job> }
pub fn history(connection: &Connection, attempt: &str, cursor: Option<i64>, limit: u32) -> Result<History> {
    let limit = limit.clamp(1,50) as usize;
    let mut query = db(connection.prepare("SELECT report_id FROM ai_session_reports
        WHERE attempt_id=?1 AND (?2 IS NULL OR version_no<?2) ORDER BY version_no DESC LIMIT ?3"))?;
    let rows = db(query.query_map(params![attempt,cursor,(limit+1) as i64], |row| row.get::<_,String>(0)))?;
    let ids = db(rows.collect::<rusqlite::Result<Vec<_>>>())?;
    let reports = ids.iter().take(limit).map(|id| get_report(connection,attempt,id)).collect::<Result<Vec<_>>>()?;
    let next_cursor = if ids.len() > limit { reports.last().map(|report| report.version) } else { None };
    let latest = |active: bool| db(connection.query_row(&format!("SELECT {JOB_FIELDS} FROM ai_analysis_jobs WHERE attempt_id=?1
        AND (?2=0 OR state IN ('queued','running','retry_wait','cancel_requested')) ORDER BY version_no DESC LIMIT 1"),
        params![attempt,active],job_row).optional());
    Ok(History { reports,next_cursor,active_job:if cursor.is_none() { latest(true)? } else { None },last_job:if cursor.is_none() { latest(false)? } else { None } })
}


