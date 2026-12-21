// 2026-11-22：Prompt 文档使用本地 Markdown，发起请求时重新读取和组合。
use std::{
    collections::{BTreeMap, HashSet},
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    // path::PathBuf,
    // 2026-12-10：Prompt 可在根目录和一级用途目录中读取。
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use serde::Serialize;
use tauri::{AppHandle, State};

use super::{message, notes::{existing_note, markdown_directory, note_title, revision, write_markdown}, CommandResult};

pub(crate) const SYSTEM_PROMPT: &str = "system.md";
pub(crate) const MODEL_TEST_PROMPT: &str = "model-connection-test.md";
// 2026-12-08：虚拟助手提示词交给现有 Prompt 文档页面管理。
pub(crate) const ASSISTANT_PROMPT: &str = "assistant.md";
// 2026-12-08：新增备忘录操作规则单独注册，保留已有助手 Prompt 的本地修改。
pub(crate) const ASSISTANT_NOTES_PROMPT: &str = "assistant-notes.md";
// 2026-12-08：页面上下文使用独立可编辑的 Prompt，保留用户原有助手指令。
pub(crate) const ASSISTANT_CONTEXT_PROMPT: &str = "assistant-context.md";
// 2026-12-01：写作批改使用通用文本接口，单独提供可编辑 Prompt 文档。
// pub(crate) const WRITING_COACH: &str = "writing-coach.md";
// // 2026-12-01：写作批改同时发送对应 Task 的评分 Skill 文档，同样按 Prompt 文档管理。
// pub(crate) const WRITING_TASK1_SKILL: &str = "IELTS-Writing-Task1-Skill.md";
// pub(crate) const WRITING_TASK2_SKILL: &str = "IELTS-Writing-Task2-Skill.md";
// // 2026-12-10：Task 1 V2 使用独立可编辑文档，保留现有写作模板。
// pub(crate) const WRITING_TASK1_V2_SKILL: &str = "IELTS-Writing-Task1-Skill-V2.md";
// pub(crate) const WRITING_TASK1_V2_COACH: &str = "writing-coach-task1-v2.md";
// // 2026-11-23：干净克隆可编译，内置模板只在本机对应文档缺失时补齐。
// 2026-12-16：每种写作任务只维护一份可编辑规则和输入模板。
pub(crate) const WRITING_COACH: &str = "writing-task2.md";
const WRITING_TASK1: &str = "writing-task1.md";
pub(crate) const TEACHER_SYSTEM: &str = "ai-teacher-system.md";
pub(crate) const TEACHER_REPAIR: &str = "ai-teacher-repair.md";
// 2026-12-20：内嵌的两份协议仍随程序发布，管理页显示同一内容的版本，不读取同名个人文件。
pub(crate) const TEACHER_LISTENING: &str = "ai-teacher-listening.md";
const SYSTEM_PROTOCOL: &str = include_str!("../../default-prompts/protocol/ai-teacher-system.md");
const REPAIR_PROTOCOL: &str = include_str!("../../default-prompts/protocol/ai-teacher-repair.md");
// 2026-11-29：场景总体分析使用通用文本接口，单独提供 Prompt 文档。
// pub(crate) const SCENE_ANALYSIS_PROMPT: &str = "ai-teacher-scene.md";
// 2026-11-29：详细听力教学 Prompt 配合协议模板会超过旧 24 KiB，统一上限改为 48 KiB。
pub const MAX_PROMPT_BYTES: usize = 48 * 1024;
// 2026-11-29：口语回答分析、多次练习对比与考官文档一起在首次取用前补齐。
// 2026-12-01：两份写作评分 Skill 也随核心文档补齐，安装版首次批改即可读取。
// 2026-12-02：五份写作汇总分析 Skill 同样随核心文档补齐，学习诊断直接按文件名取用。
// const CORE_COUNT: usize = 14;
// 2026-12-08：助手模板随核心 Prompt 补齐，已有本地文件优先。
// const CORE_COUNT: usize = 15;
// 2026-12-08：现有安装自动补齐备忘录操作模板。
// const CORE_COUNT: usize = 16;
// 2026-12-08：跟随页面的规则与其他助手模板一起补齐。
// const CORE_COUNT: usize = 17;
// 2026-12-10：Task 1 V2 文档在首次读取时一并初始化。
// const CORE_COUNT: usize = 19;
// 2026-12-16：最后一份听力文档沿用一次性安装标记。
const CORE_COUNT: usize = DEFAULTS.len() - 1;
// 2026-11-28：教师文档沿用原管理页的注册、初始化、编辑与保存。
// const DEFAULTS: [(&str, &str, &str); 17] = [
// 2026-12-08：注册虚拟助手的默认 Markdown 模板。
// const DEFAULTS: [(&str, &str, &str); 18] = [
// 2026-12-08：把助手备忘录操作列入现有 Prompt 文档管理页。
// const DEFAULTS: [(&str, &str, &str); 19] = [
// 2026-12-08：新增「虚拟助手 · 当前页面」文档。
// const DEFAULTS: [(&str, &str, &str); 20] = [
// 2026-12-10：把 V2 请求和 Skill 加入设置的写作文件夹。
// const DEFAULTS: [(&str, &str, &str); 22] = [
//     (SYSTEM_PROMPT, "系统提示词", include_str!("../../default-prompts/system.md")),
//     ("speaking-examiner.md", "雅思口语考官", include_str!("../../default-prompts/speaking-examiner.md")),
//     ("speaking-coach.md", "雅思口语陪练分析", include_str!("../../default-prompts/speaking-coach.md")),
//     ("speaking-progress.md", "雅思口语多次练习对比", include_str!("../../default-prompts/speaking-progress.md")),
//     // (WRITING_COACH, "雅思写作批改", include_str!("../../default-prompts/writing-coach.md")),
//     // (WRITING_TASK1_SKILL, "雅思写作评分 Skill · Task 1", include_str!("../../default-prompts/IELTS-Writing-Task1-Skill.md")),
//     // 2026-12-10：设置页标明旧模板的使用范围，保持原文件标识和内容。
//     (WRITING_COACH, "雅思写作批改 · Task 2", include_str!("../../default-prompts/writing-coach.md")),
//     (WRITING_TASK1_SKILL, "雅思写作评分 Skill · Task 1（旧版）", include_str!("../../default-prompts/IELTS-Writing-Task1-Skill.md")),
//     (WRITING_TASK2_SKILL, "雅思写作评分 Skill · Task 2", include_str!("../../default-prompts/IELTS-Writing-Task2-Skill.md")),
//     // 2026-12-10：这两份文档由 Task 1 批改入口实时读取。
//     (WRITING_TASK1_V2_COACH, "雅思写作批改 · Task 1 V2", include_str!("../../default-prompts/writing-coach-task1-v2.md")),
//     (WRITING_TASK1_V2_SKILL, "雅思写作评分 Skill · Task 1 V2", include_str!("../../default-prompts/IELTS-Writing-Task1-Skill-V2.md")),
//     ("写作Task1-整体汇总分析.md", "写作诊断 · Task 1 整体汇总", include_str!("../../default-prompts/writing-diagnosis-task1-overall.md")),
//     ("写作Task1-题型汇总分析.md", "写作诊断 · Task 1 题型汇总", include_str!("../../default-prompts/writing-diagnosis-task1-type.md")),
//     ("写作Task2-整体汇总分析.md", "写作诊断 · Task 2 整体汇总", include_str!("../../default-prompts/writing-diagnosis-task2-overall.md")),
//     ("写作Task2-题型汇总分析.md", "写作诊断 · Task 2 题型汇总", include_str!("../../default-prompts/writing-diagnosis-task2-type.md")),
//     ("写作Task2-话题汇总分析.md", "写作诊断 · Task 2 话题汇总", include_str!("../../default-prompts/writing-diagnosis-task2-topic.md")),
//     (MODEL_TEST_PROMPT, "AI 模型连接测试", include_str!("../../default-prompts/model-connection-test.md")),
//     (SCENE_ANALYSIS_PROMPT, "雅思听力场景总体分析", include_str!("../../default-prompts/ai-teacher-scene.md")),
//     // 2026-12-08：放在核心文档中，使已有安装自动补齐这一项。
//     (ASSISTANT_PROMPT, "虚拟助手", include_str!("../../default-prompts/assistant.md")),
//     // 2026-12-08：备忘录能力随助手请求一起加载。
//     (ASSISTANT_NOTES_PROMPT, "虚拟助手 · 备忘录操作", include_str!("../../default-prompts/assistant-notes.md")),
//     // 2026-12-08：当前页面规则在共享开启且页面有快照时加载。
//     (ASSISTANT_CONTEXT_PROMPT, "虚拟助手 · 当前页面", include_str!("../../default-prompts/assistant-context.md")),
//     (TEACHER_SYSTEM, "AI 教师公共系统指令", include_str!("../../default-prompts/ai-teacher-system.md")),
//     (TEACHER_REPAIR, "AI 教师结构修复", include_str!("../../default-prompts/ai-teacher-repair.md")),
//     (TEACHER_LISTENING, "雅思听力 AI 教师", include_str!("../../default-prompts/ai-teacher-listening.md")),
// ];

// // 2026-12-10：内置文档按模块放入实际子目录，业务调用继续使用已注册的短文件名。
// const FOLDER_ORDER: [&str; 7] = ["通用", "口语", "写作", "听力", "虚拟助手", "AI 教师通用", "其他"];

// fn prompt_folder(id: &str) -> &'static str {
//     match id {
//         SYSTEM_PROMPT | MODEL_TEST_PROMPT => "通用",
//         ASSISTANT_PROMPT | ASSISTANT_NOTES_PROMPT | ASSISTANT_CONTEXT_PROMPT => "虚拟助手",
//         TEACHER_SYSTEM | TEACHER_REPAIR => "AI 教师通用",
//         TEACHER_LISTENING | SCENE_ANALYSIS_PROMPT => "听力",
//         // WRITING_COACH | WRITING_TASK1_SKILL | WRITING_TASK2_SKILL => "写作",
//         // 2026-12-10：旧版和新版写作模板使用同一目录。
//         WRITING_COACH | WRITING_TASK1_SKILL | WRITING_TASK2_SKILL | WRITING_TASK1_V2_COACH | WRITING_TASK1_V2_SKILL => "写作",
//         _ if id.starts_with("speaking-") => "口语",
//         _ if id.starts_with("写作Task") => "写作",
//         _ => "其他",
//     }
// }

// // 2026-12-10：仅访问选定根目录下的一级普通目录，验证实际路径后再读写。
// 2026-12-16：分析流程七份文档。考官、连接测试和虚拟助手独立，不向用户重复安装协议与修复模板。
const DEFAULTS: [(&str, &str, &str); 12] = [
    (SYSTEM_PROMPT, "系统提示词", include_str!("../../default-prompts/common/system.md")),
    ("speaking-analysis.md", "口语单次分析", include_str!("../../default-prompts/speaking/speaking-analysis.md")),
    ("reading-analysis.md", "阅读单篇分析", include_str!("../../default-prompts/reading/reading-analysis.md")),
    (WRITING_TASK1, "小作文分析 · Task 1", include_str!("../../default-prompts/writing/writing-task1.md")),
    (WRITING_COACH, "大作文分析 · Task 2", include_str!("../../default-prompts/writing/writing-task2.md")),
    ("study-summary.md", "学情诊断报告 · 五科共用", include_str!("../../default-prompts/summary/study-summary.md")),
    ("speaking-examiner.md", "雅思口语考官", include_str!("../../default-prompts/speaking/speaking-examiner.md")),
    (MODEL_TEST_PROMPT, "AI 模型连接测试", include_str!("../../default-prompts/common/model-connection-test.md")),
    (ASSISTANT_PROMPT, "虚拟助手", include_str!("../../default-prompts/assistant/assistant.md")),
    (ASSISTANT_NOTES_PROMPT, "虚拟助手 · 备忘录操作", include_str!("../../default-prompts/assistant/assistant-notes.md")),
    (ASSISTANT_CONTEXT_PROMPT, "虚拟助手 · 当前页面", include_str!("../../default-prompts/assistant/assistant-context.md")),
    (TEACHER_LISTENING, "听力单节分析", include_str!("../../default-prompts/listening/ai-teacher-listening.md")),
];
const FOLDER_ORDER: [&str; 8] = ["通用", "听力", "口语", "阅读", "写作", "汇总分析", "虚拟助手", "其他"];

fn prompt_folder(id: &str) -> &'static str {
    match id {
        SYSTEM_PROMPT | MODEL_TEST_PROMPT => "通用",
        TEACHER_LISTENING => "听力",
        "speaking-analysis.md" | "speaking-examiner.md" => "口语",
        "reading-analysis.md" => "阅读",
        WRITING_TASK1 | WRITING_COACH => "写作",
        "study-summary.md" => "汇总分析",
        ASSISTANT_PROMPT | ASSISTANT_NOTES_PROMPT | ASSISTANT_CONTEXT_PROMPT => "虚拟助手",
        _ => "其他",
    }
}

