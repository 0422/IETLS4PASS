// 2026-12-11：扫描按人物整理的泛听素材，通过本机资源协议按需读取文本和音视频。
// use std::{fs, io::{ErrorKind, Read, Seek, SeekFrom}, path::{Path, PathBuf}};
// 2026-12-11：卡片写操作串行执行，隐藏状态按素材目录保存在工作区。
use std::{collections::BTreeSet, fs, io::{ErrorKind, Read, Seek, SeekFrom}, path::{Path, PathBuf}, sync::Mutex};

use serde::Serialize;
// use tauri::{http::{response::Builder, Method, Request, Response, StatusCode}, AppHandle};
use tauri::{http::{response::Builder, Method, Request, Response, StatusCode}, AppHandle, Manager};

// use super::{message, resources, CommandResult};
use super::{message, notes, reading, resources, CommandResult, Database};

pub(super) const KIND: &str = "extensive-listening";
// 2026-12-21：单曲配对与进度共用既有的根目录、卡片锁和工作区，不向协议开放任意 JSON。
pub mod transcript;
pub mod progress;
const TRANSCRIPT_LIMIT: u64 = 2 * 1024 * 1024;
const MEDIA_LIMIT: u64 = 32 * 1024 * 1024;
const MEDIA_CHUNK: u64 = 8 * 1024 * 1024;
// static CARD_LOCK: Mutex<()> = Mutex::new(());
// 2026-12-20：切换泛听素材根与卡片操作共用锁，避免核对路径后绑定被替换。
pub(super) static CARD_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum FileKind { Audio, Video, Transcript }

#[derive(Serialize)]
struct MaterialFile { path: String, kind: FileKind }

#[derive(Serialize)]
// pub struct Person { name: String, files: Vec<MaterialFile> }
// 2026-12-11：返回文件夹是否存在，供弹窗决定能否删除素材。
#[serde(rename_all = "camelCase")]
// struct Person { name: String, files: Vec<MaterialFile>, has_folder: bool }
// 2026-12-11：同时返回子目录列表，让文件树保留空目录和原有层级。
// struct Person { name: String, files: Vec<MaterialFile>, folders: Vec<String>, has_folder: bool }
// 2026-12-21：仅为仍存在的本目录素材提供上次学习入口。恢复进度时仍要重新核验音频身份。
struct Person { name: String, files: Vec<MaterialFile>, folders: Vec<String>, has_folder: bool, recent_audio: Option<String> }

// 2026-12-20：隐藏项只返回一级目录名称和可用状态，不扫描隐藏目录中的素材。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HiddenPerson { name: String, has_folder: bool }

#[derive(Serialize)]
// pub struct Catalog { directory: String, people: Vec<Person> }
pub struct Catalog { directory: String, people: Vec<Person>, hidden: Vec<HiddenPerson> }

fn material_type(path: &Path) -> Option<(FileKind, &'static str)> {
    use FileKind::*;
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "mp3" => Some((Audio, "audio/mpeg")),
        "m4a" => Some((Audio, "audio/mp4")),
        "wav" => Some((Audio, "audio/wav")),
        "aac" => Some((Audio, "audio/aac")),
        "ogg" => Some((Audio, "audio/ogg")),
        "flac" => Some((Audio, "audio/flac")),
        "mp4" => Some((Video, "video/mp4")),
        "webm" => Some((Video, "video/webm")),
        // "txt" | "md" => Some((Transcript, "text/plain; charset=utf-8")),
        // 2026-12-21：同主名 SRT 也可按只读纯文本查看，不通过它建立双语身份。
        "txt" | "md" | "srt" => Some((Transcript, "text/plain; charset=utf-8")),
        _ => None,
    }
}

// fn root(app: &AppHandle) -> CommandResult<Option<PathBuf>> {
// 2026-12-11：默认目录还不存在时仍返回预期路径，以便添加第一张卡片。
fn directory(app: &AppHandle) -> CommandResult<(PathBuf, bool)> {
    let custom = resources::override_directory(app, KIND)?;
    let default = resources::default_directory(app, KIND)?;
    let source = custom.as_deref().unwrap_or(&default);
    let path = match fs::canonicalize(source) {
        Ok(path) => path,
        // Err(error) if custom.is_none() && error.kind() == ErrorKind::NotFound => return Ok(None),
        // 2026-12-11：允许无素材时在当前目录创建人物文件夹。
        Err(error) if custom.is_none() && error.kind() == ErrorKind::NotFound => return Ok((source.to_owned(), false)),
        Err(error) => return Err(format!("无法读取泛听素材目录。{}", message(error))),
    };
    if !path.is_dir() || custom.as_ref().is_some_and(|selected| selected != &path) {
        return Err("泛听素材目录不可用，请在设置中重新选择。".into());
    }
    // Ok(Some(path))
    // 2026-12-11：目录确认和文件操作共用规范化路径。
    Ok((path, true))
}

