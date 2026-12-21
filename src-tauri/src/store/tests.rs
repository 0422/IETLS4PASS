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

// 2026-12-20：用同一工作区核对总览、详情的兼容过滤与成就输入，确保精简只作用于返回值。
#[test]
fn overview_projects_history_after_legacy_filtering() {
    let (app, window) = workspace();
    let source = json!({"id":"a","kind":"reading","examId":"old","bankId":"east","source":"legacy",
        "title":"same","elapsedMs":120,"submittedAt":"today","points":2,"possible":3,
        "details":[{"type":"one","answer":"secret"},{"type":"one"},{"type":"two"}],"raw":"secret"});
    {
        let db = app.state::<Database>();
        let connection = db.lock().unwrap();
        for record in [source.clone(), json!({"id":"child","kind":"reading"}),
            json!({"id":"suite:old","children":["child",{"id":"a","bankId":"west"}]})] {
            connection.execute("INSERT INTO practice_records VALUES (?1,'today',?2)",
                [record["id"].as_str().unwrap(), &record.to_string()]).unwrap();
        }
        for (category, value) in [
            ("writing-submissions", json!({"task":"2","file":"old","bankId":"west","questionId":"q","submittedAt":"t",
                "answer":" \u{feff}one\u{a0} two\u{85}three\n","wordCount":42})),
            ("speaking-sessions", json!({"id":"a","topicId":"t","revision":4,"messageRevision":3,
                "messages":[{"role":"assistant","content":"secret"},{"role":"user","content":"secret"}]})),
            ("speaking-analyses", json!({"sessionId":"a","messages":2,"sessionRevision":3,
                "content":" \u{feff}\n","previousVersions":[{"content":"secret"}]})),
        ] {
            connection.execute("INSERT INTO workspace_documents VALUES (?1,'a',?2)", [category, &value.to_string()]).unwrap();
        }
    }
    let rows = invoke(&window, "list_records", json!({"overview":true})).unwrap();
    assert_eq!(rows, json!([{"id":"a","kind":"reading","examId":"old","bankId":"east","source":"legacy",
        "title":"same","elapsedMs":120,"submittedAt":"today","points":2,"possible":3,"readingTypes":["one","two"]}]));
    assert_eq!(invoke(&window, "list_records", json!({})).unwrap(), json!([source]));
    let summary = |category: &str| invoke(&window, "list_documents",
        json!({"category":category,"overview":true})).unwrap()[0]["value"].clone();
    assert_eq!(summary("writing-submissions"), json!({"task":"2","file":"old","bankId":"west","questionId":"q","submittedAt":"t","words":2}));
    assert_eq!(summary("speaking-sessions"), json!({"id":"a","topicId":"t","revision":4,"messageRevision":3,
        "messages":[{"role":"assistant"},{"role":"user"}]}));
    assert_eq!(summary("speaking-analyses"), json!({"sessionId":"a","messages":2,"sessionRevision":3,"hasContent":false}));
    assert_eq!(documents(&window, "speaking-analyses")[0]["value"]["previousVersions"][0]["content"], "secret");
}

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
    // 2026-12-19：测试数据库与应用拥有相同的工作区代次。
    connection.execute_batch(include_str!("../../migrations/015_workspace_generation.sql")).unwrap();
    if teacher {
        connection.execute_batch(include_str!("../../migrations/007_ai_models.sql")).unwrap();
        connection.execute_batch(include_str!("../../migrations/008_llm_profiles.sql")).unwrap();
        // 2026-12-19：重置事务会清理目录绑定。
        connection.execute_batch(include_str!("../../migrations/009_resource_directories.sql")).unwrap();
        connection.execute_batch(include_str!("../../migrations/010_ai_teacher.sql")).unwrap();
        // 2026-12-20：模拟 IPC 工作区使用与安装教师表后相同的证据清理触发器。
        // 2026-12-20：模拟库启用受保护凭据表，改址回滚用例改为在真实密文写入点注入失败。
        connection.execute_batch(include_str!("../../migrations/016_teacher_evidence_cleanup.sql")).unwrap();
        connection.execute_batch(include_str!("../../migrations/017_text_model_credentials.sql")).unwrap();
    }
    let app = mock_builder()
        // .manage(Database(Some(Mutex::new(connection))))
        // 2026-12-20：测试库与正式连接一样隔离退役身份。
        .manage(Database(Some(Mutex::new(connection)), Mutex::default()))
        // 2026-12-03：发音 IPC 验收只使用内存库，不连接个人桌面数据库。
        .manage(super::pronunciation::PronunciationAssessmentService::default())
        // 2026-12-21：泛听偏好和记录使用同一真实分发器、独立内存库及取消凭证。
        .manage(super::extensive_listening::transcript::Access::default())
        .invoke_handler(tauri::generate_handler![
            super::workspace_generation,
            super::extensive_listening::progress::extensive_preferences,
            super::extensive_listening::progress::save_extensive_progress,
            super::extensive_listening::transcript::release_extensive_track,
            // 2026-12-20：按正式注册的 IPC 名称验证拒绝路径，避免把未注册误当作权限生效。
            super::delete_document, super::delete_records, super::diagnostics::record_diagnostic,
            super::diagnostics::diagnostic_report, super::diagnostics::configure_diagnostics, super::diagnostics::clear_diagnostics,
            super::list_documents, super::put_document, reading::open_reading_draft, reading::save_reading_draft,
            // 2026-12-21：在隔离的内存库测试计划与逐题复测的原子写入。
            reading::apply_review_feedback,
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
            // 2026-12-20：内存库覆盖 Task 2 和口语的报告版本竞争。
            super::begin_report, super::save_writing_failure, super::speaking::save_speaking_session,
            // 2026-12-19：从临时题库通过真实 IPC 读取、核对版本并保存讲解。
            super::bank::read_bank_text, super::bank::save_writing_explanation,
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

// 2026-12-20：隔离库逐次核对预览、实际增量与原始备份，检查同键作答不会借用其他版本的报告。
fn check_merge(w: &WebviewWindow<MockRuntime>, backup: &Value) -> Value {
    let preview = invoke(w, "preview_workspace_restore", json!({"backup":backup,"mode":"merge"})).unwrap();
    let before = invoke(w, "export_workspace", json!({})).unwrap();
    let result = invoke(w, "apply_workspace_restore", json!({"backup":backup,"mode":"merge","token":preview["token"]}));
    let after = invoke(w, "export_workspace", json!({})).unwrap();
    if preview["canApply"] == false {
        assert!(result.is_err());
        assert_eq!(before, after);
    } else {
        let applied = result.unwrap();
        for (key, added) in [("records","addedRecords"), ("documents","addedDocuments"), ("teachers","addedTeacherAttempts")] {
            let counts = &preview[key];
            let number = |field: &str| counts[field].as_u64().unwrap();
            assert_eq!(number("original"), number("accepted") + number("skipped"));
            assert_eq!(number("accepted"), number("conflicts") + number("planned"));
            assert_eq!(counts["planned"], applied[added]);
        }
    }
    preview
}

#[test]
fn restore_preserves_record_versions_and_rechecks_the_original_input() {
    let (_app, w) = workspace();
    let mut first = result("same", "reading");
    first["children"] = json!([]);
    let original = json!({"format":"ietls4pass-backup-v1", "records":[first], "documents":[]});
    assert_eq!(check_merge(&w, &original)["records"]["planned"], 1);
    let mut incoming = original.clone();
    incoming["documents"] = json!([
        doc("annotations","same",json!({"notes":"note"})),
        doc("reading-analyses","same",json!({"recordId":"same","createdAt":"d","content":"analysis"}))
    ]);
    let mut other = incoming.clone();
    other["records"][0]["answers"] = json!({"q":"different"});
    let plan = check_merge(&w, &other);
    assert_eq!(plan["records"]["conflictReasons"]["different"], 1);
    assert_eq!(plan["documents"]["reasons"]["groupConflict"], 2);
    assert_eq!(documents(&w, "reading-analyses"), json!([]));
    let plan = check_merge(&w, &incoming);
    assert_eq!(plan["records"]["conflictReasons"]["identical"], 1);
    assert_eq!(plan["documents"]["planned"], 2);
    assert_eq!(check_merge(&w, &incoming)["documents"]["conflicts"], 2);
    let mut changed = json!({"format":"ietls4pass-backup-v1", "records":[
        result("next","reading"), {"type":"SUITE"}, {"sessionId":"suite:s"}, {"raw":{"pendingResult":{"suiteId":"s"}}}
    ], "documents":[]});
    let plan = invoke(&w, "preview_workspace_restore", json!({"backup":changed,"mode":"merge"})).unwrap();
    assert_eq!(plan["records"]["reasons"]["suite"], 3);
    changed["records"][1]["title"] = json!("changed after preview");
    assert!(invoke(&w,"apply_workspace_restore",json!({"backup":changed,"mode":"merge","token":plan["token"]})).is_err());
    assert_eq!(invoke(&w,"export_workspace",json!({})).unwrap()["records"],json!([first]));
}

#[test]
fn restore_speaking_groups_require_matching_messages_revision_and_audio() {
    let (_app, w) = workspace();
    let session = json!({"id":"s","topicId":"topic","title":"topic","part":1,"mode":"practice","revision":2,
        "messageRevision":2,"startedAt":"t","updatedAt":"t","phase":"finished","elapsedMs":0,"phaseStartedMs":0,
        "messages":[{"role":"user","phase":"questions","at":"t","elapsedMs":0,"content":"here","audioId":"clip","input":"voice"}]});
    let report = json!({"id":"s","sessionId":"s","sessionRevision":2,"messages":1,"topicId":"topic","part":1,
        "title":"topic","mode":"practice","startedAt":"t","createdAt":"t","model":"mock","rounds":1,"content":"feedback"});
    let audio = json!({"sessionId":"s","wav":"UklGRiYAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQIAAAAAAA=="});
    let backup = json!({"format":"ietls4pass-backup-v1","records":[],"documents":[
        doc("speaking-analyses","s",report),doc("speaking-sessions","s",session),doc("speaking-audio","clip",audio)
    ]});
    let mut invalid = backup.clone();
    invalid["documents"][0]["value"]["sessionRevision"] = json!(1);
    let plan = check_merge(&w, &invalid);
    assert_eq!(plan["canApply"], false);
    assert_eq!(plan["documents"]["reasons"]["version"], 3);
    let mut missing = backup.clone();
    missing["documents"].as_array_mut().unwrap().pop();
    missing["records"] = json!([result("independent","reading")]);
    let plan = check_merge(&w, &missing);
    assert_eq!(plan["documents"]["reasons"]["missingAudio"], 2);
    assert_eq!(plan["records"]["planned"], 1);
    let mut wrong = backup.clone();
    wrong["documents"][2]["value"]["sessionId"] = json!("other");
    assert_eq!(check_merge(&w, &wrong)["documents"]["skipped"], 3);
    let mut broken = backup.clone();
    broken["documents"][2]["value"]["wav"] = json!("");
    assert_eq!(check_merge(&w, &broken)["documents"]["reasons"], json!({"invalidAudio":1,"missingAudio":2}));
    assert_eq!(documents(&w, "speaking-sessions"), json!([]));
    let mut local = backup.clone();
    local["documents"].as_array_mut().unwrap().remove(0);
    assert_eq!(check_merge(&w, &local)["documents"]["planned"], 2);
    let mut edited = backup.clone();
    edited["documents"][1]["value"]["messages"][0]["content"] = json!("same length, different answer");
    let plan = check_merge(&w, &edited);
    assert_eq!(plan["documents"]["conflictReasons"]["different"], 1);
    assert_eq!(plan["documents"]["reasons"]["groupConflict"], 1);
    assert_eq!(documents(&w,"speaking-analyses"),json!([]));
    assert_eq!(check_merge(&w, &backup)["documents"]["planned"], 1);
    assert_eq!(check_merge(&w, &backup)["documents"]["conflictReasons"]["identical"], 3);
    let roundtrip = invoke(&w,"export_workspace",json!({})).unwrap();
    assert!(roundtrip["documents"].as_array().unwrap().contains(&backup["documents"][2]));
    // 2026-12-20：批删、同键录音直写和独立删除均不得改变已提交会话及关联报告。
    for d in backup["documents"].as_array().unwrap() {
        let category = d["collection"].as_str().unwrap();
        let id = d["id"].as_str().unwrap();
        assert!(put(&w,category,id,d["value"].clone()).is_err());
        assert!(invoke(&w,"delete_document",json!({"category":category,"id":id})).is_err());
    }
    let refused = invoke(&w,"delete_records",json!({"ids":["independent"],"speakingSessionIds":["s"]})).unwrap_err();
    assert!(refused.as_str().unwrap().contains("已停用"));
    assert_eq!(invoke(&w,"export_workspace",json!({})).unwrap(),roundtrip);
}

// 2026-12-20：正文、批改文档键和交卷时刻必须共同指向同一版本。
#[test]
fn restore_writing_checks_submission_key_time_and_answer() {
    let (_app, w) = workspace();
    let submission = json!({"id":"a","bankId":"main","task":"2","questionId":"q","title":"Essay",
        "answer":"Answer","submittedAt":"t"});
    let analysis = json!({"id":"a","submissionId":"a","task":"2","questionId":"q","title":"Essay",
        "submittedAt":"t","createdAt":"t2","model":"mock","content":"Feedback"});
    let mut backup = json!({"format":"ietls4pass-backup-v1","records":[],"documents":[
        doc("writing-submissions","a",submission), doc("writing-analyses","a",analysis)
    ]});
    let mut other = backup.clone();
    other["documents"][1] = doc("writing-analyses","b",json!({
        "id":"b","submissionId":"a","task":"2","questionId":"q","title":"Essay",
        "submittedAt":"t","createdAt":"t2","model":"mock","content":"Feedback"}));
    assert_eq!(check_merge(&w, &other)["documents"]["reasons"]["version"], 2);
    other = backup.clone();
    other["documents"][1]["value"]["submittedAt"] = json!("other");
    assert_eq!(check_merge(&w, &other)["documents"]["reasons"]["version"], 2);
    let mut local = backup.clone();
    local["documents"].as_array_mut().unwrap().pop();
    assert_eq!(check_merge(&w, &local)["documents"]["planned"], 1);
    backup["documents"][0]["value"]["answer"] = json!("Another answer");
    assert_eq!(check_merge(&w, &backup)["documents"]["reasons"]["groupConflict"], 1);
    assert_eq!(documents(&w,"writing-analyses"), json!([]));
}

// 2026-12-19：用同一份合成题目验证版本冲突、连续保存和 Windows 文件占用。
#[test]
fn writing_explanation_ipc_preserves_source_and_rejects_stale_edits() {
    use std::fs;
    let (app, webview) = workspace();
    let dir = std::env::temp_dir().join(format!("writing-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("题目.json");
    app.state::<Database>().lock().unwrap().execute(
        "INSERT INTO bank_folders(id,kind,root,root_key,title) VALUES ('fixture','writing',?1,?1,'合成题库')",
        [dir.to_str().unwrap()],
    ).unwrap();
    let read = || invoke(&webview, "read_bank_text", json!({"id":"fixture","relative":"题目.json"}))
        .unwrap().as_str().unwrap().to_owned();
    let save = |original: &str, document: &str| invoke(&webview, "save_writing_explanation", json!({
        "id":"fixture", "relative":"题目.json", "document":document,
        "expectedRevision":super::notes::revision(original)
    }));
    let source = json!({
        "meta":{"task":"Task 1","questionId":17}, "prompt":{"text":"Describe.", "images":[{"file":"chart.png"}]},
        "modelAnswer":[{"text":"Essay","analysis":"内嵌分析"}], "raw":{"source":"synthetic"}
    });
    for bom in ["", "\u{feff}"] {
        for newline in ["\n", "\r\n"] {
            for end in ["", newline] {
                let body = |value: &Value| serde_json::to_string_pretty(value).unwrap().replace('\n', newline) + end;
                let mut next = source.clone();
                fs::write(&path, format!("{bom}{}", body(&source))).unwrap();
                for explanation in ["第一次\n讲解", "第二次\r\n讲解"] {
                    let opened = read();
                    next["explanation"] = json!(explanation);
                    let document = body(&next);
                    save(&opened, &document).unwrap();
                    let saved = read();
                    assert_eq!(saved, format!("{bom}{document}"));
                    assert_eq!(serde_json::from_str::<Value>(saved.strip_prefix(bom).unwrap()).unwrap(), next);
                    assert!(save(&opened, &document).unwrap_err().as_str().unwrap().contains("重新加载"));
                }
            }
        }
    }
    let opened = read();
    let mut draft: Value = serde_json::from_str(opened.trim_start_matches('\u{feff}')).unwrap();
    draft["explanation"] = json!("我的草稿");
    let document = draft.to_string();
    assert!(save(&opened, &format!("\u{feff}{document}")).is_err());
    draft["meta"]["questionId"] = json!(18);
    assert!(save(&opened, &draft.to_string()).is_err());
    assert_eq!(read(), opened);
    let external = opened.replace("第二次", "外部修改");
    fs::write(&path, &external).unwrap();
    assert!(save(&opened, &document).unwrap_err().as_str().unwrap().contains("复制草稿"));
    assert_eq!(read(), external);
    let double = format!("\u{feff}{external}");
    fs::write(&path, &double).unwrap();
    assert!(save(&double, &document).unwrap_err().as_str().unwrap().contains("BOM"));
    assert_eq!(read(), double);
    fs::write(&path, &external).unwrap();
    // 2026-12-19：允许读写但禁止删除，令原子替换失败，直接覆盖则会破坏原件。
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let held = fs::OpenOptions::new().read(true).share_mode(0x1 | 0x2).open(&path).unwrap();
        assert!(save(&external, &document).is_err());
        assert_eq!(read(), external);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        drop(held);
    }
    save(&external, &document).unwrap();
    assert_eq!(read(), format!("\u{feff}{document}"));
    fs::remove_file(path).unwrap();
    fs::remove_dir(dir).unwrap();
}

// 2026-12-20：旧库升级先读回解封，再移除明文。故意损坏第二条密文验证整批回滚和重启重试。
#[cfg(windows)]
#[test]
fn text_model_migration_verifies_stored_bytes_before_removing_legacy_keys() {
    use super::ai_models::load_text_model;
    let dir = std::env::temp_dir().join(format!("model-upgrade-{}", uuid::Uuid::new_v4()));
    let open = || Database::open_with_teacher(&dir, false).unwrap();
    let counts = |db: &Database| db.lock().unwrap().query_row(
        "SELECT (SELECT count(*) FROM ai_model_credentials), (SELECT count(*) FROM ai_model_protected_credentials)",
        [], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)),
    ).unwrap();
    {
        let db = open();
        db.lock().unwrap().execute_batch(r#"
            DROP TABLE ai_model_protected_credentials;
            DELETE FROM workspace_schema_migrations WHERE name = '017_text_model_credentials';
            INSERT INTO ai_model_connections(id, name, base_url, model, active, models_json, timeout_seconds)
            VALUES (41, 'A', 'http://127.0.0.1:1/v1', 'first', 1, '["first","second"]', 12),
                   (42, 'B', 'http://127.0.0.1:1/v1', 'second', 0, '["second"]', 14);
            INSERT INTO ai_model_credentials VALUES (41, 'fake-legacy-a'), (42, 'fake-legacy-b');
            CREATE TRIGGER block_cleanup BEFORE DELETE ON ai_model_credentials WHEN OLD.connection_id = 42
            BEGIN SELECT RAISE(ABORT, 'fixture'); END;
        "#).unwrap();
    }
    for corrupt in [false, true] {
        let db = open();
        assert_eq!(counts(&db), (2, 0));
        assert!(load_text_model(&db, None).err().unwrap().contains("重新配置"));
        let c = db.lock().unwrap();
        assert!(c.query_row("SELECT count(*) = 2 FROM ai_model_credentials WHERE
            (connection_id=41 AND api_key='fake-legacy-a') OR (connection_id=42 AND api_key='fake-legacy-b')",
            [], |r| r.get::<_, bool>(0)).unwrap());
        if !corrupt {
            c.execute_batch("DROP TRIGGER block_cleanup;
                CREATE TRIGGER corrupt_key AFTER INSERT ON ai_model_protected_credentials WHEN NEW.connection_id = 42
                BEGIN UPDATE ai_model_protected_credentials SET ciphertext = X'010203' WHERE connection_id = 42; END;").unwrap();
        } else {
            c.execute_batch("DROP TRIGGER corrupt_key;").unwrap();
        }
    }
    let ciphertext = |db: &Database| db.lock().unwrap().query_row(
        "SELECT ciphertext FROM ai_model_protected_credentials WHERE connection_id = 41",
        [], |r| r.get::<_, Vec<u8>>(0),
    ).unwrap();
    let first = {
        let db = open();
        assert_eq!(counts(&db), (0, 2));
        assert_eq!(load_text_model(&db, None).unwrap().connection_id, 41);
        assert!(load_text_model(&db, None).unwrap().api_key.as_deref() == Some("fake-legacy-a"));
        assert!(load_text_model(&db, Some(42)).unwrap().api_key.as_deref() == Some("fake-legacy-b"));
        ciphertext(&db)
    };
    {
        let db = open();
        assert_eq!(ciphertext(&db), first);
        assert_eq!(counts(&db), (0, 2));
        db.lock().unwrap().execute_batch("UPDATE ai_model_protected_credentials SET ciphertext =
            (SELECT ciphertext FROM ai_model_protected_credentials WHERE connection_id = 41) WHERE connection_id = 42;
            UPDATE ai_model_connections SET base_url='http://127.0.0.1:2/v1' WHERE id=41;").unwrap();
        for id in [41, 42] {
            assert!(load_text_model(&db, Some(id)).err().unwrap().contains("重新配置"));
        }
    }
    std::fs::remove_file(dir.join("ietls4pass.db")).unwrap();
    std::fs::remove_dir(dir).unwrap();
}

// 2026-12-20：待迁移和已迁移的凭据都不随 JSON 备份导出。不可解封时不允许当作无密钥请求。
#[test]
fn text_model_backup_and_unavailable_credentials() {
    use super::ai_models::{load_text_model, migrate_credentials};
    let (app, view) = teacher_workspace();
    let db = app.state::<Database>();
    db.lock().unwrap().execute_batch(r#"
        INSERT INTO ai_model_connections (id,name,base_url,model,active,models_json)
        VALUES (51, 'S5 fixture', 'http://127.0.0.1:1/v1', 'first', 1, '["first"]');
        INSERT INTO ai_model_credentials VALUES (51,'fake-backup-secret');
    "#).unwrap();
    let check_backup = || {
        let portable = invoke(&view, "export_workspace", json!({})).unwrap().to_string();
        assert!(portable.contains("S5 fixture"));
        for forbidden in ["fake-backup-secret", "apiKey", "api_key", "ciphertext", "credentials"] {
            assert!(!portable.contains(forbidden));
        }
    };
    check_backup();
    assert!(load_text_model(&db, None).err().unwrap().contains("重新配置"));
    let result = migrate_credentials(&mut db.lock().unwrap());
    if cfg!(windows) {
        result.unwrap();
        assert!(load_text_model(&db, None).unwrap().api_key.as_deref() == Some("fake-backup-secret"));
        check_backup();
        db.lock().unwrap().execute("UPDATE ai_model_protected_credentials SET version=99", []).unwrap();
        assert!(load_text_model(&db, None).err().unwrap().contains("重新配置"));
    } else {
        assert!(result.is_err());
        assert!(db.lock().unwrap().query_row("SELECT api_key = 'fake-backup-secret' FROM ai_model_credentials",
            [], |r| r.get::<_, bool>(0)).unwrap());
    }
}

// 2026-12-19：只向指定回环端口发送合成消息，检查实际发出的所有 Authorization 头。
#[cfg(windows)]
fn check_model_request(db: &Database, id: i64, service: &std::net::TcpListener, expected: Option<&str>) {
    use std::{io::{BufRead, BufReader, Read, Write}, time::Duration};
    let profile = super::ai_models::load_text_model(db, Some(id)).unwrap();
    assert_eq!(profile.base_url, format!("http://{}/v1", service.local_addr().unwrap()));
    let listener = service.try_clone().unwrap();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(line.starts_with("POST /v1/chat/completions "));
        let mut auth = Vec::new();
        let mut length = 0;
        loop {
            line.clear();
            assert!(reader.read_line(&mut line).unwrap() > 0);
            if line.trim().is_empty() { break; }
            let (name, value) = line.split_once(':').unwrap();
            if name.eq_ignore_ascii_case("authorization") { auth.push(value.trim().to_owned()); }
            if name.eq_ignore_ascii_case("content-length") { length = value.trim().parse().unwrap(); }
        }
        let mut body = vec![0; length];
        reader.read_exact(&mut body).unwrap();
        let reply = r#"{"choices":[{"message":{"content":"ok"}}]}"#;
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len()).unwrap();
        auth
    });
    let messages = [crate::llm::TextMessage { role: crate::llm::TextRole::User, content: "fixture".into() }];
    let reply = tauri::async_runtime::block_on(crate::llm::generate_text(&profile, &messages)).unwrap();
    assert_eq!(reply.content, "ok");
    assert_eq!(server.join().unwrap(), expected.into_iter().collect::<Vec<_>>());
}

// 2026-12-19：修改目标时拒绝沿用密钥，验证事务失败、模型选择及重开隔离数据库。
// 2026-12-20：含密钥的回环服务测试依赖真实用户级 DPAPI。
#[cfg(windows)]
#[test]
fn ai_model_change_requires_new_credentials_or_explicit_keyless() {
    use super::ai_models;
    use std::net::TcpListener;
    let a = TcpListener::bind("127.0.0.1:0").unwrap();
    let b = TcpListener::bind("127.0.0.1:0").unwrap();
    let url_a = format!("http://{}/v1", a.local_addr().unwrap());
    let url_b = format!("http://{}/v1", b.local_addr().unwrap());
    let dir = std::env::temp_dir().join(format!("model-test-{}", uuid::Uuid::new_v4()));
    let open = || {
        let app = mock_builder().manage(Database::open(&dir).unwrap())
            .invoke_handler(tauri::generate_handler![ai_models::save_ai_model, ai_models::list_ai_models,
                ai_models::delete_ai_model,
                ai_models::select_ai_model, ai_models::set_ai_model_variant])
            .build(mock_context(noop_assets())).unwrap();
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        (app, webview)
    };
    let draft = json!({"name":"A","baseUrl":url_a,"apiKey":"fake-a","model":"first","models":["first","second"],
        "generationParameters":{"temperature":0.3,"task1_image_models":["second"]},"timeoutSeconds":5});
    {
        let (app, view) = open();
        let db = app.state::<Database>();
        let save = |value: &Value| invoke(&view, "save_ai_model", json!({"draft":value}));
        let list = || invoke(&view, "list_ai_models", json!({})).unwrap();
        save(&draft).unwrap();
        let mut edit = draft.clone();
        edit["id"] = json!(1);
        edit["name"] = json!("updated");
        edit["apiKey"] = json!("");
        edit["baseUrl"] = json!(format!(" {url_a} "));
        save(&edit).unwrap();
        let before = list();
        assert_eq!(before[0]["name"], "updated");
        assert!(before[0].get("apiKey").is_none());
        check_model_request(&db, 1, &a, Some("Bearer fake-a"));
        for target in [format!("{url_a}/other"), url_b.clone()] {
            edit["baseUrl"] = json!(target);
            assert!(save(&edit).unwrap_err().as_str().unwrap().contains("API Key"));
        }
        edit["apiKey"] = json!("   ");
        assert!(save(&edit).is_err());
        edit["apiKey"] = json!("fake-b");
        edit["noApiKey"] = json!(true);
        assert!(save(&edit).is_err());
        edit["noApiKey"] = json!(false);
        // 2026-12-19：模拟连接已更新、密钥写入失败，旧地址和旧密钥必须一起恢复。
        // db.lock().unwrap().execute_batch("CREATE TEMP TRIGGER fail_credential BEFORE UPDATE ON ai_model_credentials
        db.lock().unwrap().execute_batch("CREATE TEMP TRIGGER fail_credential BEFORE UPDATE ON ai_model_protected_credentials
            BEGIN SELECT RAISE(ABORT, 'fixture'); END;").unwrap();
        assert!(save(&edit).is_err());
        db.lock().unwrap().execute_batch("DROP TRIGGER fail_credential").unwrap();
        assert_eq!(list(), before);
        check_model_request(&db, 1, &a, Some("Bearer fake-a"));
        save(&edit).unwrap();
        check_model_request(&db, 1, &b, Some("Bearer fake-b"));
        invoke(&view, "set_ai_model_variant", json!({"id":1,"model":"second"})).unwrap();

        // 2026-12-19：另一条 A 连接改为无密钥的 B，不能影响第一条连接。
        save(&draft).unwrap();
        edit["id"] = json!(2);
        edit["apiKey"] = json!("");
        edit["noApiKey"] = json!(true);
        // 2026-12-19：模拟已解绑、地址更新失败，旧连接仍须带原凭据。
        db.lock().unwrap().execute_batch("CREATE TEMP TRIGGER fail_address BEFORE UPDATE ON ai_model_connections
            BEGIN SELECT RAISE(ABORT, 'fixture'); END;").unwrap();
        assert!(save(&edit).is_err());
        db.lock().unwrap().execute_batch("DROP TRIGGER fail_address").unwrap();
        check_model_request(&db, 2, &a, Some("Bearer fake-a"));
        save(&edit).unwrap();
        invoke(&view, "select_ai_model", json!({"id":2})).unwrap();
        check_model_request(&db, 2, &b, None);
        // 2026-12-19：模拟窗口会持有应用状态，显式关闭磁盘连接后再模拟重启。
        *db.lock().unwrap() = Connection::open_in_memory().unwrap();
    }
    {
        let (app, view) = open();
        let db = app.state::<Database>();
        let list = invoke(&view, "list_ai_models", json!({})).unwrap();
        assert_eq!(list[0]["id"], 2);
        assert_eq!(list[0]["active"], true);
        assert_eq!(list[0]["hasApiKey"], false);
        assert_eq!(list[1]["hasApiKey"], true);
        assert_eq!(list[1]["model"], "second");
        assert_eq!(list[1]["models"], draft["models"]);
        assert_eq!(list[1]["generationParameters"], draft["generationParameters"]);
        assert_eq!(list[1]["timeoutSeconds"], 5);
        check_model_request(&db, 1, &b, Some("Bearer fake-b"));
        check_model_request(&db, 2, &b, None);
        // 2026-12-20：重启后删除连接，密文不能留在数据库或影响无密钥连接。
        invoke(&view, "delete_ai_model", json!({"id":1})).unwrap();
        assert_eq!(db.lock().unwrap().query_row("SELECT count(*) FROM ai_model_protected_credentials",
            [], |row| row.get::<_, i64>(0)).unwrap(), 0);
        assert_eq!(ai_models::load_text_model(&db, None).unwrap().connection_id, 2);
        // 2026-12-19：释放 Windows 文件句柄后再移除本次创建的测试库。
        *db.lock().unwrap() = Connection::open_in_memory().unwrap();
    }
    std::fs::remove_file(dir.join("ietls4pass.db")).unwrap();
    std::fs::remove_dir(dir).unwrap();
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
    // invoke(webview, "put_document", json!({"document": {"collection": collection, "id": id, "value": value}}))
    // 2026-12-19：报告提交必须带工作区代次。
    let generation = invoke(webview, "workspace_generation", json!({})).unwrap();
    invoke(webview, "put_document", json!({"generation": generation, "document": doc(collection,id,value)}))
}

// 2026-12-21：验证泛听命令确已分发，备份可恢复，旧工作区和通用设置不能改写受保护数据。
#[test]
fn extensive_listening_ipc_settings_and_restore_keep_generation_boundaries() {
    let (_app, w) = workspace();
    let g = invoke(&w, "workspace_generation", json!({})).unwrap();
    let prefs = json!({"rate":0.75, "display":"both", "mode":"advance", "pause":0.5});
    let read = |generation: &Value| invoke(&w, "extensive_preferences", json!({"generation":generation}));
    assert!(read(&g).unwrap().is_null());
    invoke(&w, "extensive_preferences", json!({"generation":g,"preferences":prefs})).unwrap();
    assert_eq!(read(&g).unwrap(), prefs);
    let name = "extensive-v1:preferences";
    assert!(put(&w, "settings", name, json!({})).unwrap_err().as_str().unwrap().contains("专用"));
    assert!(invoke(&w, "delete_document", json!({"category":"settings","id":name})).is_err());
    let hash = "b".repeat(64);
    let save = invoke(&w, "save_extensive_progress", json!({"generation":g,"hash":hash,"expected":"stale",
        "position":{"timeMs":321,"listenedMs":1,"updatedAt":1,"completed":false}}));
    assert!(save.unwrap_err().as_str().unwrap().contains("已变化"));
    assert!(invoke(&w, "release_extensive_track", json!({"token":"untrusted"})).is_err());
    invoke(&w, "release_extensive_track", json!({"token":uuid::Uuid::new_v4().to_string()})).unwrap();
    let backup = invoke(&w, "export_workspace", json!({})).unwrap();
    invoke(&w, "extensive_preferences", json!({"generation":g,"preferences":{"rate":2}})).unwrap();
    restore(&w, &backup, "replace");
    let next = invoke(&w, "workspace_generation", json!({})).unwrap();
    assert_ne!(g, next);
    assert!(read(&g).is_err());
    assert_eq!(read(&next).unwrap(), prefs);
}

// 2026-12-20：逐条通过模拟 IPC 验证操作策略、兼容事件、分类白名单和本地日志偏好。
#[test]
fn diagnostics_only_store_known_operations_and_error_codes() {
    let (_app, w) = workspace();
    let policy: Value = serde_json::from_str(include_str!("../../../shared/contracts/ipc/diagnostics.json")).unwrap();
    let record = |args| invoke(&w, "record_diagnostic", args);
    let report = || invoke(&w, "diagnostic_report", json!({})).unwrap()["events"].clone();
    let configure = |enabled: bool, detailed: bool| invoke(&w, "configure_diagnostics", json!({ "enabled":enabled,"detailed":detailed })).unwrap();
    let mut count = 0;
    for op in policy["commands"].as_array().unwrap().iter().chain(policy["events"].as_array().unwrap()) {
        assert_eq!(record(json!({"operation":op,"result":"error","errorCode":"storage"})).unwrap(), true);
        count += 1;
    }
    for op in policy["ignored"].as_array().unwrap() {
        assert_eq!(record(json!({"operation":op,"result":"error"})).unwrap(), false);
    }
    let sensitive = r"C:\fixture\private.wav key-fake 正文";
    for args in [
        json!({"operation":sensitive,"result":"error"}),
        json!({"operation":"put_document#conflict","result":"error"}),
        json!({"operation":"put_document","result":sensitive}),
        json!({"operation":"put_document","result":"error","errorCode":sensitive}),
        json!({"operation":"put_document","result":"ok","errorCode":"storage"}),
    ] {
        assert!(record(args).is_err());
    }
    let events = report();
    assert_eq!(events.as_array().unwrap().len(), count);
    assert!(events.as_array().unwrap().iter().all(|e| e["errorCode"] == "storage"));
    assert_eq!(record(json!({"operation":"save_record","result":"error","message":sensitive})).unwrap(), true);
    assert_eq!(report()[0]["errorCode"], "unknown");
    for code in policy["errorCodes"].as_array().unwrap() {
        record(json!({"operation":"commit_writing_submission","result":"error","errorCode":code,"args":sensitive})).unwrap();
        let latest = &report()[0];
        assert_eq!(latest["operation"], "commit_writing_submission");
        assert_eq!(&latest["errorCode"], code);
    }
    assert!(!report().to_string().contains("private.wav"));
    let success = json!({"operation":"list_documents","result":"ok"});
    assert_eq!(record(success.clone()).unwrap(), false);
    configure(true, true);
    assert_eq!(record(success).unwrap(), true);
    assert!(report()[0].get("errorCode").is_none());
    configure(false, false);
    assert_eq!(record(json!({"operation":"put_document","result":"error"})).unwrap(), false);
    invoke(&w, "clear_diagnostics", json!({})).unwrap();
    assert_eq!(report(), json!([]));
}

// 2026-12-20：旧归档和受保护的资料经备份进入，不能经通用写删或已退役的批删入口改变。
#[test]
fn protected_collections_roundtrip_but_reject_generic_mutations() {
    // 2026-12-20：听力目录列表会读取 resource_directories，使用带该表的完整内存夹具。
    let (_app, w) = teacher_workspace();
    let essay = json!({"id":"a","bankId":"main","task":"1","questionId":"q","title":"Essay",
        "answer":"Original","submittedAt":"t"});
    let feedback = json!({"id":"a","submissionId":"a","task":"1","questionId":"q","title":"Essay",
        "submittedAt":"t","createdAt":"t2","model":"mock","content":"Feedback"});
    let history = json!({"id":"old","task":"1","mode":"overall","createdAt":"t","model":"mock",
        "reportMarkdown":"legacy","skillName":"original","skillVersion":"1","category":"all",
        "practiceIds":["a"],"analysisIds":["a"],"practiceCount":1});
    let backup = json!({"format":"ietls4pass-backup-v1","records":[result("r","reading")],"documents":[
        doc("drafts",DRAFT_ID,seed()), doc("writing-submissions","a",essay), doc("writing-analyses","a",feedback),
        doc("writing-diagnoses","old",history), doc("listening-scene-analyses","old",json!({"content":"legacy"})),
        doc("pronunciation-attempts","p",json!({"id":"p","exerciseId":"e","createdAt":"t","audioId":"clip"})),
        doc("pronunciation-audio","clip",json!({"wav":"UklGRiYAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQIAAAAAAA=="})),
        doc("review-plans","review",json!({"recordId":"r"})),
        doc("annotations","r",json!({"notes":"keep"}))
    ]});
    assert_eq!(restore(&w, &backup, "merge")["addedDocuments"], 9);
    let before = invoke(&w,"export_workspace",json!({})).unwrap();
    assert_eq!(before["documents"].as_array().unwrap().len(), 9);
    for d in backup["documents"].as_array().unwrap() {
        let category = d["collection"].as_str().unwrap();
        let id = d["id"].as_str().unwrap();
        assert_eq!(&documents(&w,category)[0], d);
        if category != "annotations" {
            assert!(put(&w,category,id,d["value"].clone()).is_err(), "{category}");
        }
        assert!(invoke(&w,"delete_document",json!({"category":category,"id":id})).is_err(), "{category}");
    }
    for category in ["listening-drafts","speaking-sessions","speaking-audio","teacher-reports","unknown"] {
        assert!(put(&w,category,"key",json!({})).is_err());
    }
    for category in ["listening-drafts","reading-analyses","study-summaries","vocabulary","settings","achievements",
        "reading-words","writing-highlights","listening-highlights","typing-captures","typing-sessions",
        "typing-dismissals","answer-word-attempts","teacher-reports","unknown"] {
        assert!(invoke(&w,"delete_document",json!({"category":category,"id":"key"})).is_err(), "{category}");
    }
    assert!(put(&w,"settings","restore-bank:folder-1",json!({})).is_err());
    assert!(put(&w,"vocabulary-edits","k",json!({"kind":"remove"})).is_err());
    assert!(invoke(&w,"delete_records",json!({"ids":["r"],"writingSubmissionIds":["a"]})).is_err());
    assert_eq!(invoke(&w,"export_workspace",json!({})).unwrap(),before);
    let applied = restore(&w, &before, "replace");
    let saved = invoke(&w,"read_workspace_backup",json!({"id":applied["rollbackId"]})).unwrap();
    assert_eq!(saved["documents"], before["documents"]);
    assert_eq!(invoke(&w,"export_workspace",json!({})).unwrap()["documents"],before["documents"]);
    for (category, value) in [
        ("banks",json!({"title":"fixture","assets":{}})), ("listening",json!({"title":"fixture"})),
        ("vocabulary-edits",json!({"kind":"replace","word":{"w":"word"}})),
        ("writing-drafts",json!({"id":"key","bankId":"main","task":"2","questionId":"q","file":"q.json",
            "title":"Example","answer":"draft","updatedAt":"t","elapsedMs":1})),
    ] {
        put(&w,category,"key",value).unwrap();
        invoke(&w,"delete_document",json!({"category":category,"id":"key"})).unwrap();
        assert_eq!(documents(&w,category),json!([]));
    }
}

// 2026-12-19：旧请求与当前报告即使有相同标识和时间也不能越过覆盖或重置。
#[test]
fn workspace_generation_protects_reports_and_learning_state() {
    let (app, webview) = teacher_workspace();
    let db = app.state::<Database>();
    let generation = || invoke(&webview, "workspace_generation", json!({})).unwrap();
    let start = generation();
    let report = json!({"view":"task2","createdAt":"t1","content":"成功","count":1,"sources":["essay"]});
    put(&webview,"study-summaries","task2",report.clone()).unwrap();
    let late = json!({"view":"task2","createdAt":"t2","content":"迟到","count":1,"sources":["essay"]});
    let submit = |token: Value, expected: &str| invoke(&webview,"put_document",json!({
        "document":doc("study-summaries","task2",late.clone()),"generation":token,"expectedCreatedAt":expected
    }));
    assert!(submit(start.clone(), "older").is_err());
    let snapshot = invoke(&webview,"export_workspace",json!({})).unwrap();
    assert!(!snapshot.to_string().contains(start.as_str().unwrap()));
    restore(&webview,&snapshot,"merge");
    assert_eq!(start,generation());
    let switched = restore(&webview,&snapshot,"replace")["generation"].clone();
    assert_ne!(start,switched);
    assert_eq!(generation(),switched);
    assert!(submit(start.clone(),"t1").is_err());
    assert!(invoke(&webview,"put_document",json!({"generation":start,
        "document": doc("settings","listening-vocabulary-state-v1",json!({}))})).is_err());
    assert_eq!(documents(&webview,"study-summaries")[0]["value"],report);
    submit(switched.clone(),"t1").unwrap();
    let reset = super::reset_data(&db).unwrap();
    assert_ne!(switched,reset);
    assert!(submit(switched,"t2").is_err());
    assert_eq!(documents(&webview,"study-summaries"),json!([]));
}

// 2026-12-19：模拟第二个实例和事务回滚，代次只在事务成功时切换。
#[test]
fn generation_is_shared_between_instances_only_after_commit() {
    let root = std::env::temp_dir().join(format!("s2-{}",uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    {
        let a = Database::open_with_teacher(&root,false).unwrap();
        let b = Database::open_with_teacher(&root,false).unwrap();
        let old = super::generation_of(&*a.lock().unwrap()).unwrap();
        let mut conn = b.lock().unwrap();
        let tx = conn.transaction().unwrap();
        super::advance_generation(&tx).unwrap();
        tx.rollback().unwrap();
        super::require_generation(&*a.lock().unwrap(),&old).unwrap();
        let tx = conn.transaction().unwrap();
        let new = super::advance_generation(&tx).unwrap();
        tx.commit().unwrap();
        assert!(super::require_generation(&*a.lock().unwrap(),&old).is_err());
        super::require_generation(&*a.lock().unwrap(),&new).unwrap();
    }
    std::fs::remove_dir_all(root).unwrap();
}

fn documents(webview: &WebviewWindow<MockRuntime>, category: &str) -> Value {
    invoke(webview, "list_documents", json!({"category": category})).unwrap()
}

// 2026-12-19：旧成绩可读，缺失或不匹配的题面不得写入新报告或覆盖成功报告。
#[test]
fn reading_reports_require_the_submitted_source() {
    let (app, webview) = workspace();
    let db = app.state::<Database>();
    let mut record = json!({"id":"r","kind":"reading","examId":"p","bankId":"main",
        "title":"test","submittedAt":"t","details":[{}]});
    let report = json!({"recordId":"r","createdAt":"t1","content":"OK","readingSourceHash":"v1"});
    super::add_record(&*db.lock().unwrap(), &record).unwrap();
    assert!(put(&webview, "reading-analyses", "r", report.clone()).is_err());
    record["id"] = json!("r2");
    record["readingSourceHash"] = json!("v1");
    super::add_record(&*db.lock().unwrap(), &record).unwrap();
    let mut valid = report;
    valid["recordId"] = json!("r2");
    put(&webview, "reading-analyses", "r2", valid.clone()).unwrap();
    let mut changed = valid.clone();
    changed["readingSourceHash"] = json!("v2");
    let generation = invoke(&webview, "workspace_generation", json!({})).unwrap();
    assert!(invoke(&webview, "put_document", json!({"generation":generation,"expectedCreatedAt":"t1",
        "document":doc("reading-analyses","r2",changed)})).is_err());
    assert_eq!(documents(&webview, "reading-analyses")[0]["value"], valid);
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

// 2026-12-21：原错题必须全部覆盖，换卷、旧代次、重复提交和保存冲突均不可推进日期。
#[test]
fn independent_retest_is_bound_to_source_and_commits_with_plan() {
    let (app, w) = workspace();
    let mut source = result("r", "reading");
    source["readingSourceHash"] = json!(format!("reading-v1:{}", "a".repeat(64)));
    source["points"] = json!(0);
    source["details"] = json!([{"questionId":"q1","points":0,"possible":1}]);
    let plan_id = json!(["bank","passage"]).to_string();
    let mut plan = json!({"revision":1,"recordId":"r","examId":"passage","bankId":"bank",
        "nextReview":"2020-01-01T00:00:00Z","appliedReviewAttemptIds":[]});
    {
        let db = app.state::<Database>();
        let connection = db.lock().unwrap();
        assert!(super::add_record(&connection, &source).unwrap());
        reading::write_document(&connection, "review-plans", &plan_id, &plan).unwrap();
    }
    let generation = invoke(&w, "workspace_generation", json!({})).unwrap();
    plan["revision"] = json!(2);
    plan["lastReviewAttemptId"] = json!("retest:1:r");
    plan["appliedReviewAttemptIds"] = json!(["retest:1:r"]);
    plan["nextReview"] = json!("2030-01-01T00:00:00Z");
    plan["lastRetest"] = json!({"recordId":"r","questionIds":["q1"],"points":1,"possible":1});
    let at = "2026-01-01T00:00:00.000Z";
    let entry = doc("practice-followups", "r", json!({"version":1,"recordId":"r","kind":"reading",
        "createdAt":at,"sourceHash":source["readingSourceHash"],
        "items":[{"questionId":"q1","attempts":1,"last":{"at":at,"points":1,"possible":1}}]}));
    let input = json!({"change":{"id":plan_id,"expectedRevision":1,"value":plan},"followUp":entry,"generation":generation});
    for (path, replacement) in [("/generation", json!("obsolete")), ("/followUp/value/sourceHash", json!("wrong")),
        // 2026-12-21：同一题首次复测不能伪造多次成功。
        ("/followUp/value/items/0/attempts", json!(5)),
        ("/change/value/lastRetest/questionIds", json!([])), ("/followUp/value/items/0/last/points", json!(0))] {
        let mut invalid = input.clone();
        *invalid.pointer_mut(path).unwrap() = replacement;
        assert!(invoke(&w, "apply_review_feedback", invalid).is_err());
        assert_eq!(documents(&w, "review-plans")[0]["value"]["revision"], 1);
        assert_eq!(documents(&w, "practice-followups"), json!([]));
    }
    invoke(&w, "apply_review_feedback", input.clone()).unwrap();
    invoke(&w, "apply_review_feedback", input.clone()).unwrap();
    let mut stale = input;
    stale["change"]["value"]["nextReview"] = json!("2031-01-01T00:00:00Z");
    assert!(invoke(&w, "apply_review_feedback", stale).is_err());
    assert_eq!(documents(&w, "review-plans")[0]["value"], plan);
    assert_eq!(documents(&w, "practice-followups"), json!([entry]));
    let mut late = entry;
    late["value"]["items"][0]["cause"] = json!("spelling");
    assert!(invoke(&w, "put_document", json!({"generation":generation,"document":late})).is_err());
    assert_eq!(invoke(&w, "list_records", json!({})).unwrap(), json!([source]));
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
    // let submit = json!({"submission":{"id":"submission-a","bankId":"bank-a","task":"2","questionId":"same",
    // 2026-12-20：提交测试带上真实工作区代次。
    let submit = json!({"generation":invoke(&webview,"workspace_generation",json!({})).unwrap(),
        "submission":{"id":"submission-a","bankId":"bank-a","task":"2","questionId":"same",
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
    // let applied = restore(&webview, &backup, "merge");
    // 2026-12-20：核对混合旧档分项计数和实际结果。
    let plan = check_merge(&webview, &backup);
    assert_eq!(plan["records"]["original"], 4);
    assert_eq!(plan["records"]["reasons"], json!({"suite":1, "suiteChild":1}));
    assert_eq!(plan["documents"]["original"], 9);
    assert_eq!(plan["documents"]["reasons"], json!({"retiredLink":3,"retiredDraft":2,"retiredCollection":1}));
    // assert_eq!(applied["addedRecords"], 2);
    // assert_eq!(applied["addedDocuments"], 3);
    // 2026-12-20：复用已核对实际增量的预览结果。
    assert_eq!(plan["records"]["planned"], 2);
    assert_eq!(plan["documents"]["planned"], 3);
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
    // assert!(invoke(&webview, "preview_workspace_restore", json!({"backup":only_old,"mode":"replace"})).is_err());
    // 2026-12-20：全退役输入仍可核对原因，但不得执行覆盖。
    let preview = invoke(&webview, "preview_workspace_restore", json!({"backup":only_old,"mode":"replace"})).unwrap();
    assert_eq!(preview["canApply"], false);
    assert_eq!(preview["records"]["skipped"], 2);
    assert!(invoke(&webview, "apply_workspace_restore", json!({"backup":only_old,"mode":"replace","token":preview["token"]})).is_err());
}

// 2026-12-21：隔离数据库验证单遍限制、续做、改为自由练习、交卷快照。
#[test]
fn listening_playback_survives_resume_and_cannot_be_upgraded() {
    let (_app, w) = workspace();
    let mut draft = json!({"id":"listen-once","bankId":"bank","examId":"section","startedAt":"2026-12-21T00:00:00Z",
        "revision":1,"elapsedMs":12000,"position":12,"answers":{"q1":"sample"},
        "playback":{"mode":"single","played":true,"finished":true,"paused":false,
            "adjusted":false,"manual":false,"resumed":false}});
    let save = |d: &Value, rev: u64| invoke(&w, "save_listening_draft", json!({"draftId":"bank:section","draft":d,
        "expected":(rev > 0).then(|| json!({"id":"listen-once","revision":rev}))}));
    save(&draft, 0).unwrap();
    draft["revision"] = json!(2);
    draft["playback"]["finished"] = json!(false);
    assert!(save(&draft, 1).is_err());
    draft["playback"]["mode"] = json!("free");
    draft["playback"]["adjusted"] = json!(true);
    draft["playback"]["resumed"] = json!(true);
    save(&draft, 1).unwrap();
    let mut changed = draft.clone();
    changed["revision"] = json!(3);
    changed["playback"]["mode"] = json!("single");
    changed["playback"]["adjusted"] = json!(false);
    assert!(save(&changed, 2).is_err());
    let mut section = result("listen-once", "listening");
    section["examId"] = draft["examId"].clone();
    section["answers"] = draft["answers"].clone();
    section["possible"] = json!(10);
    section["details"] = json!(vec![json!({}); 10]);
    let submit = |s: &Value| invoke(&w, "commit_listening_section", json!({"draftId":"bank:section",
        "record":s,"expected":{"id":"listen-once","revision":2}}));
    assert!(submit(&section).is_err());
    section["raw"] = json!({"playback":draft["playback"]});
    assert_eq!(submit(&section).unwrap(), section);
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
    // 2026-12-20：批改写入测试使用真实原作文和请求版本，验证无关联报告不能发布。
    let generation = invoke(&webview,"workspace_generation",json!({})).unwrap();
    let source = json!({"id":"sub-1","bankId":"bank","task":"2","questionId":"6860",
        "title":"剑雅10 Test 4","answer":"Answer","submittedAt":"t"});
    invoke(&webview,"commit_writing_submission",json!({"submission":source,"draftIds":[],"generation":generation})).unwrap();
    let mut version = source;
    version["kind"] = json!("task2");
    let token = invoke(&webview,"begin_report",json!({"generation":generation,"version":version})).unwrap();
    let mut missing = draft.clone();
    missing.as_object_mut().unwrap().remove("bankId");
    assert!(put(&webview, "writing-drafts", "2:6860", missing).is_err());

    let analysis = json!({
        "requestId":token, "submittedAt":"t",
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

// 2026-12-20：同一提交并发重批按发起顺序仲裁，失败与迟到响应不能覆盖报告。
#[test]
fn task2_report_order_failure_history_and_resubmission() {
    let (_app, w) = workspace();
    let generation = invoke(&w,"workspace_generation",json!({})).unwrap();
    let source = json!({"id":"a","bankId":"bank","task":"2","questionId":"q","kind":"task2",
        "title":"Example","answer":"First essay","submittedAt":"t1"});
    let submit = |s: &Value| invoke(&w,"commit_writing_submission",json!({"generation":generation,"submission":s,"draftIds":[]}));
    submit(&source).unwrap();
    let begin = |v: &Value| invoke(&w,"begin_report",json!({"generation":generation,"version":v}));
    let mut version = source.clone();
    version["answer"] = json!("wrong");
    assert!(begin(&version).is_err());
    version = source.clone();
    let save = |token: &Value, expected: &str, at: &str| {
        let report = json!({"id":"a","submissionId":"a","task":"2","questionId":"q","submittedAt":"t1",
            "title":"Example","content":at,"createdAt":at,"model":"mock","requestId":token});
        invoke(&w,"put_document",json!({"generation":generation,"expectedCreatedAt":(!expected.is_empty()).then_some(expected),
            "document":doc("writing-analyses","a",report)}))
    };
    let old = begin(&version).unwrap();
    let new = begin(&version).unwrap();
    assert!(save(&old,"","early").is_err());
    save(&new,"","ok").unwrap();
    assert!(save(&old,"","late").is_err());
    assert!(begin(&source).is_err());
    version["expectedCreatedAt"] = json!("ok");
    version["expectedRequestId"] = new;
    let failed = begin(&version).unwrap();
    invoke(&w,"save_writing_failure",json!({"generation":generation,"id":"a",
        "failure":{"requestId":failed,"finishReason":"length","content":"partial"}})).unwrap();
    assert!(save(&failed,"ok","truncated").is_err());
    assert_eq!(documents(&w,"writing-submissions")[0]["value"]["gradingFailures"][0]["content"],"partial");
    version["automatic"] = json!(true);
    assert!(begin(&version).is_err());
    version["automatic"] = json!(false);
    let retry = begin(&version).unwrap();
    save(&retry,"ok","new").unwrap();
    let report = &documents(&w,"writing-analyses")[0]["value"];
    assert_eq!(report["content"],"new");
    assert_eq!(report["previousVersions"][0]["content"],"ok");
    version["expectedCreatedAt"] = json!("new");
    version["expectedRequestId"] = retry;
    let pending = begin(&version).unwrap();
    let mut next = source.clone();
    next["id"] = json!("b");
    next["submittedAt"] = json!("t2");
    next["answer"] = json!("second");
    assert!(submit(&next).is_err());
    next["previousId"] = json!("a");
    submit(&next).unwrap();
    assert!(begin(&version).is_err());
    assert!(save(&pending,"new","stale").is_err());
    assert_eq!(documents(&w,"writing-analyses")[0]["value"]["content"],"new");
}

// 2026-12-20：即使消息总数相同，也不能将旧修订的分析当作当前结果。
#[test]
fn speaking_report_requires_current_request_and_revision() {
    let (_app, w) = workspace();
    let generation = invoke(&w,"workspace_generation",json!({})).unwrap();
    let mut s = json!({"id":"s","topicId":"topic","revision":0,"title":"Topic","part":1,"mode":"practice",
        "startedAt":"t","updatedAt":"t","elapsedMs":0,"phaseStartedMs":0,"phase":"questions",
        "messages":[{"role":"user","content":"answer","at":"t","elapsedMs":0,"phase":"questions"}]});
    let persist = |s: &Value, revision: Option<u32>| invoke(&w,"save_speaking_session",
        json!({"session":s,"generation":generation,"expectedRevision":revision})).unwrap();
    s = persist(&s,None);
    let mut version = json!({"kind":"speaking","id":"s","sessionRevision":1,"topicId":"topic"});
    let begin = |v: &Value| invoke(&w,"begin_report",json!({"generation":generation,"version":v}));
    let first = begin(&version).unwrap();
    let last = begin(&version).unwrap();
    let mut report = json!({"id":"s","sessionId":"s","sessionRevision":1,"topicId":"topic","title":"Topic",
        "part":1,"mode":"practice","startedAt":"t","createdAt":"now","model":"mock","rounds":1,"messages":1,
        "content":"feedback","requestId":first});
    assert!(put(&w,"speaking-analyses","s",report.clone()).is_err());
    report["requestId"] = last.clone();
    put(&w,"speaking-analyses","s",report.clone()).unwrap();
    version["expectedCreatedAt"] = json!("now");
    version["expectedRequestId"] = last;
    report["requestId"] = begin(&version).unwrap();
    assert!(super::speaking::analysis_current(&s,&report));
    // 2026-12-20：仅暂停计时仍可回看原报告，修改同一条消息时必须过期。
    s["elapsedMs"] = json!(1000);
    s = persist(&s,Some(1));
    assert!(super::speaking::analysis_current(&s,&report));
    s["messages"][0]["content"] = json!("different text");
    s = persist(&s,Some(2));
    assert!(!super::speaking::analysis_current(&s,&report));
    assert!(begin(&version).is_err());
    assert!(invoke(&w,"put_document",json!({"generation":generation,"expectedCreatedAt":"now",
        "document":doc("speaking-analyses","s",report)})).is_err());
    assert_eq!(documents(&w,"speaking-analyses")[0]["value"]["requestId"],version["expectedRequestId"]);
}

// 2026-12-19：固定旧场景与写作分组报告的备份往返，避免误计为当前五视图汇总。
#[test]
fn legacy_diagnoses_round_trip_without_creating_study_summaries() {
    let (_app, webview) = workspace();
    let time = "2026-12-01T00:00:00Z";
    let scene = doc("listening-scene-analyses", "求职", json!({"content": "听力样例", "generatedAt": time}));
    let writing = doc("writing-diagnoses", "1:overall:", json!({
        "id": "1:overall:", "task": "1", "mode": "overall", "category": "",
        "practiceIds": ["p"], "analysisIds": ["a"], "practiceCount": 1,
        "reportMarkdown": "写作样例", "skillName": "写作Task1-整体汇总分析.md",
        "skillVersion": "fixture", "model": "mock", "createdAt": time
    }));
    let old = json!({"format": "ietls4pass-backup-v1", "records": [], "documents": [scene, writing]});
    assert_eq!(restore(&webview, &old, "merge")["addedDocuments"], 2);
    let exported = invoke(&webview, "export_workspace", json!({})).unwrap();
    assert_eq!(exported["documents"], old["documents"]);
    restore(&webview, &exported, "replace");
    assert_eq!(documents(&webview, "listening-scene-analyses"), json!([scene]));
    assert_eq!(documents(&webview, "writing-diagnoses"), json!([writing]));
    assert_eq!(documents(&webview, "study-summaries"), json!([]));
}

// 2026-12-20：合成混合备份，核对实际数据库，避免普通导出隐藏未被引用的副本。
#[test]
fn teacher_merge_only_materializes_accepted_copies() {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use crate::ai_teacher::evidence_hash;
    let (app, w) = teacher_workspace();
    let blob = |text: &str| json!({"contentHash":evidence_hash(text.as_bytes()), "data":STANDARD.encode(text),
        "byteLength":text.len(), "createdAtMs":1});
    let bundle = |id: &str, unique: &str| {
        let digest = evidence_hash(id.as_bytes());
        let items: Vec<_> = ["shared", unique].into_iter().map(|text| {
            let hash = evidence_hash(text.as_bytes());
            json!({"snapshotId":id,"evidenceId":text,"kind":"answer_key","storage":"copy",
                "contentHash":hash,"blobHash":hash,"locatorJson":"{}","policy":"local_only"})
        }).collect();
        json!({"attempt":{"attemptId":id,"subject":"reading","nativeStore":"practice_records",
            "nativeId":id,"nativeDigest":digest,"adapterVersion":"adapter-v1","completedAtMs":1,
            "completionBasis":"submitted_at","summaryJson":"{}","indexedAtMs":1,"nextAnalysisVersion":1},
            "snapshots":[{"snapshotId":id,"attemptId":id,"manifestHash":digest,"nativeDigest":digest,
                "quality":"at_attempt","manifestJson":"{}","createdAtMs":1}],"items":items})
    };
    let db = app.state::<Database>();
    let copies = || {
        let conn = db.lock().unwrap();
        let mut query = conn.prepare("SELECT content_hash,data FROM learning_evidence_blobs ORDER BY data").unwrap();
        query.query_map([], |row| {
            let data: Vec<u8> = row.get(1)?;
            assert_eq!(row.get::<_,String>(0)?, evidence_hash(&data));
            Ok(String::from_utf8(data).unwrap())
        }).unwrap().collect::<Result<Vec<_>,_>>().unwrap()
    };
    let mut local = result("skip","reading");
    local["points"] = json!(0);
    invoke(&w,"save_record",json!({"record":local})).unwrap();
    let mixed = json!({"format":"ietls4pass-backup-v1","documents":[],
        "records":[result("skip","reading"),result("r1","reading")],
        "teacher":{"attempts":[bundle("skip","skip-only"),bundle("r1","first")],
            "blobs":[blob("skip-only"),blob("first"),blob("shared")]}});
    assert_eq!(check_merge(&w,&mixed)["teachers"]["planned"],1);
    assert_eq!(copies(), ["first","shared"]);
    let next = json!({"format":"ietls4pass-backup-v1","documents":[],"records":[result("r2","reading")],
        "teacher":{"attempts":[bundle("r2","second")],"blobs":[blob("shared"),blob("second"),blob("unused")]}});
    let mut invalid = next.clone();
    invalid["teacher"]["attempts"][0]["items"][1]["evidenceId"] = json!("shared");
    let plan = invoke(&w,"preview_workspace_restore",json!({"backup":invalid,"mode":"merge"})).unwrap();
    assert!(invoke(&w,"apply_workspace_restore",json!({"backup":invalid,"mode":"merge","token":plan["token"]})).is_err());
    assert_eq!(copies(), ["first","shared"]);
    assert_eq!(check_merge(&w,&next)["teachers"]["planned"],1);
    assert_eq!(check_merge(&w,&next)["teachers"]["planned"],0);
    assert_eq!(copies(), ["first","second","shared"]);
    db.lock().unwrap().execute("DELETE FROM practice_records WHERE id='r1'",[]).unwrap();
    assert_eq!(copies(), ["second","shared"]);
    db.lock().unwrap().execute("DELETE FROM practice_records WHERE id='r2'",[]).unwrap();
    assert!(copies().is_empty());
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
    // 2026-12-20：同号不同答卷不补入教师报告和证据，随后的原版仍可正常合并。
    let mut fork = backup.clone();
    fork.as_object_mut().unwrap().remove("checksum");
    fork.as_object_mut().unwrap().remove("checksumVersion");
    fork["records"][0]["answers"] = json!({"q":"other"});
    assert_eq!(check_merge(&webview, &fork)["teachers"]["reasons"]["groupConflict"], 1);
    let database = app.state::<Database>();
    let blobs: i64 = database.lock().unwrap().query_row("SELECT COUNT(*) FROM learning_evidence_blobs", [], |r| r.get(0)).unwrap();
    assert_eq!(blobs, 0);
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
