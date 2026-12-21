// 2026-11-19：实现独立数据库、版本迁移和幂等提交。复用同一事务处理成绩及对应草稿。
use std::{fs, path::Path, sync::Mutex, time::Duration};
use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

// 2026-11-19：阅读计时草稿与复习计划使用事务校验。
pub mod reading;
// 2026-11-19：本机目录绑定与题库索引分开保存。
pub mod bank;
// 2026-11-19：分离工作区恢复事务与本地诊断存储。
pub mod backup;
// 2026-11-28：把旧格式辨识集中在存储与恢复边界。
mod legacy;
pub mod diagnostics;
// 2026-11-19：按听力 Section 保存作答和成绩。
pub mod listening;
// 2026-11-21：单独管理模型连接与密钥。
pub mod ai_models;
// 2026-11-21：课程笔记以独立 Markdown 文件保存。
pub mod notes;
// 2026-11-22：从本地 Markdown 读取、保存及组合模型提示词。
pub mod prompts;
// 2026-11-21：口语对话存档加入工作区备份和查询范围。
pub mod speaking;
// 2026-12-08：口语回答的本机发音评估复用已归档录音。
pub mod speaking_pronunciation;
// 2026-12-03：在现有文档存储上增加发音练习和独立模型配置。
pub mod pronunciation;
mod pronunciation_secret;
// 2026-11-23：集中解析项目 data 默认目录及本机覆盖路径。
pub mod resources;
// 2026-12-11：人物泛听独立扫描素材目录。
pub mod extensive_listening;
// 2026-12-10：练习录音与 JSON 元数据分开存储。
mod audio;
// 2026-12-03：打字本地写入和备份共用数据检查。
mod typing;
// 2026-11-28：在隔离数据库验证阅读草稿命令和备份恢复。
#[cfg(test)]
mod tests;

type CommandResult<T> = Result<T, String>;

// 2026-11-19：数据库无法打开时保留桌面界面和诊断出口。
// pub struct Database(Option<Mutex<Connection>>);
// 2026-12-20：听力复用本连接最近核验的退役 ID，避免逐报告扫描父记录。
pub struct Database(Option<Mutex<Connection>>, Mutex<Option<RetiredIds>>);

impl Database {
    pub fn open(directory: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        Self::open_with_teacher(directory, cfg!(feature = "ai-teacher"))
    }

    // 2026-11-28：候选迁移显式启用，旧版日常构建保持原生工作区版本。
    pub(crate) fn open_with_teacher(directory: &Path, teacher: bool) -> Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(directory)?;
        let path = directory.join("ietls4pass.db");
        let mut connection = Connection::open(&path)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        // 2026-12-11：WAL 切换可能被其他实例或杀毒软件短暂占用；失败时重试，
        // 仍失败则退回默认日志模式，避免整个工作区因启动瞬间的锁而不可用。
        let mut wal = false;
        for _ in 0..5 {
            if connection.pragma_update(None, "journal_mode", "WAL").is_ok() { wal = true; break; }
            std::thread::sleep(Duration::from_millis(200));
        }
        if !wal {
            eprintln!("[db] WAL 切换失败，继续使用默认日志模式");
        }
        let migration = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: u32 = migration.pragma_query_value(None, "user_version", |row| row.get(0))?;
        match version {
            0 => {
                migration.execute_batch(include_str!("../migrations/001_practice.sql"))?;
                migration.pragma_update(None, "user_version", 1)?;
            }
            // 2026-11-19：已有第一轮数据库只需添加写者表。
            // 2026-11-19：第二轮数据库升级后可保存原生目录绑定。
            // 2026-11-19：为现有工作区追加回退点与诊断表。
            // 2026-11-19：目录绑定支持口语题源。
            // 2026-11-21：允许重新打开支持写作目录绑定的数据库。
            // 2026-11-21：允许重新打开含模型配置和密钥表的数据库。
            // 2026-11-21：允许重新打开保存文本模型列表和生成参数的数据库。
            // 2026-11-23：打开包含本机资源路径配置的数据库。
            1..=10 => {}
            _ => return Err(std::io::Error::other("数据库由更新版本创建").into()),
        }
        if version < 2 {
            migration.execute_batch(include_str!("../migrations/002_reading_writers.sql"))?;
            migration.pragma_update(None, "user_version", 2)?;
        }
        if version < 3 {
            migration.execute_batch(include_str!("../migrations/003_bank_folders.sql"))?;
            migration.pragma_update(None, "user_version", 3)?;
        }
        // 2026-11-19：升级过程与已有数据同属一个事务。
        if version < 4 {
            migration.execute_batch(include_str!("../migrations/004_backup_diagnostics.sql"))?;
            migration.pragma_update(None, "user_version", 4)?;
        }
        // 2026-11-19：保留阅读和听力目录的既有 ID 后追加口语绑定。
        if version < 5 {
            migration.execute_batch(include_str!("../migrations/005_speaking_folders.sql"))?;
            migration.pragma_update(None, "user_version", 5)?;
        }
        // 2026-11-21：在同一升级事务中追加写作目录类型。
        if version < 6 {
            migration.execute_batch(include_str!("../migrations/006_writing_folders.sql"))?;
            migration.pragma_update(None, "user_version", 6)?;
        }
        // 2026-11-21：升级已有数据库时追加模型和密钥表，保留工作区资料。
        if version < 7 {
            migration.execute_batch(include_str!("../migrations/007_ai_models.sql"))?;
            migration.pragma_update(None, "user_version", 7)?;
        }
        // 2026-11-21：升级旧连接时保留当前模型和本机密钥。
        if version < 8 {
            migration.execute_batch(include_str!("../migrations/008_llm_profiles.sql"))?;
            migration.pragma_update(None, "user_version", 8)?;
        }
        // 2026-11-23：目录设置独立升级，保留既有题库和成绩标识。
        if version < 9 {
            migration.execute_batch(include_str!("../migrations/009_resource_directories.sql"))?;
            migration.pragma_update(None, "user_version", 9)?;
        }
        if teacher && version < 10 {
            migration.execute_batch(crate::ai_teacher::MIGRATION)?;
            migration.pragma_update(None, "user_version", 10)?;
        }
        // 2026-12-08：独立初始化助手表，保留教师功能原有的条件迁移。
        // migration.execute_batch(include_str!("../migrations/011_assistant.sql"))?;
        // 2026-12-10：独立迁移记录兼容已有 Schema 9/10，后续可核对每项扩展是否应用。
        migration.execute_batch("CREATE TABLE IF NOT EXISTS workspace_schema_migrations (name TEXT PRIMARY KEY);")?;
        for (name, sql) in [
            ("011_assistant", include_str!("../migrations/011_assistant.sql")),
            ("012_pronunciation_credentials", include_str!("../migrations/012_pronunciation_credentials.sql")),
            // 2026-12-10：新增录音二进制附件存储，兼容已有内联录音。
            ("013_workspace_audio", include_str!("../migrations/013_workspace_audio.sql")),
            // 2026-12-12：助手会话增加来源模块，沿用工作区独立迁移记录。
            ("014_assistant_session_modules", include_str!("../migrations/014_assistant_session_modules.sql")),
            // 2026-12-19：独立的代次表由覆盖和重置事务更新。
            // 2026-12-20：教师证据清理随命名迁移执行，不占用新的 user_version。
            ("015_workspace_generation", include_str!("../migrations/015_workspace_generation.sql")),
            ("016_teacher_evidence_cleanup", include_str!("../migrations/016_teacher_evidence_cleanup.sql")),
            // 2026-12-20：独立登记文本密文表，保持现有 user_version 和旧迁移不变。
            ("017_text_model_credentials", include_str!("../migrations/017_text_model_credentials.sql")),
        ] {
            let applied: bool = migration.query_row("SELECT EXISTS(SELECT 1 FROM workspace_schema_migrations WHERE name = ?1)",
                [name], |row| row.get(0))?;
            if !applied {
                // 2026-12-20：按实际表结构判断。未安装 010 时不登记，启用后在同一事务内补跑。
                if name == "016_teacher_evidence_cleanup" {
                    let ready: bool = migration.query_row(
                        "SELECT COUNT(*) = 4 FROM sqlite_schema WHERE type = 'table' AND name IN
                         ('learning_attempts','learning_evidence_snapshots','learning_evidence_items','learning_evidence_blobs')",
                        [], |row| row.get(0),
                    )?;
                    if !ready { continue; }
                }
                migration.execute_batch(sql)?;
                // 2026-12-10：同一事务内搬移已有有效录音，迁移失败可回滚。
                if name == "013_workspace_audio" { audio::migrate(&migration).map_err(std::io::Error::other)?; }
                migration.execute("INSERT INTO workspace_schema_migrations (name) VALUES (?1)", [name])?;
            }
        }
        migration.commit()?;
        // 2026-12-20：结构就绪后独立迁移。失败只回滚凭据，下次启动按旧记录重试，仍可进入设置重新配置。
        if ai_models::migrate_credentials(&mut connection).is_err() {
            eprintln!("文本模型 API Key 迁移未完成，已保留原凭据。请在 AI 模型设置中重新配置。");
        }
        // 2026-11-19：应用初始化成功后提供正常 SQLite 连接。
        // Ok(Self(Some(Mutex::new(connection))))
        Ok(Self(Some(Mutex::new(connection)), Mutex::default()))
    }

    // 2026-11-19：用空连接表示启动时 SQLite 不可用。
    // pub fn unavailable() -> Self { Self(None) }
    pub fn unavailable() -> Self { Self(None, Mutex::default()) }

    pub(crate) fn lock(&self) -> CommandResult<std::sync::MutexGuard<'_, Connection>> {
        // 2026-11-19：所有写操作在启动故障时返回明确错误。
        let connection = self.0.as_ref().ok_or_else(|| "数据库未能打开，请修复后重新启动应用".to_string())?;
        connection.lock().map_err(|_| "数据库暂时不可用".into())
    }
}

