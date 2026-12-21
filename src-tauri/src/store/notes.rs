// 2026-11-21：课程笔记在指定目录中读写 Markdown，并在保存时检查外部修改。
use std::{
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::{atomic::{AtomicU64, Ordering}, Mutex, MutexGuard},
};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};

use super::{message, CommandResult};

#[derive(Default)]
pub struct CourseNotes(Mutex<()>);

impl CourseNotes {
    fn lock(&self) -> CommandResult<MutexGuard<'_, ()>> {
        self.0.lock().map_err(|_| "课程笔记暂不可用。".into())
    }
}

#[derive(Serialize)]
pub struct CourseNoteEntry {
    // id: String,
    // title: String,
    // 2026-12-08：助手在本机目录索引中解析文档标题。
    pub(crate) id: String,
    pub(crate) title: String,
    // 2026-12-07：根层文档没有父目录，子文档归入一级文件夹。
    // folder: Option<String>,
    // 2026-12-08：助手用父目录区分同名文档。
    pub(crate) folder: Option<String>,
}

// 2026-12-07：单独列出文件夹，让空文件夹也能显示在文档树中。
#[derive(Default, Serialize)]
pub struct CourseNoteIndex {
    folders: Vec<String>,
    // notes: Vec<CourseNoteEntry>,
    // 2026-12-08：助手与备忘录页面共用同一份目录索引。
    pub(crate) notes: Vec<CourseNoteEntry>,
}

#[derive(Serialize)]
pub struct CourseNote {
    content: String,
    revision: String,
}

fn directory(_app: &AppHandle, create: bool) -> CommandResult<PathBuf> {
    // 2026-11-22：课程笔记和 Prompt 文档使用相同的本地目录保护。
    markdown_directory(_app, "notes", create)
}

pub(super) fn markdown_directory(_app: &AppHandle, folder: &str, create: bool) -> CommandResult<PathBuf> {
    // 2026-11-23：笔记和 Prompt 读写共同使用系统设置中选定的目录。
    if let Some(selected) = super::resources::override_directory(_app, folder)? {
        let canonical = fs::canonicalize(&selected).map_err(message)?;
        if canonical != selected || !canonical.is_dir() {
            return Err("已选择的 Markdown 目录不可用，请重新选择。".into());
        }
        return Ok(canonical);
    }
    // 2026-11-23：默认资源目录与系统设置展示路径使用同一个解析结果。
    /* let default = super::resources::default_directory(_app, folder)?;
    let base = default.parent().and_then(Path::parent).ok_or("找不到 Markdown 根目录。")?;
    if create {
        fs::create_dir_all(&base).map_err(message)?;
    }
    let base = match fs::canonicalize(&base) {
        Ok(base) => base,
        // 2026-11-22：统一处理两种 Markdown 目录尚未创建的情况。
        Err(error) if error.kind() == ErrorKind::NotFound && !create => return Ok(base.join("banks").join(folder)),
        Err(error) => return Err(message(error)),
    };
    // 2026-11-21：逐级确认目录布局后再创建文件，防止链接目录将保存操作指向其他位置。
    let mut dir = base.clone();
    // 2026-11-22：按业务目录逐级校验本机路径。
    for name in ["banks", folder] {
        dir.push(name);
        match fs::canonicalize(&dir) {
            Ok(path) if path == dir && path.is_dir() => {},
            // 2026-11-22：错误反馈指向具体的 Markdown 目录。
            Ok(_) => return Err(format!("Markdown 目录 banks/{folder} 不可用。")),
            Err(error) if error.kind() == ErrorKind::NotFound && create => fs::create_dir(&dir).map_err(message)?,
            // 2026-11-22：只读路径查询不要求预先存在。
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(base.join("banks").join(folder)),
            Err(error) => return Err(message(error)),
        }
    }
    Ok(dir) */
    // 2027-01-11：解析一次有效文档路径，逐级验证目录并供读取、创建和保存共用。
    let (base, relative) = super::resources::markdown_location(_app, folder)?;
    if create { fs::create_dir_all(&base).map_err(message)?; }
    let mut dir = match fs::canonicalize(&base) {
        Ok(path) => path,
        Err(error) if error.kind() == ErrorKind::NotFound && !create => return Ok(base.join(relative)),
        Err(error) => return Err(message(error)),
    };
    let expected = dir.join(&relative);
    for name in relative.iter() {
        dir.push(name);
        match fs::canonicalize(&dir) {
            Ok(path) if path == dir && path.is_dir() => {},
            Ok(_) => return Err(format!("Markdown 目录 {} 不可用。", relative.display())),
            Err(error) if error.kind() == ErrorKind::NotFound && create => match fs::create_dir(&dir) {
                Ok(()) => {},
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                    if fs::canonicalize(&dir).map_err(message)? != dir || !dir.is_dir() { return Err("Markdown 目录已变化。".into()); }
                },
                Err(error) => return Err(message(error)),
            },
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(expected),
            Err(error) => return Err(message(error)),
        }
    }
    Ok(dir)
}

