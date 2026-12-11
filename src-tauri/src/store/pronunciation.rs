// 2026-12-03：复用现有 SQLite 文档表，隔离发音模型配置、密钥和追加式练习记录。
use std::{collections::HashMap, sync::Mutex, time::Duration};

use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{redirect::Policy, Client, Url};
// use rusqlite::{params, Connection};
// 2026-12-10：凭据读取允许当前模型尚未保存密钥。
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
// use tauri::{ipc::Response, State};
// 2026-12-10：发音纠正从应用状态复用口语的 Pronunciada 服务。
use tauri::{ipc::Response, AppHandle, Manager, Runtime, State};

use super::{key, message, pronunciation_secret, reading::{document, write_document}, speaking::recording_bytes, CommandResult, Database};
// 2026-12-10：内置模型和口语共享 Pronunciada 的运行环境、版本与推理进程。
use super::speaking_pronunciation::{SpeakingPronunciation, ENGINE_VERSION};

pub(super) const ATTEMPTS: &str = "pronunciation-attempts";
pub(super) const AUDIO: &str = "pronunciation-audio";
pub(super) const PRIVATE: &str = "pronunciation-private";
pub(super) const SETTINGS: &str = "pronunciation-models";
const CAPABILITIES: &[&str] = &["overall", "word", "syllable", "phoneme", "lexicalStress", "sentenceStress",
    "reduction", "linking", "assimilation", "elision", "unreleasedStop", "flap", "intonation", "phrasing"];
// 2026-12-10：固定内置模型的标识，保存选择时无需写入可编辑的服务配置。
const PRONUNCIADA_PROVIDER: &str = "pronunciada";
const PRONUNCIADA_ID: &str = "builtin-pronunciada";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    id: String,
    name: String,
    provider_id: String,
    endpoint: String,
    model: String,
    version: String,
    timeout_seconds: u64,
    enabled: bool,
    parameters: serde_json::Map<String, Value>,
    capabilities: HashMap<String, String>,
    #[serde(default)]
    has_key: bool,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    selected_id: Option<String>,
    models: Vec<Model>,
}

// 2026-12-10：对外提供内置模型，仅声明评估响应中有对应字段的能力。
impl Settings {
    fn with_builtin(mut self) -> Self {
        self.models.retain(|model| model.id != PRONUNCIADA_ID);
        self.models.push(Model {
            id: PRONUNCIADA_ID.into(), name: "Pronunciada（本机）".into(), provider_id: PRONUNCIADA_PROVIDER.into(),
            endpoint: String::new(), model: PRONUNCIADA_PROVIDER.into(), version: ENGINE_VERSION.into(),
            timeout_seconds: 150, enabled: true, parameters: Default::default(), has_key: false,
            capabilities: CAPABILITIES.iter().map(|&id| {
                let support = if matches!(id, "overall" | "word" | "phoneme" | "lexicalStress") { "supported" } else { "unsupported" };
                (id.to_owned(), support.to_owned())
            }).collect(),
        });
        self
    }
}

fn settings(connection: &Connection) -> CommandResult<Settings> {
    let mut settings: Settings = document(connection, "settings", SETTINGS)?
        .map(serde_json::from_value).transpose().map_err(message)?.unwrap_or_default();
    for model in &mut settings.models {
        // model.has_key = document(connection, PRIVATE, &model.id)?.is_some();
        // 2026-12-10：只显示与当前模型地址匹配的本机密钥。
        model.has_key = ciphertext(connection, model)?.is_some();
    }
    Ok(settings)
}

fn write_settings(connection: &Connection, settings: &Settings) -> CommandResult<()> {
    write_document(connection, "settings", SETTINGS, &serde_json::to_value(settings).map_err(message)?)
}

// 2026-12-10：密钥与地址绑定，恢复含相同标识的其他模型时不会串用。
fn ciphertext(connection: &Connection, model: &Model) -> CommandResult<Option<String>> {
    connection.query_row("SELECT ciphertext FROM pronunciation_credentials WHERE model_id = ?1 AND provider_id = ?2 AND endpoint = ?3",
        params![model.id, model.provider_id, model.endpoint], |row| row.get(0)).optional().map_err(message)
}

