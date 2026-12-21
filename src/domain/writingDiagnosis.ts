// 2026-12-02：写作学习诊断按筛选范围汇总多次单次分析，报告独立保存。
// import type { WritingTask } from "./writing";
// 2026-12-10：新版单篇报告使用已验证的结构化分数，旧报告继续解析 Markdown。
import type { WritingAnalysis, WritingTask } from "./writing";

export type WritingDiagnosisMode = "overall" | "by_question_type" | "by_topic";
export type WritingDimension = "TA" | "TR" | "CC" | "LR" | "GRA";

export interface WritingAnalysisScores {
  // 2026-12-02：单次分析里的四项与总分都是展示用估分，解析不到时留空。
  // overall?: number;
  // dimensions: Partial<Record<WritingDimension, number>>;
  // 2026-12-10：null 表示明确不可用于评分统计，旧字段缺失继续允许。
  overall?: number | null;
  dimensions: Partial<Record<WritingDimension, number | null>>;
}

// 2026-12-02：汇总请求把每篇单次分析压缩成一条记录，program 统计单独给出。
export interface WritingDiagnosisRecord {
  practiceId: string;
  questionId: string;
  questionType: string;
  topics: string[];
  submittedAt: string;
  analysisAt: string;
  scores: WritingAnalysisScores;
  analysisReport: string;
  // 2026-12-10：诊断知道 TA 缺失及证据异常的原因。
  validation?: {
    visualEvidence: NonNullable<WritingAnalysis["task1V2"]>["evidence"]["kind"];
    invalidQuotes: number;
    invalidDimensions: WritingDimension[];
  };
}

// 2026-12-02：汇总报告按 Task、模式和分类分别保存，重新汇总保留历史版本。
export interface WritingDiagnosisReport {
  id: string;
  task: WritingTask;
  mode: WritingDiagnosisMode;
  category: string;
  practiceIds: string[];
  analysisIds: string[];
  practiceCount: number;
  reportMarkdown: string;
  skillName: string;
  skillVersion: string;
  model: string;
  createdAt: string;
}

export interface WritingDiagnosisScope {
  task: WritingTask;
  mode: WritingDiagnosisMode;
  category: string;
}

const dimensions: WritingDimension[] = ["TA", "TR", "CC", "LR", "GRA"];

// export function writingDiagnosisSkill(task: WritingTask, mode: WritingDiagnosisMode) {
// if (task === "1") return mode === "overall" ? "写作Task1-整体汇总分析.md" : "写作Task1-题型汇总分析.md";
// if (mode === "overall") return "写作Task2-整体汇总分析.md";
// return mode === "by_question_type" ? "写作Task2-题型汇总分析.md" : "写作Task2-话题汇总分析.md";
// }
//
// // 2026-12-02：同一筛选范围的报告共用一个键，用于读取最新一份。
// export function writingDiagnosisKey(scope: WritingDiagnosisScope) {
// return `${scope.task}:${scope.mode}:${scope.mode === "overall" ? "" : scope.category}`;
// }
//
// // 2026-12-02：题型与话题按题库既有顺序排列，未知分类排在后面。
// const task1Types = ["柱状图", "表格", "曲线图", "饼状图", "混合图", "地图", "流程图"];
// const task2Types = ["同意与否题", "利弊比较题", "双边讨论题", "报告类"];
// const task2Topics = ["教育类", "科技类", "传统与文化类", "城市化与全球化", "政府类", "环境类", "媒体类", "社会生活类", "抽象类"];
//
// export function writingDiagnosisCategories(task: WritingTask, mode: WritingDiagnosisMode, available: readonly string[]) {
// if (mode === "overall") return [];
// const order = mode === "by_topic" ? task2Topics : task === "1" ? task1Types : task2Types;
// const values = new Set(available.filter(Boolean));
// const known = order.filter((value) => values.has(value));
// const extra = [...values].filter((value) => !order.includes(value)).sort((left, right) => left.localeCompare(right, "zh-CN"));
// return [...known, ...extra];
// }
// 2026-12-20：保留历史数据结构和统计格式测试，冻结旧模板选择、筛选和请求拼装。


