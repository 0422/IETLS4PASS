// 2026-11-23：管理本机资源路径，所有桌面读取都按当前生效目录定位相对文件。
use std::{fs, io::Read, path::{Component, Path, PathBuf}};

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::Value;
// 2026-11-23：工作线程通过应用句柄获取数据库。
// use tauri::{http::{Method, Request, Response, StatusCode}, AppHandle, Manager};
// 2027-01-11：Kokoro 和 Pronunciada 共用第三方资源根目录解析。
use tauri::{http::{Method, Request, Response, StatusCode}, AppHandle, Manager, Runtime};
use tauri_plugin_dialog::DialogExt;

use super::{bank, message, CommandResult, Database};

// const KINDS: [&str; 9] = ["reading", "listening", "speaking", "writing", "vocabulary", "answer-words", "notes", "prompts", "kokoro"];
// 2026-12-11：在系统设置中独立选择泛听素材目录。
// const KINDS: [&str; 10] = ["reading", "listening", "speaking", "writing", "vocabulary", "answer-words", "notes", "prompts", "kokoro", super::extensive_listening::KIND];
// 2027-01-11：音频独立绑定继续使用现有 SQLite 资源目录表。
const KINDS: [&str; 12] = ["reading", "listening", "speaking", "writing", "vocabulary", "answer-words", "notes", "prompts", "kokoro", super::extensive_listening::KIND,
    "listening-audio", "answer-words-audio"];