// fn read_secret(connection: &Connection, id: &str) -> CommandResult<Option<String>> {
//     document(connection, PRIVATE, id)?.map(|value| {
//         let encrypted = STANDARD.decode(value.as_str().ok_or("评估密钥格式无效。")?).map_err(|_| "评估密钥格式无效。")?;
// 2026-12-10：从独立凭据表获取当前地址的密文后再解密。
fn read_secret(connection: &Connection, model: &Model) -> CommandResult<Option<String>> {
    ciphertext(connection, model)?.map(|value| {
        let encrypted = STANDARD.decode(value).map_err(|_| "评估密钥格式无效。")?;
        String::from_utf8(pronunciation_secret::transform(&encrypted, false)?)
            .map_err(|_| "评估密钥格式无效。".into())
    }).transpose()
}

fn remove_secret(connection: &Connection, id: &str) -> CommandResult<()> {
    // connection.execute("DELETE FROM workspace_documents WHERE collection = ?1 AND id = ?2", params![PRIVATE, id]).map_err(message)?;
    // 2026-12-10：显式删除才清理该模型的所有本机凭据。
    connection.execute("DELETE FROM pronunciation_credentials WHERE model_id = ?1", [id]).map_err(message)?;
    Ok(())
}

fn endpoint(model: &Model) -> CommandResult<Url> {
    let mut url = Url::parse(&model.endpoint).map_err(|_| "服务地址无效。")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if (url.scheme() != "https" && !(model.provider_id != "remote" && local && url.scheme() == "http"))
        || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some() {
        return Err("请填写 HTTPS 服务地址，本机推理服务可使用回环 HTTP 地址。".into());
    }
    if !url.path().ends_with('/') { url.set_path(&format!("{}/", url.path())); }
    Ok(url)
}

// 2026-12-03：注册通用 JSON 协议和后续专用适配器 ID，未实施的适配器不会发出请求。
enum Provider { Json, Reserved }
trait PronunciationAssessmentProvider {
    fn ensure_ready(&self) -> CommandResult<()>;
    fn health_request(&self, model: &Model) -> CommandResult<reqwest::RequestBuilder>;
    fn assessment_request(&self, model: &Model, request: &AssessmentRequest, audio: &Value) -> CommandResult<reqwest::RequestBuilder>;
    fn decode_assessment(&self, result: Value, model: &Model, request: &AssessmentRequest) -> CommandResult<Value>;
}

impl PronunciationAssessmentProvider for Provider {
    fn ensure_ready(&self) -> CommandResult<()> {
        match self {
            Self::Json => Ok(()),
            Self::Reserved => Err("此 Provider 尚未接入。".into()),
        }
    }
    fn health_request(&self, model: &Model) -> CommandResult<reqwest::RequestBuilder> {
        self.ensure_ready()?;
        let url = endpoint(model)?.join("health").map_err(|_| "服务地址无效。")?;
        Ok(client(model)?.get(url).query(&[("model", &model.model), ("version", &model.version)]))
    }
    fn assessment_request(&self, model: &Model, request: &AssessmentRequest, audio: &Value) -> CommandResult<reqwest::RequestBuilder> {
        self.ensure_ready()?;
        let url = endpoint(model)?.join("assess").map_err(|_| "服务地址无效。")?;
        let body = json!({ "schemaVersion": 1, "audioWavBase64": audio["wav"], "reference": request.reference,
            "locale": request.locale, "ruleIds": request.rule_ids, "requiredCapabilities": request.required,
            "model": model.model, "version": model.version, "parameters": model.parameters });
        Ok(client(model)?.post(url).json(&body))
    }
    fn decode_assessment(&self, result: Value, model: &Model, request: &AssessmentRequest) -> CommandResult<Value> {
        self.ensure_ready()?;
        normalize(result, model, request)
    }
}

fn provider(id: &str) -> CommandResult<Provider> {
    match id {
        "local" | "remote" | "gop" | "continuous" => Ok(Provider::Json),
        "speechace" | "calliphon" => Ok(Provider::Reserved),
        _ => Err("未知的发音评估 Provider。".into()),
    }
}

fn valid_capabilities(capabilities: &HashMap<String, String>) -> bool {
    capabilities.iter().all(|(id, status)| CAPABILITIES.contains(&id.as_str())
        && matches!(status.as_str(), "supported" | "unsupported" | "unverified"))
}

