// 2026-11-29：学习诊断的口语视图读取已保存的 AI 分析结果。
import { useQuery } from "@tanstack/react-query";
// 2026-12-20：总览只查询报告版本与非空标志，避免读取全部历史分析。
import type { SpeakingReportSummary } from "../domain/studyDiagnosis";
// 2026-12-20：总览和学情均先选每个话题最近有回答的会话，再核对分析版本。
import type { SpeakingSummary } from "../domain/speakingPractice";
import { speakingSamples } from "../domain/studyDiagnosis";
import { desktop, desktopAvailable, documentsKey } from "../services/desktop";

// export function useSpeakingDiagnosis() {
// export function useSpeakingDiagnosis(sessions: SpeakingSession[]) {
export function useSpeakingDiagnosis(sessions: SpeakingSummary[]) {
  const analyses = useQuery({
    // queryKey: documentsKey("speaking-analyses"),
    // queryFn: () => desktop.documents<SpeakingAnalysis>("speaking-analyses"),
    queryKey: [...documentsKey("speaking-analyses"), "overview"],
    queryFn: () => desktop.overviewDocuments<SpeakingReportSummary>("speaking-analyses"),
    enabled: desktopAvailable(),
  });
  // 2026-11-29：同一话题可能练过多次，按分析时间倒序展示每一次尝试。
  // const entries = (analyses.data ?? []).map(({ value }) => value)
  //   .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const entries = speakingSamples(sessions, (analyses.data ?? []).map(({ value }) => value));
  return { entries, isLoading: analyses.isLoading, error: analyses.error };
}
