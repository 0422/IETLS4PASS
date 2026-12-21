// 2026-11-19：移植上游 answerMatchCore.js 与 unifiedReadingPage.js 的判分规则。
import type { Answer, AnswerResult, Answers, ReadingExam, ReadingGroup } from "./types";

// 2026-12-21：新成绩标记新判分规则，不改写历史结果。
// export const SCORING_VERSION = "upstream-reading-v1";
export const SCORING_VERSION = "objective-v2";

// 2026-12-21：判断题缩写按标准答案所属的题型解释，F 与 N 等选项不能互换。
/*
const synonyms: Record<string, string> = {
  true: "true", t: "true", yes: "true", y: "true",
  false: "false", f: "false", no: "false", n: "false",
  ng: "not given", notgiven: "not given", "not-given": "not given",
};
*/
const judgementAliases: Record<string, string[]> = {
  true: ["t"], false: ["f"], yes: ["y"], no: ["n"], "not given": ["ng", "notgiven", "not-given"],
};

function tidy(value: string) {
  return value.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[‐‑‒–—]/g, "-")
    .replace(/\s+/g, " ").trim();
}

function normalize(value: string) {
  // 2026-12-21：只折叠排版空白与大小写，保留小数点、符号、词界和单位。
  /*
  const token = tidy(value).replace(/^[\s"'()[\]{}<>.,;:!?\x60]+|[\s"'()\[\]{}<>.,;:!?\x60]+$/g, "");
  const lower = token.toLowerCase();
  if (Object.hasOwn(synonyms, lower)) return synonyms[lower];
  if (/^[a-z]$/i.test(token)) return token.toUpperCase();
  return token.match(/^([a-z])[.)]\s+\S/i)?.[1].toUpperCase() ?? token;
  */
  const token = tidy(value.normalize("NFC"));
  return /^[a-z]$/i.test(token) ? token.toUpperCase() : token.toLowerCase();
}

function equivalent(left: string, right: string) {
  const a = normalize(left);
  const b = normalize(right);
  if (!a || !b) return false;
  // 2026-12-21：不把 9.75、975 或多个独立单词合并成相同答案。
  // if (a === b) return true;
  // if (/^[A-Z]$/.test(a) || /^[A-Z]$/.test(b)) return false;
  // return a.toLowerCase().replace(/[^a-z0-9]+/g, "") === b.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return a === b;
}

function tokens(answer: Answer | undefined): string[] {
  if (Array.isArray(answer)) return answer.flatMap(tokens);
  if (!answer) return [];
  const value = tidy(answer);
  if (/^[a-z](?:\s*[,/;，、]\s*[a-z])+$/i.test(value)) return value.split(/[,/;，、]/).map(normalize);
  if (/^[a-z](?:\s+[a-z])+$/i.test(value)) return value.split(/\s+/).map(normalize);
  return [normalize(value)].filter(Boolean);
}

// 2026-11-27：听力回看用相同的答案匹配规则给复选和成对填空上色。
// 2026-12-21：填空的可选答案按完整文本逐个比对，只有选择题可带字母标签。
// export function answersMatch(actual: Answer, expected: Answer) {
export function answersMatch(actual: Answer, expected: Answer, kind = "") {
  /*
  const right = tokens(expected);
  let left = tokens(actual);
  if (right.length === 1 && /^[A-Z]$/.test(right[0]) && left.length === 1
    && !/^[A-Z]$/.test(left[0]) && typeof actual === "string") {
    const label = actual.trim().match(/^([A-Z])\s+\S/);
    if (label) left = [label[1]];
  }
  if (!left.length || !right.length) return false;
  if (Array.isArray(expected) && left.length === 1) return right.some((value) => equivalent(left[0], value));
  const distinctLeft = [...new Set(left)];
  const distinctRight = [...new Set(right)];
  return distinctLeft.length === distinctRight.length
    && distinctLeft.every((value) => distinctRight.some((target) => equivalent(value, target)));
  */
  const values = Array.isArray(actual) ? actual : [actual];
  if (values.length !== 1 || !values[0]) return false;
  const entered = normalize(values[0]);
  const choice = /^(?:(?:multi(?:ple)?|single)[_-]choice|matching|classification|listening-set)$/.test(kind);
  const judgement = /^(true_false|yes_no)_not_given$/.test(kind);
  return (Array.isArray(expected) ? expected : [expected]).some((item) => {
    if (!item || !entered) return false;
    const key = normalize(item);
    if (entered === key) return true;
    if (judgement && Object.hasOwn(judgementAliases, key)) return judgementAliases[key].includes(entered.toLowerCase());
    // 2026-12-21：仅兼容带显式选项符的旧标签，避免单选填入“A B”或普通短语也按 A 得分。
    // return choice && /^[A-Z]$/.test(key) && entered.match(/^([a-z])[.)]?\s+\S/i)?.[1].toUpperCase() === key;
    return choice && /^[A-Z]$/.test(key) && entered.match(/^([a-z])[.)]\s+\S/i)?.[1].toUpperCase() === key;
  });
}

