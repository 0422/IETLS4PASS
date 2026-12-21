// 2026-11-19：集中封装 Tauri IPC、React Query 键和工作区数据读写。
import { invoke, isTauri } from "@tauri-apps/api/core";
// 2026-12-19：报告只在本机提交阶段参与关窗、备份和切库等待。
import { trackWorkspaceWrite } from "./workspaceWrites";
// 2026-12-21：泛听记录按已核验的单曲关联。外部原文以 unknown 进入共享协议校验。
import type { ExtensiveHistory, ExtensivePosition, ListeningPreferences } from "../domain/extensive/preferences";
// 2026-11-21：录音经原始二进制 IPC 传递。
import type { InvokeArgs } from "@tauri-apps/api/core";
// 2026-11-19：阅读草稿保存包含写者版本，复习记录支持原子提交。
// 2026-11-20：桌面服务保留单篇草稿和正式成绩接口。
import type { PracticeDraft, PracticeRecord } from "../domain/types";
import type { ReviewPlanChange } from "../domain/readingReview";
// 2026-11-19：本机听力草稿由独立的 Section 接口更新。
import type { ListeningDraft } from "../domain/listening";
// 2026-11-21：口语对话使用带版本的本机会话。
import type { SpeakingSession } from "../domain/speakingPractice";
// 2026-12-12：前端会话接口使用共享的来源模块标识。
import type { AssistantSessionModule } from "../domain/assistantSession";
// 2026-11-19：为本机操作记录可导出的结构化诊断。
import { reportDiagnostic } from "./diagnostics";
// 2026-11-28：教师命令独立于四科练习和口语考官接口。
// 2026-12-20：批量查询共用原有 IPC 及诊断入口。
import type { AnalysisPreview, AnalysisRequest, Job, ListeningSourceRequest, ListeningTeacherOverview,
  ListeningReportFields,
  ListeningTeacherStatus, OpenedListeningSource, Quality } from "../domain/aiTeacher/contracts";

// 2026-11-19：增加独立听力资料集合和本机诊断读取。
// 2026-11-19：学习工具持久化阅读词汇和已解锁成就。
export type Collection = "drafts" | "vocabulary" | "settings" | "banks" | "listening" | "annotations" | "review-plans"
  // 2026-11-20：词表修改和删除记录独立保存，沿用工作区备份。
  // 2026-11-21：口语对话加入本机文档查询与备份。
  // 2026-11-21：备份包含单独的口语录音附件。
  | "reading-words" | "achievements" | "listening-drafts" | "vocabulary-edits" | "speaking-sessions" | "speaking-audio"
  // 2026-11-29：口语 AI 分析进入学习诊断，并跟随会话一起备份。
  | "speaking-analyses"
  // 2026-11-27：听力回看批注和精听原文高亮也保存在本机。
  | "listening-highlights"
  // 2026-11-29：学习诊断的场景总体分析按场景持久化，并进入工作区备份。
  | "listening-scene-analyses"
  // 2026-11-23：作文正式提交作为本机文档保存和备份。
  | "writing-submissions"
  // 2026-12-01：写作草稿和 AI 批改随工作区保存。
  | "writing-drafts" | "writing-analyses"
  // 2026-12-03：按题目保存可恢复的写作原文选区。
  | "writing-highlights"
  // 2026-12-02：写作学习诊断的汇总报告按筛选范围保存，并随工作区备份。
  | "writing-diagnoses"
  // 2026-12-16：阅读单篇报告及五视图学情诊断报告。
  | "reading-analyses" | "study-summaries"
  // 2026-12-21：独立记录听读复测、错因和提醒。
  | "practice-followups"
  // 2026-12-01：9988 听写记录单独保存，不进入四科成绩。
  // | "answer-word-attempts";
  | "answer-word-attempts"
  // 2026-12-03：打字收录、练习进度和错词队列状态随工作区保存。
  | "typing-captures" | "typing-sessions" | "typing-dismissals";

// 2026-11-23：本机的资源目录与可导出的练习记录分别管理。
// 2026-12-01：9988 答案词与阅读、词汇共用资源目录管理。
// export type ResourceDirectoryKind = "reading" | "listening" | "speaking" | "writing" | "vocabulary" | "answer-words" | "notes" | "prompts" | "kokoro";
// 2026-12-11：泛听素材使用独立的本机资源目录。
// export type ResourceDirectoryKind = "reading" | "listening" | "speaking" | "writing" | "vocabulary" | "answer-words" | "notes" | "prompts" | "kokoro" | "extensive-listening";
// 2027-01-11：听力和答案词的音频目录各自绑定，题库继续使用原类型。
export type ResourceDirectoryKind = "reading" | "listening" | "speaking" | "writing" | "vocabulary" | "answer-words" | "notes" | "prompts" | "kokoro" | "extensive-listening"
  | "listening-audio" | "answer-words-audio";
export interface ExtensiveListeningPerson {
  name: string;
  // 2026-12-21：仅提示打开哪个音频。播放位置和局部 ID 由该音频核验后的记录决定。
  recentAudio?: string | null;
  files: { path: string; kind: "audio" | "video" | "transcript" }[];
  // 2026-12-11：保留人物目录下的完整相对层级，包括空文件夹。
  folders: string[];
  // 2026-12-11：只有本机人物文件夹存在时才可选择删除素材。
  hasFolder: boolean;
}


