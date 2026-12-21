// 2026-11-28：旧格式识别集中在存储边界，正式成绩类型和回放协议保持单练习单位。
use super::Document;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

fn retired_id(id: &str) -> bool {
    id.starts_with("suite:") || id.starts_with("legacy:suite:")
}

// const CHILD_FIELDS: &[&str] = &[
// "children", "suiteEntries", "suiteRecords", "subRecords", "suiteResults", "suiteEntrySummaries",
// ];
// const WRAPPER_FIELDS: &[&str] = &["raw", "realData", "metadata", "readingTiming", "pendingResult"];
// 2026-12-20：原版与桌面入口按相同的套题类型、标识和子项证据过滤，空数组本身不代表套题。
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SuiteRules {
    kinds: Vec<String>,
    id_fields: Vec<String>,
    child_fields: Vec<String>,
    wrappers: Vec<String>,
    identity_fields: Vec<String>,
}
static RULES: std::sync::LazyLock<SuiteRules> = std::sync::LazyLock::new(||
    serde_json::from_str(include_str!("../../../shared/contracts/backup/retired-suite.json")).expect("retired suite contract"));

fn marked(value: &Value) -> bool {
    ["kind", "type", "examType", "pageType"].iter().any(|field| {
        // value[*field].as_str().is_some_and(|kind| matches!(kind, "suite" | "reading-suite" | "reading_suite" | "套题"))
        // }) || ["id", "attemptId", "sessionId", "recordId"].iter().any(|field| value[*field].as_str().is_some_and(retired_id))
        value[*field].as_str().is_some_and(|kind| RULES.kinds.iter().any(|k| kind.eq_ignore_ascii_case(k)))
    }) || RULES.id_fields.iter().any(|field| value[field].as_str().is_some_and(retired_id))
        || !value["suiteId"].is_null() || !value["suitePosition"].is_null()
        // || CHILD_FIELDS.iter().any(|field| value[*field].as_array().is_some_and(|items| !items.is_empty()))
        // || WRAPPER_FIELDS.iter().any(|field| value[*field].is_object() && marked(&value[*field]))
        || RULES.child_fields.iter().any(|field| value[field].as_array().is_some_and(|items| !items.is_empty()))
        || RULES.wrappers.iter().any(|field| value[field].is_object() && marked(&value[field]))
}

pub(super) fn retired_record(value: &Value) -> bool {
    // marked(value) || !value["children"].is_null()
    marked(value) || (!value["children"].is_null() && !value["children"].is_array())
}

pub(super) fn retired_draft(id: &str, value: &Value) -> bool {
    retired_id(id) || marked(value)
}

fn children(value: &Value, by_id: &mut HashMap<String, Vec<Value>>) {
    // for field in CHILD_FIELDS {
    for field in &RULES.child_fields {
        // for child in value[*field].as_array().into_iter().flatten() {
        for child in value[field].as_array().into_iter().flatten() {
            // if let Some(id) = child.as_str().or_else(|| child["id"].as_str()).or_else(|| child["recordId"].as_str()) {
            if let Some(id) = child.as_str().filter(|s| !s.is_empty()).or_else(||
                RULES.id_fields.iter().find_map(|key| child[key].as_str().filter(|s| !s.is_empty()))) {
                by_id.entry(id.into()).or_default().push(child.clone());
            }
            children(child, by_id);
        }
    }
    // for field in WRAPPER_FIELDS {
    // if value[*field].is_object() { children(&value[*field], by_id); }
    for field in &RULES.wrappers {
        if value[field].is_object() { children(&value[field], by_id); }
    }
}

// 2026-11-28：父项给出明确子成绩 ID 时隔离并列的旧子项，保留身份明确不同的独立记录。
pub(super) fn retain_records(records: &mut Vec<Value>) -> HashSet<String> {
    let mut child_records = HashMap::new();
    let mut discarded = HashSet::new();
    for record in records.iter().filter(|record| retired_record(record)) {
        if let Some(id) = record["id"].as_str() { discarded.insert(id.to_owned()); }
        children(record, &mut child_records);
    }
    discarded.extend(child_records.keys().cloned());
    records.retain(|record| {
        if retired_record(record) { return false; }
        let Some(id) = record["id"].as_str() else { return true; };
        if child_records.get(id).is_some_and(|children| children.iter().any(|child| {
            // !["kind", "bankId", "examId", "submittedAt"].iter().any(|field| {
            // record[*field].as_str().zip(child[*field].as_str()).is_some_and(|(current, old)| current != old)
            !RULES.identity_fields.iter().any(|field| {
                record[field].as_str().zip(child[field].as_str()).is_some_and(|(current, old)| current != old)
            })
        })) { return false; }
        discarded.remove(id);
        true
    });
    discarded
}


