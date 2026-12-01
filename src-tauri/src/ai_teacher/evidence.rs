// 2026-11-28：不可变快照使用内容寻址。题源证明不足时仅使用本次保存的事实。
use super::{contracts::*, hash};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_TEXT: usize = 256 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind { Question, UserAnswer, AnswerKey, ObjectiveResult, Explanation, TranscriptSentence, Image, Audio, Essay, CueCard, SpeakingTurn, Annotation }
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Source { Record, Bank, SessionAudio, Inline }
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Policy { LocalOnly, ExternalIfAuthorized }
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Storage { Copy, Reference }

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Anchor {
    pub question_ids: Vec<String>, pub group_id: Option<String>, pub page_id: Option<String>,
    pub sentence_id: Option<String>, pub start_ms: Option<u64>, pub end_ms: Option<u64>, pub media_hash: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Locator { pub source: Source, pub reference: String }

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Item {
    pub evidence_id: String, pub kind: Kind, pub storage: Storage, pub content_hash: String,
    pub policy: Policy, pub anchor: Anchor, pub locator: Locator, pub duration_ms: Option<u64>,
}

impl Item {
    fn identity(&self) -> String {
        let hash = hash::json(&json!([self.kind, self.anchor, self.content_hash, self.locator, self.duration_ms]));
        format!("e_{}", &hash[..32])
    }
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub schema_version: u8, pub attempt_id: String, pub native_digest: String, pub source_version: Option<String>,
    pub parser_version: String, pub quality: Quality, pub missing: Vec<Missing>, pub items: Vec<Item>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub annotation_revision:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub annotation_count:Option<usize>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Snapshot {
    pub snapshot_id: String, pub manifest: Manifest, pub blobs: BTreeMap<String, String>,
}
#[derive(Clone)]
pub struct Reference {
    pub kind: Kind, pub source: Source, pub reference: String,
    pub content_hash: String, pub duration_ms: Option<u64>,
}

#[derive(Clone)]
pub struct Material {
    pub question_key: String, pub parser_version: String, pub presented_version: Option<String>,
    pub text: Vec<(Kind, Anchor, String)>, pub media: Vec<Reference>,
}

fn logical_ref(value: &str) -> bool {
    !value.is_empty() && value.len() <= 240 && value.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_:.".contains(&c))
        && !value.contains("..") && !value.starts_with('.') && !value.contains("://")
}

impl Snapshot {
    pub fn item(&self, id: &str) -> Option<&Item> {
        self.manifest.items.iter().find(|item| item.evidence_id == id)
    }

    pub fn resolve(&self, id: &str) -> Result<(&Item, Option<&str>), String> {
        let item = self.item(id).ok_or("EVIDENCE_NOT_FOUND")?;
        if item.storage == Storage::Reference { return Ok((item, None)); }
        let text = self.blobs.get(&item.content_hash).ok_or("EVIDENCE_BLOB_MISSING")?;
        if hash::bytes(text.as_bytes()) != item.content_hash { return Err("EVIDENCE_HASH_MISMATCH".into()); }
        Ok((item, Some(text)))
    }

    pub fn validate(&self, attempt: &LearningAttempt) -> Result<(), String> {
        let manifest = &self.manifest;
        if manifest.schema_version != 1 || manifest.attempt_id != attempt.attempt_id
            || manifest.native_digest != attempt.origin.digest || self.snapshot_id != format!("snap_{}", hash::json(&json!(manifest)))
            || manifest.parser_version.is_empty()
            || manifest.source_version.as_deref().is_some_and(|version| !hash::valid(version))
            || (manifest.quality == Quality::FactsOnly) != manifest.source_version.is_none() {
            return Err("EVIDENCE_MANIFEST_INVALID".into());
        }
        let mut previous = "";
        let mut required = BTreeSet::new();
        let known_questions = super::report::outcomes(attempt);
        for item in &manifest.items {
            if item.evidence_id.as_str() <= previous || item.identity() != item.evidence_id
                || !hash::valid(&item.content_hash) || !logical_ref(&item.locator.reference)
                || item.anchor.question_ids.iter().any(|id| !super::adapters::id_valid(id) || !known_questions.contains_key(id))
                || item.anchor.question_ids.iter().collect::<BTreeSet<_>>().len() != item.anchor.question_ids.len()
                || item.locator.source == Source::Bank && item.policy != Policy::LocalOnly
                || (item.storage == Storage::Reference) != matches!(item.kind, Kind::Image | Kind::Audio)
                || item.duration_ms.is_some() && item.kind != Kind::Audio
                || manifest.quality == Quality::FactsOnly && item.locator.source == Source::Bank {
                return Err("EVIDENCE_ITEM_INVALID".into());
            }
            validate_time(item, &manifest.items)?;
            let (_, text) = self.resolve(&item.evidence_id)?;
            if let Some(text) = text {
                if text.len() > MAX_TEXT { return Err("EVIDENCE_BUDGET".into()); }
                required.insert(item.content_hash.as_str());
            }
            previous = &item.evidence_id;
        }
        if required.len() != self.blobs.len() || self.blobs.values().map(String::len).sum::<usize>() > MAX_TEXT {
            return Err("EVIDENCE_BUDGET".into());
        }
        Ok(())
    }

    pub fn projection(&self, granted: &[String]) -> Result<Value, String> {
        let mut items = Vec::new();
        let mut seen = BTreeSet::new();
        for id in granted {
            let (item, text) = self.resolve(id)?;
            if !seen.insert(id) || !self.shareable(item) {
                return Err("EVIDENCE_SCOPE_DENIED".into());
            }
            // References, paths, media bytes and the native row never enter the payload.
            let annotation=if item.kind==Kind::Annotation {
                let row:Value=serde_json::from_str(text.unwrap_or("")).map_err(|_|"EVIDENCE_ANNOTATION_INVALID")?;
                Some(json!({"source":row["source"],"quote":row["quote"],"context":row["context"],
                    "reasons":row["reasons"],"note":row["note"],"stage":row["stage"],"selfReported":row["selfReported"]}))
            }else{None};
            let mut row=json!({"evidenceId": id, "kind": item.kind, "questionIds": item.anchor.question_ids,
                "text":annotation.map(|value|value.to_string()).or_else(||text.map(str::to_owned))});
            if self.manifest.parser_version=="listening-s1-v1" && item.locator.source==Source::Bank {
                if let Some(index)=item.anchor.sentence_id.as_deref().and_then(|id|id.strip_prefix("sentence-"))
                    .and_then(|id|id.parse::<usize>().ok()) {row["sentenceOrder"]=json!(index+1);}
                if let Some(index)=item.anchor.group_id.as_deref().and_then(|id|id.strip_prefix("export-"))
                    .and_then(|id|id.parse::<usize>().ok()) {row["groupOrder"]=json!(index+1);}
            }
            items.push(row);
        }
        // 2026-11-29：出站大小由模型请求执行，按包含全部字段的请求正文计一次预算。
        // 旧的 24 KiB 投影上限会在模型预算检查之前丢弃可用证据。
        Ok(json!(items))
    }

    // 2026-11-28：S1 文本需要精确的外发授权，音图和安全位置始终留在本机。
    pub fn shareable(&self, item: &Item) -> bool {
        item.storage==Storage::Copy && (item.policy == Policy::ExternalIfAuthorized ||
            self.manifest.parser_version=="listening-s1-v1" && item.locator.source==Source::Bank &&
                matches!(item.kind,Kind::Question|Kind::AnswerKey|Kind::Explanation|Kind::TranscriptSentence) ||
            item.kind==Kind::Annotation && item.locator.source==Source::Record && item.locator.reference.starts_with("mark:") ||
            item.kind==Kind::AnswerKey && item.locator.source==Source::Record)
    }
}

fn validate_time(item: &Item, all: &[Item]) -> Result<(), String> {
    match (item.anchor.start_ms, item.anchor.end_ms, item.anchor.media_hash.as_deref()) {
        (None, None, None) => Ok(()),
        (Some(start), Some(end), Some(hash)) if item.kind == Kind::TranscriptSentence && start < end &&
            all.iter().any(|media| media.kind == Kind::Audio && media.content_hash == hash &&
                media.duration_ms.is_some_and(|duration| end <= duration)) => Ok(()),
        _ => Err("EVIDENCE_TIME_INVALID".into()),
    }
}

pub(super) fn put_text(snapshot: &mut Snapshot, kind: Kind, anchor: Anchor, source: Source, name: String, content: &str) -> Result<(), String> {
    let digest = hash::bytes(content.as_bytes());
    let mut item = Item { evidence_id: String::new(), kind, storage: Storage::Copy, content_hash: digest.clone(),
        policy: if source == Source::Bank || matches!(kind, Kind::AnswerKey | Kind::Annotation | Kind::SpeakingTurn) {
            Policy::LocalOnly
        } else { Policy::ExternalIfAuthorized },
        anchor, locator: Locator { source, reference: name }, duration_ms: None };
    item.evidence_id = item.identity();
    insert_item(snapshot, item, Some(content))
}

pub(super) fn material_version(material:&Material)->String {
    let text_facts=material.text.iter().map(|(kind,anchor,text)|json!([kind,anchor,hash::bytes(text.as_bytes())]));
    let media_facts=material.media.iter().map(|item|json!([item.kind,item.reference,item.content_hash,item.duration_ms]));
    let mut inputs=text_facts.chain(media_facts).map(|item|hash::canonical(&item)).collect::<Vec<_>>();
    inputs.sort();
    hash::json(&json!([material.parser_version,inputs]))
}

fn put_reference(snapshot: &mut Snapshot, reference: Reference) -> Result<(), String> {
    let mut item = Item { evidence_id: String::new(), kind: reference.kind, storage: Storage::Reference,
        content_hash: reference.content_hash, policy: Policy::LocalOnly, anchor: Anchor::default(),
        locator: Locator { source: reference.source, reference: reference.reference }, duration_ms: reference.duration_ms };
    item.evidence_id = item.identity();
    insert_item(snapshot, item, None)
}

fn insert_item(snapshot: &mut Snapshot, item: Item, text: Option<&str>) -> Result<(), String> {
    if let Some(existing) = snapshot.item(&item.evidence_id) {
        return if existing == &item { Ok(()) } else { Err("EVIDENCE_ID_COLLISION".into()) };
    }
    if let Some(text) = text {
        if !snapshot.blobs.contains_key(&item.content_hash) {
            if snapshot.blobs.values().map(String::len).sum::<usize>() + text.len() > MAX_TEXT {
                if !snapshot.manifest.missing.contains(&Missing::InputBudget) { snapshot.manifest.missing.push(Missing::InputBudget); }
                return Ok(());
            }
            snapshot.blobs.insert(item.content_hash.clone(), text.into());
        }
    }
    snapshot.manifest.items.push(item);
    Ok(())
}

// 2026-11-28：当前资料只作参考，捕获证明不匹配时降级到历史事实。
pub fn build_snapshot(attempt: &LearningAttempt, native: &Value, audio: Vec<Reference>, material: Option<Material>) -> Result<Snapshot, String> {
    let mut snapshot = Snapshot { snapshot_id: String::new(), blobs: BTreeMap::new(), manifest: Manifest {
        schema_version: 1, attempt_id: attempt.attempt_id.clone(), native_digest: attempt.origin.digest.clone(),
        source_version: None, parser_version: "native-v1".into(), quality: Quality::FactsOnly,
        missing: attempt.evidence_status.missing.clone(), items: vec![],
        annotation_revision:None,annotation_count:None,
    }};
    let anchor = |question: &str| Anchor { question_ids: vec![question.into()], ..Anchor::default() };
    if let Some(answers) = attempt.answers() {
        for (id, answer) in answers {
            put_text(&mut snapshot, Kind::UserAnswer, anchor(id), Source::Record, format!("answer:{}", hash::bytes(id.as_bytes())), &hash::canonical(&json!(answer)))?;
        }
    }
    for row in native["details"].as_array().into_iter().flatten() {
        let Some(id) = row["questionId"].as_str().filter(|id| super::adapters::id_valid(id)) else { continue; };
        if !attempt.answers().is_some_and(|answers| answers.contains_key(id)) &&
            !attempt.objective.as_ref().is_some_and(|score| score.items.iter().any(|item| item.question_id==id)) { continue; }
        if matches!(serde_json::from_value::<Answer>(row["correctAnswer"].clone()), Ok(Answer::Text(_) | Answer::Set(_))) {
            put_text(&mut snapshot, Kind::AnswerKey, anchor(id), Source::Record, format!("key:{}", hash::bytes(id.as_bytes())), &hash::canonical(&row["correctAnswer"]))?;
        }
    }
    if let Some(objective) = &attempt.objective {
        put_text(&mut snapshot, Kind::ObjectiveResult, Anchor::default(), Source::Record, "score".into(), &hash::canonical(&json!(objective)))?;
    }
    match &attempt.detail {
        AttemptDetail::Speaking { messages, .. } => {
            for (idx, turn) in messages.iter().enumerate() {
                put_text(&mut snapshot, Kind::SpeakingTurn, Anchor::default(), Source::Record, format!("turn:{idx}"), &hash::canonical(&json!([turn.role, turn.content])))?;
            }
        }
        AttemptDetail::Writing { answer, .. } => put_text(&mut snapshot, Kind::Essay, Anchor::default(), Source::Record, "essay".into(), answer)?,
        _ => {}
    }
    for reference in audio { put_reference(&mut snapshot, reference)?; }

    if let Some(material) = material.filter(|source| attempt.question.key.as_deref() == Some(&source.question_key)) {
        let version=material_version(&material);
        if (!material.text.is_empty() || !material.media.is_empty()) && material.presented_version.as_ref().is_none_or(|expected| expected == &version) {
            snapshot.manifest.parser_version = material.parser_version;
            snapshot.manifest.source_version = Some(version);
            snapshot.manifest.quality = if material.presented_version.is_some() { Quality::AtAttempt } else { Quality::CurrentReference };
            for (kind, anchor, text) in material.text {
                if matches!(kind, Kind::UserAnswer | Kind::ObjectiveResult | Kind::Essay | Kind::SpeakingTurn) { return Err("EVIDENCE_SOURCE_INVALID".into()); }
                put_text(&mut snapshot, kind, anchor, Source::Bank, format!("bank:{}", hash::bytes(text.as_bytes())), &text)?;
            }
            for reference in material.media {
                if reference.source != Source::Bank { return Err("EVIDENCE_SOURCE_INVALID".into()); }
                put_reference(&mut snapshot, reference)?;
            }
        }
    }
    for (kind, missing) in [(Kind::Question, Missing::Question), (Kind::AnswerKey, Missing::AnswerKey),
        (Kind::Explanation, Missing::Explanation), (Kind::TranscriptSentence, Missing::Transcript), (Kind::Audio, Missing::Audio), (Kind::Image, Missing::Image)] {
        if snapshot.manifest.items.iter().any(|i| i.kind == kind && (kind != Kind::AnswerKey || i.locator.source == Source::Bank)) {
            snapshot.manifest.missing.retain(|entry| *entry != missing);
        }
    }
    if matches!(attempt.subject(), Subject::Listening | Subject::Reading)
        && !snapshot.manifest.items.iter().any(|i| i.kind == Kind::AnswerKey)
        && !snapshot.manifest.missing.contains(&Missing::AnswerKey) {
        snapshot.manifest.missing.push(Missing::AnswerKey);
    }
    if snapshot.manifest.quality == Quality::AtAttempt { snapshot.manifest.missing.retain(|entry| *entry != Missing::SourceRevision); }
    let known = super::report::outcomes(attempt);
    if !known.is_empty() && known.keys().all(|id| snapshot.manifest.items.iter().any(|item|
        item.kind == Kind::TranscriptSentence && item.anchor.media_hash.is_some() && item.anchor.question_ids.contains(id))) {
        snapshot.manifest.missing.retain(|entry| *entry != Missing::Alignment);
    }
    snapshot.manifest.items.sort_by(|a, b| a.evidence_id.cmp(&b.evidence_id));
    snapshot.snapshot_id = format!("snap_{}", hash::json(&json!(snapshot.manifest)));
    snapshot.validate(attempt)?;
    Ok(snapshot)
}