// 2026-12-03：可导出的普通参数拒绝常用凭据字段，密钥通过 DPAPI 单独保存。
fn contains_credential(value: &Value) -> bool {
    if let Some(fields) = value.as_object() {
        return fields.iter().any(|(name, value)| {
            let name: String = name.chars().filter(|character| character.is_ascii_alphanumeric())
                .map(|character| character.to_ascii_lowercase()).collect();
            matches!(name.as_str(), "apikey" | "token" | "accesstoken" | "password" | "clientsecret" | "authorization" | "secret")
                || contains_credential(value)
        });
    }
    value.as_array().is_some_and(|items| items.iter().any(contains_credential))
}

fn validate_model(model: &Model) -> CommandResult<Provider> {
    key(&model.id)?;
    // 2026-12-10：给内置模型保留标识，避免自定义条目覆盖本机评分路径。
    if model.id == PRONUNCIADA_ID { return Err("内置评估模型无需编辑。".into()); }
    if model.name.trim().is_empty() || model.name.len() > 200 || model.model.len() > 200 || model.version.len() > 120
        || !(1..=120).contains(&model.timeout_seconds) || !valid_capabilities(&model.capabilities) {
        return Err("请检查模型名称、版本、超时及能力配置。".into());
    }
    if contains_credential(&Value::Object(model.parameters.clone())) {
        return Err("请将凭据填入 API Key，其他参数仅用于保存普通配置。".into());
    }
    endpoint(model)?;
    provider(&model.provider_id)
}

#[tauri::command]
pub fn pronunciation_settings(db: State<'_, Database>) -> CommandResult<Settings> {
    // settings(&*db.lock()?)
    // 2026-12-10：设置页和练习大厅可以直接选择内置模型。
    settings(&*db.lock()?).map(Settings::with_builtin)
}

#[tauri::command]
pub fn save_pronunciation_model(db: State<'_, Database>, mut model: Model, api_key: Option<String>) -> CommandResult<Settings> {
    validate_model(&model)?;
    let mut connection = db.lock()?;
    let tx = connection.transaction().map_err(message)?;
    let mut config = settings(&tx)?;
    if let Some(previous) = config.models.iter().find(|item| item.id == model.id) {
        if previous.provider_id != model.provider_id || previous.endpoint != model.endpoint || previous.model != model.model
            || previous.version != model.version || previous.parameters != model.parameters {
            model.capabilities.clear();
        }
        if (previous.provider_id != model.provider_id || previous.endpoint != model.endpoint) && api_key.is_none() {
            remove_secret(&tx, &model.id)?;
        }
    } else {
        model.capabilities.clear();
    }
    if let Some(secret) = api_key {
        model.capabilities.clear();
        if secret.len() > 4096 { return Err("评估密钥过长。".into()); }
        if secret.is_empty() {
            remove_secret(&tx, &model.id)?;
        } else {
            let encrypted = pronunciation_secret::transform(secret.as_bytes(), true)?;
            // write_document(&tx, PRIVATE, &model.id, &json!(STANDARD.encode(encrypted)))?;
            // 2026-12-10：密钥在独立表中覆盖相同模型和地址的记录。
            tx.execute("INSERT INTO pronunciation_credentials (model_id, provider_id, endpoint, ciphertext) VALUES (?1, ?2, ?3, ?4)
                ON CONFLICT(model_id, provider_id, endpoint) DO UPDATE SET ciphertext = excluded.ciphertext",
                params![model.id, model.provider_id, model.endpoint, STANDARD.encode(encrypted)]).map_err(message)?;
        }
    }
    // model.has_key = document(&tx, PRIVATE, &model.id)?.is_some();
    // 2026-12-10：向设置页返回当前模型地址的密钥状态。
    model.has_key = ciphertext(&tx, &model)?.is_some();
    if !model.enabled && config.selected_id.as_deref() == Some(&model.id) { config.selected_id = None; }
    if let Some(previous) = config.models.iter_mut().find(|item| item.id == model.id) {
        *previous = model;
    } else {
        config.models.push(model);
    }
    write_settings(&tx, &config)?;
    tx.commit().map_err(message)?;
    // Ok(config)
    // 2026-12-10：保存自定义模型后，返回列表继续包含内置项。
    Ok(config.with_builtin())
}

