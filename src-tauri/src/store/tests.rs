// 2026-11-28：使用真实命令分发和内存 SQLite 验证单篇阅读草稿边界。
use super::{backup, listening, reading, Database};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{App, Manager, WebviewWindow, WebviewWindowBuilder};
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;

const DRAFT_ID: &str = "bank:passage";

fn workspace() -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    workspace_with(false)
}

// 2026-12-02：备份测试需要教师报告表时额外应用对应迁移。
fn teacher_workspace() -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    workspace_with(true)
}

fn workspace_with(teacher: bool) -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let connection = Connection::open_in_memory().unwrap();
    connection.execute_batch(include_str!("../../migrations/001_practice.sql")).unwrap();
    connection.execute_batch(include_str!("../../migrations/002_reading_writers.sql")).unwrap();
    // 2026-12-10：测试工作区也包含旧题库绑定表及科目升级。
    connection.execute_batch(include_str!("../../migrations/003_bank_folders.sql")).unwrap();
    // 2026-11-28：用同一套模拟命令验证混合恢复、回退点和历史读取。
    connection.execute_batch(include_str!("../../migrations/004_backup_diagnostics.sql")).unwrap();
    // 2026-12-10：目录清单可保存四科题库来源。
    connection.execute_batch(include_str!("../../migrations/005_speaking_folders.sql")).unwrap();
    connection.execute_batch(include_str!("../../migrations/006_writing_folders.sql")).unwrap();
    // 2026-12-10：IPC 备份测试覆盖助手会话和独立发音密钥表。
    connection.execute_batch(include_str!("../../migrations/011_assistant.sql")).unwrap();
    connection.execute_batch(include_str!("../../migrations/012_pronunciation_credentials.sql")).unwrap();
    // 2026-12-10：模拟工作区启用录音附件的级联清理。
    connection.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    connection.execute_batch(include_str!("../../migrations/013_workspace_audio.sql")).unwrap();
    // 2026-12-12：合成工作区与真实应用一起初始化会话来源模块表。
    connection.execute_batch(include_str!("../../migrations/014_assistant_session_modules.sql")).unwrap();
    if teacher {
        connection.execute_batch(include_str!("../../migrations/007_ai_models.sql")).unwrap();
        connection.execute_batch(include_str!("../../migrations/008_llm_profiles.sql")).unwrap();
        connection.execute_batch(include_str!("../../migrations/010_ai_teacher.sql")).unwrap();
    }
    let app = mock_builder()
        .manage(Database(Some(Mutex::new(connection))))
        // 2026-12-03：发音 IPC 验收只使用内存库，不连接个人桌面数据库。
        .manage(super::pronunciation::PronunciationAssessmentService::default())
        .invoke_handler(tauri::generate_handler![
            super::list_documents, super::put_document, reading::open_reading_draft, reading::save_reading_draft,
            super::list_records, super::save_record, super::export_workspace,
            backup::preview_workspace_restore, backup::apply_workspace_restore, backup::read_workspace_backup,
            listening::save_listening_draft, listening::commit_listening_section,
            // 2026-12-03：覆盖模型持久化、评估证据记录及离线路由。
            super::pronunciation::pronunciation_settings, super::pronunciation::save_pronunciation_model,
            super::pronunciation::select_pronunciation_model, super::pronunciation::delete_pronunciation_model,
            super::pronunciation::test_pronunciation_model, super::pronunciation::save_pronunciation_attempt,
            super::pronunciation::assess_pronunciation,
            // 2026-12-10：覆盖作文交卷与草稿清理的事务边界。
            super::commit_writing_submission,
            // 2026-12-13：用合成会话验证手动归入模块的命令。
            crate::assistant::history::manage_assistant_history,
        ])
        .build(mock_context(noop_assets())).unwrap();
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
    (app, webview)
}

fn invoke(webview: &WebviewWindow<MockRuntime>, command: &str, body: Value) -> Result<Value, Value> {
    get_ipc_response(webview, InvokeRequest {
        cmd: command.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: "http://tauri.localhost".parse().unwrap(),
        body: InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.into(),
    }).map(|response| response.deserialize().unwrap())
}

fn seed() -> Value {
    json!({"id": "attempt-1", "bankId": "bank", "examId": "passage",
        "startedAt": "2026-11-28T00:00:00Z", "updatedAt": "2099-01-01T00:00:00Z", "answers": {}, "elapsedMs": 0})
}