function choiceTokens(answer: Answer | undefined) {
  const entries = Array.isArray(answer) ? answer : [answer];
  const normalized: string[] = [];
  for (const entry of entries) {
    for (const token of typeof entry === "string" && /^[a-z]$/i.test(entry.trim())
      ? [entry.trim().toUpperCase()] : tokens(entry)) {
      if (!normalized.some((existing) => equivalent(existing, token))) normalized.push(token);
    }
  }
  return normalized.sort((a, b) => a.localeCompare(b, "en"));
}

export function isCheckboxGroup(group: ReadingGroup) {
  if (!["multi_choice", "multiple_choice"].includes(group.kind)) return false;
  if (/\btype\s*=\s*(?:"checkbox"|'checkbox'|checkbox)(?=\s|\/?>)/i.test(group.bodyHtml)) return true;
  return !/\btype\s*=\s*(?:"radio"|'radio'|radio)(?=\s|\/?>)/i.test(group.bodyHtml);
}

// 2026-12-21：展示题组与旧题源的独立计分组共用同一套限选数量、作答进度与交卷检查。
export function choiceGroups(exam: ReadingExam) {
  const groups = new Map<string, { ids: string[]; limit: number }>();
  for (const group of [...exam.questionGroups, ...(exam.scoringGroups ?? [])]) {
    if (group.kind !== "listening-set" && !isCheckboxGroup(group)) continue;
    const ids = group.questionIds;
    const limit = ids.length === 1 ? choiceTokens(exam.answerKey[ids[0]]).length
      : ids.filter((id) => tokens(exam.answerKey[id]).length > 0).length;
    if (limit === 0) continue;
    const item = { ids, limit };
    for (const id of ids) groups.set(id, item);
  }
  return groups;
}

export function choiceProgress(exam: ReadingExam, answers: Answers) {
  return [...new Set(choiceGroups(exam).values())].map(({ ids, limit }) => ({
    ids, limit, count: choiceTokens(ids.flatMap((id) => answers[id] ?? [])).length,
    label: ids.map((id) => exam.questionDisplayMap?.[id] ?? id.replace(/^q/, "")).join("、"),
  }));
}

function questionType(group?: ReadingGroup) {
  if (!group) return "other";
  const kind = group.kind.replaceAll("_", "-");
  if (["multi-choice", "single-choice", "multiple-choice"].includes(kind)) return "multiple-choice";
  if (kind === "diagram-completion") return "diagram-labelling";
  if (kind === "flow-chart-completion") return "flow-chart";
  if (kind === "notes-completion") return "note-completion";
  if (kind === "matching" || kind === "classification") {
    const instructions = `${group.leadHtml ?? ""} ${group.bodyHtml}`.replace(/<[^>]+>/g, " ").toLowerCase();
    if (/which paragraph contains|contains the following information/.test(instructions)) return "matching-information";
    if (/list of headings|choose the correct heading|match.*heading/.test(instructions)) return "heading-matching";
    if (/list of people|match each person|list of ideas/.test(instructions)) return "matching-people-ideas";
    return "matching-features";
  }
  return kind;
}

