// 2027-01-11?Rust ???????????? Schema ??????
// 2026-11-28：教师请求使用冻结的 Markdown 及证据范围。各科并行的生成请求沿用既有客户端。
use super::{contracts::PromptRef, hash, report::MAX_OUTPUT};
use crate::{llm::{self, TextMessage, TextModel, TextRole}, store::{ai_models,Database,prompts::{self, MAX_PROMPT_BYTES, PromptDocument, TEACHER_REPAIR, TEACHER_SYSTEM,TEACHER_LISTENING}}};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeMap, future::Future, pin::Pin};

#[cfg(test)]
pub const CANDIDATE_SCHEMA: &str = include_str!("../../../shared/contracts/ai-teacher/schemas/candidate.v1.json");
pub const LISTENING_SCHEMA: &str = include_str!("../../../shared/contracts/ai-teacher/schemas/listening-candidate.v1.json");

// 2026-11-29：常规教师版直接读取启用的连接。预览与用户确认控制真实发送。
pub fn provider(db:&Database)->Result<Box<dyn Provider>,String>{
    if cfg!(feature="ai-teacher-mock"){return Ok(Box::new(MockListening));}
    if !cfg!(feature="ai-teacher"){return Err("TEACHER_FEATURE_DISABLED".into());}
    let profile = ai_models::load_text_model(db,None)?;
    if profile.api_key.as_deref().is_none_or(|key| key.trim().is_empty()) {
        return Err("MODEL_API_KEY_MISSING".into());
    }
    Ok(Box::new(OpenAiProvider(profile)))
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BoundPrompts {
    pub system: String, pub repair: String, pub documents: Vec<PromptRef>, pub fingerprint: String,
}

impl BoundPrompts {
    pub fn intact(&self) -> bool {
        matches!(self.documents.len(),2|3)
            && self.documents[0].id == TEACHER_SYSTEM && self.documents[1].id == TEACHER_REPAIR
            && (self.documents.len()==2 || self.documents[2].id==TEACHER_LISTENING)
            && self.documents.iter().all(|doc| !doc.revision.is_empty() && hash::valid(&doc.content_hash))
            && !self.system.trim().is_empty() && !self.repair.trim().is_empty()
            && self.system.len() + self.repair.len() <= MAX_PROMPT_BYTES
            && hash::json(&json!([self.documents, self.system, self.repair])) == self.fingerprint
    }
}

#[cfg(test)]
pub fn assemble_teacher_prompts(templates: [PromptDocument; 2]) -> Result<BoundPrompts, String> {
    bind_prompts(templates.into(), CANDIDATE_SCHEMA)
}

pub fn assemble_listening_prompts(templates:[PromptDocument;3])->Result<BoundPrompts,String>{
    bind_prompts(templates.into(),LISTENING_SCHEMA)
}

fn bind_prompts(templates:Vec<PromptDocument>,schema:&str)->Result<BoundPrompts,String>{
    let system=&templates[0];
    let repair=&templates[1];
    require_variable(&system.content, "candidate_schema")?;
    require_variable(&repair.content, "error_code")?;
    let documents = templates.iter().zip([TEACHER_SYSTEM,TEACHER_REPAIR,TEACHER_LISTENING]).map(|(doc, id)| PromptRef {
        id: id.into(), revision: doc.revision.clone(), content_hash: hash::bytes(doc.content.as_bytes()),
    }).collect::<Vec<_>>();
    let variables=BTreeMap::from([("candidate_schema".into(),schema.into())]);
    let mut system = prompts::render(&system.content, &variables)?;
    if let Some(listening)=templates.get(2) {
        system.push_str("\n\n");
        system.push_str(&prompts::render(&listening.content,&variables)?);
    }
    let repair = prompts::render(&repair.content, &BTreeMap::from([("error_code".into(), "MODEL_SCHEMA_INVALID".into())]))?;
    if system.trim().is_empty() || repair.trim().is_empty() {
        return Err("教师 Prompt 为空。".into());
    }
    if system.len() + repair.len() > MAX_PROMPT_BYTES {
        return Err(format!("教师 Prompt 与协议模板合计 {} 字节，超过 48 KiB 上限。", system.len() + repair.len()));
    }
    let fingerprint = hash::json(&json!([documents, system, repair]));
    Ok(BoundPrompts { system, repair, documents, fingerprint })
}

fn require_variable(mut content: &str, variable: &str) -> Result<(), String> {
    let mut found = false;
    while let Some((_, tail)) = content.split_once("{{") {
        let (name, next) = tail.split_once("}}").ok_or("教师 Prompt 存在未闭合的模板变量。")?;
        found |= name.trim() == variable;
        content = next;
    }
    if !found { return Err(format!("缺少教师 Prompt 模板必需变量 {variable}。")); }
    Ok(())
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Destination { pub model: String, pub origin: String, pub fingerprint: String }
impl Destination {
    pub fn from_profile(profile: &TextModel) -> Result<Self, String> {
        let url = reqwest::Url::parse(&profile.base_url).map_err(|_| "MODEL_DESTINATION_INVALID")?;
        if url.scheme() != "https" || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() ||
            url.query().is_some() || url.fragment().is_some() {
            return Err("MODEL_DESTINATION_INVALID".into());
        }
        Ok(Self { model: profile.model.clone(), origin: url.origin().ascii_serialization(),
            fingerprint: hash::json(&json!([profile.connection_id, profile.base_url, profile.model, profile.timeout_seconds, profile.parameters])) })
    }

    // 2026-11-29：DeepSeek 已知长上下文允许保留整节证据，未知兼容端点沿用保守预算。
    pub fn input_budget_bytes(&self) -> usize {
        if llm::deepseek_long_context(&self.origin, &self.model) { 128 * 1024 } else { INPUT_BUDGET }
    }
}

pub struct ModelRequest { pub system: String, pub payload: String, pub repair: Option<String> }
// 2026-11-28：只把响应正文和可选 Token 计数交给教师任务。
// 2026-11-29：响应模型、结束原因和安全错误码保留到请求记录。
pub struct ModelReply {
    pub content: Option<String>,
    pub usage: Option<llm::TokenUsage>,
    pub returned_model: Option<String>,
    pub finish_reason: Option<String>,
}
pub enum Failure { NotSent, Unknown, Rejected(&'static str) }
pub type ResponseFuture<'a> = Pin<Box<dyn Future<Output = Result<ModelReply, Failure>> + Send + 'a>>;
pub trait Provider: Send + Sync {
    fn destination(&self) -> Result<Destination, String>;
    fn complete(&self, request: ModelRequest) -> ResponseFuture<'_>;
}

pub struct OpenAiProvider(pub TextModel);
impl Provider for OpenAiProvider {
    fn destination(&self) -> Result<Destination, String> { Destination::from_profile(&self.0) }
    fn complete(&self, request: ModelRequest) -> ResponseFuture<'_> {
        Box::pin(async move {
            let mut system = request.system;
            if let Some(repair) = request.repair { system.push_str("\n\n"); system.push_str(&repair); }
            let messages = [TextMessage { role: TextRole::System, content: system }, TextMessage { role: TextRole::User, content: request.payload }];
            llm::complete_teacher_text(&self.0, &messages, MAX_OUTPUT).await
                .map(|(content,usage,model,finish_reason)| ModelReply {
                    content, usage, returned_model: model, finish_reason,
                }).map_err(|error| match error.as_str() {
                    "MODEL_NOT_SENT" => Failure::NotSent,
                    "MODEL_HTTP_BAD_REQUEST" => Failure::Rejected("MODEL_HTTP_BAD_REQUEST"),
                    "MODEL_HTTP_AUTH" => Failure::Rejected("MODEL_HTTP_AUTH"),
                    "MODEL_HTTP_BALANCE" => Failure::Rejected("MODEL_HTTP_BALANCE"),
                    "MODEL_HTTP_NOT_FOUND" => Failure::Rejected("MODEL_HTTP_NOT_FOUND"),
                    "MODEL_HTTP_RATE_LIMIT" => Failure::Rejected("MODEL_HTTP_RATE_LIMIT"),
                    "MODEL_HTTP_REJECTED" => Failure::Rejected("MODEL_HTTP_REJECTED"),
                    "MODEL_ENVELOPE_INVALID" => Failure::Rejected("MODEL_ENVELOPE_INVALID"),
                    "MODEL_RESPONSE_BUDGET" => Failure::Rejected("MODEL_RESPONSE_BUDGET"),
                    "MODEL_CONTENT_MISSING" => Failure::Rejected("MODEL_CONTENT_MISSING"),
                    _ => Failure::Unknown,
                })
        })
    }
}

pub const INPUT_BUDGET: usize = 24 * 1024;

pub fn payload(subject: super::contracts::Subject, projection: Value) -> Result<String, String> {
    let payload = hash::canonical(&json!({"subject": subject, "evidence": projection}));
    if payload.len() > INPUT_BUDGET { return Err("MODEL_INPUT_BUDGET".into()); }
    Ok(payload)
}

// 2026-11-29：预览和执行按同一冻结预算检查输入。
pub fn listening_payload(attempt:&super::contracts::LearningAttempt,snapshot:&super::evidence::Snapshot,ids:&[String],
    input_budget_bytes:usize)->Result<String,String>{
    let outcomes=super::report::listening_outcomes(attempt);
    let mut data=json!({"subject":"listening","attemptId":attempt.attempt_id,"snapshotId":snapshot.snapshot_id,
        "quality":snapshot.manifest.quality,"questionIds":outcomes.keys().collect::<Vec<_>>(),
        "taxonomyCodes":super::taxonomy::listening_codes(),
        "evidence":snapshot.projection(ids)?});
    // 2026-11-29：给模型逐题列出已经授权且带有正式题号的证据。
    let mut question_evidence = BTreeMap::<&str, Vec<&str>>::new();
    for id in ids {
        if let Some(item) = snapshot.item(id) {
            for question in &item.anchor.question_ids {
                if outcomes.contains_key(question) {
                    question_evidence.entry(question.as_str()).or_default().push(id.as_str());
                }
            }
        }
    }
    data["questionEvidenceIds"] = json!(question_evidence);
    // 2026-11-29：仅在获准使用判分时提供基于判分和获准证据的分类组合。
    data["eligibleWeaknesses"] = json!([]);
    if ids.iter().any(|id|snapshot.item(id).is_some_and(|item|item.kind==super::evidence::Kind::ObjectiveResult)){
        data["objectiveOutcomes"]=json!(outcomes);
        data["eligibleWeaknesses"] = json!(super::taxonomy::listening_options(attempt,snapshot,ids));
    }
    let payload=hash::canonical(&data);
    if payload.len()>input_budget_bytes{return Err("MODEL_INPUT_BUDGET".into());}
    Ok(payload)
}

struct MockListening;
impl Provider for MockListening {
    fn destination(&self)->Result<Destination,String>{
        Ok(Destination{model:"listening-fixture".into(),origin:"mock://local".into(),fingerprint:hash::bytes(b"s1-fixture")})
    }
    fn complete(&self,request:ModelRequest)->ResponseFuture<'_>{
        Box::pin(async move{
            let input:Value=serde_json::from_str(&request.payload).map_err(|_|Failure::Rejected("MODEL_REQUEST_REJECTED"))?;
            let mut highlights=vec![];
            let mut omitted=vec![];
            let mut findings=vec![];
            let mut weaknesses=vec![];
            let marks=input["evidence"].as_array().into_iter().flatten().filter(|item|item["kind"]=="annotation");
            for item in marks {
                if highlights.len()>=24 {omitted.push(item["evidenceId"].clone());continue;}
                let mut related=vec![];
                if findings.is_empty() {
                    let id="fixture-observation";
                    findings.push(json!({"id":id,"kind":"hypothesis","valence":"weakness",
                        "statement":"模拟结果：标注内容可以作为复测的起点。",
                        "verifyBy":"对照上下文复述并辨听。","questionIds":item["questionIds"],
                        "evidenceIds":[item["evidenceId"]]}));
                    weaknesses.push(json!({"code":"L_VOCAB_FAMILIARITY","questionId":item["questionIds"][0],
                        "findingId":id,"reliability":"tentative"}));
                    related.push(id);
                }
                highlights.push(json!({"evidenceIds":[item["evidenceId"]],"focus":"vocabulary","basis":"text_explanation",
                    "explanation":"模拟结果：此处保留了本次学习标注，可结合上下文复核。",
                    "practice":"对照句意并尝试复述。","pronunciation":null,"relatedFindingIds":related}));
            }
            let summary=if findings.is_empty(){Value::Null}else{json!({
                "statement":"模拟结果：可以从本次标注开始复盘。",
                "findingIds":["fixture-observation"]})};
            let content = json!({"schemaVersion":1,"attemptId":input["attemptId"],"snapshotId":input["snapshotId"],
                "findings":findings,"weaknesses":weaknesses,
                "narrative":{"summary":summary,"highlights":highlights,"omittedHighlightIds":omitted,"tips":[]}}).to_string();
            Ok(ModelReply { content: Some(content), usage: None, returned_model: None, finish_reason: None })
        })
    }
}