// export interface ExtensiveListeningCatalog { directory: string; people: ExtensiveListeningPerson[] }
// 2026-12-20：与可见人物共用一次目录扫描，隐藏项不返回素材文件。
export interface ExtensiveListeningCatalog {
  directory: string;
  people: ExtensiveListeningPerson[];
  hidden: Pick<ExtensiveListeningPerson, "name" | "hasFolder">[];
}
export interface ResourceDirectory {
  kind: ResourceDirectoryKind;
  path: string;
  defaultPath: string;
  overridden: boolean;
  available: boolean;
  bundled: boolean;
}

export interface WriterRevision {
  writerId: string;
  revision: number;
}

// 2026-11-19：读取用户通过桌面目录选择器绑定的题库。
export interface BankFolder {
  id: string;
  // 2026-11-19：口语与阅读、听力共用目录绑定。
  // 2026-11-21：原生题库绑定新增 Writing 目录类型。
  kind: "reading" | "listening" | "speaking" | "writing";
  title: string;
  root: string;
}

export interface BankScan {
  folder: BankFolder;
  files: string[];
  skipped: number;
  // 2026-11-19：识别目录文件清单或内容变化。
  revision: string;
  // 2026-12-10：写作目录可按文件修订复用现有解析结果。
  fileRevisions: Record<string, string>;
}

// 2026-11-21：课程笔记将文件标识与编辑版本分开返回。
export interface CourseNoteEntry {
  id: string;
  title: string;
}

// 2026-12-10：Prompt 条目携带左栏树使用的用途文件夹。
// 2026-12-20：管理页展示模板实际来源，编辑绑定选中的路径；汇总只传公开连接字段和版本。
export interface PromptDocumentEntry extends CourseNoteEntry {
  kind: "active" | "legacy" | "shadowed" | "personal";
  promptId: string | null;
  task: string | null;
  path: string;
  activePath: string | null;
  protocols: Record<string, string> | null;
  folder: string;
}

// 2026-12-07：备忘录返回文档及其父目录，独立列出空文件夹。
export interface CourseNoteTreeEntry extends CourseNoteEntry {
  folder: string | null;
}

export interface CourseNoteIndex {
  folders: string[];
  notes: CourseNoteTreeEntry[];
}

export interface CourseNote {
  content: string;
  revision: string;
}

// 2026-12-08：虚拟助手和备忘录历史页共用本机存储与查询键。
export interface AssistantSession {
  id: string;
  title: string;
  updatedAt: number;
  // 2026-12-08：会话归属由独立历史模块管理。
  folderId: number | null;
  // 2026-12-08：会话按首条消息的本机日期归档。
  createdDay: string;
  // 2026-12-12：新会话携带来源模块，旧会话可缺少此字段。
  originModule?: AssistantSessionModule | null;
}

// 2026-12-08：历史模块的两级树与整理命令。
export interface AssistantFolder {
  id: number;
  name: string;
}

export type AssistantHistoryAction =
  | { kind: "createFolder"; name: string }
  | { kind: "renameFolder"; folderId: number; name: string }
  | { kind: "deleteFolder"; folderId: number }
  | { kind: "renameSession"; sessionId: string; title: string }
  | { kind: "moveSession"; sessionId: string; folderId: number | null }
  // 2026-12-13：会话可手动归入指定模块，原归档日期继续使用。
  | { kind: "moveSessionToModule"; sessionId: string; module: AssistantSessionModule }
  | { kind: "deleteSession"; sessionId: string };

export interface AssistantTurn {
  id: string;
  userText: string;
  reply: string;
  appendText: string | null;
  targets: { id: string; label: string }[];
  targetId: string | null;
  appliedLabel: string | null;
  // 2026-12-08：助手可在消息中显示本机文档树或预填的新建表单。
  showTree: boolean;
  newNote: { title: string | null; folder: string | null } | null;
  created: boolean;
}

export const courseNotesKey = ["course-notes"] as const;
export const courseNoteKey = (id: string) => ["course-note", id] as const;
export const courseNoteDraftKey = (id: string) => ["course-note-draft", id] as const;
export const assistantSessionsKey = ["assistant-sessions"] as const;
// 2026-12-08：会话移动不改变对话正文的缓存标识。
export const assistantFoldersKey = ["assistant-folders"] as const;
export const assistantTurnsKey = (id: string) => ["assistant-turns", id] as const;
export const assistantAppendKey = ["assistant-append"] as const;

export interface WorkspaceInfo {
  database: string;
  version: number;
  check: string;
  records: number;
  documents: number;
}

// 2026-11-21：连接列表只暴露是否配置密钥，表单负责提交新的密钥内容。
export interface AiModelDraft {
  id?: number;
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  // 2026-12-19：改址时由用户主动确认新服务不需要密钥，仅随保存请求提交。
  noApiKey: boolean;
  // 2026-11-21：连接可保存多个模型和文本请求默认设置。
  models: string[];
  generationParameters: Record<string, unknown>;
  timeoutSeconds: number;
}

// export interface AiModelConnection extends Omit<AiModelDraft, "id" | "apiKey"> {
// 2026-12-19：列表仍只显示密钥配置状态。
export interface AiModelConnection extends Omit<AiModelDraft, "id" | "apiKey" | "noApiKey"> {
  id: number;
  active: boolean;
  // 2026-12-20：仅当凭据不可用时接收固定提示，不向前端传递受保护内容。
  hasApiKey: boolean;
  credentialError?: string;
}

