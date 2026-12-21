// 2026-12-20：仅验证旧版统计格式和历史报告分数解释，不调用正式汇总入口。
import test from "node:test";
import assert from "node:assert/strict";
import { writingReportScores, writingDiagnosisPayload } from "../src/domain/writingDiagnosis.ts";

test("历史兼容 · 缺图统计不推算总分，旧 Markdown 与无效引用保留原判定", () => {
  const v2 = { scores: { TA: null, CC: 7, LR: 6, GRA: 8 }, overall: null, invalidDimensions: [] };
  const scores = writingReportScores({ task1V2: v2 });
  const payload = writingDiagnosisPayload({ task: "1", mode: "overall", category: "" }, [{ topics: [], scores }]);
  assert.equal(payload.statistics.scored_practice_count, 0);
  assert.equal(payload.statistics.average_band, null);
  assert.deepEqual(payload.statistics.average_scores, { CC: 7, LR: 6, GRA: 8 });
  assert.deepEqual(payload.practice_records[0].scores, { ...v2.scores, overall: null });
  assert.equal(writingReportScores({ content: "Band 6.5\n|TA|6|说明|" }).overall, 6.5);
  const invalid = writingReportScores({ task1V2: { ...v2, overall: 7, invalidDimensions: ["GRA"] } });
  assert.equal(invalid.dimensions.GRA, null);
  assert.equal(invalid.overall, null);
});
