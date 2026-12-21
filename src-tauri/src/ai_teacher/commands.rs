// 2026-11-28：教师工作区命令只接受原生练习或报告的稳定身份，应用侧保持手动发起。
use super::{adapters::id_valid, contracts::*, evidence::{self, Snapshot, Source}, jobs, listening, model::{self, Destination}, repository::{self as repo, History, Job, ModelLimits, Prepared, Started}};
use crate::store::{prompts::{self, PromptDocuments}, Database};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::Mutex, time::Duration};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct Teacher {
    previews:Mutex<HashMap<String,Prepared>>,
    captures:Mutex<HashMap<String,listening::Capture>>,
}


#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AnalysisRequest {
    subject: Subject, native_id: String, mode: Mode, preferred_snapshot_id: Option<String>,
    #[serde(default)]
    evidence_ids: Vec<String>,
    #[serde(default)]
    evidence_kinds: Vec<evidence::Kind>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisPreview {
    preview_id: String, attempt_id: String, snapshot_id: String, mode: Mode,
    expires_at_ms: i64, quality: Quality, missing: Vec<Missing>, evidence_count: usize,
    external_evidence_count: usize, external_evidence: Vec<(String,evidence::Kind)>,
    destination: Option<Destination>, max_requests: u8,
    omitted_evidence_count:usize,
    payload_bytes: Option<usize>,
    input_budget_bytes: usize,
}

fn enabled(db: &Database) -> Result<(), String> {
    if !cfg!(feature = "ai-teacher") { return Err("TEACHER_FEATURE_DISABLED".into()); }
    let db = db.lock()?;
    let version: u32 = db.pragma_query_value(None,"user_version",|row| row.get(0)).map_err(|_| "TEACHER_DATABASE_UNAVAILABLE")?;
    if version != 10 { return Err("TEACHER_SCHEMA_UNAVAILABLE".into()); }
    Ok(())
}

pub fn prepare(db: &Database, subject: Subject, native_id: &str, preferred: Option<&str>) -> Result<(LearningAttempt, Snapshot), String> {
    let (mut attempt, native, audio, snapshot) = {
        let conn = db.lock()?;
        let (attempt,native) = repo::native_attempt(&conn,subject,native_id)?;
        let audio = crate::store::teacher_audio_references(&conn, &attempt)?;
        let snapshot = if let Some(id)=preferred {Some(repo::find_snapshot(&conn,&attempt.attempt_id,id)?)}
            else if subject==Subject::Listening {repo::best_snapshot(&conn,&attempt)?} else {None};
        (attempt,native,audio,snapshot)
    };
    let snapshot = match snapshot {
        Some(snapshot) => { snapshot.validate(&attempt)?; snapshot }
        None => evidence::build_snapshot(&attempt,&native,audio,None)?,
    };
    let snapshot=if subject==Subject::Listening && preferred.is_none() {
        let marks=listening::mark_entries(db,&attempt,&native)?;
        if marks.is_empty()&&snapshot.manifest.annotation_revision.is_none(){snapshot}
        else {listening::refresh(&snapshot,&attempt,&marks)?}
    }else{snapshot};
    attempt.evidence_status = EvidenceStatus { quality: snapshot.manifest.quality, missing: snapshot.manifest.missing.clone() };
    if snapshot.manifest.quality == Quality::AtAttempt {
        attempt.question.source_version = snapshot.manifest.source_version.clone();
    }
    let mut db = db.lock()?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(|_| "TEACHER_DATABASE_UNAVAILABLE")?;
    repo::verify_native(&tx,&attempt)?;
    repo::ensure_attempt(&tx,&attempt,repo::now())?;
    repo::save_snapshot(&tx,&attempt,&snapshot,repo::now())?;
    tx.commit().map_err(|_| "TEACHER_DATABASE_UNAVAILABLE")?;
    Ok((attempt,snapshot))
}