// 2026-11-21：业务通过统一的文本消息与结果类型调用当前模型。
export interface LlmMessage {
  // 2026-11-22：系统消息由桌面端读取 Markdown 后生成。
  role: "user" | "assistant";
  content: string;
}

// 2026-11-22：模块可指定多份提示词，编辑保存后的内容由后端即时组装。
export interface LlmPromptRequest {
  // 2026-12-21：口语与写作评分也只发送到本次明确确认的连接。
  analysisApproval?: Pick<AiModelConnection, "id" | "baseUrl" | "model">;
  summaryTarget?: Pick<AiModelConnection, "id" | "baseUrl" | "model"> & { promptRevisions: Record<string, string> };
  // 2026-12-19：仅阅读分析由 Rust 复核用户已确认的接收方和题面，授权字段不随正文外发。
  readingApproval?: Pick<AiModelConnection, "id" | "baseUrl" | "model"> & { recordId: string; sourceHash: string };
  promptIds: string[];
  variables?: Record<string, string>;
  messages?: LlmMessage[];
}

export interface LlmCompletion {
  content: string;
  model: string;
  finishReason: string | null;
}

interface AiModelTest {
  model: string;
  elapsedMs: number;
  hasText: boolean;
}

export interface Document<T> {
  collection: Collection;
  id: string;
  value: T;
}

export interface Backup {
  format: "ietls4pass-backup-v1";
  records: PracticeRecord[];
  documents: Document<unknown>[];
  // 2026-12-02：教师报告与模型配置随备份迁移；模型密钥仍只留本机。
  teacher?: unknown;
  models?: unknown;
  // 2026-12-10：备份可携带助手会话，完整校验使用版本 2。
  assistant?: unknown;
  checksumVersion?: number;
  // 2026-12-10：备份记录题库逻辑标识，恢复后独立关联本机实际目录。
  bankSources?: Pick<BankFolder, "id" | "kind" | "title">[];
  // 2026-11-19：新备份带校验，保留第一轮文件的兼容性。
  checksum?: string;
}

// 2026-11-19：恢复预览由 Rust 在同一套存储规则下计算。
export type RestoreMode = "merge" | "replace";
// 2026-12-10：桌面备份用文件选择标识或本机回退点编号定位。
// 2026-12-20：成绩、工作区文档和教师作答使用相同的预览计数口径。
export type BackupLocation = { kind: "file"; id: string } | { kind: "snapshot"; id: number };

export interface RestoreCounts {
  original: number;
  accepted: number;
  skipped: number;
  conflicts: number;
  planned: number;
  reasons: Record<string, number>;
  conflictReasons: Record<string, number>;
}
export interface RestorePreview {
  token: string;
  canApply: boolean;
  records: RestoreCounts;
  documents: RestoreCounts;
  teachers: RestoreCounts;
  omittedDocuments: Record<string, number>;
  verified: boolean;
  // 2026-12-10：显示校验覆盖范围及当前和即将恢复的助手会话数。
  checksumVersion: number | null;
  incomingAssistantSessions: number | null;
  existingAssistantSessions: number;
  incomingRecords: number;
  incomingDocuments: number;
  incomingTeacherAttempts: number;
  incomingModels: number;
  existingRecords: number;
  existingDocuments: number;
  conflictingRecords: number;
  conflictingDocuments: number;
}

// 2026-12-19：覆盖和重置返回新代次，请求和保存始终传同一标识。
export interface RestoreResult {
  generation: string | null;
  addedRecords: number;
  addedDocuments: number;
  addedTeacherAttempts: number;
  addedModels: number;
  // 2026-12-10：使用后端实际恢复的助手会话数。
  addedAssistantSessions: number;
  rollbackId: number | null;
}
export interface BackupEntry {
  id: number;
  source: "manual" | "before-replace";
  createdAt: string;
  records: number;
  documents: number;
}

export const desktopAvailable = () => isTauri();
export const recordsKey = ["practice-records"] as const;
export const documentsKey = (category: Collection) => ["documents", category] as const;

// 2026-11-21：允许音频 IPC 使用 Tauri 原始请求格式。
function call<T>(command: string, args?: InvokeArgs) {
  if (!desktopAvailable()) return Promise.reject(new Error("请在 IETLS4PASS 桌面应用中使用本机数据功能。"));
  // 2026-11-19：记录操作名和结果，调用参数与错误正文留在原调用链。
  return invoke<T>(command, args).then((value) => {
    reportDiagnostic(command, "ok");
    return value;
  }, (error: unknown) => {
    // reportDiagnostic(command);
    // 2026-12-20：只以固定错误分类记录失败，保留原异常给业务页面。
    reportDiagnostic(command, "error", error);
    throw error;
  });
}

// 2026-12-20：先由各调用方限定作答，再按原 ID 分批。仅接收请求内的结果，过期报告只展示状态。
async function listeningReports<K extends keyof ListeningReportFields>(
  ids: readonly string[], purpose: K, allowPartial = false,
) {
  type Selection = { stale: boolean; report: ListeningReportFields[K] | null };
  const result = new Map<string, Selection>();
  const unique = [...new Set(ids)];
  for (let start = 0; start < unique.length; start += 64) {
    const nativeIds = unique.slice(start, start + 64);
    const batch = await call<Record<string, Selection | { error: string } | null>>(
      "teacher_listening_reports", { nativeIds, purpose },
    );
    for (const id of nativeIds) {
      const row = Object.hasOwn(batch, id) ? batch[id] : null;
      if (!row) continue;
      if ("error" in row) {
        if (!allowPartial) throw new Error(row.error);
        continue;
      }
      result.set(id, row.stale ? { stale: true, report: null } : row);
    }
  }
  return result;
}