fn grouped_directory(dir: &Path, folder: &str, create: bool) -> CommandResult<Option<PathBuf>> {
    note_title(&format!("{folder}.md")).ok_or("Prompt 文件夹名称无效。")?;
    let path = dir.join(folder);
    match fs::symlink_metadata(&path) {
        Ok(_) => {}
        Err(error) if error.kind() == ErrorKind::NotFound && create => match fs::create_dir(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            Err(error) => return Err(message(error)),
        },
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(message(error)),
    }
    let resolved = fs::canonicalize(&path).map_err(message)?;
    if resolved != fs::canonicalize(dir).map_err(message)?.join(folder) || !resolved.is_dir() {
        return Err(format!("Prompt 文件夹「{folder}」不可用。"));
    }
    Ok(Some(resolved))
}

// 2026-12-10：已注册文档优先使用归类后的文件，保留旧版根目录和显式子目录文档的读写。
fn prompt_path(dir: &Path, id: &str) -> CommandResult<PathBuf> {
    // 2026-12-20：同名分组模板存在时，根目录副本使用独立标识，只能定位普通 Markdown 文件。
    if let Some(file) = id.strip_prefix("./") { return existing_note(dir, file); }
    if let Some((folder, file)) = id.split_once('/') {
        let group = grouped_directory(dir, folder, false)?.ok_or("找不到 Prompt 文件夹。")?;
        return existing_note(&group, file);
    }
    note_title(id).ok_or("Markdown 文件名无效。")?;
    if DEFAULTS.iter().any(|(name, _, _)| *name == id) {
        if let Some(group) = grouped_directory(dir, prompt_folder(id), false)? {
            match fs::symlink_metadata(group.join(id)) {
                Ok(_) => return existing_note(&group, id),
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                Err(error) => return Err(message(error)),
            }
        }
    }
    existing_note(dir, id)
}

