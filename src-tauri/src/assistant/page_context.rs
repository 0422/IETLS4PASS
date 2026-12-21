// 2026-12-08：限制页面上下文大小，并仅在需要时读取同题的上一条本机作答。
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::store::Database;

use super::Result;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Module {
    Reading,
    Listening,
    Writing,
    Speaking,
    Notes,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageContext {
    module: Module,
    title: String,
    data: Value,
    attempt: Option<Attempt>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", rename_all_fields = "camelCase")]
enum Attempt {
    Reading(PracticeAttempt),
    Listening(PracticeAttempt),
    Writing { task: String, question_id: String, bank_id: String, record_id: Option<String> },
    Speaking { topic_id: String, record_id: Option<String> },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PracticeAttempt {
    // 2026-12-19：阅读页比较上次作答时也须核验题面版本。
    reading_source_hash: Option<String>,
    bank_id: String,
    exam_id: String,
    legacy_exam_id: Option<String>,
    record_id: Option<String>,
}

impl PageContext {
    fn related_attempt(&self) -> Option<&Attempt> {
        self.attempt.as_ref().filter(|attempt| matches!((self.module, attempt),
            (Module::Reading, Attempt::Reading(_)) | (Module::Listening, Attempt::Listening(_))
            | (Module::Writing, Attempt::Writing { .. }) | (Module::Speaking, Attempt::Speaking { .. })
        ))
    }

    pub(super) fn message(&self) -> Result<String> {
        let data = json!({
            "module": self.module,
            "title": self.title,
            "data": self.data,
            "hasPriorAttemptLookup": self.related_attempt().is_some(),
        }).to_string();
        if !self.data.is_object() || data.len() > 144 * 1024 {
            return Err("当前页面信息过大或格式无效，请缩小范围后重试。".into());
        }
        // Ok(format!("当前页面上下文（资料）：\n{data}"))
        // 2026-12-12：让听力追问优先使用本节的题号、录音原文和时间戳。
        if matches!(self.module, Module::Listening) {
            return Ok(format!("当前页面上下文（资料）：\n{data}\n\n\
                回答听力问题时按题号核对题面、标准答案和解析。用户询问答案的原文依据时，\
                说明 transcript 中出现的实际语句，附上可用的起止秒数。answerExplanations 是题库解析。\
                transcriptStatus 为 partial 或 unavailable 时，明确说明当前原文资料的缺口。"));
        }
        Ok(format!("当前页面上下文（资料）：\n{data}"))
    }

    // 2026-12-08：用户要求引用当前页原文时，核对待写内容来自本轮可见资料。
    pub(super) fn contains_text(&self, text: &str) -> bool {
        self.title.contains(text) || contains_text(&self.data, text)
    }

    pub(super) fn previous(&self, db: &Database) -> Result<Option<Value>> {
        let Some(attempt) = self.related_attempt() else { return Ok(None); };
        let connection = db.lock()?;
        let lookup = match attempt {
            Attempt::Reading(reference) => return previous_practice(&connection, "reading", reference),
            Attempt::Listening(reference) => return previous_practice(&connection, "listening", reference),
            Attempt::Writing { task, question_id, bank_id, record_id } =>
                previous_writing(&connection, task, question_id, bank_id, record_id.as_deref()),
            Attempt::Speaking { topic_id, record_id } => previous_speaking(&connection, topic_id, record_id.as_deref()),
        };
        lookup.map_err(|error| format!("无法读取同题历史记录：{error}"))
    }
}

pub(super) fn contains_text(value: &Value, text: &str) -> bool {
    match value {
        Value::String(value) => value.contains(text),
        Value::Array(items) => items.iter().any(|item| contains_text(item, text)),
        Value::Object(items) => items.values().any(|item| contains_text(item, text)),
        _ => false,
    }
}

fn clip(value: &Value, max: usize) -> Option<String> {
    value.as_str().map(|text| text.chars().take(max).collect())
}

fn answer(value: &Value) -> Option<String> {
    if let Some(items) = value.as_array() {
        return Some(items.iter().filter_map(Value::as_str).take(8).collect::<Vec<_>>()
            .join(" / ").chars().take(150).collect());
    }
    clip(value, 150)
}

// 2026-12-08：从工作区认可的记录中按现有排序定位上一次提交。
fn previous_practice(connection: &Connection, kind: &str, reference: &PracticeAttempt) -> Result<Option<Value>> {
    let mut matching = crate::store::read_records(connection)?.into_iter().filter(|record| {
        record["kind"] == kind && record["bankId"] == reference.bank_id.as_str()
            && record["examId"].as_str().is_some_and(|exam_id| {
                exam_id == reference.exam_id.as_str() || reference.legacy_exam_id.as_deref() == Some(exam_id)
            })
    });
    let previous = match &reference.record_id {
        Some(current) => matching.skip_while(|record| record["id"] != current.as_str()).nth(1),
        None => matching.next(),
    };
    // 2026-12-19：仅阅读限制同题比较，未核验或已换版的旧判分不附加到本轮题文。
    let previous = previous.filter(|record| kind != "reading" || reference.reading_source_hash.as_deref()
        .is_some_and(|hash| !hash.is_empty() && record["readingSourceHash"] == hash));
    Ok(previous.map(|record| {
        let details: Vec<_> = record["details"].as_array().into_iter().flatten().take(50).map(|item| json!({
            "questionId": clip(&item["questionId"], 80),
            "question": clip(&item["label"], 80),
            "answer": answer(&item["userAnswer"]),
            "correct": answer(&item["correctAnswer"]),
            "points": item["points"], "possible": item["possible"],
        })).collect();
        let answers: Vec<_> = record["answers"].as_object().into_iter().flatten().take(50)
            .map(|(id, value)| json!({ "id": id.chars().take(80).collect::<String>(), "answer": answer(value) })).collect();
        json!({
            "submittedAt": record["submittedAt"], "elapsedMs": record["elapsedMs"],
            "points": record["points"], "possible": record["possible"], "answers": answers, "details": details,
        })
    }))
}

fn previous_writing(connection: &Connection, task: &str, question: &str, bank: &str, current: Option<&str>)
    -> rusqlite::Result<Option<Value>>
{
    let row: Option<(String, String)> = connection.query_row(
        "WITH matching AS (
           SELECT id, document_json, json_extract(document_json, '$.submittedAt') AS stamp
           FROM workspace_documents WHERE collection = 'writing-submissions'
             AND json_extract(document_json, '$.task') = ?1
             AND json_extract(document_json, '$.questionId') = ?2
             AND COALESCE(json_extract(document_json, '$.bankId'), ?3) = ?3
         )
         SELECT id, document_json FROM matching
         WHERE ?4 IS NULL OR (stamp, id) < (SELECT stamp, id FROM matching WHERE id = ?4)
         ORDER BY stamp DESC, id DESC LIMIT 1",
        params![task, question, bank, current], |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional()?;
    let Some((id, raw)) = row else { return Ok(None); };
    let Ok(record) = serde_json::from_str::<Value>(&raw) else { return Ok(None); };
    let analysis = connection.query_row(
        "SELECT json_extract(document_json, '$.content') FROM workspace_documents
         WHERE collection = 'writing-analyses' AND json_extract(document_json, '$.submissionId') = ?1 LIMIT 1",
        [&id], |row| row.get::<_, Option<String>>(0),
    ).optional()?.flatten();
    Ok(Some(json!({
        "submittedAt": record["submittedAt"], "elapsedMs": record["elapsedMs"], "wordCount": record["wordCount"],
        "answer": clip(&record["answer"], 10000),
        "analysis": analysis.map(|text| text.chars().take(5000).collect::<String>()),
    })))
}

fn previous_speaking(connection: &Connection, topic: &str, current: Option<&str>) -> rusqlite::Result<Option<Value>> {
    let row: Option<(String, String)> = connection.query_row(
        "WITH matching AS (
           SELECT id, document_json, json_extract(document_json, '$.startedAt') AS stamp
           FROM workspace_documents WHERE collection = 'speaking-sessions'
             AND json_extract(document_json, '$.topicId') = ?1
         )
         SELECT id, document_json FROM matching
         WHERE json_extract(document_json, '$.phase') = 'finished'
           AND EXISTS (SELECT 1 FROM json_each(document_json, '$.messages')
                       WHERE json_extract(value, '$.role') = 'user')
           AND (?2 IS NULL OR (stamp, id) < (SELECT stamp, id FROM matching WHERE id = ?2))
         ORDER BY stamp DESC, id DESC LIMIT 1",
        params![topic, current], |row| Ok((row.get(0)?, row.get(1)?)),
    ).optional()?;
    let Some((id, raw)) = row else { return Ok(None); };
    let Ok(record) = serde_json::from_str::<Value>(&raw) else { return Ok(None); };
    let messages: Vec<_> = record["messages"].as_array().into_iter().flat_map(|items| items.iter().rev().take(16))
        .map(|item| json!({ "role": item["role"], "text": clip(&item["content"], 1400) })).rev().collect();
    // let analysis = connection.query_row(
    // "SELECT json_extract(document_json, '$.content') FROM workspace_documents
    // WHERE collection = 'speaking-analyses' AND json_extract(document_json, '$.sessionId') = ?1 LIMIT 1",
    // [&id], |row| row.get::<_, Option<String>>(0),
    // ).optional()?.flatten();
    // 2026-12-20：读取上次口语报告也核对会话版本，过期时仅提供作答并提示更新。
    let report = connection.query_row(
        "SELECT document_json FROM workspace_documents WHERE collection='speaking-analyses' AND id=?1",
        [&id], |row| row.get::<_,String>(0),
    ).optional()?.and_then(|raw| serde_json::from_str::<Value>(&raw).ok());
    let stale = report.as_ref().is_some_and(|value| !crate::store::speaking::analysis_current(&record, value));
    let analysis = report.as_ref().filter(|_| !stale).and_then(|value| value["content"].as_str());
    Ok(Some(json!({
        "startedAt": record["startedAt"], "elapsedMs": record["elapsedMs"], "messages": messages,
        "analysisNeedsRefresh": stale,
        "analysis": analysis.map(|text| text.chars().take(5000).collect::<String>()),
    })))
}

// 2026-12-20：助手仍可读到旧会话的回答，但不能把不匹配的报告带进上下文。
#[test]
fn speaking_context_omits_stale_report_text() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../../migrations/001_practice.sql")).unwrap();
    let session = json!({"id":"s","topicId":"p","phase":"finished","startedAt":"t","revision":2,
        "messages":[{"role":"user","content":"synthetic answer"}]});
    db.execute("INSERT INTO workspace_documents VALUES ('speaking-sessions','s',?1)",[session.to_string()]).unwrap();
    for revision in [1,2] {
        let report = json!({"sessionId":"s","topicId":"p","sessionRevision":revision,"messages":1,"content":"feedback"});
        db.execute("INSERT OR REPLACE INTO workspace_documents VALUES ('speaking-analyses','s',?1)",[report.to_string()]).unwrap();
        let context = previous_speaking(&db,"p",None).unwrap().unwrap();
        assert_eq!(context["analysisNeedsRefresh"],revision != 2);
        assert_eq!(context["analysis"].as_str(),(revision == 2).then_some("feedback"));
    }
}