#[tauri::command]
pub fn delete_pronunciation_model(db: State<'_, Database>, id: String) -> CommandResult<Settings> {
    // 2026-12-10：内置模型随应用提供，删除操作只针对自定义模型。
    if id == PRONUNCIADA_ID { return Err("内置评估模型随应用提供。".into()); }
    let mut connection = db.lock()?;
    let tx = connection.transaction().map_err(message)?;
    let mut config = settings(&tx)?;
    config.models.retain(|model| model.id != id);
    if config.selected_id.as_deref() == Some(&id) { config.selected_id = None; }
    remove_secret(&tx, &id)?;
    write_settings(&tx, &config)?;
    tx.commit().map_err(message)?;
    // Ok(config)
    // 2026-12-10：删除自定义模型后，返回列表继续包含内置项。
    Ok(config.with_builtin())
}

#[tauri::command]
pub fn select_pronunciation_model(db: State<'_, Database>, id: Option<String>) -> CommandResult<Settings> {
    let connection = db.lock()?;
    let mut config = settings(&connection)?;
    // if id.as_ref().is_some_and(|id| !config.models.iter().any(|model| model.id == *id && model.enabled)) {
    // 2026-12-10：内置模型与启用的自定义模型都可以被选中。
    if id.as_ref().is_some_and(|id| id != PRONUNCIADA_ID && !config.models.iter().any(|model| model.id == *id && model.enabled)) {
        return Err("该模型未启用或已删除。".into());
    }
    config.selected_id = id;
    write_settings(&connection, &config)?;
    // Ok(config)
    // 2026-12-10：切换模型后立即返回内置项和已保存的选择。
    Ok(config.with_builtin())
}

fn client(model: &Model) -> CommandResult<Client> {
    Client::builder().timeout(Duration::from_secs(model.timeout_seconds))
        .redirect(Policy::none()).build().map_err(|_| "无法初始化发音评估连接。".into())
}

async fn request_json(request: reqwest::RequestBuilder, secret: Option<String>) -> CommandResult<Value> {
    let request = if let Some(secret) = secret { request.bearer_auth(secret) } else { request };
    let network_error = |error: reqwest::Error| if error.is_timeout() { "发音评估请求超时。".to_owned() }
        else { "无法连接发音评估服务。".to_owned() };
    let mut response = request.send().await.map_err(network_error)?;
    if !response.status().is_success() { return Err(format!("发音评估服务返回 HTTP {}。", response.status().as_u16())); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if bytes.len() + chunk.len() > 2_000_000 { return Err("发音评估响应过大。".into()); }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "发音评估响应格式无效。".into())
}

#[tauri::command]
// pub async fn test_pronunciation_model(db: State<'_, Database>, id: String) -> CommandResult<Settings> {
// 2026-12-10：内置模型可借助口语服务检查运行环境，自定义模型继续使用健康检查接口。
pub async fn test_pronunciation_model<R: Runtime>(app: AppHandle<R>, db: State<'_, Database>, id: String) -> CommandResult<Settings> {
    if id == PRONUNCIADA_ID {
        let service = app.try_state::<SpeakingPronunciation>().ok_or("本机发音评估服务未初始化。")?;
        service.prepare(&app).await?;
        return pronunciation_settings(db);
    }
    let (model, secret) = {
        let connection = db.lock()?;
        let model = settings(&connection)?.models.into_iter().find(|item| item.id == id).ok_or("找不到评估模型。")?;
        // let secret = read_secret(&connection, &id)?;
        // 2026-12-10：连接检查只能读取与模型当前地址匹配的密钥。
        let secret = read_secret(&connection, &model)?;
        (model, secret)
    };
    let request = provider(&model.provider_id)?.health_request(&model)?;
    let result = request_json(request, secret).await?;
    let capabilities: HashMap<String, String> = serde_json::from_value(result["capabilities"].clone())
        .map_err(|_| "服务未返回可识别的评估能力。")?;
    if result["schemaVersion"] != 1 || !valid_capabilities(&capabilities) { return Err("评估服务协议或能力无效。".into()); }
    let connection = db.lock()?;
    let mut config = settings(&connection)?;
    let current = config.models.iter_mut().find(|item|
        item.id == id && item.provider_id == model.provider_id && item.endpoint == model.endpoint && item.model == model.model
            && item.version == model.version && item.parameters == model.parameters).ok_or("模型配置已更改，请重新测试。")?;
    current.capabilities = capabilities;
    write_settings(&connection, &config)?;
    // Ok(config)
    // 2026-12-10：测试自定义模型后，返回列表继续包含内置项。
    Ok(config.with_builtin())
}

