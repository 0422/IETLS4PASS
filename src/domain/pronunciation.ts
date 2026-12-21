// 2026-12-03：分离发音课程、题目、规则和评估记录，同一题可跨课程复用。
export const capabilities = {
  overall: "总体发音", word: "单词评分", syllable: "音节评分", phoneme: "音素评分", lexicalStress: "单词重音",
  sentenceStress: "句子重音", reduction: "弱读", linking: "连读", assimilation: "同化", elision: "省音",
  unreleasedStop: "不完全爆破", flap: "闪音", intonation: "语调", phrasing: "意群与节奏",
} as const;
export type Capability = keyof typeof capabilities;
export type Support = "supported" | "unsupported" | "unverified";
export type ExerciseKind = "knowledge" | "listening" | "recognition" | "imitation" | "assessment";
export interface PronunciationRule {
  id: string;
  title: string;
  explanation: string;
  conditions: string;
  exceptions: string;
  example: string;
}
export interface PronunciationExercise {
  id: string;
  kind: ExerciseKind;
  title: string;
  reference: string;
  locale: "en-US" | "en-GB";
  ruleIds: string[];
  options?: readonly string[];
  correctOption?: number;
  requires?: readonly Capability[];
}
export interface PronunciationCourse {
  id: string;
  title: string;
  symbol: string;
  groups: { title: string; exerciseIds: string[] }[];
}
// export type ProviderId = "speechace" | "calliphon" | "gop" | "continuous" | "remote" | "local";
// 2026-12-10：Pronunciada 与已配置的服务一起出现在模型选择中。
export type ProviderId = "speechace" | "calliphon" | "gop" | "continuous" | "remote" | "local" | "pronunciada";
export interface AssessmentModel {
  id: string;
  name: string;
  providerId: ProviderId;
  endpoint: string;
  model: string;
  version: string;
  timeoutSeconds: number;
  enabled: boolean;
  parameters: Record<string, unknown>;
  capabilities: Partial<Record<Capability, Support>>;
  hasKey: boolean;
}
// 2026-12-20：发音两处选择框共用启用过滤和本机运行环境提示，离线练习始终可选。
export interface AssessmentSettings { selectedId: string | null; models: AssessmentModel[] }

export function assessmentModelOptions(models: readonly AssessmentModel[], runtimeAvailable: boolean | undefined) {
  return models.filter((model) => model.enabled).map(({ id, name, providerId }) => {
    const disabled = providerId === "pronunciada" && runtimeAvailable !== true;
    const suffix = !disabled ? "" : runtimeAvailable === undefined ? " · 检测中" : " · 需运行环境";
    return { id, label: name + suffix, disabled };
  });
}
export interface AssessmentSource {
  providerId: ProviderId;
  modelId: string;
  modelName: string;
  model: string;
  version: string;
  capabilities: AssessmentModel["capabilities"];
}
export interface AudioInterval { startMs: number; endMs: number }
export interface AssessmentEvidence {
  kind: string;
  value: string | number;
  unit?: string;
  interval?: AudioInterval;
}
export interface AssessmentFinding {
  ruleId: string;
  status: "observed" | "acceptableVariant" | "suspectedError" | "indeterminate" | "unassessed";
  errorType?: string;
  interval?: AudioInterval;
  confidence?: number;
  evidence?: AssessmentEvidence[];
  suggestion?: string;
}
// export interface AssessmentScore { text: string; score: number; interval?: AudioInterval; confidence?: number }
// 2026-12-10：本机引擎缺少有效时间区间时仍可展示分数。
export interface AssessmentScore { text: string; score: number; interval?: AudioInterval | null; confidence?: number }
// 2026-12-10：单词重音使用匹配概率，保留独立字段供练习结果和历史展示。
export interface WordStressAssessment { text: string; probability: number; interval?: AudioInterval | null }
export interface AssessmentResult {
  requestId: string;
  assessedAt: string;
  schemaVersion: 1;
  source: AssessmentSource;
  overall?: number;
  words?: AssessmentScore[];
  syllables?: AssessmentScore[];
  phonemes?: AssessmentScore[];
  // 2026-12-10：只有本机模型返回有效重音数据时才展示。
  wordStress?: WordStressAssessment[];
  findings: AssessmentFinding[];
  evidence?: AssessmentEvidence[];
}
export interface PronunciationAttempt {
  id: string;
  exerciseId: string;
  createdAt: string;
  audioId?: string;
  answer?: number;
  correct?: boolean;
  assessments?: AssessmentResult[];
}

export function courseProgress(course: PronunciationCourse, exercises: ReadonlyMap<string, PronunciationExercise>, completed: ReadonlySet<string>) {
  const ids = new Set(course.groups.flatMap(({ exerciseIds }) => exerciseIds).filter((id) => exercises.has(id)));
  const done = [...ids].filter((id) => completed.has(id)).length;
  return { done, total: ids.size, percent: ids.size ? Math.round(done / ids.size * 100) : 0 };
}

export function assessmentAvailability(model: AssessmentModel | undefined, required: readonly Capability[] = []) {
  if (!model?.enabled) return { state: "offline" } as const;
  const missing = required.filter((capability) => model.capabilities[capability] !== "supported");
  return missing.length ? { state: "missing", missing } as const : { state: "ready" } as const;
}