#[derive(Default)]
pub struct PromptDocuments(Mutex<()>);

impl PromptDocuments {
    fn lock(&self) -> CommandResult<MutexGuard<'_, ()>> {
        self.0.lock().map_err(|_| "Prompt 文档暂不可用。".into())
    }
}

#[derive(Serialize)]
// 2026-12-20：编辑器区分实际文件与业务调用的逻辑 ID。
#[serde(rename_all = "camelCase")]
pub struct PromptEntry {
    path: PathBuf,
    kind: &'static str,
    task: Option<&'static str>,
    prompt_id: Option<&'static str>,
    active_path: Option<PathBuf>,
    protocols: Option<BTreeMap<&'static str, String>>,
    id: String,
    title: String,
    // 2026-12-10：文件树按实际子目录或旧版文档的模块归类。
    folder: String,
}

#[derive(Serialize)]
pub struct PromptDocument {
    pub(crate) content: String,
    pub(crate) revision: String,
}

fn directory(app: &AppHandle) -> CommandResult<PathBuf> {
    let dir = markdown_directory(app, "prompts", true)?;
    initialize(&dir)?;
    Ok(dir)
}

pub(crate) fn initialize(dir: &std::path::Path) -> CommandResult<()> {
    initialize_entries(dir, &DEFAULTS[..CORE_COUNT])?;
    initialize_teacher_entries(dir)
}

