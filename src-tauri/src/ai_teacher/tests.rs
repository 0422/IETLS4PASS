// 2026-11-28：所有迁移和模型测试使用独立 SQLite、合成记录与注入的模拟器。
use super::{adapters, commands, contracts::*, evidence::{self, Anchor, Kind, Material, Reference, Source}, hash, jobs, model::{self, Destination, Failure, ModelRequest, Provider, ResponseFuture}, report, repository as repo};
use crate::store::{prompts, Database};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{collections::VecDeque, fs, future, path::{Path,PathBuf}, sync::{Arc,Mutex}, time::Duration};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("ietls4pass-s0-{}",uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn path(&self) -> &Path { &self.0 }
    fn database(&self) -> Database { Database::open_with_teacher(self.path(),true).unwrap() }
}
impl Drop for Fixture {
    fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
}

fn stamp() -> &'static str { "2026-11-28T07:12:30.123+08:00" }
fn native(id: &str, subject: Subject) -> Value {
    match subject {
        Subject::Listening | Subject::Reading => json!({
            "id":id,"kind":subject,"title":"Synthetic exercise","examId":"cambridge-20-1-2","bankId":"fixture",
            "submittedAt":stamp(),"elapsedMs":1000,"source":"desktop","points":1,"possible":2,
            "answers":{"q1":"local answer","q2":null},"details":[
              {"questionId":"q1","points":1,"possible":1,"correctAnswer":"local answer"},
              {"questionId":"q2","points":0,"possible":1,"correctAnswer":"key for second"}]}),
        Subject::Speaking => json!({"id":id,"title":"Synthetic topic","topicId":"2:topic","part":2,"phase":"finished","revision":1,
            "startedAt":stamp(),"updatedAt":stamp(),"elapsedMs":5000,"phaseStartedMs":0,"runningSince":null,
            "messages":[{"role":"user","content":"A short local reply","at":stamp(),"elapsedMs":110,"phase":"long-turn","input":"text"}]}),
        Subject::Writing => json!({"id":id,"title":"Synthetic task","task":"1","questionId":"item-1","answer":"A synthetic answer.","submittedAt":stamp()}),
    }
}

fn insert(db: &Database, id: &str, subject: Subject) {
    let conn = db.lock().unwrap();
    let row = native(id,subject);
    match subject {
        Subject::Listening | Subject::Reading => {
            conn.execute("INSERT INTO practice_records VALUES (?1,?2,?3)",params![id,stamp(),row.to_string()]).unwrap();
        }
        _ => { conn.execute("INSERT INTO workspace_documents VALUES (?1,?2,?3)",params![subject.store(),id,row.to_string()]).unwrap(); }
    }
}

// 2026-12-20：点查与旧列表过滤逐项比对，覆盖父项单边引用、同号不同库和不同连接的写入。
#[test]
fn listening_point_read_matches_retired_suite_filter() {
    let fixture = Fixture::new();
    let db = fixture.database();
    let mut rows = Vec::new();
    for id in ["child", "separate", "active", "marked", "only-id", "empty-children", "suite:old"] {
        rows.push(native(id, Subject::Listening));
    }
    rows[3]["metadata"] = json!({"suitePosition":1});
    rows[5]["children"] = json!([]);
    rows.push(json!({"kind":"suite","id":"parent","raw":{"suiteResults":[
        {"recordId":"child","bankId":"fixture"}, {"id":"separate","bankId":"other"}, "only-id"
    ]}}));
    rows.push(native("reading", Subject::Reading));
    let check = || {
        let accepted = crate::store::read_records(&db.lock().unwrap()).unwrap();
        for row in &rows {
            let id = row["id"].as_str().unwrap();
            let valid = accepted.iter().any(|r| r["id"] == id && r["kind"] == "listening");
            assert_eq!(commands::listening_overview(&db, id).is_ok(), valid, "{id}");
            let conn = db.lock().unwrap();
            assert_eq!(repo::native_attempt(&conn, Subject::Listening, id).is_ok(), valid, "{id}");
        }
    };
    for row in &rows {
        db.lock().unwrap().execute("INSERT INTO practice_records VALUES (?1,?2,?3)",
            params![row["id"].as_str(), stamp(), row.to_string().replace("suiteResults", "suite\\u0052esults")]).unwrap();
    }
    check();
    let ids = ["child", "active", "separate", "missing", "active"].map(str::to_owned);
    let batch = commands::listening_reports(&db, &ids, commands::ListeningPurpose::Vocabulary).unwrap();
    assert_eq!(batch.as_object().unwrap().len(), 4);
    assert!(batch["child"].is_null() && batch["missing"].is_null());
    assert_eq!(batch["separate"], json!({"stale":false,"report":null}));
    assert_eq!(batch["active"], batch["separate"]);
    assert!(commands::listening_reports(&db, &vec!["active".into(); 65], commands::ListeningPurpose::Diagnosis).is_err());
    let other = Connection::open(fixture.path().join("ietls4pass.db")).unwrap();
    other.execute("DELETE FROM practice_records WHERE id='parent'", []).unwrap();
    assert!(commands::listening_overview(&db, "child").is_ok());
    db.lock().unwrap().execute("INSERT INTO practice_records VALUES ('parent',?1,?2)",
        params![stamp(), json!({"id":"parent","children":["active"]}).to_string()]).unwrap();
    assert!(commands::listening_overview(&db, "active").is_err());
}

fn empty_candidate() -> String { json!({"findings":[],"weaknesses":[]}).to_string() }
fn destination() -> Destination { Destination { model:"fixture-only".into(),origin:"mock://local".into(),fingerprint:hash::bytes(b"mock") } }

// 2026-11-29：模型的无歧义格式问题可处理，非法题号、关联和权限仍然拒绝。
#[test]
fn listening_candidate_normalizes_only_unambiguous_references() {
    let row = native("normalized", Subject::Listening);
    let attempt = adapters::adapt_attempt(Subject::Listening, "normalized", &row).unwrap();
    let snapshot = evidence::build_snapshot(&attempt, &row, vec![], None).unwrap();
    let answer = &snapshot.manifest.items.iter().find(|item| {
        item.kind == Kind::UserAnswer && item.anchor.question_ids.iter().any(|id| id == "q1")
    }).unwrap().evidence_id;
    let mut wire = json!({
        "schemaVersion": 1, "attemptId": attempt.attempt_id, "snapshotId": snapshot.snapshot_id,
        "findings": [{
            "id": "response", "kind": "inference", "valence": "neutral",
            "statement": "Review the context of the saved answer.",
            "questionIds": [" Q1 ", "第1题", "1", "q1"],
            "evidenceIds": [answer, answer], "verifyBy": ""
        }],
        "weaknesses": [],
        "narrative": {"summary": null, "highlights": [], "omittedHighlightIds": [], "tips": []}
    });
    let parse = |wire: &Value| report::parse_listening_candidate(&wire.to_string(), &attempt);
    let validate = |wire: &Value, granted: &[String]| {
        let response = parse(wire).map_err(str::to_owned)?;
        report::validate_findings_version(&attempt, &snapshot, &Candidate {
            findings: response.findings, weaknesses: response.weaknesses,
        }, Some(granted), super::taxonomy::LISTENING_VERSION)
    };
    let accepted = parse(&wire).unwrap();
    assert_eq!(accepted.findings[0].question_ids, vec![String::from("q1")]);
    assert_eq!(accepted.findings[0].evidence_ids.as_slice(), std::slice::from_ref(answer));
    assert!(accepted.findings[0].verify_by.is_none());
    let allowed = std::slice::from_ref(answer);
    validate(&wire, allowed).unwrap();
    assert_eq!(validate(&wire, &[]).unwrap_err(), "REPORT_EVIDENCE_OUT_OF_SCOPE");

    wire["findings"][0]["questionIds"] = json!(["第99题"]);
    assert_eq!(parse(&wire).unwrap_err(), "REPORT_FINDING_QUESTION_UNKNOWN");
    wire["findings"][0]["questionIds"] = json!(["Q2"]);
    assert_eq!(validate(&wire, allowed).unwrap_err(), "REPORT_EVIDENCE_OTHER_QUESTION");
    wire["findings"][0]["questionIds"] = json!(["q1"]);
    wire["findings"][0]["evidenceIds"] = json!(["invented"]);
    assert_eq!(validate(&wire, allowed).unwrap_err(), "REPORT_EVIDENCE_UNKNOWN");
    wire["findings"][0]["evidenceIds"] = json!([answer]);
    wire["findings"][0]["kind"] = json!("hypothesis");
    assert_eq!(validate(&wire, allowed).unwrap_err(), "REPORT_HYPOTHESIS_RETEST_MISSING");
}

