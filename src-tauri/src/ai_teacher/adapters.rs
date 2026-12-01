// 2026-11-28：只适配宿主已接纳的四科正式记录，历史缺失值保持为空。
use super::{contracts::*, hash};
use serde_json::{json, Value};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

pub fn date(value: &str) -> Option<i64> {
    i64::try_from(OffsetDateTime::parse(value, &Rfc3339).ok()?.unix_timestamp_nanos().div_euclid(1_000_000)).ok()
}

pub fn id_valid(value: &str) -> bool {
    !value.is_empty() && value.len() <= 240 && !value.chars().any(char::is_control)
}

fn text(value: &Value) -> Option<String> {
    value.as_str().filter(|value| id_valid(value)).map(str::to_owned)
}

fn score(points: &Value, possible: &Value) -> Option<(f64, f64)> {
    let pair = (points.as_f64()?, possible.as_f64()?);
    (pair.0 >= 0.0 && pair.1 > 0.0 && pair.0 <= pair.1).then_some(pair)
}

fn section(value: &str) -> Option<u8> {
    let segments: Vec<_> = value.strip_prefix("cambridge-")?.split('-').collect();
    match segments.as_slice() {
        [book, test, section] if book.parse::<u8>().is_ok() && matches!(test.parse::<u8>(), Ok(1..=4)) =>
            section.parse::<u8>().ok().filter(|value| (1..=4).contains(value)),
        _ => None,
    }
}

pub fn adapt_attempt(subject: Subject, id: &str, native: &Value) -> Result<LearningAttempt, String> {
    if !id_valid(id) || native["id"] != id { return Err("NATIVE_ID_MISMATCH".into()); }
    let title = native["title"].as_str().ok_or("NATIVE_TITLE_MISSING")?.to_owned();
    let mut bank_id = None;
    let mut objective = None;
    let mut missing = vec![Missing::Question, Missing::SourceRevision];
    let (native_question_id, question_key, detail, stamp, basis, elapsed_ms) = match subject {
        Subject::Reading | Subject::Listening => {
            if native["kind"] != subject.as_str() { return Err("NATIVE_SUBJECT_MISMATCH".into()); }
            bank_id = text(&native["bankId"]);
            let question = text(&native["examId"]);
            let key = bank_id.as_ref().zip(question.as_ref()).map(|(bank, exam)| hash::canonical(&json!([subject, bank, exam])));
            let answers = if native["answers"].is_null() { None } else {
                Some(serde_json::from_value::<Answers>(native["answers"].clone()).map_err(|_| "NATIVE_ANSWERS_INVALID")?)
            };
            if answers.is_none() { missing.push(Missing::NativeAnswers); }
            let items = native["details"].as_array().into_iter().flatten().filter_map(|row| {
                let (points, possible) = score(&row["points"], &row["possible"])?;
                Some(ScoreItem { question_id: text(&row["questionId"])?, points, possible, question_type: text(&row["type"]) })
            }).collect::<Vec<_>>();
            let total = score(&native["points"], &native["possible"]);
            if total.is_none() { missing.push(Missing::Objective); }
            if total.is_some() || !items.is_empty() {
                objective = Some(Objective {
                    points: total.map(|t| t.0), possible: total.map(|t| t.1), items,
                    basis: match native["source"].as_str() {
                        Some("legacy") => ScoreBasis::StoredLegacy,
                        Some("desktop") | None => ScoreBasis::StoredDesktop,
                        _ => ScoreBasis::Unknown,
                    },
                });
            }
            let detail = if subject == Subject::Listening {
                missing.extend([Missing::Explanation, Missing::Transcript, Missing::Audio, Missing::Alignment]);
                AttemptDetail::Listening { section: question.as_deref().and_then(section), answers }
            } else {
                missing.push(Missing::Explanation);
                AttemptDetail::Reading {
                    answers, timing_version: native["readingTiming"]["version"].as_u64(),
                    has_annotations: native["annotations"].is_object(),
                }
            };
            (question, key, detail, &native["submittedAt"], CompletionBasis::SubmittedAt, native["elapsedMs"].as_u64())
        }
        Subject::Speaking => {
            let rows = native["messages"].as_array().ok_or("NATIVE_MESSAGES_INVALID")?;
            if native["phase"] != "finished" || !rows.iter().any(|row| row["role"] == "user" &&
                row["content"].as_str().is_some_and(|content| !content.trim().is_empty())) {
                return Err("NATIVE_NOT_COMPLETED".into());
            }
            let part = native["part"].as_u64().filter(|part| (1..=3).contains(part)).ok_or("NATIVE_PART_INVALID")? as u8;
            let messages = rows.iter().map(|row| {
                let mut row = row.clone();
                if let Some(fields) = row.as_object_mut() { fields.remove("model"); }
                let message: SpeakingMessage = serde_json::from_value(row).map_err(|_| "NATIVE_MESSAGE_INVALID")?;
                if !matches!(message.role.as_str(), "user" | "assistant") ||
                    message.input.as_deref().is_some_and(|input| !matches!(input, "text" | "voice")) {
                    return Err("NATIVE_MESSAGE_INVALID");
                }
                Ok(message)
            }).collect::<Result<Vec<_>, _>>()?;
            let topic = text(&native["topicId"]);
            let key = topic.as_ref().map(|topic| hash::canonical(&json!([subject, topic])));
            missing.push(Missing::Audio);
            (topic, key, AttemptDetail::Speaking { part, messages }, &native["updatedAt"], CompletionBasis::FinishedUpdatedAt, native["elapsedMs"].as_u64())
        }
        Subject::Writing => {
            let task = native["task"].as_str().filter(|task| matches!(*task, "1" | "2")).ok_or("NATIVE_TASK_INVALID")?;
            let answer = native["answer"].as_str().filter(|value| !value.trim().is_empty()).ok_or("NATIVE_NOT_COMPLETED")?;
            let question = text(&native["questionId"]);
            let key = question.as_ref().map(|exam| hash::canonical(&json!([subject, task, exam])));
            if task == "1" { missing.push(Missing::Image); }
            (question, key, AttemptDetail::Writing { task: task.into(), answer: answer.into() }, &native["submittedAt"], CompletionBasis::SubmittedAt, None)
        }
    };
    let completed_at_ms = stamp.as_str().and_then(date);
    let completed_at = completed_at_ms.and_then(|_| stamp.as_str()).map(str::to_owned);
    if completed_at.is_none() { missing.push(Missing::Time); }
    let completion_basis = if completed_at.is_some() { basis } else { CompletionBasis::Unavailable };
    let mut identity=json!([subject, question_key, native_question_id, title, completed_at, elapsed_ms,
        objective, detail, native["details"], native["readingTiming"], native["annotations"]]);
    // 2026-11-28：新听力记录保护题源见证，旧记录和旧报告保留原有摘要。
    if subject==Subject::Listening && native["listeningSourceHash"].as_str().is_some_and(hash::valid) {
        identity.as_array_mut().expect("native identity").push(native["listeningSourceHash"].clone());
    }
    let digest=hash::json(&identity);
    let store = subject.store();
    Ok(LearningAttempt {
        contract_version: 1, attempt_id: format!("att_{}", hash::json(&json!(["learning-attempt-v1", subject, store, id]))),
        origin: Origin { store: store.into(), id: id.into(), digest, adapter_version: "1".into() },
        question: Question { key: question_key, bank_id, native_question_id, source_version: None },
        title, completed_at, completed_at_ms, completion_basis, elapsed_ms,
        evidence_status: EvidenceStatus { quality: Quality::FactsOnly, missing }, objective, detail,
    })
}