// 2026-12-11：播放器仍要求素材根目录已经存在。
fn root(app: &AppHandle) -> CommandResult<Option<PathBuf>> {
    let (path, exists) = directory(app)?;
    Ok(exists.then_some(path))
}

// 2026-12-11：Windows 文件夹名按不区分大小写的身份匹配。
fn name_key(name: &str) -> String {
    if cfg!(windows) { name.to_lowercase() } else { name.to_owned() }
}

fn preferences_id(root: &Path) -> String {
    format!("extensive-listening-{}", notes::revision(&name_key(&resources::desktop_path(root))))
}

fn hidden_people(db: &rusqlite::Connection, id: &str) -> CommandResult<BTreeSet<String>> {
    reading::document(db, "settings", id)?.map(|value| serde_json::from_value(value).map_err(message))
        .transpose().map(|value| value.unwrap_or_default())
}

fn set_hidden(app: &AppHandle, root: &Path, name: &str, hide: bool) -> CommandResult<()> {
    let db = app.state::<Database>();
    let connection = db.lock()?;
    let id = preferences_id(root);
    let mut hidden = hidden_people(&connection, &id)?;
    let key = name_key(name);
    // if hide { hidden.insert(key); } else { hidden.remove(&key); }
    // 2026-12-20：只解除当前根中仍存在于名单的隐藏项，失效操作不写设置。
    if hide { hidden.insert(key); }
    else if !hidden.remove(&key) { return Err("该人物已不在当前隐藏名单中，请刷新列表。".into()); }
    reading::write_document(&connection, "settings", &id, &serde_json::to_value(hidden).map_err(message)?)
}

// 2026-12-11：确认窗口显示的目录须与执行时匹配，目标必须是该目录下的普通一级文件夹。
fn confirmed_directory(app: &AppHandle, expected: &str) -> CommandResult<(PathBuf, bool)> {
    let (root, exists) = directory(app)?;
    if !root.is_absolute() || resources::desktop_path(&root) != expected {
        return Err("泛听素材目录已变化，请刷新页面后重试。".into());
    }
    Ok((root, exists))
}

fn checked_folder(root: &Path, path: &Path) -> CommandResult<Option<PathBuf>> {
    if !root.is_absolute() || path.parent() != Some(root) {
        return Err("目标不在当前泛听素材目录下。".into());
    }
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(message(error)),
    };
    let resolved = fs::canonicalize(path).map_err(message)?;
    if !metadata.file_type().is_dir() || !resolved.is_absolute() || resolved.parent() != Some(root)
        || resolved.file_name().and_then(|name| name.to_str()).map(name_key) != path.file_name().and_then(|name| name.to_str()).map(name_key) {
        return Err("目标不是当前泛听目录下的普通人物文件夹。".into());
    }
    Ok(Some(resolved))
}