fn open(webview: &WebviewWindow<MockRuntime>, id: &str, writer: &str, draft: Value) -> Result<Value, Value> {
    invoke(webview, "open_reading_draft", json!({"id": id, "writerId": writer, "seed": draft}))
}

fn save(webview: &WebviewWindow<MockRuntime>, writer: &str, revision: u32, draft: &Value) -> Result<Value, Value> {
    invoke(webview, "save_reading_draft", json!({"id": DRAFT_ID, "writer": {"writerId": writer, "revision": revision}, "draft": draft}))
}

fn put(webview: &WebviewWindow<MockRuntime>, collection: &str, id: &str, value: Value) -> Result<Value, Value> {
    invoke(webview, "put_document", json!({"document": {"collection": collection, "id": id, "value": value}}))
}

fn documents(webview: &WebviewWindow<MockRuntime>, category: &str) -> Value {
    invoke(webview, "list_documents", json!({"category": category})).unwrap()
}

#[test]
fn dedicated_reading_ipc_preserves_writer_and_revision() {
    let (_app, webview) = workspace();
    let draft = seed();
    assert_eq!(open(&webview, DRAFT_ID, "writer-1", draft.clone()).unwrap()["recovered"], false);
    let mut answered = draft.clone();
    answered["answers"] = json!({"q1": "clock"});
    save(&webview, "writer-1", 1, &answered).unwrap();
    save(&webview, "writer-1", 1, &answered).unwrap();
    assert!(save(&webview, "writer-1", 0, &answered).is_err());
    assert!(save(&webview, "writer-1", 1, &draft).is_err());
    let reopened = open(&webview, DRAFT_ID, "writer-2", draft).unwrap();
    assert_eq!(reopened, json!({"draft": answered, "recovered": true}));
    assert!(save(&webview, "writer-1", 2, &answered).is_err());
    let mut invalid = answered.clone();
    invalid.as_object_mut().unwrap().remove("examId");
    assert!(save(&webview, "writer-2", 1, &invalid).is_err());
    assert_eq!(documents(&webview, "drafts")[0]["value"], answered);
}

#[test]
fn reading_ipc_refuses_missing_identity_and_retired_shape() {
    let (_app, webview) = workspace();
    for field in ["id", "bankId", "examId"] {
        let mut missing = seed();
        missing.as_object_mut().unwrap().remove(field);
        assert!(open(&webview, DRAFT_ID, "writer-1", missing).is_err(), "{field}");
    }
    let mut retired = seed();
    retired["suitePosition"] = json!(1);
    assert!(open(&webview, DRAFT_ID, "writer-1", retired.clone()).is_err());
    assert_eq!(documents(&webview, "drafts"), json!([]));
    open(&webview, DRAFT_ID, "writer-1", seed()).unwrap();
    assert!(save(&webview, "writer-1", 1, &retired).is_err());
    assert_eq!(documents(&webview, "drafts")[0]["value"], seed());
}

#[test]
fn generic_writes_refuse_reading_drafts_and_allow_other_documents() {
    let (_app, webview) = workspace();
    let mut retired = seed();
    retired["suiteId"] = json!("retired");
    for value in [json!({}), retired, seed()] {
        assert_eq!(put(&webview, "drafts", DRAFT_ID, value).unwrap_err(),
                   json!("阅读草稿需要通过专用练习接口保存。"));
    }
    assert_eq!(documents(&webview, "drafts"), json!([]));
    open(&webview, DRAFT_ID, "writer-1", seed()).unwrap();
    assert!(put(&webview, "drafts", DRAFT_ID, json!({})).is_err());
    assert_eq!(documents(&webview, "drafts")[0]["value"], seed());
    put(&webview, "settings", "theme", json!("dark")).unwrap();
    assert_eq!(documents(&webview, "settings"), json!([{"collection": "settings", "id": "theme", "value": "dark"}]));
}

#[test]
fn valid_backup_draft_restores_and_can_reacquire_writer() {
    let (_app, webview) = workspace();
    let mut draft = seed();
    draft["answers"] = json!({"q2": "garden"});
    let backup = json!({"format": "ietls4pass-backup-v1", "records": [],
        "documents": [{"collection": "drafts", "id": DRAFT_ID, "value": draft}]});
    let preview = invoke(&webview, "preview_workspace_restore", json!({"backup": backup, "mode": "merge"})).unwrap();
    let result = invoke(&webview, "apply_workspace_restore", json!({"backup": backup, "mode": "merge", "token": preview["token"]})).unwrap();
    assert_eq!(result["addedDocuments"], 1);
    assert_eq!(open(&webview, DRAFT_ID, "writer-restored", seed()).unwrap(), json!({"draft": draft,"recovered": true}));
    draft["elapsedMs"] = json!(15);
    save(&webview, "writer-restored", 1, &draft).unwrap();
    assert_eq!(documents(&webview, "drafts")[0]["value"], draft);
}