// 2026-12-20：未先打开成绩列表时，仅解析可能携带套题子项的父记录。转义字段名也交给原规则判断。
pub(super) fn discarded_children(connection: &rusqlite::Connection) -> super::CommandResult<HashSet<String>> {
    let mut patterns: Vec<_> = RULES.child_fields.iter().map(|key| format!("\"{key}\"")).collect();
    patterns.push("\\u".to_owned());
    let where_clause = vec!["instr(record_json, ?) > 0"; patterns.len()].join(" OR ");
    let mut query = connection.prepare(&format!("SELECT record_json FROM practice_records WHERE {where_clause}"))
        .map_err(super::message)?;
    let mut parents = Vec::new();
    let mut by_id = HashMap::new();
    let rows = query.query_map(rusqlite::params_from_iter(patterns), |row| row.get(0)).map_err(super::message)?;
    for row in rows {
        let record = super::read_json(row.map_err(super::message)?)?;
        if retired_record(&record) {
            children(&record, &mut by_id);
            parents.push(record);
        }
    }
    // 同 ID 在不同题库可能是独立成绩，按原有身份字段复核，不直接按子 ID 排除。
    for id in by_id.keys() {
        if let Some(record) = super::practice_by_id(connection, id)? { parents.push(record); }
    }
    Ok(retain_records(&mut parents))
}

fn clean_archive(value: &mut Value, discarded: &HashSet<String>) -> bool {
    if marked(value) || ["id", "recordId", "attemptId", "sessionId"].iter().any(|field| {
        value[*field].as_str().is_some_and(|id| discarded.contains(id))
    }) { return false; }
    if let Some(items) = value.as_array_mut() {
        let was_empty = items.is_empty();
        items.retain_mut(|item| clean_archive(item, discarded));
        return was_empty || !items.is_empty();
    }
    if let Some(fields) = value.as_object_mut() {
        let was_empty = fields.is_empty();
        fields.retain(|key, item| !retired_id(key) && !discarded.contains(key) && clean_archive(item, discarded));
        return was_empty || !fields.is_empty();
    }
    true
}

// 2026-11-28：恢复和旧库读取共用同一兼容策略，匹配关系只用于排除源已退役的资料。
pub(super) fn retain_document(document: &mut Document, discarded: &HashSet<String>) -> bool {
    let value = &mut document.value;
    match document.collection.as_str() {
        "suites" | "interrupted" => false,
        "drafts" | "listening-drafts" => !retired_draft(&document.id, value)
            && !value["id"].as_str().is_some_and(|id| discarded.contains(id)),
        "annotations" | "review-plans" => !marked(value)
            && !super::reading_replay_source(document).is_some_and(|id| retired_id(id) || discarded.contains(id)),
        // "listening-highlights" => !document.id.strip_prefix("question:").is_some_and(|id| retired_id(id) || discarded.contains(id)),
        "reading-analyses" => !retired_id(&document.id) && !discarded.contains(&document.id),
        // 2026-12-21：复测跟随原作答的历史兼容规则。
        "practice-followups" => !retired_id(&document.id) && !discarded.contains(&document.id),
        "listening-highlights" => !listening_attempt(&document.id).is_some_and(|id| retired_id(id) || discarded.contains(id)),
        "settings" => match document.id.strip_prefix("legacy-import:") {
            Some("recovery.interrupted") => false,
            Some(layer) if layer.starts_with("recovery.") || layer == "practice.reviewPlans" => clean_archive(value, discarded),
            _ => true,
        },
        _ => true,
    }
}

// 2026-12-20：只关联作答级高亮，题库原文高亮不随单次作答筛除。
pub(super) fn listening_attempt(id: &str) -> Option<&str> {
    ["question:", "transcript-attempt:", "explanation-attempt:"].into_iter().find_map(|prefix| id.strip_prefix(prefix))
}