// 2026-11-28：直接从交卷页分析也能首次安装模板。安装后缺失文件通过编辑页明确处理。
pub(crate) fn initialize_teacher_entries(dir: &std::path::Path) -> CommandResult<()> {
    let marker = dir.join(".ai-teacher-prompts-v1");
    if marker.try_exists().map_err(message)? { return Ok(()); }
    // 2026-12-16：未打开设置就先分析听力时，也需要安装共用系统提示词。
    initialize_entries(dir, &DEFAULTS[..1])?;
    initialize_entries(dir, &DEFAULTS[CORE_COUNT..])?;
    match OpenOptions::new().write(true).create_new(true).open(marker) {
        Ok(file) => file.sync_all().map_err(message),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(message(error)),
    }
}

fn initialize_entries(dir: &std::path::Path, defaults: &[(&str, &str, &str)]) -> CommandResult<()> {
    // 2026-11-22：安装版首次使用时复制默认文档，已有本地修改优先。
    for (id, _, seed) in defaults {
        // let path = dir.join(id);
        // 2026-12-10：新文档在模块目录补齐，旧目录已有的本地版本继续生效。
        match fs::symlink_metadata(dir.join(id)) {
            Ok(_) => continue,
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(message(error)),
        }
        let group = grouped_directory(dir, prompt_folder(id), true)?.ok_or("无法创建 Prompt 文件夹。")?;
        let path = group.join(id);
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                let result = file.write_all(seed.as_bytes()).and_then(|_| file.sync_all());
                drop(file);
                if let Err(error) = result {
                    let _ = fs::remove_file(path);
                    return Err(message(error));
                }
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            Err(error) => return Err(message(error)),
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_prompt_documents(app: AppHandle, prompts: State<'_, PromptDocuments>) -> CommandResult<Vec<PromptEntry>> {
    let _lock = prompts.lock()?;
    let dir = directory(&app)?;
    list_prompt_at(&dir)
}

// 2026-11-28：复用设置页实际的列表逻辑检验默认文档注册。
pub(crate) fn list_prompt_at(dir: &std::path::Path) -> CommandResult<Vec<PromptEntry>> {
    let mut items = Vec::new();
    /*
    for entry in fs::read_dir(dir).map_err(message)? {
        let entry = entry.map_err(message)?;
        if !entry.file_type().map_err(message)?.is_file() { continue; }
        let Ok(id) = entry.file_name().into_string() else { continue; };
        let Some(stem) = note_title(&id) else { continue; };
        let title = DEFAULTS.iter().find(|(name, _, _)| *name == id.as_str())
            .map_or(stem, |(_, title, _)| *title).to_owned();
        items.push(PromptEntry { id, title });
    }
    items.sort_by(|left, right| {
        let rank = |id: &str| DEFAULTS.iter().position(|(name, _, _)| *name == id).unwrap_or(DEFAULTS.len());
        rank(&left.id).cmp(&rank(&right.id)).then_with(|| left.title.cmp(&right.title))
    });
    */
    // 2026-12-10：同时列出一级子目录和旧版根目录，同一内置文档用一个稳定的标识。
    // list_prompt_entries(dir, None, &mut items)?;
    list_prompt_entries(dir, dir, None, &mut items)?;
    for entry in fs::read_dir(dir).map_err(message)? {
        let entry = entry.map_err(message)?;
        if !entry.file_type().map_err(message)?.is_dir() { continue; }
        let Ok(folder) = entry.file_name().into_string() else { continue; };
        if note_title(&format!("{folder}.md")).is_none() { continue; }
        if let Some(group) = grouped_directory(dir, &folder, false)? {
            // list_prompt_entries(&group, Some(&folder), &mut items)?;
            list_prompt_entries(dir, &group, Some(&folder), &mut items)?;
        }
    }
    let folder_rank = |folder: &str| FOLDER_ORDER.iter().position(|name| *name == folder).unwrap_or(FOLDER_ORDER.len());
    let document_rank = |id: &str| DEFAULTS.iter().position(|(name, _, _)| *name == id).unwrap_or(DEFAULTS.len());
    items.sort_by(|left, right| {
        folder_rank(&left.folder).cmp(&folder_rank(&right.folder))
            .then_with(|| left.folder.cmp(&right.folder))
            .then_with(|| document_rank(&left.id).cmp(&document_rank(&right.id)))
            .then_with(|| left.title.cmp(&right.title))
            .then_with(|| left.id.cmp(&right.id))
    });
    // items.dedup_by(|left, right| left.id == right.id);

    Ok(items)
}

// 2026-12-10：内置文档的短标识独立于路径，自定义文件保留其真实文件夹名称。
// fn list_prompt_entries(dir: &Path, folder: Option<&str>, items: &mut Vec<PromptEntry>) -> CommandResult<()> {
// 2026-12-20：仅用已知旧文件名标注历史用途，不读取归档目录，也不推断任意个人文档的用途。
fn historical_task(file: &str) -> Option<&'static str> {
    match file {
        "speaking-coach.md" => Some("旧版口语分析，现用 speaking-analysis.md"),
        "speaking-progress.md" => Some("旧版口语对比，现用 study-summary.md"),
        "ai-teacher-scene.md" => Some("旧版听力场景汇总，现用 study-summary.md"),
        "writing-coach.md" => Some("旧版写作教练，现用 writing-task1.md 和 writing-task2.md"),
        "writing-coach-task1-v2.md" | "IELTS-Writing-Task1-Skill.md" | "IELTS-Writing-Task1-Skill-V2.md" =>
            Some("旧版小作文批改，现用 writing-task1.md"),
        "IELTS-Writing-Task2-Skill.md" => Some("旧版大作文批改，现用 writing-task2.md"),
        "写作Task1-整体汇总分析.md" | "写作Task1-题型汇总分析.md" | "写作Task2-整体汇总分析.md"
        | "写作Task2-题型汇总分析.md" | "写作Task2-话题汇总分析.md"
        | "writing-diagnosis-task1-overall.md" | "writing-diagnosis-task1-type.md"
        | "writing-diagnosis-task2-overall.md" | "writing-diagnosis-task2-type.md" | "writing-diagnosis-task2-topic.md" =>
            Some("旧版写作汇总，现用 study-summary.md"),
        TEACHER_SYSTEM | TEACHER_REPAIR => Some("听力协议的历史副本，实际使用程序内嵌版本"),
        _ => None,
    }
}

fn list_prompt_entries(root: &Path, dir: &Path, folder: Option<&str>, items: &mut Vec<PromptEntry>) -> CommandResult<()> {
    for entry in fs::read_dir(dir).map_err(message)? {
        let entry = entry.map_err(message)?;
        if !entry.file_type().map_err(message)?.is_file() { continue; }
        let Ok(file) = entry.file_name().into_string() else { continue; };
        let Some(stem) = note_title(&file) else { continue; };
        // let group = prompt_folder(&file);
        // let builtin = DEFAULTS.iter().find(|(name, _, _)| *name == file.as_str())
        // .filter(|_| folder.is_none_or(|folder| folder == group));
        // let (id, title) = if let Some((_, title, _)) = builtin {
        // (file.clone(), (*title).to_owned())
        // } else {
        // (folder.map_or_else(|| file.clone(), |folder| format!("{folder}/{file}")), stem.to_owned())
        // };
        // items.push(PromptEntry { id, title, folder: folder.unwrap_or(if builtin.is_some() { group } else { "其他" }).to_owned() });
        // 2026-12-20：与实际推理同用 prompt_path，保留所有同名文档供逐份查阅。
        let builtin = DEFAULTS.iter().find(|(name, _, _)| *name == file
            || (cfg!(windows) && name.eq_ignore_ascii_case(&file)));
        let prompt_id = builtin.map(|entry| entry.0);
        let active_path = prompt_id.and_then(|name| prompt_path(root, name).ok());
        let path = entry.path();
        let active = active_path.as_ref().is_some_and(|p| p == &path
            || (cfg!(windows) && p.to_string_lossy().eq_ignore_ascii_case(&path.to_string_lossy())));
        let legacy = historical_task(&file);
        let kind = if active { "active" } else if builtin.is_some() { "shadowed" }
            else if legacy.is_some() { "legacy" } else { "personal" };
        let id = match (prompt_id, folder) {
            (Some(name), _) if active => name.to_owned(),
            (_, Some(folder)) => format!("{folder}/{file}"),
            (Some(_), None) => format!("./{file}"),
            _ => file.clone(),
        };
        let task = match builtin {
            Some(&(SYSTEM_PROMPT, _, _)) => Some("听力、阅读、口语考官与分析、写作批改及学情汇总的系统指令"),
            Some(&(_, title, _)) => Some(title),
            None => legacy,
        };
        let title = if active { builtin.unwrap().1 } else { stem };
        items.push(PromptEntry {
            id, title: title.to_owned(), folder: folder.unwrap_or_else(|| prompt_id.map_or("其他", prompt_folder)).to_owned(),
            kind, task, path, active_path, prompt_id,
            protocols: (active && prompt_id == Some(TEACHER_LISTENING)).then(|| BTreeMap::from([
                (TEACHER_SYSTEM, revision(SYSTEM_PROTOCOL)), (TEACHER_REPAIR, revision(REPAIR_PROTOCOL)),
            ])),
        });
    }
    Ok(())
}

// #[tauri::command]
// pub fn read_prompt_document(app: AppHandle, prompts: State<'_, PromptDocuments>, id: String) -> CommandResult<PromptDocument> {
// 2026-12-20：分组或绑定改变时拒绝把编辑内容写到同名的另一份文件。
fn check_path(path: &Path, expected: Option<&Path>) -> CommandResult<()> {
    if expected.is_some_and(|p| p != path) {
        return Err("Prompt 生效路径已变化。请复制草稿并刷新文档列表。".into());
    }
    Ok(())
}

#[tauri::command]
pub fn read_prompt_document(app: AppHandle, prompts: State<'_, PromptDocuments>, id: String, expected_path: Option<PathBuf>) -> CommandResult<PromptDocument> {
    let _lock = prompts.lock()?;
    // let path = existing_note(&directory(&app)?, &id)?;
    // 2026-12-10：编辑器从对应模块目录读取正文。
    let path = prompt_path(&directory(&app)?, &id)?;
    check_path(&path, expected_path.as_deref())?;
    let content = fs::read_to_string(path).map_err(message)?;
    Ok(PromptDocument { revision: revision(&content), content })
}

#[tauri::command]
pub fn save_prompt_document(
    app: AppHandle, prompts: State<'_, PromptDocuments>, id: String, content: String, expected_revision: String,
    expected_path: PathBuf,
) -> CommandResult<PromptDocument> {
    let _lock = prompts.lock()?;
    let dir = directory(&app)?;
    // save_prompt_at(&dir, &id, &content, &expected_revision)
    let path = prompt_path(&dir, &id)?;
    check_path(&path, Some(&expected_path))?;
    save_prompt_file(&path, &content, &expected_revision)
}

// 2026-11-28：设置页和隔离测试走同一保存及版本校验。
#[cfg(test)]
pub(crate) fn save_prompt_at(dir: &std::path::Path, id: &str, content: &str, expected_revision: &str) -> CommandResult<PromptDocument> {
    // let path = existing_note(dir, id)?;
    // 2026-12-10：保存用与阅读、推理相同的目录定位规则。
    let path = prompt_path(dir, id)?;
    save_prompt_file(&path, content, expected_revision)
}

fn save_prompt_file(path: &Path, content: &str, expected_revision: &str) -> CommandResult<PromptDocument> {
    let original = fs::read_to_string(&path).map_err(message)?;
    if revision(&original) != expected_revision {
        return Err("文档已在外部修改。请复制当前编辑内容后重新打开文档。".into());
    }
    // write_markdown(dir, &path, content)?;
    // 2026-12-10：临时文件与目标位于同一个模块目录。
    write_markdown(path.parent().ok_or("找不到 Prompt 文档所在目录。")?, &path, content)?;
    Ok(PromptDocument { revision: revision(content), content: content.to_owned() })
}

// 2026-11-22：一次渲染只处理模板中的变量，变量值中的大括号保留为原始数据。
pub(crate) fn render(content: &str, variables: &BTreeMap<String, String>) -> CommandResult<String> {
    let mut output = String::new();
    let mut remaining = content.trim_start_matches('\u{feff}');
    while let Some((before, after)) = remaining.split_once("{{") {
        output.push_str(before);
        let Some((key, tail)) = after.split_once("}}") else {
            output.push_str("{{");
            remaining = after;
            break;
        };
        let name = key.trim();
        let mut chars = name.chars();
        if chars.next().is_some_and(|first| first.is_ascii_alphabetic() || first == '_')
            && chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
        {
            output.push_str(variables.get(name).ok_or_else(|| format!("缺少模板变量 {name}。"))?);
        } else {
            output.push_str("{{");
            output.push_str(key);
            output.push_str("}}");
        }
        remaining = tail;
    }
    output.push_str(remaining);
    Ok(output)
}

// 2026-11-28：执行任务只读取用户当前有效文件。缺失文件不会在任务内重建。
pub(crate) fn read_listening_templates(app: &AppHandle, prompts: &PromptDocuments) -> CommandResult<[PromptDocument; 3]> {
    let _lock = prompts.lock()?;
    let dir = markdown_directory(app, "prompts", true)?;
    initialize_teacher_entries(&dir)?;
    listening_templates_at(&dir)
}

// #[cfg(test)]
// pub(crate) fn teacher_templates_at(dir: &std::path::Path) -> CommandResult<[PromptDocument; 2]> {
//     Ok([load_template(dir,TEACHER_SYSTEM)?,load_template(dir,TEACHER_REPAIR)?])
// }

// pub(crate) fn listening_templates_at(dir:&std::path::Path)->CommandResult<[PromptDocument;3]>{
//     Ok([load_template(dir,TEACHER_SYSTEM)?,load_template(dir,TEACHER_REPAIR)?,load_template(dir,TEACHER_LISTENING)?])
// }

// 2026-12-16：用户编辑同一份系统提示词。结构协议和修复指令随应用提供，保留历史任务的三个协议标识。
pub(crate) fn teacher_templates_at(dir: &Path) -> CommandResult<[PromptDocument; 2]> {
    let base = load_template(dir, SYSTEM_PROMPT)?;
    // let content = format!("{}\n\n{}", base.content, include_str!("../../default-prompts/protocol/ai-teacher-system.md"));
    // let repair = include_str!("../../default-prompts/protocol/ai-teacher-repair.md").to_owned();
    let content = format!("{}\n\n{}", base.content, SYSTEM_PROTOCOL);
    let repair = REPAIR_PROTOCOL.to_owned();
    Ok([PromptDocument { revision: revision(&content), content },
        PromptDocument { revision: revision(&repair), content: repair }])
}

pub(crate) fn listening_templates_at(dir: &Path) -> CommandResult<[PromptDocument; 3]> {
    let [system, repair] = teacher_templates_at(dir)?;
    Ok([system, repair, load_template(dir, TEACHER_LISTENING)?])
}

// fn load_template(dir:&std::path::Path,id:&str)->CommandResult<PromptDocument>{
// 2026-12-16：隔离回归测试也使用实际模板的版本号。
pub(crate) fn load_template(dir:&std::path::Path,id:&str)->CommandResult<PromptDocument>{
        // let path = existing_note(dir, id).map_err(|_| format!("无法读取 Prompt 文档 {id}。"))?;
        // 2026-12-10：教师任务使用原有标识访问对应模块目录。
        let path = prompt_path(dir, id).map_err(|_| format!("无法读取 Prompt 文档 {id}。"))?;
        let content = fs::read_to_string(path).map_err(|_| format!("无法读取 Prompt 文档 {id}。"))?;
        if content.trim().is_empty() || content.len() > MAX_PROMPT_BYTES {
            return Err(format!("Prompt 文档 {id} 为空或超过 48 KiB 上限（当前 {} 字节）。", content.len()));
        }
        Ok(PromptDocument { revision: revision(&content), content })
}

// 2026-11-22：按业务提供的文档顺序合并。编辑和取用持同一把锁，网络请求使用读取后的快照。
pub(crate) fn compose<'a>(
    app: &AppHandle, prompts: &PromptDocuments, ids: impl IntoIterator<Item = &'a str>,
    variables: &BTreeMap<String, String>,
) -> CommandResult<String> {
    compose_checked(app, prompts, ids, variables, None)
}

