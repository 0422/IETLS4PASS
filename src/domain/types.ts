// 2026-11-19：定义上游阅读资产、正式成绩以及可恢复练习的独立数据契约。
export type Category = "P1" | "P2" | "P3";
export type Answer = string | string[] | null;
export type Answers = Record<string, Answer>;

export interface ExamEntry {
  examId: string;
  title: string;
  category: Category;
  frequency?: string;
  difficultyScore?: number;
  questionTypes?: string[];
  hasExplanation: boolean;
  // 2026-11-19：允许按本地题源文件名搜索。
  filename?: string;
  pdfFilename?: string;
}

export interface ReadingIndex {
  schemaVersion: "IETLS4PASSBankV1";
  source: string;
  aliases: Record<string, string>;
  entries: ExamEntry[];
}

export interface ReadingGroup {
  groupId: string;
  kind: string;
  questionIds: string[];
  bodyHtml: string;
  leadHtml?: string;
  allowOptionReuse?: boolean;
}

export interface ReadingExam {
  examId: string;
  meta: { title: string; category: Category; questionIntroHtml?: string };
  passage: { blocks: { blockId: string; kind: string; html?: string }[] };
  questionGroups: ReadingGroup[];
  questionOrder: string[];
  questionDisplayMap?: Record<string, string>;
  answerKey: Answers;
  // 2026-11-19：旧 HTML 的展示块与计分单元可以不同。
  scoringGroups?: ReadingGroup[];
}

export interface Explanation {
  passageNotes?: { label?: string; text?: string }[];
  questionExplanations?: {
    sectionTitle?: string;
    text?: string;
    items?: { questionId?: string; questionNumber?: number; text?: string }[];
  }[];
}

export interface ReadingAsset {
  exam: ReadingExam;
  explanation: Explanation | null;
  // 2026-11-19：本机题图和 PDF 由题库绑定提供，参考题源独立标记。
  localMedia?: Record<string, string>;
  pdfPath?: string;
  resourceOnly?: boolean;
}

export interface AnswerResult {
  questionId: string;
  label: string;
  userAnswer: Answer;
  correctAnswer: Answer;
  points: number;
  possible: number;
  type: string;
}

export interface PracticeRecord {
  id: string;
  kind: "reading" | "listening";
  title: string;
  examId?: string;
  bankId?: string;
  category?: string;
  submittedAt: string;
  startedAt?: string;
  elapsedMs?: number;
  answers?: Answers;
  details?: AnswerResult[];
  points: number | null;
  possible: number | null;
  source?: "desktop" | "legacy";
  raw?: unknown;
  // 2026-11-19：附加阅读关联计时和批注，同时保留第一轮成绩兼容性。
  readingTiming?: ReadingTiming;
  // 2026-12-19：本次判分所用阅读题面的版本摘要，旧记录缺失时保持未核验。
  readingSourceHash?: string;
  annotations?: ReadingAnnotations;
  // 2026-11-27：交卷后可以恢复本次答题的听力题面高亮。
  questionHighlights?: PassageHighlight[];
  // 2026-11-28：保留交卷时绑定的听力题源见证。
  listeningSourceHash?: string;
}

export interface PracticeDraft {
  id: string;
  examId: string;
  bankId: string;
  startedAt: string;
  updatedAt: string;
  elapsedMs: number;
  answers: Answers;
  // 2026-11-28：保存单篇的暂停状态和可重复提交的冻结结果。
  paused?: boolean;
  readingTiming?: ReadingTiming;
  annotations?: ReadingAnnotations;
  pendingResult?: PracticeRecord;
}

// 2026-11-19：区分已归属、未分配和不可用的阅读前台时长。
export type TimingReason = "recovery-tail" | "legacy-draft" | "clock-gap" | "missing-mapping";

export interface ReadingTimingUnit {
  id: string;
  kind: "question" | "group";
  questionIds: string[];
  labels: string[];
  durationMs: number | null;
}

export interface ReadingTiming {
  version: 1;
  kind: "foreground-selection";
  attemptId: string;
  examId: string;
  bankId: string;
  units: ReadingTimingUnit[];
  unallocatedMs: number;
  totalMs: number;
  reasons: TimingReason[];
  finalized?: boolean;
}

export interface PassageHighlight {
  // 2026-11-28：阅读沿用原有结构，听力可附加主动学习标注。
  learning?: import("./aiTeacher/listeningMarks").ListeningMark;
  blockId: string;
  start: number;
  end: number;
  text: string;
}

export interface ReadingAnnotations {
  notes: string;
  markedQuestions: string[];
  highlights: PassageHighlight[];
}

export interface Word {
  word: string;
  meaning: string;
  // 2026-12-03：词表可提供看义拼写的词性与已知合法拼写。
  partOfSpeech?: string;
  acceptedSpellings?: string[];
  example?: string;
  phonetic?: string;
  // 2026-11-20：保留内置词条的词频，也允许在本机补录。
  freq?: number;
}

// 2026-12-20：阅读生词保留所属题库、题号和选词原文，供词典、词表及助手共用。
export interface ReadingWord extends Word {
  bankId: string;
  examId: string;
  title: string;
  selectedText: string;
  savedAt: string;
}

export interface WordProgress {
  // 2026-12-21：错词独立拼写只保留上次结果，不保存键入的原文。
  lastRecall?: "correct" | "different" | "revealed";
  // 2026-12-21：复习总次数与连续成功次数分开，旧进度缺失时只显示可确认的下限。
  reviewCount?: number;
  countIsMinimum?: boolean;
  // 2026-12-21：关闭窗口后仍可继续新词的小轮复习，轮内排队次序只在当次使用。
  pendingRound?: { count: number; verification: boolean };
  easeFactor: number;
  repetitions: number;
  interval: number;
  nextReview: string;
  lastReviewed: string;
}
