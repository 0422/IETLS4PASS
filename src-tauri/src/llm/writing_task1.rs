// 2026-12-10：发送 Task 1 V2 批改及本轮实际可用的题图证据。
use std::collections::{BTreeMap, HashSet};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use super::{generate_text, openai_compatible, text_completion, TextCompletion, TextMessage, TextRole};
use crate::store::{ai_models::load_text_model, bank::writing_chart_bytes, prompts::{self, PromptDocuments}, Database};

const MAX_CHART_BYTES: u64 = 20 * 1024 * 1024;
const MAX_CHART_IMAGES: usize = 20;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WritingTask1Request {
    // 2026-12-21：只在用户确认的模型连接上处理题图与正文。
    analysis_approval: Option<super::AnalysisApproval>,
    variables: BTreeMap<String, String>,
    bank_id: String,
    image_paths: Vec<String>,
    unresolved_images: bool,
    structured_visual: Option<serde_json::Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VisualEvidence {
    kind: &'static str,
    image_count: usize,
    reason: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WritingTask1Completion {
    #[serde(flatten)]
    completion: TextCompletion,
    evidence: VisualEvidence,
    prompt_revisions: BTreeMap<String, String>,
    configured_model: String,
}

fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") { return Some("image/png"); }
    if bytes.starts_with(b"\xff\xd8\xff") { return Some("image/jpeg"); }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") { return Some("image/gif"); }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(&b"WEBP"[..]) { return Some("image/webp"); }
    None
}

fn chart_urls(db: &Database, bank_id: &str, paths: &[String]) -> Result<Vec<String>, String> {
    if paths.len() > MAX_CHART_IMAGES { return Err("题图数量超过请求上限。".into()); }
    let mut seen = HashSet::new();
    let mut remaining = MAX_CHART_BYTES;
    let mut urls = Vec::new();
    for path in paths {
        if !seen.insert(path) { continue; }
        let bytes = writing_chart_bytes(db, bank_id, path, remaining)?;
        let mime = image_mime(&bytes).ok_or("题图文件无法识别。")?;
        remaining -= bytes.len() as u64;
        urls.push(format!("data:{mime};base64,{}", STANDARD.encode(bytes)));
    }
    Ok(urls)
}

#[tauri::command]
pub async fn grade_writing_task1(
    // 2026-12-19：校验题图与请求所属的工作区。
    generation: String,
    app: AppHandle, db: State<'_, Database>, prompt_files: State<'_, PromptDocuments>, request: WritingTask1Request,
) -> Result<WritingTask1Completion, String> {
    // 2026-12-21：连接确认信息独立于模型变量。
    // let WritingTask1Request { mut variables, bank_id, image_paths, unresolved_images, structured_visual } = request;
    let WritingTask1Request { mut variables, bank_id, image_paths, unresolved_images, structured_visual, analysis_approval } = request;
    if variables.get("essay").is_none_or(|value| value.trim().is_empty()) {
        return Err("请先提交作文，再开始批改。".into());
    }
    crate::store::require_generation(&*db.lock()?, &generation)?;
    let profile = load_text_model(db.inner(), None)?;
    // 2026-12-21：先核对接收方再读图。
    super::check_analysis_approval(analysis_approval.as_ref(), &profile)?;
    let supports_images = profile.parameters.task1_image_models.contains(&profile.model);
    let (images, reason) = if unresolved_images {
        (Vec::new(), "image_missing")
    } else if image_paths.is_empty() {
        (Vec::new(), "no_image")
    } else if !supports_images {
        (Vec::new(), "text_model")
    } else {
        let media_app = app.clone();
        match tauri::async_runtime::spawn_blocking(move || {
            chart_urls(media_app.state::<Database>().inner(), &bank_id, &image_paths)
        }).await {
            Ok(Ok(urls)) => (urls, ""),
            _ => (Vec::new(), "image_unavailable"),
        }
    };
    let (evidence, visual) = if !images.is_empty() {
        (VisualEvidence { kind: "images", image_count: images.len(), reason: None },
         format!("[原图] 本轮用户消息附带当前题目完整的 {} 张原图，请直接查看随消息附带的图像。", images.len()))
    } else if let Some(data) = structured_visual.filter(|value| value.is_object()) {
        let data = serde_json::to_string_pretty(&data).map_err(|error| error.to_string())?;
        if data.len() > 48 * 1024 { return Err("题目的结构化图表数据超过读取上限。".into()); }
        (VisualEvidence { kind: "structured", image_count: 0, reason: Some(reason) },
         format!("[题库提供的完整结构化数据] approximate=true 表示近似读数。没有提供图像。\n\n{data}"))
    } else {
        (VisualEvidence { kind: "none", image_count: 0, reason: Some(reason) },
         "[无可靠图表证据] 本轮没有可用原图或完整结构化数据。TA、原始均值和总分无法可靠评估，仍独立评价 CC、LR、GRA。".into())
    };
    variables.insert("visual".into(), visual);
    let (system, user, prompt_revisions) = prompts::writing_task1_templates(&app, prompt_files.inner(), &variables)?;
    crate::store::require_generation(&*db.lock()?, &generation)?;
    let completion = if images.is_empty() {
        generate_text(&profile, &[
            TextMessage { role: TextRole::System, content: system },
            TextMessage { role: TextRole::User, content: user },
        ]).await?
    } else {
        text_completion(openai_compatible::complete_with_images(&profile, &system, &user, &images).await?)?
    };
    Ok(WritingTask1Completion { completion, evidence, prompt_revisions, configured_model: profile.model })
}