// 2026-12-20：版本比对和实际发送的渲染共用一次读取，排除检查后再读文件的竞态。
pub(crate) fn compose_checked<'a>(
    app: &AppHandle, prompts: &PromptDocuments, ids: impl IntoIterator<Item = &'a str>,
    variables: &BTreeMap<String, String>, expected: Option<&BTreeMap<String, String>>,
) -> CommandResult<String> {
    let _lock = prompts.lock()?;
    let dir = markdown_directory(app, "prompts", true)?;
    // 2026-11-28：原有考官读取不依赖教师文档初始化。
    // 2026-11-29：口语考官和回答分析都在此补齐，缺文件时给出明确的读取错误。
    initialize_entries(&dir, &DEFAULTS[..CORE_COUNT])?;
    let mut seen = HashSet::new();
    let mut sections = Vec::new();
    for id in ids {
        if !seen.insert(id) { continue; }
        // let path = existing_note(&dir, id).map_err(|error| format!("无法读取 Prompt 文档 {id}。{error}"))?;
        // 2026-12-10：应用调用仍用原文件名，按模块目录定位正文。
        note_title(id).ok_or_else(|| format!("Prompt 文档标识无效：{id}。"))?;
        let path = prompt_path(&dir, id).map_err(|error| format!("无法读取 Prompt 文档 {id}。{error}"))?;
        let text = fs::read_to_string(path).map_err(|error| format!("无法读取 Prompt 文档 {id}。{error}"))?;
        if expected.is_some_and(|versions| versions.get(id) != Some(&revision(&text))) {
            return Err(format!("汇总已停止。Prompt {id} 已变化，请核对后重新汇总。"));
        }
        let rendered = render(&text, variables).map_err(|error| format!("Prompt 文档 {id}：{error}"))?;
        if !rendered.trim().is_empty() { sections.push(rendered.trim().to_owned()); }
    }
    Ok(sections.join("\n\n"))
}

