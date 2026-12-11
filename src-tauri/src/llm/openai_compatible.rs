// 2026-11-21：将 OpenAI 兼容请求、鉴权、超时和响应解析集中在适配器。
use std::time::Duration;

use reqwest::{redirect::Policy, Client};
use serde::{Deserialize, Serialize};

use super::{GenerationParameters, TextMessage, TextModel, TokenUsage};
// 2026-12-10：保留其他业务的纯文本序列化，Task 1 可发送带原图的内容数组。
use super::TextRole;

#[derive(Serialize)]
// struct ChatRequest<'a> {
// 2026-12-10：同一传输入口接受文本消息或图文消息。
struct ChatRequest<'a, Message> {
    model: &'a str,
    // messages: &'a [TextMessage],
    // 2026-12-10：兼容 OpenAI content 字符串和数组两种格式。
    messages: &'a [Message],
    stream: bool,
    // 2026-11-29：教师在已知支持的服务上使用 JSON 对象输出。
    #[serde(skip_serializing_if = "Option::is_none")]
    response_format: Option<serde_json::Value>,
    #[serde(flatten)]
    parameters: &'a GenerationParameters,
}

// 2026-12-10：图文消息只把题图放在对应的用户轮次。
#[derive(Serialize)]
struct VisualMessage<'a> {
    role: &'a TextRole,
    content: VisualContent<'a>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum VisualContent<'a> {
    Text(&'a str),
    Parts(Vec<VisualPart<'a>>),
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum VisualPart<'a> {
    Text { text: &'a str },
    ImageUrl { image_url: ImageUrl<'a> },
}

#[derive(Serialize)]
struct ImageUrl<'a> { url: &'a str }

fn visual_messages<'a>(system: &'a str, user: &'a str, urls: &'a [String]) -> [VisualMessage<'a>; 2] {
    let parts = std::iter::once(VisualPart::Text { text: user })
        .chain(urls.iter().map(|url| VisualPart::ImageUrl { image_url: ImageUrl { url } })).collect();
    [VisualMessage { role: &TextRole::System, content: VisualContent::Text(system) },
     VisualMessage { role: &TextRole::User, content: VisualContent::Parts(parts) }]
}

pub(super) async fn complete_with_images(
    profile: &TextModel, system: &str, user: &str, urls: &[String],
) -> Result<Reply, String> {
    complete_request(profile, &visual_messages(system, user, urls), &profile.parameters, None, false).await
}

// 2026-12-10：覆盖多张完整原图和旧文本轮次的协议形状。
#[cfg(test)]
#[test]
fn writes_original_chart_images_as_user_content_parts() {
    let images = vec!["data:image/png;base64,AAEC/w==".to_string(), "data:image/jpeg;base64,BAUGBw==".to_string()];
    let messages = visual_messages("Task 1 V2 Skill", "题目与作答", &images);
    let value = serde_json::to_value(&messages).unwrap();
    assert_eq!(value, serde_json::json!([
        {"role": "system", "content": "Task 1 V2 Skill"},
        {"role": "user", "content": [
            {"type": "text", "text": "题目与作答"},
            {"type": "image_url", "image_url": {"url": images[0]}},
            {"type": "image_url", "image_url": {"url": images[1]}}
        ]}
    ]));
}

#[derive(Deserialize)]
struct ChatResponse {
    model: Option<String>,
    choices: Vec<Choice>,
    usage: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct Choice {
    message: Message,
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
struct Message {
    content: Option<String>,
    reasoning_content: Option<String>,
}

pub(super) struct Reply {
    pub(super) content: Option<String>,
    pub(super) model: String,
    // 2026-11-29：教师报告把服务端返回型号与本机配置型号分开。
    pub(super) returned_model: Option<String>,
    pub(super) finish_reason: Option<String>,
    pub(super) has_reasoning: bool,
    pub(super) usage: Option<TokenUsage>,
}

fn request_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "文本模型请求超时。".into()
    } else if error.is_connect() {
        "无法连接模型服务，请检查 API 根地址与网络。".into()
    } else {
        "文本模型请求失败。".into()
    }
}

pub(super) async fn complete(
    profile: &TextModel,
    messages: &[TextMessage],
    parameters: &GenerationParameters,
) -> Result<Reply, String> {
    complete_with_limit(profile,messages,parameters,None,false).await
}

// 2026-11-28：仅教师请求应用响应字节上限，保留现有考官路径。
pub(super) async fn complete_with_limit(
    profile: &TextModel, messages: &[TextMessage], parameters: &GenerationParameters, byte_limit: Option<usize>, json_output: bool,
) -> Result<Reply,String> {
    // 2026-12-10：纯文本服务沿用同一网络行为与错误处理。
    complete_request(profile, messages, parameters, byte_limit, json_output).await
}

// 2026-12-10：复用已校验的模型地址、密钥与发送逻辑。
async fn complete_request(
    profile: &TextModel, messages: &[impl Serialize], parameters: &GenerationParameters,
    byte_limit: Option<usize>, json_output: bool,
) -> Result<Reply, String> {
    // 2026-12-10：历史或备份还原的模型配置在提交内容和密钥前重新校验。
    crate::store::ai_models::validate_text_endpoint(&profile.base_url)
        .map_err(|error| if byte_limit.is_some() { "MODEL_NOT_SENT".into() } else { error })?;
    let mut client = Client::builder()
        // 2026-11-21：构造 HTTP 超时时间时，将秒数无损扩展为 u64。
        .timeout(Duration::from_secs(u64::from(profile.timeout_seconds)))
        .redirect(Policy::none());
    // 2026-11-29：教师请求只按用户确认的次数派发。
    if byte_limit.is_some() { client = client.retry(reqwest::retry::never()); }
    let client = client.build().map_err(|_| if byte_limit.is_some() {
        "MODEL_NOT_SENT".to_string()
    } else { "无法初始化文本模型连接。".to_string() })?;
    let url = format!("{}/chat/completions", profile.base_url.trim_end_matches('/'));
    // let mut request = client.post(url).json(&ChatRequest { model: &profile.model, messages, stream: false,
    //     response_format: json_output.then(|| serde_json::json!({"type": "json_object"})), parameters });
    // 2026-12-10：能力配置只供本机选路，不作为未知参数传给模型。
    let mut provider_parameters = parameters.clone();
    provider_parameters.task1_image_models.clear();
    let mut request = client.post(url).json(&ChatRequest { model: &profile.model, messages, stream: false,
        response_format: json_output.then(|| serde_json::json!({"type": "json_object"})), parameters: &provider_parameters });
    if let Some(key) = &profile.api_key {
        request = request.bearer_auth(key);
    }
    let mut response = request.send().await.map_err(|error| {
        if byte_limit.is_some() && (error.is_builder() || error.is_connect()) {
            "MODEL_NOT_SENT".into()
        } else { request_error(error) }
    })?;
    let status = response.status();
    // 2026-11-21：上游错误正文可能回显业务消息或凭据，仅将状态码交给调用方。
    if !status.is_success() {
        if byte_limit.is_some() && status.is_client_error() {
            return Err(match status.as_u16() {
                400 | 413 | 422 => "MODEL_HTTP_BAD_REQUEST",
                401 | 403 => "MODEL_HTTP_AUTH",
                402 => "MODEL_HTTP_BALANCE",
                404 => "MODEL_HTTP_NOT_FOUND",
                429 => "MODEL_HTTP_RATE_LIMIT",
                _ => "MODEL_HTTP_REJECTED",
            }.into());
        }
        let reason = match status.as_u16() {
            401 | 403 => "请检查 API Key 与模型权限",
            404 => "请检查 API 根地址与模型名称",
            429 => "已达到服务限额，请检查额度或稍后重试",
            _ => "请检查模型配置与服务状态",
        };
        return Err(format!("模型服务返回 HTTP {}，{reason}。", status.as_u16()));
    }
    let body: ChatResponse = if let Some(limit) = byte_limit {
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(request_error)? {
            if bytes.len()+chunk.len()>limit { return Err("MODEL_RESPONSE_BUDGET".into()); }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes).map_err(|_| "MODEL_ENVELOPE_INVALID".to_owned())?
    } else {
        response.json().await.map_err(|error| {
            if error.is_timeout() { request_error(error) } else { "模型响应的格式不是标准的文本补全。".into() }
        })?
    };
    let choice = body.choices.into_iter().next().ok_or(if byte_limit.is_some() {
        "MODEL_CONTENT_MISSING"
    } else { "模型响应未包含补全结果。" })?;
    let returned_model = body.model.filter(|name| !name.trim().is_empty());
    Ok(Reply {
        content: choice.message.content.filter(|value| !value.trim().is_empty()),
        model: returned_model.clone().unwrap_or_else(|| profile.model.clone()),
        returned_model,
        finish_reason: choice.finish_reason,
        has_reasoning: choice.message.reasoning_content.is_some_and(|value| !value.trim().is_empty()),
        usage: body.usage.as_ref().and_then(TokenUsage::from_provider),
    })
}
