// 2026-11-28：旧格式识别集中在存储边界，正式成绩类型和回放协议保持单练习单位。
use super::Document;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

fn retired_id(id: &str) -> bool {
    id.starts_with("suite:") || id.starts_with("legacy:suite:")
}

const CHILD_FIELDS: &[&str] = &[
    "children", "suiteEntries", "suiteRecords", "subRecords", "suiteResults", "suiteEntrySummaries",
];
const WRAPPER_FIELDS: &[&str] = &["raw", "realData", "metadata", "readingTiming", "pendingResult"];

fn marked(value: &Value) -> bool {
    ["kind", "type", "examType", "pageType"].iter().any(|field| {
        value[*field].as_str().is_some_and(|kind| matches!(kind, "suite" | "reading-suite" | "reading_suite" | "套题"))
    }) || ["id", "attemptId", "sessionId", "recordId"].iter().any(|field| value[*field].as_str().is_some_and(retired_id))
        || !value["suiteId"].is_null() || !value["suitePosition"].is_null()
        || CHILD_FIELDS.iter().any(|field| value[*field].as_array().is_some_and(|items| !items.is_empty()))
        || WRAPPER_FIELDS.iter().any(|field| value[*field].is_object() && marked(&value[*field]))
}

pub(super) fn retired_record(value: &Value) -> bool {
    marked(value) || !value["children"].is_null()
}

pub(super) fn retired_draft(id: &str, value: &Value) -> bool {
    retired_id(id) || marked(value)
}

fn children(value: &Value, by_id: &mut HashMap<String, Vec<Value>>) {
    for field in CHILD_FIELDS {
        for child in value[*field].as_array().into_iter().flatten() {
            if let Some(id) = child.as_str().or_else(|| child["id"].as_str()).or_else(|| child["recordId"].as_str()) {
                by_id.entry(id.into()).or_default().push(child.clone());
            }
            children(child, by_id);
        }
    }
    for field in WRAPPER_FIELDS {
        if value[*field].is_object() { children(&value[*field], by_id); }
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
            !["kind", "bankId", "examId", "submittedAt"].iter().any(|field| {
                record[*field].as_str().zip(child[*field].as_str()).is_some_and(|(current, old)| current != old)
            })
        })) { return false; }
        discarded.remove(id);
        true
    });
    discarded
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
        "listening-highlights" => !document.id.strip_prefix("question:").is_some_and(|id| retired_id(id) || discarded.contains(id)),
        "settings" => match document.id.strip_prefix("legacy-import:") {
            Some("recovery.interrupted") => false,
            Some(layer) if layer.starts_with("recovery.") || layer == "practice.reviewPlans" => clean_archive(value, discarded),
            _ => true,
        },
        _ => true,
    }
}