// 2026-12-10：同次读取系统、Skill 与请求模板，保留本轮实际使用的文件版本。
pub(crate) fn writing_task1_templates(
    app: &AppHandle, prompts: &PromptDocuments, variables: &BTreeMap<String, String>,
) -> CommandResult<(String, String, BTreeMap<String, String>)> {
    let _lock = prompts.lock()?;
    let dir = markdown_directory(app, "prompts", true)?;
    initialize_entries(&dir, &DEFAULTS[..CORE_COUNT])?;
    let mut versions = BTreeMap::new();
//     let mut read = |id: &str| -> CommandResult<String> {
//         let text = fs::read_to_string(prompt_path(&dir, id)?)
//             .map_err(|error| format!("无法读取 Prompt 文档 {id}。{error}"))?;
//         if text.trim().is_empty() { return Err(format!("Prompt 文档 {id} 为空。")); }
//         versions.insert(id.to_owned(), revision(&text));
//         render(&text, variables).map_err(|error| format!("Prompt 文档 {id}：{error}"))
//     };
//     let system = format!("{}\n\n{}", read(SYSTEM_PROMPT)?, read(WRITING_TASK1_V2_SKILL)?);
//     let user = read(WRITING_TASK1_V2_COACH)?;
    // 2026-12-16：先拆分再填变量，作文即使含分隔标记也不会进入系统规则。
    let base = load_template(&dir, SYSTEM_PROMPT)?;
    let template = load_template(&dir, WRITING_TASK1)?;
    let (skill, input) = template.content.split_once("<!-- practice-input -->")
        .filter(|(a, b)| !a.trim().is_empty() && !b.trim().is_empty())
        .ok_or("小作文 Prompt 需要以 <!-- practice-input --> 分隔评分规则和题目输入。")?;
    versions.insert(SYSTEM_PROMPT.to_owned(), base.revision);
    versions.insert(WRITING_TASK1.to_owned(), template.revision);
    let system = format!("{}\n\n{}", render(&base.content, variables)?, render(skill, variables)?);
    let user = render(input, variables)?;
    Ok((system, user, versions))
}