const WORD_FILES: [&str; 4] = ["ielts_core.json", "ielts_538.json", "awl.json", "ecdict.json"];
const MODEL_FILES: [&str; 6] = [
    "config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx",
    "voices/bf_emma.bin", "voices/bm_george.bin",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceDirectory {
    kind: String,
    path: String,
    default_path: String,
    overridden: bool,
    available: bool,
    bundled: bool,
}

fn validate_kind(kind: &str) -> CommandResult<()> {
    if KINDS.contains(&kind) { Ok(()) } else { Err("未知的资源类型。".into()) }
}

/* pub(super) fn default_directory(_app: &AppHandle, kind: &str) -> CommandResult<PathBuf> {
    #[cfg(not(debug_assertions))]
    if matches!(kind, "notes" | "prompts") {
        return Ok(_app.path().app_data_dir().map_err(message)?.join("library").join("banks").join(kind));
    }
    let base = bank::program_directory().ok_or("找不到程序目录。")?;
    // 2026-12-11：体积较大的泛听音视频默认从程序旁的独立素材目录读取。
    if kind == super::extensive_listening::KIND {
        return Ok(base.join("library").join("media").join("泛听素材"));
    }
    // 2026-12-11：运行题库统一放在项目 library/banks 下，media 与 archive 同属 library。
    let data = base.join("library").join("banks");
    Ok(if kind == "kokoro" { data.join("models").join("kokoro") } else { data.join(kind) })
} */

/* pub(super) fn library_directory(app: &AppHandle) -> CommandResult<PathBuf> {
    let base = if cfg!(debug_assertions) {
        bank::program_directory().ok_or("找不到项目目录。")?
    } else {
        app.path().app_data_dir().map_err(message)?
    };
    Ok(base.join("library"))
} */
// 2027-01-11：学习资料与第三方组件共用项目或应用数据根，分别存放。
fn resource_home<R: Runtime>(app: &AppHandle<R>) -> CommandResult<PathBuf> {
    if cfg!(debug_assertions) {
        bank::program_directory().ok_or_else(|| "找不到项目目录。".into())
    } else {
        app.path().app_data_dir().map_err(message)
    }
}

pub(super) fn library_directory(app: &AppHandle) -> CommandResult<PathBuf> {
    Ok(resource_home(app)?.join("library"))
}

pub(super) fn third_party_directory<R: Runtime>(app: &AppHandle<R>) -> CommandResult<PathBuf> {
    Ok(resource_home(app)?.join("third_party"))
}

fn resource_directory(library: &Path, kind: &str) -> PathBuf {
    match kind {
        super::extensive_listening::KIND => library.join("media").join("泛听素材"),
        "listening-audio" => library.join("media").join("listening"),
        "answer-words-audio" => library.join("media").join("answer-words"),
        // "kokoro" => library.join("banks").join("models").join("kokoro"),
        _ => library.join("banks").join(kind),
    }
}

pub(super) fn default_directory(app: &AppHandle, kind: &str) -> CommandResult<PathBuf> {
    // 2027-01-11：Kokoro 默认从 third_party 取用，学习资料仍位于 library。
    if kind == "kokoro" { return Ok(third_party_directory(app)?.join("kokoro")); }
    // 2027-01-11：可编辑的用户文档独立于只读题库与系统默认 Prompt。
    if matches!(kind, "notes" | "prompts") { return Ok(resource_home(app)?.join("user_data").join(kind)); }
    Ok(resource_directory(&library_directory(app)?, kind))
}

pub(super) fn old_default_directory(kind: &str) -> Option<PathBuf> {
    (!cfg!(debug_assertions)).then(|| bank::program_directory().map(|base| resource_directory(&base.join("library"), kind))).flatten()
}

pub fn prepare_default_directories(app: &AppHandle) -> CommandResult<()> {
    let library = library_directory(app)?;
    fs::create_dir_all(library.join("archive")).map_err(message)?;
    let mut failure = None;
    for kind in KINDS {
        // if let Err(error) = fs::create_dir_all(resource_directory(&library, kind)) {
        // 2027-01-11：按统一的生效默认规则创建目录，避免重建旧的模型路径。
        if let Err(error) = default_directory(app, kind).and_then(|path| fs::create_dir_all(path).map_err(message)) {
            failure.get_or_insert_with(|| format!("{kind}：{error}"));
        }
    }
    failure.map_or(Ok(()), Err)
}

pub(super) fn configured_directory(connection: &Connection, kind: &str) -> CommandResult<Option<PathBuf>> {
    let root: Option<String> = connection.query_row(
        "SELECT root FROM resource_directories WHERE kind = ?1", [kind], |row| row.get(0),
    ).optional().map_err(message)?;
    Ok(root.map(PathBuf::from))
}

pub(super) fn override_directory(app: &AppHandle, kind: &str) -> CommandResult<Option<PathBuf>> {
    // 2026-11-23：窗口初始化时发起的只读请求也可使用默认资源。
    let Some(db) = app.try_state::<Database>() else { return Ok(None); };
    // 2026-11-23：通过 Tauri State 的公开入口取到实际数据库对象。
    if db.inner().0.is_none() { return Ok(None); }
    // 2026-11-23：显式绑定锁守卫，使它先于持有数据库引用的 Tauri State 释放。
    let connection = db.lock()?;
    // configured_directory(&connection, kind)
    // 2027-01-11：沿用明确的历史目录迁移映射，保留 SQLite 中的原始用户绑定。
    Ok(configured_directory(&connection, kind)?.map(|path| relocated_binding(kind, &path).unwrap_or(path)))
}

// 2027-01-11：只有已核验的旧目录后缀缺失或移空时才尝试同根新目录。
fn relocated_binding(kind: &str, path: &Path) -> Option<PathBuf> {
    let (old, new) = match kind {
        "notes" => (&["library", "banks", "notes"][..], "user_data/notes"),
        "prompts" => (&["library", "banks", "prompts"][..], "user_data/prompts"),
        "answer-words-audio" => (&["library", "banks", "answer-words", "audio"][..], "library/media/answer-words"),
        _ => return None,
    };
    if !path.is_absolute() { return None; }
    match fs::symlink_metadata(path) {
        Ok(meta) if kind == "answer-words-audio" && meta.is_dir() && canonical_root(path, true).is_ok()
            && fs::read_dir(path).is_ok_and(|mut entries| entries.next().is_none()) => {},
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
        _ => return None,
    }
    let target = checked_sibling(path, old, new)?;
    has_resource_entries(&target).then_some(target)
}

// 2027-01-11：规范化同根目标，并拒绝把已知迁移别名解析到符号链接外部。
fn checked_sibling(path: &Path, old: &[&str], new: &str) -> Option<PathBuf> {
    if !path.is_absolute() { return None; }
    let mut home = path;
    for part in old.iter().rev() {
        let name = home.file_name()?.to_str()?;
        if name != *part && !(cfg!(windows) && name.eq_ignore_ascii_case(part)) { return None; }
        home = home.parent()?;
    }
    let home = fs::canonicalize(home).ok()?;
    canonical_root(&home.join(new), true).ok()
}

fn moved_listening_audio(root: &Path, relative: &str) -> Option<PathBuf> {
    if let Some(moved) = checked_sibling(root, &["library", "banks", "listening"], "library/media/listening") {
        return enclosed_file(&moved, relative).ok();
    }
    const EXPORT: &str = "剑雅听力导出";
    let moved = checked_sibling(root, &["library", "banks", "listening", EXPORT], "library/media/listening/剑雅听力导出")?;
    let relative = relative.strip_prefix("剑雅听力导出/").unwrap_or(relative);
    enclosed_file(&moved, relative).ok()
}

fn has_resource_entries(path: &Path) -> bool {
    fs::read_dir(path).is_ok_and(|mut entries| entries.next().is_some())
}

// 2027-01-11：默认旧 Markdown 目录有数据时继续在同一位置读写，避免新目录播种覆盖用户视图。
fn select_markdown_location(home: PathBuf, legacy_home: Option<PathBuf>, kind: &str) -> (PathBuf, PathBuf) {
    let relative = Path::new("user_data").join(kind);
    if !has_resource_entries(&home.join(&relative)) {
        let legacy = Path::new("library").join("banks").join(kind);
        if has_resource_entries(&home.join(&legacy)) { return (home, legacy); }
        if let Some(old) = legacy_home.filter(|base| has_resource_entries(&base.join(&legacy))) { return (old, legacy); }
    }
    (home, relative)
}

pub(super) fn markdown_location(app: &AppHandle, kind: &str) -> CommandResult<(PathBuf, PathBuf)> {
    let legacy_home = if cfg!(debug_assertions) { None } else { bank::program_directory() };
    Ok(select_markdown_location(resource_home(app)?, legacy_home, kind))
}

// fn desktop_path(path: &Path) -> String {
// 2026-12-11：泛听删除弹窗复用资源目录的可读路径格式。
pub(super) fn desktop_path(path: &Path) -> String {
    let value = path.to_string_lossy();
    if let Some(share) = value.strip_prefix(r"\\?\UNC\") { return format!(r"\\{share}"); }
    value.strip_prefix(r"\\?\").unwrap_or(&value).to_string()
}

fn directory_info(app: &AppHandle, connection: &Connection, kind: &str) -> CommandResult<ResourceDirectory> {
    let default = default_directory(app, kind)?;
    let custom = configured_directory(connection, kind)?;
    // let root = custom.as_deref().unwrap_or(&default);
    // let available = root.is_dir();
    // 2027-01-11：设置和播放器共用 Kokoro 的旧路径兼容规则。
    let (root, available) = if kind == "kokoro" {
        let root = kokoro_directory(app, &default, custom.as_deref())?;
        let available = complete_kokoro(&root);
        (root, available)
    // 2027-01-11：设置显示与实际读写使用相同的文档迁移和默认位置。
    } else if let Some(custom) = custom.as_ref() {
        let root = relocated_binding(kind, custom).unwrap_or_else(|| custom.clone());
        let available = root.is_dir() && canonical_root(&root, true).is_ok();
        (root, available)
    } else if matches!(kind, "notes" | "prompts") {
        let (home, relative) = markdown_location(app, kind)?;
        let root = home.join(relative);
        let available = root.is_dir();
        (root, available)
    } else {
        let root = custom.as_deref().unwrap_or(&default);
        (root.to_path_buf(), root.is_dir())
    };
    // let bundled = !cfg!(debug_assertions) && custom.is_none() && !available && matches!(kind, "reading" | "vocabulary" | "kokoro");
    // 2027-01-11：新建的空资源目录不表示已有本地题目，也不表示模型内置。
    let bundled = !cfg!(debug_assertions) && custom.is_none() && bundle_marker(kind).is_some_and(|marker| {
        // !root.join(marker).is_file() && app.asset_resolver().get(format!("data/{kind}/{marker}")).is_some()
        // 2026-12-20：设置页与实际读取都只认可资源表中存在的文件。
        !root.join(marker).is_file() && bundled_path(app.asset_resolver().iter(), kind, marker).is_some()
    });
    Ok(ResourceDirectory {
        kind: kind.into(), path: desktop_path(&root), default_path: desktop_path(&default),
        overridden: custom.is_some(), available, bundled,
    })
}

#[tauri::command]
// 2026-11-23：检查外置目录状态时在工作线程访问文件系统。
pub async fn list_resource_directories(app: AppHandle) -> CommandResult<Vec<ResourceDirectory>> {
    tauri::async_runtime::spawn_blocking(move || {
        let db = app.state::<Database>();
        let connection = db.lock()?;
        KINDS.into_iter().map(|kind| directory_info(&app, &connection, kind)).collect()
    }).await.map_err(message)?
}

// fn enclosed_file(root: &Path, relative: &str) -> CommandResult<PathBuf> {
// 2026-12-11：泛听媒体与其他资源共用目录边界校验。
pub(super) fn enclosed_file(root: &Path, relative: &str) -> CommandResult<PathBuf> {
    let relative_path = Path::new(relative);
    if relative.is_empty() || relative.contains(['\\', ':']) || !relative_path.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err("资源路径不合法。".into());
    }
    let path = fs::canonicalize(root.join(relative_path)).map_err(message)?;
    if !path.starts_with(root) || !path.is_file() { return Err("文件不在当前资源目录内。".into()); }
    Ok(path)
}

fn read_file(root: &Path, relative: &str, limit: u64) -> CommandResult<Vec<u8>> {
    let file = fs::File::open(enclosed_file(root, relative)?).map_err(message)?;
    if file.metadata().map_err(message)?.len() > limit { return Err("资源文件超过读取上限。".into()); }
    let mut bytes = Vec::new();
    file.take(limit + 1).read_to_end(&mut bytes).map_err(message)?;
    if bytes.len() as u64 > limit { return Err("资源文件超过读取上限。".into()); }
    Ok(bytes)
}

// 2026-11-23：目录确认和静态资源统一按 UTF-8 JSON 校验。
pub(super) fn json_file(root: &Path, relative: &str) -> CommandResult<Value> {
    let bytes = read_file(root, relative, 32 * 1024 * 1024)?;
    serde_json::from_slice(bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes)).map_err(message)
}

fn validate_directory(kind: &str, root: &Path) -> CommandResult<()> {
    if !root.is_dir() { return Err("请选择一个资源目录。".into()); }
    match kind {
        "reading" => {
            let index = json_file(root, "index.json")?;
            if index["schemaVersion"] != "IETLS4PASSBankV1" {
                return Err("阅读目录需要 IETLS4PASSBankV1 格式的索引。".into());
            }
            let entries = index["entries"].as_array().filter(|items| !items.is_empty()).ok_or("阅读目录需要包含有效的 index.json。")?;
            for entry in entries {
                let id = entry["examId"].as_str().filter(|id| !id.is_empty() && !id.contains(['/', '\\', ':']))
                    .ok_or("阅读索引有无效的篇目编号。")?;
                enclosed_file(root, &format!("reading/{id}.json")).map_err(|_| format!("缺少索引中的阅读题目 {id}。"))?;
            }
        }
        "listening" | "speaking" | "writing" => bank::validate_subject_directory(kind, root)?,
        "vocabulary" => {
            for name in WORD_FILES {
                let data = json_file(root, name).map_err(|error| format!("{name} · {error}"))?;
                let valid = match name {
                    "ielts_538.json" => data["words"].is_array() && data["notes"].is_object(),
                    "ecdict.json" => data["entries"].is_object(),
                    _ => data.is_array(),
                };
                if !valid { return Err(format!("{name} 的词表结构无效。")); }
            }
        }
        // 2026-12-01：9988 答案词目录用 index.json 标识，音频与单元文件按需读取。
        "answer-words" => {
            let index = json_file(root, "index.json")?;
            if index["format"] != "ietls4pass-answer-words-v1" {
                return Err("9988 答案词目录需要 ietls4pass-answer-words-v1 格式的 index.json。".into());
            }
        }
        "kokoro" => {
            for name in MODEL_FILES {
                let file = enclosed_file(root, name).map_err(|_| format!("Kokoro 目录缺少 {name}。"))?;
                let length = fs::metadata(file).map_err(message)?.len();
                if length == 0 || (name.starts_with("voices/") && length != 522_240) {
                    return Err(format!("Kokoro 文件 {name} 的大小无效。"));
                }
            }
            if json_file(root, "config.json")?["model_type"] != "style_text_to_speech_2" {
                return Err("Kokoro 模型配置与当前推理接口不匹配。".into());
            }
        }
        _ => {}
    }
    Ok(())
}

fn change_directory(app: &AppHandle, kind: &str, custom: Option<PathBuf>) -> CommandResult<ResourceDirectory> {
    // 2026-12-20：只在切换泛听根时与卡片操作串行，按相同顺序先取卡片锁再取数据库锁。
    let _cards = if kind == super::extensive_listening::KIND {
        Some(super::extensive_listening::CARD_LOCK.lock().map_err(|_| "泛听卡片暂不可用。")?)
    } else { None };
    let db = app.state::<Database>();
    let mut connection = db.lock()?;
    let transaction = connection.transaction().map_err(message)?;
    let default = default_directory(app, kind)?;
    let previous = configured_directory(&transaction, kind)?.unwrap_or_else(|| default.clone());
    let next = custom.as_deref().unwrap_or(&default);
    // 2026-11-23：默认题库文件尚未放好时也能清除手动路径。
    if matches!(kind, "listening" | "speaking" | "writing") {
        bank::set_subject_directory(&transaction, kind, &previous, next)?;
    }
    if let Some(root) = &custom {
        let root = root.to_str().ok_or("目录名称无法保存。")?;
        transaction.execute(
            "INSERT INTO resource_directories(kind, root) VALUES (?1, ?2)
             ON CONFLICT(kind) DO UPDATE SET root = excluded.root", params![kind, root],
        ).map_err(message)?;
    } else {
        transaction.execute("DELETE FROM resource_directories WHERE kind = ?1", [kind]).map_err(message)?;
    }
    let result = directory_info(app, &transaction, kind)?;
    transaction.commit().map_err(message)?;
    // 2026-12-21：同一路径重新绑定也要使正在核验的旧任务和两类缓存失效。
    if kind == super::extensive_listening::KIND {
        app.state::<super::extensive_listening::transcript::Access>().invalidate();
    }
    Ok(result)
}

#[tauri::command]
pub async fn choose_resource_directory(app: AppHandle, kind: String) -> CommandResult<Option<ResourceDirectory>> {
    validate_kind(&kind)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = app.dialog().file().blocking_pick_folder() else { return Ok(None); };
        let root = fs::canonicalize(selected.into_path().map_err(message)?).map_err(message)?;
        validate_directory(&kind, &root)?;
        // 2026-11-23：直接选择默认路径时与恢复默认采用相同的配置。
        let is_default = fs::canonicalize(default_directory(&app, &kind)?).ok().as_ref() == Some(&root);
        change_directory(&app, &kind, (!is_default).then_some(root)).map(Some)
    }).await.map_err(message)?
}