// 2026-12-20：听力按成绩主键定位，复用连接的预编译语句，仍核对正文 ID、科目与退役标记。
fn practice_by_id(connection: &Connection, id: &str) -> CommandResult<Option<Value>> {
    connection.prepare_cached("SELECT record_json FROM practice_records WHERE id = ?1").map_err(message)?
        .query_row([id], |row| row.get::<_, String>(0)).optional().map_err(message)?
        .map(read_json).transpose()
}

pub(crate) fn listening_by_id(connection: &Connection, id: &str, discarded: &HashSet<String>) -> CommandResult<Value> {
    key(id)?;
    if !discarded.contains(id) {
        if let Some(record) = practice_by_id(connection, id)? {
            if record["id"] == id && record["kind"] == "listening" && !legacy::retired_record(&record) {
                return Ok(record);
            }
        }
    }
    Err("TEACHER_NATIVE_NOT_FOUND".into())
}

// 2026-12-20：仅复用本连接已过滤的退役 ID。同连接写入或其他实例提交后重新核对，不缓存成绩或报告。
struct RetiredIds {
    changes: u64,
    data_version: i64,
    ids: std::sync::Arc<HashSet<String>>,
}

impl Database {
    pub(crate) fn listening_exclusions(&self, connection: &Connection) -> CommandResult<std::sync::Arc<HashSet<String>>> {
        let changes = connection.total_changes();
        let data_version = connection.pragma_query_value(None, "data_version", |row| row.get(0)).map_err(message)?;
        let mut stored = self.1.lock().map_err(|_| "数据库暂时不可用")?;
        if let Some(saved) = stored.as_ref().filter(|v| v.changes == changes && v.data_version == data_version) {
            return Ok(saved.ids.clone());
        }
        let ids = std::sync::Arc::new(legacy::discarded_children(connection)?);
        *stored = Some(RetiredIds { changes, data_version, ids: ids.clone() });
        Ok(ids)
    }
}


// 2026-11-19：支持生成可校验的备份及回退点。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    collection: String,
    id: String,
    value: Value,
}

// 2026-11-19：兼容没有校验字段的第一版备份。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceBackup {
    format: String,
    records: Vec<Value>,
    documents: Vec<Document>,
    // 2026-12-02：教师报告与模型连接随工作区迁移；旧备份缺少这两段时按空处理。
    #[serde(default, skip_serializing_if = "TeacherBackup::is_empty")]
    teacher: TeacherBackup,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    models: Vec<ModelConnectionBackup>,
    // 2026-12-10：缺少该段表示旧备份，覆盖恢复时保留本机助手会话。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    assistant: Option<backup::assistant::AssistantArchive>,
    // 2026-12-10：题库备份携带逻辑标识和名称，本机路径由恢复目标重新绑定。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    bank_sources: Vec<bank::BackupBankSource>,
    // 2026-12-10：新版校验覆盖所有导出段，旧文件继续按旧规则校验。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    checksum_version: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    checksum: Option<String>,
}

// 2026-12-02：教师数据按学习尝试打包，证据内容单独按哈希存放。
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeacherBackup {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    attempts: Vec<TeacherAttemptBackup>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    blobs: Vec<EvidenceBlobBackup>,
}

impl TeacherBackup {
    pub(crate) fn is_empty(&self) -> bool { self.attempts.is_empty() && self.blobs.is_empty() }
}

// 2026-12-02：一次学习尝试连同它的快照、证据、任务、报告和薄弱点观察一起迁移。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeacherAttemptBackup {
    attempt: Value,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    snapshots: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    items: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    jobs: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    reports: Vec<Value>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    observations: Vec<Value>,
}

// 2026-12-02：教师证据的二进制内容以 Base64 随备份保存，恢复时按内容哈希去重。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceBlobBackup {
    content_hash: String,
    byte_length: u64,
    data: String,
    created_at_ms: i64,
}

// 2026-12-02：模型连接只迁移非敏感字段，API Key 仍保存在本机凭据表。
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelConnectionBackup {
    name: String,
    base_url: String,
    model: String,
    #[serde(default)]
    models: Value,
    #[serde(default)]
    generation_parameters: Value,
    timeout_seconds: u32,
    #[serde(default)]
    active: bool,
}

