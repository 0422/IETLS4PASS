// 2026-12-19：摘要只覆盖阅读呈现和判分输入，不受讲解、作答或 JSON 属性顺序影响。
import type { PracticeRecord, ReadingAsset, ReadingExam, ReadingGroup } from "./types";

export type VersionedReading = ReadingAsset & { readingSourceHash: string };

export async function readingSourceHash(exam: ReadingExam) {
  const groups = (items: ReadingGroup[]) => items.map((g) =>
    [g.groupId, g.kind, g.questionIds, g.leadHtml, g.bodyHtml, g.allowOptionReuse]);
  const entries = (map: Record<string, unknown>) => Object.keys(map).sort().map((key) => [key, map[key]]);
  const input = JSON.stringify([
    exam.examId, exam.meta.title, exam.meta.category, exam.meta.questionIntroHtml,
    exam.passage.blocks.map((block) => [block.blockId, block.kind, block.html]),
    groups(exam.questionGroups), groups(exam.scoringGroups ?? exam.questionGroups),
    exam.questionOrder, entries(exam.questionDisplayMap ?? {}), entries(exam.answerKey),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return "reading-v1:" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// 2026-12-19：旧记录或未知摘要版本不按当前题面推断。
export function readingVersion(record: Pick<PracticeRecord, "readingSourceHash">, current?: string) {
  // if (!record.readingSourceHash?.startsWith("reading-v1:")) return "unverified";
  // 2026-12-19：导入的残缺摘要也按未核验展示，不能将其认定为题面变更。
  if (typeof record.readingSourceHash !== "string" || !/^reading-v1:[0-9a-f]{64}$/.test(record.readingSourceHash)) return "unverified";
  if (!current) return "unavailable";
  return record.readingSourceHash === current ? "match" : "changed";
}