// 2026-11-22：两类文档共同限制为普通 Markdown 文件名。
pub(super) fn note_title(id: &str) -> Option<&str> {
    let (title, extension) = id.rsplit_once('.')?;
    if !extension.eq_ignore_ascii_case("md") || title.is_empty() || title != title.trim()
        || title.starts_with('.') || title.ends_with('.') || id.encode_utf16().count() > 240
        || title.chars().any(|ch| ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')) {
        return None;
    }
    let stem = title.split('.').next()?.trim_end().to_ascii_uppercase();
    let device_number = stem.strip_prefix("COM").or_else(|| stem.strip_prefix("LPT"));
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || device_number.is_some_and(|number| matches!(number, "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")) {
        return None;
    }
    Some(title)
}

// 2026-11-22：口语提示词和课程笔记共用同一普通文件校验。
pub(super) fn existing_note(dir: &Path, id: &str) -> CommandResult<PathBuf> {
    note_title(id).ok_or("Markdown 文件名无效。")?;
    let path = dir.join(id);
    if !fs::symlink_metadata(&path).map_err(message)?.file_type().is_file() {
        return Err("目标不是普通 Markdown 文件。".into());
    }
    Ok(path)
}

// 2026-11-22：保存 Prompt 时复用文档指纹，避免覆盖外部更新。
pub(super) fn revision(content: &str) -> String {
    format!("{:x}", Sha256::digest(content.as_bytes()))
}

// #[tauri::command]
// pub fn list_course_notes(app: AppHandle, notes: State<'_, CourseNotes>) -> CommandResult<Vec<CourseNoteEntry>> {
//     let _lock = notes.lock()?;
//     let dir = directory(&app, false)?;
//     let entries = match fs::read_dir(dir) {
//         Ok(entries) => entries,
//         Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
//         Err(error) => return Err(message(error)),
//     };
//     let mut list = Vec::new();
//     for entry in entries {
//         let entry = entry.map_err(message)?;
//         if !entry.file_type().map_err(message)?.is_file() { continue; }
//         let Ok(id) = entry.file_name().into_string() else { continue; };
//         if let Some(title) = note_title(&id) {
//             list.push(CourseNoteEntry { title: title.to_owned(), id });
//         }
//     }
//     list.sort_by(|left, right| left.title.cmp(&right.title));
//     Ok(list)
// }

// 2026-12-07：文件夹沿用 Windows 文件名规则，并限制为单个目录名。
// fn valid_folder_name(name: &str) -> bool {
// 2026-12-11：泛听人物目录复用普通文件夹名称校验。
pub(super) fn valid_folder_name(name: &str) -> bool {
    note_title(&format!("{name}.md")).is_some()
}

// 2026-12-07：验证目录本身及其实际位置，拒绝符号链接和重解析到别处的目录。
// fn existing_folder(root: &Path, name: &str) -> CommandResult<PathBuf> {
// 2026-12-13：嵌套路径逐段做原有的目录边界校验。
fn existing_folder_segment(parent: &Path, name: &str) -> CommandResult<PathBuf> {
    if !valid_folder_name(name) {
        return Err("文件夹名称无效。".into());
    }
    // let path = root.join(name);
    let path = parent.join(name);
    if !fs::symlink_metadata(&path).map_err(message)?.file_type().is_dir()
        || fs::canonicalize(&path).map_err(message)? != path {
        // return Err("目标不是备忘录下的一级文件夹。".into());
        return Err("目标不是备忘录下的普通文件夹。".into());
    }
    Ok(path)
}