#[tauri::command]
pub async fn reset_resource_directory(app: AppHandle, kind: String) -> CommandResult<ResourceDirectory> {
    validate_kind(&kind)?;
    tauri::async_runtime::spawn_blocking(move || change_directory(&app, &kind, None)).await.map_err(message)?
}

// 2026-11-23：只通过只读协议提供题库格式、词表和模型文件，绝对路径只在本机管理端使用。
fn decode_path(path: &str) -> Option<String> {
    let mut decoded = Vec::with_capacity(path.len());
    let mut bytes = path.bytes();
    while let Some(byte) = bytes.next() {
        if byte == b'%' {
            let high = (bytes.next()? as char).to_digit(16)?;
            let low = (bytes.next()? as char).to_digit(16)?;
            decoded.push((high * 16 + low) as u8);
        } else {
            decoded.push(byte);
        }
    }
    String::from_utf8(decoded).ok()
}

fn asset_type(kind: &str, relative: &str) -> Option<&'static str> {
    match kind {
        "vocabulary" if WORD_FILES.contains(&relative) => Some("application/json"),
        "kokoro" if MODEL_FILES.contains(&relative) => Some(if relative.ends_with(".json") {
            "application/json"
        } else { "application/octet-stream" }),
        "reading" if relative == "index.json" || (relative.starts_with("reading/") && relative.ends_with(".json")) => Some("application/json"),
        "reading" if relative.starts_with("media/") => match Path::new(relative).extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "png" => Some("image/png"),
            "jpg" | "jpeg" => Some("image/jpeg"),
            "webp" => Some("image/webp"),
            "avif" => Some("image/avif"),
            "gif" => Some("image/gif"),
            "svg" => Some("image/svg+xml"),
            _ => None,
        },
        // 2026-12-01：9988 答案词按扩展名放行清单、单元和音频文件。
        "answer-words" => match Path::new(relative).extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "json" => Some("application/json"),
            "mp3" => Some("audio/mpeg"),
            "m4a" => Some("audio/mp4"),
            "wav" => Some("audio/wav"),
            _ => None,
        },
        _ => None,
    }
}

