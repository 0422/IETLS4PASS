// 2026-12-02：总览和学习成就共用的 9988 练习进度，分母来自 summary.json。
import { useMemo } from "react";
import { answerWordProgress } from "../../domain/answerWordProgress";
// import { useAnswerWordAttempts } from "./attempts";
// 2026-12-04：使用汇总文档保留总览和历史成就的统计依据。
import { answerWordProgressFacts, useAnswerWordAttempts } from "./attempts";
import { useAnswerWordIndex, useAnswerWordSummary } from "./useAnswerWordBank";

export function useAnswerWordProgress() {
  const index = useAnswerWordIndex();
  const summary = useAnswerWordSummary();
  const attempts = useAnswerWordAttempts();

  const progress = useMemo(() => answerWordProgress(
    // (attempts.data ?? []).map(({ value }) => value),
    // 2026-12-04：从首次练习和首次答对时间重建累计进度。
    [...(attempts.data?.values() ?? [])].flatMap(answerWordProgressFacts),
    {
      unitCodes: (index.data?.units ?? []).map((entry) => entry.code),
      categoryCodes: (index.data?.categories ?? []).map((entry) => entry.code),
      unitWords: summary.data?.units.words ?? 0,
      categoryWords: summary.data?.categories.words ?? 0,
    },
  ), [attempts.data, index.data, summary.data]);

  return {
    progress,
    loading: index.isLoading || summary.isLoading || attempts.isLoading,
    // summary.json 缺失时只影响分母，四张卡显示 “—”，不当作读取失败。
    // error: index.error || attempts.error,
    // 2026-12-20：清单未提供与读取失败分别展示，不影响已保存的练习统计。
    missing: index.data === null,
    error: index.error || attempts.error || summary.error,
  };
}