// 2026-12-03：发音页面和设置页通过同一组桌面服务命令读写数据。
export const pronunciationDesktop = {
  // 2026-12-10：选择 Pronunciada 时先检查本机运行环境文件。
  runtimeAvailable: () => call<boolean>("pronunciada_runtime_available"),
  settings: () => call<import("../domain/pronunciation").AssessmentSettings>("pronunciation_settings"),
  saveModel: (model: import("../domain/pronunciation").AssessmentModel, apiKey: string | null) =>
    call<import("../domain/pronunciation").AssessmentSettings>("save_pronunciation_model", { model, apiKey }),
  removeModel: (id: string) => call<import("../domain/pronunciation").AssessmentSettings>("delete_pronunciation_model", { id }),
  selectModel: (id: string | null) => call<import("../domain/pronunciation").AssessmentSettings>("select_pronunciation_model", { id }),
  testModel: (id: string) => call<import("../domain/pronunciation").AssessmentSettings>("test_pronunciation_model", { id }),
  attempts: async () => (await call<Document<import("../domain/pronunciation").PronunciationAttempt>[]>("list_documents",
    { category: "pronunciation-attempts" })).map(({ value }) => value),
  saveAttempt: (input: { id: string; exerciseId: string; answer?: number; correct?: boolean; recording?: string }) =>
    call<import("../domain/pronunciation").PronunciationAttempt>("save_pronunciation_attempt", { input }),
  readAudio: (id: string) => call<ArrayBuffer>("read_pronunciation_audio", { id }),
  // assess: (request: { requestId: string; attemptId: string; reference: string; locale: string; ruleIds: string[];
  // 2026-12-10：提交时携带选中的模型，后端可检测保存录音期间发生的切换。
  assess: (request: { requestId: string; attemptId: string; modelId?: string; reference: string; locale: string; ruleIds: string[];
    required: readonly import("../domain/pronunciation").Capability[] }) =>
    call<import("../domain/pronunciation").PronunciationAttempt>("assess_pronunciation", { request }),
  cancel: (id: string) => call<void>("cancel_pronunciation_assessment", { id }),
};