#[tauri::command]
pub fn teacher_prepare_analysis(app: AppHandle, db: State<'_, Database>, teacher: State<'_, Teacher>,
    prompt_files: State<'_, PromptDocuments>, request: AnalysisRequest) -> Result<AnalysisPreview,String> {
    enabled(&db)?;
    // 2026-11-29：正式入口只接受模型分析。旧本机报告继续从版本历史读取。
    if request.mode == Mode::LocalRules && !cfg!(any(test, feature="ai-teacher-mock")) {
        return Err("TEACHER_LOCAL_ANALYSIS_DISABLED".into());
    }
    if request.mode == Mode::LocalRules && (!request.evidence_ids.is_empty()||!request.evidence_kinds.is_empty()) {
        return Err("TEACHER_LOCAL_SCOPE_INVALID".into());
    }
    let (prompts, destination) = if request.mode == Mode::Model {
        if request.subject != Subject::Listening {return Err("TEACHER_SUBJECT_UNAVAILABLE".into());}
        let profile = model::provider(&db)?;
        (Some(model::assemble_listening_prompts(prompts::read_listening_templates(&app,&prompt_files)?)?), Some(profile.destination()?))
    } else { (None,None) };
    let (attempt, snapshot) = prepare(&db,request.subject,&request.native_id,request.preferred_snapshot_id.as_deref())?;
    // 2026-11-29：预算和最多两次请求随用户授权内容冻结，第二次用于结构修复。
    let model_limits = destination.as_ref().map(|profile| ModelLimits {
        input_budget_bytes:profile.input_budget_bytes(), max_requests:2,
    });
    let input_budget_bytes = model_limits.as_ref().map_or(model::INPUT_BUDGET, |limits| limits.input_budget_bytes);
    let (granted,omitted)=if request.mode==Mode::Model {
        listening::select_scope(&attempt,&snapshot,request.evidence_ids,&request.evidence_kinds,input_budget_bytes)?
    } else {(vec![],0)};
    // 2026-11-28：授权前显示本次冻结输入的实际字节和限额。
    let payload_bytes = if request.mode == Mode::Model {
        Some(model::listening_payload(&attempt, &snapshot, &granted,input_budget_bytes)?.len())
    } else { None };
    let mut prepared = Prepared {
        attempt,snapshot_id:snapshot.snapshot_id.clone(),mode:request.mode,
        preview_id:uuid::Uuid::new_v4().to_string(),expires_at_ms:repo::now()+600_000,input_hash:String::new(),
        prompts,destination,granted,model_limits,
    };
    prepared.input_hash = jobs::input_hash(&prepared);
    let preview = AnalysisPreview {
        preview_id:prepared.preview_id.clone(),attempt_id:prepared.attempt.attempt_id.clone(),snapshot_id:prepared.snapshot_id.clone(),
        mode:prepared.mode,expires_at_ms:prepared.expires_at_ms,quality:snapshot.manifest.quality,missing:snapshot.manifest.missing.clone(),
        evidence_count:snapshot.manifest.items.len(),external_evidence_count:prepared.granted.len(),
        external_evidence:prepared.granted.iter().filter_map(|id|snapshot.item(id).map(|item|(id.clone(),item.kind))).collect(),
        destination:prepared.destination.clone(),max_requests:prepared.model_limits.as_ref().map_or(0, |limits| limits.max_requests),
        omitted_evidence_count:omitted,payload_bytes,input_budget_bytes,
    };
    let mut previews = teacher.previews.lock().map_err(|_| "TEACHER_PREVIEW_UNAVAILABLE")?;
    previews.retain(|_, existing| existing.expires_at_ms>repo::now());
    if previews.len() >= 32 { return Err("TEACHER_TOO_MANY_PREVIEWS".into()); }
    previews.insert(prepared.preview_id.clone(),prepared);
    Ok(preview)
}

