// 2026-12-03：在本机写入和备份恢复时校验打字记录的索引、模式与提交数据。
use super::Document;
use serde_json::Value;

pub(super) fn is_collection(name: &str) -> bool {
    matches!(name, "typing-captures" | "typing-sessions" | "typing-dismissals")
}

fn text(value: &Value) -> bool {
    value.as_str().is_some_and(|text| !text.trim().is_empty())
}

fn index(value: &Value) -> Option<usize> {
    value.as_u64().and_then(|number| usize::try_from(number).ok())
}

fn mode(value: &Value) -> bool {
    matches!(value.as_str(), Some("copy" | "meaning"))
}

fn valid_word(value: &Value) -> bool {
    text(&value["target"])
        && ["meaning", "partOfSpeech", "context"].into_iter().all(|field| value[field].is_null() || value[field].is_string())
        && (value["acceptedSpellings"].is_null() || value["acceptedSpellings"].as_array().is_some_and(|items| items.iter().all(text)))
        && value["origins"].as_array().is_some_and(|items| !items.is_empty() && items.iter().all(|origin| {
            text(&origin["label"]) && matches!(origin["kind"].as_str(), Some("writing-word" | "writing-error" | "vocabulary" | "listening-error"))
                && (origin["kind"].as_str() != Some("writing-error") || ["wrong", "context", "questionId", "createdAt"].into_iter().all(|field| text(&origin[field])))
        }))
}

fn valid_attempt(value: &Value) -> bool {
    let difference = &value["difference"];
    matches!(value["outcome"].as_str(), Some("correct" | "difference" | "target-mismatch"))
        && text(&value["entered"]) && text(&value["at"]) && value["hinted"].is_boolean()
        && value["elapsedMs"].is_u64() && value["backspaces"].is_u64()
        && index(&difference["distance"]).zip(index(&difference["length"])).is_some_and(|(distance, length)| distance <= length)
        && difference["target"].is_string() && difference["input"].is_string()
        && ["targetMarks", "inputMarks"].into_iter().all(|field| {
            difference[field].as_array().is_some_and(|values| values.iter().all(|value| value.is_u64()))
        })
        && difference["errors"].as_array().is_some_and(|values| values.iter().all(|value| {
            matches!(value.as_str(), Some("omission" | "replacement" | "extra" | "duplicate" | "transpose" | "other"))
        }))
}

fn valid_session(value: &Value) -> bool {
    let config = &value["config"];
    let (Some(words), Some(turns), Some(cursor)) = (value["words"].as_array(), value["turns"].as_array(), index(&value["cursor"])) else {
        return false;
    };
    let finished = text(&value["finishedAt"]);
    text(&value["startedAt"]) && (finished || value["finishedAt"].is_null())
        && mode(&config["mode"]) && matches!(config["source"].as_str(), Some("writing-word" | "writing-error" | "vocabulary" | "typing-error"))
        && matches!(config["order"].as_str(), Some("random" | "errors" | "new" | "recent"))
        && text(&config["listId"]) && index(&config["count"]).is_some_and(|count| (1..=200).contains(&count))
        && config["repeatErrors"].is_boolean() && config["recordSpeed"].is_boolean()
        && !words.is_empty() && words.iter().all(valid_word)
        && cursor <= turns.len() && (finished || cursor < turns.len())
        && value["alternatives"].as_array().is_some_and(|values| values.iter().all(Value::is_string))
        && turns.iter().all(|turn| index(&turn["wordIndex"]).is_some_and(|word| word < words.len())
            && turn["repeat"].is_boolean() && turn["hinted"].is_boolean()
            && (turn["skipped"].is_null() || turn["skipped"].is_boolean())
            && turn["attempts"].as_array().is_some_and(|values| values.iter().all(valid_attempt)))
}

pub(super) fn valid_document(document: &Document) -> bool {
    let value = &document.value;
    if value["id"].as_str() != Some(document.id.as_str()) { return false; }
    match document.collection.as_str() {
        // "typing-captures" => valid_word(&value["word"]),
        // 2026-12-03：写作来源可记录稳定归组键，旧备份没有该字段时照常恢复。
        "typing-captures" => valid_word(&value["word"]) && (value["entryKey"].is_null() || text(&value["entryKey"])),
        "typing-sessions" => valid_session(value),
        "typing-dismissals" => mode(&value["mode"]) && text(&value["target"]) && text(&value["at"]),
        _ => false,
    }
}
