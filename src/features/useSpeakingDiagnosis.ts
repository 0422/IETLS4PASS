// 2026-11-29：学习诊断的口语视图读取已保存的 AI 分析结果。
import { useQuery } from "@tanstack/react-query";
import type { SpeakingAnalysis } from "../domain/speakingAnalysis";
import { desktop, desktopAvailable, documentsKey } from "../services/desktop";

export function useSpeakingDiagnosis() {
  const analyses = useQuery({
    queryKey: documentsKey("speaking-analyses"),
    queryFn: () => desktop.documents<SpeakingAnalysis>("speaking-analyses"),
    enabled: desktopAvailable(),
  });
  // 2026-11-29：同一话题可能练过多次，按分析时间倒序展示每一次尝试。
  const entries = (analyses.data ?? []).map(({ value }) => value)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return { entries, isLoading: analyses.isLoading, error: analyses.error };
}
