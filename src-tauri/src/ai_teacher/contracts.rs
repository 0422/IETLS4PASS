// 2026-11-28：学习记录、证据和报告使用稳定的 JSON wire contract。
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

macro_rules! enumeration {
    ($name:ident { $($item:ident),+ $(,)? }) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($item),+ }
    }
}
macro_rules! dto {
    ($name:ident { $($field:ident: $kind:ty),+ $(,)? }) => {
        #[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        pub struct $name { $(pub $field: $kind),+ }
    }
}
enumeration!(Subject { Listening, Reading, Speaking, Writing });
enumeration!(CompletionBasis { SubmittedAt, FinishedUpdatedAt, Unavailable });
enumeration!(Quality { AtAttempt, CurrentReference, FactsOnly });
enumeration!(Missing { NativeAnswers, Objective, Question, AnswerKey, Explanation, Transcript, Image, Audio, SourceRevision, Alignment, Permission, InputBudget, Time });
enumeration!(ScoreBasis { StoredDesktop, StoredLegacy, Unknown });
enumeration!(Mode { LocalRules, Model });
enumeration!(FindingKind { Fact, Inference, Hypothesis, Insufficient });
enumeration!(Valence { Strength, Weakness, Neutral });
enumeration!(Reliability { Observed, Supported, Tentative });
enumeration!(Outcome { Correct, Incorrect, PartiallyCorrect, Unanswered, Unknown });
enumeration!(EvidenceMode { TextOnly, AudioSupported, Partial });
enumeration!(VisualEvidence { NotRequired, Verified, Missing, Unknown });

impl Subject {
    pub fn as_str(self) -> &'static str {
        match self { Self::Listening => "listening", Self::Reading => "reading", Self::Speaking => "speaking", Self::Writing => "writing" }
    }

    pub fn store(self) -> &'static str {
        match self { Self::Listening | Self::Reading => "practice_records", Self::Speaking => "speaking-sessions", Self::Writing => "writing-submissions" }
    }
}

dto!(Origin { store: String, id: String, digest: String, adapter_version: String });
dto!(Question { key: Option<String>, bank_id: Option<String>, native_question_id: Option<String>, source_version: Option<String> });
dto!(EvidenceStatus { quality: Quality, missing: Vec<Missing> });
dto!(ScoreItem { question_id: String, points: f64, possible: f64, question_type: Option<String> });
dto!(Objective { points: Option<f64>, possible: Option<f64>, basis: ScoreBasis, items: Vec<ScoreItem> });

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(untagged)]
pub enum Answer { Text(String), Set(Vec<String>), Blank(()) }
pub type Answers = BTreeMap<String, Answer>;

dto!(SpeakingMessage {
    role: String, content: String, at: String, elapsed_ms: u64,
    phase: String, input: Option<String>, duration_ms: Option<u64>, audio_id: Option<String>
});

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "subject", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum AttemptDetail {
    Listening { section: Option<u8>, answers: Option<Answers> },
    Reading { answers: Option<Answers>, timing_version: Option<u64>, has_annotations: bool },
    Speaking { part: u8, messages: Vec<SpeakingMessage> },
    Writing { task: String, answer: String },
}

dto!(LearningAttempt {
    contract_version: u8, attempt_id: String, origin: Origin, question: Question, title: String,
    completed_at: Option<String>, completed_at_ms: Option<i64>, completion_basis: CompletionBasis,
    elapsed_ms: Option<u64>, evidence_status: EvidenceStatus, objective: Option<Objective>, detail: AttemptDetail
});

impl LearningAttempt {
    pub fn subject(&self) -> Subject {
        match self.detail {
            AttemptDetail::Listening { .. } => Subject::Listening,
            AttemptDetail::Reading { .. } => Subject::Reading,
            AttemptDetail::Speaking { .. } => Subject::Speaking,
            AttemptDetail::Writing { .. } => Subject::Writing,
        }
    }
    pub fn answers(&self) -> Option<&Answers> {
        match &self.detail {
            AttemptDetail::Listening { answers, .. } | AttemptDetail::Reading { answers, .. } => answers.as_ref(),
            _ => None,
        }
    }
}