#[tauri::command]
// pub async fn list_extensive_listening(app: AppHandle) -> CommandResult<Vec<Person>> {
// 2026-12-11：返回去除隐藏人物后的卡片及其实际素材路径。
pub async fn list_extensive_listening(app: AppHandle) -> CommandResult<Catalog> {
    tauri::async_runtime::spawn_blocking(move || {
        // let Some(root) = root(&app)? else { return Ok(Vec::new()); };
        // 2026-12-11：扫描和卡片管理使用同一把锁，避免读取移动中的目录。
        let _guard = CARD_LOCK.lock().map_err(|_| "泛听卡片暂不可用。")?;
        let (root, exists) = directory(&app)?;
        let db = app.state::<Database>();
        let hidden = { let connection = db.lock()?; hidden_people(&connection, &preferences_id(&root))? };
        // 2026-12-11：卡片只来自泛听目录下真实存在的一级文件夹，不再注入默认人物。
        // let people = if exists { scan_people(&root, &hidden)? } else { Vec::new() };
        // Ok(Catalog { directory: resources::desktop_path(&root), people })
        // 2026-12-20：按原隐藏键匹配实际名称，保留当前缺失的目录供用户核对。
        let mut names = std::collections::BTreeMap::new();
        // let people = if exists { scan_people(&root, &hidden, &mut names)? } else { Vec::new() };
        // 2026-12-21：按已保存时间选择每个合集最近的可用音频，列表不打开媒体和原文。
        let mut people = if exists { scan_people(&root, &hidden, &mut names)? } else { Vec::new() };
        if !people.is_empty() { progress::select_recent(&*db.lock()?, &root, &mut people)?; }
        let hidden = hidden.into_iter().map(|key| match names.remove(&key) {
            Some(name) => HiddenPerson { name, has_folder: true },
            None => HiddenPerson { name: key, has_folder: false },
        }).collect();
        Ok(Catalog { directory: resources::desktop_path(&root), people, hidden })
    }).await.map_err(message)?
}

// 2026-12-11：已移除的卡片在枚举人物文件夹时直接过滤。
// fn scan_people(root: &Path, hidden: &BTreeSet<String>) -> CommandResult<Vec<Person>> {
fn scan_people(root: &Path, hidden: &BTreeSet<String>, names: &mut std::collections::BTreeMap<String, String>) -> CommandResult<Vec<Person>> {
    let mut people = Vec::new();
    for entry in fs::read_dir(root).map_err(message)? {
        let entry = entry.map_err(message)?;
        let Ok(name) = entry.file_name().into_string() else { continue; };
        // if name.starts_with('.') || !entry.file_type().map_err(message)?.is_dir() { continue; }
        // if !notes::valid_folder_name(&name) || hidden.contains(&name_key(&name)) || !entry.file_type().map_err(message)?.is_dir() { continue; }
        if !notes::valid_folder_name(&name) || !entry.file_type().map_err(message)?.is_dir() { continue; }
        let path = entry.path();
        if fs::canonicalize(&path).ok().as_ref() != Some(&path) { continue; }
        let key = name_key(&name);
        if hidden.contains(&key) {
            names.insert(key, name);
            continue;
        }
        /* let mut files = Vec::new();
        for file in fs::read_dir(path).map_err(message)? {
            let file = file.map_err(message)?;
            let Ok(filename) = file.file_name().into_string() else { continue; };
            if filename.starts_with('.') || !file.file_type().map_err(message)?.is_file() { continue; }
            if let Some((kind, _)) = material_type(Path::new(&filename)) {
                files.push(MaterialFile { path: format!("{name}/{filename}"), kind });
            }
        } */
        // people.push(Person { name, files });
        // people.push(Person { name, files, has_folder: true });
        // 2026-12-11：人物目录内可按类别分层整理素材。
        let (files, folders) = scan_materials(path, &name)?;
        // people.push(Person { name, files, folders, has_folder: true });
        people.push(Person { name, files, folders, has_folder: true, recent_audio: None });
    }
    people.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(people)
}

// 2026-12-11：保留素材的完整相对路径，只遍历人物目录内的普通子目录。
fn scan_materials(path: PathBuf, name: &str) -> CommandResult<(Vec<MaterialFile>, Vec<String>)> {
    let mut pending = vec![(path, name.to_owned())];
    let mut folders = Vec::new();
    let mut files = Vec::new();
    while let Some((path, relative)) = pending.pop() {
        for entry in fs::read_dir(path).map_err(message)? {
            let entry = entry.map_err(message)?;
            let Ok(name) = entry.file_name().into_string() else { continue; };
            if name.starts_with('.') || name.contains(['\\', ':']) { continue; }
            let path = entry.path();
            let entry_type = entry.file_type().map_err(message)?;
            let relative = format!("{relative}/{name}");
            if entry_type.is_dir() && fs::canonicalize(&path).ok().as_ref() == Some(&path) {
                folders.push(relative.clone());
                pending.push((path, relative));
            } else if entry_type.is_file() {
                if let Some((kind, _)) = material_type(&path) { files.push(MaterialFile { path: relative, kind }); }
            }
        }
    }
    Ok((files, folders))
}