function band(value: string | undefined) {
  if (!value) return undefined;
  // 2026-12-02：兼容模型偶尔加粗或包住数字的写法。
  const number = Number(value.replace(/[*_`]/g, "").trim());
  return Number.isFinite(number) && number >= 0 && number <= 9 ? number : undefined;
}

// 2026-12-02：从单次分析的评分小节读取四项和总分，表格或正文写法都能识别。
export function writingAnalysisScores(content: string): WritingAnalysisScores {
  const found: Partial<Record<WritingDimension, number>> = {};
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim().startsWith("|")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const label = /^(TA|TR|CC|LR|GRA)(?:\b|[（(])/.exec((cells[1] ?? "").replace(/[*_`]/g, ""));
    if (!label) continue;
    const value = band(cells[2]);
    if (value !== undefined) found[label[1] as WritingDimension] = value;
  }
  const overall = band(/Band\s*[：:]?\s*([0-9](?:\.[0-9])?)/i.exec(content)?.[1]);
  const values = dimensions.map((dimension) => found[dimension]).filter((value): value is number => value !== undefined);
  const fallback = values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 10) / 10 : undefined;
  return { overall: overall ?? fallback, dimensions: found };
}

// 2026-12-10：缺失 TA 和引用异常不会回退到由其余分项计算的总分。
export function writingReportScores(report: WritingAnalysis): WritingAnalysisScores {
  const verified = report.task1V2;
  if (!verified) return writingAnalysisScores(report.content);
  const scores: WritingAnalysisScores["dimensions"] = { ...verified.scores };
  for (const name of verified.invalidDimensions) scores[name] = null;
  return { overall: verified.invalidDimensions.length ? null : verified.overall, dimensions: scores };
}

function average(values: number[]) {
  return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length * 100) / 100 : null;
}

// 2026-12-02：程序统计只使用能解析到的估分，缺失评分不按零分计算。
export function writingDiagnosisStatistics(records: WritingDiagnosisRecord[]) {
  // const overall = records.map((record) => record.scores.overall).filter((value): value is number => value !== undefined);
  // 2026-12-10：保留有效的 0 分，但不让空分进入统计分母。
  const overall = records.map((record) => record.scores.overall).filter((value): value is number => typeof value === "number");
  const averageScores: Partial<Record<WritingDimension, number>> = {};
  for (const dimension of dimensions) {
    const values = records.map((record) => record.scores.dimensions[dimension])
      // .filter((value): value is number => value !== undefined);
      // 2026-12-10：无法评估或未经验证的分项按缺失处理。
      .filter((value): value is number => typeof value === "number");
    const value = average(values);
    if (value !== null) averageScores[dimension] = value;
  }
  return {
    practice_count: records.length,
    scored_practice_count: overall.length,
    average_band: average(overall),
    average_scores: averageScores,
  };
}

// 2026-12-02：按 Skill 约定的 analysis_scope / statistics / practice_records 组织请求数据。
export function writingDiagnosisPayload(scope: WritingDiagnosisScope, records: WritingDiagnosisRecord[]) {
  return {
    analysis_scope: {
      task: scope.task === "1" ? "Task1" : "Task2",
      mode: scope.mode,
      category: scope.mode === "overall" ? null : scope.category,
    },
    statistics: writingDiagnosisStatistics(records),
    practice_records: records.map((record) => ({
      practice_id: record.practiceId,
      question_id: record.questionId,
      question_type: record.questionType || null,
      topic: record.topics.join("、") || null,
      submitted_at: record.submittedAt,
      analysis_at: record.analysisAt,
      scores: { ...record.scores.dimensions, overall: record.scores.overall ?? null },
      analysis_report: record.analysisReport,
      // 2026-12-10：只在新版记录附带验证状态，旧 Task 2 请求保持原字段。
      ...(record.validation && { validation: record.validation }),
    })),
  };
}

// 2026-12-02：Skill 文档放系统提示，筛选结果和统一指令放这一条用户消息。
// export function writingDiagnosisPrompt(payload: unknown) {
// return [
// "请根据随请求提供的写作历史汇总分析 Skill，对当前筛选范围内的全部单次作文 AI 分析结果进行学习诊断。",
// "",
// "要求：",
// "1. 严格遵守当前 Task、分析模式及分类范围。",
// "2. 综合分析所有有效练习，不逐篇复述历史报告。",
// "3. 提炼有证据支持的共性问题、核心薄弱点及有效写作经验。",
// "4. 区分真实错误、能力不足、可选表达优化和无法验证的问题。",
// "5. 对核心薄弱点提供历史练习证据、具体解释及可执行的改进方法。",
// "6. 汇总值得积累的词汇、搭配、句式或论证方法。",
// "7. 根据实际问题给出针对性的下一阶段提升建议。",
// "8. 不重新批改单篇作文，不重新评分，不生成完整范文或专项练习题。",
// "9. 严格按照 Skill 规定的报告结构输出 Markdown，内容精炼、准确、清晰。",
// "",
// "以下为当前筛选范围内的练习记录及单次 AI 分析结果：",
// "",
// "```json",
// JSON.stringify(payload, null, 2),
// "```",
// ].join("\n");
// }
