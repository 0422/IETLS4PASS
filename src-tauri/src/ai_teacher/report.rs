// 2026-11-28：分数、题号、模态和时间由宿主计算，模型只返回有限形状的解释候选。
use super::{adapters::id_valid, contracts::*, evidence::{Kind, Snapshot}, taxonomy};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};

// 2026-11-29：这是响应体的硬上限，不是正常报告的目标长度。
// 单次模型输出已由 max_tokens 限制在 4096（普通）或 8192（DeepSeek）个 token，
// 即使中文 JSON 通常也只有十几到三十几 KiB；128 KiB 用于防止异常端点返回超长内容占用内存。
pub const MAX_OUTPUT: usize = 128 * 1024;

pub fn timestamp(milliseconds: i64) -> Result<String, String> {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(milliseconds) * 1_000_000)
        .ok().and_then(|time| time.format(&Rfc3339).ok()).ok_or("REPORT_TIME_INVALID".into())
}

pub fn parse_candidate(raw: &str) -> Result<Candidate, &'static str> {
    if raw.len() > MAX_OUTPUT { return Err("MODEL_RESPONSE_BUDGET"); }
    let text = json_slice(raw);
    let value: Value = serde_json::from_str(text).map_err(|_| "MODEL_JSON_INVALID")?;
    let candidate: Candidate = serde_json::from_str(text).map_err(|_| "MODEL_SCHEMA_INVALID")?;
    if json!(candidate) != value { return Err("MODEL_SCHEMA_INVALID"); }
    Ok(candidate)
}

// 2026-11-29：模型偶尔用代码围栏或前后说明包裹 JSON，只解析实际对象。
pub(crate) fn json_slice(raw: &str) -> &str {
    let trimmed = raw.trim_start_matches('\u{feff}').trim();
    let candidate = match trimmed.split_once("```") {
        Some((_, rest)) => {
            let inner = rest.split_once("```").map_or(rest, |(inside, _)| inside);
            // 去掉 ```json 这一行的语言标记，保留其后的对象。
            match inner.split_once('\n') {
                Some((first, body)) if !first.trim_start().starts_with('{') => body,
                _ => inner,
            }.trim()
        }
        None => trimmed,
    };
    if candidate.starts_with('{') && candidate.ends_with('}') { return candidate; }
    match candidate.find('{') {
        Some(start) => match balanced_object(&candidate[start..]) {
            Some(end) => &candidate[start..start + end],
            None => candidate,
        },
        None => candidate,
    }
}

// 2026-11-29：按字符串和转义状态找到第一个完整对象，避免说明文字里的花括号干扰。
fn balanced_object(text: &str) -> Option<usize> {
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;
    for (index, ch) in text.char_indices() {
        if in_string {
            if escaped { escaped = false; }
            else if ch == '\\' { escaped = true; }
            else if ch == '"' { in_string = false; }
            continue;
        }
        match ch {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth = depth.checked_sub(1)?;
                if depth == 0 { return Some(index + ch.len_utf8()); }
            }
            _ => {}
        }
    }
    None
}

fn blank(answer: &Answer) -> bool {
    match answer { Answer::Blank(()) => true, Answer::Text(text) => text.trim().is_empty(),
        Answer::Set(items) => items.is_empty() || items.iter().all(|text| text.trim().is_empty()) }
}

pub fn outcomes(attempt: &LearningAttempt) -> BTreeMap<String, Outcome> {
    let mut outcomes = BTreeMap::new();
    if let Some(answers) = attempt.answers() {
        for (id, answer) in answers {
            outcomes.insert(id.clone(), if blank(answer) { Outcome::Unanswered } else { Outcome::Unknown });
        }
    }
    if let Some(objective) = &attempt.objective {
        for item in &objective.items {
            let outcome = if item.points == item.possible { Outcome::Correct }
                else if item.points > 0.0 { Outcome::PartiallyCorrect }
                else if outcomes.get(&item.question_id) == Some(&Outcome::Unanswered) { Outcome::Unanswered }
                else { Outcome::Incorrect };
            outcomes.insert(item.question_id.clone(), outcome);
        }
    }
    outcomes
}

