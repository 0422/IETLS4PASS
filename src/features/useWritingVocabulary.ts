// 2026-12-03：从本机写作标注、批改及手动收录生成词表，刷新只重新读取这些文档。
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { TypingCapture } from "../domain/typing";
import type { WritingAnalysis, WritingSubmission } from "../domain/writing";
import { writingHighlightCollection, type WritingHighlights } from "../domain/writingHighlights";
import { writingVocabularyWords, type WritingVocabularyListId } from "../domain/writingVocabulary";
import { writingAnalysisCaptures, writingHighlightCaptures } from "../domain/writingVocabularySources";
import { desktop, desktopAvailable, documentsKey } from "../services/desktop";
import { writingAnalysesKey, writingSubmissionsKey } from "../services/writingBank";
import { useVocabularyDictionary } from "./useVocabularyDictionary";

export const writingCapturesKey = documentsKey("typing-captures");
export const writingHighlightsQueryKey = documentsKey(writingHighlightCollection);

const capturesQuery = { queryKey: writingCapturesKey, queryFn: () => desktop.documents<TypingCapture>("typing-captures") };
const marksQuery = { queryKey: writingHighlightsQueryKey, queryFn: () => desktop.documents<WritingHighlights>(writingHighlightCollection) };
const analysesQuery = { queryKey: writingAnalysesKey, queryFn: () => desktop.documents<WritingAnalysis>("writing-analyses") };
const submissionsQuery = { queryKey: writingSubmissionsKey, queryFn: () => desktop.documents<WritingSubmission>("writing-submissions") };

export async function readWritingVocabularyOrigins(list: WritingVocabularyListId) {
  if (list === "writing_words") {
    const marks = await marksQuery.queryFn();
    return writingHighlightCaptures(marks.map(({ value }) => value));
  }
  const [analyses, submissions] = await Promise.all([analysesQuery.queryFn(), submissionsQuery.queryFn()]);
  return writingAnalysisCaptures(analyses.map(({ value }) => value), submissions.map(({ value }) => value));
}

export function useWritingVocabulary(list: WritingVocabularyListId | undefined) {
  const enabled = Boolean(list) && desktopAvailable();
  const captures = useQuery({ ...capturesQuery, enabled });
  const marks = useQuery({ ...marksQuery, enabled: enabled && list === "writing_words" });
  const analyses = useQuery({ ...analysesQuery, enabled: enabled && list === "writing_errors" });
  const submissions = useQuery({ ...submissionsQuery, enabled: enabled && list === "writing_errors" });
  const dictionary = useVocabularyDictionary(enabled);
  const [lastRefresh, setLastRefresh] = useState<Partial<Record<WritingVocabularyListId, number>>>({});
  const words = useMemo(() => {
    if (!list) return [];
    const manual = (captures.data ?? []).map(({ value }) => value);
    const generated = list === "writing_words" ? writingHighlightCaptures((marks.data ?? []).map(({ value }) => value))
      : writingAnalysisCaptures((analyses.data ?? []).map(({ value }) => value), (submissions.data ?? []).map(({ value }) => value));
    return writingVocabularyWords([...manual, ...generated], list, dictionary.data);
  }, [list, captures.data, marks.data, analyses.data, submissions.data, dictionary.data]);
  const sources = list === "writing_words" ? [captures, marks] : [captures, analyses, submissions];
  const loading = enabled && (dictionary.isLoading || sources.some((source) => source.isFetching));
  const error = enabled ? sources.find((source) => source.error)?.error : undefined;
  async function refresh() {
    if (!enabled || !list) return;
    const results = await Promise.all(sources.map((source) => source.refetch()));
    if (results.every((result) => result.isSuccess)) setLastRefresh((value) => ({ ...value, [list]: Date.now() }));
  }
  const refreshed = list ? lastRefresh[list] ?? Math.max(...sources.map((source) => source.dataUpdatedAt)) : 0;
  return { words, loading, error, refresh, refreshedAt: refreshed ? new Date(refreshed).toISOString() : undefined };
}