// 2027-01-11：仅阅读和词表可以从前端内置资源回退，阅读索引及其篇目使用同一来源。
fn bundle_marker(kind: &str) -> Option<&'static str> {
    match kind { "reading" => Some("index.json"), "vocabulary" => Some("ielts_core.json"), _ => None }
}

// 2026-12-20：Tauri 的 get 会将不存在的路由回退到 index.html，先精确核对内置资源路径。
fn bundled_path(mut assets: Box<tauri::utils::assets::AssetsIter<'_>>, kind: &str, relative: &str) -> Option<String> {
    let path = format!("/data/{kind}/{relative}");
    assets.any(|(key, _)| key == path).then_some(path)
}

// 2026-12-20：仅总览按需读取的三个文件允许缺省，读取失败仍需区别于未提供资料。
fn overview_file(kind: &str, relative: &str) -> bool {
    matches!((kind, relative), ("reading", "index.json") | ("answer-words", "index.json" | "summary.json"))
}

// 2027-01-11：已选择的目录若被替换为链接或移动，拒绝沿用旧的授权路径。
fn canonical_root(root: &Path, custom: bool) -> CommandResult<PathBuf> {
    let canonical = fs::canonicalize(root).map_err(message)?;
    if custom && canonical != root { return Err("已选择的资源目录已变化。".into()); }
    Ok(canonical)
}

