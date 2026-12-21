// 2026-11-28：教师 IPC 与 Rust 使用相同的单练习和报告协议。
import type { Answers } from "../types";

export type Subject = "listening" | "reading" | "speaking" | "writing";
export type NativeStore = "practice_records" | "speaking-sessions" | "writing-submissions";
export type Quality = "at_attempt" | "current_reference" | "facts_only";
export type Missing = "native_answers" | "objective" | "question" | "answer_key" | "explanation"
  | "transcript" | "image" | "audio" | "source_revision" | "alignment" | "permission" | "input_budget" | "time";
export type Mode = "local_rules" | "model";
export type Reliability = "observed" | "supported" | "tentative";
export type Outcome = "correct" | "incorrect" | "partially_correct" | "unanswered" | "unknown";

export interface EvidenceStatus { quality: Quality; missing: Missing[] }
export interface Objective {
  points: number | null;
  possible: number | null;
  basis: "stored_desktop" | "stored_legacy" | "unknown";
  items: { questionId: string; points: number; possible: number; questionType: string | null }[];
}

export interface SpeakingMessage {
  role: "user" | "assistant";
  content: string;
  at: string;
  elapsedMs: number;
  phase: string;
  input: "text" | "voice" | null;
  durationMs: number | null;
  audioId: string | null;
}
export type AttemptDetail =
  | { subject: "listening"; section: 1 | 2 | 3 | 4 | null; answers: Answers | null }
  | { subject: "reading"; answers: Answers | null; timingVersion: number | null; hasAnnotations: boolean }
  | { subject: "speaking"; part: 1 | 2 | 3; messages: SpeakingMessage[] }
  | { subject: "writing"; task: "1" | "2"; answer: string };

export interface LearningAttempt {
  contractVersion: 1;
  attemptId: string;
  origin: { store: NativeStore; id: string; digest: string; adapterVersion: string };
  question: { key: string | null; bankId: string | null; nativeQuestionId: string | null; sourceVersion: string | null };
  title: string;
  completedAt: string | null;
  completedAtMs: number | null;
  completionBasis: "submitted_at" | "finished_updated_at" | "unavailable";
  elapsedMs: number | null;
  evidenceStatus: EvidenceStatus;
  objective: Objective | null;
  detail: AttemptDetail;
}

export type EvidenceKind = "question" | "user_answer" | "answer_key" | "objective_result" | "explanation" | "transcript_sentence"
  | "image" | "audio" | "essay" | "cue_card" | "speaking_turn" | "annotation";
export interface EvidenceAnchor {
  questionIds: string[];
  groupId: string | null;
  pageId: string | null;
  sentenceId: string | null;
  startMs: number | null;
  endMs: number | null;
  mediaHash: string | null;
}
export interface EvidenceItem {
  evidenceId: string;
  kind: EvidenceKind;
  storage: "copy" | "reference";
  policy: "local_only" | "external_if_authorized";
  contentHash: string;
  durationMs: number | null;
  anchor: EvidenceAnchor;
  locator: { source: "record" | "bank" | "session_audio" | "inline"; reference: string };
}
export interface EvidenceManifest extends EvidenceStatus {
  schemaVersion: 1;
  attemptId: string;
  nativeDigest: string;
  sourceVersion: string | null;
  parserVersion: string;
  items: EvidenceItem[];
}
export interface TeacherEvidence {
  evidenceId: string;
  kind: EvidenceKind;
  text: string | null;
  quality: Quality;
  anchor: EvidenceAnchor;
  referenceVerified: boolean;
}

export interface PromptRef { id: string; contentHash: string; revision: string }
export interface Finding {
  id: string;
  kind: "fact" | "inference" | "hypothesis" | "insufficient";
  valence: "strength" | "weakness" | "neutral";
  statement: string;
  questionIds: string[];
  evidenceIds: string[];
  verifyBy: string | null;
}
export interface WeaknessObservation { code: string; questionId: string | null; findingId: string; reliability: Reliability }
export interface TeacherTip { findingIds: string[]; action: string; successCriterion: string }
export interface ListeningNarrative {
  summary: { statement: string; findingIds: string[] } | null;
  highlights: {
    evidenceIds: string[];
    focus: "vocabulary" | "phrase" | "grammar" | "meaning" | "pronunciation" | "listening_strategy";
    basis: "text_explanation" | "hypothesis" | "insufficient";
    explanation: string;
    practice: string;
    pronunciation: string | null;
    relatedFindingIds: string[];
  }[];
  omittedHighlightIds: string[];
  tips: TeacherTip[];
}
export type SubjectData =
  | { subject: "listening"; items: { questionId: string; outcome: Outcome; findingIds: string[] }[];
      alignmentCoverage: { anchoredQuestions: number; totalQuestions: number };
      tips: TeacherTip[]; narrative?: ListeningNarrative; suppliedEvidence?: string[] }
  | { subject: "reading"; questionIds: string[]; passageEvidenceIds: string[] }
  | { subject: "speaking"; evidenceMode: "text_only" | "audio_supported" | "partial";
      bands: { fluencyCoherence: number | null; lexicalResource: number | null; grammar: number | null; pronunciation: number | null } | null }
  | { subject: "writing"; task: "1" | "2"; visualEvidence: "not_required" | "verified" | "missing" | "unknown";
      bands: { taskFulfilment: number | null; coherenceCohesion: number | null; lexicalResource: number | null; grammar: number | null } | null };
// 2026-11-29：区分已保存内容与被校验略过的项目。
export interface ReportOmission {
  section: "findings" | "weaknesses" | "summary" | "highlights" | "tips";
  reason: string;
  count: number;
}

