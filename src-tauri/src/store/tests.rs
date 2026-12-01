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
    let connection = Connection::open_in_memory().unwrap();
    connection.execute_batch(include_str!("../../migrations/001_practice.sql")).unwrap();
    connection.execute_batch(include_str!("../../migrations/002_reading_writers.sql")).unwrap();
    // 2026-11-28：用同一套模拟命令验证混合恢复、回退点和历史读取。
    connection.execute_batch(include_str!("../../migrations/004_backup_diagnostics.sql")).unwrap();
    let app = mock_builder()
        .manage(Database(Some(Mutex::new(connection))))
        .invoke_handler(tauri::generate_handler![
            super::list_documents, super::put_document, reading::open_reading_draft, reading::save_reading_draft,
            super::list_records, super::save_record, super::export_workspace,
            backup::preview_workspace_restore, backup::apply_workspace_restore, backup::read_workspace_backup,
            listening::save_listening_draft, listening::commit_listening_section,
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