// 2027-01-11：旧绑定只在原目录已移走、且对应的新目录完整时跟随改名，不写入数据库。
fn relocated_kokoro(path: &Path) -> Option<PathBuf> {
    // 2027-01-11：与用户文档和外置音频使用相同的同根校验。
    let target = checked_sibling(path, &["library", "banks", "models", "kokoro"], "third_party/kokoro")?;
    complete_kokoro(&target).then_some(target)
}

fn complete_kokoro(root: &Path) -> bool {
    MODEL_FILES.iter().all(|file| root.join(file).is_file())
}

fn select_kokoro_directory(default: &Path, custom: Option<&Path>, legacy: impl IntoIterator<Item = PathBuf>) -> PathBuf {
    if let Some(custom) = custom {
        if !custom.exists() {
            if let Some(target) = relocated_kokoro(custom) { return target; }
        }
        return custom.to_path_buf();
    }
    if complete_kokoro(default) { return default.to_path_buf(); }
    legacy.into_iter().find(|root| complete_kokoro(root)).unwrap_or_else(|| default.to_path_buf())
}

fn kokoro_directory(app: &AppHandle, default: &Path, custom: Option<&Path>) -> CommandResult<PathBuf> {
    let old_relative = Path::new("library/banks/models/kokoro");
    let local_legacy = resource_home(app)?.join(old_relative);
    let program_legacy = if cfg!(debug_assertions) { None } else { bank::program_directory().map(|base| base.join(old_relative)) };
    Ok(select_kokoro_directory(default, custom, std::iter::once(local_legacy).chain(program_legacy)))
}

