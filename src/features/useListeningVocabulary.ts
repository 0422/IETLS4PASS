// 2026-12-01：词汇基石按需读取听力分析、高亮和 ECDICT，并维护听力真题生词词表。
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { collectListeningCandidates, mergeListeningWords, readListeningVocabulary, saveListeningVocabulary } from "../domain/listeningVocabulary";
import type { ListeningDictionary, ListeningVocabularyStore } from "../domain/listeningVocabulary";
import type { PassageHighlight } from "../domain/types";
import { vocabularyMedia } from "../services/banks";
import { desktop, desktopAvailable, documentsKey } from "../services/desktop";
import { useFolderBankSync } from "../services/folderBanks";
import { useListeningDiagnosis } from "./aiTeacher/useListeningDiagnosis";

export function useListeningVocabulary(enabled: boolean) {
  // 2026-12-01：和原专项训练一致，词表打开时同步本机听力目录，刷新后能匹配最新题源。
  useFolderBankSync("listening", enabled);
  const diagnosis = useListeningDiagnosis(enabled);
  const highlights = useQuery({ queryKey: documentsKey("listening-highlights"),
    queryFn: () => desktop.documents<PassageHighlight[]>("listening-highlights"),
    enabled: enabled && desktopAvailable() });
  const dictionary = useQuery({
    queryKey: ["training-ecdict"],
    queryFn: async () => {
      const response = await fetch(vocabularyMedia("ecdict.json"));
      if (!response.ok) throw new Error("本地 ECDICT 词典不可读取。");
      return ((await response.json()) as { entries: ListeningDictionary }).entries;
    },
    staleTime: Infinity,
    enabled: enabled && desktopAvailable(),
  });
  const [store, setStore] = useState<ListeningVocabularyStore>(readListeningVocabulary);
  const auto = useRef(false);

  const refresh = useCallback(() => {
    const now = new Date().toISOString();
    const candidates = collectListeningCandidates(diagnosis.entries, highlights.data ?? [], dictionary.data ?? {});
    const merged = candidates.length ? mergeListeningWords(store.words, candidates, now).words : store.words;
    const next = { words: merged, refreshedAt: now };
    setStore(next);
    saveListeningVocabulary(next);
  }, [diagnosis.entries, highlights.data, dictionary.data, store.words]);

  // 2026-12-01：首次进入空词表时自动整理一次，之后由工具栏手动刷新。
  useEffect(() => {
    if (!enabled || auto.current || store.words.length || !diagnosis.entries.length
      || highlights.isLoading || dictionary.isLoading) return;
    auto.current = true;
    refresh();
  }, [enabled, diagnosis.entries.length, highlights.isLoading, dictionary.isLoading, store.words.length, refresh]);

  return {
    words: store.words,
    refreshedAt: store.refreshedAt,
    refresh,
    isLoading: diagnosis.isLoading || highlights.isLoading || dictionary.isLoading,
    error: diagnosis.error ?? highlights.error ?? dictionary.error,
  };
}