// 2026-12-13：相对路径只接受经验证的逐级目录，兼容旧一级文件夹 ID。
fn existing_folder(root: &Path, folder: &str) -> CommandResult<PathBuf> {
    folder.split('/').try_fold(root.to_owned(), |parent, name| existing_folder_segment(&parent, name))
}

// 2026-12-07：由后端拆分文档 ID，分别校验文件夹和 Markdown 文件名。
fn note_location<'a>(root: &Path, id: &'a str) -> CommandResult<(PathBuf, Option<&'a str>, &'a str)> {
    // match id.split_once('/') {
    // 2026-12-13：保留整条父目录路径，根层和一级文档 ID 规则不变。
    match id.rsplit_once('/') {
        Some((folder, file)) => Ok((existing_folder(root, folder)?, Some(folder), file)),
        None => Ok((root.to_owned(), None, id)),
    }
}

// 2026-12-07：保持根层文档的原 ID，给子文档的 ID 加上父目录。
fn note_entry(file: &str, title: &str, folder: Option<&str>) -> CourseNoteEntry {
    CourseNoteEntry {
        id: folder.map_or_else(|| file.to_owned(), |folder| format!("{folder}/{file}")),
        title: title.to_owned(),
        folder: folder.map(str::to_owned),
    }
}

// 2026-12-07：仅遍历根目录与一级子目录，返回独立的文件夹和文档列表。
fn collect_notes(entries: fs::ReadDir, root: &Path, folder: Option<&str>, index: &mut CourseNoteIndex) -> CommandResult<()> {
    for entry in entries {
        let entry = entry.map_err(message)?;
        let kind = entry.file_type().map_err(message)?;
        let Ok(name) = entry.file_name().into_string() else { continue; };
        if kind.is_file() {
            if let Some(title) = note_title(&name) {
                index.notes.push(note_entry(&name, title, folder));
            }
        // } else if kind.is_dir() && folder.is_none() {
        //     if let Ok(path) = existing_folder(root, &name) {
        //         if let Ok(children) = fs::read_dir(path) {
        //             collect_notes(children, root, Some(&name), index)?;
        //         }
        //         index.folders.push(name);
        //     }
        // }
        // 2026-12-13：遍历普通子目录，用完整的相对路径记录文件夹及其中的文档。
        } else if kind.is_dir() {
            if let Ok(path) = existing_folder_segment(root, &name) {
                let relative = folder.map_or_else(|| name.clone(), |parent| format!("{parent}/{name}"));
                if let Ok(children) = fs::read_dir(&path) {
                    collect_notes(children, &path, Some(&relative), index)?;
                }
                index.folders.push(relative);
            }
        }
    }
    Ok(())
}

// 2026-12-07：读取备忘录文档树，保留未初始化目录为空列表的行为。
#[tauri::command]
pub fn list_course_notes(app: AppHandle, notes: State<'_, CourseNotes>) -> CommandResult<CourseNoteIndex> {
    let _lock = notes.lock()?;
    let root = directory(&app, false)?;
    let mut index = CourseNoteIndex::default();
    match fs::read_dir(&root) {
        Ok(entries) => collect_notes(entries, &root, None, &mut index)?,
        Err(error) if error.kind() == ErrorKind::NotFound => {},
        Err(error) => return Err(message(error)),
    }
    index.folders.sort();
    index.notes.sort_by(|left, right| left.title.cmp(&right.title));
    Ok(index)
}

#[tauri::command]
pub fn read_course_note(app: AppHandle, notes: State<'_, CourseNotes>, id: String) -> CommandResult<CourseNote> {
    let _lock = notes.lock()?;
    // let path = existing_note(&directory(&app, false)?, &id)?;
    // 2026-12-07：支持从根目录或一级文件夹读取文档。
    let (dir, _, file) = note_location(&directory(&app, false)?, &id)?;
    let path = existing_note(&dir, file)?;
    let content = fs::read_to_string(path).map_err(message)?;
    Ok(CourseNote { revision: revision(&content), content })
}