// 2026-11-28：听力空白只在已存答案对象存在时判定，评分行决定正式题号。
pub fn listening_outcomes(attempt:&LearningAttempt)->BTreeMap<String,Outcome>{
    let mut result=outcomes(attempt);
    if let Some(objective)=attempt.objective.as_ref().filter(|score|!score.items.is_empty()) {
        let official=objective.items.iter().map(|item|&item.question_id).collect::<BTreeSet<_>>();
        result.retain(|id,_|official.contains(id));
        for (id,outcome) in &mut result {
            if *outcome==Outcome::Incorrect && attempt.answers().is_some_and(|answers|!answers.contains_key(id)) {
                *outcome=Outcome::Unanswered;
            }
        }
    }
    result
}

fn text_ok(value: &str, model: bool) -> bool {
    // 2026-11-29：听力说明通过引用证据解释数字，正式成绩与精听时间由程序提供。
    !value.trim().is_empty() && value.len() <= 3000 && !value.chars().any(|c| c.is_control() && c != '\n' && c != '\t')
        && (!model || !value.contains("://") && !value.contains("www."))
}

pub fn validate_findings_version(attempt: &LearningAttempt, snapshot: &Snapshot, candidate: &Candidate, granted: Option<&[String]>,version:&str) -> Result<(), String> {
    let model = granted.is_some();
    // 2026-11-29：听力全节总结可引用具体题目，仍不关联到任何单题。
    let listening_model = model && attempt.subject() == Subject::Listening && version == taxonomy::LISTENING_VERSION;
    let known = outcomes(attempt);
    let mut findings = BTreeMap::new();
    if candidate.findings.len() > 64 || candidate.weaknesses.len() > 64 { return Err("REPORT_LIMIT".into()); }
    for finding in &candidate.findings {
        // 2026-11-29：早期通用报告仍按原契约校验，正式听力报告允许数字说明。
        if model && !listening_model && (finding.statement.chars().any(char::is_numeric)
            || finding.verify_by.as_ref().is_some_and(|text|text.chars().any(char::is_numeric))) {
            return Err("REPORT_PROSE_CONTAINS_NUMBER".into());
        }
        // 2026-11-29：区分发现项的各项失败原因，错误码不包含模型原文或个人资料。
        if !id_valid(&finding.id) { return Err("REPORT_FINDING_ID_INVALID".into()); }
        if findings.insert(&finding.id, finding).is_some() { return Err("REPORT_FINDING_ID_DUPLICATE".into()); }
        if !text_ok(&finding.statement, model) { return Err("REPORT_FINDING_TEXT_INVALID".into()); }
        if model && finding.kind == FindingKind::Fact { return Err("REPORT_MODEL_FACT_NOT_ALLOWED".into()); }
        match (finding.kind, finding.verify_by.as_deref()) {
            (FindingKind::Hypothesis, None) => return Err("REPORT_HYPOTHESIS_RETEST_MISSING".into()),
            (FindingKind::Hypothesis, Some(text)) if !text_ok(text, model) => return Err("REPORT_HYPOTHESIS_RETEST_INVALID".into()),
            (FindingKind::Hypothesis, Some(_)) | (_, None) => {},
            (_, Some(_)) => return Err("REPORT_RETEST_UNEXPECTED".into()),
        }
        if finding.kind == FindingKind::Insufficient && finding.valence != Valence::Neutral {
            return Err("REPORT_INSUFFICIENT_VALENCE_INVALID".into());
        }
        if matches!(finding.kind, FindingKind::Fact | FindingKind::Inference) && finding.evidence_ids.is_empty() {
            return Err("REPORT_FINDING_EVIDENCE_MISSING".into());
        }
        if finding.evidence_ids.len() > 32 || finding.question_ids.len() > 32
            || finding.question_ids.iter().collect::<BTreeSet<_>>().len() != finding.question_ids.len()
            || finding.evidence_ids.iter().collect::<BTreeSet<_>>().len() != finding.evidence_ids.len() {
            return Err("REPORT_FINDING_REFERENCES_INVALID".into());
        }
        if finding.question_ids.iter().any(|id| !known.contains_key(id)) {
            return Err("REPORT_FINDING_QUESTION_UNKNOWN".into());
        }
        let section_summary = listening_model && finding.question_ids.is_empty();
        let mut anchored = BTreeSet::new();
        for id in &finding.evidence_ids {
            let item = snapshot.item(id).ok_or("REPORT_EVIDENCE_UNKNOWN")?;
            if granted.is_some_and(|ids| !ids.contains(id)) { return Err("REPORT_EVIDENCE_OUT_OF_SCOPE".into()); }
            if !section_summary && !item.anchor.question_ids.is_empty() {
                if !item.anchor.question_ids.iter().any(|id| finding.question_ids.contains(id)) {
                    return Err("REPORT_EVIDENCE_OTHER_QUESTION".into());
                }
                anchored.extend(item.anchor.question_ids.iter());
            }
        }
        // 2026-11-28：文本模型没有音图输入，不能把这些媒介写成已检查的证据。
        if model {
            let statement = finding.statement.to_lowercase();
            if ["我听到", "音频显示", "录音显示", "图中显示", "图表显示", "图像显示",
                "实测", "测得", "基频", "录音中确实", "the audio shows", "i heard", "the recording shows",
                "the image shows", "the chart shows","measured pitch","measured energy"]
                .iter().any(|claim| statement.contains(claim)) {
                return Err("REPORT_MODALITY_UNSUPPORTED".into());
            }
        }
        // 2026-11-29：逐题推断必须覆盖每个题号，全节材料仅作补充。
        if finding.kind == FindingKind::Inference && finding.question_ids.iter().any(|id| !anchored.contains(id)) {
            return Err("REPORT_EVIDENCE_QUESTION_MISSING".into());
        }
    }
    let mut observations = BTreeSet::new();
    for observation in &candidate.weaknesses {
        let finding = findings.get(&observation.finding_id).ok_or("REPORT_FINDING_UNKNOWN")?;
        if !observations.insert((&observation.code, &observation.question_id, &observation.finding_id)) {
            return Err("REPORT_OBSERVATION_DUPLICATE".into());
        }
        taxonomy::validate_observation(attempt, version, observation, finding, snapshot, model)?;
    }
    Ok(())
}