// fn asset_bytes(app: &AppHandle, kind: &str, relative: &str) -> CommandResult<Vec<u8>> {
// 2026-12-20：None 表示未提供可选文件，保留其余资源的原读取和大小限制。
fn asset_bytes(app: &AppHandle, kind: &str, relative: &str) -> CommandResult<Option<Vec<u8>>> {
    if relative.contains(['\\', ':']) || !Path::new(relative).components().all(|c| matches!(c, Component::Normal(_))) {
        return Err("资源路径不合法。".into());
    }
    let custom = override_directory(app, kind)?;
    let default = default_directory(app, kind)?;
    // 2027-01-11：全部模型文件从同一目录读取，兼容旧目录且仍受文件边界和大小检查。
    if kind == "kokoro" {
        let selected = kokoro_directory(app, &default, custom.as_deref())?;
        let root = canonical_root(&selected, custom.is_some())?;
        // return read_file(&root, relative, 128 * 1024 * 1024);
        return read_file(&root, relative, 128 * 1024 * 1024).map(Some);
    }
    /* let root = custom.as_deref().unwrap_or(&default);
    if !cfg!(debug_assertions) && custom.is_none() && !root.is_dir() {
        let bundle = if kind == "kokoro" { "tts/kokoro".to_string() } else { format!("data/{kind}") };
        return app.asset_resolver().get(format!("{bundle}/{relative}")).map(|asset| asset.bytes).ok_or_else(|| "资源不存在。".into());
    }
    let root = fs::canonicalize(root).map_err(message)?;
    if custom.as_ref().is_some_and(|selected| *selected != root) { return Err("已选择的资源目录已变化。".into()); } */
    // 2027-01-11：9988 清单路径保持原样，音频可从独立目录读取，原题库的 audio/ 继续兼容。
    if kind == "answer-words" && !relative.to_ascii_lowercase().ends_with(".json") {
        let audio = relative.strip_prefix("audio/").ok_or("答案词音频需要 audio/ 相对路径。")?;
        let audio_custom = override_directory(app, "answer-words-audio")?;
        let audio_default = default_directory(app, "answer-words-audio")?;
        if let Some(root) = audio_custom {
            // return read_file(&canonical_root(&root, true)?, audio, 32 * 1024 * 1024);
            return read_file(&canonical_root(&root, true)?, audio, 32 * 1024 * 1024).map(Some);
        }
        if let Ok(bytes) = canonical_root(&audio_default, false).and_then(|root| read_file(&root, audio, 32 * 1024 * 1024)) {
            // return Ok(bytes);
            return Ok(Some(bytes));
        }
    }
    // 2027-01-11：安装目录旁的旧资源可继续读取，使用用户目录或显式绑定后优先使用新位置。
    // let marker = match kind { "kokoro" => "config.json", "answer-words" => "index.json", _ => bundle_marker(kind).unwrap_or(relative) };
    // 2027-01-11：Kokoro 已在上方使用独立目录解析。
    let marker = if kind == "answer-words" { "index.json" } else { bundle_marker(kind).unwrap_or(relative) };
    let old = if custom.is_none() && !default.join(marker).is_file() {
        old_default_directory(kind).filter(|path| path.join(marker).is_file())
    } else { None };
    if !cfg!(debug_assertions) && custom.is_none() && old.is_none() && bundle_marker(kind).is_some() && !default.join(marker).is_file() {
        // if let Some(asset) = app.asset_resolver().get(format!("data/{kind}/{relative}")) { return Ok(asset.bytes); }
        // 2026-12-20：内置索引和实际请求文件必须同时存在，缺失时不能返回应用首页。
        let resolver = app.asset_resolver();
        if let Some(path) = bundled_path(resolver.iter(), kind, relative) {
            if relative == marker || bundled_path(resolver.iter(), kind, marker).is_some() {
                return resolver.get(path).map(|asset| Some(asset.bytes)).ok_or_else(|| "内置资源读取失败。".into());
            }
        }
    }
    let selected = custom.as_deref().or(old.as_deref()).unwrap_or(&default);
    // 2026-12-20：缺目录或缺清单返回 404，权限、目录边界及文件大小错误保留为读取失败。
    if overview_file(kind, relative) && !selected.join(relative).try_exists().map_err(message)? {
        return Ok(None);
    }
    let root = canonical_root(selected, custom.is_some())?;
    // 2026-11-23：ONNX 模型按单独的大小上限读取。
    // let limit = (if kind == "kokoro" { 128 } else { 32 }) * 1024 * 1024;
    // read_file(&root, relative, limit)
    // 2027-01-11：其余静态资料保留原读取上限。
    // read_file(&root, relative, 32 * 1024 * 1024)
    read_file(&root, relative, 32 * 1024 * 1024).map(Some)
}