export function scoreReading(exam: ReadingExam, answers: Answers): AnswerResult[] {
  // 2026-11-19：为旧题源保留原位控件，同时按真实复选控件判分。
  const groups = new Map([...exam.questionGroups, ...(exam.scoringGroups ?? [])].flatMap((group) =>
    group.questionIds.map((id) => [id, group] as const)));
  return exam.questionOrder.map((questionId) => {
    const group = groups.get(questionId);
    const correctAnswer = exam.answerKey[questionId] ?? null;
    let userAnswer = answers[questionId] ?? null;
    let possible = 1;
    // 2026-12-21：只对相应题型兼容判断题缩写或选项标签。
    // let points = answersMatch(userAnswer, correctAnswer) ? 1 : 0;
    let points = answersMatch(userAnswer, correctAnswer, group?.kind) ? 1 : 0;
    // 2026-11-19：原版听力组合复选按整组集合完全匹配计分。
    if (group?.kind === "listening-set" && Array.isArray(correctAnswer)) {
      const actual = choiceTokens(userAnswer);
      const expected = choiceTokens(correctAnswer);
      points = actual.length > 0 && actual.length === expected.length
        && expected.every((token) => actual.some((selected) => equivalent(token, selected))) ? 1 : 0;
    }
    if (group && isCheckboxGroup(group)) {
      if (group.questionIds.length > 1) {
        const selected = choiceTokens(group.questionIds.flatMap((id) => answers[id] ?? []));
        const expectedCount = group.questionIds.filter((id) => tokens(exam.answerKey[id]).length > 0).length;
        const expected = tokens(correctAnswer)[0];
        points = selected.length <= expectedCount && expected
          && selected.some((value) => equivalent(value, expected)) ? 1 : 0;
        userAnswer = selected.length ? selected : userAnswer;
      } else if (Array.isArray(correctAnswer)) {
        const selected = choiceTokens(userAnswer);
        const expected = choiceTokens(correctAnswer);
        possible = expected.length || 1;
        // 2026-12-21：合并计分题也须拒绝超选，防止旧草稿或异常输入全选得满分。
        // points = expected.filter((target) => selected.some((value) => equivalent(value, target))).length;
        points = selected.length > expected.length ? 0
          : expected.filter((target) => selected.some((value) => equivalent(value, target))).length;
        userAnswer = selected.length ? selected : userAnswer;
      }
    }
    return {
      questionId,
      label: exam.questionDisplayMap?.[questionId] ?? questionId.replace(/^q/, ""),
      type: questionType(group),
      userAnswer,
      correctAnswer,
      points,
      possible,
    };
  });
}

export function answerText(answer: Answer | undefined) {
  return (Array.isArray(answer) ? answer.join("、") : answer?.trim()) || "—";
}

// 2026-11-19：共享多选的作答状态遵循上游的选满数量规则。
export function answeredReadingQuestions(exam: ReadingExam, answers: Answers) {
  const answered = new Set(exam.questionOrder.filter((id) => tokens(answers[id]).length > 0));
  // 2026-12-21：单个题号下的多个选项也必须选足，超选不能算已完成。
  /*
  for (const group of exam.questionGroups) {
    if (group.questionIds.length < 2 || !isCheckboxGroup(group)) continue;
    const selected = choiceTokens(group.questionIds.flatMap((id) => answers[id] ?? []));
    const expected = group.questionIds.filter((id) => tokens(exam.answerKey[id]).length > 0).length;
    for (const id of group.questionIds) {
      if (selected.length > 0 && selected.length >= expected) answered.add(id);
      else answered.delete(id);
    }
  }
  */
  for (const { ids, limit, count } of choiceProgress(exam, answers)) {
    for (const id of ids) {
      if (count === limit) answered.add(id);
      else answered.delete(id);
    }
  }
  return answered;
}
