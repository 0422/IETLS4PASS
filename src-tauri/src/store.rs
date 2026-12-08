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
// 2026-12-03：打字本地写入和备份共用数据检查。
mod typing;
// 2026-11-28：在隔离数据库验证阅读草稿命令和备份恢复。
#[cfg(test)]
mod tests;

type CommandResult<T> = Result<T, String>;

// 2026-11-19：数据库无法打开时保留桌面界面和诊断出口。
pub struct Database(Option<Mutex<Connection>>);

impl Database {
    pub fn open(directory: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        Self::open_with_teacher(directory, cfg!(feature = "ai-teacher"))
    }

    // 2026-11-28：候选迁移显式启用，旧版日常构建保持原生工作区版本。
    pub(crate) fn open_with_teacher(directory: &Path, teacher: bool) -> Result<Self, Box<dyn std::error::Error>> {
        fs::create_dir_all(directory)?;
        let mut connection = Connection::open(directory.join("ietls4pass.db"))?;
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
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
        migration.execute_batch(include_str!("../migrations/011_assistant.sql"))?;
        migration.commit()?;
        // 2026-11-19：应用初始化成功后提供正常 SQLite 连接。
        Ok(Self(Some(Mutex::new(connection))))
    }

    // 2026-11-19：用空连接表示启动时 SQLite 不可用。
    pub fn unavailable() -> Self { Self(None) }

    pub(crate) fn lock(&self) -> CommandResult<std::sync::MutexGuard<'_, Connection>> {
        // 2026-11-19：所有写操作在启动故障时返回明确错误。
        let connection = self.0.as_ref().ok_or_else(|| "数据库未能打开，请修复后重新启动应用".to_string())?;
        connection.lock().map_err(|_| "数据库暂时不可用".into())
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

fn collection(value: &str) -> CommandResult<()> {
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
fn valid_writing_submission(document: &Document) -> bool {
    let value = &document.value;
    value["id"].as_str() == Some(document.id.as_str())
        && matches!(value["task"].as_str(), Some("1" | "2"))
        && ["questionId", "title", "answer", "submittedAt"].into_iter()
            .all(|field| value[field].as_str().is_some_and(|text| !text.trim().is_empty()))
}

// 2026-12-01：写作草稿保留题源和累计用时，正文允许为空。
fn valid_writing_draft(document: &Document) -> bool {
    let value = &document.value;
    value["id"].as_str() == Some(document.id.as_str())
        && matches!(value["task"].as_str(), Some("1" | "2"))
        && ["questionId", "title", "bankId", "file", "updatedAt"].into_iter()
            .all(|field| value[field].as_str().is_some_and(|text| !text.trim().is_empty()))
        && value["answer"].is_string()
        && value["elapsedMs"].as_u64().is_some()
}

// 2026-12-01：AI 批改结果按提交标识保存，正文和来源字段必须完整。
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
        Listening | Reading => read_records(connection)?.into_iter()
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
    let mut query = connection.prepare(
        "SELECT collection, id, document_json FROM workspace_documents
         WHERE collection <> ?2 AND (?1 IS NULL OR collection = ?1) ORDER BY collection, id",
    ).map_err(message)?;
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
        if sources.is_none() && (matches!(document.collection.as_str(),
            "drafts" | "listening-drafts" | "annotations" | "review-plans" | "listening-highlights")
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
pub fn list_records(db: State<'_, Database>) -> CommandResult<Vec<Value>> {
    read_records(&*db.lock()?)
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
// 2026-11-27：练习记录在同一事务中删除所选成绩、口语会话和正式作文。
pub fn delete_records(
    db: State<'_, Database>, ids: Vec<String>, speaking_session_ids: Option<Vec<String>>, writing_submission_ids: Option<Vec<String>>,
) -> CommandResult<()> {
    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    for id in ids {
        key(&id)?;
        // 2026-11-19：已删除作答的回放批注和失去来源的复习计划一并清理。
        if let Some(record) = reading::stored_record(&transaction, &Value::String(id.clone()))? {
            reading::remove_replay_data(&transaction, &id)?;
            // 2026-11-27：删除听力成绩时同步清理这次回看的批注。
            if record["kind"] == "listening" {
                transaction.execute(
                    "DELETE FROM workspace_documents WHERE collection = 'listening-highlights' AND id = ?1",
                    params![format!("question:{id}")],
                ).map_err(message)?;
                // 2026-11-28：删除本次复盘标注，题库通用标注独立保留。
                transaction.execute(
                    "DELETE FROM workspace_documents WHERE collection='listening-highlights' AND id IN (?1,?2)",
                    params![format!("transcript-attempt:{id}"),format!("explanation-attempt:{id}")],
                ).map_err(message)?;
            }
        }
        transaction.execute("DELETE FROM practice_records WHERE id = ?1", [&id]).map_err(message)?;
    }
    for id in speaking_session_ids.unwrap_or_default() {
        speaking::delete_finished_session(&transaction, &id)?;
    }
    for id in writing_submission_ids.unwrap_or_default() {
        key(&id)?;
        transaction.execute("DELETE FROM workspace_documents WHERE collection = 'writing-submissions' AND id = ?1", [&id]).map_err(message)?;
    }
    transaction.commit().map_err(message)
}

#[tauri::command]
pub fn list_documents(db: State<'_, Database>, category: String) -> CommandResult<Vec<Document>> {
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
    Ok(documents)
}

#[tauri::command]
pub fn put_document(db: State<'_, Database>, mut document: Document, unless_record_id: Option<String>) -> CommandResult<()> {
    collection(&document.collection)?;
    key(&document.id)?;
    // 2026-11-28：单篇阅读草稿仅由专用命令写入，避免绕过写者和版本检查。
    if document.collection == "drafts" {
        return Err("阅读草稿需要通过专用练习接口保存。".into());
    }
    // 2026-11-28：旧归档及其草稿标记只能经受控的备份恢复入口处理。
    if (document.collection == "settings" && document.id.starts_with("legacy-import:"))
        || !legacy::retain_document(&mut document, &Default::default()) {
        return Err("已停用的练习资料不能直接保存。".into());
    }
    // 2026-11-23：只让题目关联和正文完整的作文进入正式记录。
    if document.collection == "writing-submissions" && !valid_writing_submission(&document) {
        return Err("作文提交记录格式无效".into());
    }
    // 2026-12-01：草稿和批改结果沿用同一套字段检查。
    if document.collection == "writing-drafts" && !valid_writing_draft(&document) {
        return Err("写作草稿格式无效".into());
    }
    if document.collection == "writing-analyses" && !valid_writing_analysis(&document) {
        return Err("写作批改记录格式无效".into());
    }
    // 2026-12-03：保存前核对写作高亮的锚点与出处。
    if document.collection == "writing-highlights" && !valid_writing_highlights(&document.value) {
        return Err("写作高亮格式无效".into());
    }
    // 2026-12-02：汇总报告必须带齐筛选范围、依据列表和报告正文。
    if document.collection == "writing-diagnoses" && !valid_writing_diagnosis(&document) {
        return Err("写作诊断报告格式无效".into());
    }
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
    key(&id)?;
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
pub fn reset_workspace(db: State<'_, Database>) -> CommandResult<()> {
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
    // 2026-11-23：重置后立即恢复默认题库的扫描入口。
    transaction.commit().map_err(message)?;
    drop(connection);
    bank::bind_default_library(&db)
}