#[tauri::command]
// pub fn create_course_note(app: AppHandle, notes: State<'_, CourseNotes>, title: String) -> CommandResult<CourseNoteEntry> {
// 2026-12-07：创建文档时允许指定一级文件夹。
pub fn create_course_note(app: AppHandle, notes: State<'_, CourseNotes>, title: String, folder: Option<String>) -> CommandResult<CourseNoteEntry> {
    let _lock = notes.lock()?;
    let id = format!("{}.md", title.trim());
    let title = note_title(&id).ok_or("请输入有效的笔记标题。")?.to_owned();
    // let path = directory(&app, true)?.join(&id);
    // 2026-12-07：子文档只能在已存在的一级文件夹创建。
    let root = directory(&app, folder.is_none())?;
    let dir = match folder.as_deref() {
        Some(folder) => existing_folder(&root, folder)?,
        None => root,
    };
    let path = dir.join(&id);
    OpenOptions::new().write(true).create_new(true).open(path).map_err(|error| {
        if error.kind() == ErrorKind::AlreadyExists { "已有同名笔记。".into() } else { message(error) }
    })?;
    // Ok(CourseNoteEntry { id, title })
    // 2026-12-07：返回包含父目录的文档标识。
    Ok(note_entry(&id, &title, folder.as_deref()))
}

#[tauri::command]
pub fn save_course_note(
    app: AppHandle, notes: State<'_, CourseNotes>, id: String, content: String, expected_revision: String,
) -> CommandResult<CourseNote> {
    let _lock = notes.lock()?;
    // let dir = directory(&app, false)?;
    // let path = existing_note(&dir, &id)?;
    // 2026-12-07：子文档在其父目录内执行原子保存。
    let (dir, _, file) = note_location(&directory(&app, false)?, &id)?;
    let path = existing_note(&dir, file)?;
    let original = fs::read_to_string(&path).map_err(message)?;
    if revision(&original) != expected_revision {
        return Err("文件已在外部修改。请复制当前编辑内容后刷新笔记。".into());
    }
    // 2026-11-22：笔记与 Prompt 文档共用原子替换。
    write_markdown(&dir, &path, &content)?;
    Ok(CourseNote { revision: revision(&content), content })
}

// 2026-12-08：在共享文件锁内记录追加前后的版本，同一请求重试时可核对已写结果。
pub(crate) struct AppendCheckpoint {
    pub path: String,
    pub before: String,
    pub after: String,
}

// 2026-12-08：用检查点类型区分创建和追加，旧追加检查点仍保留原文版本。
pub(crate) const CREATE_CHECKPOINT: &str = "create";

// 2026-12-08：在同一备忘录文件锁下校验目录、记录创建检查点并发布完整正文。
pub(crate) fn create_for_assistant(
    app: &AppHandle,
    notes: &CourseNotes,
    title: &str,
    folder: Option<&str>,
    text: &str,
    checkpoint: impl FnOnce(&str, Option<AppendCheckpoint>) -> CommandResult<Option<AppendCheckpoint>>,
) -> CommandResult<String> {
    let _lock = notes.lock()?;
    let file = format!("{}.md", title.trim());
    let title = note_title(&file).ok_or("请输入有效的笔记标题。")?;
    let root = directory(app, folder.is_none())?;
    let dir = match folder {
        Some(folder) => existing_folder(&root, folder)?,
        None => root,
    };
    let path = dir.join(&file);
    let path_text = path.to_str().ok_or("备忘录路径无法记录。")?;
    let exists = match fs::symlink_metadata(&path) {
        Ok(_) => true,
        Err(error) if error.kind() == ErrorKind::NotFound => false,
        Err(error) => return Err(message(error)),
    };

    let content = format!("{}\n", text.trim_end_matches(['\r', '\n']));
    let after = revision(&content);
    let entry = note_entry(&file, title, folder);
    let next = (!exists).then(|| AppendCheckpoint {
        path: path_text.into(),
        before: CREATE_CHECKPOINT.into(),
        after: after.clone(),
    });
    let checkpoint = checkpoint(&entry.id, next)?.ok_or("已有同名笔记。")?;
    if checkpoint.before != CREATE_CHECKPOINT || checkpoint.path != path_text || checkpoint.after != after {
        return Err("创建请求的目标已变更，请重新发送写入指令。".into());
    }
    if exists {
        let path = existing_note(&dir, &file)?;
        if revision(&fs::read_to_string(path).map_err(message)?) != after {
            return Err("已有同名笔记。".into());
        }
    } else {
        write_markdown_with(&dir, &path, &content, publish_new_note)?;
    }
    Ok(folder.map_or_else(|| title.to_owned(), |name| format!("{name}/{title}")))
}

