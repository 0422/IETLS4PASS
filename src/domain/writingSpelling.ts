// 2026-12-03：从单次批改中读取专用拼写证据，并逐词核对原作文。
import type { WritingAnalysis, WritingSubmission } from "./writing";
import { typingDifference } from "./typingDifference";

export interface WritingSpellingError { wrong: string; correct: string; context: string; start: number }
const englishWord = /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/u;
const wordPattern = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
const spellingType = /^(?:error[\s:：/·-]*)?(?:拼写(?:错误|问题)?|单词拼写(?:错误)?|spelling(?: error)?|typo)(?:\s*[（(](?:spelling|拼写错误|typo)[）)])?$/iu;

function normalized(value: string) { return value.toLowerCase().replace(/’/g, "'"); }

function spellingVariant(a: string, b: string) {
  const forms = (word: string) => word.replace(/our(?=(?:s|ed|ing|ful|less|fully|fulness)?$)/, "or").replace(/(?:ise|ize)(?=[ds]?$)/, "ize")
    .replace(/(?:ising|izing)$/, "izing").replace(/(?:isation|ization)(?=s?$)/, "ization")
    .replace(/(?:yse|yze)(?=[ds]?$)/, "yze").replace(/re(?=s?$)/, "er").replace(/ogue(?=s?$)/, "og")
    .replace(/(?:ll|l)(?=(?:ed|ing|er|ers)$)/, "l").replace(/(?:ae|oe)/g, "e");
  return forms(a) === forms(b) || ["licence/license", "defence/defense", "offence/offense", "programme/program",
    "tyre/tire", "cheque/check", "draught/draft", "grey/gray", "plough/plow", "jewellery/jewelry",
    "neighbourhood/neighborhood", "manoeuvre/maneuver", "sulphur/sulfur", "speciality/specialty", "ageing/aging",
    "practice/practise", "enrol/enroll", "fulfil/fulfill", "skilful/skillful", "wilful/willful"].some((pair) => {
    const [left, right] = pair.split("/");
    return (a === left && b === right) || (b === left && a === right) || (a === `${left}s` && b === `${right}s`) || (b === `${left}s` && a === `${right}s`);
  });
}

function closeSpelling(a: string, b: string) {
  if (a.length < 2 || Math.abs(a.length - b.length) > 2) return false;
  return typingDifference(a, b).distance <= (b.length >= 7 ? 2 : 1);
}

function validPair(wrong: string, correct: string) {
  if (wrong.length > 60 || correct.length > 60 || !englishWord.test(wrong) || !englishWord.test(correct)) return false;
  const a = normalized(wrong);
  const b = normalized(correct);
  const grammatical = ["s", "es", "d", "ed", "ing"].some((suffix) => b === a + suffix || a === b + suffix)
    || a.replace(/ies$/, "y") === b || b.replace(/ies$/, "y") === a;
  return !grammatical && !spellingVariant(a, b) && closeSpelling(a, b);
}

// type Candidate = { wrong: string; correct: string; context?: string };
// 2026-12-10：Task 1 V2 可传入已按完整原文定位的拼写位置。
type Candidate = { wrong: string; correct: string; context?: string; positions?: ReadonlySet<number> };

function verify(essay: string, candidates: Candidate[]) {
  const result = new Map<number, WritingSpellingError>();
  const conflicts = new Set<number>();
  const tokens = [...essay.matchAll(wordPattern)];
  // for (const { wrong, correct, context } of candidates) {
  // 2026-12-10：新报告只收录已匹配到的确切位置，旧报告沿用原有规则。
  for (const { wrong, correct, context, positions } of candidates) {
    if (!validPair(wrong, correct) || (context && (!essay.includes(context) || ![...context.matchAll(wordPattern)]
      .some((token) => normalized(token[0]) === normalized(wrong))))) continue;
    const matching = tokens.filter((token) => normalized(token[0]) === normalized(wrong));
    for (const token of matching) {
      const start = token.index;
      // 2026-12-10：空位置集表示证据未能定位，不能回退到同词的其他位置。
      if (positions && !positions.has(start)) continue;
      if (context) {
        const from = essay.lastIndexOf(context, start);
        if (from < 0 || start + token[0].length > from + context.length) continue;
      }
      const end = start + token[0].length;
      const left = essay.slice(0, start).match(/[^.!?\n]*$/u)?.[0] ?? "";
      const right = essay.slice(end).match(/^[^.!?\n]*[.!?]?/u)?.[0] ?? "";
      const prior = result.get(start);
      if (prior && normalized(prior.correct) !== normalized(correct)) { result.delete(start); conflicts.add(start); }
      if (!conflicts.has(start)) result.set(start, { wrong: token[0], correct, start, context: `${left}${token[0]}${right}`.trim() });
    }
  }
  return [...result.values()].sort((a, b) => a.start - b.start);
}