pub fn local_candidate(attempt: &LearningAttempt, snapshot: &Snapshot) -> Candidate {
    let mut candidate = Candidate { findings: vec![], weaknesses: vec![] };
    if attempt.subject() != Subject::Listening { return candidate; }
    for (question, outcome) in outcomes(attempt) {
        if outcome != Outcome::Unanswered { continue; }
        let Some(item) = snapshot.manifest.items.iter().find(|item| item.kind == Kind::UserAnswer && item.anchor.question_ids.contains(&question)) else { continue; };
        let id = format!("unanswered-{}", candidate.findings.len() + 1);
        candidate.findings.push(Finding { id: id.clone(), kind: FindingKind::Fact, valence: Valence::Weakness,
            statement: "本题保留的作答为空。".into(), question_ids: vec![question.clone()],
            evidence_ids: vec![item.evidence_id.clone()], verify_by: None });
        candidate.weaknesses.push(WeaknessObservation { code: "L_UNANSWERED".into(), question_id: Some(question), finding_id: id, reliability: Reliability::Observed });
        if candidate.findings.len() == 64 { break; }
    }
    candidate
}

pub fn subject_data(attempt: &LearningAttempt, snapshot: &Snapshot, findings: &[Finding]) -> SubjectData {
    let outcomes = outcomes(attempt);
    match &attempt.detail {
        AttemptDetail::Listening { .. } => {
            let ids: BTreeSet<_> = snapshot.manifest.items.iter().filter(|item| item.kind == Kind::TranscriptSentence && item.anchor.media_hash.is_some())
                .flat_map(|item| item.anchor.question_ids.iter()).filter(|id| outcomes.contains_key(*id)).collect();
            let alignment_coverage = AlignmentCoverage { anchored_questions: ids.len(), total_questions: outcomes.len() };
            let items = outcomes.into_iter().map(|(question_id, outcome)| OutcomeItem {
                finding_ids: findings.iter().filter(|finding| finding.question_ids.contains(&question_id)).map(|finding| finding.id.clone()).collect(),
                question_id, outcome,
            }).collect();
            SubjectData::Listening { items, alignment_coverage, tips: vec![],narrative:None,supplied_evidence:None }
        }
        AttemptDetail::Reading { .. } => SubjectData::Reading { question_ids: outcomes.into_keys().collect(), passage_evidence_ids: vec![] },
        AttemptDetail::Speaking { .. } => SubjectData::Speaking {
            evidence_mode: if snapshot.manifest.items.iter().any(|item| item.kind == Kind::SpeakingTurn) { EvidenceMode::TextOnly } else { EvidenceMode::Partial },
            bands: None,
        },
        AttemptDetail::Writing { task, .. } => SubjectData::Writing {
            task: task.clone(), visual_evidence: if task == "2" { VisualEvidence::NotRequired }
                else if snapshot.manifest.quality == Quality::AtAttempt && snapshot.manifest.items.iter().any(|item| item.kind == Kind::Image) { VisualEvidence::Verified }
                else { VisualEvidence::Unknown },
            bands: None,
        },
    }
}

