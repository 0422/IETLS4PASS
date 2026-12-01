// 2026-11-28：任务持有租约，远端等待在数据库锁外，可取消且有次数上限。
use super::{contracts::*, evidence::Snapshot, hash, model::{self, Failure, ModelRequest, Provider}, report, repository::{self as repo, Lease, Prepared}, taxonomy};
use crate::store::Database;
use serde_json::json;
use std::time::{Duration, Instant};

pub fn input_hash(request: &Prepared) -> String {
    let input = json!([request.attempt.origin.digest, request.snapshot_id, request.mode, request.granted,
        request.prompts.as_ref().map(|p| &p.fingerprint), request.destination, 1, taxonomy_version(request)]);
    // 2026-11-29：新授权包含输入预算和请求次数，历史指纹沿用原算法。
    if let Some(limits) = &request.model_limits {
        hash::json(&json!([input, limits]))
    } else {
        hash::json(&input)
    }
}

fn taxonomy_version(request:&Prepared)->&'static str {
    if request.attempt.subject()==Subject::Listening && request.prompts.as_ref().is_some_and(|p|p.documents.len()==3) {
        taxonomy::LISTENING_VERSION
    }else{taxonomy::VERSION}
}

#[cfg(test)]
pub fn make_report(lease: &Lease, snapshot: &Snapshot, candidate: Candidate, repair_used:bool, now: i64) -> Result<SessionAnalysisReport, String> {
    make_report_with_narrative(lease,snapshot,candidate,None,vec![],repair_used,now)
}

fn make_report_with_narrative(lease: &Lease, snapshot: &Snapshot, candidate: Candidate,narrative:Option<ListeningNarrative>,
    omissions:Vec<ReportOmission>, repair_used:bool, now: i64) -> Result<SessionAnalysisReport, String> {
    let request = &lease.request;
    let attempt = &request.attempt;
    let subject_data = report::listening_subject_data(attempt, snapshot, &candidate.findings,narrative,&request.granted);
    Ok(SessionAnalysisReport {
        schema_version: 1, report_id: format!("rep_{}", hash::json(&json!([lease.job.job_id, lease.job.version]))),
        attempt_id: attempt.attempt_id.clone(), snapshot_id: snapshot.snapshot_id.clone(),
        job_id: lease.job.job_id.clone(), version: lease.job.version, subject: attempt.subject(),
        created_at: report::timestamp(now)?, mode: request.mode,
        provenance: Provenance {
            adapter_version: attempt.origin.adapter_version.clone(), taxonomy_version: taxonomy_version(request).into(),
            input_hash: request.input_hash.clone(), prompt_fingerprint: request.prompts.as_ref().map(|p| p.fingerprint.clone()),
            prompts: request.prompts.as_ref().map(|p| p.documents.clone()).unwrap_or_default(),
            repair_used, model: request.destination.as_ref().map(|d| d.model.clone()),
            omissions,
        },
        evidence_status: EvidenceStatus { quality: snapshot.manifest.quality, missing: snapshot.manifest.missing.clone() },
        facts: Facts { completed_at: attempt.completed_at.clone(), objective: attempt.objective.clone() },
        findings: candidate.findings, weaknesses: candidate.weaknesses, subject_data,
    })
}