pub fn respond(app: &AppHandle, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let origin = request.headers().get("origin").and_then(|value| value.to_str().ok());
    let expected_dev = app.config().build.dev_url.as_ref().map(|url| url.origin().ascii_serialization());
    let allowed = origin.filter(|origin| matches!(*origin, "http://tauri.localhost" | "https://tauri.localhost" | "tauri://localhost")
        || (cfg!(debug_assertions) && expected_dev.as_deref() == Some(*origin)));
    let mut response = Response::builder()
        .header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'");
    if let Some(allowed) = allowed { response = response.header("Access-Control-Allow-Origin", allowed); }
    if (origin.is_some() && allowed.is_none()) || (request.method() != Method::GET && request.method() != Method::HEAD) {
        return response.status(StatusCode::FORBIDDEN).body(Vec::new()).expect("valid resource response");
    }
    if let Some(decoded) = decode_path(request.uri().path().trim_start_matches('/')) {
        if let Some((kind, relative)) = decoded.split_once('/') {
            // 2026-12-11：泛听视频和音频由本机协议按区间读取。
            if kind == super::extensive_listening::KIND {
                return super::extensive_listening::serve(app, &request, response, relative);
            }
            // 2027-01-11：独立听力录音通过相同的本机协议进行探测和分段播放。
            if kind == "listening-audio" {
                let path = (|| {
                    let custom = override_directory(app, kind)?;
                    let default = default_directory(app, kind)?;
                    let selected = custom.as_deref().unwrap_or(&default);
                    let direct = canonical_root(selected, custom.is_some()).and_then(|root| enclosed_file(&root, relative));
                    // 2027-01-11：旧题库仍含 JSON，显式绑定的某个 MP3 才可能移到了同根媒体库。
                    direct.or_else(|error| custom.as_deref().and_then(|root| moved_listening_audio(root, relative)).ok_or(error))
                })();
                if let Ok(path) = path {
                    return super::extensive_listening::serve_audio(&request, response, &path);
                }
                return response.status(StatusCode::NOT_FOUND).body(Vec::new()).expect("valid resource response");
            }
            if let Some(content_type) = asset_type(kind, relative) {
                // if let Ok(bytes) = asset_bytes(app, kind, relative) {
                // 2026-12-20：未提供资料沿用 404，不能把损坏或无法读取的清单提示成空题库。
                let asset = asset_bytes(app, kind, relative);
                if asset.is_err() && overview_file(kind, relative) {
                    return response.status(StatusCode::INTERNAL_SERVER_ERROR).body(Vec::new()).expect("valid resource response");
                }
                if let Ok(Some(bytes)) = asset {
                    return response.header("Content-Type", content_type).header("Content-Length", bytes.len().to_string())
                        .body(if request.method() == Method::HEAD { Vec::new() } else { bytes }).expect("valid resource response");
                }
            }
        }
    }
    response.status(StatusCode::NOT_FOUND).body(Vec::new()).expect("valid resource response")
}

// 2026-12-01：9988 答案词进入资源目录管理，锁定类型、扩展名和目录校验的约定。
#[cfg(test)]
mod tests {
    use super::{asset_type, validate_directory, validate_kind};

    // 2026-12-20：仅首页、同名子目录和其他学科的清单不能冒充内置阅读索引。
    #[test]
    fn bundled_index_requires_exact_resource_path() {
        let assets = || ["/index.html", "/data/reading/index.json/index.html", "/data/vocabulary/ielts_core.json"]
            .into_iter().map(|key| (key.into(), std::borrow::Cow::Borrowed(&[][..])));
        assert!(super::bundled_path(Box::new(assets()), "reading", "index.json").is_none());
        assert_eq!(super::bundled_path(Box::new(assets()), "vocabulary", "ielts_core.json").as_deref(),
            Some("/data/vocabulary/ielts_core.json"));
        assert!(super::overview_file("answer-words", "summary.json"));
        assert!(!super::overview_file("reading", "reading/exam.json"));
    }

