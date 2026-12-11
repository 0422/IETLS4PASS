// 2026-12-03：将本机高亮和单次批改投影到现有写作词表，使用稳定的出处定位。
import type { TypingCapture } from "./typing";
import { writingVocabularySurfaceLabels } from "./vocabulary";
import { writingHighlightKey, writingSpellingKey, type WritingHighlights } from "./writingHighlights";
import type { WritingAnalysis, WritingSubmission } from "./writing";
import { writingSpellingErrors } from "./writingSpelling";

export function writingHighlightCaptures(documents: readonly WritingHighlights[]): TypingCapture[] {
  return documents.flatMap((source) => source.marks.filter((mark) => mark.vocabulary).map((mark) => {
    const occurrenceKey = writingHighlightKey(source, mark);
    return { id: occurrenceKey, word: { target: mark.text.trim(), context: mark.context, origins: [{
      kind: "writing-word", collectedBy: "highlight", occurrenceKey,
      label: `${source.title} · ${writingVocabularySurfaceLabels[mark.surface]}`,
      bankId: source.bankId, questionId: source.questionId, task: source.task, file: source.file, surface: mark.surface,
      context: mark.context, createdAt: mark.createdAt, submissionId: mark.submissionId,
    }] } };
  }));
}

export function writingAnalysisCaptures(reports: readonly WritingAnalysis[], submissions: readonly WritingSubmission[]): TypingCapture[] {
  const lookup = new Map(submissions.map((submission) => [submission.id, submission]));
  return reports.flatMap((report) => {
    const submission = lookup.get(report.submissionId);
    if (!submission) return [];
    // return writingSpellingErrors(report, submission).map((error) => {
    // 2026-12-10：历史批改产生的既有词汇来源保留，当前验证通过的拼写优先。
    const versions = [...(report.previousVersions ?? []), report];
    const byPosition = new Map(versions.flatMap((version) => writingSpellingErrors(version, submission)
      .map((error) => [error.start, { error, createdAt: version.createdAt }] as const)));
    return [...byPosition.values()].map(({ error, createdAt }) => {
      const occurrenceKey = writingSpellingKey(submission.id, error.start);
      return { id: occurrenceKey, word: { target: error.correct, context: error.context, origins: [{
        kind: "writing-error", collectedBy: "analysis", occurrenceKey,
        label: `${report.title} · AI 分析`, questionId: report.questionId, task: report.task,
        bankId: submission.bankId, file: submission.file, submissionId: submission.id,
        // surface: "analysis", context: error.context, wrong: error.wrong, createdAt: report.createdAt,
        // 2026-12-10：词汇出处仍使用产生拼写证据的那份报告时间。
        surface: "analysis", context: error.context, wrong: error.wrong, createdAt,
      }] } };
    });
  });
}