// 2026-11-29：区分全节引用、逐题引用与缺少题号的上下文。
#[test]
fn listening_evidence_uses_authorized_question_index_and_section_context() {
    let row = native("anchor-scope", Subject::Listening);
    let attempt = adapters::adapt_attempt(Subject::Listening, "anchor-scope", &row).unwrap();
    let snapshot = evidence::build_snapshot(&attempt, &row, vec![], None).unwrap();
    let answer = |question: &str| snapshot.manifest.items.iter().find(|item| {
        item.kind == Kind::UserAnswer && item.anchor.question_ids.iter().any(|id| id == question)
    }).unwrap().evidence_id.clone();
    let first = answer("q1");
    let second = answer("q2");
    let score = snapshot.manifest.items.iter().find(|item| item.kind == Kind::ObjectiveResult).unwrap().evidence_id.clone();

    let payload = model::listening_payload(&attempt, &snapshot, &[first.clone(), score.clone()], model::INPUT_BUDGET).unwrap();
    let input: Value = serde_json::from_str(&payload).unwrap();
    assert_eq!(input["questionEvidenceIds"], json!({"q1": [first]}));

    let granted = [first.clone(), second.clone(), score.clone()];
    let validate = |questions: &[&str], evidence_ids: Vec<String>| {
        let candidate = Candidate { findings: vec![Finding {
            id: "analysis".into(), kind: FindingKind::Inference, valence: Valence::Neutral,
            statement: "Compare the saved answers with the material.".into(),
            question_ids: questions.iter().map(|id| (*id).into()).collect(), evidence_ids, verify_by: None,
        }], weaknesses: vec![] };
        report::validate_findings_version(&attempt, &snapshot, &candidate, Some(&granted), super::taxonomy::LISTENING_VERSION)
    };
    validate(&[], vec![first.clone(), second.clone()]).unwrap();
    validate(&["q1"], vec![first.clone(), score.clone()]).unwrap();
    assert_eq!(validate(&["q1"], vec![second]).unwrap_err(), "REPORT_EVIDENCE_OTHER_QUESTION");
    assert_eq!(validate(&["q1"], vec![score]).unwrap_err(), "REPORT_EVIDENCE_QUESTION_MISSING");
    assert_eq!(validate(&["q1", "q2"], vec![first]).unwrap_err(), "REPORT_EVIDENCE_QUESTION_MISSING");
}

// 2026-11-29：数字答案和训练次数可出现在教学文字，音频结论仍受文本模态校验。
#[test]
fn listening_feedback_accepts_numbers_in_evidence_and_practice_tips() {
    let mut row = native("numeric-feedback", Subject::Listening);
    row["answers"]["q1"] = json!("8:30");
    row["details"][0]["correctAnswer"] = json!("after 8:30");
    row["details"][0]["points"] = json!(0);
    row["points"] = json!(0);
    let attempt = adapters::adapt_attempt(Subject::Listening, "numeric-feedback", &row).unwrap();
    let snapshot = evidence::build_snapshot(&attempt, &row, vec![], None).unwrap();
    let granted = snapshot.manifest.items.iter().filter(|item| {
        matches!(item.kind, Kind::UserAnswer | Kind::AnswerKey)
            && item.anchor.question_ids.iter().any(|id| id == "q1")
    }).map(|item| item.evidence_id.clone()).collect::<Vec<_>>();
    assert_eq!(granted.len(), 2);
    let mut candidate = Candidate { findings: vec![Finding {
        id: "time-boundary".into(), kind: FindingKind::Inference, valence: Valence::Weakness,
        statement: "第1题写的是 8:30，标准答案是 after 8:30，缺少时间限定词。".into(),
        question_ids: vec!["q1".into()], evidence_ids: granted.clone(), verify_by: None,
    }], weaknesses: vec![] };
    let narrative = ListeningNarrative {
        summary: Some(Summary { statement: "复习 8:30 前后时段的不同写法。".into(), finding_ids: vec!["time-boundary".into()] }),
        highlights: vec![], omitted_highlight_ids: vec![],
        tips: vec![Tip { finding_ids: vec!["time-boundary".into()],
            action: "对比 8:30 和 after 8:30，再做 2 次听写。".into(),
            success_criterion: "2 次都能完整写出时间限定词。".into() }],
    };
    let validate = |candidate: &Candidate| report::validate_findings_version(
        &attempt, &snapshot, candidate, Some(&granted), super::taxonomy::LISTENING_VERSION,
    );
    validate(&candidate).unwrap();
    report::validate_narrative(&narrative, &snapshot, &candidate.findings, &granted).unwrap();

    candidate.findings[0].kind = FindingKind::Hypothesis;
    candidate.findings[0].verify_by = Some("对比 8:30 和 after 8:30 的含义，复测 2 次。".into());
    validate(&candidate).unwrap();
    candidate.findings[0].statement = "录音显示 00:13 有明显弱读。".into();
    assert_eq!(validate(&candidate).unwrap_err(), "REPORT_MODALITY_UNSUPPORTED");
}