    // 2027-01-11：文档位置允许旧默认继续读写，失效绑定只跟随明确的迁移目标。
    #[test]
    fn markdown_location_and_migrated_bindings_keep_existing_documents() {
        use super::{relocated_binding, select_markdown_location};
        use std::fs;

        let temp = std::env::temp_dir().join(format!("ietls4pass-layout-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&temp).unwrap();
        let home = fs::canonicalize(&temp).unwrap();
        let old_relative = std::path::Path::new("library/banks/notes");
        let new_relative = std::path::Path::new("user_data/notes");
        let old = home.join(old_relative);
        let new = home.join(new_relative);
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("saved.md"), "existing").unwrap();
        fs::create_dir_all(&new).unwrap();
        assert_eq!(select_markdown_location(home.clone(), None, "notes").1, old_relative);
        assert!(relocated_binding("notes", &old).is_none());

        fs::rename(old.join("saved.md"), new.join("saved.md")).unwrap();
        fs::remove_dir(&old).unwrap();
        assert_eq!(select_markdown_location(home.clone(), None, "notes").1, new_relative);
        assert_eq!(relocated_binding("notes", &old), Some(new));
        assert!(relocated_binding("notes", &home.join("unrelated/notes")).is_none());

        let former_audio = home.join("library/banks/answer-words/audio");
        let audio = home.join("library/media/answer-words");
        fs::create_dir_all(&former_audio).unwrap();
        fs::create_dir_all(&audio).unwrap();
        fs::write(audio.join("chapter.mp3"), [1]).unwrap();
        assert_eq!(relocated_binding("answer-words-audio", &former_audio), Some(audio));
        fs::remove_dir_all(home).unwrap();
    }

    // 2027-01-11：验证默认模型切换、旧路径迁移以及已有自定义目录的优先级。
    #[test]
    fn kokoro_reuses_legacy_and_relocated_directories() {
        use super::{select_kokoro_directory, MODEL_FILES};
        use std::fs;

        let root = std::env::temp_dir().join(format!("ietls4pass-kokoro-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let root = fs::canonicalize(root).unwrap();
        let legacy = root.join("library/banks/models/kokoro");
        let current = root.join("third_party/kokoro");
        let other = root.join("user-selected");
        for file in MODEL_FILES {
            let file = legacy.join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, [0]).unwrap();
        }

        assert_eq!(select_kokoro_directory(&current, None, [legacy.clone()]), legacy);
        assert_eq!(select_kokoro_directory(&current, Some(&legacy), []), legacy);
        assert_eq!(select_kokoro_directory(&current, Some(&other), []), other);

        fs::create_dir_all(current.parent().unwrap()).unwrap();
        fs::rename(&legacy, &current).unwrap();
        let canonical = fs::canonicalize(&current).unwrap();
        assert_eq!(select_kokoro_directory(&current, None, [legacy.clone()]), current);
        assert_eq!(select_kokoro_directory(&current, Some(&legacy), []), canonical);
        assert_eq!(select_kokoro_directory(&current, Some(&other), []), other);

        fs::remove_file(current.join("tokenizer.json")).unwrap();
        assert_eq!(select_kokoro_directory(&current, Some(&legacy), []), legacy);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn answer_words_is_a_resource_kind() {
        assert!(validate_kind("answer-words").is_ok());
        assert!(validate_kind("unknown").is_err());
    }

    #[test]
    fn answer_words_serves_index_and_audio() {
        assert_eq!(asset_type("answer-words", "index.json"), Some("application/json"));
        assert_eq!(asset_type("answer-words", "units/A1-1.json"), Some("application/json"));
        assert_eq!(asset_type("answer-words", "audio/words/abc.mp3"), Some("audio/mpeg"));
        assert_eq!(asset_type("answer-words", "audio/chapters/01-01.mp3"), Some("audio/mpeg"));
        assert_eq!(asset_type("answer-words", "notes.txt"), None);
    }

    #[test]
    fn answer_words_directory_requires_index() {
        let raw = std::env::temp_dir().join("ietls4pass-answer-words-directory");
        let _ = std::fs::remove_dir_all(&raw);
        std::fs::create_dir_all(&raw).unwrap();
        // 生产路径来自原生选择器，已是规范化路径；这里保持同样的形态。
        let root = std::fs::canonicalize(&raw).unwrap();
        assert!(validate_directory("answer-words", &root).is_err());
        std::fs::write(root.join("index.json"), r#"{"format":"ietls4pass-answer-words-v1"}"#).unwrap();
        assert!(validate_directory("answer-words", &root).is_ok());
        std::fs::write(root.join("index.json"), r#"{"format":"other"}"#).unwrap();
        assert!(validate_directory("answer-words", &root).is_err());
        let _ = std::fs::remove_dir_all(&raw);
    }
}