// 2026-12-03：录音和作答一次性写入，列表只加载作答元数据，重练使用新 ID。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttemptInput {
    id: String,
    exercise_id: String,
    answer: Option<u32>,
    correct: Option<bool>,
    recording: Option<String>,
}

#[tauri::command]
pub fn save_pronunciation_attempt(db: State<'_, Database>, input: AttemptInput) -> CommandResult<Value> {
    key(&input.id)?;
    key(&input.exercise_id)?;
    if input.answer.is_some() != input.correct.is_some() { return Err("听辨作答资料不完整。".into()); }
    let mut connection = db.lock()?;
    let tx = connection.transaction().map_err(message)?;
    if let Some(existing) = document(&tx, ATTEMPTS, &input.id)? { return Ok(existing); }
    let mut value = json!({ "id": input.id, "exerciseId": input.exercise_id, "createdAt": timestamp()? });
    if let Some(answer) = input.answer {
        value["answer"] = json!(answer);
        value["correct"] = json!(input.correct);
    }
    if let Some(recording) = input.recording {
        recording_bytes(&recording)?;
        write_document(&tx, AUDIO, &input.id, &json!({ "wav": recording }))?;
        value["audioId"] = json!(input.id);
    }
    write_document(&tx, ATTEMPTS, &input.id, &value)?;
    tx.commit().map_err(message)?;
    Ok(value)
}

fn timestamp() -> CommandResult<String> {
    time::OffsetDateTime::now_utc().format(&time::format_description::well_known::Rfc3339).map_err(message)
}