enum Execution {
    Failed(&'static str), InvalidModelOutput(String), Interrupted(&'static str), Retry(&'static str), Canceled,
}

async fn execute(db: &Database, lease: &Lease, provider: Option<&dyn Provider>, max_duration: Duration)
    -> Result<(Snapshot, Candidate,Option<ListeningNarrative>,Vec<ReportOmission>), Execution> {
    let request = &lease.request;
    let snapshot = {
        let db = db.lock().map_err(|_| Execution::Retry("TEACHER_DATABASE_UNAVAILABLE"))?;
        repo::verify_native(&db, &request.attempt).map_err(|_| Execution::Failed("TEACHER_NATIVE_CHANGED"))?;
        repo::find_snapshot(&db, &request.attempt.attempt_id, &request.snapshot_id)
            .map_err(|_| Execution::Failed("TEACHER_SNAPSHOT_INVALID"))?
    };
    snapshot.validate(&request.attempt).map_err(|_| Execution::Failed("TEACHER_SNAPSHOT_INVALID"))?;
    if request.input_hash != input_hash(request) { return Err(Execution::Failed("TEACHER_REQUEST_INVALID")); }
    if request.mode == Mode::LocalRules {
        return Ok((snapshot.clone(), report::local_candidate(&request.attempt, &snapshot),None,vec![]));
    }
    let provider = provider.ok_or(Execution::Interrupted("MODEL_UNAVAILABLE"))?;
    let prompts = request.prompts.as_ref().ok_or(Execution::Failed("PROMPT_BINDING_MISSING"))?;
    if !prompts.intact() { return Err(Execution::Failed("PROMPT_BINDING_INVALID")); }
    let destination = provider.destination().map_err(|_| Execution::Interrupted("MODEL_UNAVAILABLE"))?;
    if request.destination.as_ref() != Some(&destination) {
        return Err(Execution::Interrupted("MODEL_DESTINATION_CHANGED"));
    }
    let listening=taxonomy_version(request)==taxonomy::LISTENING_VERSION;
    // 2026-11-29：一次授权仅派发一次，输出不合格时交由用户决定是否重新分析。
    let input_budget_bytes = request.model_limits.as_ref().map_or(model::INPUT_BUDGET, |limits| limits.input_budget_bytes);
    let max_requests = request.model_limits.as_ref().map_or(2, |limits| limits.max_requests);
    if lease.job.remote_count >= i64::from(max_requests) {
        return Err(Execution::Interrupted("MODEL_OUTCOME_UNKNOWN"));
    }
    let payload = if listening {model::listening_payload(&request.attempt,&snapshot,&request.granted,input_budget_bytes)}
        else {model::payload(request.attempt.subject(), snapshot.projection(&request.granted)
            .map_err(|_| Execution::Failed("EVIDENCE_SCOPE_DENIED"))?)}
        .map_err(|_| Execution::Failed("MODEL_INPUT_BUDGET"))?;
    let start = Instant::now();
    for repair in [false, true].into_iter().take(usize::from(max_requests)) {
        let time = repo::now();
        if time >= request.expires_at_ms { return Err(Execution::Interrupted("TEACHER_CONFIRMATION_EXPIRED")); }
        let published = {
            let db = db.lock().map_err(|_| Execution::Interrupted("TEACHER_DATABASE_UNAVAILABLE"))?;
            repo::dispatch(&db, lease, repair, time).map_err(|_| Execution::Interrupted("TEACHER_DISPATCH_FAILED"))?
        };
        if !published { return Err(Execution::Canceled); }
        let request_started = Instant::now();
        let mut future = provider.complete(ModelRequest { system: prompts.system.clone(), payload: payload.clone(),
            repair: repair.then(|| prompts.repair.clone()) });
        let response = loop {
            let available = max_duration.saturating_sub(start.elapsed());
            if available.is_zero() { break Err(Execution::Interrupted("MODEL_OUTCOME_UNKNOWN")); }
            match tokio::time::timeout(available.min(Duration::from_millis(500)), &mut future).await {
                Ok(value) => break Ok(value),
                Err(_) => {
                    let db = db.lock().map_err(|_| Execution::Interrupted("MODEL_OUTCOME_UNKNOWN"))?;
                    if !repo::heartbeat(&db, lease, repo::now()).map_err(|_| Execution::Interrupted("MODEL_OUTCOME_UNKNOWN"))? {
                        break Err(Execution::Canceled);
                    }
                }
            }
        };
        // 2026-11-28：每次派发独立保留耗时。超时或取消后的远端结果保持未知。
        let (state, usage, returned_model, finish_reason) = match &response {
            Ok(Ok(reply)) => (repo::ModelCallState::Responded, reply.usage.clone(), reply.returned_model.clone(), reply.finish_reason.clone()),
            Ok(Err(Failure::NotSent)) => (repo::ModelCallState::NotSent, None, None, None),
            Ok(Err(Failure::Rejected(_))) => (repo::ModelCallState::Rejected, None, None, None),
            _ => (repo::ModelCallState::Unknown, None, None, None),
        };
        {
            let db = db.lock().map_err(|_| Execution::Interrupted("MODEL_OUTCOME_UNKNOWN"))?;
            repo::record_model_call(&db, lease, &repo::ModelCall {
                elapsed_ms: request_started.elapsed().as_millis() as u64, payload_bytes: payload.len(), state, usage,
                input_budget_bytes:request.model_limits.as_ref().map(|limits|limits.input_budget_bytes), returned_model, finish_reason,
            }, repo::now()).map_err(|_| Execution::Interrupted("MODEL_TELEMETRY_UNAVAILABLE"))?;
        }
        let output = match response? {
            Ok(reply) if reply.finish_reason.as_deref()==Some("length") => return Err(Execution::Failed("MODEL_OUTPUT_TRUNCATED")),
            Ok(reply) if reply.finish_reason.as_deref()==Some("content_filter") => return Err(Execution::Failed("MODEL_CONTENT_FILTERED")),
            Ok(reply) => reply.content.ok_or(Execution::Failed("MODEL_CONTENT_MISSING"))?,
            Err(Failure::Unknown) => return Err(Execution::Interrupted("MODEL_OUTCOME_UNKNOWN")),
            Err(Failure::NotSent) if max_requests>1 && !repair && lease.run_count < 2 && lease.job.remote_count == 0 =>
                return Err(Execution::Retry("MODEL_NOT_SENT")),
            Err(Failure::NotSent) => return Err(Execution::Failed("MODEL_NOT_SENT")),
            Err(Failure::Rejected(reason)) => return Err(Execution::Failed(reason)),
        };
        {
            let db = db.lock().map_err(|_| Execution::Interrupted("MODEL_OUTCOME_UNKNOWN"))?;
            if !repo::phase(&db, lease, "validating", repo::now()).map_err(|_| Execution::Interrupted("MODEL_OUTCOME_UNKNOWN"))? {
                return Err(Execution::Canceled);
            }
        }
        // 2026-11-29：正式听力保留通过校验的独立项目，保存被略过的原因。
        if listening && request.model_limits.is_some() {
            match report::accept_listening_reply(&output, &request.attempt, &snapshot, &request.granted) {
                Ok((candidate, narrative, omissions)) => {
                    if destination.origin != "mock://local" && candidate.findings.is_empty() && narrative.highlights.is_empty() {
                        return Err(omissions.first().map_or(Execution::Failed("MODEL_REPORT_EMPTY"),
                            |item| Execution::InvalidModelOutput(item.reason.clone())));
                    }
                    return Ok((snapshot, candidate, Some(narrative), omissions));
                }
                // 2026-11-29：JSON 或结构不合格时用修复提示重发一次，仍不合格才结束任务。
                Err(reason) if matches!(reason.as_str(), "MODEL_JSON_INVALID" | "MODEL_SCHEMA_INVALID")
                    && max_requests > 1 && !repair && lease.job.remote_count == 0 => continue,
                Err(reason) => return Err(Execution::InvalidModelOutput(reason)),
            }
        }
        let parsed=if listening {
            // 2026-11-29：候选题号只能按本次练习已有的正式题号规范化。
            report::parse_listening_candidate(&output,&request.attempt).and_then(|candidate|{
                if candidate.attempt_id!=request.attempt.attempt_id || candidate.snapshot_id!=snapshot.snapshot_id {
                    return Err("MODEL_RESULT_ID_MISMATCH");
                }
                Ok((Candidate{findings:candidate.findings,weaknesses:candidate.weaknesses},Some(candidate.narrative)))
            })
        } else {report::parse_candidate(&output).map(|candidate|(candidate,None))};
        let (candidate,narrative) = match parsed {
            Ok(candidate) => candidate,
            Err("MODEL_SCHEMA_INVALID") if max_requests>1 && !repair && lease.job.remote_count == 0 => continue,
            Err("MODEL_JSON_INVALID") if max_requests>1 && listening && !repair && lease.job.remote_count == 0 => continue,
            Err(reason) => return Err(Execution::Failed(reason)),
        };
        // 2026-11-29：持久化确定性校验错误码，避免记录模型正文或个人笔记。
        let validation_error = |reason:String| if request.model_limits.is_some() {
            Execution::InvalidModelOutput(reason)
        } else { Execution::Failed("MODEL_SEMANTIC_INVALID") };
        report::validate_findings_version(&request.attempt, &snapshot, &candidate, Some(&request.granted),taxonomy_version(request))
            .map_err(validation_error)?;
        if let Some(narrative)=&narrative {
            report::validate_narrative(narrative,&snapshot,&candidate.findings,&request.granted)
                .map_err(validation_error)?;
        }
        return Ok((snapshot, candidate,narrative,vec![]));
    }
    Err(Execution::Failed("MODEL_SCHEMA_INVALID"))
}

pub async fn run(db: &Database, lease: Lease, provider: Option<&dyn Provider>, timeout: Duration) -> Result<(), String> {
    let status = match execute(db, &lease, provider, timeout).await {
        Ok((snapshot, candidate,narrative,omissions)) => {
            let mut db = db.lock()?;
            let job = repo::get_job(&db, &lease.job.attempt_id, &lease.job.job_id)?;
            let report = make_report_with_narrative(&lease, &snapshot, candidate,narrative, omissions, job.repair_attempted, repo::now())?;
            let result = repo::phase(&db, &lease, "saving", repo::now())
                .and_then(|claimed| if claimed { repo::commit_report(&mut db, &lease, &snapshot, &report, repo::now()) }
                    else { Err("TEACHER_LEASE_LOST".into()) });
            if result.is_ok() { return Ok(()); }
            if matches!(result, Err(ref error) if error == "TEACHER_LEASE_LOST") { Execution::Canceled }
            else { Execution::Failed("TEACHER_REPORT_SAVE_FAILED") }
        }
        Err(status) => status,
    };
    let now = repo::now();
    let (state, code, retry) = match &status {
        Execution::Canceled => ("canceled", None, None),
        Execution::Failed(code) => ("failed", Some(*code), None),
        Execution::InvalidModelOutput(code) => ("failed", Some(code.as_str()), None),
        Execution::Interrupted(code) => ("interrupted", Some(*code), None),
        Execution::Retry(code) if lease.run_count < 2 => ("retry_wait", Some(*code), Some(now+2000)),
        Execution::Retry(code) => ("failed", Some(*code), None),
    };
    let db = db.lock()?;
    repo::finish(&db, &lease, state, code, retry, now)
}