export const desktop = {
  teacher: {
    listeningStatus: () => call<ListeningTeacherStatus>("teacher_listening_status"),
    openListeningSource: (request: ListeningSourceRequest) => call<OpenedListeningSource>("teacher_open_listening_source", { request }),
    captureListening: (nativeId: string, token: string) => call<Quality>("teacher_capture_listening_evidence", { nativeId, token }),
    overview: (nativeId: string) => call<ListeningTeacherOverview>("teacher_listening_overview", { nativeId }),
    listeningReports,
    // 2026-12-20：历史按原作答分页读取，查看旧报告不会触发生成。
    reports: (attemptId: string, cursor: number | null) =>
      call<import("../domain/aiTeacher/contracts").TeacherHistory>("teacher_list_reports", { attemptId, cursor, limit: 10 }),
    states: () => call<Record<string, { state: Job["state"] | null; hasReport: boolean }>>("teacher_listening_states"),
    prepare: (request: AnalysisRequest) => call<AnalysisPreview>("teacher_prepare_analysis", { request }),
    start: (attemptId: string, previewId: string, requestId: string, confirmExternal = false) =>
      call<{ job: Job; reused: boolean }>("teacher_start_analysis", { attemptId, previewId, requestId, confirmExternal }),
    job: (attemptId: string, jobId: string) => call<Job>("teacher_get_job", { attemptId, jobId }),
    cancel: (attemptId: string, jobId: string, revision: number) =>
      call<Job>("teacher_cancel_job", { attemptId, jobId, revision }),
  },
  // 2026-12-20：统计专用请求显式声明精简结果，详情请求与现有 IPC 名称不变。
  records: () => call<PracticeRecord[]>("list_records"),
  overviewRecords: () => call<(PracticeRecord & { readingTypes?: string[] })[]>("list_records", { overview: true }),
  // 2026-11-19：使用草稿标识与版本校验，提交时清除对应听力草稿。
  saveListeningDraft: (draftId: string, draft: ListeningDraft, expected: Pick<ListeningDraft, "id" | "revision"> | null) =>
    call<ListeningDraft>("save_listening_draft", { draftId, draft, expected }),
  submitListeningSection: (draftId: string, record: PracticeRecord, expected: Pick<ListeningDraft, "id" | "revision">) =>
    call<PracticeRecord>("commit_listening_section", { draftId, record, expected }),
  saveRecord: (record: PracticeRecord, draftId: string | null = null, writer?: WriterRevision, review?: ReviewPlanChange) =>
    call<PracticeRecord>("save_record", { record, draftId, writer: writer ?? null, review: review ?? null }),
  // 2026-12-10：作文交卷和匹配草稿的删除一起提交。
  // submitWriting: (submission: import("../domain/writing").WritingSubmission, draftIds: string[]) =>
  //   call<void>("commit_writing_submission", { submission, draftIds }),
  // 2026-12-20：仅登记短事务，模型等待期间不阻塞切换工作区。
  submitWriting: (submission: import("../domain/writing").WritingSubmission, draftIds: string[], generation: string) =>
    call<void>("commit_writing_submission", { submission, draftIds, generation }),
  beginReport: (generation: string, version: {
    id: string; expectedCreatedAt?: string; expectedRequestId?: string; automatic: boolean;
  } & ({ kind: "task2"; questionId: string; bankId?: string; answer: string; submittedAt: string }
    | { kind: "speaking"; sessionRevision: number; topicId: string })) =>
    trackWorkspaceWrite(call<string>("begin_report", { generation, version })),
  saveWritingFailure: (generation: string, id: string, failure: import("../domain/writing").GradingFailure) =>
    trackWorkspaceWrite(call<void>("save_writing_failure", { generation, id, failure })),
  // 2026-11-19：通过 SQLite 持有阅读草稿写入权，归档和提交时失效。
  openReading: (id: string, writerId: string, seed: PracticeDraft) =>
    call<{ draft: PracticeDraft; recovered: boolean }>("open_reading_draft", { id, writerId, seed }),
  saveReading: (id: string, writer: WriterRevision, draft: PracticeDraft) =>
    call<void>("save_reading_draft", { id, writer, draft }),
  // 2026-12-21：到期复习与逐题复测结果一并保存，与当前工作区及版本绑定。
  // applyReviewFeedback: (change: ReviewPlanChange) => call<void>("apply_review_feedback", { change }),
  applyReviewFeedback: (change: ReviewPlanChange, value: import("../domain/practiceFollowup").PracticeFollowup,
    generation: string, expectedCreatedAt?: string) => trackWorkspaceWrite(call<void>("apply_review_feedback", {
      change, followUp: { collection: "practice-followups", id: value.recordId, value }, generation, expectedCreatedAt,
    })),
  documents: <T>(category: Collection) => call<Document<T>[]>("list_documents", { category }),
  overviewDocuments: <T>(category: "speaking-sessions" | "speaking-analyses" | "writing-submissions") =>
    call<Document<T>[]>("list_documents", { category, overview: true }),
  // 2026-11-28：读取和备份仍可使用 drafts，业务写入走 openReading/saveReading。
  // put: <T>(category: Exclude<Collection, "drafts">, id: string, value: T, unlessRecordId: string | null = null) =>
  // call<void>("put_document", { document: { collection: category, id, value }, unlessRecordId }),
  // put: <T>(category: Exclude<Collection, "drafts">, id: string, value: T, unlessRecordId: string | null = null,
  // 2026-12-20：只暴露当前 UI 使用的集合，报告仍须经后端版本和来源检查。
  put: <T>(category: "settings" | "vocabulary" | "banks" | "listening" | "annotations" | "reading-words"
    | "achievements" | "vocabulary-edits" | "listening-highlights" | "writing-drafts" | "writing-highlights"
    | "answer-word-attempts" | "typing-captures" | "typing-sessions" | "typing-dismissals"
    // 2026-12-21：非到期复测通过同一工作区文档接口保存。
    | "practice-followups"
    | "reading-analyses" | "writing-analyses" | "speaking-analyses" | "study-summaries", id: string, value: T, unlessRecordId: string | null = null,
    workspace?: { generation: string; expectedCreatedAt?: string }) => {
    const write = call<void>("put_document", { document: { collection: category, id, value }, unlessRecordId, ...workspace });
    return workspace ? trackWorkspaceWrite(write) : write;
  },
  // 2026-11-23：合并写入词条删除标记，保留原词表文件和复习记录。
  removeVocabularyWords: (ids: string[]) => call<void>("remove_vocabulary_words", { ids }),
  // remove: (category: Collection, id: string) => call<void>("delete_document", { category, id }),
  // export: () => call<Backup>("export_workspace"),
  // 2026-12-20：目录刷新、放弃写作草稿及词汇撤销仍使用单项删除；整包导出仅保留 Rust 兼容入口。
  remove: (category: "banks" | "listening" | "writing-drafts" | "vocabulary-edits", id: string) =>
    call<void>("delete_document", { category, id }),
  // 2026-11-19：支持预览、覆盖与本地回退点管理。
  previewRestore: (backup: Backup, mode: RestoreMode) => call<RestorePreview>("preview_workspace_restore", { backup, mode }),
  applyRestore: (backup: Backup, mode: RestoreMode, token: string) => call<RestoreResult>("apply_workspace_restore", { backup, mode, token }),
  // 2026-12-10：大备份在桌面进程内读取或写入，前端只接收预览和操作结果。
  chooseBackupFile: () => call<string | null>("choose_workspace_backup_file"),
  previewBackupLocation: (location: BackupLocation, mode: RestoreMode) =>
    call<RestorePreview>("preview_workspace_backup_location", { location, mode }),
  applyBackupLocation: (location: BackupLocation, mode: RestoreMode, token: string) =>
    call<RestoreResult>("apply_workspace_backup_location", { location, mode, token }),
  exportBackupFile: (id?: number) => call<boolean>("export_workspace_backup_file", { id: id ?? null }),
  backups: () => call<BackupEntry[]>("list_workspace_backups"),
  createBackup: () => call<number>("create_workspace_backup"),
  // readBackup: (id: number) => call<Backup>("read_workspace_backup", { id }),
  // 2026-12-20：回退点经 location 预览和恢复，旧整包读取仅保留在 Rust 兼容入口。
  deleteBackup: (id: number) => call<void>("delete_workspace_backup", { id }),
  // 2026-11-19：统一暴露草稿归档和本机数据库管理命令。
  info: () => call<WorkspaceInfo>("workspace_info"),
  // reset: () => call<void>("reset_workspace"),
  // 2026-12-19：重试绑定不调用清空命令。
  workspaceGeneration: () => call<string>("workspace_generation"),
  reset: () => call<{ generation: string; bindingError: string | null }>("reset_workspace"),
  retryDefaultLibrary: () => call<void>("retry_default_library"),
  // 2026-11-21：设置中保存、选择和删除文本模型连接。
  aiModels: () => call<AiModelConnection[]>("list_ai_models"),
  saveAiModel: (draft: AiModelDraft) => call<void>("save_ai_model", { draft }),
  selectAiModel: (id: number) => call<void>("select_ai_model", { id }),
  deleteAiModel: (id: number) => call<void>("delete_ai_model", { id }),
  // 2026-11-21：界面切换模型，业务只传入文本消息，由后端解析当前连接。
  setAiModelVariant: (id: number, model: string) => call<void>("set_ai_model_variant", { id, model }),
  testAiModel: (id: number) => call<AiModelTest>("test_ai_model", { id }),
  // 2026-11-22：传递文档标识和变量，避免在业务中保存提示词正文。
  // generateText: (request: LlmPromptRequest) => call<LlmCompletion>("generate_llm_text", { request }),
  generateText: (request: LlmPromptRequest, generation: string) => call<LlmCompletion>("generate_llm_text", { request, generation }),
  // 2026-12-10：Task 1 批改返回实际题图方式与 Prompt 版本，供报告校验和追溯。
  // gradeWritingTask1: (request: ReturnType<typeof import("../domain/writingAnalysis").writingTask1Request>) =>
  // call<LlmCompletion & { evidence: import("../domain/writingTask1V2").WritingVisualEvidence;
  // promptRevisions: Record<string, string>; configuredModel: string }>("grade_writing_task1", { request }),
  // 2026-12-21：题图和作文发送前须核对接收模型。
  // gradeWritingTask1: (request: ReturnType<typeof import("../domain/writingAnalysis").writingTask1Request>, generation: string) =>
  gradeWritingTask1: (request: ReturnType<typeof import("../domain/writingAnalysis").writingTask1Request>
    & { analysisApproval: NonNullable<LlmPromptRequest["analysisApproval"]> }, generation: string) =>
    call<LlmCompletion & { evidence: import("../domain/writingTask1V2").WritingVisualEvidence;
      promptRevisions: Record<string, string>; configuredModel: string }>("grade_writing_task1", { request, generation }),
  // 2026-12-10：原提交和报告版本检查在同一次写入事务中完成。
  // saveWritingTask1Analysis: (value: import("../domain/writing").WritingAnalysis, expectedCreatedAt: string | null) =>
  // call<void>("save_writing_task1_analysis", { document: { collection: "writing-analyses", id: value.id, value }, expectedCreatedAt }),
  saveWritingTask1Analysis: (value: import("../domain/writing").WritingAnalysis, expectedCreatedAt: string | null, generation: string) =>
    trackWorkspaceWrite(call<void>("save_writing_task1_analysis", {
      document: { collection: "writing-analyses", id: value.id, value }, expectedCreatedAt, generation,
    })),
  // 2026-12-08：助手只通过本机会话和受限追加接口访问备忘录。
  listAssistantSessions: () => call<AssistantSession[]>("list_assistant_sessions"),
  listAssistantTurns: (sessionId: string) => call<AssistantTurn[]>("list_assistant_turns", { sessionId }),
  // sendAssistantMessage: (sessionId: string, requestId: string, userText: string) =>
  //   call<AssistantTurn>("send_assistant_message", { sessionId, requestId, userText }),
  // 2026-12-08：标记续写，让后端识别历史页删除的会话。
  // sendAssistantMessage: (sessionId: string, requestId: string, userText: string, existingSession: boolean) =>
  //   call<AssistantTurn>("send_assistant_message", { sessionId, requestId, userText, existingSession }),
  // 2026-12-08：首条消息可随会话创建到选定的历史文件夹。
  // sendAssistantMessage: (sessionId: string, requestId: string, userText: string, existingSession: boolean, initialFolderId: number | null) =>
  //   call<AssistantTurn>("send_assistant_message", { sessionId, requestId, userText, existingSession, initialFolderId }),
  // 2026-12-08：当前页面的结构化快照随单轮助手请求提交。
  // sendAssistantMessage: (sessionId: string, requestId: string, userText: string, existingSession: boolean, initialFolderId: number | null,
  //   pageContext?: import("./assistantContext").AssistantPageContext) =>
  //   call<AssistantTurn>("send_assistant_message", { sessionId, requestId, userText, existingSession, initialFolderId, pageContext }),
  // 2026-12-10：本轮页面资料随用户确认的模型目的地一起提交。
  // sendAssistantMessage: (sessionId: string, requestId: string, userText: string, existingSession: boolean, initialFolderId: number | null,
  //   pageContext?: import("./assistantContext").AssistantPageContext, pageDestination?: Pick<AiModelConnection, "id" | "baseUrl" | "model">) =>
  //   call<AssistantTurn>("send_assistant_message", { sessionId, requestId, userText, existingSession, initialFolderId, pageContext, pageDestination }),
  // 2026-12-12：首条消息追加本地归档所需的模块字段。
  // sendAssistantMessage: (sessionId: string, requestId: string, userText: string, existingSession: boolean, initialFolderId: number | null,
  //   pageContext?: import("./assistantContext").AssistantPageContext, pageDestination?: Pick<AiModelConnection, "id" | "baseUrl" | "model">,
  //   originModule?: AssistantSessionModule) => call<AssistantTurn>("send_assistant_message", {
  //     sessionId, requestId, userText, existingSession, initialFolderId, pageContext, pageDestination, originModule,
  //   }),
  // 2026-12-13：同一轮对话允许传回按需查询的真题事实与接收模型。
  // sendAssistantMessage: (sessionId: string, requestId: string, userText: string, existingSession: boolean, initialFolderId: number | null,
  sendAssistantMessage: (generation: string, sessionId: string, requestId: string, userText: string, existingSession: boolean, initialFolderId: number | null,
    pageContext?: import("./assistantContext").AssistantPageContext, pageDestination?: Pick<AiModelConnection, "id" | "baseUrl" | "model">,
    originModule?: AssistantSessionModule, practiceDestination?: Pick<AiModelConnection, "id" | "baseUrl" | "model">,
    practiceData?: Record<string, unknown>[]) =>
    call<AssistantTurn | { practiceQuery: import("./assistantPractice").PracticeQuery }>("send_assistant_message", {
      sessionId, requestId, userText, existingSession, initialFolderId, pageContext, pageDestination, originModule,
      // practiceDestination, practiceData,
      generation, practiceDestination, practiceData,
    }),
  listAssistantFolders: () => call<AssistantFolder[]>("list_assistant_folders"),
  manageAssistantHistory: (action: AssistantHistoryAction) => call<void>("manage_assistant_history", { action }),
  applyAssistantAppend: (sessionId: string, requestId: string, noteId: string) =>
    call<AssistantTurn>("apply_assistant_append", { sessionId, requestId, noteId }),
  // 2026-12-08：创建并写入为一次桌面调用。
  createAssistantNote: (sessionId: string, requestId: string, title: string, folder: string | null) =>
    call<AssistantTurn>("create_assistant_note", { sessionId, requestId, title, folder }),
  // 2026-11-21：口语会话和录音转写独立于模型文本接口。
  // 2026-11-21：保存消息时可附上原录音，回放时按需读取 WAV。
  // saveSpeakingSession: (session: SpeakingSession, recording?: string) => call<SpeakingSession>("save_speaking_session", {
  saveSpeakingSession: (generation: string, session: SpeakingSession, recording?: string) => call<SpeakingSession>("save_speaking_session", {
    generation,
    session, expectedRevision: session.revision || null, recording: recording ?? null,
  }),
  speakingAudio: (sessionId: string, audioId: string) => call<ArrayBuffer>("read_speaking_audio", { sessionId, audioId }),
  // 2026-12-08：口语页面可在用户录音前异步准备本机模型。
  prepareSpeakingPronunciation: () => call<void>("prepare_speaking_pronunciation"),
  // 2026-12-08：将原录音和确认转写交给本机发音引擎，或读取已保存的评估。
  assessSpeakingReply: (sessionId: string, audioId: string) =>
    call<import("../domain/speakingPronunciation").SpeakingPronunciationResult>("assess_speaking_reply", { sessionId, audioId }),
  transcribeSpeakingAudio: (audio: Uint8Array) => call<string>("transcribe_speaking_audio", audio),
  // 2026-11-21：课程笔记操作通过桌面文件接口完成。
  // listCourseNotes: () => call<CourseNoteEntry[]>("list_course_notes"),
  // 2026-12-07：加载两级备忘录列表。
  listCourseNotes: () => call<CourseNoteIndex>("list_course_notes"),
  readCourseNote: (id: string) => call<CourseNote>("read_course_note", { id }),
  // createCourseNote: (title: string) => call<CourseNoteEntry>("create_course_note", { title }),
  // 2026-12-07：文档可在根层或已存在的文件夹内创建。
  createCourseNote: ({ title, folder }: { title: string; folder: string | null }) =>
    call<CourseNoteTreeEntry>("create_course_note", { title, folder }),
  saveCourseNote: (id: string, content: string, expectedRevision: string) =>
    call<CourseNote>("save_course_note", { id, content, expectedRevision }),
  // 2026-12-02：重命名只改文件名，正文不变。
  // renameCourseNote: (id: string, title: string) => call<CourseNoteEntry>("rename_course_note", { id, title }),
  // 2026-12-07：重命名结果保留所属文件夹。
  renameCourseNote: (id: string, title: string) => call<CourseNoteTreeEntry>("rename_course_note", { id, title }),
  // 2026-12-07：移动文档后返回新的路径和父文件夹。
  moveCourseNote: ({ id, folder }: { id: string; folder: string }) =>
    call<CourseNoteTreeEntry>("move_course_note", { id, folder }),
  deleteCourseNote: (id: string) => call<void>("delete_course_note", { id }),
  // 2026-12-07：一级文件夹通过桌面接口新增、重命名和删除。
  // createCourseNoteFolder: (name: string) => call<string>("create_course_note_folder", { name }),
  // 2026-12-13：新建笔记文件夹时可指定备忘录中的父目录。
  createCourseNoteFolder: (name: string, parent: string | null = null) =>
    call<string>("create_course_note_folder", { name, parent }),
  renameCourseNoteFolder: ({ folder, name }: { folder: string; name: string }) =>
    call<string>("rename_course_note_folder", { folder, name }),
  deleteCourseNoteFolder: (folder: string) => call<void>("delete_course_note_folder", { folder }),
  // 2026-11-22：Prompt 文档和课程笔记共享 Markdown 读写结果格式。
  // listPrompts: () => call<CourseNoteEntry[]>("list_prompt_documents"),
  // 2026-12-10：设置页使用后端实际返回的 Prompt 文件夹结构。
  listPrompts: () => call<PromptDocumentEntry[]>("list_prompt_documents"),
  // readPrompt: (id: string) => call<CourseNote>("read_prompt_document", { id }),
  // savePrompt: (id: string, content: string, expectedRevision: string) =>
  // call<CourseNote>("save_prompt_document", { id, content, expectedRevision }),
  readPrompt: (id: string, expectedPath?: string) => call<CourseNote>("read_prompt_document", { id, expectedPath }),
  savePrompt: (id: string, content: string, expectedRevision: string, expectedPath: string) =>
    call<CourseNote>("save_prompt_document", { id, content, expectedRevision, expectedPath }),
  // 2026-11-19：本机媒体由 Rust 校验目录后读取或打开。
  // 2026-11-23：按资源类型查看与重新选择系统目录。
  resourceDirectories: () => call<ResourceDirectory[]>("list_resource_directories"),
  chooseResourceDirectory: (kind: ResourceDirectoryKind) => call<ResourceDirectory | null>("choose_resource_directory", { kind }),
  resetResourceDirectory: (kind: ResourceDirectoryKind) => call<ResourceDirectory>("reset_resource_directory", { kind }),
  // 2026-12-11：只获取素材索引，音视频和原文按需读取。
  // extensiveListeningPeople: () => call<ExtensiveListeningPerson[]>("list_extensive_listening"),
  // 2026-12-11：卡片管理随目录列表加载，提交时核对用户看到的素材目录。
  extensiveListeningPeople: () => call<ExtensiveListeningCatalog>("list_extensive_listening"),
  // 2026-12-21：播放器从授权目录打开单曲，原文通过校验后才认领学习进度。
  loadExtensiveTrack: (token: string, expectedDirectory: string, relative: string, generation: string, force: boolean) =>
    call<{ transcript: unknown; legacy: string | null; hashMs: number; textMs: number; hashCached: boolean; textCached: boolean }>(
      "load_extensive_track", { token, expectedDirectory, relative, generation, force }),
  releaseExtensiveTrack: (token: string) => call<void>("release_extensive_track", { token }),
  // 2026-12-21：按已核验的临时请求检查原曲和配套文件，刷新时不传任意外部路径。
  extensiveTrackChanged: (token: string) => call<boolean>("extensive_track_changed", { token }),
  openExtensiveProgress: (token: string) => call<ExtensiveHistory>("open_extensive_progress", { token }),
  saveExtensiveProgress: (generation: string, hash: string, expected: string, position: ExtensivePosition) =>
    call<string>("save_extensive_progress", { generation, hash, expected, position }),
  extensivePreferences: (generation: string, preferences?: ListeningPreferences) =>
    call<unknown>("extensive_preferences", { generation, preferences }),
  // 2026-12-20：恢复显示只传递已选人物和列表所属的素材根。
  restoreExtensiveListeningPerson: (name: string, expectedDirectory: string) =>
    call<void>("restore_extensive_listening_person", { name, expectedDirectory }),
  // addExtensiveListeningPerson: (name: string, expectedDirectory: string) =>
  //   call<void>("add_extensive_listening_person", { name, expectedDirectory }),
  // 2026-12-11：界面只通过目录扫描发现新卡片。
  removeExtensiveListeningPerson: (name: string, expectedDirectory: string, removeFiles: boolean) =>
    call<string | null>("remove_extensive_listening_person", { name, expectedDirectory, removeFiles }),
  bankFolders: () => call<BankFolder[]>("list_bank_folders"),
  // 2026-12-10：备份恢复后由用户选择原题库所在的新目录。
  unboundBackupBanks: () => call<Pick<BankFolder, "id" | "kind" | "title">[]>("list_unbound_backup_banks"),
  reconnectBackupBank: (id: string) => call<BankFolder | null>("reconnect_backup_bank", { id }),
  scanBank: (id: string) => call<BankScan>("scan_bank_folder", { id }),
  bankText: (id: string, relative: string) => call<string>("read_bank_text", { id, relative }),
  // 2026-12-17：题目讲解保存回写作题源，后端核对只有讲解字段发生变化。
  // saveWritingExplanation: (id: string, relative: string, document: string) =>
  //   call<void>("save_writing_explanation", { id, relative, document }),
  // 2026-12-19：将点击编辑时的题源版本和无 BOM 正文一起交给桌面端。
  saveWritingExplanation: (id: string, relative: string, document: string, expectedRevision: string) =>
    call<void>("save_writing_explanation", { id, relative, document, expectedRevision }),
  bankMedia: (id: string, relative: string) => call<ArrayBuffer>("read_bank_media", { id, relative }),
  openBankPdf: (id: string, relative: string) => call<void>("open_bank_pdf", { id, relative }),
};

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function downloadFile(name: string, text: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
