// 2026-11-19：扫描经本机选择的题库目录，使用稳定 ID 和受目录边界约束的资源读取。
use std::fs::{self, File};
// 2026-11-19：按文件清单和修改状态识别目录是否需要重新解析。
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OptionalExtension};
// use serde::Serialize;
// use tauri::{AppHandle, State};
// 2026-12-10：题库逻辑标识可随备份保存，并通过本机目录选择重新关联。
use serde::{Deserialize, Serialize};
// 2026-12-17：讲解保存写回题源时核对改动的字段。
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

// use super::{key, message, CommandResult, Database};
// 2026-12-10：旧备份也可从已有作答中推断待重连的题库标识。
use super::{key, message, CommandResult, Database, WorkspaceBackup};

const TEXT_LIMIT: u64 = 8 * 1024 * 1024;
const MEDIA_LIMIT: u64 = 96 * 1024 * 1024;
const INDEX_LIMIT: usize = 25_000;
// 2026-12-17：同一进程内的题目讲解保存依次执行，避免题源文件互相覆盖。
static WRITING_WRITES: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BankFolder {
    id: String,
    kind: String,
    title: String,
    root: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BankScan {
    folder: BankFolder,
    files: Vec<String>,
    skipped: usize,
    revision: String,
    // 2026-12-10：写作扫描返回各 JSON 的修订值，只重读变化的题目。
    file_revisions: std::collections::BTreeMap<String, String>,
}

fn folder_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<BankFolder> {
    Ok(BankFolder { id: row.get(0)?, kind: row.get(1)?, title: row.get(2)?, root: row.get(3)? })
}

// 2026-12-10：备份仅携带题库标识、科目和名称，目标机器独立选择实际路径。
#[derive(Clone, Deserialize, Serialize)]
pub struct BackupBankSource { id: String, kind: String, title: String }

// const RESTORE_SOURCE_PREFIX: &str = "restore-bank:";
// 2026-12-20：通用写入须与题库恢复共用保留键前缀。
pub(super) const RESTORE_SOURCE_PREFIX: &str = "restore-bank:";

pub(super) fn backup_sources(connection: &Connection) -> CommandResult<Vec<BackupBankSource>> {
    let mut query = connection.prepare("SELECT id, kind, title FROM bank_folders ORDER BY id").map_err(message)?;
    let rows = query.query_map([], |row| Ok(BackupBankSource { id: row.get(0)?, kind: row.get(1)?, title: row.get(2)? })).map_err(message)?;
    rows.collect::<rusqlite::Result<_>>().map_err(message)
}

pub(super) fn validate_backup_sources(sources: &[BackupBankSource]) -> CommandResult<()> {
    let mut ids = std::collections::HashSet::new();
    for source in sources {
        key(&source.id)?;
        // if !source.id.starts_with("folder-") || !SUBJECT_FOLDERS.iter().any(|(kind, _)| *kind == source.kind)
        // 2026-12-10：明确按字符串比较归档题库的科目。
        if !source.id.starts_with("folder-") || !SUBJECT_FOLDERS.iter().any(|(kind, _)| *kind == source.kind.as_str())
            || source.title.trim().is_empty() || !ids.insert(&source.id) {
            return Err("备份中的题库来源无效或重复。".into());
        }
    }
    Ok(())
}

// 2026-12-10：用旧档中明确的科目与题库编号恢复可重连项，未知题源保持原数据。
pub(super) fn legacy_backup_sources(backup: &WorkspaceBackup) -> Vec<BackupBankSource> {
    let mut sources = std::collections::BTreeMap::new();
    let mut add = |kind: &str, bank_id: &serde_json::Value| {
        if let Some(id) = bank_id.as_str().filter(|id| id.starts_with("folder-") && key(id).is_ok()) {
            sources.entry(id.to_owned()).or_insert_with(|| BackupBankSource {
                id: id.to_owned(), kind: kind.to_owned(), title: format!("历史题库 {}", id.chars().skip(7).take(8).collect::<String>()),
            });
        }
    };
    for record in &backup.records {
        if let Some(kind @ ("reading" | "listening")) = record["kind"].as_str() { add(kind, &record["bankId"]); }
    }
    for document in &backup.documents {
        match document.collection.as_str() {
            "drafts" | "review-plans" => add("reading", &document.value["bankId"]),
            "listening-drafts" => add("listening", &document.value["bankId"]),
            "writing-drafts" | "writing-submissions" => add("writing", &document.value["bankId"]),
            _ => {}
        }
    }
    sources.into_values().collect()
}

pub(super) fn remember_unbound_sources(connection: &Connection, sources: Vec<BackupBankSource>) -> CommandResult<()> {
    for source in sources {
        if lookup(connection, &source.id).is_ok() { continue; }
        let id = format!("{RESTORE_SOURCE_PREFIX}{}", source.id);
        super::reading::write_document(connection, "settings", &id, &serde_json::to_value(source).map_err(message)?)?;
    }
    Ok(())
}

#[tauri::command]
pub fn list_unbound_backup_banks(db: State<'_, Database>) -> CommandResult<Vec<BackupBankSource>> {
    let connection = db.lock()?;
    let mut query = connection.prepare("SELECT document_json FROM workspace_documents
        WHERE collection = 'settings' AND id LIKE 'restore-bank:%' ORDER BY id").map_err(message)?;
    let rows = query.query_map([], |row| row.get::<_, String>(0)).map_err(message)?;
    rows.map(|row| serde_json::from_str(&row.map_err(message)?).map_err(message)).collect()
}

#[tauri::command]
pub async fn reconnect_backup_bank(app: AppHandle, id: String) -> CommandResult<Option<BankFolder>> {
    key(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Database>();
        let entry_id = format!("{RESTORE_SOURCE_PREFIX}{id}");
        let entry = super::reading::document(&*db.lock()?, "settings", &entry_id)?.ok_or("未找到待重连的题库。")?;
        let source: BackupBankSource = serde_json::from_value(entry).map_err(message)?;
        validate_backup_sources(std::slice::from_ref(&source))?;
        if source.id != id { return Err("待重连题库的标识无效。".into()); }
        let Some(selected) = app.dialog().file().blocking_pick_folder() else { return Ok(None); };
        let root = fs::canonicalize(selected.into_path().map_err(message)?).map_err(message)?;
        if source.kind == "reading" {
            let scan = scan(BankFolder { id: id.clone(), kind: source.kind.clone(), title: source.title.clone(), root: root.to_string_lossy().into_owned() })?;
            // if !scan.files.iter().any(|file| file == "index.json" || file.ends_with("/index.json") || file.ends_with("manifest.js")) {
            //     return Err("请选择含阅读题库索引或清单的原题库目录。".into());
            // 2026-12-10：历史阅读题库也可能只包含原题 PDF。
            if !scan.files.iter().any(|file| file == "index.json" || file.ends_with("/index.json") || file.ends_with("manifest.js") || file.to_ascii_lowercase().ends_with(".pdf")) {
                return Err("请选择含阅读题库索引、清单或原题 PDF 的目录。".into());
            }
        } else { validate_subject_directory(&source.kind, &root)?; }
        let path = root.to_str().ok_or("目录名称无法保存。")?;
        let mut connection = db.lock()?;
        let tx = connection.transaction().map_err(message)?;
        if super::reading::document(&tx, "settings", &entry_id)?.is_none() { return Err("该题库已重连或工作区已变化。".into()); }
        tx.execute("INSERT INTO bank_folders (id, kind, root, root_key, title) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, source.kind, path, format!("restored:{id}"), source.title]).map_err(message)?;
        tx.execute("DELETE FROM workspace_documents WHERE collection = 'settings' AND id = ?1", [&entry_id]).map_err(message)?;
        let folder = lookup(&tx, &id)?;
        tx.commit().map_err(message)?;
        Ok(Some(folder))
    }).await.map_err(message)?
}

fn lookup(connection: &Connection, id: &str) -> CommandResult<BankFolder> {
    key(id)?;
    connection.query_row("SELECT id, kind, title, root FROM bank_folders WHERE id = ?1", [id], folder_row)
        .optional().map_err(message)?.ok_or_else(|| "题库目录尚未绑定，请重新选择本机目录。".into())
}

// 2026-11-23：登记系统资源目录，并复用该路径已有的题库编号。
fn register_folder(connection: &Connection, kind: &str, path: &Path) -> CommandResult<BankFolder> {
    let root = fs::canonicalize(path).map_err(message)?;
    let root = root.to_str().ok_or_else(|| "目录名称无法保存。".to_string())?;
    let root_key = if cfg!(windows) { root.to_lowercase() } else { root.to_owned() };
    let title = path.file_name().and_then(|name| name.to_str()).unwrap_or("本地题库");
    connection.execute(
        "INSERT INTO bank_folders(id, kind, root, root_key, title)
         VALUES ('folder-' || lower(hex(randomblob(16))), ?1, ?2, ?3, ?4)
         ON CONFLICT(kind, root_key) DO UPDATE SET root = excluded.root, title = excluded.title",
        params![kind, root, root_key, title],
    ).map_err(message)?;
    connection.query_row(
        "SELECT id, kind, title, root FROM bank_folders WHERE kind = ?1 AND root_key = ?2",
        params![kind, root_key], folder_row,
    ).map_err(message)
}

// 2026-11-21：统一识别开发工作区和安装后的程序旁数据目录。
const SUBJECT_FOLDERS: [(&str, &str); 4] = [("reading", "阅读"), ("listening", "听力"), ("speaking", "口语"), ("writing", "Writing")];

pub(super) fn program_directory() -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    let directory = Path::new(env!("CARGO_MANIFEST_DIR")).parent()?.to_path_buf();
    #[cfg(not(debug_assertions))]
    let directory = std::env::current_exe().ok()?.parent()?.to_path_buf();
    fs::canonicalize(directory).ok()
}

fn path_key(path: &Path) -> String {
    let value = path.to_string_lossy();
    if cfg!(windows) { value.to_lowercase() } else { value.into_owned() }
}

// pub fn bind_default_library(db: &Database) -> CommandResult<()> {
// 2027-01-11：自动登记与设置页使用同一个默认库，保留数据库中已有的题库绑定。
pub fn bind_default_library(app: &AppHandle, db: &Database) -> CommandResult<()> {
    let Some(base) = program_directory() else { return Ok(()); };
    // let Ok(data) = fs::canonicalize(base.join("library").join("banks")) else { return Ok(()); };
    // if !data.starts_with(&base) { return Ok(()); }
    // 2027-01-11：规范化用户资料根，再检查默认科目目录是否位于其中。
    let library = super::resources::library_directory(app)?;
    let Ok(data) = fs::canonicalize(library.join("banks")) else { return Ok(()); };
    let mut connection = db.lock()?;
    let tx = connection.transaction().map_err(message)?;
    for (kind, legacy) in SUBJECT_FOLDERS.into_iter().filter(|(kind, _)| *kind != "reading") {
        // 2026-11-23：手动指定过的科目目录已经绑定，启动时不补回默认目录。
        if super::resources::configured_directory(&tx, kind)?.is_some() { continue; }
        let Ok(path) = fs::canonicalize(data.join(kind)) else { continue; };
        if !path.starts_with(&data) || !path.is_dir() { continue; }
        // let previous_key = path_key(&base.join("IELTS资料").join(legacy));
        // 2027-01-11：旧版仍有资料的绑定在新版默认目录为空时继续可用。
        let mut previous = base.join("IELTS资料").join(legacy);
        if let Some(old) = super::resources::old_default_directory(kind) {
            if subject_id(&tx, kind, &old)?.is_some() { previous = old; }
            if subject_id(&tx, kind, &previous)?.is_some() && !fs::read_dir(&path).is_ok_and(|mut entries| entries.next().is_some()) {
                continue;
            }
        }
        let previous_key = path_key(&previous);
        let new_key = path_key(&path);
        let root = path.to_str().ok_or_else(|| "目录名称无法保存。".to_string())?;
        // 2026-11-21：换目录时沿用旧题库编号，使听力成绩、草稿和题目路径继续关联。
        let changed = tx.execute(
            "UPDATE bank_folders SET root = ?3, root_key = ?4
             WHERE kind = ?1 AND root_key = ?2
               AND NOT EXISTS (SELECT 1 FROM bank_folders WHERE kind = ?1 AND root_key = ?4)",
            params![kind, previous_key, root, new_key],
        ).map_err(message)?;
        if changed == 0 { register_folder(&tx, kind, &path)?; }
    }
    tx.commit().map_err(message)
}

// 2026-11-23：移动同一科目的目录时优先复用现有文件夹编号。
pub(super) fn set_subject_directory(connection: &Connection, kind: &str, previous: &Path, next: &Path) -> CommandResult<()> {
    // 2026-11-23：恢复默认时可先关联预期路径，目录放入后再扫描。
    let next = fs::canonicalize(next).unwrap_or_else(|_| next.to_path_buf());
    if subject_id(connection, kind, &next)?.is_some() { return Ok(()); }
    let previous = fs::canonicalize(previous).unwrap_or_else(|_| previous.to_path_buf());
    if let Some(id) = subject_id(connection, kind, &previous)? {
        let root = next.to_str().ok_or("目录名称无法保存。")?;
        let title = next.file_name().and_then(|name| name.to_str()).unwrap_or("本地题库");
        connection.execute(
            "UPDATE bank_folders SET root = ?2, root_key = ?3, title = ?4 WHERE id = ?1",
            params![id, root, path_key(&next), title],
        ).map_err(message)?;
        if kind == "listening" {
            connection.execute("DELETE FROM workspace_documents WHERE collection = 'listening' AND id = ?1", [&id]).map_err(message)?;
        }
    // 2026-11-23：只有存在且可扫描的目录才新增绑定；已有 ID 可以指向待提供的默认目录。
    } else if next.is_dir() {
        register_folder(connection, kind, &next)?;
    }
    Ok(())
}

// 2026-11-23：按生效目录匹配已有题库，避免切换路径时重复登记。
pub(super) fn subject_id(connection: &Connection, kind: &str, path: &Path) -> CommandResult<Option<String>> {
    connection.query_row("SELECT id FROM bank_folders WHERE kind = ?1 AND root_key = ?2",
        params![kind, path_key(path)], |row| row.get(0)).optional().map_err(message)
}

#[tauri::command]
pub fn list_bank_folders(db: State<'_, Database>) -> CommandResult<Vec<BankFolder>> {
    let connection = db.lock()?;
    let mut statement = connection.prepare("SELECT id, kind, title, root FROM bank_folders ORDER BY kind, title, id").map_err(message)?;
    let rows = statement.query_map([], folder_row).map_err(message)?;
    // 2026-11-21：停用已搬走的原默认题库目录，保留数据库中的题库编号以供旧记录使用。
    let mut folders = rows.collect::<Result<Vec<_>, _>>().map_err(message)?;
    // 2026-12-10：已重连的历史题库保留在列表中，即使系统还绑定了另一个当前题库目录。
    let mut historical = connection.prepare("SELECT id FROM bank_folders WHERE root_key LIKE 'restored:%'").map_err(message)?;
    let historical = historical.query_map([], |row| row.get::<_, String>(0)).map_err(message)?
        .collect::<rusqlite::Result<std::collections::HashSet<_>>>().map_err(message)?;
    // 2026-11-23：手动目录生效期间只扫描该科目选中的路径，历史题库编号继续保留。
    for kind in ["listening", "speaking", "writing"] {
        if let Some(root) = super::resources::configured_directory(&connection, kind)? {
            let active = path_key(&root);
            // folders.retain(|folder| folder.kind != kind || path_key(Path::new(&folder.root)) == active);
            // 2026-12-10：历史题库允许用原标识继续回看。
            folders.retain(|folder| folder.kind != kind || path_key(Path::new(&folder.root)) == active || historical.contains(&folder.id));
        }
    }
    if let Some(base) = program_directory() {
        let old_root = base.join("IELTS资料");
        folders.retain(|folder| {
            let path = Path::new(&folder.root);
            !SUBJECT_FOLDERS.iter().any(|(kind, old)| folder.kind == *kind && path_key(path) == path_key(&old_root.join(old))) || path.is_dir()
        });
    }
    Ok(folders)
}

fn relative_file(root: &Path, relative: &str) -> CommandResult<PathBuf> {
    let relative = Path::new(relative);
    if relative.as_os_str().is_empty() || !relative.components().all(|part| matches!(part, Component::Normal(_))) {
        return Err("题库资源路径不合法。".into());
    }
    let path = fs::canonicalize(root.join(relative)).map_err(|_| "本地资源不可用，请检查目录后刷新题库。".to_owned())?;
    if !path.starts_with(root) || !path.is_file() { return Err("资源不在已绑定的题库目录内。".into()); }
    Ok(path)
}

fn extension(path: &Path) -> String {
    path.extension().and_then(|ext| ext.to_str()).unwrap_or("").to_ascii_lowercase()
}

fn media_extension(ext: &str) -> bool {
    matches!(ext, "pdf" | "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "svg"
        | "mp3" | "m4a" | "wav" | "ogg" | "aac" | "flac" | "mp4")
}

fn text_extension(ext: &str) -> bool {
    matches!(ext, "htm" | "html" | "json" | "js")
}

fn scan(folder: BankFolder) -> CommandResult<BankScan> {
    let root = fs::canonicalize(&folder.root).map_err(|_| "已绑定目录不可用，请重新连接存储设备后刷新。".to_owned())?;
    let mut pending = vec![root.clone()];
    // 2026-11-19：目录扫描带文件属性校验，新增、删除或修改时更新版本。
    let mut entries = Vec::new();
    let mut skipped = 0;
    while let Some(directory) = pending.pop() {
        let children = match fs::read_dir(&directory) {
            Ok(children) => children,
            Err(error) if directory == root => return Err(message(error)),
            Err(_) => { skipped += 1; continue; }
        };
        for child in children {
            let Ok(child) = child else { skipped += 1; continue; };
            let name = child.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || matches!(name.as_str(), "node_modules" | "dist" | "target" | "developer") { continue; }
            let path = child.path();
            let Ok(canonical) = path.canonicalize() else { skipped += 1; continue; };
            if canonical != path || !canonical.starts_with(&root) { skipped += 1; continue; }
            let Ok(kind) = child.file_type() else { skipped += 1; continue; };
            if kind.is_dir() {
                pending.push(canonical);
            } else if kind.is_file() {
                let ext = extension(&path);
                if text_extension(&ext) || media_extension(&ext) {
                    let rel = path.strip_prefix(&root).map_err(message)?;
                    if let Some(name) = rel.to_str() {
                        let meta = child.metadata().ok();
                        entries.push((name.replace('\\', "/"), meta.as_ref().map(|item| item.len()), meta.and_then(|item| item.modified().ok())));
                    }
                }
            }
            if entries.len() > INDEX_LIMIT { return Err("此目录资源过多，请选择具体的题库子目录。".into()); }
        }
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    let mut hash = DefaultHasher::new();
    entries.hash(&mut hash);
    let revision = format!("{:016x}", hash.finish());
    // Ok(BankScan { folder, files: entries.into_iter().map(|entry| entry.0).collect(), skipped, revision })
    // 2026-12-10：仅给写作的 JSON 计算文件修订，缩小其他扫描的返回数据。
    let file_revisions = if folder.kind == "writing" {
        entries.iter().filter(|(path, length, modified)| path.to_ascii_lowercase().ends_with(".json") && length.is_some() && modified.is_some())
            .map(|entry| {
                let mut hash = DefaultHasher::new();
                entry.hash(&mut hash);
                (entry.0.clone(), format!("{:016x}", hash.finish()))
            }).collect()
    } else { Default::default() };
    Ok(BankScan { folder, files: entries.into_iter().map(|entry| entry.0).collect(), skipped, revision, file_revisions })
}

// 2026-11-23：保存路径前检查目录中至少有该科目扫描器可识别的资源。
pub(super) fn validate_subject_directory(kind: &str, root: &Path) -> CommandResult<()> {
    let folder = BankFolder { id: String::new(), kind: kind.into(), title: String::new(), root: root.to_string_lossy().into_owned() };
    let files = scan(folder)?.files;
    let valid = files.iter().any(|relative| {
        let file = relative.to_ascii_lowercase();
        match kind {
            // 2026-11-23：口语与写作至少有一份符合现有格式的题目。
            "speaking" => file.ends_with(".json") && super::resources::json_file(root, relative).is_ok_and(|data|
                data["format"] == "ietls4pass-speaking-v1" && data["topics"].as_array().is_some_and(|topics| !topics.is_empty())
                && data["part"].as_u64().is_some_and(|part| (1..=3).contains(&part))),
            "writing" => file.ends_with(".json") && file.split_once('/').is_some_and(|(task, _)| {
                let task = task.replace(' ', "");
                matches!(task.as_str(), "task1" | "task2") && super::resources::json_file(root, relative).is_ok_and(|data|
                    data["meta"]["task"].as_str().is_some_and(|value| value.replace(' ', "").eq_ignore_ascii_case(&task))
                    && (data["prompt"]["text"].as_str().is_some_and(|text| !text.trim().is_empty())
                        || data["prompt"]["blocks"].as_array().is_some_and(|blocks| !blocks.is_empty())))
            }),
            "listening" => match extension(Path::new(&file)).as_str() {
                "json" => file.contains("section") || super::resources::json_file(root, relative).is_ok_and(|data|
                    data["format"] == "ietls4pass-listening-v1"),
                "js" => file.ends_with("manifest.js") || file.ends_with("listening-index.compat.js"),
                "html" | "htm" | "pdf" | "mp3" | "m4a" | "wav" | "ogg" | "aac" | "flac" => true,
                _ => false,
            },
            _ => false,
        }
    });
    if valid { Ok(()) } else { Err("所选目录没有对应科目的可读题源。".into()) }
}

#[tauri::command]
pub async fn scan_bank_folder(db: State<'_, Database>, id: String) -> CommandResult<BankScan> {
    let folder = { let connection = db.lock()?; lookup(&connection, &id)? };
    tauri::async_runtime::spawn_blocking(move || scan(folder)).await.map_err(message)?
}

fn read_bytes(folder: BankFolder, relative: String, text: bool) -> CommandResult<Vec<u8>> {
    let root = fs::canonicalize(&folder.root).map_err(message)?;
    let path = relative_file(&root, &relative)?;
    let ext = extension(&path);
    let limit = if text && text_extension(&ext) { TEXT_LIMIT } else if !text && media_extension(&ext) { MEDIA_LIMIT }
        else { return Err("该资源类型当前不可读取。".into()); };
    let mut file = File::open(&path).map_err(message)?.take(limit + 1);
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(message)?;
    if bytes.len() as u64 > limit { return Err("单个资源超过读取上限。".into()); }
    Ok(bytes)
}

#[tauri::command]
pub async fn read_bank_text(db: State<'_, Database>, id: String, relative: String) -> CommandResult<String> {
    let folder = { let connection = db.lock()?; lookup(&connection, &id)? };
    let bytes = tauri::async_runtime::spawn_blocking(move || read_bytes(folder, relative, true)).await.map_err(message)??;
    String::from_utf8(bytes).map_err(|_| "题源需要使用 UTF-8 编码。".into())
}

// 2026-12-17：题目讲解写回已绑定的写作题源，只接受讲解字段发生变化。
#[tauri::command]
pub fn save_writing_explanation(
    db: State<'_, Database>, id: String, relative: String, document: String,
    // 2026-12-19：要求编辑开始时的完整题源指纹，不能用保存时读到的版本代替。
    expected_revision: String,
) -> CommandResult<()> {
    let _lock = WRITING_WRITES.lock().map_err(|_| "写作题库暂不可用。".to_string())?;
    let folder = { let connection = db.lock()?; lookup(&connection, &id)? };
    if folder.kind != "writing" { return Err("只能保存写作题库中的讲解。".into()); }
    if document.len() as u64 > TEXT_LIMIT { return Err("写作题源超过保存上限。".into()); }
    let root = fs::canonicalize(&folder.root).map_err(message)?;
    let path = relative_file(&root, &relative)?;
    if extension(&path) != "json" { return Err("写作讲解只能保存在题目 JSON 中。".into()); }
    // 2026-12-19：在同一写锁内核对原件、写临时文件并发布，失败时不再直接写原件。
    let directory = path.parent().ok_or("找不到写作题源所在目录。")?;
    write_writing_document(directory, &path, document, &expected_revision)
}

// 2026-12-19：只允许修改同一版本的讲解，原件决定是否保留一个 UTF-8 BOM。
fn write_writing_document(directory: &Path, path: &Path, document: String, expected_revision: &str) -> CommandResult<()> {
    const CONFLICT: &str = "题源已在其他位置修改，未覆盖原文件。请先复制草稿，再重新加载。";
    // let original = fs::read_to_string(&path).map_err(message)?;
    let original = fs::read_to_string(path).map_err(message)?;
    if super::notes::revision(&original) != expected_revision { return Err(CONFLICT.into()); }
    if original.starts_with("\u{feff}\u{feff}") {
        return Err("题源含重复的 UTF-8 BOM，已停止写入。请先备份并检查原文件。".into());
    }
    let before: Value = serde_json::from_str(original.strip_prefix('\u{feff}').unwrap_or(&original))
        .map_err(|_| "写作题源不是有效的 JSON。".to_owned())?;
    // let after: Value = serde_json::from_str(document.strip_prefix('\u{feff}').unwrap_or(&document))
    // 2026-12-19：前端只提交 JSON 正文，拒绝携带前缀的来件。
    let after: Value = serde_json::from_str(&document)
        .map_err(|error| format!("写作讲解内容无效：{error}"))?;
    let text = after.get("explanation").and_then(Value::as_str)
        .ok_or("题目讲解正文必须是 Markdown 文本。")?;
    // let mut expected = before.clone();
    // 2026-12-19：直接复用已解析的原始对象校验非讲解字段。
    let mut expected = before;
    expected.as_object_mut().ok_or("写作题源格式无效。")?
        .insert("explanation".to_owned(), Value::String(text.to_owned()));
    // if expected != after { return Err("写作题源已在外部修改，请刷新后重新保存。".into()); }
    // 2026-12-19：原件版本已核对，区分非目标字段变动与版本冲突。
    if expected != after { return Err("保存内容改变了讲解以外的题源字段，未写入文件。".into()); }
    let mut content = document;
    if original.starts_with('\u{feff}') { content.insert(0, '\u{feff}'); }
    // 2026-12-19：按最终字节数限制，刷盘后回读并在替换前复核原件，任何失败仅清理临时文件。
    if content.len() as u64 > TEXT_LIMIT { return Err("写作题源超过保存上限。".into()); }
    super::notes::write_markdown_with(directory, path, &content, |temporary, target| {
        let saved = fs::read_to_string(temporary)?;
        if saved != content { return Err(std::io::Error::other("写作题源临时文件校验失败。")); }
        serde_json::from_str::<Value>(saved.strip_prefix('\u{feff}').unwrap_or(&saved))?;
        if fs::read(target)? != original.as_bytes() { return Err(std::io::Error::other(CONFLICT)); }
        fs::rename(temporary, target)
    })
}

// 2026-12-19：让临时文件路径不可写，但原文件仍可直接写，防止恢复截断回退。
#[test]
fn writing_temp_creation_failure_keeps_original() {
    let path = std::env::temp_dir().join(format!("writing-{}.json", uuid::Uuid::new_v4()));
    let original = r#"{"explanation":"原讲解"}"#;
    fs::write(&path, original).unwrap();
    // 普通文件不能充当临时目录。
    let result = write_writing_document(&path, &path, r#"{"explanation":"新讲解"}"#.into(), &super::notes::revision(original));
    assert!(result.is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
    fs::remove_file(path).unwrap();
}

// 2026-11-28：教师证据从已绑定的听力目录读取，沿用原资源边界与大小限制。
pub(crate) fn teacher_listening_bytes(db: &Database, id: &str, relative: &str, text: bool) -> CommandResult<Vec<u8>> {
    let folder = { let connection = db.lock()?; lookup(&connection, id)? };
    if folder.kind != "listening" { return Err("TEACHER_SOURCE_MISMATCH".into()); }
    read_bytes(folder, relative.to_owned(), text)
}

// 2026-12-10：评分只从已绑定的写作题库读取图像，复用资源路径的校验。
pub(crate) fn writing_chart_bytes(db: &Database, id: &str, relative: &str, limit: u64) -> CommandResult<Vec<u8>> {
    let folder = { let connection = db.lock()?; lookup(&connection, id)? };
    if folder.kind != "writing" { return Err("题图必须来自已绑定的写作题库。".into()); }
    let root = fs::canonicalize(&folder.root).map_err(message)?;
    let path = relative_file(&root, relative)?;
    if !matches!(extension(&path).as_str(), "png" | "jpg" | "jpeg" | "webp" | "gif") {
        return Err("批改支持 PNG、JPEG、WebP 或静态 GIF 题图。".into());
    }
    let mut bytes = Vec::new();
    File::open(path).map_err(message)?.take(limit + 1).read_to_end(&mut bytes).map_err(message)?;
    if bytes.len() as u64 > limit { return Err("本题图像超过批改可上传大小。".into()); }
    Ok(bytes)
}

#[tauri::command]
pub async fn read_bank_media(db: State<'_, Database>, id: String, relative: String) -> CommandResult<tauri::ipc::Response> {
    let folder = { let connection = db.lock()?; lookup(&connection, &id)? };
    let bytes = tauri::async_runtime::spawn_blocking(move || read_bytes(folder, relative, false)).await.map_err(message)??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn open_bank_pdf(app: AppHandle, db: State<'_, Database>, id: String, relative: String) -> CommandResult<()> {
    let folder = { let connection = db.lock()?; lookup(&connection, &id)? };
    let root = fs::canonicalize(&folder.root).map_err(message)?;
    let path = relative_file(&root, &relative)?;
    if extension(&path) != "pdf" { return Err("请选择已绑定目录内的 PDF。".into()); }
    // 2026-11-19：文件边界校验后，以 Windows 默认查看器可识别的普通路径打开。
    let name = path.to_string_lossy();
    let opener_path = if let Some(network) = name.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{network}")
    } else { name.strip_prefix(r"\\?\").unwrap_or(name.as_ref()).to_owned() };
    app.opener().open_path(opener_path, None::<&str>).map_err(message)
}