// 2026-11-28：旧父记录、平铺子记录及其附属资料隔离在读档入口。
fn result(id: &str, kind: &str) -> Value {
    json!({"id": id, "kind": kind, "title": "Fixture", "bankId": "bank", "examId": "passage",
        "submittedAt": "2026-11-28T00:00:00Z", "points": 1, "possible": 1})
}

fn doc(collection: &str, id: &str, value: Value) -> Value {
    json!({"collection": collection, "id": id, "value": value})
}

fn restore(webview: &WebviewWindow<MockRuntime>, backup: &Value, mode: &str) -> Value {
    let preview = invoke(webview, "preview_workspace_restore", json!({"backup": backup, "mode": mode})).unwrap();
    invoke(webview, "apply_workspace_restore", json!({"backup": backup, "mode": mode, "token": preview["token"]})).unwrap()
}

// 2026-12-10：覆盖旧版留存、完整备份回退、校验及独立凭据不受覆盖的行为。
#[test]
fn assistant_history_round_trips_without_exporting_credentials() {
    let (app, webview) = workspace();
    {
        let db = app.state::<Database>();
        let connection = db.lock().unwrap();
        connection.execute_batch("INSERT INTO assistant_sessions VALUES ('session-fixture','Title');
            INSERT INTO assistant_folders VALUES (1,'Folder');
            INSERT INTO assistant_session_folders VALUES ('session-fixture',1);
            INSERT INTO assistant_session_dates VALUES ('session-fixture','2026-12-10');
            INSERT INTO assistant_turns (id,session_id,user_text,reply) VALUES ('turn-fixture','session-fixture','Question','Answer');
            INSERT INTO pronunciation_credentials VALUES ('model-a','remote','https://example.test','local-ciphertext');").unwrap();
    }
    // let archived = invoke(&webview, "export_workspace", json!({})).unwrap();
    // 2026-12-12：旧会话仍导出原有字段形状，旧备份的校验值可以通过验证。
    let legacy_archive = invoke(&webview, "export_workspace", json!({})).unwrap();
    assert!(legacy_archive["assistant"]["sessions"][0].get("originModule").is_none());
    invoke(&webview, "preview_workspace_restore", json!({"backup": legacy_archive, "mode": "replace"})).unwrap();
    // 2026-12-12：模块信息与原有手动文件夹和日期一并往返备份。
    {
        let db = app.state::<Database>();
        db.lock().unwrap().execute("INSERT INTO assistant_session_modules VALUES ('session-fixture','listening')", []).unwrap();
    }
    let archived = invoke(&webview, "export_workspace", json!({})).unwrap();
    assert_eq!(archived["assistant"]["sessions"][0]["originModule"], "listening");
    assert_eq!(archived["checksumVersion"], 2);
    assert_eq!(archived["assistant"]["sessions"][0]["turns"][0]["reply"], "Answer");
    assert!(!archived.to_string().contains("local-ciphertext"));
    let mut changed = archived.clone();
    changed["assistant"]["folders"][0]["name"] = json!("Renamed");
    assert!(invoke(&webview, "preview_workspace_restore", json!({"backup": changed, "mode": "replace"})).is_err());
    let old = json!({"format":"ietls4pass-backup-v1","records":[],"documents":[]});
    restore(&webview, &old, "replace");
    assert_eq!(invoke(&webview, "export_workspace", json!({})).unwrap()["assistant"], archived["assistant"]);
    let applied = restore(&webview, &archived, "replace");
    assert_eq!(applied["addedAssistantSessions"], 1);
    assert_eq!(invoke(&webview, "export_workspace", json!({})).unwrap()["assistant"], archived["assistant"]);
    let db = app.state::<Database>();
    let count: i64 = db.lock().unwrap().query_row("SELECT count(*) FROM pronunciation_credentials", [], |row| row.get(0)).unwrap();
    assert_eq!(count, 1);
}

// 2026-12-13：旧会话拖进模块后保留原日期和正文，也可重新选择归档模块。
#[test]
fn legacy_assistant_session_can_be_assigned_to_a_module() {
    let (app, webview) = workspace();
    {
        let db = app.state::<Database>();
        db.lock().unwrap().execute_batch("INSERT INTO assistant_sessions VALUES ('legacy-session','Title');
            INSERT INTO assistant_folders VALUES (1,'Folder');
            INSERT INTO assistant_session_dates VALUES ('legacy-session','2026-12-10');
            INSERT INTO assistant_turns (id,session_id,user_text,reply) VALUES ('legacy-turn','legacy-session','Question','Answer');").unwrap();
    }
    let move_to_module = |module: &str| invoke(&webview, "manage_assistant_history",
        json!({"action":{"kind":"moveSessionToModule","sessionId":"legacy-session","module":module}}));
    move_to_module("listening").unwrap();
    let backup = invoke(&webview, "export_workspace", json!({})).unwrap();
    assert_eq!(backup["assistant"]["sessions"][0]["originModule"], "listening");
    invoke(&webview, "manage_assistant_history",
        json!({"action":{"kind":"moveSession","sessionId":"legacy-session","folderId":1}})).unwrap();
    assert!(move_to_module("unclassified").is_err());
    move_to_module("writing").unwrap();
    let backup = invoke(&webview, "export_workspace", json!({})).unwrap();
    let session = &backup["assistant"]["sessions"][0];
    assert_eq!(session["originModule"], "writing");
    assert_eq!(session["folderId"], Value::Null);
    assert_eq!(session["localDay"], "2026-12-10");
    assert_eq!(session["turns"][0]["reply"], "Answer");
}

// 2026-12-10：同号异库草稿和交卷后的新草稿都必须保留。
#[test]
fn writing_commit_only_removes_the_matching_draft_once() {
    let (_app, webview) = workspace();
    let draft = |id: &str, bank: &str| json!({"id":id,"bankId":bank,"task":"2","questionId":"same","title":"Question",
        "file":"Task 2/1.json","answer":"Answer","updatedAt":"2026-12-10T00:00:00Z","elapsedMs":0});
    put(&webview, "writing-drafts", "first", draft("first", "bank-a")).unwrap();
    put(&webview, "writing-drafts", "second", draft("second", "bank-b")).unwrap();
    let submit = json!({"submission":{"id":"submission-a","bankId":"bank-a","task":"2","questionId":"same",
        "title":"Question","answer":"Answer","submittedAt":"2026-12-10T00:01:00Z"},"draftIds":["first","second"]});
    invoke(&webview, "commit_writing_submission", submit.clone()).unwrap();
    assert_eq!(documents(&webview, "writing-drafts")[0]["id"], "second");
    put(&webview, "writing-drafts", "first", draft("first", "bank-a")).unwrap();
    invoke(&webview, "commit_writing_submission", submit).unwrap();
    assert_eq!(documents(&webview, "writing-drafts").as_array().unwrap().len(), 2);
}

#[test]
fn mixed_backup_retains_current_records_drafts_and_replay_only() {
    let (_app, webview) = workspace();
    let reading = result("reading", "reading");
    let listening = result("listening", "listening");
    let child = result("old-child", "reading");
    let mut parent = result("old-parent", "suite");
    parent["children"] = json!([child, {"id": "reading", "examId": "other-passage"}]);
    let mut marked_draft = seed();
    marked_draft["readingTiming"] = json!({"suitePosition": 2});
    let archive_id = "legacy-import:recovery.drafts";
    let backup = json!({"format": "ietls4pass-backup-v1", "records": [reading, child, parent, listening], "documents": [
        doc("annotations", "reading", json!({"notes": "keep"})),
        doc("annotations", "old-child", json!({"notes": "omit"})),
        doc("review-plans", "old-plan", json!({"recordId": "old-child"})),
        doc("drafts", DRAFT_ID, seed()),
        doc("drafts", "bank:marked", marked_draft.clone()),
        doc("listening-drafts", "bank:marked", marked_draft.clone()),
        doc("listening-highlights", "question:old-child", json!([])),
        doc("settings", archive_id, json!([marked_draft, {"id": "old-child"}, {"id": "ordinary"}])),
        doc("interrupted", "old-parent", json!({})),
    ]});
    let applied = restore(&webview, &backup, "merge");
    assert_eq!(applied["addedRecords"], 2);
    assert_eq!(applied["addedDocuments"], 3);
    assert_eq!(documents(&webview, "annotations"), json!([doc("annotations", "reading", json!({"notes":"keep"}))]));
    assert_eq!(documents(&webview, "review-plans"), json!([]));
    assert_eq!(documents(&webview, "settings"), json!([doc("settings", archive_id, json!([{"id":"ordinary"}]))]));
    assert_eq!(open(&webview, DRAFT_ID, "new-writer", seed()).unwrap()["recovered"], true);
    assert_eq!(restore(&webview, &backup, "merge")["addedRecords"], 0);
    let exported = invoke(&webview, "export_workspace", json!({})).unwrap();
    assert_eq!(exported["records"], json!([listening, reading]));
    let applied = restore(&webview, &exported, "replace");
    let rollback = invoke(&webview, "read_workspace_backup", json!({"id": applied["rollbackId"]})).unwrap();
    assert_eq!(rollback, exported);
}

#[test]
fn old_database_rows_and_direct_writes_cannot_reappear_in_history() {
    let (app, webview) = workspace();
    let child = result("unmarked-child", "reading");
    let mut parent = result("old-parent", "suite");
    parent["children"] = json!([child]);
    {
        let state = app.state::<Database>();
        let connection = state.lock().unwrap();
        for row in [&parent, &child] {
            connection.execute("INSERT INTO practice_records VALUES (?1, ?2, ?3)",
                rusqlite::params![row["id"].as_str(), row["submittedAt"].as_str(), row.to_string()]).unwrap();
        }
        reading::write_document(&connection, "annotations", "unmarked-child", &json!({"notes":"old"})).unwrap();
    }
    assert_eq!(invoke(&webview, "list_records", json!({})).unwrap(), json!([]));
    assert_eq!(documents(&webview, "annotations"), json!([]));
    assert!(invoke(&webview, "save_record", json!({"record":child})).is_err());
    let mut nested = result("new-id", "reading");
    nested["raw"] = json!({"readingTiming": {"suiteId":"old"}});
    assert!(invoke(&webview, "save_record", json!({"record":nested})).is_err());
    assert!(put(&webview, "settings", "legacy-import:recovery.drafts", json!([nested])).is_err());
    let only_old = json!({"format": "ietls4pass-backup-v1", "records": [parent, child], "documents": []});
    assert!(invoke(&webview, "preview_workspace_restore", json!({"backup":only_old,"mode":"replace"})).is_err());
}

#[test]
fn section_submit_and_single_passage_history_remain_independent() {
    let (_app, webview) = workspace();
    let reading = result("score-reading", "reading");
    invoke(&webview, "save_record", json!({"record":reading})).unwrap();
    let draft = json!({"id":"score-listening", "bankId":"bank", "examId":"section", "startedAt":"2026-11-28T00:00:00Z",
        "revision":1, "elapsedMs":1, "position":0, "answers": {"q1":"sample"}});
    let mut retired = draft.clone();
    retired["readingTiming"] = json!({"suitePosition": 2});
    assert!(invoke(&webview, "save_listening_draft", json!({"draftId":"bank:section","draft":retired})).is_err());
    invoke(&webview, "save_listening_draft", json!({"draftId":"bank:section","draft":draft})).unwrap();
    let mut section = result("score-listening", "listening");
    section["examId"] = draft["examId"].clone();
    section["answers"] = draft["answers"].clone();
    section["possible"] = json!(10);
    section["details"] = json!(vec![json!({}); 10]);
    let arguments = json!({"draftId":"bank:section","record": section,"expected":{"id":"score-listening","revision":1}});
    assert_eq!(invoke(&webview, "commit_listening_section", arguments.clone()).unwrap(), section);
    assert_eq!(invoke(&webview, "commit_listening_section", arguments).unwrap(), section);
    assert_eq!(documents(&webview, "listening-drafts"), json!([]));
    assert_eq!(invoke(&webview, "list_records", json!({})).unwrap(), json!([section, reading]));
}

// 2026-11-28：教师表存在时仍使用同一 V1 工作区备份入口。
#[test]
fn original_workspace_backup_remains_compatible_with_schema10() {
    let (app, webview)=workspace();
    {
        let db=app.state::<Database>();
        let conn=db.lock().unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
        conn.execute_batch(crate::ai_teacher::MIGRATION).unwrap();
        conn.execute_batch("PRAGMA user_version=10;").unwrap();
    }
    let sample=result("normal-v1","reading");
    invoke(&webview,"save_record",json!({"record":sample})).unwrap();
    put(&webview,"settings","theme",json!("dark")).unwrap();
    let original=invoke(&webview,"export_workspace",json!({})).unwrap();
    assert_eq!(original["format"],"ietls4pass-backup-v1");
    let restored=restore(&webview,&original,"replace");
    assert_eq!(restored["addedRecords"],1);
    assert_eq!(restored["addedDocuments"],1);
    assert_eq!(invoke(&webview,"export_workspace",json!({})).unwrap(),original);
}

// 2026-12-01：9988 听写记录使用独立的文档集合，不能落进四科成绩。
#[test]
fn answer_word_attempts_is_a_known_collection() {
    assert!(super::collection("answer-word-attempts").is_ok());
    assert!(super::collection("answer-word-attempt").is_err());
}

// 2026-12-01：写作草稿和批改结果沿用正式作文的字段边界。
#[test]
fn writing_drafts_and_analyses_are_validated_before_storage() {
    assert!(super::collection("writing-drafts").is_ok());
    assert!(super::collection("writing-analyses").is_ok());
    let (_app, webview) = workspace();
    let draft = json!({
        "id": "2:6860", "task": "2", "questionId": "6860", "title": "剑雅10 Test 4",
        "bankId": "bank", "file": "Task 2/利弊比较题/C10T4W2_剑雅10 Test 4.json",
        "answer": "A sample answer.", "elapsedMs": 1000, "updatedAt": "2026-12-01T00:00:00Z",
    });
    put(&webview, "writing-drafts", "2:6860", draft.clone()).unwrap();
    assert_eq!(documents(&webview, "writing-drafts")[0]["value"], draft);
    let mut missing = draft.clone();
    missing.as_object_mut().unwrap().remove("bankId");
    assert!(put(&webview, "writing-drafts", "2:6860", missing).is_err());

    let analysis = json!({
        "id": "sub-1", "submissionId": "sub-1", "task": "2", "questionId": "6860",
        "title": "剑雅10 Test 4", "createdAt": "2026-12-01T00:00:00Z", "model": "mock",
        "content": "## 估分\n\nA sample feedback.",
    });
    put(&webview, "writing-analyses", "sub-1", analysis.clone()).unwrap();
    assert_eq!(documents(&webview, "writing-analyses")[0]["value"], analysis);
    let mut empty = analysis;
    empty["content"] = json!("");
    assert!(put(&webview, "writing-analyses", "sub-1", empty).is_err());
}

// 2026-12-02：教师报告与模型配置随备份迁移，API Key 仍只留本机。
#[test]
fn teacher_reports_and_model_settings_restore_without_credentials() {
    let (app, webview) = teacher_workspace();
    {
        let database = app.state::<Database>();
        let connection = database.lock().unwrap();
        connection.execute_batch(r#"
            INSERT INTO practice_records (id, submitted_at, record_json)
            VALUES ('record-1', '2026-12-02T00:00:00Z',
                    '{"id":"record-1","kind":"listening","title":"demo","submittedAt":"2026-12-02T00:00:00Z"}');
            INSERT INTO learning_attempts
              (attempt_id, subject, native_store, native_id, native_digest, adapter_version, question_key,
               capture_source_version, completed_at_ms, completion_basis, summary_json, indexed_at_ms,
               next_analysis_version)
            VALUES ('att-1', 'listening', 'practice_records', 'record-1',
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'adapter-v1',
                    NULL, NULL, 1, 'submitted_at', '{"title":"demo"}', 1, 1);
            INSERT INTO learning_evidence_blobs (content_hash, byte_length, data, created_at_ms)
            VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 4, X'01020304', 1);
            INSERT INTO learning_evidence_snapshots
              (snapshot_id, attempt_id, manifest_hash, native_digest, source_version, quality, manifest_json,
               created_at_ms)
            VALUES ('snap-1', 'att-1',
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                    NULL, 'at_attempt', '{}', 1);
            INSERT INTO learning_evidence_items
              (snapshot_id, evidence_id, kind, storage, content_hash, blob_hash, locator_json, policy)
            VALUES ('snap-1', 'ev-1', 'transcript_sentence', 'copy',
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '{}', 'local_only');
            INSERT INTO ai_analysis_jobs
              (job_id, attempt_id, snapshot_id, version_no, request_id, request_digest, input_hash, mode, state,
               phase, dispatch_state, run_count, remote_count, lease_token, lease_until_ms, next_run_at_ms,
               revision, error_code, request_json, telemetry_json, created_at_ms, updated_at_ms)
            VALUES ('job-1', 'att-1', 'snap-1', 1, 'req-1',
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                    'model', 'succeeded', 'done', 'response_committed', 1, 1, NULL, NULL, NULL, 1, NULL,
                    '{}', '{}', 1, 1);
            INSERT INTO ai_session_reports
              (report_id, job_id, attempt_id, snapshot_id, version_no, schema_version, taxonomy_version,
               report_hash, report_json, created_at_ms)
            VALUES ('rep-1', 'job-1', 'att-1', 'snap-1', 1, 1, 'tax-v1',
                    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '{"ok":true}', 1);
            INSERT INTO ai_weakness_observations
              (observation_id, report_id, attempt_id, taxonomy_code, question_id, finding_id, reliability,
               evidence_ids_json)
            VALUES ('obs-1', 'rep-1', 'att-1', 'code.x', NULL, 'finding-1', 'observed', '["ev-1"]');
            INSERT INTO ai_model_connections
              (name, base_url, model, active, models_json, generation_parameters_json, timeout_seconds)
            VALUES ('provider', 'https://api.example.com', 'model-a', 1, '["model-a"]', '{}', 60);
            INSERT INTO ai_model_credentials (connection_id, api_key) VALUES (last_insert_rowid(), 'secret');
        "#).unwrap();
    }
    let backup = invoke(&webview, "export_workspace", json!({})).unwrap();
    assert_eq!(backup["teacher"]["attempts"][0]["reports"][0]["reportId"], "rep-1");
    assert_eq!(backup["teacher"]["blobs"][0]["byteLength"], 4);
    assert_eq!(backup["teacher"]["blobs"][0]["data"], "AQIDBA==");
    assert_eq!(backup["models"][0]["name"], "provider");
    assert!(backup["models"][0].get("apiKey").is_none());
    assert!(!backup.to_string().contains("secret"));
    {
        let database = app.state::<Database>();
        let connection = database.lock().unwrap();
        connection.execute_batch(
            "DELETE FROM ai_weakness_observations;
             DELETE FROM ai_session_reports;
             DELETE FROM ai_analysis_jobs;
             DELETE FROM learning_evidence_items;
             DELETE FROM learning_evidence_snapshots;
             DELETE FROM learning_evidence_blobs;
             DELETE FROM learning_attempts;",
        ).unwrap();
    }
    let preview = invoke(&webview, "preview_workspace_restore",
        json!({"backup": backup, "mode": "merge"})).unwrap();
    assert_eq!(preview["incomingTeacherAttempts"], 1);
    assert_eq!(preview["incomingModels"], 1);
    let applied = invoke(&webview, "apply_workspace_restore",
        json!({"backup": backup, "mode": "merge", "token": preview["token"]})).unwrap();
    assert_eq!(applied["addedTeacherAttempts"], 1);
    assert_eq!(applied["addedModels"], 0, "同名同地址的模型配置保留本机版本");
    {
        let database = app.state::<Database>();
        let connection = database.lock().unwrap();
        let reports: i64 = connection.query_row("SELECT count(*) FROM ai_session_reports", [], |row| row.get(0)).unwrap();
        let blobs: i64 = connection.query_row("SELECT sum(byte_length) FROM learning_evidence_blobs", [], |row| row.get(0)).unwrap();
        let key: String = connection.query_row("SELECT api_key FROM ai_model_credentials", [], |row| row.get(0)).unwrap();
        assert_eq!((reports, blobs), (1, 4));
        assert_eq!(key, "secret");
        connection.execute_batch(
            "DELETE FROM ai_model_credentials;
             DELETE FROM ai_model_connections;",
        ).unwrap();
    }
    let preview = invoke(&webview, "preview_workspace_restore",
        json!({"backup": backup, "mode": "merge"})).unwrap();
    let applied = invoke(&webview, "apply_workspace_restore",
        json!({"backup": backup, "mode": "merge", "token": preview["token"]})).unwrap();
    assert_eq!(applied["addedModels"], 1);
    {
        let database = app.state::<Database>();
        let connection = database.lock().unwrap();
        let models: i64 = connection.query_row("SELECT count(*) FROM ai_model_connections", [], |row| row.get(0)).unwrap();
        let credentials: i64 = connection.query_row("SELECT count(*) FROM ai_model_credentials", [], |row| row.get(0)).unwrap();
        assert_eq!((models, credentials), (1, 0), "恢复的模型配置不带密钥");
    }
}
// 2026-12-03：通过测试进程内的 HTTP 夹具验证 IPC 路由和保存，不向产品注册模拟模型。
#[test]
fn pronunciation_ipc_routes_and_preserves_history() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::{io::{BufRead, BufReader, Read, Write}, net::TcpListener, time::Duration};

    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for (path, payload) in [
            ("GET /health?", json!({"schemaVersion": 1, "capabilities": {"reduction": "supported", "phoneme": "unsupported"}})),
            ("POST /assess ", json!({"schemaVersion": 1, "modelVersion": "fixture-v1",
                "findings": [{"ruleId":"reduction","status":"acceptableVariant","interval":{"startMs":0,"endMs":1}}]})),
            ("POST /assess ", Value::Null),
        ] {
            let (mut client, _) = listener.accept().unwrap();
            client.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&mut client);
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            assert!(line.starts_with(path), "{line}");
            let mut length = 0;
            loop {
                line.clear();
                if reader.read_line(&mut line).unwrap() == 0 || line.trim().is_empty() { break; }
                if let Some((name, value)) = line.split_once(':') {
                    if name.eq_ignore_ascii_case("content-length") { length = value.trim().parse().unwrap(); }
                }
            }
            if length > 0 {
                let mut bytes = vec![0; length];
                reader.read_exact(&mut bytes).unwrap();
                let body: Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(body["model"], "fixture");
                assert_eq!(body["requiredCapabilities"], json!(["reduction"]));
            }
            drop(reader);
            let body = payload.to_string();
            let status = if payload.is_null() { "503 Service Unavailable" } else { "200 OK" };
            write!(client, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        }
    });

    let (_app, webview) = workspace();
    let model = json!({"id":"model-a","name":"Test fixture only","providerId":"local","endpoint":endpoint,"model":"fixture",
        "version":"seed","timeoutSeconds":5,"enabled":true,"parameters":{},"capabilities":{},"hasKey":false});
    invoke(&webview, "save_pronunciation_model", json!({"model":model})).unwrap();
    assert_eq!(invoke(&webview, "select_pronunciation_model", json!({"id":"model-a"})).unwrap()["selectedId"], "model-a");
    let checked = invoke(&webview, "test_pronunciation_model", json!({"id":"model-a"})).unwrap();
    assert_eq!(checked["models"][0]["capabilities"]["reduction"], "supported");

    let mut wav = Vec::from(&b"RIFF\x46\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80\x3e\x00\x00\x00\x7d\x00\x00\x02\x00\x10\x00data\x22\x00\x00\x00"[..]);
    wav.resize(78, 0);
    let take = json!({"input":{"id":"recording-1","exerciseId":"weak-to-assess","recording":STANDARD.encode(wav)}});
    invoke(&webview, "save_pronunciation_attempt", take.clone()).unwrap();
    invoke(&webview, "save_pronunciation_attempt", take).unwrap();
    let assessment_request = |id: &str, required: &str| json!({"request":{"requestId":id,"attemptId":"recording-1",
        "reference":"I need to leave.","locale":"en-US","ruleIds":["reduction"],"required":[required]}});
    assert!(invoke(&webview, "assess_pronunciation", assessment_request("unsupported", "phoneme")).is_err());
    let assessed = invoke(&webview, "assess_pronunciation", assessment_request("assessment-1", "reduction")).unwrap();
    assert_eq!(assessed["assessments"][0]["source"]["version"], "fixture-v1");
    assert_eq!(assessed["assessments"][0]["findings"][0]["status"], "acceptableVariant");
    assert!(invoke(&webview, "assess_pronunciation", assessment_request("assessment-2", "reduction")).is_err());
    invoke(&webview, "select_pronunciation_model", json!({"id":null})).unwrap();
    assert!(invoke(&webview, "assess_pronunciation", assessment_request("offline", "reduction")).is_err());
    let history = documents(&webview, "pronunciation-attempts");
    assert_eq!(history.as_array().unwrap().len(), 1);
    assert_eq!(history[0]["value"], assessed);
    assert_eq!(invoke(&webview, "pronunciation_settings", json!({})).unwrap()["selectedId"], Value::Null);
    server.join().unwrap();
}