#[test]
fn adapters_preserve_four_subjects_original_evidence_and_distinct_attempts() {
    let fixture=Fixture::new();
    let db=fixture.database();
    for (subject,id) in [(Subject::Listening,"same"),(Subject::Reading,"reading"),(Subject::Speaking,"same"),(Subject::Writing,"same")] {
        insert(&db,id,subject);
        let conn=db.lock().unwrap();
        let (attempt,_) = repo::native_attempt(&conn,subject,id).unwrap();
        assert_eq!(attempt.subject(),subject);
        assert_eq!(attempt.completed_at.as_deref(),Some(stamp()));
        assert_eq!(attempt.completed_at_ms,adapters::date("2026-11-27T23:12:30.123Z"));
        assert_eq!(serde_json::from_value::<LearningAttempt>(json!(attempt)).unwrap(),attempt);
        assert_ne!(attempt.attempt_id,adapters::adapt_attempt(subject,"other",&native("other",subject)).unwrap().attempt_id);
        match &attempt.detail {
            AttemptDetail::Listening{section,answers}=>{assert_eq!(*section,Some(2)); assert!(answers.is_some());},
            AttemptDetail::Reading{answers,..}=>{assert!(answers.is_some()); assert_eq!(attempt.objective.unwrap().points,Some(1.0));},
            AttemptDetail::Speaking{messages,..}=>{assert_eq!(messages[0].content,"A short local reply"); assert!(attempt.objective.is_none());},
            AttemptDetail::Writing{answer,..}=>{assert_eq!(answer,"A synthetic answer."); assert!(attempt.elapsed_ms.is_none());},
        }
    }
    let mut reading=native("old",Subject::Reading);
    reading["answers"]=Value::Null;
    reading["bankId"]=Value::Null;
    reading["submittedAt"]=json!("unknown");
    let attempt=adapters::adapt_attempt(Subject::Reading,"old",&reading).unwrap();
    assert!(attempt.question.key.is_none() && attempt.completed_at_ms.is_none() && attempt.answers().is_none());
    assert_ne!(report::outcomes(&attempt).get("q2"),Some(&Outcome::Unanswered));
    let mut speaking=native("unfinished",Subject::Speaking);
    speaking["phase"]=json!("questions");
    assert!(adapters::adapt_attempt(Subject::Speaking,"unfinished",&speaking).is_err());
    assert_eq!(hash::canonical(&json!({"\u{e000}":-0.0,"🧪":[1e-7,1e-6,1e20,1e21]})),
        r#"{"🧪":[1e-7,0.000001,100000000000000000000,1e+21],"":0}"#);
}

#[test]
fn evidence_uses_hashes_has_safe_references_and_downgrades_unknown_sources() {
    let row=native("reading",Subject::Reading);
    let attempt=adapters::adapt_attempt(Subject::Reading,"reading",&row).unwrap();
    let material=|version| Material { question_key:attempt.question.key.clone().unwrap(),
        parser_version:"fixture-parser".into(),presented_version:version,
        text:vec![(Kind::Question,Anchor {question_ids:vec!["q1".into()],..Anchor::default()},"Synthetic question".into())],
        media:vec![Reference {kind:Kind::Image,source:Source::Bank,reference:"img:figure".into(),content_hash:hash::bytes(b"image"),duration_ms:None}] };
    let snapshot = evidence::build_snapshot(&attempt,&row,vec![],Some(material(None))).unwrap();
    assert_eq!(snapshot.manifest.quality,Quality::CurrentReference);
    let image=snapshot.manifest.items.iter().find(|i|i.kind==Kind::Image).unwrap();
    assert!(snapshot.resolve(&image.evidence_id).unwrap().1.is_none());
    let question=snapshot.manifest.items.iter().find(|i|i.kind==Kind::Question).unwrap();
    assert!(snapshot.projection(&[question.evidence_id.clone()]).is_err());
    let current = snapshot.manifest.source_version.clone();
    assert_eq!(evidence::build_snapshot(&attempt,&row,vec![],Some(material(current))).unwrap().manifest.quality,Quality::AtAttempt);
    let mismatch=evidence::build_snapshot(&attempt,&row,vec![],Some(material(Some(hash::bytes(b"old"))))).unwrap();
    assert_eq!(mismatch.manifest.quality,Quality::FactsOnly);
    assert!(mismatch.manifest.items.iter().all(|i|i.locator.source!=Source::Bank));
    let mut bad=material(None);
    bad.media[0].reference="../not-allowed".into();
    assert!(evidence::build_snapshot(&attempt,&row,vec![],Some(bad)).is_err());
    let mut changed=snapshot.clone();
    *changed.blobs.values_mut().next().unwrap()="changed".into();
    assert!(changed.validate(&attempt).is_err());
}

#[test]
fn migration_is_opt_in_preserves_native_rows_and_rolls_back_conflicts() {
    let fixture=Fixture::new();
    let original=Database::open_with_teacher(fixture.path(),false).unwrap();
    insert(&original,"first",Subject::Reading);
    let before:String=original.lock().unwrap().query_row("SELECT record_json FROM practice_records",[],|r|r.get(0)).unwrap();
    assert_eq!(original.lock().unwrap().pragma_query_value(None,"user_version",|r|r.get::<_,i64>(0)).unwrap(),9);
    drop(original);
    let isolated=fixture.database();
    let conn=isolated.lock().unwrap();
    assert_eq!(conn.pragma_query_value(None,"user_version",|r|r.get::<_,i64>(0)).unwrap(),10);
    assert_eq!(conn.query_row("SELECT record_json FROM practice_records",[],|r|r.get::<_,String>(0)).unwrap(),before);
    assert_eq!(conn.query_row("PRAGMA integrity_check",[],|r|r.get::<_,String>(0)).unwrap(),"ok");
    assert_eq!(conn.query_row("SELECT count(*) FROM pragma_foreign_key_check",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    let failure=Fixture::new();
    let version9=Database::open_with_teacher(failure.path(),false).unwrap();
    version9.lock().unwrap().execute("CREATE TABLE ai_session_reports(id INTEGER)",[]).unwrap();
    drop(version9);
    assert!(Database::open_with_teacher(failure.path(),true).is_err());
    let conn=Connection::open(failure.path().join("ietls4pass.db")).unwrap();
    assert_eq!(conn.pragma_query_value(None,"user_version",|r|r.get::<_,i64>(0)).unwrap(),9);
    assert_eq!(conn.query_row("SELECT count(*) FROM sqlite_schema WHERE name='learning_attempts'",[],|r|r.get::<_,i64>(0)).unwrap(),0);
}

// 2026-12-20：模拟已发布的 010 库，触发器替换和命名迁移登记必须原子提交。
#[test]
fn teacher_cleanup_migration_defers_rolls_back_and_runs_once() {
    let fixture = Fixture::new();
    let marker = |db: &Connection| db.query_row(
        "SELECT count(*) FROM workspace_schema_migrations WHERE name='016_teacher_evidence_cleanup'",
        [], |row| row.get::<_, i64>(0)).unwrap();
    let triggers = |db: &Connection| db.query_row(
        "SELECT group_concat(sql) FROM (SELECT sql FROM sqlite_schema
         WHERE type='trigger' AND name LIKE 'teacher_%' ORDER BY name)",
        [], |row| row.get::<_, String>(0)).unwrap();
    let original = Database::open_with_teacher(fixture.path(), false).unwrap();
    {
        let db = original.lock().unwrap();
        assert_eq!(marker(&db), 0);
        assert_eq!(db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap(), 9);
    }
    drop(original);
    let enabled = fixture.database();
    assert_eq!(marker(&enabled.lock().unwrap()), 1);
    drop(enabled);

    let old = Fixture::new();
    let previous = Database::open_with_teacher(old.path(), false).unwrap();
    let before = {
        let db = previous.lock().unwrap();
        db.execute_batch(repo::MIGRATION).unwrap();
        db.execute_batch("PRAGMA user_version=10;
            INSERT INTO learning_evidence_blobs VALUES (lower(hex(zeroblob(32))),1,X'AB',1);
            CREATE TRIGGER fail_016 BEFORE INSERT ON workspace_schema_migrations
            WHEN NEW.name='016_teacher_evidence_cleanup'
            BEGIN SELECT RAISE(ABORT,'synthetic registration failure'); END;").unwrap();
        triggers(&db)
    };
    drop(previous);
    assert!(Database::open_with_teacher(old.path(), false).is_err());
    {
        let db = Connection::open(old.path().join("ietls4pass.db")).unwrap();
        assert_eq!(triggers(&db), before);
        assert_eq!(marker(&db), 0);
        db.execute_batch("DROP TRIGGER fail_016").unwrap();
    }
    let schema_version = |db: &Connection| db.pragma_query_value(None, "schema_version", |r| r.get::<_, i64>(0)).unwrap();
    let version = {
        let migrated = Database::open_with_teacher(old.path(), false).unwrap();
        let db = migrated.lock().unwrap();
        assert_eq!(marker(&db), 1);
        assert_ne!(triggers(&db), before);
        schema_version(&db)
    };
    let reopened = old.database();
    let db = reopened.lock().unwrap();
    assert_eq!(schema_version(&db), version);
    assert_eq!(marker(&db), 1);
    assert_eq!(db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap(), 10);
    assert_eq!(db.query_row("SELECT hex(data) FROM learning_evidence_blobs", [], |r| r.get::<_, String>(0)).unwrap(), "AB");
}

fn prepared(db: &Database, id: &str, mode: Mode, bound: Option<model::BoundPrompts>) -> repo::Prepared {
    let (attempt,snapshot)=commands::prepare(db,Subject::Listening,id,None).unwrap();
    let granted = if mode == Mode::Model {
        snapshot.manifest.items.iter().filter(|i|i.kind==Kind::UserAnswer).take(1).map(|i|i.evidence_id.clone()).collect()
    } else { vec![] };
    let mut request=repo::Prepared { attempt,snapshot_id:snapshot.snapshot_id,mode,preview_id:uuid::Uuid::new_v4().to_string(),
        expires_at_ms:repo::now()+600_000,input_hash:String::new(),prompts:bound,destination:(mode==Mode::Model).then(destination),granted,
        model_limits:None };
    request.input_hash=jobs::input_hash(&request);
    request
}
fn enqueue(db:&Database,request:&repo::Prepared,id:&str) -> repo::Started {
    repo::enqueue(&mut *db.lock().unwrap(),request,id,request.mode==Mode::Model,repo::now()).unwrap()
}
fn claim(db:&Database) -> repo::Lease { repo::claim(&mut *db.lock().unwrap(), repo::now()).unwrap().unwrap() }
fn latest(db:&Database,lease:&repo::Job) -> repo::Job {
    repo::get_job(&db.lock().unwrap(),&lease.attempt_id,&lease.job_id).unwrap()
}
fn run(db:&Database, lease:repo::Lease, provider:Option<&dyn Provider>) {
    tauri::async_runtime::block_on(jobs::run(db,lease,provider,Duration::from_millis(40))).unwrap();
}

#[test]
fn local_jobs_are_idempotent_and_reports_follow_native_records() {
    let fixture=Fixture::new();
    let db=fixture.database();
    insert(&db,"a",Subject::Listening);
    insert(&db,"b",Subject::Listening);
    let request=prepared(&db,"a",Mode::LocalRules,None);
    let started=enqueue(&db,&request,"r1");
    assert!(enqueue(&db,&request,"r1").reused);
    assert!(repo::enqueue(&mut *db.lock().unwrap(),&request,"r1",true,repo::now()).is_err());
    assert!(repo::enqueue(&mut *db.lock().unwrap(),&request,"r2",false,repo::now()).is_err());
    let second=prepared(&db,"b",Mode::LocalRules,None);
    let b=enqueue(&db,&second,"r1");
    let lease=claim(&db);
    assert!(repo::claim(&mut *db.lock().unwrap(),repo::now()).unwrap().is_none());
    run(&db,lease,None);
    let lease=claim(&db);
    run(&db,lease,None);
    assert_eq!(latest(&db,&b.job).state,"succeeded");
    let job=latest(&db,&started.job);
    let conn=db.lock().unwrap();
    let saved=repo::get_report(&conn,&job.attempt_id,job.report_id.as_deref().unwrap()).unwrap();
    assert_eq!(saved.weaknesses.len(),1);
    assert_eq!(saved.facts.objective.as_ref().unwrap().points,Some(1.0));
    assert_eq!(conn.query_row("SELECT count(*) FROM learning_evidence_blobs",[],|r|r.get::<_,i64>(0)).unwrap(),4);
    conn.execute("DELETE FROM practice_records",[]).unwrap();
    assert!(repo::get_report(&conn,&saved.attempt_id,&saved.report_id).is_err());
    assert_eq!(conn.query_row("SELECT count(*) FROM learning_evidence_blobs",[],|r|r.get::<_,i64>(0)).unwrap(),0);
}

enum Reply { Text(String), Measured(String, crate::llm::TokenUsage), Wait, Error(Failure) }
struct Mock {
    responses: Mutex<VecDeque<Reply>>, requests: Mutex<Vec<ModelRequest>>,
}
impl Mock {
    fn new(replies:Vec<Reply>) -> Self { Self { responses:Mutex::new(replies.into()), requests:Mutex::new(vec![]) } }
}
impl Provider for Mock {
    fn destination(&self)->Result<Destination,String> { Ok(destination()) }
    fn complete(&self,request:ModelRequest)->ResponseFuture<'_> {
        self.requests.lock().unwrap().push(request);
        let response=self.responses.lock().unwrap().pop_front().unwrap();
        Box::pin(async move {match response {
            Reply::Text(text) => Ok(model::ModelReply { content: Some(text), usage: None, returned_model:None, finish_reason:None }),
            Reply::Measured(text, usage) => Ok(model::ModelReply { content: Some(text), usage: Some(usage), returned_model:None, finish_reason:None }),
            Reply::Wait => future::pending().await,
            Reply::Error(error) => Err(error),
        }})
    }
}

// 2026-12-20：同一题的不同作答互不借版，模型报告的过期状态只取它自身的证据快照。
#[test]
fn listening_model_selection_is_scoped_and_independent_of_history_order() {
    let fixture = Fixture::new();
    prompts::initialize(fixture.path()).unwrap();
    let db = fixture.database();
    let bound = model::assemble_teacher_prompts(prompts::teacher_templates_at(fixture.path()).unwrap()).unwrap();
    let publish = |id: &str, mode: Mode, request_id: &str| {
        let request = prepared(&db, id, mode, (mode == Mode::Model).then(|| bound.clone()));
        let job = enqueue(&db, &request, request_id).job;
        let provider = Mock::new(vec![Reply::Text(empty_candidate())]);
        run(&db, claim(&db), if mode == Mode::Model { Some(&provider) } else { None });
        latest(&db, &job).report_id.unwrap()
    };
    let overview = |id| commands::listening_overview(&db, id).unwrap();
    // 2026-12-20：每种顺序都将批量输出与该作答的完整详情逐一核对。
    let check_batch = || {
        let ids = ["model-first", "rules-first", "no-report"].map(str::to_owned);
        let batch = commands::listening_reports(&db, &ids, commands::ListeningPurpose::Assistant).unwrap();
        for id in &ids {
            let full = commands::listening_overview(&db, id).unwrap();
            assert_eq!(batch[id]["stale"], full["stale"]);
            if full["stale"] == true || full["modelReport"].is_null() {
                assert!(batch[id]["report"].is_null());
            } else {
                assert_eq!(batch[id]["report"]["reportId"], full["modelReport"]["reportId"]);
                assert_eq!(batch[id]["report"]["version"], full["modelReport"]["version"]);
            }
        }
    };
    for id in ["model-first", "rules-first", "no-report"] { insert(&db, id, Subject::Listening); }
    let one = publish("model-first", Mode::Model, "first");
    assert_eq!(overview("model-first")["modelReport"]["reportId"], one);
    assert!(overview("no-report")["modelReport"].is_null());
    let local = publish("rules-first", Mode::LocalRules, "first");
    let rules = overview("rules-first");
    assert!(rules["modelReport"].is_null());
    assert_eq!(rules["history"]["reports"][0]["reportId"], local);
    check_batch();
    let two = publish("rules-first", Mode::Model, "second");
    assert_eq!(overview("rules-first")["modelReport"]["reportId"], two);
    db.lock().unwrap().execute("INSERT INTO workspace_documents VALUES('listening-highlights','question:model-first',?1)",
        [json!([{"text":"new mark"}]).to_string()]).unwrap();
    let later = publish("model-first", Mode::LocalRules, "second");
    let mixed = overview("model-first");
    assert_eq!(mixed["history"]["reports"][0]["reportId"], later);
    assert_eq!(mixed["modelReport"]["reportId"], one);
    assert_ne!(mixed["history"]["reports"][0]["snapshotId"], mixed["modelReport"]["snapshotId"]);
    assert_eq!(mixed["stale"], true);
    check_batch();
    let history = repo::history(&db.lock().unwrap(), mixed["attemptId"].as_str().unwrap(),
        mixed["history"]["nextCursor"].as_i64(), 1).unwrap();
    assert_eq!(history.reports[0].report_id, one);
    let newer = publish("model-first", Mode::Model, "third");
    publish("model-first", Mode::LocalRules, "fourth");
    let updated = overview("model-first");
    assert_eq!(updated["modelReport"]["reportId"], newer);
    assert_eq!(updated["modelReport"]["version"], 3);
    assert_eq!(updated["stale"], false);
    check_batch();
    assert!(overview("no-report")["modelReport"].is_null());
    assert_eq!(repo::listening_states(&db.lock().unwrap()).unwrap()["model-first"]["hasReport"], true);
}

// 2026-11-29：一份混合好坏项目的回复仅派发一次，保存合格内容及略过原因。
#[test]
fn listening_job_commits_valid_parts_and_explains_omissions() {
    let fixture = Fixture::new();
    prompts::initialize(fixture.path()).unwrap();
    let db = fixture.database();
    insert(&db, "partial-reply", Subject::Listening);
    let bound = model::assemble_listening_prompts(prompts::listening_templates_at(fixture.path()).unwrap()).unwrap();
    let mut request = prepared(&db, "partial-reply", Mode::Model, Some(bound));
    let snapshot = repo::find_snapshot(&db.lock().unwrap(), &request.attempt.attempt_id, &request.snapshot_id).unwrap();
    request.granted = snapshot.manifest.items.iter().filter(|item| {
        matches!(item.kind, Kind::UserAnswer | Kind::AnswerKey) && item.anchor.question_ids.iter().any(|id| id == "q1")
    }).map(|item| item.evidence_id.clone()).collect();
    request.model_limits = Some(repo::ModelLimits { input_budget_bytes: model::INPUT_BUDGET, max_requests: 1 });
    request.input_hash = jobs::input_hash(&request);
    let response = json!({
        "schemaVersion": 1, "attemptId": request.attempt.attempt_id, "snapshotId": request.snapshot_id,
        "findings": [
            {"id":"good","kind":"inference","valence":"weakness","statement":"Review the spelling of the answer.",
                "questionIds":["q1"],"evidenceIds":request.granted,"verifyBy":null},
            {"id":"invented","kind":"inference","valence":"neutral","statement":"Ungrounded observation.",
                "questionIds":["q1"],"evidenceIds":["not-in-snapshot"],"verifyBy":null},
            {"id":"missing-fields"}
        ],
        "weaknesses": [
            {"code":"L_SPELLING_FORM","questionId":"q1","findingId":"good","reliability":"supported"},
            {"code":"L_NUMBER_DATE","questionId":"q1","findingId":"good","reliability":"supported"}
        ],
        "narrative": {
            "summary":{"statement":"Review the answer spelling.","findingIds":["good"]},
            "highlights":[{"evidenceIds":["not-in-snapshot"]}],
            "omittedHighlightIds":[],
            "tips":[
                {"findingIds":["good"],"action":"Write the answer once again.","successCriterion":"Compare every letter."},
                {"findingIds":["invented"],"action":"Review invalid evidence.","successCriterion":"Do another exercise."}
            ]
        }
    });
    let mut wrong_identity = response.clone();
    wrong_identity["snapshotId"] = json!("wrong-snapshot");
    assert_eq!(report::accept_listening_reply(&wrong_identity.to_string(), &request.attempt, &snapshot, &request.granted)
        .unwrap_err(), "MODEL_RESULT_ID_MISMATCH");
    let provider = Mock::new(vec![Reply::Text(response.to_string())]);
    let started = enqueue(&db, &request, "mixed-output");
    run(&db, claim(&db), Some(&provider));
    assert_eq!(provider.requests.lock().unwrap().len(), 1);
    let job = latest(&db, &started.job);
    assert_eq!(job.state, "succeeded");
    let conn = db.lock().unwrap();
    let saved = repo::get_report(&conn, &job.attempt_id, job.report_id.as_deref().unwrap()).unwrap();
    assert_eq!(saved.findings.len(), 1);
    assert_eq!(saved.weaknesses.len(), 1);
    assert_eq!(saved.weaknesses[0].code, "L_SPELLING_FORM");
    // 2026-12-20：词表只得弱项编码，学情保留原文摘要，助手不带快照、原始作答和历史。
    drop(conn);
    let projection = |purpose| commands::listening_reports(&db, &["partial-reply".into()], purpose)
        .unwrap()["partial-reply"]["report"].clone();
    let words = projection(commands::ListeningPurpose::Vocabulary);
    // 2026-12-21：最小词表投影随题号返回，仍不传原文、报告正文或证据。
    // assert_eq!(words, json!({"weaknesses":[{"code":"L_SPELLING_FORM"}]}));
    assert_eq!(words, json!({"weaknesses":[{"code":"L_SPELLING_FORM","questionId":"q1","reliability":"supported"}]}));
    let summary = projection(commands::ListeningPurpose::Diagnosis);
    assert_eq!(summary["findings"][0]["statement"], saved.findings[0].statement);
    assert_eq!(summary["subjectData"]["narrative"]["summary"]["statement"], "Review the answer spelling.");
    assert_eq!(summary["reportId"], saved.report_id);
    assert!(summary.get("facts").is_none() && summary["findings"][0].get("evidenceIds").is_none());
    let assistant = projection(commands::ListeningPurpose::Assistant);
    assert_eq!(assistant["findings"], json!(saved.findings));
    assert_eq!(assistant["weaknesses"], json!(saved.weaknesses));
    assert_eq!(assistant["objective"], json!(saved.facts.objective));
    assert_eq!(assistant.as_object().unwrap().len(), 7);
    assert!(saved.provenance.omissions.iter().any(|item| {
        item.section == ReportSection::Weaknesses && item.reason == "TAXONOMY_EVIDENCE_INSUFFICIENT" && item.count == 1
    }));
    assert!(saved.provenance.omissions.iter().any(|item| item.reason == "REPORT_EVIDENCE_UNKNOWN"));
    assert!(saved.provenance.omissions.iter().any(|item| item.section == ReportSection::Tips && item.count == 1));
    let SubjectData::Listening { narrative: Some(narrative), .. } = &saved.subject_data else { panic!("expected listening narrative"); };
    assert!(narrative.summary.is_some());
    assert_eq!(narrative.tips.len(), 1);
    assert!(narrative.highlights.is_empty());
}

// 2026-12-20：沿用隔离目录验证同名遮蔽、旧版名称、个人文档和实际加载的内容版本。
#[test]
fn prompt_paths_are_distinct_and_only_the_resolved_template_is_effective() {
    let fixture = Fixture::new();
    let root = fixture.path();
    let name = "study-summary.md";
    fs::write(root.join(name), "personal root").unwrap();
    fs::write(root.join("writing-coach.md"), "old").unwrap();
    fs::write(root.join("写作Task1-题型汇总分析.md"), "old report").unwrap();
    fs::write(root.join("mine.md"), "mine").unwrap();
    prompts::initialize(root).unwrap();
    let original = prompts::load_template(root, name).unwrap();
    assert_eq!(original.content, "personal root");
    fs::create_dir_all(root.join("汇总分析")).unwrap();
    fs::write(root.join("汇总分析").join(name), "group").unwrap();
    fs::write(root.join("写作").join(name), "wrong group").unwrap();
    let entries = json!(prompts::list_prompt_at(root).unwrap());
    let get = |id: &str| entries.as_array().unwrap().iter().find(|row| row["id"] == id).unwrap();
    assert_eq!(get(name)["kind"], "active");
    assert_eq!(get("./study-summary.md")["kind"], "shadowed");
    assert_eq!(get("写作/study-summary.md")["activePath"], get(name)["path"]);
    assert_eq!(get("writing-coach.md")["kind"], "legacy");
    assert_eq!(get("写作Task1-题型汇总分析.md")["kind"], "legacy");
    assert_eq!(get("mine.md")["kind"], "personal");
    let active = prompts::load_template(root, name).unwrap();
    assert_eq!(active.content, "group");
    prompts::save_prompt_at(root, name, "new version", &active.revision).unwrap();
    prompts::initialize(root).unwrap();
    let updated = prompts::load_template(root, name).unwrap();
    assert_eq!(updated.content, "new version");
    assert_ne!(updated.revision, active.revision);
    assert_eq!(prompts::load_template(root, "./study-summary.md").unwrap().content, "personal root");
    assert_eq!(fs::read_to_string(root.join("写作").join(name)).unwrap(), "wrong group");
    assert_eq!(fs::read_to_string(root.join("mine.md")).unwrap(), "mine");
}

#[test]
fn prompt_store_edits_bind_new_tasks_and_preserve_running_and_saved_versions() {
    let fixture=Fixture::new();
    prompts::initialize(fixture.path()).unwrap();
    let list=json!(prompts::list_prompt_at(fixture.path()).unwrap());
//     for id in [prompts::TEACHER_SYSTEM,prompts::TEACHER_REPAIR,"speaking-examiner.md"] {
//         assert!(list.as_array().unwrap().iter().any(|entry|entry["id"]==id));
//     }
//     // 2026-12-10：已注册文档保持原标识，同时在列表中返回实际用途目录。
//     assert!(list.as_array().unwrap().iter().any(|entry| entry["id"] == prompts::TEACHER_SYSTEM && entry["folder"] == "AI 教师通用"));
//     assert!(fixture.path().join("口语").join("speaking-examiner.md").is_file());
//     let before=prompts::teacher_templates_at(fixture.path()).unwrap();
//     let expected=before[0].revision.clone();
//     let modified=format!("{}\n Local edition A",before[0].content);
//     prompts::save_prompt_at(fixture.path(),prompts::TEACHER_SYSTEM,&modified,&expected).unwrap();
    // 2026-12-16：用独立系统提示词校验编辑、版本保护与内置协议。
    let entries = list.as_array().unwrap();
    for id in [prompts::SYSTEM_PROMPT, prompts::TEACHER_LISTENING, "reading-analysis.md", "speaking-analysis.md",
        "writing-task1.md", "writing-task2.md", "study-summary.md", "speaking-examiner.md"] {
        assert_eq!(entries.iter().filter(|entry| entry["id"] == id).count(), 1);
    }
    assert!(!entries.iter().any(|entry| entry["id"] == prompts::TEACHER_REPAIR || entry["id"] == prompts::TEACHER_SYSTEM));
    assert!(fixture.path().join("口语").join("speaking-examiner.md").is_file());
    let before = prompts::load_template(fixture.path(),prompts::SYSTEM_PROMPT).unwrap();
    let expected = before.revision;
    let modified = format!("{}\n Local edition A",before.content);
    prompts::save_prompt_at(fixture.path(),prompts::SYSTEM_PROMPT,&modified,&expected).unwrap();
    let old=model::assemble_teacher_prompts(prompts::teacher_templates_at(fixture.path()).unwrap()).unwrap();
    prompts::initialize(fixture.path()).unwrap();
//     let current=prompts::teacher_templates_at(fixture.path()).unwrap();
//     assert_eq!(current[0].content,modified);
//     assert!(prompts::save_prompt_at(fixture.path(),prompts::TEACHER_SYSTEM,"stale",&expected).is_err());
    // 2026-12-16：用独立系统提示词校验编辑、版本保护与内置协议。
    let current = prompts::load_template(fixture.path(),prompts::SYSTEM_PROMPT).unwrap();
    assert_eq!(current.content,modified);
    assert!(prompts::save_prompt_at(fixture.path(),prompts::SYSTEM_PROMPT,"stale",&expected).is_err());
    let db=fixture.database();
    insert(&db,"a",Subject::Listening);
    let first=prepared(&db,"a",Mode::Model,Some(old.clone()));
    let job=enqueue(&db,&first,"r1");
    let lease=claim(&db);
//     let modified=format!("{}\n Local edition B",current[0].content);
//     prompts::save_prompt_at(fixture.path(),prompts::TEACHER_SYSTEM,&modified,&current[0].revision).unwrap();
    // 2026-12-16：用独立系统提示词校验编辑、版本保护与内置协议。
    let modified=format!("{}\n Local edition B",current.content);
    prompts::save_prompt_at(fixture.path(),prompts::SYSTEM_PROMPT,&modified,&current.revision).unwrap();
    let updated=model::assemble_teacher_prompts(prompts::teacher_templates_at(fixture.path()).unwrap()).unwrap();
    assert_ne!(updated.fingerprint,old.fingerprint);
    let usage = crate::llm::TokenUsage { prompt_tokens: Some(72), completion_tokens: Some(21), total_tokens: Some(93) };
    let mock=Mock::new(vec![Reply::Measured(r#"{"fix":true}"#.into(), usage.clone()),Reply::Text(empty_candidate())]);
    run(&db,lease,Some(&mock));
    let measured = latest(&db,&job.job);
    assert_eq!(measured.remote_count,2);
    assert_eq!(measured.model_calls.len(),2);
    assert_eq!(measured.model_calls[0].usage.as_ref(),Some(&usage));
    assert_eq!(measured.model_calls[1].usage,None);
    assert!(measured.model_calls.iter().all(|call| call.payload_bytes>0 && call.payload_bytes<=model::INPUT_BUDGET));
    let report_id=latest(&db,&job.job).report_id.unwrap();
    let saved=repo::get_report(&db.lock().unwrap(),&job.job.attempt_id,&report_id).unwrap();
    assert_eq!(saved.provenance.prompt_fingerprint,Some(old.fingerprint.clone()));
    assert!(saved.provenance.repair_used);
    {
        let calls=mock.requests.lock().unwrap();
        assert_eq!(calls.len(),2);
        assert_eq!(calls[0].system,old.system);
        assert_eq!(calls[0].payload,calls[1].payload);
        assert!(calls[0].repair.is_none() && calls[1].repair.is_some());
        assert!(!calls[0].payload.contains("key for second"));
    }
    let second=prepared(&db,"a",Mode::Model,Some(updated.clone()));
    let next=enqueue(&db,&second,"r2");
    assert_eq!(next.job.version,2);
    let mock=Mock::new(vec![Reply::Text(empty_candidate())]);
    run(&db,claim(&db),Some(&mock));
    assert_eq!(mock.requests.lock().unwrap()[0].system,updated.system);
    assert_eq!(repo::get_report(&db.lock().unwrap(),&job.job.attempt_id,&report_id).unwrap(),saved);
//     let current=prompts::teacher_templates_at(fixture.path()).unwrap();
//     prompts::save_prompt_at(fixture.path(),prompts::TEACHER_SYSTEM,"missing variable",&current[0].revision).unwrap();
//     assert!(model::assemble_teacher_prompts(prompts::teacher_templates_at(fixture.path()).unwrap()).is_err());
//     // fs::remove_file(fixture.path().join(prompts::TEACHER_REPAIR)).unwrap();
//     // 2026-12-10：从老师通用目录移走模板时，任务仍应报告缺失。
//     fs::remove_file(fixture.path().join("AI 教师通用").join(prompts::TEACHER_REPAIR)).unwrap();
    // 2026-12-16：用独立系统提示词校验编辑、版本保护与内置协议。
    let mut damaged = prompts::teacher_templates_at(fixture.path()).unwrap();
    damaged[0].content = "missing variable".into();
    assert!(model::assemble_teacher_prompts(damaged).is_err());
    fs::remove_file(fixture.path().join("通用").join(prompts::SYSTEM_PROMPT)).unwrap();
    assert!(prompts::teacher_templates_at(fixture.path()).is_err());
}

#[test]
fn unknown_outcome_and_fake_evidence_never_retry_or_write_reports() {
    let fixture=Fixture::new();
    prompts::initialize(fixture.path()).unwrap();
    let bound=model::assemble_teacher_prompts(prompts::teacher_templates_at(fixture.path()).unwrap()).unwrap();
    let db=fixture.database();
    for (name,reply,state,reason) in [
        ("timeout",Reply::Wait,"interrupted","MODEL_OUTCOME_UNKNOWN"),
        ("reject",Reply::Error(Failure::Rejected("MODEL_REQUEST_REJECTED")),"failed","MODEL_REQUEST_REJECTED"),
        ("network",Reply::Error(Failure::Unknown),"interrupted","MODEL_OUTCOME_UNKNOWN"),
        ("bad-json",Reply::Text("invalid".into()),"failed","MODEL_JSON_INVALID"),
        ("fake",Reply::Text(json!({"findings":[{"id":"fake","kind":"inference","valence":"neutral","statement":"疑似材料问题",
            "questionIds":["q1"],"evidenceIds":["invented"],"verifyBy":null}],"weaknesses":[]}).to_string()),"failed","MODEL_SEMANTIC_INVALID")
    ] {
        insert(&db,name,Subject::Listening);
        let req=prepared(&db,name,Mode::Model,Some(bound.clone()));
        let job=enqueue(&db,&req,"r1").job;
        let provider=Mock::new(vec![reply]);
        run(&db,claim(&db),Some(&provider));
        let checked=latest(&db,&job);
        assert_eq!(checked.state,state);
        assert_eq!(checked.error_code.as_deref(),Some(reason));
        assert!(checked.report_id.is_none());
        assert_eq!(provider.requests.lock().unwrap().len(),1);
    }
}

#[test]
fn cancellation_and_restart_fence_late_responses_and_allow_other_db_writes() {
    let fixture=Fixture::new();
    prompts::initialize(fixture.path()).unwrap();
    let bound=model::assemble_teacher_prompts(prompts::teacher_templates_at(fixture.path()).unwrap()).unwrap();
    let db=Arc::new(fixture.database());
    insert(&db,"a",Subject::Listening);
    let req=prepared(&db,"a",Mode::Model,Some(bound.clone()));
    let queued=enqueue(&db,&req,"r1").job;
    let lease=claim(&db);
    let provider=Arc::new(Mock::new(vec![Reply::Wait]));
    let task_db=db.clone();
    let task_provider=provider.clone();
    tauri::async_runtime::block_on(async {
        let task=tauri::async_runtime::spawn(async move {
            jobs::run(&task_db,lease,Some(task_provider.as_ref()),Duration::from_secs(2)).await.unwrap()
        });
        let start=std::time::Instant::now();
        while provider.requests.lock().unwrap().is_empty() {
            assert!(start.elapsed()<Duration::from_secs(1));
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        db.lock().unwrap().execute("INSERT INTO workspace_documents VALUES ('settings','regression','{}')",[]).unwrap();
        let current=latest(&db,&queued);
        assert_eq!(repo::cancel(&mut *db.lock().unwrap(),&queued.attempt_id,&queued.job_id,current.revision,repo::now()).unwrap().state,"cancel_requested");
        task.await.unwrap();
    });
    assert_eq!(latest(&db,&queued).state,"canceled");
    assert!(latest(&db,&queued).report_id.is_none());

    let pending=prepared(&db,"a",Mode::Model,Some(bound));
    let new=enqueue(&db,&pending,"r2");
    let lease=claim(&db);
    let now=repo::now();
    assert!(repo::dispatch(&db.lock().unwrap(),&lease,false,now).unwrap());
    repo::restart(&db.lock().unwrap(),now+31_000).unwrap();
    assert_eq!(latest(&db,&new.job).state,"interrupted");
    assert!(!repo::phase(&db.lock().unwrap(),&lease,"saving",now+31_000).unwrap());

    let local=prepared(&db,"a",Mode::LocalRules,None);
    let local_job=enqueue(&db,&local,"r3");
    let lease=claim(&db);
    repo::recover(&db.lock().unwrap(),repo::now()+31_000).unwrap();
    assert_eq!(latest(&db,&local_job.job).state,"queued");
    assert_ne!(claim(&db).token,lease.token);
}

#[test]
fn only_definitely_unsent_requests_are_eligible_for_one_retry() {
    let fixture=Fixture::new();
    prompts::initialize(fixture.path()).unwrap();
    let prompt=model::assemble_teacher_prompts(prompts::teacher_templates_at(fixture.path()).unwrap()).unwrap();
    let db=fixture.database();
    insert(&db,"a",Subject::Listening);
    let req=prepared(&db,"a",Mode::Model,Some(prompt));
    let job=enqueue(&db,&req,"r").job;
    let provider=Mock::new(vec![Reply::Error(Failure::NotSent),Reply::Text(empty_candidate())]);
    run(&db,claim(&db),Some(&provider));
    assert_eq!(latest(&db,&job).state,"retry_wait");
    assert!(repo::claim(&mut *db.lock().unwrap(),repo::now()).unwrap().is_none());
    db.lock().unwrap().execute("UPDATE ai_analysis_jobs SET next_run_at_ms=0 WHERE job_id=?1",[&job.job_id]).unwrap();
    run(&db,claim(&db),Some(&provider));
    assert_eq!(latest(&db,&job).state,"succeeded");
    assert_eq!(latest(&db,&job).remote_count,2);
}

// 2026-11-28：使用程序实际生成的四科 wire 值核对 JSON Schema，而不是手工仿造报告。
#[test]
fn wire_reports_cover_four_subjects() {
    let fixture=Fixture::new();
    let db=fixture.database();
    let mut output=Vec::new();
    for (index,subject) in [Subject::Listening,Subject::Reading,Subject::Speaking,Subject::Writing].into_iter().enumerate() {
        let id=format!("wire-{index}");
        insert(&db,&id,subject);
        let (attempt,snapshot)=commands::prepare(&db,subject,&id,None).unwrap();
        let mut request=repo::Prepared { attempt:attempt.clone(),snapshot_id:snapshot.snapshot_id.clone(),mode:Mode::LocalRules,
            preview_id:format!("preview-{index}"),expires_at_ms:repo::now()+600_000,input_hash:String::new(),
            prompts:None,destination:None,granted:vec![],model_limits:None };
        request.input_hash=jobs::input_hash(&request);
        let job=enqueue(&db,&request,"wire").job;
        run(&db,claim(&db),None);
        let saved=latest(&db,&job);
        assert_eq!(saved.state,"succeeded");
        let report=repo::get_report(&db.lock().unwrap(),&job.attempt_id,saved.report_id.as_deref().unwrap()).unwrap();
        assert_eq!(serde_json::from_value::<SessionAnalysisReport>(json!(report)).unwrap(),report);
        output.push(json!({"attempt":attempt,"report":report}));
    }
    if let Some(path)=std::env::var_os("IETLS4PASS_S0_WIRE_FIXTURE") {
        fs::write(path,serde_json::to_vec(&output).unwrap()).unwrap();
    }
}

// 2026-11-28：改分和写库中途失败均不能提交半份报告。
#[test]
fn report_rejects_changed_facts_and_rolls_back_observation_failure() {
    let fixture=Fixture::new();
    let db=fixture.database();
    insert(&db,"a",Subject::Listening);
    let request=prepared(&db,"a",Mode::LocalRules,None);
    let job=enqueue(&db,&request,"r").job;
    let lease=claim(&db);
    let mut conn=db.lock().unwrap();
    let snapshot=repo::find_snapshot(&conn,&job.attempt_id,&request.snapshot_id).unwrap();
    let fresh=jobs::make_report(&lease,&snapshot,report::local_candidate(&request.attempt,&snapshot),false,repo::now()).unwrap();
    let mut tampered=fresh.clone();
    tampered.facts.objective.as_mut().unwrap().points=Some(2.0);
    assert!(repo::commit_report(&mut conn,&lease,&snapshot,&tampered,repo::now()).is_err());
    conn.execute_batch("CREATE TRIGGER fixture_fail BEFORE INSERT ON ai_weakness_observations BEGIN SELECT RAISE(ABORT,'fixture'); END;").unwrap();
    assert!(repo::commit_report(&mut conn,&lease,&snapshot,&fresh,repo::now()).is_err());
    assert_eq!(conn.query_row("SELECT count(*) FROM ai_session_reports",[],|r|r.get::<_,i64>(0)).unwrap(),0);
    assert_eq!(repo::get_job(&conn,&job.attempt_id,&job.job_id).unwrap().state,"running");
    conn.execute("DROP TRIGGER fixture_fail",[]).unwrap();
    repo::commit_report(&mut conn,&lease,&snapshot,&fresh,repo::now()).unwrap();
    assert_eq!(repo::get_job(&conn,&job.attempt_id,&job.job_id).unwrap().state,"succeeded");
}

#[test]
fn taxonomy_rejects_reserved_and_unverified_question_types() {
    let row=native("a",Subject::Listening);
    let attempt=adapters::adapt_attempt(Subject::Listening,"a",&row).unwrap();
    let snapshot=evidence::build_snapshot(&attempt,&row,vec![],None).unwrap();
    let finding=report::local_candidate(&attempt,&snapshot).findings.remove(0);
    let mut item=WeaknessObservation { code:"L_CHOICE_SET".into(),question_id:Some("q2".into()),
        finding_id:finding.id.clone(),reliability:Reliability::Observed };
    let check=|item:&WeaknessObservation| super::taxonomy::validate_observation(&attempt,super::taxonomy::VERSION,item,&finding,&snapshot,false);
    assert_eq!(check(&item).unwrap_err(),"TAXONOMY_QUESTION_TYPE_UNVERIFIED");
    item.code="X_PARAPHRASE".into();
    assert!(check(&item).is_err());
    item.code="L_UNANSWERED".into();
    assert!(check(&item).is_ok());
}

// 2026-11-28：合成完整听力题面和主动标注，运行同一模拟模型、持久化和回看链路。
#[test]
#[cfg(feature="ai-teacher-mock")]
fn listening_source_marks_and_report_versions_roundtrip(){
    use super::listening::{self,Capture,SourceRequest};
    let fixture=Fixture::new();
    let db=fixture.database();
    prompts::initialize(fixture.path()).unwrap();
    let request=SourceRequest{bank_id:"fixture".into(),exam_id:"cambridge-20-1-1".into(),section:1,relative:None};
    let version=hash::bytes(b"synthetic rendered source");
    let mark=|id:&str,source:&str,block:&str,text:&str,note:&str|json!({
        "blockId":block,"start":0,"end":text.len(),"text":text,
        "learning":{"id":id,"source":source,"bankId":"fixture","examId":"cambridge-20-1-1","sourceHash":version,
            "stage":if source=="transcript"{"intensive"}else{"practice"},"scope":"attempt","color":"amber","context":text,
            "note":note,"reasons":["unheard","grammar"],"createdAt":stamp(),"updatedAt":stamp()}
    });
    let mut row=native("s1-a",Subject::Listening);
    row["answers"].as_object_mut().unwrap().remove("q2");
    row["listeningSourceHash"]=json!(version);
    row["examId"]=json!(request.exam_id);
    row["questionHighlights"]=json!([mark("m-question","option","export-0","covered transport","I guessed from context")]);
    for id in ["s1-a","s1-repeat"] {
        let mut row=row.clone();
        row["id"]=json!(id);
        if id!="s1-a" {row.as_object_mut().unwrap().remove("questionHighlights");}
        db.lock().unwrap().execute("INSERT INTO practice_records VALUES (?1,?2,?3)",params![id,stamp(),row.to_string()]).unwrap();
    }
    let source=json!({"meta":{"book":"剑雅20","test":"Test 1","section":"Section 1"},
        "questions":{"ok":true,"raw":{"data":{"navList":[[{"orderId":1,"scoreCode":"ONE","pageId":"p1"},
            {"orderId":2,"scoreCode":"TWO","pageId":"p2"}]],"contentList":[
            {"content":{"sctype":"201","sccode":"ONE","title":"Choose the correct letters","options":[{"name":"A","option":"covered transport"}]}},
            {"content":{"sctype":"202","sccode":"TWO","title":"Choose one response"}},
            {"content":{"sctype":"216","title":"<table><tr><td>Notes <input></td></tr></table>","content":[{"sccode":"TWO"}]}},
            {"content":{"sctype":"208","title":"Pair statements and places","content":[{"sccode":"ONE"}]}},
            {"content":{"sctype":"223","title":["Entrance","Library"],"sccode":"TWO"}}]}}},
        "analysis":[{"pageId":"p1","text":"chosen detail"}],
        "answers":[{"questionIndex":1,"scoreCode":"ONE","rightAnswer":"transport","accepted":["travel","transport"]}],
        "listening":{"sentences":[{"en":"First sentence has no question.","start":0,"end":0.8},
            {"en":"The transport was covered.","questionIds":[1],"start":0.8,"end":1.6}]}
    });
    let mut mp3=vec![0u8;417*100];
    for frame in mp3.chunks_exact_mut(417){frame[..4].copy_from_slice(&[0xff,0xfb,0x90,0x00]);}
    assert_eq!(listening::media_duration(&mp3),Some(2612));
    assert!(listening::media_duration(&mp3[..800]).is_none());
    let reference=Reference{kind:Kind::Audio,source:Source::Bank,reference:"ref:612e6d7033".into(),
        content_hash:hash::bytes(&mp3),duration_ms:listening::media_duration(&mp3)};
    let (projection,verified)=listening::project(&source,&request,std::slice::from_ref(&reference)).unwrap();
    assert!(verified);
    assert_eq!(projection.iter().filter(|(kind,_,_)|*kind==Kind::Question).count(),5);
    assert!(projection.iter().any(|(kind,_,text)|*kind==Kind::AnswerKey&&text.contains("travel")));
    assert!(projection.iter().any(|(kind,anchor,_)|*kind==Kind::TranscriptSentence&&anchor.question_ids.is_empty()&&anchor.end_ms==Some(800)));
    let mut material=Material{question_key:hash::canonical(&json!([Subject::Listening,request.bank_id,request.exam_id])),
        parser_version:"listening-s1-v1".into(),presented_version:None,text:projection,media:vec![reference]};
    material.presented_version=Some(evidence::material_version(&material));
    let capture=Capture{request,source_hash:version.clone(),material,expires_at_ms:repo::now()+60_000};
    assert_eq!(listening::capture(&db,"s1-a",capture.clone()).unwrap(),Quality::AtAttempt);
    let attempt=adapters::adapt_attempt(Subject::Listening,"s1-a",&row).unwrap();
    let mut no_hash=row.clone();
    no_hash.as_object_mut().unwrap().remove("listeningSourceHash");
    assert_eq!(listening::snapshot_for_capture(&attempt,&no_hash,capture.clone()).unwrap().manifest.quality,Quality::CurrentReference);
    no_hash["listeningSourceHash"]=json!(hash::bytes(b"another version"));
    assert_eq!(listening::snapshot_for_capture(&attempt,&no_hash,capture).unwrap().manifest.quality,Quality::FactsOnly);

    let save_marks=|key:&str,marks:Value| {
        db.lock().unwrap().execute("INSERT OR REPLACE INTO workspace_documents VALUES ('listening-highlights',?1,?2)",
            params![key,marks.to_string()]).unwrap();
    };
    save_marks("transcript:fixture",json!([mark("general","transcript","0","First sentence","bank level")]));
    save_marks("transcript-attempt:s1-a",json!([mark("m-transcript","transcript","0","First sentence","before")]));
    save_marks("explanation-attempt:s1-a",json!([mark("m-explanation","explanation","explanation-0","chosen detail","review")]));
    let (attempt,first)=commands::prepare(&db,Subject::Listening,"s1-a",None).unwrap();
    let (_,repeat)=commands::prepare(&db,Subject::Listening,"s1-repeat",None).unwrap();
    assert_ne!(attempt.attempt_id,repeat.manifest.attempt_id);
    assert_eq!(repeat.manifest.annotation_count,None);
    assert_eq!(first.manifest.annotation_count,Some(3));
    let question_mark=first.manifest.items.iter().find(|item|item.kind==Kind::Annotation&&
        first.resolve(&item.evidence_id).unwrap().1.unwrap().contains("m-question")).unwrap();
    assert_eq!(question_mark.anchor.question_ids,["q1"]);
    let transcript=first.manifest.items.iter().find(|item|item.kind==Kind::Annotation&&item.anchor.question_ids.is_empty()).unwrap();
    assert!(first.resolve(&transcript.evidence_id).unwrap().1.unwrap().contains("relatedEvidenceId"));
    assert!(listening::select_scope(&attempt,&first,vec![],&[Kind::Audio,Kind::Image],model::INPUT_BUDGET).is_err());
    let granted=listening::select_scope(&attempt,&first,vec![],&[Kind::ObjectiveResult,Kind::UserAnswer,Kind::Question,Kind::AnswerKey,
        Kind::Annotation,Kind::Explanation,Kind::TranscriptSentence],model::INPUT_BUDGET).unwrap().0;
    let outgoing=model::listening_payload(&attempt,&first,&granted,model::INPUT_BUDGET).unwrap();
    assert!(outgoing.contains("I guessed from context"));
    for never in ["bank level","ref:612e6d7033","sourceHash","createdAt"]{assert!(!outgoing.contains(never));}
    let bound=model::assemble_listening_prompts(prompts::listening_templates_at(fixture.path()).unwrap()).unwrap();
    let provider=model::provider(&db).unwrap();
    let mut analysis=repo::Prepared{attempt,snapshot_id:first.snapshot_id.clone(),mode:Mode::Model,preview_id:"preview-s1".into(),
        expires_at_ms:repo::now()+60_000,input_hash:String::new(),prompts:Some(bound.clone()),destination:Some(provider.destination().unwrap()),granted,
        model_limits:None};
    analysis.input_hash=jobs::input_hash(&analysis);
    let job=enqueue(&db,&analysis,"start-s1").job;
    let lease=claim(&db);
    assert_eq!(lease.request.prompts.as_ref().unwrap().documents.len(),3);
    let templates=prompts::listening_templates_at(fixture.path()).unwrap();
    prompts::save_prompt_at(fixture.path(),prompts::TEACHER_LISTENING,&format!("{}\nFixture update.",templates[2].content),&templates[2].revision).unwrap();
    save_marks("transcript-attempt:s1-a",json!([mark("m-transcript","transcript","0","First sentence","after")]));
    run(&db,lease,Some(provider.as_ref()));
    let job=latest(&db,&job);
    assert_eq!(job.state,"succeeded","{:?}",job.error_code);
    assert_eq!(job.remote_count,1);
    let id=job.report_id.as_ref().unwrap();
    let report=repo::get_report(&db.lock().unwrap(),&job.attempt_id,id).unwrap();
    assert_eq!(report.provenance.prompt_fingerprint,Some(bound.fingerprint));
    let SubjectData::Listening{items,narrative:Some(narrative),..}=&report.subject_data else{panic!("listening narrative required");};
    assert_eq!(items.iter().find(|item|item.question_id=="q2").unwrap().outcome,Outcome::Unanswered);
    assert_eq!(narrative.highlights.len(),3);
    assert_eq!(report.weaknesses.len(),1);
    let mut invalid=narrative.clone();
    invalid.highlights[0].explanation="音频显示已经实测了真实语流。".into();
    assert!(super::report::validate_narrative(&invalid,&first,&[],&analysis.granted).is_err());
    invalid=narrative.clone();
    invalid.highlights[0].evidence_ids[0]="invented".into();
    assert!(super::report::validate_narrative(&invalid,&first,&[],&analysis.granted).is_err());
    let (attempt,second)=commands::prepare(&db,Subject::Listening,"s1-a",None).unwrap();
    assert_ne!(second.snapshot_id,first.snapshot_id);
    assert!(first.blobs.values().any(|text|text.contains("before")));
    assert!(second.blobs.values().any(|text|text.contains("after")));
    analysis.attempt=attempt;
    analysis.snapshot_id=second.snapshot_id.clone();
    analysis.granted=listening::select_scope(&analysis.attempt,&second,vec![],&[Kind::Annotation],model::INPUT_BUDGET).unwrap().0;
    analysis.preview_id="preview-s1-v2".into();
    analysis.prompts=Some(model::assemble_listening_prompts(prompts::listening_templates_at(fixture.path()).unwrap()).unwrap());
    analysis.input_hash=jobs::input_hash(&analysis);
    let next=enqueue(&db,&analysis,"start-s1-v2").job;
    run(&db,claim(&db),Some(provider.as_ref()));
    let next=latest(&db,&next);
    assert_eq!(next.state,"succeeded");
    assert_eq!(next.version,2);
    assert_eq!(repo::get_report(&db.lock().unwrap(),&job.attempt_id,id).unwrap(),report);
}

#[test]
fn listening_prompt_bootstraps_before_settings_and_reports_later_missing_files(){
    let fixture=Fixture::new();
    fs::write(fixture.path().join(prompts::TEACHER_LISTENING),"local edition").unwrap();
    prompts::initialize_teacher_entries(fixture.path()).unwrap();
    let loaded=prompts::listening_templates_at(fixture.path()).unwrap();
    assert_eq!(loaded[2].content,"local edition");
    // fs::remove_file(fixture.path().join(prompts::TEACHER_SYSTEM)).unwrap();
    // 2026-12-10：新增模板按组创建，原有根目录的本地听力模板继续读取。
//     fs::remove_file(fixture.path().join("AI 教师通用").join(prompts::TEACHER_SYSTEM)).unwrap();
//     prompts::initialize_teacher_entries(fixture.path()).unwrap();
//     assert!(matches!(prompts::listening_templates_at(fixture.path()),Err(error) if error.contains(prompts::TEACHER_SYSTEM)));    // 2026-12-16：用独立系统提示词校验编辑、版本保护与内置协议。
    fs::remove_file(fixture.path().join("通用").join(prompts::SYSTEM_PROMPT)).unwrap();
    prompts::initialize_teacher_entries(fixture.path()).unwrap();
    assert!(matches!(prompts::listening_templates_at(fixture.path()),Err(error) if error.contains(prompts::SYSTEM_PROMPT)));

}