fn message(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn key(value: &str) -> CommandResult<()> {
    if value.is_empty() || value.len() > 240 || value.chars().any(char::is_control) {
        return Err("无效的数据标识".into());
    }
    Ok(())
}

// 2026-12-10：写作草稿的新键拼入题库编号，保留旧题号可用的长度范围。
fn document_key(collection: &str, value: &str) -> CommandResult<()> {
    if collection == "writing-drafts" && !value.is_empty() && value.len() <= 512 && !value.chars().any(char::is_control) {
        return Ok(());
    }
    key(value)
}

// 2026-12-20：可读取和可恢复集合使用同一清单，备份还需 validate_document；通用写入与删除另行按需放行。
fn collection(value: &str) -> CommandResult<()> { // 读取和备份恢复
    match value {
        // 2026-11-19：将用户导入的听力题源保存到独立资料集合。
        // 2026-11-19：保存复盘批注和有版本控制的文章复习计划。
        "drafts" | "vocabulary" | "settings" | "banks" | "listening"
        // 2026-11-19：保存阅读生词和各项已解锁成就。
        // 2026-11-19：听力草稿独立于原有阅读恢复列表。
        // 2026-11-20：允许保存及恢复词表的本机编辑记录。
        | "review-plans" | "annotations" | "reading-words" | "achievements" | "listening-drafts"
        // 2026-11-21：允许导出、恢复及读取口语练习会话。
        // 2026-11-21：口语录音附件参与工作区备份和本机重置。
        | "vocabulary-edits" | "speaking-sessions" | speaking::AUDIO_COLLECTION => Ok(()),
        // 2026-11-29：口语 AI 分析进入学习诊断并随工作区备份。
        "speaking-analyses" => Ok(()),
        // 2026-11-29：听力场景总体分析按场景保存，重新生成时覆盖，并随工作区备份。
        "listening-scene-analyses" => Ok(()),
        // 2026-11-23：允许作文通过本机工作区读写、备份和恢复。
        "writing-submissions" => Ok(()),
        // 2026-12-01：写作草稿和 AI 批改随工作区读写、备份和恢复。
        "writing-drafts" | "writing-analyses" => Ok(()),
        // 2026-12-03：写作原文高亮使用通用文档存储与备份。
        "writing-highlights" => Ok(()),
        // 2026-12-02：写作学习诊断的汇总报告按筛选范围保存，并随备份迁移。
        "writing-diagnoses" => Ok(()),
        // 2026-12-16：阅读报告与跨科汇总沿用本机文档和备份。
        "reading-analyses" | "study-summaries" => Ok(()),
        // 2026-12-21：听读复测与原成绩分开存放，沿用工作区备份和写入保护。
        "practice-followups" => Ok(()),
        // 2026-11-27：保存听力回看批注和精听原文高亮。
        "listening-highlights" => Ok(()),
        // 2026-12-01：9988 听写记录独立于四科成绩，随工作区备份保存。
        "answer-word-attempts" => Ok(()),
        // 2026-12-03：打字收录、练习轮次和队列调整进入本机文档与备份。
        "typing-captures" | "typing-sessions" | "typing-dismissals" => Ok(()),
        // 2026-12-03：发音记录和录音可参与工作区备份。
        pronunciation::ATTEMPTS | pronunciation::AUDIO => Ok(()),
        _ => Err("未知的数据分类".into()),
    }
}

// 2026-11-23：本机写入与备份恢复共用正式作文的内容检查。
// 2026-12-21：修订来源和自选目标保留在本地工作区，不改变原始提交。
fn valid_revision(value: &Value) -> bool {
    (value["revisionOf"].is_null() && value["revisionGoal"].is_null()) ||
        (value["revisionOf"].as_str().is_some_and(|id| key(id).is_ok())
            && value["revisionOf"] != value["id"]
            && (value["revisionGoal"].is_null() || value["revisionGoal"].as_str()
                .is_some_and(|text| !text.trim().is_empty() && text.chars().count() <= 180)))
}

fn valid_writing_submission(document: &Document) -> bool {
    let value = &document.value;
    value["id"].as_str() == Some(document.id.as_str())
        && valid_revision(value)
        && matches!(value["task"].as_str(), Some("1" | "2"))
        && ["questionId", "title", "answer", "submittedAt"].into_iter()
            .all(|field| value[field].as_str().is_some_and(|text| !text.trim().is_empty()))
}

// 2026-12-10：作文提交与草稿清理同属一次事务，同一次提交重试不会清除新作答。
// 2026-12-20：同题重交必须基于打开作答时的最近一次提交，旧库无 bankId 时只认明确关联的原提交。
fn check_task2_head(db: &Connection, source: &Value, expected: Option<&str>) -> CommandResult<()> {
    let latest: Option<String> = db.query_row(
        "SELECT id FROM workspace_documents WHERE collection='writing-submissions'
         AND json_extract(document_json,'$.task')='2' AND json_extract(document_json,'$.questionId')=?1
         AND (json_extract(document_json,'$.bankId')=?2 OR (json_extract(document_json,'$.bankId') IS NULL AND id=?3)
              OR (?2 IS NULL AND json_extract(document_json,'$.previousId')=?3))
         ORDER BY json_extract(document_json,'$.submittedAt') DESC, id DESC LIMIT 1",
        params![source["questionId"].as_str(),source["bankId"].as_str(),expected], |r| r.get(0),
    ).optional().map_err(message)?;
    if latest.as_deref() != expected { return Err("作文已重新提交，请核对最新作答后再操作。".into()); }
    Ok(())
}

#[tauri::command]
// pub fn commit_writing_submission(db: State<'_, Database>, submission: Value, draft_ids: Vec<String>) -> CommandResult<()> {
pub fn commit_writing_submission(db: State<'_, Database>, submission: Value, draft_ids: Vec<String>, generation: Option<String>) -> CommandResult<()> {
    let id = submission["id"].as_str().ok_or("作文提交缺少标识。")?.to_owned();
    key(&id)?;
    let document = Document { collection: "writing-submissions".into(), id, value: submission };
    if !valid_writing_submission(&document) || draft_ids.len() > 2
        || !document.value["bankId"].as_str().is_some_and(|id| key(id).is_ok()) {
        return Err("作文提交资料无效。".into());
    }
    let mut connection = db.lock()?;
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    // if let Some(existing) = reading::document(&transaction, &document.collection, &document.id)? {
    // 2026-12-20：重试同一提交时忽略后续批改元数据，不改变原作文或再次清理草稿。
    let task2 = document.value["task"] == "2";
    // 2026-12-21：两个任务均核对工作区代次。旧客户端仅非修订小作文可不携带代次。
    // if task2 { require_generation(&transaction, generation.as_deref().unwrap_or_default())?; }
    if task2 || generation.is_some() || !document.value["revisionOf"].is_null() {
        require_generation(&transaction, generation.as_deref().unwrap_or_default())?;
    }
    if let Some(mut existing) = reading::document(&transaction, &document.collection, &document.id)? {
        if task2 {
            if let Some(fields) = existing.as_object_mut() {
                fields.remove("analysisRequestId");
                fields.remove("gradingFailures");
            }
        }
        return if existing == document.value { Ok(()) } else { Err("此作文提交标识已使用。".into()) };
    }
    if task2 {
        check_task2_head(&transaction, &document.value, document.value["previousId"].as_str())?;
    }
    // 2026-12-21：原作答的科目、题号和库必须一致，不接受无来源或重复正文的修订。
    if let Some(source_id) = document.value["revisionOf"].as_str() {
        let original = reading::document(&transaction, "writing-submissions", source_id)?.ok_or("原稿不存在，已保留当前草稿。")?;
        if original["task"] != document.value["task"] || original["questionId"] != document.value["questionId"]
            || (!original["bankId"].is_null() && original["bankId"] != document.value["bankId"])
            || original["answer"] == document.value["answer"] {
            return Err("原稿来源不一致或正文尚未修改，未覆盖已有记录。".into());
        }
    }
    for draft_id in draft_ids {
        // key(&draft_id)?;
        // 2026-12-10：写作交卷使用与保存、恢复一致的草稿键检查。
        document_key("writing-drafts", &draft_id)?;
        if let Some(draft) = reading::document(&transaction, "writing-drafts", &draft_id)? {
            if ["task", "questionId", "bankId"].into_iter().all(|field| draft[field] == document.value[field])
                && draft["updatedAt"].as_str().zip(document.value["submittedAt"].as_str()).is_some_and(|(updated, submitted)| updated <= submitted) {
                transaction.execute("DELETE FROM workspace_documents WHERE collection = 'writing-drafts' AND id = ?1", [&draft_id]).map_err(message)?;
            }
        }
    }
    reading::write_document(&transaction, &document.collection, &document.id, &document.value)?;
    // 2026-12-20：同毫秒提交或时钟回拨时不允许新作答排到原版本之前。
    if task2 { check_task2_head(&transaction, &document.value, Some(&document.id))?; }
    transaction.commit().map_err(message)
}

// 2026-12-01：写作草稿保留题源和累计用时，正文允许为空。
fn valid_writing_draft(document: &Document) -> bool {
    let value = &document.value;
    value["id"].as_str() == Some(document.id.as_str())
        // 2026-12-21：恢复修订草稿时保留相同的数据边界。
        && valid_revision(value)
        && matches!(value["task"].as_str(), Some("1" | "2"))
        && ["questionId", "title", "bankId", "file", "updatedAt"].into_iter()
            .all(|field| value[field].as_str().is_some_and(|text| !text.trim().is_empty()))
        && value["answer"].is_string()
        && value["elapsedMs"].as_u64().is_some()
}

// 2026-12-01：AI 批改结果按提交标识保存，正文和来源字段必须完整。
// 2026-12-16：保存和恢复共用报告校验，核对记录键、视图及实际来源数。
fn valid_study_report(document: &Document) -> bool {
    let value = &document.value;
    let present = |field: &str| value[field].as_str().is_some_and(|s| !s.trim().is_empty());
    if !present("content") || !present("createdAt") { return false; }
    match document.collection.as_str() {
        "reading-analyses" => value["recordId"].as_str() == Some(document.id.as_str()),
        // 2026-12-16：校验直接读取随程序嵌入的五科视图协议，避免与前端维护两份名单。
        "study-summaries" => serde_json::from_str::<Value>(include_str!("../../shared/contracts/ai-teacher/diagnosis-views.json"))
            .is_ok_and(|views| views.get(document.id.as_str()).is_some())
            && value["view"].as_str() == Some(document.id.as_str())
            && value["sources"].as_array().is_some_and(|items| !items.is_empty()
                && value["count"].as_u64() == Some(items.len() as u64)
                && items.iter().all(|id| id.as_str().is_some_and(|s| !s.is_empty()))),
        _ => false,
    }
}

fn valid_writing_analysis(document: &Document) -> bool {
    let value = &document.value;
    value["id"].as_str() == Some(document.id.as_str())
        && matches!(value["task"].as_str(), Some("1" | "2"))
        && ["submissionId", "questionId", "title", "createdAt", "model", "content"].into_iter()
            .all(|field| value[field].as_str().is_some_and(|text| !text.trim().is_empty()))
        // 2026-12-03：旧报告允许省略拼写证据，新报告校验证据结构。
        && value.get("spellingErrors").is_none_or(|items| items.as_array().is_some_and(|items| items.iter().all(|error|
            error["start"].is_u64() && ["wrong", "correct", "context"].iter().all(|key|
                error[*key].as_str().is_some_and(|value| !value.trim().is_empty())))))
}

// 2026-12-10：Task 1 重批以读取时的报告版本为准，避免并发重批覆盖刚保存的报告或历史。
#[tauri::command]
pub fn save_writing_task1_analysis(
    db: State<'_, Database>, document: Document, expected_created_at: Option<String>,
    // 2026-12-19：同 ID 作文也不能复用另一个工作区的批改。
    generation: String,
) -> CommandResult<()> {
    const SUBMISSIONS: &str = "writing-submissions";
    const ANALYSES: &str = "writing-analyses";
    if document.collection != ANALYSES || !valid_writing_analysis(&document)
        || document.value["task"].as_str() != Some("1") || document.value["task1V2"]["version"].as_u64() != Some(2)
        || document.value["submissionId"].as_str() != Some(document.id.as_str()) {
        return Err("Task 1 V2 批改记录格式无效。".into());
    }
    document_key(ANALYSES, &document.id)?;
    let mut connection = db.lock()?;
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    require_generation(&tx, &generation)?;
    let submission = reading::document(&tx, SUBMISSIONS, &document.id)?.ok_or("原作文提交已不存在。")?;
    if submission["task"] != document.value["task"] || submission["questionId"] != document.value["questionId"] {
        return Err("批改结果与作文题目不一致。".into());
    }
    let latest = reading::document(&tx, ANALYSES, &document.id)?;
    let current_created_at = latest.as_ref().and_then(|value| value["createdAt"].as_str());
    if current_created_at != expected_created_at.as_deref() {
        return Err("这份作文的报告已更新。请查看最新报告后再重新分析。".into());
    }
    reading::write_document(&tx, ANALYSES, &document.id, &document.value)?;
    tx.commit().map_err(message)
}

// 2026-12-03：写入和备份恢复共用写作高亮的来源及范围校验。
fn valid_writing_highlights(value: &Value) -> bool {
    ["bankId", "questionId", "title", "file"].iter().all(|key| value[*key].as_str().is_some_and(|text| !text.is_empty()))
        && matches!(value["task"].as_str(), Some("1" | "2"))
        && value["marks"].as_array().is_some_and(|marks| marks.iter().all(|mark| {
            ["blockId", "text", "createdAt"].iter().all(|key| mark[*key].as_str().is_some_and(|text| !text.is_empty()))
                && mark["start"].as_u64().zip(mark["end"].as_u64()).is_some_and(|(start, end)| start < end)
                && mark["context"].is_string() && mark["vocabulary"].is_boolean()
                && matches!(mark["surface"].as_str(), Some("question" | "example" | "analysis"))
                && (mark["surface"].as_str() != Some("analysis") || mark["submissionId"].as_str().is_some_and(|id| !id.is_empty()))
        }))
}

// 2026-12-02：写作汇总报告按筛选范围保存，正文、模型和依据列表必须完整。
fn valid_writing_diagnosis(document: &Document) -> bool {
    let value = &document.value;
    value["id"].as_str() == Some(document.id.as_str())
        && matches!(value["task"].as_str(), Some("1" | "2"))
        && matches!(value["mode"].as_str(), Some("overall" | "by_question_type" | "by_topic"))
        && ["createdAt", "model", "reportMarkdown", "skillName"].into_iter()
            .all(|field| value[field].as_str().is_some_and(|text| !text.trim().is_empty()))
        && value["category"].is_string()
        && value["skillVersion"].is_string()
        && value["practiceIds"].is_array()
        && value["analysisIds"].is_array()
        && value["practiceCount"].as_u64().is_some()
}

fn read_json(text: String) -> CommandResult<Value> {
    serde_json::from_str(&text).map_err(message)
}

// 2026-11-28：回放批注和复习计划通过原成绩 ID 关联单篇记录。
fn reading_replay_source(document: &Document) -> Option<&str> {
    match document.collection.as_str() {
        "annotations" => Some(document.id.as_str()),
        "review-plans" => document.value["recordId"].as_str(),
        _ => None,
    }
}

fn read_records_with_legacy(connection: &Connection) -> CommandResult<(Vec<Value>, HashSet<String>)> {
    let mut query = connection.prepare(
        "SELECT record_json FROM practice_records ORDER BY submitted_at DESC, id",
    ).map_err(message)?;
    let rows = query.query_map([], |row| row.get(0)).map_err(message)?;
    let mut records = rows.map(|row| read_json(row.map_err(message)?)).collect::<CommandResult<Vec<_>>>()?;
    // 2026-11-28：打开直接复制的旧 SQLite 库时，隔离未经过导入校验的旧记录。
    let discarded = legacy::retain_records(&mut records);
    Ok((records, discarded))
}

// fn read_records(connection: &Connection) -> CommandResult<Vec<Value>> {
// 2026-12-08：助手的同题查询沿用正式成绩与旧记录隔离逻辑。
pub(crate) fn read_records(connection: &Connection) -> CommandResult<Vec<Value>> {
    read_records_with_legacy(connection).map(|(records, _)| records)
}

// 2026-11-28：教师索引只读取宿主已接纳的练习，无写入或重新导入。
pub(crate) fn teacher_native_record(connection: &Connection, subject: crate::ai_teacher::Subject, id: &str) -> CommandResult<Value> {
    use crate::ai_teacher::Subject::*;
    key(id)?;
    let row = match subject {
        // Listening | Reading => read_records(connection)?.into_iter()
        Listening => return listening_by_id(connection, id, &legacy::discarded_children(connection)?),
        Reading => read_records(connection)?.into_iter()
            .find(|record| record["id"] == id && record["kind"] == subject.as_str()),
        Speaking => reading::document(connection, subject.store(), id)?.filter(speaking::valid_session),
        Writing => reading::document(connection, subject.store(), id)?.filter(|value| valid_writing_submission(&Document {
            collection: subject.store().into(), id: id.into(), value: value.clone(),
        })),
    };
    row.ok_or("TEACHER_NATIVE_NOT_FOUND".into())
}

// 2026-11-28：复用既有题库和高亮文档，不分设一套标注数据。
pub(crate) fn teacher_listening_document(connection:&Connection, category:&str, id:&str) -> CommandResult<Option<Value>> {
    reading::document(connection,category,id)
}

pub(crate) fn teacher_listening_catalog(connection:&Connection, id:&str) -> CommandResult<Value> {
    key(id)?;
    reading::document(connection,"listening",id)?.ok_or("TEACHER_SOURCE_MISMATCH".into())
}

pub(crate) fn teacher_audio_references(connection: &Connection, attempt: &crate::ai_teacher::LearningAttempt) -> CommandResult<Vec<crate::ai_teacher::Reference>> {
    use crate::ai_teacher::{AttemptDetail, Kind, Reference, Source};
    let AttemptDetail::Speaking { messages, .. } = &attempt.detail else { return Ok(vec![]); };
    let mut refs = Vec::new();
    for id in messages.iter().filter_map(|message| message.audio_id.as_deref()) {
        if let Some((content_hash,duration_ms)) = teacher_audio_identity(connection,&attempt.origin.id,id)? {
            refs.push(Reference { kind:Kind::Audio,source:Source::SessionAudio,reference:id.into(),content_hash,duration_ms:Some(duration_ms) });
        }
    }
    Ok(refs)
}

fn teacher_audio_identity(connection: &Connection, session: &str, id: &str) -> CommandResult<Option<(String,u64)>> {
    if !speaking::references_audio(connection,session,id)? { return Ok(None); }
    let Some(audio) = reading::document(connection,speaking::AUDIO_COLLECTION,id)? else { return Ok(None); };
    if audio["sessionId"] != session { return Ok(None); }
    let Some(wav) = audio["wav"].as_str().and_then(|wav| speaking::recording_bytes(wav).ok()) else { return Ok(None); };
    Ok(Some((crate::ai_teacher::evidence_hash(&wav),((wav.len()-44)*1000/32000) as u64)))
}

pub(crate) fn teacher_verify_audio_reference(connection: &Connection, attempt: &str, audio: &str, expected: &str) -> CommandResult<bool> {
    let session: Option<String> = connection.query_row("SELECT native_id FROM learning_attempts WHERE attempt_id=?1 AND subject='speaking'",
        [attempt], |row| row.get(0)).optional().map_err(message)?;
    let Some(session) = session else { return Ok(false); };
    Ok(teacher_audio_identity(connection,&session,audio)?.is_some_and(|(hash,_)| hash==expected))
}

fn read_documents(connection: &Connection, category: Option<&str>) -> CommandResult<Vec<Document>> {
    // 2026-12-03：发音密钥密文不进入文档列表及普通备份。
    // let mut query = connection.prepare(
    //     "SELECT collection, id, document_json FROM workspace_documents
    //      WHERE (?1 IS NULL OR collection = ?1) ORDER BY collection, id",
    // ).map_err(message)?;
    // let mut query = connection.prepare(
    // "SELECT collection, id, document_json FROM workspace_documents
    // WHERE collection <> ?2 AND (?1 IS NULL OR collection = ?1) ORDER BY collection, id",
    // ).map_err(message)?;
    // 2026-12-20：按集合读取时直接命中现有复合主键，备份仍按原顺序遍历全部非私有文档。
    let mut query = connection.prepare(if category.is_some() {
        "SELECT collection, id, document_json FROM workspace_documents
         WHERE collection = ?1 AND collection <> ?2 ORDER BY collection, id"
    } else {
        "SELECT collection, id, document_json FROM workspace_documents
         WHERE ?1 IS NULL AND collection <> ?2 ORDER BY collection, id"
    }).map_err(message)?;
    // let rows = query.query_map([category], |row| {
    let rows = query.query_map(params![category, pronunciation::PRIVATE], |row| {
        Ok((row.get(0)?, row.get(1)?, row.get::<_, String>(2)?))
    }).map_err(message)?;
    // 2026-11-28：快照和回放资料以实际接纳的阅读成绩为来源。
    let mut sources = None;
    let no_discarded = HashSet::new();
    let mut documents = Vec::new();
    for row in rows {
        let (collection, id, json) = row.map_err(message)?;
        let mut document = Document { collection, id, value: read_json(json)? };
        // 2026-12-10：备份和兼容读取时恢复录音的可移植表示。
        audio::hydrate(connection, &document.collection, &document.id, &mut document.value)?;
        if sources.is_none() && (matches!(document.collection.as_str(),
            // "drafts" | "listening-drafts" | "annotations" | "review-plans" | "listening-highlights")
            // 2026-12-20：导出、回退点和恢复预览一致排除明确指向退役作答的阅读分析。
            // 2026-12-21：排除随停用套题一起淘汰的复测。
            // "drafts" | "listening-drafts" | "annotations" | "review-plans" | "reading-analyses" | "listening-highlights")
            "drafts" | "listening-drafts" | "annotations" | "review-plans" | "reading-analyses" | "listening-highlights" | "practice-followups")
            || document.collection == "settings" && document.id.starts_with("legacy-import:")) {
            let (records, discarded) = read_records_with_legacy(connection)?;
            sources = Some((discarded, records.into_iter()
                    .filter(|record| record["kind"] == "reading")
                    .filter_map(|record| record["id"].as_str().map(str::to_owned))
                    .collect::<HashSet<_>>()));
        }
        if !legacy::retain_document(&mut document, sources.as_ref().map_or(&no_discarded, |(ids, _)| ids)) { continue; }
        if let Some(source) = reading_replay_source(&document) {
            if !sources.as_ref().is_some_and(|(_, ids)| ids.contains(source)) { continue; }
        }
        documents.push(document);
    }
    Ok(documents)
}

fn add_record(connection: &Connection, value: &Value) -> CommandResult<bool> {
    let id = value["id"].as_str().ok_or_else(|| "成绩缺少记录标识".to_string())?;
    key(id)?;
    let kind = value["kind"].as_str().unwrap_or_default();
    if !matches!(kind, "reading" | "listening") || legacy::retired_record(value) || !value["title"].is_string() {
        return Err("成绩类型或标题无效".into());
    }
    let date = value["submittedAt"].as_str().unwrap_or_default();
    let changed = connection.execute(
        "INSERT INTO practice_records(id, submitted_at, record_json)
         VALUES (?1, ?2, ?3) ON CONFLICT(id) DO NOTHING",
        params![id, date, value.to_string()],
    ).map_err(message)?;
    Ok(changed == 1)
}

#[tauri::command]
// pub fn list_records(db: State<'_, Database>) -> CommandResult<Vec<Value>> {
// 2026-12-20：总览与成就共用精简结果，普通成绩列表仍返回完整记录。
pub fn list_records(db: State<'_, Database>, overview: Option<bool>) -> CommandResult<Vec<Value>> {
    // read_records(&*db.lock()?)
    // 2026-12-20：列表已有完整过滤结果，随这次读事务的版本交给后续听力点查。
    let mut connection = db.lock()?;
    let tx = connection.transaction().map_err(message)?;
    let data_version = tx.pragma_query_value(None, "data_version", |row| row.get(0)).map_err(message)?;
    let (records, discarded) = read_records_with_legacy(&tx)?;
    tx.commit().map_err(message)?;
    *db.1.lock().map_err(|_| "数据库暂时不可用")? = Some(RetiredIds {
        changes: connection.total_changes(), data_version, ids: std::sync::Arc::new(discarded),
    });
    // Ok(records)
    // 2026-12-20：先按完整身份排除套题及子项，再裁去原文、答案和批注。
    drop(connection);
    let mut records = records;
    if overview == Some(true) {
        for record in &mut records {
            let reading = record["kind"] == "reading";
            if let Some(fields) = record.as_object_mut() {
                let details = fields.remove("details");
                fields.retain(|key, _| matches!(key.as_str(), "id" | "kind" | "bankId" | "examId" | "title"
                    // 2026-12-21：用题面摘要核对首页复测入口，仍不加载答案和笔记。
                    | "readingSourceHash" | "listeningSourceHash"
                    | "source" | "submittedAt" | "elapsedMs" | "points" | "possible"));
                if reading {
                    let types: std::collections::BTreeSet<&str> = details.as_ref().and_then(Value::as_array).into_iter().flatten()
                        .filter_map(|detail| detail["type"].as_str()).filter(|name| !name.is_empty()).collect();
                    fields.insert("readingTypes".into(), Value::from(types.into_iter().collect::<Vec<_>>()));
                }
            }
        }
    }
    Ok(records)
}

// 2026-11-19：同一事务验证提交草稿，并更新评分产生的文章复习计划。
#[tauri::command]
pub fn save_record(
    db: State<'_, Database>, record: Value, draft_id: Option<String>,
    writer: Option<reading::WriterRevision>, review: Option<reading::PlanChange>,
) -> CommandResult<Value> {
    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    if reading::stored_record(&transaction, &record["id"])?.is_some() {
        return reading::accepted_record(&transaction, &record["id"]);
    }
    if let Some(id) = &draft_id {
        reading::check_frozen_draft(&transaction, id, &record, writer.as_ref())?;
    }
    add_record(&transaction, &record)?;
    if let Some(change) = review {
        reading::apply_plan(&transaction, change, Some(&record))?;
    }
    let saved = transaction.query_row(
        "SELECT record_json FROM practice_records WHERE id = ?1",
        [record["id"].as_str()],
        |row| row.get(0),
    ).map_err(message)?;
    let saved = read_json(saved)?;
    if let Some(id) = draft_id {
        key(&id)?;
        let matching: Option<String> = transaction.query_row(
            "SELECT document_json FROM workspace_documents WHERE collection = 'drafts' AND id = ?1",
            [&id],
            |row| row.get(0),
        ).optional().map_err(message)?;
        if matching.map(read_json).transpose()?.is_some_and(|draft| draft["id"] == saved["id"]) {
            transaction.execute(
                "DELETE FROM workspace_documents WHERE collection = 'drafts' AND id = ?1",
                [&id],
            ).map_err(message)?;
            // 2026-11-19：提交后让之前窗口的所有草稿写入失效。
            reading::remove_writer(&transaction, &id)?;
        }
    }
    transaction.commit().map_err(message)?;
    Ok(saved)
}

#[tauri::command]
// // 2026-11-27：练习记录在同一事务中删除所选成绩、口语会话和正式作文。
// pub fn delete_records(
// db: State<'_, Database>, ids: Vec<String>, speaking_session_ids: Option<Vec<String>>, writing_submission_ids: Option<Vec<String>>,
// ) -> CommandResult<()> {
// let mut connection = db.lock()?;
// let transaction = connection.transaction().map_err(message)?;
// for id in ids {
// key(&id)?;
// // 2026-11-19：已删除作答的回放批注和失去来源的复习计划一并清理。
// if let Some(record) = reading::stored_record(&transaction, &Value::String(id.clone()))? {
// reading::remove_replay_data(&transaction, &id)?;
// // 2026-12-16：删除阅读成绩时同步移除对应的分析，防止留下孤立报告。
// if record["kind"] == "reading" {
// transaction.execute("DELETE FROM workspace_documents WHERE collection='reading-analyses' AND id=?1", [&id]).map_err(message)?;
// }
// // 2026-11-27：删除听力成绩时同步清理这次回看的批注。
// if record["kind"] == "listening" {
// transaction.execute(
// "DELETE FROM workspace_documents WHERE collection = 'listening-highlights' AND id = ?1",
// params![format!("question:{id}")],
// ).map_err(message)?;
// // 2026-11-28：删除本次复盘标注，题库通用标注独立保留。
// transaction.execute(
// "DELETE FROM workspace_documents WHERE collection='listening-highlights' AND id IN (?1,?2)",
// params![format!("transcript-attempt:{id}"),format!("explanation-attempt:{id}")],
// ).map_err(message)?;
// }
// }
// transaction.execute("DELETE FROM practice_records WHERE id = ?1", [&id]).map_err(message)?;
// }
// for id in speaking_session_ids.unwrap_or_default() {
// speaking::delete_finished_session(&transaction, &id)?;
// }
// for id in writing_submission_ids.unwrap_or_default() {
// key(&id)?;
// transaction.execute("DELETE FROM workspace_documents WHERE collection = 'writing-submissions' AND id = ?1", [&id]).map_err(message)?;
// }
// transaction.commit().map_err(message)
// }
// 2026-12-20：Records 页面已退役。保留旧命令名只为明确拒绝，不获取数据库句柄、不解析删除目标。
pub fn delete_records() -> CommandResult<()> {
    Err("批量删除练习记录的接口已停用，未删除任何数据。".into())
}

#[tauri::command]
// pub fn list_documents(db: State<'_, Database>, category: String) -> CommandResult<Vec<Document>> {
// 2026-12-20：仅总览显式请求下列三个集合的统计字段。
pub fn list_documents(db: State<'_, Database>, category: String, overview: Option<bool>) -> CommandResult<Vec<Document>> {
    collection(&category)?;
    // 2026-11-28：读取续做列表前仅清理过期的单篇草稿。
    if category == "drafts" {
        let mut connection = db.lock()?;
        let transaction = connection.transaction().map_err(message)?;
        reading::prune_stale_drafts(&transaction)?;
        let documents = read_documents(&transaction, Some(&category))?;
        transaction.commit().map_err(message)?;
        return Ok(documents);
    }
    // 2026-11-23：切换听力目录后，列表只显示当前绑定解析出的索引。
    let connection = db.lock()?;
    let mut documents = read_documents(&connection, Some(&category))?;
    if category == "listening" {
        if let Some(root) = resources::configured_directory(&connection, "listening")? {
            let current = bank::subject_id(&connection, "listening", &root)?;
            documents.retain(|document| current.as_deref() == Some(document.id.as_str()));
        }
    }
    drop(connection);
    if overview == Some(true) {
        for document in &mut documents {
            overview_document(&category, &mut document.value);
        }
    }
    Ok(documents)
}

// 2026-12-20：按前端 trim 和 /\s+/ 的空白规则判断报告非空、统计作文字数。
fn overview_document(category: &str, value: &mut Value) {
    let space = |c: char| c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace());
    let Some(fields) = value.as_object_mut() else { return };
    match category {
        "writing-submissions" => {
            let words = fields.get("answer").and_then(Value::as_str).unwrap_or_default()
                .split(space).filter(|word| !word.is_empty()).count();
            fields.retain(|key, _| matches!(key.as_str(), "task" | "questionId" | "bankId" | "file" | "submittedAt"));
            fields.insert("words".into(), words.into());
        }
        "speaking-sessions" => {
            fields.retain(|key, _| matches!(key.as_str(), "id" | "topicId" | "startedAt" | "updatedAt" | "phase"
                | "part" | "elapsedMs" | "messages" | "revision" | "messageRevision"));
            if let Some(messages) = fields.get_mut("messages").and_then(Value::as_array_mut) {
                for message in messages {
                    if let Some(entry) = message.as_object_mut() { entry.retain(|key, _| key == "role"); }
                }
            }
        }
        "speaking-analyses" => {
            let present = fields.get("content").and_then(Value::as_str).is_some_and(|s| !s.trim_matches(space).is_empty());
            fields.retain(|key, _| matches!(key.as_str(), "sessionId" | "topicId" | "sessionRevision" | "messages"));
            fields.insert("hasContent".into(), present.into());
        }
        _ => {}
    }
}

