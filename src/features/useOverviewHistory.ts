// 2026-12-20：成就和总览共享精简历史，沿用原键前缀以便交卷、恢复后一起失效。
import { useQuery } from "@tanstack/react-query";
import type { SpeakingSummary } from "../domain/speakingPractice";
import type { WritingSubmission } from "../domain/writing";
import { desktop, desktopAvailable, documentsKey, recordsKey } from "../services/desktop";

type WritingSummary = Pick<WritingSubmission, "task" | "questionId" | "bankId" | "file" | "submittedAt"> & { words: number };

export function useOverviewRecords() {
  return useQuery({ queryKey: [...recordsKey, "overview"], queryFn: desktop.overviewRecords, enabled: desktopAvailable() });
}

export function useOverviewHistory() {
  const records = useOverviewRecords();
  const enabled = desktopAvailable();
  const speaking = useQuery({
    queryKey: [...documentsKey("speaking-sessions"), "overview"],
    queryFn: () => desktop.overviewDocuments<SpeakingSummary>("speaking-sessions"), enabled,
  });
  const writing = useQuery({
    queryKey: [...documentsKey("writing-submissions"), "overview"],
    queryFn: () => desktop.overviewDocuments<WritingSummary>("writing-submissions"), enabled,
  });
  return { records, speaking, writing };
}