dto!(PromptRef { id: String, content_hash: String, revision: String });
// 2026-11-29：保存部分接受时的项目类型、校验原因和数量，历史报告保持原格式。
enumeration!(ReportSection { Findings, Weaknesses, Summary, Highlights, Tips });
dto!(ReportOmission { section: ReportSection, reason: String, count: usize });

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Provenance {
    pub adapter_version: String,
    pub taxonomy_version: String,
    pub input_hash: String,
    pub prompt_fingerprint: Option<String>,
    pub prompts: Vec<PromptRef>,
    pub repair_used: bool,
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub omissions: Vec<ReportOmission>,
}
dto!(Facts { completed_at: Option<String>, objective: Option<Objective> });
dto!(Finding {
    id: String, kind: FindingKind, valence: Valence, statement: String,
    question_ids: Vec<String>, evidence_ids: Vec<String>, verify_by: Option<String>
});
dto!(WeaknessObservation { code: String, question_id: Option<String>, finding_id: String, reliability: Reliability });
dto!(OutcomeItem { question_id: String, outcome: Outcome, finding_ids: Vec<String> });
dto!(AlignmentCoverage { anchored_questions: usize, total_questions: usize });
dto!(Tip { finding_ids: Vec<String>, action: String, success_criterion: String });
dto!(Summary { statement:String, finding_ids:Vec<String> });
enumeration!(HighlightFocus { Vocabulary, Phrase, Grammar, Meaning, Pronunciation, ListeningStrategy });
enumeration!(HighlightBasis { TextExplanation, Hypothesis, Insufficient });
dto!(HighlightAnalysis {
    evidence_ids:Vec<String>, focus:HighlightFocus, basis:HighlightBasis, explanation:String,
    practice:String, pronunciation:Option<String>, related_finding_ids:Vec<String>
});
dto!(ListeningNarrative {
    summary:Option<Summary>, highlights:Vec<HighlightAnalysis>, omitted_highlight_ids:Vec<String>,
    tips:Vec<Tip>
});
dto!(ListeningCandidate {
    schema_version:u8, attempt_id:String, snapshot_id:String, findings:Vec<Finding>,
    weaknesses:Vec<WeaknessObservation>, narrative:ListeningNarrative
});
dto!(SpeakingBands { fluency_coherence: Option<f64>, lexical_resource: Option<f64>, grammar: Option<f64>, pronunciation: Option<f64> });
dto!(WritingBands { task_fulfilment: Option<f64>, coherence_cohesion: Option<f64>, lexical_resource: Option<f64>, grammar: Option<f64> });

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "subject", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum SubjectData {
    Listening {
        items: Vec<OutcomeItem>, alignment_coverage: AlignmentCoverage, tips: Vec<Tip>,
        #[serde(default,skip_serializing_if="Option::is_none")] narrative: Option<ListeningNarrative>,
        #[serde(default,skip_serializing_if="Option::is_none")] supplied_evidence: Option<Vec<String>>,
    },
    Reading { question_ids: Vec<String>, passage_evidence_ids: Vec<String> },
    Speaking { evidence_mode: EvidenceMode, bands: Option<SpeakingBands> },
    Writing { task: String, visual_evidence: VisualEvidence, bands: Option<WritingBands> },
}

dto!(SessionAnalysisReport {
    schema_version: u8, report_id: String, attempt_id: String, snapshot_id: String,
    job_id: String, version: i64, subject: Subject, created_at: String, mode: Mode,
    provenance: Provenance, evidence_status: EvidenceStatus, facts: Facts,
    findings: Vec<Finding>, weaknesses: Vec<WeaknessObservation>, subject_data: SubjectData
});

dto!(Candidate { findings: Vec<Finding>, weaknesses: Vec<WeaknessObservation> });