#[tauri::command]
pub fn read_pronunciation_audio(db: State<'_, Database>, id: String) -> CommandResult<Response> {
    key(&id)?;
    let value = document(&*db.lock()?, AUDIO, &id)?.ok_or("发音练习录音已不可用。")?;
    Ok(Response::new(recording_bytes(value["wav"].as_str().ok_or("录音格式无效。")?)?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssessmentRequest {
    request_id: String,
    attempt_id: String,
    // 2026-12-10：保存录音期间模型被切换时，请求可以识别并阻止用途变化。
    model_id: Option<String>,
    reference: String,
    locale: String,
    rule_ids: Vec<String>,
    required: Vec<String>,
}

// 2026-12-03：记录运行中的请求，切换全局选择时进行中的请求持有原配置。
#[derive(Default)]
pub struct PronunciationAssessmentService(Mutex<HashMap<String, tokio::task::AbortHandle>>);

// 2026-12-10：Pronunciada 的评分为 0–1，统一结果使用百分制；概率仍以 0–1 保存。
fn score_percent(value: &Value) -> Option<f64> {
    value.as_f64().filter(|score| (0.0..=1.0).contains(score)).map(|score| (score * 1000.0).round() / 10.0)
}

// 2026-12-10：将 Pronunciada 的秒区间换成练习回听使用的毫秒，并裁到实际录音边界。
fn pronunciada_interval(value: &Value, duration_ms: u64) -> Option<Value> {
    let start_ms = (value["start"].as_f64()? * 1000.0).round();
    let end_ms = (value["end"].as_f64()? * 1000.0).round().min(duration_ms as f64);
    (start_ms >= 0.0 && start_ms < end_ms).then(|| json!({ "startMs": start_ms as u64, "endMs": end_ms as u64 }))
}

// 2026-12-10：只转换引擎实际返回的评分和单词重音匹配概率，专项规则由统一流程补齐状态。
fn pronunciada_result(result: Value, duration_ms: u64) -> Value {
    let mut words = Vec::new();
    let mut phonemes = Vec::new();
    let mut word_stress = Vec::new();
    for word in result["words"].as_array().into_iter().flatten().filter(|word| word["omitted"].as_bool() != Some(true)) {
        let interval = pronunciada_interval(word, duration_ms);
        if let Some(score) = score_percent(&word["score"]) {
            words.push(json!({ "text": word["text"], "score": score, "interval": interval }));
        }
        if let Some(probability) = word["stress_prob"].as_f64().filter(|value| (0.0..=1.0).contains(value)) {
            word_stress.push(json!({ "text": word["text"], "probability": probability, "interval": interval }));
        }
        for phone in word["phones"].as_array().into_iter().flatten() {
            if let Some(score) = score_percent(&phone["score"]) {
                phonemes.push(json!({ "text": phone["ipa"], "score": score, "interval": pronunciada_interval(phone, duration_ms) }));
            }
        }
    }
    let mut converted = json!({ "schemaVersion": 1, "words": words, "phonemes": phonemes, "wordStress": word_stress });
    if let Some(overall) = score_percent(&result["scores"]["total"]) {
        converted["overall"] = json!(overall);
    }
    converted
}

fn normalize(mut result: Value, model: &Model, request: &AssessmentRequest) -> CommandResult<Value> {
    let object = result.as_object_mut().ok_or("发音评估结果格式无效。")?;
    if object.get("schemaVersion") != Some(&json!(1)) { return Err("发音评估结果版本不受支持。".into()); }
    // object.retain(|field, _| matches!(field.as_str(), "schemaVersion" | "overall" | "words" | "syllables" | "phonemes" | "findings" | "evidence" | "modelVersion"));
    // 2026-12-10：保存本机转换得到的重音匹配概率，第三方协议仍使用原有字段。
    object.retain(|field, _| matches!(field.as_str(), "schemaVersion" | "overall" | "words" | "syllables" | "phonemes" | "findings" | "evidence" | "modelVersion")
        || (model.provider_id == PRONUNCIADA_PROVIDER && field == "wordStress"));
    for (field, capability) in [("overall", "overall"), ("words", "word"), ("syllables", "syllable"), ("phonemes", "phoneme")] {
        if model.capabilities.get(capability).map(String::as_str) != Some("supported") { object.remove(field); }
    }
    // 2026-12-03：拒绝无效时间区间、置信度和证据，避免把坏数据用于回听或诊断。
    let score = |value: &Value| value.as_f64().is_some_and(|n| (0.0..=100.0).contains(&n));
    let interval = |value: &Value| value.is_null() || value["startMs"].as_u64().zip(value["endMs"].as_u64())
        .is_some_and(|(start, end)| start < end && end <= 120_000);
    let confidence = |value: &Value| value.is_null() || value.as_f64().is_some_and(|n| (0.0..=1.0).contains(&n));
    let evidence = |value: &Value| value.is_null() || value.as_array().is_some_and(|items| items.iter().all(|item|
        item["kind"].as_str().is_some_and(|kind| !kind.is_empty())
            && (item["value"].is_number() || item["value"].as_str().is_some_and(|text| !text.is_empty()))
            && interval(&item["interval"])));
    if object.get("overall").is_some_and(|value| !score(value)) { return Err("发音评估返回了无效分数。".into()); }
    for field in ["words", "syllables", "phonemes"] {
        if object.get(field).is_some_and(|value| !value.as_array().is_some_and(|items| items.iter().all(|item|
            item["text"].is_string() && score(&item["score"]) && interval(&item["interval"]) && confidence(&item["confidence"])))) {
            return Err("发音评估返回了无效的分项分数。".into());
        }
    }
    if object.get("evidence").is_some_and(|value| !evidence(value)) { return Err("声学证据格式无效。".into()); }
    // 2026-12-10：有重音概率时展示测量结果，规则判定仍保留为无法判断。
    let has_word_stress = object.get("wordStress").and_then(Value::as_array).is_some_and(|items| !items.is_empty());
    let findings = object.entry("findings").or_insert_with(|| json!([])).as_array_mut().ok_or("发音诊断格式无效。")?;
    findings.retain(|finding| finding["ruleId"].as_str().is_some_and(|rule| request.rule_ids.iter().any(|id| id == rule))
        && finding["status"].as_str().is_some_and(|status| matches!(status,
            "observed" | "acceptableVariant" | "suspectedError" | "indeterminate" | "unassessed"))
        && interval(&finding["interval"]) && confidence(&finding["confidence"]) && evidence(&finding["evidence"])
        && (finding["suggestion"].is_null() || finding["suggestion"].is_string())
        && (finding["errorType"].is_null() || finding["errorType"].is_string()));
    for id in &request.rule_ids {
        if !findings.iter().any(|finding| finding["ruleId"].as_str() == Some(id.as_str())) {
            // findings.push(json!({ "ruleId": id, "status": "unassessed" }));
            // 2026-12-10：其余缺少专项测量的规则仍标为未评估。
            let status = if id == "lexicalStress" && has_word_stress { "indeterminate" } else { "unassessed" };
            findings.push(json!({ "ruleId": id, "status": status }));
        }
    }
    let reported_version = object.remove("modelVersion");
    let version = reported_version.as_ref().and_then(Value::as_str).filter(|text| !text.is_empty()).unwrap_or(&model.version);
    object.insert("source".to_owned(), json!({ "providerId": model.provider_id, "modelId": model.id, "modelName": model.name,
        "model": model.model, "version": version, "capabilities": model.capabilities }));
    Ok(result)
}

#[tauri::command]
// pub async fn assess_pronunciation(db: State<'_, Database>, service: State<'_, PronunciationAssessmentService>,
// 2026-12-10：内置模型通过应用状态调用本机进程，复用已有提交、取消和历史记录入口。
pub async fn assess_pronunciation<R: Runtime>(app: AppHandle<R>, db: State<'_, Database>, service: State<'_, PronunciationAssessmentService>,
    request: AssessmentRequest) -> CommandResult<Value> {
    key(&request.request_id)?;
    key(&request.attempt_id)?;
    if request.reference.trim().is_empty() || request.reference.len() > 4000 || !matches!(request.locale.as_str(), "en-US" | "en-GB") {
        return Err("评估题目资料无效。".into());
    }
    let (model, secret, audio) = {
        let connection = db.lock()?;
        // let config = settings(&connection)?;
        // 2026-12-10：补入内置模型供评估选择，持久化数据仍使用原结构。
        let config = settings(&connection)?.with_builtin();
        let model = config.models.into_iter().find(|item| item.enabled && Some(&item.id) == config.selected_id.as_ref())
            .ok_or("当前处于离线练习模式。")?;
        // provider(&model.provider_id)?.ensure_ready()?;
        // 2026-12-10：核对点击时所选模型，避免切换期间把本机评估提交到远程服务。
        if request.model_id.as_ref().is_some_and(|id| id != &model.id) {
            return Err("评估模型已切换，请重新提交。".into());
        }
        if model.provider_id != PRONUNCIADA_PROVIDER { provider(&model.provider_id)?.ensure_ready()?; }
        if request.required.iter().any(|id| model.capabilities.get(id).map(String::as_str) != Some("supported")) {
            return Err("当前模型不支持题目所需能力，或该能力尚未验证。".into());
        }
        let attempt = document(&connection, ATTEMPTS, &request.attempt_id)?.ok_or("请先保存录音。")?;
        let audio_id = attempt["audioId"].as_str().ok_or("练习缺少录音。")?;
        let audio = document(&connection, AUDIO, audio_id)?.ok_or("练习录音已不可用。")?;
        // let secret = read_secret(&connection, &model.id)?;
        // 2026-12-10：内置模型使用本机录音和参考文本，无需读取 API 密钥。
        // let secret = if model.provider_id == PRONUNCIADA_PROVIDER { None } else { read_secret(&connection, &model.id)? };
        // 2026-12-10：评估时按模型地址匹配独立存储的密钥。
        let secret = if model.provider_id == PRONUNCIADA_PROVIDER { None } else { read_secret(&connection, &model)? };
        (model, secret, audio)
    };
    // let provider = provider(&model.provider_id)?;
    // let model_request = provider.assessment_request(&model, &request, &audio)?;
    let task = {
        let mut tasks = service.0.lock().map_err(|_| "评估服务暂时不可用。")?;
        if tasks.contains_key(&request.request_id) { return Err("该评估已提交。".into()); }
        // let task = tauri::async_runtime::spawn(request_json(model_request, secret));
        // 2026-12-10：把两种评估纳入现有取消机制，使用同一录音记录和结果格式。
        let task = if model.provider_id == PRONUNCIADA_PROVIDER {
            let wav = recording_bytes(audio["wav"].as_str().ok_or("练习录音格式无效。")?)?;
            let duration_ms = ((wav.len() - 44) / 32) as u64;
            let reference = request.reference.trim().to_owned();
            tauri::async_runtime::spawn(async move {
                let engine = app.try_state::<SpeakingPronunciation>().ok_or("本机发音评估服务未初始化。")?;
                let result = engine.score_recording(&app, &reference, wav).await?;
                Ok(pronunciada_result(result, duration_ms))
            })
        } else {
            let provider = provider(&model.provider_id)?;
            let model_request = provider.assessment_request(&model, &request, &audio)?;
            tauri::async_runtime::spawn(request_json(model_request, secret))
        };
        tasks.insert(request.request_id.clone(), task.inner().abort_handle());
        task
    };
    let response = task.await;
    let mut tasks = service.0.lock().map_err(|_| "评估服务暂时不可用。")?;
    if tasks.remove(&request.request_id).is_none() { return Err("已取消评估。".into()); }
    drop(tasks);
    // let result = provider.decode_assessment(response.map_err(|_| "评估执行中断。")??, &model, &request)?;
    // 2026-12-10：本机适配结果和第三方结果都经过统一的存档验证。
    let response = response.map_err(|_| "评估执行中断。")??;
    let result = if model.provider_id == PRONUNCIADA_PROVIDER {
        normalize(response, &model, &request)?
    } else {
        provider(&model.provider_id)?.decode_assessment(response, &model, &request)?
    };
    let connection = db.lock()?;
    // 2026-12-03：同次录音的多次评估追加到同一作答，保留每个历史模型结果。
    let mut attempt = document(&connection, ATTEMPTS, &request.attempt_id)?.ok_or("练习记录已不可用。")?;
    let items = attempt.as_object_mut().ok_or("练习记录格式无效。")?
        .entry("assessments").or_insert_with(|| json!([])).as_array_mut().ok_or("练习评估格式无效。")?;
    if !items.iter().any(|item| item["requestId"].as_str() == Some(request.request_id.as_str())) {
        let mut result = result;
        result["requestId"] = json!(request.request_id);
        result["assessedAt"] = json!(timestamp()?);
        items.push(result);
        write_document(&connection, ATTEMPTS, &request.attempt_id, &attempt)?;
    }
    Ok(attempt)
}

#[tauri::command]
pub fn cancel_pronunciation_assessment(service: State<'_, PronunciationAssessmentService>, id: String) -> CommandResult<()> {
    if let Some(task) = service.0.lock().map_err(|_| "评估服务暂时不可用。")?.remove(&id) { task.abort(); }
    Ok(())
}

// 2026-12-10：校验本机结果的单位和缺失值，并确保通用评分不会生成弱读结论。
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pronunciada_keeps_scores_and_stress_probability_distinct() {
        let response = json!({
            "scores": { "total": 0.83 },
            "words": [
                { "text": "photograph", "score": 0.9, "stress_prob": 0.74, "start": 0.13, "end": 0.8,
                    "phones": [{ "ipa": "f", "score": 0.8, "start": 0.13, "end": 0.2 }] },
                { "text": "to", "prob": 0.6 },
                { "text": "leave", "omitted": true, "score": 0.1 },
            ],
        });
        let request = AssessmentRequest {
            request_id: "assessment-1".into(), attempt_id: "attempt-1".into(), model_id: Some(PRONUNCIADA_ID.into()),
            reference: "photograph to leave".into(), locale: "en-US".into(),
            rule_ids: vec!["lexicalStress".into(), "reduction".into()], required: Vec::new(),
        };
        let model = Settings::default().with_builtin().models.pop().unwrap();
        let result = normalize(pronunciada_result(response, 750), &model, &request).unwrap();
        assert_eq!(result["overall"], json!(83.0));
        assert_eq!(result["words"], json!([{ "text": "photograph", "score": 90.0, "interval": { "startMs": 130, "endMs": 750 } }]));
        assert_eq!(result["phonemes"][0]["score"], json!(80.0));
        assert_eq!(result["wordStress"][0]["probability"], json!(0.74));
        assert_eq!(result["findings"][0]["status"], "indeterminate");
        assert_eq!(result["findings"][1]["status"], "unassessed");
    }
}