// 2026-11-29：只规范可唯一匹配的正式题号和重复引用，证据仍须通过授权及关联校验。
fn normalize_question_id(id: &mut String, known: &BTreeMap<String, Outcome>) {
    let value = id.trim();
    if known.contains_key(value) {
        *id = value.to_owned();
        return;
    }
    let number = value.strip_prefix('q').or_else(|| value.strip_prefix('Q'))
        .or_else(|| value.strip_prefix('第').and_then(|rest| rest.strip_suffix('题')))
        .unwrap_or(value).trim();
    if !number.bytes().all(|digit| digit.is_ascii_digit()) { return; }
    let Ok(number) = number.parse::<u32>() else { return; };
    let canonical = format!("q{number}");
    if known.contains_key(&canonical) { *id = canonical; }
}

fn deduplicate_references(ids: &mut Vec<String>) {
    let mut seen = BTreeSet::new();
    ids.retain(|id| seen.insert(id.clone()));
}

// 2026-11-29：正式听力逐项验收时复用题号规范和引用去重。
fn normalize_finding(finding: &mut Finding, known: &BTreeMap<String, Outcome>) -> Result<(), &'static str> {
    for id in &mut finding.question_ids { normalize_question_id(id, known); }
    deduplicate_references(&mut finding.question_ids);
    if finding.question_ids.iter().any(|id| !known.contains_key(id)) {
        return Err("REPORT_FINDING_QUESTION_UNKNOWN");
    }
    deduplicate_references(&mut finding.evidence_ids);
    if finding.verify_by.as_deref().is_some_and(|text| text.trim().is_empty()) {
        finding.verify_by = None;
    }
    Ok(())
}

pub fn parse_listening_candidate(raw:&str, attempt:&LearningAttempt)->Result<ListeningCandidate,&'static str>{
    if raw.len()>MAX_OUTPUT{return Err("MODEL_RESPONSE_BUDGET");}
    let text=json_slice(raw);
    let source:Value=serde_json::from_str(text).map_err(|_|"MODEL_JSON_INVALID")?;
    let mut candidate:ListeningCandidate=serde_json::from_str(text).map_err(|_|"MODEL_SCHEMA_INVALID")?;
    if json!(candidate)!=source { return Err("MODEL_SCHEMA_INVALID"); }
    let known = listening_outcomes(attempt);
    for finding in &mut candidate.findings {
        normalize_finding(finding, &known)?;
    }
    for observation in &mut candidate.weaknesses {
        if let Some(id) = &mut observation.question_id {
            normalize_question_id(id, &known);
            if !known.contains_key(id.as_str()) { return Err("TAXONOMY_QUESTION_INVALID"); }
        }
    }
    if let Some(summary) = &mut candidate.narrative.summary {
        deduplicate_references(&mut summary.finding_ids);
    }
    for highlight in &mut candidate.narrative.highlights {
        deduplicate_references(&mut highlight.evidence_ids);
        deduplicate_references(&mut highlight.related_finding_ids);
    }
    deduplicate_references(&mut candidate.narrative.omitted_highlight_ids);
    for tip in &mut candidate.narrative.tips { deduplicate_references(&mut tip.finding_ids); }
    if !super::schema::candidate(&json!(candidate)) {
        return Err("MODEL_SCHEMA_INVALID");
    }
    Ok(candidate)
}

