// 2026-12-01：写作批改按正式提交请求，结果与提交标识一起保存。
// 2026-12-01：批改同时附上 Task 1／Task 2 的评分 Skill 文档，题图改用剑桥雅思出处指代。
import type { WritingAnalysis, WritingQuestion, WritingSubmission } from "./writing";
// 2026-12-03：把已验证的拼写证据与显示正文分别保存。
import { splitWritingSpelling, writingSpellingErrors } from "./writingSpelling";
// 2026-12-10：Task 1 将实际题图证据交给桌面端加载，题源文字仅供标识。
import { writingChartFiles } from "./writingVisual";

// export const WRITING_COACH_PROMPT = "writing-coach.md";
// 2026-12-16：大作文评分与批改请求合并为同一份模板。
export const WRITING_COACH_PROMPT = "writing-task2.md";
// 2026-12-21：只有分项和作文引文均可核对时才显示单篇成绩。
import { checkEssayScoreRange, reconcileEssay } from "./writingAssessment";

// 2026-12-20：发布前核对 Task 2 的七节正文和拼写附录。缺省终止字段仍须通过内容检查。
export function checkTask2Reply(content: string, finishReason?: string | null) {
  const reason = finishReason?.trim().toLowerCase();
  if (reason && !["stop", "end_turn", "completed", "success"].includes(reason)) {
    throw new Error(/length|token|limit/.test(reason)
      ? `批改被截断（${reason}），请调整输出长度后重试。`
      : `批改异常终止（${reason}），未发布报告。`);
  }
  if (!content.trim()) throw new Error("模型未返回批改正文，请重试。");
  const [body, appendix, extra] = content.split(/<!--\s*writing-spelling-errors\s*-->/iu);
  // 2026-12-20：以 Markdown 标题为准，兼容整篇粗体标题。正文提到“第 N 节”不计为标题。
  const headings = /^[ \t]*#{1,6}[ \t]*\**(?:第[ \t]*)?([0-6])(?:[ \t]*节|[.．、:：)）]|[ \t])[^\n]*/gmu;
  const sections = [...body.matchAll(headings)];
  if (!sections.length) {
    sections.push(...body.matchAll(/^[ \t]*\*\*(?:第[ \t]*)?([0-6])(?:[ \t]*节|[.．、:：)）]|[ \t])[^\n]*\*\*[ \t]*\r?$/gmu));
  }
  if (sections.length !== 7 || sections.some((match, i) => Number(match[1]) !== i ||
    !/[\u3400-\u9fff]/u.test(body.slice(match.index! + match[0].length, sections[i + 1]?.index)))) {
    throw new Error("批改正文不完整，需要包含第 0 至 6 节及各节中文反馈。");
  }
  // 2026-12-21：检查评分节的异常分数，不把后续练习目标当作评分。
  checkEssayScoreRange(body.slice(sections[1].index, sections[2].index));
  const raw = appendix?.trim() ?? "";
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(raw);
  try {
    // 2026-12-21：结构化证据必须有原词、更正和上下文。
    // if (extra !== undefined || !Array.isArray(JSON.parse(fenced?.[1] ?? raw))) throw new Error();
    const entries: unknown = JSON.parse(fenced?.[1] ?? raw);
    if (extra !== undefined || !Array.isArray(entries) || entries.some((item) =>
      !item || ["wrong", "correct", "context"].some((key) => typeof item[key] !== "string" || !item[key].trim()))) throw new Error();
  } catch {
    throw new Error("拼写附录缺失或未完整返回，请重新批改。");
  }
}
// const TASK1_SKILL = "IELTS-Writing-Task1-Skill.md";
// const TASK2_SKILL = "IELTS-Writing-Task2-Skill.md";

function plainText(html: string) {
  return html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}