// 2026-12-08：助手只追加指定文本，沿用备忘录路径校验及原子保存。
pub(crate) fn append_for_assistant(
    app: &AppHandle,
    notes: &CourseNotes,
    id: &str,
    text: &str,
    checkpoint: impl FnOnce(AppendCheckpoint) -> CommandResult<AppendCheckpoint>,
) -> CommandResult<String> {
    let _lock = notes.lock()?;
    let (dir, folder, file) = note_location(&directory(app, false)?, id)?;
    let path = existing_note(&dir, file)?;
    let path_text = path.to_str().ok_or("备忘录路径无法记录。")?;
    let original = fs::read_to_string(&path).map_err(message)?;
    let newline = if original.contains("\r\n") { "\r\n" } else { "\n" };
    let text = text.replace("\r\n", "\n");
    let text = text.trim_end_matches('\n').replace('\n', newline);
    let mut content = original.clone();
    if !content.is_empty() && !content.ends_with(&format!("{newline}{newline}")) {
        if !content.ends_with(newline) {
            content.push_str(newline);
        }
        content.push_str(newline);
    }
    content.push_str(&text);
    content.push_str(newline);

    let before = revision(&original);
    let next = AppendCheckpoint { path: path_text.into(), before: before.clone(), after: revision(&content) };
    let checkpoint = checkpoint(next)?;
    if checkpoint.path != path_text {
        return Err("备忘录目录已变更，请重新发送写入指令。".into());
    }
    if before != checkpoint.after {
        if before != checkpoint.before || revision(&content) != checkpoint.after {
            return Err("文档已变更。请检查文档后重新发送写入指令。".into());
        }
        if revision(&fs::read_to_string(&path).map_err(message)?) != before {
            return Err("文档刚被修改，请检查文档后重新发送写入指令。".into());
        }
        write_markdown(&dir, &path, &content)?;
    }

    let title = note_title(file).ok_or("笔记标题无效。")?;
    Ok(folder.map_or_else(|| title.to_owned(), |name| format!("{name}/{title}")))
}

// 2026-11-22：先写临时文件再替换正文，调用时不会读到只保存了一半的提示词。
pub(super) fn write_markdown(dir: &Path, path: &Path, content: &str) -> CommandResult<()> {
    // 2026-12-08：更新与新建共用临时写入，发布时分别采用替换和新建规则。
    write_markdown_with(dir, path, content, |source, target| fs::rename(source, target))
}