#[tauri::command]
pub fn teacher_start_analysis(app: AppHandle, db: State<'_, Database>, teacher: State<'_, Teacher>,
    prompt_files: State<'_, PromptDocuments>, attempt_id:String, preview_id:String, request_id:String, confirm_external:bool) -> Result<Started,String> {
    enabled(&db)?;
    if !id_valid(&request_id) { return Err("TEACHER_REQUEST_ID_INVALID".into()); }
    {
        let db = db.lock()?;
        if let Some(job) = repo::repeated(&db,&attempt_id,&request_id,&repo::request_digest(&preview_id,confirm_external))? { return Ok(job); }
    }
    let mut previews = teacher.previews.lock().map_err(|_| "TEACHER_PREVIEW_UNAVAILABLE")?;
    // 2026-11-28：并发重放可能已消耗同一预览，重查已提交的请求标识。
    let Some(preview) = previews.get(&preview_id).filter(|preview| preview.attempt.attempt_id==attempt_id) else {
        let conn=db.lock()?;
        return repo::repeated(&conn,&attempt_id,&request_id,&repo::request_digest(&preview_id,confirm_external))?
            .ok_or("TEACHER_PREVIEW_NOT_FOUND".into());
    };
    if preview.mode == Mode::Model {
        let current = model::assemble_listening_prompts(prompts::read_listening_templates(&app,&prompt_files)?)?;
        let destination = model::provider(&db)?.destination()?;
        if preview.prompts.as_ref()!=Some(&current) || preview.destination.as_ref()!=Some(&destination) {
            return Err("TEACHER_PREVIEW_CHANGED".into());
        }
    }
    let mut conn = db.lock()?;
    let result = repo::enqueue(&mut conn,preview,&request_id,confirm_external,repo::now())?;
    previews.remove(&preview_id);
    Ok(result)
}

#[tauri::command]
pub fn teacher_get_job(db: State<'_, Database>, attempt_id: String, job_id: String) -> Result<Job,String> {
    enabled(&db)?;
    let conn = db.lock()?;
    repo::get_job(&conn,&attempt_id,&job_id)
}

#[tauri::command]
pub fn teacher_cancel_job(db: State<'_, Database>, attempt_id: String, job_id: String, revision: i64) -> Result<Job,String> {
    enabled(&db)?;
    let mut conn = db.lock()?;
    repo::cancel(&mut conn,&attempt_id,&job_id,revision,repo::now())
}

#[tauri::command]
pub fn teacher_list_reports(db: State<'_, Database>, attempt_id: String, cursor: Option<i64>, limit: Option<u32>) -> Result<History,String> {
    enabled(&db)?;
    let conn = db.lock()?;
    repo::history(&conn,&attempt_id,cursor,limit.unwrap_or(15))
}

#[tauri::command]
pub fn teacher_get_report(db: State<'_, Database>, attempt_id: String, report_id: String) -> Result<SessionAnalysisReport,String> {
    enabled(&db)?;
    let conn = db.lock()?;
    repo::get_report(&conn,&attempt_id,&report_id)
}

#[tauri::command]
pub fn teacher_get_evidence(db: State<'_, Database>, attempt_id: String, report_id: String, evidence_id: String) -> Result<Value,String> {
    enabled(&db)?;
    let conn = db.lock()?;
    let report = repo::get_report(&conn,&attempt_id,&report_id)?;
    let snapshot = repo::find_snapshot(&conn,&attempt_id,&report.snapshot_id)?;
    let (item,text) = snapshot.resolve(&evidence_id)?;
    let reference_verified = if item.locator.source==Source::SessionAudio {
        crate::store::teacher_verify_audio_reference(&conn,&attempt_id,&item.locator.reference,&item.content_hash)?
    } else { false };
    let mut anchor = item.anchor.clone();
    if anchor.media_hash.is_some() {
        let media_verified = snapshot.manifest.items.iter().find(|media|
            media.kind == evidence::Kind::Audio && anchor.media_hash.as_ref() == Some(&media.content_hash)
            && media.locator.source == Source::SessionAudio
        ).map(|media| crate::store::teacher_verify_audio_reference(&conn,&attempt_id,&media.locator.reference,&media.content_hash))
            .transpose()?.unwrap_or(false);
        if !media_verified && !(report.subject==Subject::Listening && snapshot.manifest.quality==Quality::AtAttempt) {
            anchor.start_ms=None; anchor.end_ms=None; anchor.media_hash=None;
        }
    }
    Ok(json!({"evidenceId":item.evidence_id,"kind":item.kind,"text":text,"quality":snapshot.manifest.quality,
        "anchor":anchor,"referenceVerified":reference_verified}))
}