export function writingDuration(ms?: number) {
  if (!ms || ms <= 0) return "未记录";
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, "0")} 秒`;
}

// 2026-12-01：评分 Skill 按 Task 分开提供，由模板组合成一次批改请求。
// export function writingSkillPrompt(task: WritingQuestion["task"]) {
//   return task === "1" ? TASK1_SKILL : TASK2_SKILL;
// }

// 2026-12-01：题图不随请求发送，用剑桥雅思册次、Test 和题号指代，由模型自行核对图表。
export function writingSourceReference(question: WritingQuestion) {
  // const paper = question.task === "1" ? "Academic Writing Task 1" : "Academic Writing Task 2";
  // const chart = question.category ? `，题型：${question.category}` : "";
  // 2026-12-10：这段来源说明只供沿用原模板的 Task 2 使用。
  const paper = "Academic Writing Task 2";
  const code = question.code ? `，题库编号 ${question.code}` : "";
  const book = question.book > 0 ? `剑桥雅思 ${question.book}（Cambridge IELTS ${question.book}）` : "";
  const test = question.test > 0 ? ` Test ${question.test}` : "";
  if (!book || !test) {
    // return question.task === "1"
    //   ? `题目未标注剑桥雅思册次与 Test 编号${code}${chart}。本次没有题图，请只依据下方题干评价，不要猜测图表数值。`
    //   : `题目未标注剑桥雅思册次与 Test 编号${code}。题干已完整附在下方。`;
    // 2026-12-10：Task 1 的题源现在随图表证据由独立请求发送。
    return `题目未标注剑桥雅思册次与 Test 编号${code}。题干已完整附在下方。`;
  }
  // const reference = `${book}${test} 的 ${paper}${code}${chart}`;
  // return question.task === "1"
  //   ? `出处：${reference}。\n本次没有直接附上题图，用这个出处指代题图：先核对这套剑桥雅思真题中该题的原图，` +
  //     `确认图表类型、标题、单位、时间范围和关键数据后再评分。题目出处已经给出，不要仅因为“未附图”就把 TA 一律判为无法评估；` +
  //     `只有在你无法确认原图内容时，才按 Skill 的规则把依赖图表的判断标为无法可靠评估，并且不要编造数据。`
  //   : `出处：${reference}。\n题干已完整附在下方，不需要检索题图。`;
  // 2026-12-10：保留 Task 2 的题型与题源措辞。
  const chart = question.category ? `，题型：${question.category}` : "";
  return `出处：${book}${test} 的 ${paper}${code}${chart}。\n题干已完整附在下方，不需要检索题图。`;
}

// 2026-12-01：批改输入只含出处、题面、作文和本次作答信息，Skill 文档负责评分与输出格式。
// 2026-12-21：考试目标只调整教学建议，不修改四项评分规则。
// export function writingAnalysisRequest(question: WritingQuestion, submission: WritingSubmission, wordCount: number) {
export function writingAnalysisRequest(question: WritingQuestion, submission: WritingSubmission, wordCount: number, target = 7) {
  // 2026-12-10：避免从通用文本入口意外发送旧版 Task 1 批改。
  if (question.task !== "2") throw new Error("Task 1 批改需要提供题图证据状态，请使用 Task 1 V2 入口。");
  const prompt = question.prompt.text || plainText(question.prompt.html);
  const source = writingSourceReference(question);
  return {
    // 2026-12-01：先给评分 Skill，再给本次题面和作文，请求末尾的出处说明可以补充题图处理方式。
    // promptIds: [writingSkillPrompt(question.task), WRITING_COACH_PROMPT],
    // 2026-12-10：Task 2 继续发送原有的两份提示词。
    // promptIds: [TASK2_SKILL, WRITING_COACH_PROMPT],
    // 2026-12-16：只向模型传递当前任务规则。
    promptIds: [WRITING_COACH_PROMPT],
    variables: {
      // task: question.task === "1" ? "Task 1" : "Task 2",
      // 2026-12-10：旧文本入口仅适用 Task 2。
      task: "Task 2",
      // 2026-12-21：与 Task 1 共用考试设置。
      target_band: String(target),
      category: question.category || "未分类",
      source,
      prompt,
      // 2026-12-01：Skill 文档以 question/answer/visual 命名输入，同一内容同时提供。
      question: prompt,
      visual: source,
      word_count: String(wordCount),
      duration: writingDuration(submission.elapsedMs),
      essay: submission.answer,
      answer: submission.answer,
    },
  };
}

// 2026-12-10：本轮绑定具体题库、题目和提交；历史记录使用同一入口。
export function writingTask1Request(question: WritingQuestion, submission: WritingSubmission, wordCount: number,
  // 2026-12-21：目标未设置时保留原教学默认值。
  // bankId: string, files: string[], sources: string[]) {
  bankId: string, files: string[], sources: string[], target = 7) {
  if (question.task !== "1" || submission.task !== "1" || submission.questionId !== question.id ||
      (submission.bankId && submission.bankId !== bankId) || (submission.file && submission.file !== question.file)) {
    throw new Error("当前题源与这份历史作文不匹配，无法发起批改。");
  }
  const prompt = question.prompt.text || plainText(question.prompt.html);
  const reference = [question.book > 0 ? `剑桥雅思 ${question.book}` : "", question.test > 0 ? `Test ${question.test}` : "", question.code]
    .filter(Boolean).join(" · ");
  return {
    bankId,
    ...writingChartFiles(question, sources, files),
    structuredVisual: question.visual,
    variables: {
      task: "Task 1", category: question.category || "未分类", source: reference || "题目未标注出处",
      // 2026-12-21：使用用户设置的写作目标。
      // word_count: String(wordCount), duration: writingDuration(submission.elapsedMs), target_band: "7",
      word_count: String(wordCount), duration: writingDuration(submission.elapsedMs), target_band: String(target),
      prompt, question: prompt, essay: submission.answer, answer: submission.answer,
    },
  };
}

// export function writingAnalysisDocument(submission: WritingSubmission, content: string, model: string): WritingAnalysis {
// 2026-12-03：重新批改时按原文位置保留已核实的拼写证据，避免丢失或重复计数。
export function writingAnalysisDocument(submission: WritingSubmission, content: string, model: string, prior?: WritingAnalysis): WritingAnalysis {
  const report: WritingAnalysis = {
    id: submission.id, submissionId: submission.id, task: submission.task, questionId: submission.questionId,
    // title: submission.title, createdAt: new Date().toISOString(), model, content,
    // 2026-12-03：展示仍使用原报告，词表只读取附加证据。
    title: submission.title, createdAt: new Date().toISOString(), model, ...splitWritingSpelling(content, submission.answer),
  };
  // 2026-12-21：保留独立提取的拼写证据，替换评分节中不可靠的模型自算总分。
  if (submission.task === "2") Object.assign(report, reconcileEssay(report.content, submission.answer));
  if (prior) {
    const previous = writingSpellingErrors(prior, submission);
    const current = writingSpellingErrors(report, submission);
    if (previous.length || current.length || report.spellingErrors) {
      report.spellingErrors = [...new Map([...previous, ...current].map((error) => [error.start, error])).values()];
    }
  }
  return report;
}