// 2026-12-10：复用已有拼写变体、词形变化和候选冲突检查。
export function verifyTask1WritingSpelling(essay: string, candidates: { wrong: string; correct: string; positions: ReadonlySet<number> }[]) {
  return verify(essay, candidates);
}

function historicalCandidates(content: string): Candidate[] {
  const section = content.match(/^#{2,6}[ \t]*4[.、．)）][^\n]*用词[^\n]*\n([\s\S]*?)(?=^#{2,6}[ \t]*[56][.、．)）]|(?![\s\S]))/mu)?.[1];
  if (!section) return [];
  return section.split(/\r?\n/u).flatMap((line) => {
    if (!line.includes("|")) return [];
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.replace(/[*`]/g, "").trim());
    const reasonSpelling = /^(?:(?:这是|属于)?(?:单词)?拼写(?:错误|问题)|spelling error)\s*(?:$|[，、。；:：,.;])/iu;
    const errorType = /^(?:error|错误)\s*(?:[（(]\s*(?:拼写(?:错误)?|spelling)\s*[）)])?$/iu;
    const specificType = /^error\s*[（(]\s*(?:拼写(?:错误)?|spelling)\s*[）)]$/iu;
    if (cells.length < 4 || !(spellingType.test(cells[1]) || specificType.test(cells[1]) || (errorType.test(cells[1]) && reasonSpelling.test(cells[3])))) return [];
    const original = cells[0].match(/^(?:[“"‘']?)([A-Za-z'-]+)(?:[”"’']?)(?:\s*[（(][^）)]*[）)]|\s*第\s*\d+\s*段)?$/u)?.[1];
    const correct = cells[2].replace(/^[“"‘']|[”"’']$/g, "");
    return original ? [{ wrong: original, correct }] : [];
  });
}

// 2026-12-03：专用 JSON 附录只用于本地词表，原有 Markdown 继续单独展示。
export function splitWritingSpelling(content: string, essay: string) {
  const appendix = /(?:\r?\n)?<!--\s*writing-spelling-errors\s*-->\s*(?:```(?:json)?\s*)?([\s\S]*?)(?:\s*```)??\s*$/iu.exec(content);
  if (!appendix) return { content, spellingErrors: undefined };
  let raw: unknown;
  try { raw = JSON.parse(appendix[1].trim().replace(/```$/u, "").trim()); } catch { raw = undefined; }
  const candidates = Array.isArray(raw) ? raw.flatMap((value: unknown) => {
    if (!value || typeof value !== "object") return [];
    const candidate = value as Record<string, unknown>;
    return typeof candidate.wrong === "string" && typeof candidate.correct === "string" && typeof candidate.context === "string" && candidate.context.trim()
      ? [{ wrong: candidate.wrong.trim(), correct: candidate.correct.trim(), context: candidate.context.trim() }] : [];
  }) : [];
  return { content: content.slice(0, appendix.index).trimEnd(), spellingErrors: Array.isArray(raw) ? verify(essay, candidates) : undefined };
}

export function writingSpellingErrors(report: WritingAnalysis, submission: WritingSubmission) {
  if (report.submissionId !== submission.id || report.task !== submission.task || report.questionId !== submission.questionId) return [];
  // 2026-12-10：新版报告仅使用经过验证的拼写记录，缺字段时不得从正文猜测。
  if (report.task1V2 && !report.spellingErrors) return [];
  if (!report.spellingErrors) return verify(submission.answer, historicalCandidates(report.content));
  const tokens = new Map([...submission.answer.matchAll(wordPattern)].map((token) => [token.index, token[0]]));
  return report.spellingErrors.filter((error) => typeof error.wrong === "string" && typeof error.correct === "string" &&
    typeof error.context === "string" && Number.isSafeInteger(error.start) && error.start >= 0 &&
    tokens.get(error.start) === error.wrong && validPair(error.wrong, error.correct));
}