#[tauri::command]
// pub fn put_document(db: State<'_, Database>, mut document: Document, unless_record_id: Option<String>) -> CommandResult<()> {
// 2026-12-19：AI 报告和听力学习状态要求发起操作时的代次，普通文档调用保持不变。
pub fn put_document(db: State<'_, Database>, mut document: Document, unless_record_id: Option<String>,
    generation: Option<String>, expected_created_at: Option<String>) -> CommandResult<()> {
    collection(&document.collection)?;
    // key(&document.id)?;
    // 2026-12-10：新旧写作草稿均按支持的标识范围写入。
    document_key(&document.collection, &document.id)?;
    // // 2026-11-28：单篇阅读草稿仅由专用命令写入，避免绕过写者和版本检查。
    // if document.collection == "drafts" {
    // return Err("阅读草稿需要通过专用练习接口保存。".into());
    // }
    // 2026-12-20：未列出的集合只能走专用命令或备份恢复。旧诊断、场景分析只读归档。
    match document.collection.as_str() {
        "drafts" => return Err("阅读草稿需要通过专用练习接口保存。".into()),
        "settings" if document.id.starts_with(bank::RESTORE_SOURCE_PREFIX) =>
            return Err("题库重连信息需要通过专用接口保存。".into()),
        // 2026-12-21：防止通用设置写入绕过泛听身份冲突和工作区代次检查。
        "settings" if document.id.starts_with(extensive_listening::progress::PREFIX) =>
            return Err("泛听记录需要通过专用接口保存。".into()),
        "vocabulary-edits" if document.value["kind"] != "replace" =>
            return Err("移除词汇需要通过专用接口保存。".into()),
        "settings" | "vocabulary" | "banks" | "listening" | "annotations" | "reading-words"
        | "achievements" | "vocabulary-edits" | "listening-highlights" | "writing-drafts" | "writing-highlights"
        | "answer-word-attempts" | "typing-captures" | "typing-sessions" | "typing-dismissals" => {}
        // 下方经 save_workspace_result 检查工作区代次、预期版本和业务来源。Task 1 有独立保存接口。
        "reading-analyses" | "speaking-analyses" | "study-summaries" => {}
        // 2026-12-21：复测必须通过事务内的代次、题源、题号及版本校验。
        "practice-followups" => {}
        "writing-analyses" if document.value["task"] == "2" => {}
        _ => return Err("此类资料不允许通过通用接口保存。".into()),
    }
    // 2026-11-28：旧归档及其草稿标记只能经受控的备份恢复入口处理。
    if (document.collection == "settings" && document.id.starts_with("legacy-import:"))
        || !legacy::retain_document(&mut document, &Default::default()) {
        return Err("已停用的练习资料不能直接保存。".into());
    }
    // // 2026-11-23：只让题目关联和正文完整的作文进入正式记录。
    // if document.collection == "writing-submissions" && !valid_writing_submission(&document) {
    // return Err("作文提交记录格式无效".into());
    // }
    // // 2026-12-20：禁止从通用写入口绕过提交和会话的版本校验。
    // if document.collection == "speaking-sessions" || (document.collection == "writing-submissions" && document.value["task"] == "2") {
    // return Err("请通过作答提交接口保存。".into());
    // }
    // 2026-12-20：两个写作任务都只允许 commit_writing_submission 提交。
    // 2026-12-01：草稿和批改结果沿用同一套字段检查。
    if document.collection == "writing-drafts" && !valid_writing_draft(&document) {
        return Err("写作草稿格式无效".into());
    }
    // 2026-12-16：拒绝视图和来源不匹配的报告。
    if matches!(document.collection.as_str(), "reading-analyses" | "study-summaries") && !valid_study_report(&document) {
        return Err("分析报告格式无效".into());
    }
    if document.collection == "writing-analyses" && !valid_writing_analysis(&document) {
        return Err("写作批改记录格式无效".into());
    }
    // 2026-12-03：保存前核对写作高亮的锚点与出处。
    if document.collection == "writing-highlights" && !valid_writing_highlights(&document.value) {
        return Err("写作高亮格式无效".into());
    }
    // // 2026-12-02：汇总报告必须带齐筛选范围、依据列表和报告正文。
    // if document.collection == "writing-diagnoses" && !valid_writing_diagnosis(&document) {
    // return Err("写作诊断报告格式无效".into());
    // }
    // 2026-12-20：历史写作诊断仅在备份恢复时校验。
    // 2026-12-03：防止损坏的打字轮次或来源进入本机工作区。
    if typing::is_collection(&document.collection) && !typing::valid_document(&document) {
        return Err("打字练习记录格式无效".into());
    }
    if document.collection == "listening-highlights" && !listening::valid_highlights(&document.value) {
        return Err("听力高亮格式无效".into());
    }
    // 2026-11-29：口语分析文档只接受完整的会话分析结果。
    if document.collection == "speaking-analyses" && !speaking::valid_analysis(&document.value) {
        return Err("口语分析记录格式无效".into());
    }
    // // 2026-12-10：直接写入录音的辅助入口也在同一事务中保存元数据与附件。
    // if audio::is_audio(&document.collection) {
    // if !document.value["wav"].is_string() { return Err("录音缺少音频数据。".into()); }
    // let mut connection = db.lock()?;
    // let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    // let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM practice_records WHERE id = ?1)",
    // [unless_record_id.as_deref()], |row| row.get(0)).map_err(message)?;
    // if !exists { reading::write_document(&tx, &document.collection, &document.id, &document.value)?; }
    // return tx.commit().map_err(message);
    // }
    // 2026-12-20：录音只随会话、发音练习或备份事务保存，不再接受直写。
    // 2026-12-16：模型返回时可能已经删除该次成绩，在同一数据库锁内核对记录。
    // 2026-12-19：把阅读成绩复核连同代次校验移入同一写事务。
    // if document.collection == "reading-analyses" { ... }
    // if matches!(document.collection.as_str(), "reading-analyses" | "writing-analyses" | "speaking-analyses"
    // | "writing-diagnoses" | "study-summaries" | "listening-scene-analyses")
    if matches!(document.collection.as_str(), "reading-analyses" | "writing-analyses" | "speaking-analyses" | "study-summaries")
        // 2026-12-21：复测复用工作区写入的并发控制。
        || document.collection == "practice-followups"
        || (document.collection == "settings" && document.id == "listening-vocabulary-state-v1") {
        return save_workspace_result(&mut *db.lock()?, &document, generation.as_deref().unwrap_or_default(), expected_created_at.as_deref());
    }
    let connection = db.lock()?;
    connection.execute(
        "INSERT INTO workspace_documents (collection, id, document_json)
         SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM practice_records WHERE id = ?4)
         ON CONFLICT(collection, id) DO UPDATE SET document_json = excluded.document_json
         WHERE excluded.collection <> 'achievements'
            OR (json_extract(excluded.document_json, '$.unlockedAt') IS NOT NULL
                AND (json_extract(workspace_documents.document_json, '$.unlockedAt') IS NULL
                    OR json_extract(excluded.document_json, '$.unlockedAt') < json_extract(workspace_documents.document_json, '$.unlockedAt')))",
        params![document.collection, document.id, document.value.to_string(), unless_record_id],
    ).map_err(message)?;
    Ok(())
}