// 2026-12-11：添加人物创建同名目录，已移除的旧卡片可通过同名添加恢复。
/* 2026-12-11：停用手动添加，新增人物由素材目录扫描发现。
#[tauri::command]
pub async fn add_extensive_listening_person(app: AppHandle, name: String, expected_directory: String) -> CommandResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = CARD_LOCK.lock().map_err(|_| "泛听卡片暂不可用。")?;
        let name = name.trim();
        if !notes::valid_folder_name(name) { return Err("请输入有效的人物名称。".into()); }
        let (root, exists) = confirmed_directory(&app, &expected_directory)?;
        if !exists { fs::create_dir_all(&root).map_err(message)?; }
        if fs::canonicalize(&root).map_err(message)? != root { return Err("泛听素材目录已变化。".into()); }
        let path = root.join(name);
        if checked_folder(&root, &path)?.is_none() { fs::create_dir(&path).map_err(message)?; }
        set_hidden(&app, &root, name, false)
    }).await.map_err(message)?
}
*/

// 2026-12-20：恢复只解除隐藏，不调用旧的添加、建目录或删除流程。
#[tauri::command]
pub async fn restore_extensive_listening_person(app: AppHandle, name: String, expected_directory: String) -> CommandResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = CARD_LOCK.lock().map_err(|_| "泛听卡片暂不可用。")?;
        if !notes::valid_folder_name(&name) { return Err("人物名称无效。".into()); }
        let (root, exists) = confirmed_directory(&app, &expected_directory)?;
        if !exists || checked_folder(&root, &root.join(&name))?.is_none() {
            return Err("当前素材目录中找不到该人物文件夹，无法恢复显示。".into());
        }
        set_hidden(&app, &root, &name, false)
    }).await.map_err(message)?
}

// 2026-12-11：按用户在弹窗选择，仅隐藏入口或删除已核验的人物文件夹和素材。
#[tauri::command]
pub async fn remove_extensive_listening_person(
    app: AppHandle, name: String, expected_directory: String, remove_files: bool,
) -> CommandResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = CARD_LOCK.lock().map_err(|_| "泛听卡片暂不可用。")?;
        if !notes::valid_folder_name(&name) { return Err("人物名称无效。".into()); }
        let (root, exists) = confirmed_directory(&app, &expected_directory)?;
        if !remove_files {
            set_hidden(&app, &root, &name, true)?;
            return Ok(None);
        }
        if !exists { return Err("素材目录不存在，请刷新页面。".into()); }
        let original = checked_folder(&root, &root.join(&name))?.ok_or("人物文件夹已不存在，请刷新页面。")?;
        let staging = root.join(format!(".ietls4pass-remove-{}", uuid::Uuid::new_v4()));
        if checked_folder(&root, &staging)?.is_some() { return Err("素材删除位置已被占用，请重试。".into()); }
        // 2026-12-11：先把已核验的一级目录移到同一素材根目录内，保存卡片失败时可恢复位置。
        fs::rename(&original, &staging).map_err(message)?;
        if let Err(error) = set_hidden(&app, &root, &name, true) {
            if checked_folder(&root, &staging).ok().flatten().as_ref() == Some(&staging)
                && fs::symlink_metadata(&original).is_err_and(|error| error.kind() == ErrorKind::NotFound)
                && fs::rename(&staging, &original).is_ok() {
                return Err(error);
            }
            return Err(format!("卡片状态未能保存，素材仍在 {}。{error}", resources::desktop_path(&staging)));
        }
        let remaining = checked_folder(&root, &staging).and_then(|folder| {
            if let Some(folder) = folder { fs::remove_dir_all(folder).map_err(message)?; }
            Ok(())
        });
        Ok(remaining.err().map(|error| format!("卡片已移除，素材未能全部删除。请查看 {}。{error}", resources::desktop_path(&staging))))
    }).await.map_err(message)?
}

// 2026-12-11：支持浏览器的单区间请求，为大文件限制每次读取的字节数。
fn byte_range(header: &str, length: u64) -> Option<(u64, u64)> {
    if length == 0 { return None; }
    let (start, end) = header.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if start.is_empty() {
        let count: u64 = end.parse().ok()?;
        if count == 0 { return None; }
        (length.saturating_sub(count.min(MEDIA_CHUNK)), length - 1)
    } else {
        let start: u64 = start.parse().ok()?;
        let end = if end.is_empty() { length - 1 } else { end.parse::<u64>().ok()?.min(length - 1) };
        (start, end)
    };
    if start > end { return None; }
    Some((start, end.min(start.saturating_add(MEDIA_CHUNK - 1))))
}

