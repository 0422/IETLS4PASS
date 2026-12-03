// 2026-12-03：听力和写作词表共享本地 ECDICT 查询。
import { useQuery } from "@tanstack/react-query";
import type { ListeningDictionary } from "../domain/listeningVocabulary";
import { vocabularyMedia } from "../services/banks";
import { desktopAvailable } from "../services/desktop";

export function useVocabularyDictionary(enabled: boolean) {
  return useQuery({ queryKey: ["training-ecdict"], queryFn: async () => {
    const response = await fetch(vocabularyMedia("ecdict.json"));
    if (!response.ok) throw new Error("本地 ECDICT 词典不可读取。");
    return ((await response.json()) as { entries: ListeningDictionary }).entries;
  }, enabled: enabled && desktopAvailable(), staleTime: Infinity });
}