// 2026-11-23：将词条删除集中到工作线程和单个事务，避免连续操作阻塞窗口。
#[tauri::command]
pub async fn remove_vocabulary_words(app: tauri::AppHandle, ids: Vec<String>) -> CommandResult<()> {
    use tauri::Manager;

    if ids.is_empty() {
        return Ok(());
    }
    for id in &ids {
        key(id)?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Database>();
        let mut connection = db.lock()?;
        let transaction = connection.transaction().map_err(message)?;
        {
            /* let mut insert = transaction.prepare_cached(
                "INSERT INTO workspace_documents (collection, id, document_json)
                 VALUES ('vocabulary-edits', ?1, ?2)
                 ON CONFLICT(collection, id) DO UPDATE SET document_json = excluded.document_json",
            ).map_err(message)?; */
            // 2026-12-03：写作词条的删除标记保留最后编辑；重复删除不丢弃已保留的内容。
            let mut insert = transaction.prepare_cached(
                "INSERT INTO workspace_documents (collection, id, document_json)
                 VALUES ('vocabulary-edits', ?1, ?2)
                 ON CONFLICT(collection, id) DO UPDATE SET document_json = CASE
                   WHEN excluded.id GLOB 'writing_words:*' OR excluded.id GLOB 'writing_errors:*' THEN
                     CASE json_extract(workspace_documents.document_json, '$.kind')
                       WHEN 'replace' THEN json_object('kind', 'remove', 'previousWord', json_extract(workspace_documents.document_json, '$.word'))
                       WHEN 'remove' THEN workspace_documents.document_json
                       ELSE excluded.document_json
                     END
                   ELSE excluded.document_json
                 END",
            ).map_err(message)?;
            for id in ids {
                insert.execute(params![id, r#"{"kind":"remove"}"#]).map_err(message)?;
            }
        }
        transaction.commit().map_err(message)
    }).await.map_err(message)?
}

#[tauri::command]
pub fn delete_document(db: State<'_, Database>, category: String, id: String) -> CommandResult<()> {
    collection(&category)?;
    // key(&id)?;
    // 2026-12-10：删除使用与写入一致的标识检查。
    document_key(&category, &id)?;
    // 2026-12-20：仅允许目录刷新、放弃写作草稿和词汇编辑撤销，拒绝孤立删除作答、报告与附件。
    if !matches!(category.as_str(), "banks" | "listening" | "writing-drafts" | "vocabulary-edits") {
        return Err("此类资料不允许通过通用接口删除。".into());
    }
    db.lock()?.execute(
        "DELETE FROM workspace_documents WHERE collection = ?1 AND id = ?2",
        params![category, id],
    ).map_err(message)?;
    Ok(())
}

#[tauri::command]
pub fn export_workspace(db: State<'_, Database>) -> CommandResult<WorkspaceBackup> {
    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    // 2026-11-19：统一下载文件和本地回退点的校验规则。
    let backup = backup::snapshot(&transaction)?;
    transaction.commit().map_err(message)?;
    Ok(backup)
}

// 2026-12-19：所有实例读取同一行，旧请求不得在切换后重新获取新代次继续提交。
pub(crate) fn generation_of(connection: &Connection) -> CommandResult<String> {
    connection.query_row("SELECT token FROM workspace_generation WHERE id=1", [], |row| row.get(0)).map_err(message)
}

pub(crate) fn require_generation(connection: &Connection, expected: &str) -> CommandResult<()> {
    if generation_of(connection)? != expected {
        return Err("学习工作区已切换，本次结果未保存。请重新打开当前资料后再试。".into());
    }
    Ok(())
}

fn advance_generation(connection: &Connection) -> CommandResult<String> {
    connection.execute("UPDATE workspace_generation SET token=lower(hex(randomblob(16))) WHERE id=1", []).map_err(message)?;
    generation_of(connection)
}

#[tauri::command]
pub fn workspace_generation(db: State<'_, Database>) -> CommandResult<String> {
    generation_of(&*db.lock()?)
}

// 2026-12-20：用原作答上的请求标识区分同一版报告的两次重批。事务只覆盖本机读写。
#[tauri::command]
pub fn begin_report(db: State<'_, Database>, generation: String, version: Value) -> CommandResult<String> {
    let id = version["id"].as_str().ok_or("缺少作答标识。")?;
    key(id)?;
    let (sources, reports) = match version["kind"].as_str() {
        Some("task2") => ("writing-submissions", "writing-analyses"),
        Some("speaking") => ("speaking-sessions", "speaking-analyses"),
        _ => return Err("无效的报告类型。".into()),
    };
    let mut db = db.lock()?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    require_generation(&tx, &generation)?;
    let mut source = reading::document(&tx, sources, id)?.ok_or("原作答已不存在。")?;
    if reports == "writing-analyses" {
        if source["task"] != "2" || ["answer","questionId","submittedAt","bankId"].iter()
            .any(|field| source[*field] != version[*field]) {
            return Err("批改对象与原作文不一致。".into());
        }
        check_task2_head(&tx, &source, Some(id))?;
    } else if source["revision"] != version["sessionRevision"] || source["topicId"] != version["topicId"] {
        return Err("口语会话已更新，请核对最新回答。".into());
    }
    let latest = reading::document(&tx, reports, id)?.unwrap_or(Value::Null);
    if latest["createdAt"] != version["expectedCreatedAt"] || latest["requestId"] != version["expectedRequestId"] {
        return Err("报告已更新，请查看最新结果后再重新分析。".into());
    }
    if version["automatic"] == true && (source["analysisRequestId"].is_string() || !source["gradingFailures"].is_null()) {
        return Err("该作答已有分析请求，请核对后手动重试。".into());
    }
    let token = uuid::Uuid::new_v4().to_string();
    source["analysisRequestId"] = Value::String(token.clone());
    reading::write_document(&tx, sources, id, &source)?;
    tx.commit().map_err(message)?;
    Ok(token)
}

// 2026-12-20：失败回执归属原作文，不作为成功报告参与诊断或词汇提取。
#[tauri::command]
pub fn save_writing_failure(db: State<'_, Database>, generation: String, id: String, failure: Value) -> CommandResult<()> {
    let mut db = db.lock()?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    require_generation(&tx, &generation)?;
    let mut source = reading::document(&tx, "writing-submissions", &id)?.ok_or("原作文已不存在。")?;
    if source["task"] != "2" || !failure["requestId"].is_string() || source["analysisRequestId"] != failure["requestId"] {
        return Err("批改请求已失效。".into());
    }
    // 2026-12-20：连续失败分别保留，重试成功后仍可检查每次终止原因。
    if source["gradingFailures"].is_null() { source["gradingFailures"] = Value::Array(Vec::new()); }
    source["gradingFailures"].as_array_mut().ok_or("批改失败记录格式有误。")?.push(failure);
    source.as_object_mut().unwrap().remove("analysisRequestId");
    reading::write_document(&tx, "writing-submissions", &id, &source)?;
    tx.commit().map_err(message)
}

// 2026-12-19：同库并发重批只接受基于当前成功报告的写入，失败或过期保留原报告。
// 2026-12-21：复测仅引用真实作答的题号和原卷分值，拒绝跨版本关联或错把用户自评当作得分。
fn valid_followup(doc: &Document) -> bool {
    use time::{format_description::well_known::Rfc3339, OffsetDateTime};
    let date = |v: &Value| v.as_str().is_some_and(|s| OffsetDateTime::parse(s, &Rfc3339).is_ok());
    let value = &doc.value;
    let Some(items) = value["items"].as_array() else { return false };
    let mut seen = HashSet::new();
    doc.collection == "practice-followups" && key(&doc.id).is_ok() && value["recordId"] == doc.id
        && value["version"] == 1 && matches!(value["kind"].as_str(), Some("reading" | "listening"))
        && value["sourceHash"].as_str().is_some_and(|s| !s.is_empty() && s.len() <= 256)
        && date(&value["createdAt"]) && !items.is_empty() && items.len() <= 512 && items.iter().all(|item| {
            let Some(id) = item["questionId"].as_str() else { return false };
            let Some(count) = item["attempts"].as_u64() else { return false };
            let last = &item["last"];
            key(id).is_ok() && seen.insert(id) && count <= u32::MAX as u64
                && (item.get("cause").is_none() || matches!(item["cause"].as_str(), Some("meaning" | "evidence" |
                    "distractor" | "spelling" | "format" | "speed" | "sound" | "guessed")))
                && (item.get("dueAt").is_none() || date(&item["dueAt"]))
                && (if count == 0 { item.get("last").is_none() } else {
                    // 2026-12-21：记录比较采用的判分版本，缺失时仅展示原始结果。
                    last.get("scoringVersion").is_none_or(|version| version.as_str().is_some_and(|s| key(s).is_ok())) &&
                    date(&last["at"]) && last["possible"].as_u64().is_some_and(|max|
                        max > 0 && last["points"].as_u64().is_some_and(|n| n <= max))
                })
        })
}

fn followup_matches(doc: &Document, record: &Value) -> bool {
    let value = &doc.value;
    let hash = if record["kind"] == "reading" { "readingSourceHash" } else { "listeningSourceHash" };
    valid_followup(doc) && record["id"] == doc.id && record["kind"] == value["kind"] && record[hash] == value["sourceHash"]
        && record["details"].as_array().is_some_and(|rows| value["items"].as_array().unwrap().iter().all(|item|
            rows.iter().any(|row| row["questionId"] == item["questionId"] &&
                (item["last"].is_null() || row["possible"] == item["last"]["possible"]))))
}

fn save_followup(tx: &Connection, doc: &Document, expected: Option<&str>) -> CommandResult<()> {
    let source = reading::stored_record(tx, &doc.value["recordId"])?.ok_or("原作答已不存在。")?;
    if !followup_matches(doc, &source) { return Err("复测与原作答、题号或题面版本不匹配。".into()); }
    let latest = reading::document(tx, &doc.collection, &doc.id)?;
    if latest.as_ref() == Some(&doc.value) { return Ok(()); }
    if latest.as_ref().and_then(|value| value["createdAt"].as_str()) != expected
        || expected.is_some_and(|at| doc.value["createdAt"].as_str().is_none_or(|next| next <= at)) {
        return Err("复测记录已更新，请重新打开后再保存。".into());
    }
    // 2026-12-21：首次保存的题号也只接受零次标记或一次本轮实测，避免凭空增加历史次数。
    for item in doc.value["items"].as_array().unwrap() {
        let existed = latest.as_ref().and_then(|p| p["items"].as_array())
            .is_some_and(|entries| entries.iter().any(|old| old["questionId"] == item["questionId"]));
        if !existed && item["attempts"] != 0 && (item["attempts"] != 1 || item["last"]["at"] != doc.value["createdAt"]) {
            return Err("首次复测次数或时间无效。".into());
        }
    }
    if let Some(prior) = latest {
        let items = doc.value["items"].as_array().unwrap();
        for old in prior["items"].as_array().ok_or("已有复测格式无效。")? {
            let current = items.iter().find(|v| v["questionId"] == old["questionId"]).ok_or("复测记录缺失。")?;
            if current["attempts"] == old["attempts"] && current["last"] == old["last"] { continue; }
            if current["attempts"].as_u64() != old["attempts"].as_u64().and_then(|n| n.checked_add(1))
                || current["last"]["at"] != doc.value["createdAt"] {
                return Err("复测次数或时间与上一次不一致。".into());
            }
        }
    }
    reading::write_document(tx, &doc.collection, &doc.id, &doc.value)
}

fn save_workspace_result(connection: &mut Connection, document: &Document, generation: &str, expected: Option<&str>) -> CommandResult<()> {
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(message)?;
    require_generation(&tx, generation)?;
    // 2026-12-21：与到期复习共用同一个来源和版本检查。
    if document.collection == "practice-followups" {
        save_followup(&tx, document, expected)?;
        return tx.commit().map_err(message);
    }
    if document.collection == "reading-analyses" {
        // let record = reading::stored_record(&tx, &Value::String(document.id.clone()))?;
        // if !record.is_some_and(|record| record["kind"] == "reading") {
        //     return Err("关联的阅读成绩已不存在。".into());
        // }
        // 2026-12-19：仅新生成的阅读报告要求题面一致，读取与恢复原报告不受影响。
        reading::check_analysis_source(&tx, &document.id, document.value["readingSourceHash"].as_str().unwrap_or_default())?;
    }
    if document.collection != "settings" {
        let latest = reading::document(&tx, &document.collection, &document.id)?;
        if latest.as_ref().and_then(|value| value["createdAt"].as_str()) != expected {
            return Err("报告已更新，请查看最新结果后再重新生成。".into());
        }
        // 2026-12-20：发布时再次核对原作答和最后发起的请求，历史只从库内成功版本追加。
        let writing = document.collection == "writing-analyses" && document.value["task"] == "2";
        if writing || document.collection == "speaking-analyses" {
            let sources = if writing { "writing-submissions" } else { "speaking-sessions" };
            let mut source = reading::document(&tx, sources, &document.id)?.ok_or("原作答已不存在。")?;
            let mut report = document.value.clone();
            if !report["requestId"].is_string() || report["requestId"] != source["analysisRequestId"] {
                return Err("请求已过期，原作答或批改已更新。请查看最新结果。".into());
            }
            if writing {
                if source["task"] != "2" || report["task"] != "2" || report["submissionId"] != source["id"]
                    || report["questionId"] != source["questionId"] || report["submittedAt"] != source["submittedAt"] {
                    return Err("报告与原作文版本不一致。".into());
                }
                check_task2_head(&tx, &source, Some(&document.id))?;
            } else if !report["sessionRevision"].is_u64() || !speaking::analysis_current(&source, &report) {
                return Err("口语会话已更新，旧分析未发布。".into());
            }
            source.as_object_mut().unwrap().remove("analysisRequestId");
            reading::write_document(&tx, sources, &document.id, &source)?;
            report.as_object_mut().unwrap().remove("previousVersions");
            if let Some(mut prior) = latest {
                let mut history = prior.as_object_mut().and_then(|fields| fields.remove("previousVersions"))
                    .unwrap_or_else(|| Value::Array(Vec::new()));
                history.as_array_mut().ok_or("原报告历史格式有误。")?.push(prior);
                report["previousVersions"] = history;
            }
            reading::write_document(&tx, &document.collection, &document.id, &report)?;
            return tx.commit().map_err(message);
        }
    }
    reading::write_document(&tx, &document.collection, &document.id, &document.value)?;
    tx.commit().map_err(message)
}

#[tauri::command]
pub fn workspace_info(db: State<'_, Database>) -> CommandResult<Value> {
    let connection = db.lock()?;
    let check: String = connection.query_row("PRAGMA quick_check", [], |row| row.get(0)).map_err(message)?;
    let records: i64 = connection.query_row("SELECT COUNT(*) FROM practice_records", [], |row| row.get(0)).map_err(message)?;
    let documents: i64 = connection.query_row("SELECT COUNT(*) FROM workspace_documents", [], |row| row.get(0)).map_err(message)?;
    let version: u32 = connection.pragma_query_value(None, "user_version", |row| row.get(0)).map_err(message)?;
    Ok(serde_json::json!({ "database": "ietls4pass.db", "version": version, "check": check, "records": records, "documents": documents }))
}

#[tauri::command]
// pub fn reset_workspace(db: State<'_, Database>) -> CommandResult<()> {
// 2027-01-11：恢复默认题库时使用当前应用的用户资料根目录。
// pub fn reset_workspace(app: tauri::AppHandle, db: State<'_, Database>) -> CommandResult<()> {
// 2026-12-19：清空成功后绑定失败只返回警告，重试命令不触发清空。
pub fn reset_workspace(app: tauri::AppHandle, db: State<'_, Database>) -> CommandResult<Value> {
    let generation = reset_data(&db)?;
    let warning = bank::bind_default_library(&app, &db).err();
    Ok(serde_json::json!({ "generation": generation, "bindingError": warning }))
}

#[tauri::command]
pub fn retry_default_library(app: tauri::AppHandle, db: State<'_, Database>) -> CommandResult<()> {
    bank::bind_default_library(&app, &db)
}

fn reset_data(db: &Database) -> CommandResult<String> {
    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    transaction.execute("DELETE FROM practice_records", []).map_err(message)?;
    transaction.execute("DELETE FROM workspace_documents", []).map_err(message)?;
    // 2026-11-19：重置时清理读写权，已打开的旧练习页不能复活草稿。
    transaction.execute("DELETE FROM reading_draft_writers", []).map_err(message)?;
    // 2026-11-19：重置学习数据时一并撤销本机目录绑定。
    transaction.execute("DELETE FROM bank_folders", []).map_err(message)?;
    // 2026-11-23：清空本机路径覆盖，使资源重新取项目默认位置。
    transaction.execute("DELETE FROM resource_directories", []).map_err(message)?;
    // 2026-11-19：整库重置一并清理含有学习数据的本机回退点。
    transaction.execute("DELETE FROM workspace_backups", []).map_err(message)?;
    // 2026-11-21：重置本机设置时同时清除模型连接和对应的 API Key。
    transaction.execute("DELETE FROM ai_model_credentials", []).map_err(message)?;
    transaction.execute("DELETE FROM ai_model_connections", []).map_err(message)?;
    // 2026-12-10：将 AI 会话与文件夹纳入学习数据重置。
    backup::assistant::clear(&transaction)?;
    // 2026-12-10：重置明确清理分离保存的发音密钥。
    transaction.execute("DELETE FROM pronunciation_credentials", []).map_err(message)?;
    // 2026-12-19：清空范围不变，工作区代次和数据一并提交或回滚。
    let generation = advance_generation(&transaction)?;
    // 2026-11-23：重置后立即恢复默认题库的扫描入口。
    transaction.commit().map_err(message)?;
    drop(connection);
    // bank::bind_default_library(&db)
    // 2027-01-11：重置工作区沿用与启动相同的默认目录登记。
    // bank::bind_default_library(&app, &db)
    Ok(generation)
}