pub fn start_worker(app: AppHandle) {
    if !cfg!(feature = "ai-teacher") { return; }
    tauri::async_runtime::spawn(async move {
        let db = app.state::<Database>();
        if enabled(&db).is_err() { return; }
        {
            if let Ok(conn) = db.lock() { let _ = repo::restart(&conn,repo::now()); }
        }
        loop {
            let claimed = db.lock().and_then(|mut conn| repo::claim(&mut conn,repo::now()));
            if let Ok(Some(lease)) = claimed {
                let provider = if lease.request.mode==Mode::Model {model::provider(&db).ok()}else{None};
                let _ = jobs::run(&db,lease,provider.as_deref(),Duration::from_secs(180)).await;
            } else {
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        }
    });
}

// 2026-11-28：能力查询在默认构建中也可用，页面据此显示入口。
#[tauri::command]
pub fn teacher_listening_status(db:State<'_,Database>)->Value{
    let enabled=enabled(&db).is_ok();
    // 2026-11-29：仅检查本地启用项，读取状态不会发送请求。
    let configuration=enabled.then(||model::provider(&db).and_then(|provider|provider.destination()));
    let destination=configuration.as_ref().and_then(|value|value.as_ref().ok());
    let model_error=configuration.as_ref().and_then(|value|value.as_ref().err());
    json!({"enabled":enabled,"model":destination.is_some(),"mock":cfg!(feature="ai-teacher-mock"),
        "destination":destination,"modelError":model_error})
}

#[tauri::command]
pub async fn teacher_open_listening_source(app:AppHandle,request:listening::SourceRequest)->Result<listening::OpenedSource,String>{
    enabled(&app.state::<Database>())?;
    tauri::async_runtime::spawn_blocking(move||{
        let (text,capture)=listening::open(&app.state::<Database>(),request)?;
        let teacher=app.state::<Teacher>();
        let mut captures=teacher.captures.lock().map_err(|_|"TEACHER_SOURCE_MISMATCH")?;
        captures.retain(|_,row|row.expires_at_ms>repo::now());
        if captures.len()>=24 {
            let first=captures.iter().min_by_key(|(_,row)|row.expires_at_ms).map(|(id,_)|id.clone());
            if let Some(first)=first{captures.remove(&first);}
        }
        let token=uuid::Uuid::new_v4().to_string();
        let source_hash=capture.source_hash.clone();
        captures.insert(token.clone(),capture);
        Ok(listening::OpenedSource{text,token,source_hash})
    }).await.map_err(|_|"TEACHER_SOURCE_MISMATCH")?
}

#[tauri::command]
pub fn teacher_capture_listening_evidence(db:State<'_,Database>,teacher:State<'_,Teacher>,native_id:String,token:String)->Result<Quality,String>{
    enabled(&db)?;
    let capture=teacher.captures.lock().map_err(|_|"TEACHER_SOURCE_MISMATCH")?.get(&token).cloned().ok_or("TEACHER_CAPTURE_EXPIRED")?;
    listening::capture(&db,&native_id,capture)
}

// 2026-12-20：单条详情和批量摘要共用同一作答、模型报告和快照。整个判断在一次读事务内完成。
fn listening_selection(connection: &rusqlite::Connection, native_id: &str, excluded: &std::collections::HashSet<String>)
    -> Result<(LearningAttempt, Snapshot, usize, Option<SessionAnalysisReport>, bool), String> {
    let native = crate::store::listening_by_id(connection, native_id, excluded)?;
    let attempt = super::adapters::adapt_attempt(Subject::Listening, native_id, &native)?;
    let model = repo::latest_listening_model(connection, &attempt.attempt_id)?;
    let best = repo::best_snapshot(connection, &attempt)?;
    let marks = listening::marks_for_snapshot(connection, &attempt, &native, best.as_ref())?;
    let snapshot = match best {
        Some(best) => best,
        None => evidence::build_snapshot(&attempt, &native, vec![], None)?,
    };
    let stale = if let Some(report) = &model {
        let original;
        let old = if report.snapshot_id == snapshot.snapshot_id {
            &snapshot.manifest
        } else {
            original = repo::find_snapshot(connection, &attempt.attempt_id, &report.snapshot_id)?;
            &original.manifest
        };
        old.native_digest != attempt.origin.digest
            || old.annotation_revision.as_ref().map_or(!marks.is_empty(), |previous| previous != &listening::annotation_revision(&marks))
            || old.quality != snapshot.manifest.quality || old.source_version != snapshot.manifest.source_version
    } else { false };
    let shown = listening::refresh(&snapshot, &attempt, &marks)?;
    Ok((attempt, shown, marks.len(), model, stale))
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ListeningPurpose { Diagnosis, Vocabulary, Assistant }

// 2026-12-20：按消费方已有字段裁剪，过期结果只返回状态，详情仍可通过原历史入口查看。
fn listening_projection(report: &SessionAnalysisReport, purpose: ListeningPurpose) -> Value {
    let SubjectData::Listening { narrative, tips, .. } = &report.subject_data else { return Value::Null; };
    match purpose {
        ListeningPurpose::Vocabulary => json!({
            // 2026-12-21：词表需要题号和证据可靠程度，避免全节错题共用拼写标签。
            // "weaknesses": report.weaknesses.iter().map(|w| json!({"code":w.code})).collect::<Vec<_>>()
            "weaknesses": report.weaknesses.iter().map(|w| json!({
                "code": w.code, "questionId": w.question_id, "reliability": w.reliability
            })).collect::<Vec<_>>()
        }),
        ListeningPurpose::Assistant => json!({
            "reportId":report.report_id, "version":report.version, "createdAt":report.created_at,
            "model":report.provenance.model, "objective":report.facts.objective,
            "findings":&report.findings[..report.findings.len().min(8)],
            "weaknesses":&report.weaknesses[..report.weaknesses.len().min(12)]
        }),
        ListeningPurpose::Diagnosis => json!({
            "reportId":report.report_id, "createdAt":report.created_at, "mode":report.mode,
            // 2026-12-21：保留错误题号和复测方法，不携带原始答卷、标注或证据 ID。
            // "findings":report.findings.iter().map(|f| json!({"kind":f.kind,"statement":f.statement})).collect::<Vec<_>>(),
            "findings":report.findings.iter().map(|f| json!({"kind":f.kind,"statement":f.statement,
                "questionIds":f.question_ids, "verifyBy":f.verify_by})).collect::<Vec<_>>(),
            "subjectData": {
                "subject":"listening",
                "tips":tips.iter().map(|t| json!({"action":t.action,"successCriterion":t.success_criterion})).collect::<Vec<_>>(),
                "narrative":narrative.as_ref().map(|n| json!({
                    "summary":n.summary.as_ref().map(|s| json!({"statement":s.statement})),
                    "highlights":n.highlights.iter().map(|h| json!({"explanation":h.explanation,"practice":h.practice})).collect::<Vec<_>>()
                }))
            }
        }),
    }
}

pub(super) fn listening_reports(db: &Database, native_ids: &[String], purpose: ListeningPurpose) -> Result<Value, String> {
    if native_ids.len() > 64 { return Err("TEACHER_BATCH_TOO_LARGE".into()); }
    let mut rows = serde_json::Map::new();
    if native_ids.is_empty() { return Ok(Value::Object(rows)); }
    let mut connection = db.lock()?;
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let excluded = db.listening_exclusions(&tx)?;
    for id in native_ids {
        if rows.contains_key(id) { continue; }
        let row = match listening_selection(&tx, id, &excluded) {
            Ok((_, _, _, report, stale)) => {
                let report = report.filter(|_| !stale).map(|r| listening_projection(&r, purpose));
                json!({"stale":stale,"report":report})
            }
            Err(error) if error == "TEACHER_NATIVE_NOT_FOUND" => Value::Null,
            Err(error) => json!({"error":error}),
        };
        rows.insert(id.clone(), row);
    }
    Ok(Value::Object(rows))
}

#[tauri::command]
pub fn teacher_listening_reports(db: State<'_, Database>, native_ids: Vec<String>, purpose: ListeningPurpose) -> Result<Value, String> {
    enabled(&db)?;
    listening_reports(&db, &native_ids, purpose)
}

#[tauri::command]
pub fn teacher_listening_overview(db:State<'_,Database>,native_id:String)->Result<Value,String>{
    enabled(&db)?;
    // 2026-12-20：模型版与其证据快照成对读取，历史首项可以是其他模式。
    listening_overview(&db, &native_id)
}

pub(super) fn listening_overview(db: &Database, native_id: &str) -> Result<Value,String> {
    // let (attempt,native,best,history)={
    // let (attempt,native,best,history,model,original)={
    // let connection=db.lock()?;
    // // let (attempt,native)=repo::native_attempt(&connection,Subject::Listening,&native_id)?;
    // let (attempt,native)=repo::native_attempt(&connection,Subject::Listening,native_id)?;
    // let best=repo::best_snapshot(&connection,&attempt)?;
    // let history=repo::history(&connection,&attempt.attempt_id,None,1)?;
    // // (attempt,native,best,history)
    // let model = repo::latest_listening_model(&connection, &attempt.attempt_id)?;
    // let original = model.as_ref().map(|r| repo::find_snapshot(&connection, &attempt.attempt_id, &r.snapshot_id)).transpose()?;
    // (attempt,native,best,history,model,original)
    // };
    // let marks=listening::mark_entries(&db,&attempt,&native)?;
    // let snapshot=match best {
    // Some(best)=>best,
    // None=>evidence::build_snapshot(&attempt,&native,vec![],None)?,
    // };
    // let shown=listening::refresh(&snapshot,&attempt,&marks)?;
    let mut connection = db.lock()?;
    let tx = connection.transaction().map_err(|e| e.to_string())?;
    let excluded = db.listening_exclusions(&tx)?;
    let (attempt, shown, mark_count, model, stale) = listening_selection(&tx, native_id, &excluded)?;
    let history = repo::history(&tx, &attempt.attempt_id, None, 1)?;
    drop(tx);
    drop(connection);
    // let report=history.reports.first();
    // let stale=if let Some(report)=report {
    //     let connection=db.lock()?;
    //     let old=repo::find_snapshot(&connection,&attempt.attempt_id,&report.snapshot_id)?;
    //     old.manifest.annotation_revision.as_ref().map_or(!marks.is_empty(),|previous|previous!=&listening::annotation_revision(&marks))
    // let stale=if let Some(old)=original {
    // old.manifest.native_digest != attempt.origin.digest
    // || old.manifest.annotation_revision.as_ref().map_or(!marks.is_empty(),|previous|previous!=&listening::annotation_revision(&marks))
    // || old.manifest.quality!=shown.manifest.quality || old.manifest.source_version!=shown.manifest.source_version
    // }else{false};

    let counts=shown.manifest.items.iter().filter(|item|shown.shareable(item)).fold(serde_json::Map::new(),|mut counts,item|{
        if let Some(kind)=json!(item.kind).as_str() {
            let count=counts.get(kind).and_then(Value::as_u64).unwrap_or(0);
            counts.insert(kind.into(),json!(count+1));
        }
        counts
    });
    Ok(json!({"attemptId":attempt.attempt_id,"quality":shown.manifest.quality,"evidenceCount":shown.manifest.items.len(),
        // "markCount":marks.len(),"shareable":counts,"stale":stale,"history":history}))
        // "nativeId":native_id,"modelReport":model,"markCount":marks.len(),"shareable":counts,"stale":stale,"history":history}))
        "nativeId":native_id,"modelReport":model,"markCount":mark_count,"shareable":counts,"stale":stale,"history":history}))
}

#[tauri::command]
pub fn teacher_listening_states(db:State<'_,Database>)->Result<Value,String>{
    enabled(&db)?;
    let conn=db.lock()?;
    repo::listening_states(&conn)
}

#[tauri::command]
pub fn teacher_listening_manifest(db:State<'_,Database>,attempt_id:String,report_id:String)->Result<Value,String>{
    enabled(&db)?;
    let connection=db.lock()?;
    let report=repo::get_report(&connection,&attempt_id,&report_id)?;
    let job=repo::get_job(&connection,&attempt_id,&report.job_id)?;
    let snapshot=repo::find_snapshot(&connection,&attempt_id,&report.snapshot_id)?;
    let items=snapshot.manifest.items.iter().map(|item| json!({
        "evidenceId":item.evidence_id,"kind":item.kind,"questionIds":item.anchor.question_ids,
        "clipCandidate":snapshot.manifest.quality==Quality::AtAttempt && item.anchor.media_hash.is_some()
    })).collect::<Vec<_>>();
    let input_budget_bytes=job.model_calls.iter().find_map(|call|call.input_budget_bytes).unwrap_or(model::INPUT_BUDGET);
    Ok(json!({"items":items,"sourceVersion":snapshot.manifest.source_version,"markCount":snapshot.manifest.annotation_count,
        "remoteCount": (report.mode == Mode::Model && job.remote_count > 0).then_some(job.remote_count),
        "modelCalls": job.model_calls, "inputBudgetBytes": input_budget_bytes}))
}

fn clip_target(db:&Database,attempt_id:&str,report_id:&str,evidence_id:&str)->Result<(String,String,String,u64,u64),String>{
    let connection=db.lock()?;
    let report=repo::get_report(&connection,attempt_id,report_id)?;
    let snapshot=repo::find_snapshot(&connection,attempt_id,&report.snapshot_id)?;
    if report.subject!=Subject::Listening || snapshot.manifest.quality!=Quality::AtAttempt{return Err("TEACHER_CLIP_UNVERIFIED".into());}
    let item=snapshot.item(evidence_id).filter(|item|item.kind==evidence::Kind::TranscriptSentence).ok_or("TEACHER_CLIP_UNVERIFIED")?;
    let hash=item.anchor.media_hash.as_ref().ok_or("TEACHER_CLIP_UNVERIFIED")?;
    let audio=snapshot.manifest.items.iter().find(|media|media.kind==evidence::Kind::Audio &&
        media.locator.source==Source::Bank && &media.content_hash==hash).ok_or("TEACHER_CLIP_UNVERIFIED")?;
    let path=listening::decoded_path(&audio.locator.reference).ok_or("TEACHER_CLIP_UNVERIFIED")?;
    let question_key:String=connection.query_row("SELECT question_key FROM learning_attempts WHERE attempt_id=?1",[attempt_id],|row|row.get(0)).map_err(|_|"TEACHER_CLIP_UNVERIFIED")?;
    let identity:Value=serde_json::from_str(&question_key).map_err(|_|"TEACHER_CLIP_UNVERIFIED")?;
    Ok((identity[1].as_str().ok_or("TEACHER_CLIP_UNVERIFIED")?.into(),path,hash.clone(),
        item.anchor.start_ms.ok_or("TEACHER_CLIP_UNVERIFIED")?,item.anchor.end_ms.ok_or("TEACHER_CLIP_UNVERIFIED")?))
}

#[tauri::command]
pub async fn teacher_listening_clip(app:AppHandle,attempt_id:String,report_id:String,evidence_id:String,check_only:bool)->Result<tauri::ipc::Response,String>{
    enabled(&app.state::<Database>())?;
    tauri::async_runtime::spawn_blocking(move||{
        let db=app.state::<Database>();
        let (bank,path,hash,_,_)=clip_target(&db,&attempt_id,&report_id,&evidence_id)?;
        let bytes=crate::store::bank::teacher_listening_bytes(&db,&bank,&path,false)?;
        if super::hash::bytes(&bytes)!=hash {return Err("TEACHER_CLIP_UNVERIFIED".into());}
        Ok(tauri::ipc::Response::new(if check_only{vec![]}else{bytes}))
    }).await.map_err(|_|"TEACHER_CLIP_UNVERIFIED")?
}