// 2026-12-08：先写完正文，再根据调用场景发布，避免留下空文档。
// fn write_markdown_with(
// 2026-12-19：写作题源复用同目录临时写入和失败清理，在发布前单独校验 JSON。
pub(super) fn write_markdown_with(
    dir: &Path, path: &Path, content: &str,
    publish: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
) -> CommandResult<()> {
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let (temporary, mut file) = loop {
        let number = SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let temp = dir.join(format!(".note-{}-{number}.tmp", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&temp) {
            Ok(file) => break (temp, file),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(message(error)),
        }
    };
    let result = file.write_all(content.as_bytes()).and_then(|_| file.sync_all());
    drop(file);
    // if let Err(error) = result.and_then(|_| fs::rename(&temporary, path)) {
    //     let _ = fs::remove_file(&temporary);
    //     return Err(message(error));
    // }
    // Ok(())
    // 2026-12-08：发布失败时移除临时文件，新建也会在发布后清理临时链接。
    let result = result.and_then(|_| publish(&temporary, path));
    let _ = fs::remove_file(&temporary);
    result.map_err(message)
}

// 2026-12-08：Windows 移动已写好的同目录临时文件，目标已存在时由系统拒绝。
#[cfg(windows)]
fn publish_new_note(source: &Path, target: &Path) -> std::io::Result<()> {
    move_note_file(source, target)
}

// 2026-12-08：其他平台用硬链接发布完整文件，目标已存在时由系统拒绝。
#[cfg(not(windows))]
fn publish_new_note(source: &Path, target: &Path) -> std::io::Result<()> {
    fs::hard_link(source, target)
}

#[tauri::command]
pub fn delete_course_note(app: AppHandle, notes: State<'_, CourseNotes>, id: String) -> CommandResult<()> {
    let _lock = notes.lock()?;
    // let path = existing_note(&directory(&app, false)?, &id)?;
    // 2026-12-07：只删除校验后的根层或子目录文档。
    let (dir, _, file) = note_location(&directory(&app, false)?, &id)?;
    let path = existing_note(&dir, file)?;
    fs::remove_file(path).map_err(message)
}

// 2026-12-02：重命名笔记即改名 Markdown 文件，正文和修订指纹保持不变。
#[tauri::command]
pub fn rename_course_note(app: AppHandle, notes: State<'_, CourseNotes>, id: String, title: String) -> CommandResult<CourseNoteEntry> {
    let _lock = notes.lock()?;
    // let dir = directory(&app, false)?;
    // let path = existing_note(&dir, &id)?;
    // 2026-12-07：重命名只在文档现有的父目录内操作。
    let (dir, folder, file) = note_location(&directory(&app, false)?, &id)?;
    let path = existing_note(&dir, file)?;
    let next = format!("{}.md", title.trim());
    let next_title = note_title(&next).ok_or("请输入有效的笔记标题。")?.to_owned();
    // if next == id {
    //     return Ok(CourseNoteEntry { id, title: next_title });
    // 2026-12-07：按原文件名比较，返回带父目录的 ID。
    if next == file {
        return Ok(note_entry(&next, &next_title, folder));
    }
    let target = dir.join(&next);
    if fs::symlink_metadata(&target).is_ok() {
        return Err("已有同名笔记。".into());
    }
    fs::rename(&path, &target).map_err(message)?;
    // Ok(CourseNoteEntry { id: next, title: next_title })
    // 2026-12-07：子文档重命名后仍属于原文件夹。
    Ok(note_entry(&next, &next_title, folder))
}

// 2026-12-07：把现有 Markdown 文档移入已存在的一级文件夹，保留文件名和内容。
#[tauri::command]
pub fn move_course_note(app: AppHandle, notes: State<'_, CourseNotes>, id: String, folder: String) -> CommandResult<CourseNoteEntry> {
    let _lock = notes.lock()?;
    let root = directory(&app, false)?;
    let (source, current_folder, file) = note_location(&root, &id)?;
    let path = existing_note(&source, file)?;
    let title = note_title(file).ok_or("Markdown 文件名无效。")?;
    let destination = existing_folder(&root, &folder)?;
    if current_folder == Some(folder.as_str()) {
        return Ok(note_entry(file, title, current_folder));
    }
    let target = destination.join(file);
    match fs::symlink_metadata(&target) {
        Ok(_) => return Err("目标文件夹中已有同名项目。".into()),
        Err(error) if error.kind() == ErrorKind::NotFound => {},
        Err(error) => return Err(message(error)),
    }
    move_note_file(&path, &target).map_err(|error| {
        if error.kind() == ErrorKind::AlreadyExists { "目标文件夹中已有同名项目。".into() } else { message(error) }
    })?;
    Ok(note_entry(file, title, Some(&folder)))
}

// 2026-12-07：Windows 移动时由系统禁止覆盖，防止其他应用同时创建同名文件。
#[cfg(windows)]
fn move_note_file(path: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileW(existing: *const u16, new: *const u16) -> i32;
    }

    let path: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let target: Vec<_> = target.as_os_str().encode_wide().chain([0]).collect();
    // 2026-12-07：两个已校验的路径都以零结尾，缓冲区在系统调用期间保持有效。
    if unsafe { MoveFileW(path.as_ptr(), target.as_ptr()) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

// 2026-12-07：非 Windows 平台在同一个备忘录目录树内移动文件。
#[cfg(not(windows))]
fn move_note_file(path: &Path, target: &Path) -> std::io::Result<()> {
    fs::rename(path, target)
}

// 2026-12-07：文件夹新增、重命名和删除都只操作备忘录根目录的直接子项。
#[tauri::command]
// pub fn create_course_note_folder(app: AppHandle, notes: State<'_, CourseNotes>, name: String) -> CommandResult<String> {
// 2026-12-13：文件夹可以建在根层或已存在的父文件夹下。
pub fn create_course_note_folder(app: AppHandle, notes: State<'_, CourseNotes>, name: String, parent: Option<String>) -> CommandResult<String> {
    let _lock = notes.lock()?;
    let name = name.trim();
    if !valid_folder_name(name) {
        return Err("请输入有效的文件夹名称。".into());
    }
    // fs::create_dir(directory(&app, true)?.join(name)).map_err(|error| {
    let root = directory(&app, parent.is_none())?;
    let destination = match parent.as_deref() {
        Some(folder) => existing_folder(&root, folder)?,
        None => root,
    };
    fs::create_dir(destination.join(name)).map_err(|error| {
        if error.kind() == ErrorKind::AlreadyExists { "此位置已有同名项目。".into() } else { message(error) }
    })?;
    // Ok(name.to_owned())
    // 2026-12-13：返回给目录树的标识包含现有父目录。
    Ok(parent.map_or_else(|| name.to_owned(), |folder| format!("{folder}/{name}")))
}

// 2026-12-07：重命名整个一级目录，目录内的文档随之保留。
#[tauri::command]
pub fn rename_course_note_folder(app: AppHandle, notes: State<'_, CourseNotes>, folder: String, name: String) -> CommandResult<String> {
    let _lock = notes.lock()?;
    let root = directory(&app, false)?;
    let path = existing_folder(&root, &folder)?;
    let name = name.trim();
    if !valid_folder_name(name) {
        return Err("请输入有效的文件夹名称。".into());
    }
    // if name == folder {
    // 2026-12-13：改名保留文件夹的父目录，并返回子树的新路径前缀。
    let (parent, previous_name) = folder.rsplit_once('/').map_or((None, folder.as_str()), |(parent, leaf)| (Some(parent), leaf));
    if name == previous_name {
        return Ok(folder);
    }
    // let target = root.join(name);
    let target = path.parent().ok_or("找不到目标的父文件夹。")?.join(name);
    match fs::symlink_metadata(&target) {
        Ok(_) => return Err("此位置已有同名项目。".into()),
        Err(error) if error.kind() == ErrorKind::NotFound => {},
        Err(error) => return Err(message(error)),
    }
    // fs::rename(path, target).map_err(message)?;
    // Ok(name.to_owned())
    // 2026-12-13：使用与文档移动相同的同名保护。
    move_note_file(&path, &target).map_err(message)?;
    Ok(parent.map_or_else(|| name.to_owned(), |folder| format!("{folder}/{name}")))
}

// 2026-12-07：只允许删除空目录，由文件系统校验目录是否仍为空。
#[tauri::command]
pub fn delete_course_note_folder(app: AppHandle, notes: State<'_, CourseNotes>, folder: String) -> CommandResult<()> {
    let _lock = notes.lock()?;
    let path = existing_folder(&directory(&app, false)?, &folder)?;
    fs::remove_dir(path).map_err(|error| {
        if error.kind() == ErrorKind::DirectoryNotEmpty {
            "文件夹还有内容，只能删除空文件夹。".into()
        } else {
            message(error)
        }
    })
}