// 2026-11-29：顶层身份必须可靠，各教学项目可分别接受。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListeningReply {
    schema_version: u8,
    attempt_id: String,
    snapshot_id: String,
    #[serde(default)]
    findings: Value,
    #[serde(default)]
    weaknesses: Value,
    #[serde(default)]
    narrative: Value,
}

fn omit(omissions: &mut Vec<ReportOmission>, section: ReportSection, reason: &str, count: usize) {
    if let Some(item) = omissions.iter_mut().find(|item| item.section == section && item.reason == reason) {
        item.count += count;
    } else {
        omissions.push(ReportOmission { section, reason: reason.into(), count });
    }
}

fn reply_items<'a>(value: &'a Value, limit: usize, section: ReportSection, omissions: &mut Vec<ReportOmission>) -> &'a [Value] {
    let Some(items) = value.as_array() else {
        omit(omissions, section, "MODEL_SECTION_INVALID", 1);
        return &[];
    };
    if items.len() > limit { omit(omissions, section, "REPORT_LIMIT", items.len() - limit); }
    &items[..items.len().min(limit)]
}

fn checked_reply_item<T: DeserializeOwned>(value: &Value, section: ReportSection, omissions: &mut Vec<ReportOmission>,
    validate: impl FnOnce(&mut T) -> Result<(), String>) -> Option<T> {
    let result = serde_json::from_value::<T>(value.clone()).map_err(|_| "MODEL_ITEM_INVALID".to_string())
        .and_then(|mut item| { validate(&mut item)?; Ok(item) });
    match result {
        Ok(item) => Some(item),
        Err(reason) => { omit(omissions, section, &reason, 1); None }
    }
}