export interface SessionAnalysisReport {
  schemaVersion: 1;
  reportId: string;
  attemptId: string;
  snapshotId: string;
  jobId: string;
  version: number;
  subject: Subject;
  createdAt: string;
  mode: Mode;
  provenance: { adapterVersion: string; taxonomyVersion: string; inputHash: string; promptFingerprint: string | null;
    prompts: PromptRef[]; repairUsed: boolean; model: string | null; omissions?: ReportOmission[] };
  evidenceStatus: EvidenceStatus;
  facts: { completedAt: string | null; objective: Objective | null };
  findings: Finding[];
  weaknesses: WeaknessObservation[];
  subjectData: SubjectData;
}
export interface AnalysisRequest { subject: Subject; nativeId: string; mode: Mode; preferredSnapshotId?: string | null; evidenceIds?: string[]; evidenceKinds?: EvidenceKind[] }
export interface AnalysisPreview extends EvidenceStatus {
  previewId: string;
  attemptId: string;
  snapshotId: string;
  expiresAtMs: number;
  mode: Mode;
  evidenceCount: number;
  externalEvidenceCount: number;
  externalEvidence: [evidenceId: string, kind: EvidenceKind][];
  destination: { model: string; origin: string; fingerprint: string } | null;
  maxRequests: 0 | 2;
  omittedEvidenceCount: number;
  payloadBytes: number | null;
  inputBudgetBytes: number;
}
// 2026-11-28：保留提供商返回的实际用量，缺项使用 null。
export interface ModelCall {
  elapsedMs: number;
  payloadBytes: number;
  state: "responded" | "rejected" | "unknown" | "not_sent";
  usage: { promptTokens: number | null; completionTokens: number | null; totalTokens: number | null } | null;
  // 2026-11-29：历史调用记录可能没有实际返回型号、结束原因和冻结预算。
  inputBudgetBytes?: number;
  returnedModel?: string;
  finishReason?: string;
}
export interface Job {
  jobId: string;
  attemptId: string;
  snapshotId: string;
  state: "queued" | "running" | "retry_wait" | "cancel_requested" | "succeeded" | "failed" | "canceled" | "interrupted";
  phase: "queued" | "preflight" | "requesting" | "validating" | "saving" | "done";
  version: number;
  revision: number;
  retryAtMs: number | null;
  errorCode: string | null;
  reportId: string | null;
  remoteCount: number;
  repairAttempted: boolean;
  modelCalls: ModelCall[];
}
export interface TeacherHistory { reports: SessionAnalysisReport[]; nextCursor: number | null; activeJob: Job | null; lastJob: Job | null }
// 2026-11-29：教师状态只通过本机配置确认模型可准备。
export interface ListeningTeacherStatus {
  enabled: boolean;
  model: boolean;
  mock: boolean;
  destination?: AnalysisPreview["destination"];
  modelError?: string | null;
}
export interface ListeningSourceRequest { bankId: string; examId: string; section: number; relative?: string }
export interface OpenedListeningSource { text: string; token: string; sourceHash: string }
export interface ListeningTeacherOverview {
  // 2026-12-20：模型版和 stale 指向同一份报告，history 保持全模式分页。
  nativeId: string;
  modelReport: SessionAnalysisReport | null;
  attemptId: string; quality: Quality; evidenceCount: number; markCount: number; stale: boolean;
  shareable: Partial<Record<EvidenceKind, number>>; history: TeacherHistory;
}

// 2026-12-20：词汇、学情和助手按各自范围选作答，再核对同一作答的有效模型版。
export function currentListeningReport(nativeId: string, overview?: ListeningTeacherOverview) {
  const report = overview?.modelReport;
  if (!overview || overview.nativeId !== nativeId || overview.stale || !report || !report.snapshotId
    || report.attemptId !== overview.attemptId || report.mode !== "model"
    || report.subject !== "listening" || report.subjectData.subject !== "listening") return undefined;
  return report;
}
// 2026-12-20：按使用场景声明听力批量返回字段。详情、证据和历史列表只在回放时读取。
export interface ListeningReportFields {
  diagnosis: Pick<SessionAnalysisReport, "reportId" | "createdAt" | "mode"> & {
    // 2026-12-21：诊断摘要保留对应题号和假设的核实方法。
    // findings: Pick<Finding, "kind" | "statement">[];
    findings: Pick<Finding, "kind" | "statement" | "questionIds" | "verifyBy">[];
    subjectData: {
      subject: "listening";
      tips: Pick<TeacherTip, "action" | "successCriterion">[];
      narrative?: {
        summary: { statement: string } | null;
        highlights: Pick<ListeningNarrative["highlights"][number], "explanation" | "practice">[];
      } | null;
    };
  };
  // 2026-12-21：按具体错题采集听力拼写候选，保留证据等级。
  // vocabulary: { weaknesses: Pick<WeaknessObservation, "code">[] };
  vocabulary: { weaknesses: Pick<WeaknessObservation, "code" | "questionId" | "reliability">[] };
  assistant: Pick<SessionAnalysisReport, "reportId" | "version" | "createdAt" | "findings" | "weaknesses"> & {
    model: string | null;
    objective: Objective | null;
  };
}

export interface ListeningReportManifest {
  items: { evidenceId: string; kind: EvidenceKind; questionIds: string[]; clipCandidate: boolean }[];
  sourceVersion: string | null; markCount: number | null;
  remoteCount: number | null;
  modelCalls: ModelCall[];
  inputBudgetBytes: number;
}
