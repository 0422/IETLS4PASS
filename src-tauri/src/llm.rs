// 2026-11-21：业务只依赖文本请求与结果，连接配置由服务在请求开始时加载。
// 2026-11-22：业务请求只提供文档标识和模板使用的值。
use std::{collections::BTreeMap, time::Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::store::{ai_models::load_text_model, Database};
// 2026-11-22：每次调用从 Prompt 文档加载当前内容。
use crate::store::prompts::{self, PromptDocuments, MODEL_TEST_PROMPT, SYSTEM_PROMPT};

// 2026-12-03：同一次写作批改附带机器可读的拼写证据，兼容工作区内已复制或自定义的 Prompt。
const WRITING_SPELLING_ADDENDUM: &str = concat!(
    // 2026-12-21：即使工作区已有旧版模板，也能核对作文证据并独立重算四项均值。
    "\n\n第 1 节用四列 Markdown 表格，第一列依次只写 TR、CC、LR、GRA，第二列只写 0 至 9 的整数，",
    "第三列提供用反引号包围的原作文连续原句或短语作为证据及中文理由，第四列说明差距。",
    "证据不足可写无法评估。分数只出现在本节，单篇估分由程序核算，后续各节只给教学反馈。",
    "\n\n正式评分与可见 Markdown 正文沿用上面的写作 Skill 和批改要求。可见正文完整结束后，",
    "作为正文格式的唯一例外，另起一行输出 <!-- writing-spelling-errors -->，随后输出 JSON 数组。",
    "逐词检查整篇作文，列出每一处可确认的拼写错误，附录不受正文代表案例数量限制。",
    "每项包含字符串 wrong、correct、context。wrong 是作文中的实际错拼，correct 是同一词的正确拼写，",
    "context 是逐字复制自原作文且含 wrong 的连续句子或片段。相同错拼的不同语境分别列出。",
    "排除语法、词形、同义替换、措辞优化、大小写、标点及合法英美变体；没有可确认错误时输出 []。",
);

mod openai_compatible;
// 2026-12-10：Task 1 使用支持题图和证据元数据的独立批改入口。
pub mod writing_task1;
// 2026-11-21：语音转写与文本模型调用分离。
pub mod asr;

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct GenerationParameters {
    #[serde(skip_serializing_if = "Option::is_none")]
    temperature: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    top_p: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    thinking: Option<Thinking>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<ReasoningEffort>,
    // 2026-12-10：每个模型变体单独标记题图能力，仅用于本地选路。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    task1_image_models: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Thinking {
    #[serde(rename = "type")]
    mode: ThinkingMode,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum ThinkingMode {
    Enabled,
    Disabled,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum ReasoningEffort {
    None,
    Minimal,
    Low,
    Medium,
    High,
    Max,
    Xhigh,
    Ultra,
}

impl GenerationParameters {
    pub(crate) fn from_json(value: Value) -> Result<Self, String> {
        if !value.is_object() {
            return Err("默认生成参数必须是 JSON 对象。".into());
        }
        let params: Self = serde_json::from_value(value).map_err(|_| {
            "默认参数格式有误。支持 temperature、top_p、max_tokens、thinking 和 reasoning_effort。".to_string()
        })?;
        if params.temperature.is_some_and(|value| !(0.0..=2.0).contains(&value))
            || params.top_p.is_some_and(|value| !(0.0..=1.0).contains(&value))
            || params.max_tokens == Some(0) {
            return Err("temperature 应为 0–2，top_p 应为 0–1，max_tokens 应为正整数。".into());
        }
        // 2026-12-10：避免将空白或过大的本地图像能力列表存入连接配置。
        if params.task1_image_models.len() > 100 || params.task1_image_models.iter().any(|name| {
            name.is_empty() || name.trim() != name || name.len() > 200 || name.chars().any(char::is_control)
        }) {
            return Err("支持图像的模型列表包含无效的模型名。".into());
        }
        Ok(params)
    }
}

// 2026-11-21：运行时连接只在 Rust 内部使用，密钥不序列化至前端。
pub(crate) struct TextModel {
    pub(crate) connection_id: i64,
    pub(crate) base_url: String,
    pub(crate) model: String,
    // 2026-11-21：运行时连接采用与 SQLite 读写一致的超时类型。
    pub(crate) timeout_seconds: u32,
    pub(crate) parameters: GenerationParameters,
    pub(crate) api_key: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TextRole {
    System,
    User,
    Assistant,
}

#[derive(Deserialize, Serialize)]
pub struct TextMessage {
    pub role: TextRole,
    pub content: String,
}

// 2026-11-22：入口可按序叠加多个文档，业务消息只携带本轮数据。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
// 2026-12-20：每次汇总只接受启动时的模型目的地与两份模板版本，密钥留在后端。
pub struct TextRequest {
    // 2026-12-21：仅用于评分前核对接收连接，不加入外发消息。
    analysis_approval: Option<AnalysisApproval>,
    summary_target: Option<SummaryTarget>,
    // 2026-12-19：阅读单篇分析只接受用户这次预览过的模型和交卷版本。
    reading_approval: Option<ReadingApproval>,
    #[serde(default)]
    prompt_ids: Vec<String>,
    #[serde(default)]
    variables: BTreeMap<String, String>,
    #[serde(default)]
    messages: Vec<TextMessage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SummaryTarget {
    id: i64,
    base_url: String,
    model: String,
    prompt_revisions: BTreeMap<String, String>,
}

// 2026-12-21：在实际发送时核对用户确认的连接，阻止确认期间切换到其他服务。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AnalysisApproval {
    id: i64,
    base_url: String,
    model: String,
}

fn check_analysis_approval(approval: Option<&AnalysisApproval>, profile: &TextModel) -> Result<(), String> {
    let target = approval.ok_or("请先确认本次分析的资料范围和接收模型。")?;
    if target.id != profile.connection_id || target.base_url != profile.base_url || target.model != profile.model {
        return Err("接收模型已变化，请重新确认分析。".into());
    }
    Ok(())
}

impl SummaryTarget {
    fn check_model(&self, profile: &TextModel) -> Result<(), String> {
        if self.id != profile.connection_id || self.base_url != profile.base_url || self.model != profile.model {
            return Err("汇总已停止。模型连接、服务地址或模型已变化，请核对后重新汇总。".into());
        }
        Ok(())
    }
}

// 2026-12-19：只传接收方的公开标识，不把连接凭据交给前端或放入模型消息。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReadingApproval {
    id: i64,
    base_url: String,
    model: String,
    record_id: String,
    source_hash: String,
}

fn check_reading_approval(connection: &rusqlite::Connection, approval: Option<&ReadingApproval>, profile: &TextModel) -> Result<(), String> {
    let approval = approval.ok_or("请先确认本次阅读分析的资料范围和接收模型。")?;
    if approval.id != profile.connection_id || approval.base_url != profile.base_url || approval.model != profile.model {
        return Err("接收模型已变化，请核对服务地址和模型后重新确认。".into());
    }
    crate::store::reading::check_analysis_source(connection, &approval.record_id, &approval.source_hash)
}

// 2026-12-19：确认只适用于选定的连接、地址、模型和交卷版本，全程不联网。
// 2026-12-20：任一接收方字段变化都不得进入下一批。
#[test]
fn summary_destination_matches_the_dispatched_profile() {
    let mut profile = TextModel {
        connection_id: 1, base_url: "http://localhost".into(), model: "mock".into(),
        timeout_seconds: 10, parameters: GenerationParameters::default(), api_key: None,
    };
    let target = SummaryTarget { id: 1, base_url: profile.base_url.clone(), model: profile.model.clone(),
        prompt_revisions: BTreeMap::new() };
    target.check_model(&profile).unwrap();
    // 2026-12-21：验证分析接收方必须经过确认，并绑定当次实际发送的模型和地址。
    let approval = AnalysisApproval { id: 1, base_url: profile.base_url.clone(), model: profile.model.clone() };
    assert!(check_analysis_approval(None, &profile).is_err());
    check_analysis_approval(Some(&approval), &profile).unwrap();
    profile.model.push('2');
    assert!(check_analysis_approval(Some(&approval), &profile).is_err());
    assert!(target.check_model(&profile).is_err());
    profile.model = target.model.clone();
    profile.base_url.push_str("/other");
    assert!(check_analysis_approval(Some(&approval), &profile).is_err());
    assert!(target.check_model(&profile).is_err());
    profile.base_url = target.base_url.clone();
    profile.connection_id = 2;
    assert!(check_analysis_approval(Some(&approval), &profile).is_err());
    assert!(target.check_model(&profile).is_err());
}

#[test]
fn reading_approval_is_bound_to_destination_and_submission() {
    let db = rusqlite::Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../migrations/001_practice.sql")).unwrap();
    db.execute("INSERT INTO practice_records VALUES ('r','t',?1)", [
        r#"{"kind":"reading","readingSourceHash":"v1","details":[{}]}"#
    ]).unwrap();
    let profile = TextModel {
        connection_id: 1, base_url: "http://localhost".into(), model: "mock".into(),
        timeout_seconds: 10, parameters: GenerationParameters::default(), api_key: None,
    };
    let mut approval = ReadingApproval {
        id: 1, base_url: profile.base_url.clone(), model: profile.model.clone(),
        record_id: "r".into(), source_hash: "v1".into(),
    };
    let check = |a| check_reading_approval(&db, a, &profile);
    assert!(check(None).is_err());
    assert!(check(Some(&approval)).is_ok());
    approval.id = 2;
    assert!(check_reading_approval(&db, Some(&approval), &profile).is_err());
    approval.id = 1;
    approval.model = "other".into();
    assert!(check_reading_approval(&db, Some(&approval), &profile).is_err());
    approval.model = profile.model.clone();
    approval.base_url.push_str("/other");
    assert!(check_reading_approval(&db, Some(&approval), &profile).is_err());
    approval.base_url = profile.base_url.clone();
    approval.source_hash = "changed".into();
    assert!(check_reading_approval(&db, Some(&approval), &profile).is_err());
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextCompletion {
    pub content: String,
    pub model: String,
    pub finish_reason: Option<String>,
}

// 2026-11-21：写作、口语等业务可调用此入口，每次读取当前已保存的连接。
// 2026-11-22：仅模型服务内部能发送已组合的完整提示词。
// async fn generate_text(db: &Database, messages: &[TextMessage]) -> Result<TextCompletion, String> {
// 2026-12-08：虚拟助手使用独立的业务提示词，复用当前启用的文本连接。
// pub(crate) async fn generate_text(db: &Database, messages: &[TextMessage]) -> Result<TextCompletion, String> {
// 2026-12-10：助手整轮共用经过确认的模型连接，补充历史时也使用同一目的地。
pub(crate) async fn generate_text(profile: &TextModel, messages: &[TextMessage]) -> Result<TextCompletion, String> {
    if !messages.iter().any(|message| !message.content.trim().is_empty()) {
        return Err("请提供要发送给文本模型的消息。".into());
    }
    // let profile = load_text_model(db, None)?;
    // let reply = openai_compatible::complete(&profile, messages, &profile.parameters).await?;
    // 2026-12-10：用本轮已读取的连接和参数发送。
    let reply = openai_compatible::complete(profile, messages, &profile.parameters).await?;
    // 2026-12-10：有题图的写作回复复用相同的正文与截断处理。
    text_completion(reply)
}

// 2026-12-10：文本和图文返回同一补全类型。
fn text_completion(reply: openai_compatible::Reply) -> Result<TextCompletion, String> {
    let content = reply.content.ok_or_else(|| {
        if reply.finish_reason.as_deref() == Some("length") {
            "回复达到输出长度上限，请增加 max_tokens 后重试。".to_string()
        } else {
            "文本模型未返回可用的正文。".to_string()
        }
    })?;
    Ok(TextCompletion { content, model: reply.model, finish_reason: reply.finish_reason })
}

// 2026-11-28：以服务端实际返回的计数为准，兼容省略用量字段的提供商。
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TokenUsage {
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub total_tokens: Option<u64>,
}

impl TokenUsage {
    fn from_provider(value: &serde_json::Value) -> Option<Self> {
        let tokens = |key| value[key].as_u64();
        let usage = Self { prompt_tokens: tokens("prompt_tokens"), completion_tokens: tokens("completion_tokens"),
            total_tokens: tokens("total_tokens") };
        (usage.prompt_tokens.is_some() || usage.completion_tokens.is_some() || usage.total_tokens.is_some()).then_some(usage)
    }
}

// 2026-11-29：只对识别出的官方 DeepSeek 长上下文模型启用对应的请求选项。
pub(crate) fn deepseek_long_context(origin: &str, model: &str) -> bool {
    origin == "https://api.deepseek.com" &&
        matches!(model, "deepseek-flash" | "deepseek-v4-pro" | "deepseek-v4-flash" | "deepseek-v4-flash-vision-exp")
}

// 2026-11-29：给听力报告留出结构化正文空间，同时尊重用户显式保存的推理设置。
pub(crate) async fn complete_teacher_text(profile: &TextModel, messages: &[TextMessage], byte_limit: usize)
    -> Result<(Option<String>, Option<TokenUsage>, Option<String>, Option<String>), String> {
    let deepseek = reqwest::Url::parse(&profile.base_url)
        .is_ok_and(|url| deepseek_long_context(&url.origin().ascii_serialization(), &profile.model));
    let mut parameters = profile.parameters.clone();
    let limit = if deepseek { 8192 } else { 4096 };
    parameters.max_tokens = Some(parameters.max_tokens.unwrap_or(limit).min(limit));
    if deepseek && parameters.thinking.is_none() && parameters.reasoning_effort.is_none() {
        parameters.thinking = Some(Thinking { mode: ThinkingMode::Disabled });
    }
    let reply = openai_compatible::complete_with_limit(profile, messages, &parameters, Some(byte_limit), deepseek).await?;
    Ok((reply.content, reply.usage, reply.returned_model, reply.finish_reason))
}

#[tauri::command]
// 2026-11-22：统一加载系统文档与指定业务文档，再发送会话消息。
pub async fn generate_llm_text(
    // 2026-12-19：包括分批汇总在内的后续调用不能改用新工作区。
    generation: String,
    app: AppHandle, db: State<'_, Database>, prompt_files: State<'_, PromptDocuments>, request: TextRequest,
) -> Result<TextCompletion, String> {
    if request.messages.iter().any(|message| matches!(&message.role, TextRole::System)) {
        return Err("系统提示词请通过 Prompt 文档配置。".into());
    }
    if request.prompt_ids.iter().any(|id| matches!(id.as_str(), prompts::TEACHER_SYSTEM | prompts::TEACHER_REPAIR | prompts::TEACHER_LISTENING)) {
        return Err("教师 Prompt 由教师任务加载。".into());
    }
    // 2026-12-19：绑定实际发送使用的连接快照，避免确认期间切换模型后误发。
    let reading = request.prompt_ids.iter().any(|id| id == "reading-analysis.md");
    let ids = std::iter::once(SYSTEM_PROMPT).chain(request.prompt_ids.iter().map(String::as_str));
    // let system = prompts::compose(&app, prompt_files.inner(), ids, &request.variables)?;
    // 2026-12-03：仅原有写作单次分析附加证据输出，词表整理不经过此入口。
    // let mut system = prompts::compose(&app, prompt_files.inner(), ids, &request.variables)?;
    // 2026-12-20：汇总批次与最后一次归纳都使用相同的版本约束。
    let summary = if request.prompt_ids.iter().any(|id| id == "study-summary.md") {
        if request.prompt_ids.len() != 1 { return Err("汇总只能使用学情汇总模板。".into()); }
        Some(request.summary_target.as_ref().ok_or("汇总缺少接收模型和模板版本。")?)
    } else { None };
    let mut system = prompts::compose_checked(&app, prompt_files.inner(), ids, &request.variables,
        summary.map(|target| &target.prompt_revisions))?;
    if request.prompt_ids.iter().any(|id| id.as_str() == prompts::WRITING_COACH) {
        // 2026-12-21：旧版工作区模板没有目标占位符时，仍仅将用户目标用于教学。
        if let Some(target) = request.variables.get("target_band").and_then(|s| s.parse::<f64>().ok())
            .filter(|value| (0.0..=9.0).contains(value)) {
            system.push_str(&format!("\n教学目标 {target:.1}，仅影响复练建议，严禁影响评分。"));
        }
        system.push_str(WRITING_SPELLING_ADDENDUM);
    }
    // 2026-12-21：文本分析只评价有文字依据的内容，口语训练建议按目标给出再次作答的检验方法。
    if request.prompt_ids.iter().any(|id| id == "speaking-analysis.md") {
        system.push_str("\n仅收到问答文字，basis 表示键入、手动听写或语音转写来源。严禁推断真实发音、停顿、语速或给出口语总分。请引用原句，给出一个能在同题重答时验证的具体修改目标和检查标准。");
        if let Some(target) = request.variables.get("target_band").and_then(|s| s.parse::<f64>().ok())
            .filter(|value| (0.0..=9.0).contains(value)) {
            system.push_str(&format!("\n口语练习目标 {target:.1}，只用于分层教学。"));
        }
    }
    let mut messages = Vec::with_capacity(request.messages.len() + 1);
    if !system.is_empty() {
        messages.push(TextMessage { role: TextRole::System, content: system });
    }
    messages.extend(request.messages);
    // generate_text(db.inner(), &messages).await
    // 2026-12-10：通用文本入口先从数据库读取当前模型，再把模型配置传给发送函数。
    let profile = load_text_model(db.inner(), None)?;
    // generate_text(&profile, &messages).await
    crate::store::require_generation(&*db.lock()?, &generation)?;
    if reading {
        check_reading_approval(&*db.lock()?, request.reading_approval.as_ref(), &profile)?;
    }
    // 2026-12-21：仅对单次写作/口语评价校验；不影响普通考官问答、助手和学情汇总。
    // 2026-12-21：追问也要使用用户本轮允许的接收者，切换连接后需重新确认。
    // if request.prompt_ids.iter().any(|id| matches!(id.as_str(), prompts::WRITING_COACH | "speaking-analysis.md")) {
    if request.prompt_ids.iter().any(|id| matches!(id.as_str(), prompts::WRITING_COACH | "speaking-analysis.md" | "speaking-examiner.md")) {
        check_analysis_approval(request.analysis_approval.as_ref(), &profile)?;
    }
    // let result = generate_text(&profile, &messages).await?;
    // 2026-12-20：Task 2 空响应仍回传模型与终止原因，由批改页保存失败回执。
    // let result = if request.prompt_ids.iter().any(|id| id.as_str() == prompts::WRITING_COACH) {
    // 2026-12-20：核对即将发送的模型快照，复用分块读取限制，避免超大响应先进入 JSON 解析。
    let result = if let Some(target) = summary {
        target.check_model(&profile)?;
        let reply = openai_compatible::complete_with_limit(&profile, &messages, &profile.parameters,
            Some(2 * 1024 * 1024), false).await.map_err(|error| match error.as_str() {
                "MODEL_RESPONSE_BUDGET" => "单次汇总响应超过 2 MiB，已停止。".to_owned(),
                "MODEL_ENVELOPE_INVALID" => "汇总响应格式无效。".to_owned(),
                _ => error,
            })?;
        text_completion(reply)?
    } else if request.prompt_ids.iter().any(|id| id.as_str() == prompts::WRITING_COACH) {
        let reply = openai_compatible::complete(&profile, &messages, &profile.parameters).await?;
        TextCompletion { content: reply.content.unwrap_or_default(), model: reply.model, finish_reason: reply.finish_reason }
    } else {
        generate_text(&profile, &messages).await?
    };
    crate::store::require_generation(&*db.lock()?, &generation)?;
    Ok(result)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelTest {
    model: String,
    elapsed_ms: u64,
    has_text: bool,
}

// 2026-11-21：连接测试通过相同的文本接口验证指定连接，使用固定短消息。
#[tauri::command]
// 2026-11-22：连接测试也从 Markdown 读取提示词，保留测试所选连接的行为。
pub async fn test_ai_model(
    app: AppHandle, db: State<'_, Database>, prompt_files: State<'_, PromptDocuments>, id: i64,
) -> Result<ModelTest, String> {
    let profile = load_text_model(db.inner(), Some(id))?;
    // 2026-11-22：只使用模型连通性测试专用文档。
    let content = prompts::compose(&app, prompt_files.inner(), [MODEL_TEST_PROMPT], &BTreeMap::new())?;
    if content.is_empty() { return Err("AI 模型连接测试提示词为空。".into()); }
    let messages = [TextMessage { role: TextRole::User, content }];
    let mut parameters = profile.parameters.clone();
    parameters.max_tokens = Some(256);
    let started = Instant::now();
    let reply = openai_compatible::complete(&profile, &messages, &parameters).await?;
    let has_text = reply.content.is_some();
    if !has_text && !reply.has_reasoning {
        return Err("模型已响应，但测试未收到正文或推理内容。".into());
    }
    Ok(ModelTest { model: reply.model, elapsed_ms: started.elapsed().as_millis() as u64, has_text })
}