pub fn accept_listening_reply(raw: &str, attempt: &LearningAttempt, snapshot: &Snapshot, granted: &[String])
    -> Result<(Candidate, ListeningNarrative, Vec<ReportOmission>), String> {
    if raw.len() > MAX_OUTPUT { return Err("MODEL_RESPONSE_BUDGET".into()); }
    let reply: ListeningReply = serde_json::from_str(json_slice(raw)).map_err(|error|
        if error.is_syntax() || error.is_eof() { "MODEL_JSON_INVALID" } else { "MODEL_SCHEMA_INVALID" })?;
    if reply.schema_version != 1 { return Err("MODEL_SCHEMA_INVALID".into()); }
    if reply.attempt_id != attempt.attempt_id || reply.snapshot_id != snapshot.snapshot_id {
        return Err("MODEL_RESULT_ID_MISMATCH".into());
    }
    let mut omissions = Vec::new();
    let mut candidate = Candidate { findings: vec![], weaknesses: vec![] };
    let known = listening_outcomes(attempt);
    let findings = reply_items(&reply.findings, 64, ReportSection::Findings, &mut omissions);
    let mut id_counts = BTreeMap::<&str, usize>::new();
    for id in findings.iter().filter_map(|item| item["id"].as_str()) {
        *id_counts.entry(id).or_default() += 1;
    }
    for value in findings {
        if let Some(finding) = checked_reply_item(value, ReportSection::Findings, &mut omissions, |item: &mut Finding| {
            if item.valence == Valence::Strength { return Err("REPORT_STRENGTH_UNSUPPORTED".into()); }
            if id_counts.get(item.id.as_str()).copied().unwrap_or_default() > 1 {
                return Err("REPORT_FINDING_ID_DUPLICATE".into());
            }
            normalize_finding(item, &known)?;
            let single = Candidate { findings: vec![item.clone()], weaknesses: vec![] };
            validate_findings_version(attempt, snapshot, &single, Some(granted), taxonomy::LISTENING_VERSION)
        }) { candidate.findings.push(finding); }
    }
    let mut observed = BTreeSet::new();
    for value in reply_items(&reply.weaknesses, 64, ReportSection::Weaknesses, &mut omissions) {
        if let Some(weakness) = checked_reply_item(value, ReportSection::Weaknesses, &mut omissions,
            |item: &mut WeaknessObservation| {
                if let Some(id) = &mut item.question_id { normalize_question_id(id, &known); }
                let finding = candidate.findings.iter().find(|finding| finding.id == item.finding_id)
                    .ok_or("REPORT_FINDING_UNKNOWN")?;
                taxonomy::validate_observation(attempt, taxonomy::LISTENING_VERSION, item, finding, snapshot, true)?;
                if !observed.insert((item.code.clone(), item.question_id.clone(), item.finding_id.clone())) {
                    return Err("REPORT_OBSERVATION_DUPLICATE".into());
                }
                Ok(())
            }) { candidate.weaknesses.push(weakness); }
    }

    let annotations = granted.iter().filter(|id| snapshot.item(id).is_some_and(|item| item.kind == Kind::Annotation))
        .cloned().collect::<Vec<_>>();
    let empty_narrative = || ListeningNarrative {
        summary: None, highlights: vec![], omitted_highlight_ids: annotations.clone(), tips: vec![],
    };
    let mut narrative = empty_narrative();
    let validate = |part: &ListeningNarrative| validate_narrative(part, snapshot, &candidate.findings, granted);
    if let Some(summary) = reply.narrative.get("summary") {
        if !summary.is_null() {
            narrative.summary = checked_reply_item(summary, ReportSection::Summary, &mut omissions, |item: &mut Summary| {
                deduplicate_references(&mut item.finding_ids);
                validate(&ListeningNarrative { summary: Some(item.clone()), ..empty_narrative() })
            });
        }
    } else {
        omit(&mut omissions, ReportSection::Summary, "MODEL_SECTION_INVALID", 1);
    }
    let mut covered = BTreeSet::new();
    for value in reply_items(&reply.narrative["highlights"], 24, ReportSection::Highlights, &mut omissions) {
        if let Some(highlight) = checked_reply_item(value, ReportSection::Highlights, &mut omissions, |item: &mut HighlightAnalysis| {
            deduplicate_references(&mut item.evidence_ids);
            deduplicate_references(&mut item.related_finding_ids);
            if item.evidence_ids.iter().any(|id| covered.contains(id)) {
                return Err("REPORT_HIGHLIGHT_SCOPE_INVALID".into());
            }
            let remaining = annotations.iter().filter(|id| !item.evidence_ids.contains(id)).cloned().collect();
            validate(&ListeningNarrative { highlights: vec![item.clone()], omitted_highlight_ids: remaining,
                ..empty_narrative() })
        }) {
            covered.extend(highlight.evidence_ids.iter().cloned());
            narrative.highlights.push(highlight);
        }
    }
    narrative.omitted_highlight_ids.retain(|id| !covered.contains(id));
    for value in reply_items(&reply.narrative["tips"], 5, ReportSection::Tips, &mut omissions) {
        if let Some(tip) = checked_reply_item(value, ReportSection::Tips, &mut omissions, |item: &mut Tip| {
            deduplicate_references(&mut item.finding_ids);
            validate(&ListeningNarrative { tips: vec![item.clone()], ..empty_narrative() })
        }) { narrative.tips.push(tip); }
    }
    validate(&narrative)?;
    Ok((candidate, narrative, omissions))
}

