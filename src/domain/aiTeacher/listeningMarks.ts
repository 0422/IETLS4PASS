// 2026-11-28：听力扩展现有文本范围，高亮元数据按原来的草稿和文档保存。
export const listeningMarkReasons = {
  word: "单词不熟悉", phrase: "短语或搭配不熟悉", unheard: "认识但没听出来",
  pronunciation: "发音不熟悉", connected_speech: "疑似连读、弱读或重读", grammar: "语法结构不理解",
  meaning: "听出但没理解", location: "信息定位困难", other: "其他学习困难", unknown: "暂不清楚",
} as const;

export type MarkReason = keyof typeof listeningMarkReasons;
export type MarkSource = "question" | "option" | "explanation" | "transcript";
export type MarkStage = "practice" | "intensive" | "review" | "unknown";
export interface ListeningMark {
  id: string;
  bankId: string;
  examId: string;
  sourceHash: string | null;
  source: MarkSource;
  stage: MarkStage;
  scope: "attempt" | "bank";
  context: string;
  reasons: MarkReason[];
  note: string;
  color: "amber";
  createdAt: string;
  updatedAt: string;
}
export interface MarkContext {
  bankId: string;
  examId: string;
  sourceHash?: string;
  source: MarkSource;
  stage: MarkStage;
  scope: "attempt" | "bank";
}
export interface ListeningMarkEvidence {
  markId: string;
  source: MarkSource;
  quote: string;
  context: string;
  reasons: MarkReason[];
  note: string;
  stage: MarkStage;
  questionIds: string[];
  anchor: string | null;
  relatedEvidenceId?: string | null;
  sourceHash: string | null;
  start: number | null;
  end: number | null;
  selfReported: boolean;
}

export function newListeningMark(context: MarkContext, text: string): ListeningMark {
  const stamp = new Date().toISOString();
  return {
    ...context, id: crypto.randomUUID(), context: text, sourceHash: context.sourceHash ?? null,
    reasons: [], note: "", color: "amber", createdAt: stamp, updatedAt: stamp,
  };
}
