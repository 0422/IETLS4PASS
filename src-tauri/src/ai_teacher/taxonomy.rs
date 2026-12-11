// 2027-01-11?Rust ???????????? Schema ??????
// 2026-11-28：分类版本随报告保存，单次观察保持具体题号和可引用的证据。
use super::{contracts::*, evidence::{Kind, Snapshot}};
use serde::Deserialize;
use std::sync::OnceLock;

pub const VERSION: &str = "ielts-skill-taxonomy-v1";
pub const LISTENING_VERSION: &str = "ielts-skill-taxonomy-v2";
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    code: String, subjects: Vec<Subject>, required_evidence_kinds: Vec<Kind>,
    allowed_reliability: Vec<Reliability>, status: String,
    #[serde(default)]
    question_types: Vec<String>,
}
#[derive(Deserialize)]
struct Dictionary { version: String, entries: Vec<Entry> }

pub fn resolve_code(version: &str, code: &str) -> Option<&'static Entry> {
    static DICTIONARY: OnceLock<Dictionary> = OnceLock::new();
    let dict = DICTIONARY.get_or_init(|| serde_json::from_str(include_str!(
        "../../../shared/contracts/ai-teacher/taxonomy/listening.v1.json"
    )).expect("bundled taxonomy"));
    if version==LISTENING_VERSION {
        let added=extensions();
        if let Some(item)=added.entries.iter().find(|item|item.code==code){return Some(item);}
        return dict.entries.iter().find(|item|item.code==code);
    }
    (version == dict.version).then(|| dict.entries.iter().find(|item| item.code == code)).flatten()
}

fn extensions()->&'static Dictionary{
    static V2:OnceLock<Dictionary>=OnceLock::new();
    V2.get_or_init(||serde_json::from_str(include_str!("../../../shared/contracts/ai-teacher/taxonomy/listening.v2.json")).expect("bundled listening taxonomy"))
}

pub fn listening_codes()->Vec<String>{
    // 2026-11-28：保持 V1 语义，仅在 V2 增加主动标注分类。
    ["L_UNANSWERED","L_CHOICE_SET","L_FORMAT_LIMIT","L_SPELLING_FORM","L_NUMBER_DATE","L_NAME_ADDRESS","L_PARAPHRASE",
    "L_DISTRACTOR_CORRECTION","L_DISTRACTOR_LITERAL","L_NEGATION_QUALIFIER","L_MATCH_FEATURE","L_MAP_DIRECTION","L_TABLE_SLOT",
    "L_AUDIO_DISCRIMINATION","L_TRACK_LOSS"].into_iter().map(str::to_owned).chain(extensions().entries.iter().map(|item|item.code.clone())).collect()
}

// 2026-11-29：发送已授权资料实际支持的分类组合，避免模型从整个分类表猜选。
pub fn listening_options(attempt: &LearningAttempt, snapshot: &Snapshot, granted: &[String]) -> Vec<serde_json::Value> {
    let question_ids = super::report::listening_outcomes(attempt).into_keys().collect::<Vec<_>>();
    let mut finding = Finding { id: String::new(), kind: FindingKind::Inference, valence: Valence::Weakness,
        statement: String::new(), question_ids: question_ids.clone(), evidence_ids: granted.to_vec(), verify_by: None };
    let mut options = Vec::new();
    for code in listening_codes() {
        let mut observation = WeaknessObservation { code, question_id: None, finding_id: String::new(),
            reliability: Reliability::Supported };
        for (kind,reliability) in [(FindingKind::Inference,Reliability::Supported),(FindingKind::Hypothesis,Reliability::Tentative)] {
            finding.kind = kind;
            observation.reliability = reliability;
            let mut questions = Vec::new();
            for id in std::iter::once(None).chain(question_ids.iter().map(Some)) {
                observation.question_id = id.cloned();
                if validate_observation(attempt, LISTENING_VERSION, &observation, &finding, snapshot, true).is_ok() {
                    questions.push(id);
                }
            }
            if !questions.is_empty() {
                options.push(serde_json::json!({"code":observation.code,"reliability":reliability,"questionIds":questions}));
            }
        }
    }
    options
}

pub fn validate_observation(attempt: &LearningAttempt, version: &str, observation: &WeaknessObservation,
    finding: &Finding, snapshot: &Snapshot, model: bool) -> Result<(), String> {
    let entry = resolve_code(version, &observation.code).ok_or("TAXONOMY_CODE_UNKNOWN")?;
    if entry.status != "active" || !entry.subjects.contains(&attempt.subject())
        || !entry.allowed_reliability.contains(&observation.reliability)
        || finding.valence != Valence::Weakness || finding.kind == FindingKind::Insufficient
        || match observation.reliability {
            Reliability::Observed => model || finding.kind != FindingKind::Fact,
            Reliability::Supported => finding.kind != FindingKind::Inference,
            Reliability::Tentative => finding.kind != FindingKind::Hypothesis,
        } {
        return Err("TAXONOMY_OBSERVATION_INVALID".into());
    }
    if entry.required_evidence_kinds.contains(&Kind::Annotation) {
        if !finding.evidence_ids.iter().filter_map(|id|snapshot.item(id)).any(|item|item.kind==Kind::Annotation
            && observation.question_id.as_ref().is_none_or(|question|finding.question_ids.contains(question)
                && item.anchor.question_ids.contains(question))) {
            return Err("TAXONOMY_EVIDENCE_INSUFFICIENT".into());
        }
        return Ok(());
    }
    let question = observation.question_id.as_ref().filter(|id| finding.question_ids.contains(id))
        .ok_or("TAXONOMY_QUESTION_INVALID")?;
    if !entry.question_types.is_empty() && !attempt.objective.as_ref().is_some_and(|objective|
        objective.items.iter().any(|item| &item.question_id == question
            && item.question_type.as_ref().is_some_and(|kind| entry.question_types.contains(kind)))) {
        return Err("TAXONOMY_QUESTION_TYPE_UNVERIFIED".into());
    }
    if observation.code == "L_TRACK_LOSS" {
        let results = super::report::outcomes(attempt);
        let q = |id: &str| id.strip_prefix('q').and_then(|id| id.parse::<u32>().ok());
        if results.get(question) != Some(&Outcome::Unanswered) || !finding.question_ids.iter().any(|id|
            q(id).zip(q(question)).is_some_and(|(a,b)| a.abs_diff(b)==1) && results.get(id)==Some(&Outcome::Unanswered)
            && finding.evidence_ids.iter().filter_map(|id| snapshot.item(id)).any(|item|
                item.kind==Kind::UserAnswer && item.anchor.question_ids.contains(id))) {
            return Err("TAXONOMY_PATTERN_UNVERIFIED".into());
        }
    }
    for kind in &entry.required_evidence_kinds {
        if !finding.evidence_ids.iter().filter_map(|id| snapshot.item(id)).any(|item| &item.kind == kind &&
            (item.anchor.question_ids.contains(question) || matches!(kind, Kind::Audio | Kind::Image))) {
            return Err("TAXONOMY_EVIDENCE_INSUFFICIENT".into());
        }
    }
    Ok(())
}