// 2026-12-11：支持人物下多层相对路径，隐藏目录、空路径段和跨目录写法仍不在素材范围内。
fn material_filename(relative: &str) -> Option<&str> {
    let (_, filename) = relative.rsplit_once('/')?;
    if relative.split('/').any(|segment| segment.is_empty() || segment.starts_with('.') || segment.contains(['\\', ':'])) {
        return None;
    }
    Some(filename)
}

pub(super) fn serve(app: &AppHandle, request: &Request<Vec<u8>>, response: Builder, relative: &str) -> Response<Vec<u8>> {
    let failure = |response: Builder, status| response.status(status).body(Vec::new()).expect("valid resource response");
    // let Some((person, file)) = relative.split_once('/') else { return failure(response, StatusCode::NOT_FOUND); };
    // if person.starts_with('.') || file.starts_with('.') || file.contains('/') {
    //     return failure(response, StatusCode::NOT_FOUND);
    // }
    // 2026-12-11：嵌套素材仍走原有的资源根目录校验和分段加载。
    let Some(file) = material_filename(relative) else { return failure(response, StatusCode::NOT_FOUND); };
    let Some((kind, mime)) = material_type(Path::new(file)) else { return failure(response, StatusCode::NOT_FOUND); };
    let Ok(Some(root)) = root(app) else { return failure(response, StatusCode::NOT_FOUND); };
    let Ok(path) = resources::enclosed_file(&root, relative) else { return failure(response, StatusCode::NOT_FOUND); };
    // 2027-01-11：泛听与外置真题音频共用已验证文件的区间响应。
    serve_file(request, response, &path, kind, mime)
}

pub(super) fn serve_audio(request: &Request<Vec<u8>>, response: Builder, path: &Path) -> Response<Vec<u8>> {
    if let Some((kind, mime)) = material_type(path).filter(|(kind, _)| *kind == FileKind::Audio
        || path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("mp4"))) {
        return serve_file(request, response, path, kind, mime);
    }
    response.status(StatusCode::NOT_FOUND).body(Vec::new()).expect("valid resource response")
}

fn serve_file(request: &Request<Vec<u8>>, response: Builder, path: &Path, kind: FileKind, mime: &str) -> Response<Vec<u8>> {
    let failure = |response: Builder, status| response.status(status).body(Vec::new()).expect("valid resource response");
    let Ok(mut file) = fs::File::open(path) else { return failure(response, StatusCode::NOT_FOUND); };
    let Ok(metadata) = file.metadata() else { return failure(response, StatusCode::NOT_FOUND); };
    let length = metadata.len();
    let mut response = response.header("Content-Type", mime);
    let transcript = kind == FileKind::Transcript;
    if !transcript { response = response.header("Accept-Ranges", "bytes"); }
    if request.method() == Method::HEAD {
        return response.header("Content-Length", length.to_string()).body(Vec::new()).expect("valid resource response");
    }
    let limit = if transcript { TRANSCRIPT_LIMIT } else { MEDIA_LIMIT };
    let (start, count) = if let Some(range) = request.headers().get("range").filter(|_| !transcript) {
        let Some((start, end)) = range.to_str().ok().and_then(|value| byte_range(value, length)) else {
            return failure(response.header("Content-Range", format!("bytes */{length}")), StatusCode::RANGE_NOT_SATISFIABLE);
        };
        response = response.status(StatusCode::PARTIAL_CONTENT).header("Content-Range", format!("bytes {start}-{end}/{length}"));
        (start, end - start + 1)
    } else {
        if length > limit { return failure(response, StatusCode::PAYLOAD_TOO_LARGE); }
        (0, length)
    };
    let mut body = Vec::new();
    if file.seek(SeekFrom::Start(start)).is_err() || file.take(count).read_to_end(&mut body).is_err() || body.len() as u64 != count {
        return failure(response, StatusCode::NOT_FOUND);
    }
    response.header("Content-Length", count.to_string()).body(body).expect("valid resource response")
}

