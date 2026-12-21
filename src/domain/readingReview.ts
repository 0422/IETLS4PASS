// 2026-11-19：按上游文章级 SM-2 规则安排阅读复习，评分及反馈用独立标识去重。
import type { PracticeRecord } from "./types";

export type ReviewQuality = "hard" | "good" | "easy";
// 2026-12-21：复习计划只保存判分证据，用户新答卷与历史正式成绩隔离。
export interface ReviewCheck {
  recordId: string;
  questionIds: string[];
  points: number;
  possible: number;
}
const qualities = { hard: 2, good: 4, easy: 5 } as const;

export interface ReviewPlan {
  // 2026-12-21：同一次到期记录最多推进一次。
  lastRetest?: ReviewCheck;
  revision: number;
  examId: string;
  bankId: string;
  recordId: string;
  title: string;
  latestCompletedAt: string;
  easeFactor: number;
  interval: number;
  repetitions: number;
  reviewCount: number;
  lapseCount: number;
  nextReview: string;
  lastReviewed: string;
  // 2026-11-19：兼容原版尚未发生首次复习的计划。
  lastQuality: ReviewQuality | null;
  lastReviewAttemptId: string;
  appliedReviewAttemptIds: string[];
}

export interface ReviewPlanChange {
  id: string;
  expectedRevision: number;
  value: ReviewPlan;
}

export const reviewPlanId = (bankId: string, examId: string) => JSON.stringify([bankId, examId]);

// 2026-12-20：总览和阅读目录只展示当前题库中能定位到原作答的计划。
export function readingPlansFor(bankId: string, attempts: ReadonlyMap<string, readonly Pick<PracticeRecord, "id">[]>,
  plans: readonly { id: string; value: ReviewPlan }[]) {
  const result = new Map<string, ReviewPlan>();
  for (const { id, value } of plans) {
    if (value.bankId === bankId && id === reviewPlanId(bankId, value.examId)
      && attempts.get(value.examId)?.some((record) => record.id === value.recordId)) result.set(value.examId, value);
  }
  return result;
}

function outcome(
  current: ReviewPlan | undefined, quality: ReviewQuality, at: Date, attempt: string,
) {
  const q = qualities[quality];
  const currentRepetitions = current?.repetitions ?? 0;
  const easeFactor = Math.min(3, Math.max(1.3, (current?.easeFactor ?? 2.5) + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  let repetitions = currentRepetitions + 1;
  let interval: number;
  if (quality === "hard") {
    repetitions = 0;
    interval = 1;
  } else if (quality === "easy" && currentRepetitions === 0) {
    repetitions = 2;
    interval = 6;
  } else if (currentRepetitions < 2) interval = currentRepetitions === 0 ? 1 : 6;
  else interval = Math.max(1, Math.round((current?.interval ?? 1) * easeFactor));
  const next = new Date(at);
  next.setDate(next.getDate() + interval);
  return {
    easeFactor, interval, repetitions, reviewCount: (current?.reviewCount ?? 0) + 1,
    lapseCount: (current?.lapseCount ?? 0) + Number(quality === "hard"),
    nextReview: next.toISOString(), lastReviewed: at.toISOString(), lastQuality: quality,
    lastReviewAttemptId: attempt, appliedReviewAttemptIds: [...(current?.appliedReviewAttemptIds ?? []), attempt],
  };
}

export function planForCompletion(record: PracticeRecord, previous?: ReviewPlan): ReviewPlanChange | undefined {
  const { points, possible, examId, bankId, submittedAt } = record;
  if (record.kind !== "reading" || record.source !== "desktop" || !examId || !bankId
    || points === null || possible === null || !Number.isFinite(points) || !Number.isFinite(possible)
    // 2026-12-21：答对但标记了不确定的题也进入复测。
    // || possible <= 0 || points < 0 || points > possible || (!previous && points === possible)
    || possible <= 0 || points < 0 || points > possible || (!previous && points === possible && !record.annotations?.markedQuestions?.length)
    || previous?.recordId === record.id || (previous && submittedAt < previous.latestCompletedAt)) return undefined;
  const attempt = `completion:${record.id}`;
  // 2026-12-21：高分中的错题和不确定题仍需次日复测。提前重做不能反复延期。
  // const quality: ReviewQuality = points * 100 < possible * 60 ? "hard" : points * 100 <= possible * 80 ? "good" : "easy";
  const pending = points < possible || !!record.annotations?.markedQuestions?.length;
  const quality: ReviewQuality = pending ? "hard" : "good";
  const expectedRevision = previous?.revision ?? 0;
  // 2026-12-21：未到期的独立新交卷可更新复测来源，但不能跳过尚未到期的复查。
  // const scheduled = previous && previous.lastReviewed > submittedAt
  const scheduled = previous && (previous.lastReviewed > submittedAt || (!pending && Date.parse(submittedAt) < Date.parse(previous.nextReview)))
    // 2026-12-21：提前重做保留既定日期与计数，上一份答卷的逐题复测证据只归原记录。
    // ? { ...previous, lastReviewAttemptId: attempt, appliedReviewAttemptIds: [...previous.appliedReviewAttemptIds, attempt] }
    ? { ...previous, lastRetest: undefined, lastReviewAttemptId: attempt, appliedReviewAttemptIds: [...previous.appliedReviewAttemptIds, attempt] }
    : outcome(previous, quality, new Date(submittedAt), attempt);
  return {
    id: reviewPlanId(bankId, examId), expectedRevision,
    value: { ...scheduled, revision: expectedRevision + 1, examId, bankId, recordId: record.id, title: record.title,
      latestCompletedAt: submittedAt },
  };
}

// 2026-12-21：拒绝看完解析后凭自评延期。轮次由计划版本和来源确定，重开不能产生第二次计数。
// export function planForFeedback(plan: ReviewPlan, quality: ReviewQuality, attempt: string): ReviewPlanChange {
export function planForFeedback(plan: ReviewPlan, quality: ReviewQuality, check: ReviewCheck, at = new Date()): ReviewPlanChange {
  if (!(Date.parse(plan.nextReview) <= at.getTime())) throw new Error("尚未到期，本次练习不会推迟复习。");
  if (check?.recordId !== plan.recordId || !Array.isArray(check.questionIds) || !check.questionIds.length
    || new Set(check.questionIds).size !== check.questionIds.length || check.questionIds.some((id) => !id)
    || !Number.isSafeInteger(check.possible) || !Number.isSafeInteger(check.points)
    || check.possible <= 0 || check.points < 0 || check.points > check.possible) throw new Error("缺少完整的独立复测结果。");
  const attempt = `retest:${plan.revision}:${plan.recordId}`;
  const measured = check.points < check.possible ? "hard" : quality;
  return {
    id: reviewPlanId(plan.bankId, plan.examId), expectedRevision: plan.revision,
    // value: { ...plan, ...outcome(plan, quality, new Date(), attempt), revision: plan.revision + 1 },
    value: { ...plan, ...outcome(plan, measured, at, attempt), lastRetest: check, revision: plan.revision + 1 },
  };
}