pub fn validate_narrative(narrative:&ListeningNarrative,snapshot:&Snapshot,findings:&[Finding],granted:&[String])->Result<(),String>{
    fn allowed_text(text:&str,limit:usize)->bool{
        text.chars().count()<=limit && text_ok(text,true) &&
        !["我听到", "实测", "测得", "录音显示", "音频显示","图像显示","基频","声谱","录音中确实",
        "i heard","the recording shows","the audio shows","the chart shows","actually pronounced","measured"]
        .iter().any(|value|text.to_lowercase().contains(value))
    }
    let linked=|ids:&[String],limit:usize| ids.len()<=limit&&ids.iter().collect::<BTreeSet<_>>().len()==ids.len()
        && ids.iter().all(|id|findings.iter().any(|finding|&finding.id==id&&finding.kind!=FindingKind::Insufficient));
    if narrative.highlights.len()>24 || narrative.tips.len()>5 || narrative.omitted_highlight_ids.len()>450
        || narrative.summary.as_ref().is_some_and(|summary| summary.finding_ids.is_empty() ||
            !allowed_text(&summary.statement,900)||!linked(&summary.finding_ids,10)) {
        return Err("REPORT_LISTENING_NARRATIVE_INVALID".into());
    }
    let annotations=granted.iter().filter(|id|snapshot.item(id).is_some_and(|item|item.kind==Kind::Annotation)).collect::<BTreeSet<_>>();
    let mut used=BTreeSet::new();
    for entry in &narrative.highlights {
        if entry.evidence_ids.is_empty() || entry.evidence_ids.len()>12 || !allowed_text(&entry.explanation,1000)
            || !allowed_text(&entry.practice,700) || entry.pronunciation.as_ref().is_some_and(|value|
                entry.basis==HighlightBasis::Insufficient || !allowed_text(value,240))
            || !linked(&entry.related_finding_ids,12) ||
            !entry.related_finding_ids.iter().all(|id|findings.iter().any(|finding|&finding.id==id
                && finding.evidence_ids.iter().any(|evidence|entry.evidence_ids.contains(evidence)))) {
            return Err("REPORT_HIGHLIGHT_INVALID".into());
        }
        for id in &entry.evidence_ids {if !annotations.contains(id)||!used.insert(id){return Err("REPORT_HIGHLIGHT_SCOPE_INVALID".into());}}
    }
    for id in &narrative.omitted_highlight_ids {
        if !annotations.contains(id)||!used.insert(id){return Err("REPORT_HIGHLIGHT_SCOPE_INVALID".into());}
    }
    if used!=annotations{return Err("REPORT_HIGHLIGHT_COVERAGE_MISSING".into());}
    for tip in &narrative.tips {
        if tip.finding_ids.is_empty()||!linked(&tip.finding_ids,12)||!allowed_text(&tip.action,700)||!allowed_text(&tip.success_criterion,400){
            return Err("REPORT_TIP_INVALID".into());
        }
    }
    Ok(())
}

pub fn listening_subject_data(attempt:&LearningAttempt,snapshot:&Snapshot,findings:&[Finding],narrative:Option<ListeningNarrative>,granted:&[String])->SubjectData{
    let mut data=subject_data(attempt,snapshot,findings);
    if let (SubjectData::Listening{items,narrative:slot,tips,supplied_evidence,..},Some(narrative))=(&mut data,narrative){
        let official=listening_outcomes(attempt);
        items.retain_mut(|item|{
            if let Some(outcome)=official.get(&item.question_id){item.outcome=*outcome;true}else{false}
        });
        *tips=narrative.tips.clone();
        *slot=Some(narrative);
        *supplied_evidence=Some(granted.to_vec());
    }
    data
}

#[cfg(test)]
mod tests {
    use super::json_slice;

    #[test]
    fn extracts_json_from_fences_and_surrounding_text() {
        assert_eq!(json_slice("```json\n{\"a\":1}\n```"), "{\"a\":1}");
        assert_eq!(json_slice("说明：\n{\"a\":\"}\",\"b\":[1,2]}\n以上。"), "{\"a\":\"}\",\"b\":[1,2]}");
        assert_eq!(json_slice("{\"a\":1}"), "{\"a\":1}");
    }
}