// 2026-12-11：覆盖播放器从中间或文件末尾取数据，以及拒绝多区间和越界请求。
#[cfg(test)]
mod tests {
    // use super::{byte_range, material_type, FileKind, Path, MEDIA_CHUNK};
    // 2026-12-11：验证目录越界在访问文件系统之前被拒绝。
    // use super::{byte_range, checked_folder, material_type, FileKind, Path, MEDIA_CHUNK};
    use super::{byte_range, checked_folder, material_filename, material_type, FileKind, Path, MEDIA_CHUNK};

    // 2026-12-20：同名目录的隐藏偏好按根隔离，恢复仅改变下次扫描的可见性。
    #[test]
    fn hidden_cards_keep_directory_identity_and_files() {
        use super::{name_key, preferences_id, scan_people};
        use std::{fs, collections::{BTreeMap, BTreeSet}};
        let base = std::env::temp_dir().join(format!("extensive-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&base).unwrap();
        let base = fs::canonicalize(base).unwrap();
        let a = base.join("a");
        let b = base.join("b");
        for root in [&a, &b] { fs::create_dir_all(root.join("River")).unwrap(); }
        let file = a.join("River").join("note.txt");
        fs::write(&file, "synthetic").unwrap();
        let key = name_key("River");
        let hidden = BTreeSet::from([key.clone(), name_key("Missing")]);
        let mut names = BTreeMap::new();
        assert_ne!(preferences_id(&a), preferences_id(&b));
        assert!(scan_people(&a, &hidden, &mut names).unwrap().is_empty());
        assert_eq!(names, BTreeMap::from([(key, "River".to_owned())]));
        assert!(checked_folder(&a, &a.join("Missing")).unwrap().is_none());
        assert!(checked_folder(&a, &b.join("River")).is_err());
        assert_eq!(scan_people(&b, &BTreeSet::new(), &mut BTreeMap::new()).unwrap()[0].name, "River");
        let shown = scan_people(&a, &BTreeSet::new(), &mut BTreeMap::new()).unwrap();
        assert_eq!(shown[0].files[0].path, "River/note.txt");
        assert_eq!(fs::read_to_string(&file).unwrap(), "synthetic");
        fs::remove_file(file).unwrap();
        for root in [&a, &b] {
            fs::remove_dir(root.join("River")).unwrap();
            fs::remove_dir(root).unwrap();
        }
        fs::remove_dir(base).unwrap();
    }

    #[test]
    fn nested_material_paths_reject_hidden_and_parent_segments() {
        assert_eq!(material_filename("BBC/01/Clips/interview.mp3"), Some("interview.mp3"));
        assert!(material_filename("BBC/../interview.mp3").is_none());
        assert!(material_filename("BBC/.temporary/interview.mp3").is_none());
        assert!(material_filename("BBC//interview.mp3").is_none());
        assert!(material_filename("BBC/Part\\Other/interview.mp3").is_none());
    }

    #[test]
    fn card_folder_must_be_directly_inside_absolute_root() {
        assert!(checked_folder(Path::new("library"), Path::new("library/person")).is_err());
        let parent = std::env::temp_dir();
        let root = parent.join("extensive-listening");
        assert!(checked_folder(&root, &parent.join("another-directory")).is_err());
        assert!(checked_folder(&root, &root.join("person").join("child")).is_err());
    }

    #[test]
    fn media_ranges_stay_within_file_and_read_budget() {
        let size = 3 * MEDIA_CHUNK;
        assert_eq!(byte_range("bytes=0-", size), Some((0, MEDIA_CHUNK - 1)));
        assert_eq!(byte_range("bytes=8-15", size), Some((8, 15)));
        assert_eq!(byte_range("bytes=-10", size), Some((size - 10, size - 1)));
        assert_eq!(byte_range("bytes=20-", 20), None);
        assert_eq!(byte_range("bytes=0-1,2-3", size), None);
    }

    #[test]
    fn media_and_transcripts_use_different_mime_types() {
        assert!(matches!(material_type(Path::new("interview.MP4")), Some((FileKind::Video, "video/mp4"))));
        assert!(matches!(material_type(Path::new("interview.mp3")), Some((FileKind::Audio, "audio/mpeg"))));
        assert!(matches!(material_type(Path::new("interview.md")), Some((FileKind::Transcript, "text/plain; charset=utf-8"))));
        assert!(material_type(Path::new("interview.html")).is_none());
    }
}
