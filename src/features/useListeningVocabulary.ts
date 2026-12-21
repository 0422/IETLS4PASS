// 2026-12-01：词汇基石按需读取听力分析、高亮和 ECDICT，并维护听力真题生词词表。
// import { useQuery } from "@tanstack/react-query";
// import { useCallback, useEffect, useRef, useState } from "react";
// import { collectListeningCandidates, mergeListeningWords, readListeningVocabulary, saveListeningVocabulary } from "../domain/listeningVocabulary";
// 2026-12-19：词表与打字练习改为使用当前查询和已确认的学习状态。
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { collectListeningCandidates, listeningState, rebuildListeningWords } from "../domain/listeningVocabulary";
import { recordsKey } from "../services/desktop";
// import type { ListeningDictionary, ListeningVocabularyStore } from "../domain/listeningVocabulary";
// 2026-12-03：词典查询由听力和写作词表共享。
// import type { ListeningVocabularyStore } from "../domain/listeningVocabulary";
// 学习状态从当前工作区 settings 文档读取。
// import type { PassageHighlight } from "../domain/types";
// 2026-12-03：本地高亮可独立于 AI 报告进入词表。
import type { PassageHighlight } from "../domain/types";
// 2026-12-21：与普通词表共用进度查询，避免状态与已练次数不同步。
import type { WordProgress } from "../domain/types";
// import { vocabularyMedia } from "../services/banks";
import { useVocabularyDictionary } from "./useVocabularyDictionary";
// import { desktop, desktopAvailable, documentsKey } from "../services/desktop";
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
  /* const dictionary = useQuery({
    queryKey: ["training-ecdict"],
    queryFn: async () => {
      const response = await fetch(vocabularyMedia("ecdict.json"));
      if (!response.ok) throw new Error("本地 ECDICT 词典不可读取。");
      return ((await response.json()) as { entries: ListeningDictionary }).entries;
    },
    staleTime: Infinity,
    enabled: enabled && desktopAvailable(),
  }); */
  // 2026-12-03：读取同一份本地 ECDICT 词典。
  const dictionary = useVocabularyDictionary(enabled);
  // const [store, setStore] = useState<ListeningVocabularyStore>(readListeningVocabulary);
  // // const auto = useRef(false);
  // // 2026-12-03：放开已存在词表的自动整理，同时跳过已处理过的候选快照。
  // const auto = useRef<string>();
  // const candidates = enabled ? collectListeningCandidates(diagnosis.entries, highlights.data ?? [], dictionary.data ?? {},
  // diagnosis.listening, new Map(diagnosis.rows.map((row) => [row.id, row.title]))) : [];
  // const candidateKey = JSON.stringify(candidates);
  //
  // const refresh = useCallback(() => {
  // const now = new Date().toISOString();
  // // const candidates = collectListeningCandidates(diagnosis.entries, highlights.data ?? [], dictionary.data ?? {});
  // // const merged = candidates.length ? mergeListeningWords(store.words, candidates, now).words : store.words;
  // // 2026-12-03：刷新只合并读取到的本地数据，不派发批改或分析请求。
  // const previous = readListeningVocabulary();
  // const words = previous.words.length ? previous.words : store.words;
  // const merged = candidates.length ? mergeListeningWords(words, candidates, now).words : words;
  // const next = { words: merged, refreshedAt: now };
  // setStore(next);
  // saveListeningVocabulary(next);
  // // }, [diagnosis.entries, highlights.data, dictionary.data, store.words]);
  // }, [candidates, store.words]);
  //
  // // 2026-12-01：首次进入空词表时自动整理一次，之后由工具栏手动刷新。
  // /* useEffect(() => {
  // if (!enabled || auto.current || store.words.length || !diagnosis.entries.length
  // || highlights.isLoading || dictionary.isLoading) return;
  // auto.current = true;
  // refresh();
  // }, [enabled, diagnosis.entries.length, highlights.isLoading, dictionary.isLoading, store.words.length, refresh]); */
  // // 2026-12-03：仅等待本地标注、听力记录和词典；新标注或已存报告可各自补充词表。
  // useEffect(() => {
  // if (!enabled || !candidates.length || auto.current === candidateKey
  // || highlights.isLoading || diagnosis.recordsLoading || dictionary.isLoading) return;
  // auto.current = candidateKey;
  // refresh();
  // }, [enabled, candidates.length, candidateKey, highlights.isLoading, diagnosis.recordsLoading, dictionary.isLoading, refresh]);
  //
  // return {
  // words: store.words,
  // refreshedAt: store.refreshedAt,
  // refresh,
  // // isLoading: diagnosis.isLoading || highlights.isLoading || dictionary.isLoading,
  // // error: diagnosis.error ?? highlights.error ?? dictionary.error,
  // // 2026-12-03：报告读取失败不阻断本地生词词表。
  // isLoading: diagnosis.recordsLoading || highlights.isLoading || dictionary.isLoading,
  // error: highlights.error ?? diagnosis.recordsError ?? (store.words.length ? undefined : dictionary.error),
  // };
  // }
  // 2026-12-19：从当前工作区重新计算，来源清空时立即返回空表，不将派生内容写入本机存储。
  const cache = useQueryClient();
  const settings = useQuery({ queryKey: documentsKey("settings"), queryFn: () => desktop.documents<unknown>("settings"),
    enabled: enabled && desktopAvailable() });
  const candidates = enabled ? collectListeningCandidates(diagnosis.entries, highlights.data ?? [], dictionary.data ?? {},
    diagnosis.listening, new Map(diagnosis.rows.map((row) => [row.id, row.title]))) : [];
  const states = listeningState(settings.data);
  // 2026-12-21：状态跟随实际完成的词表练习，无需再向旧设置写入。
  // const key = JSON.stringify([candidates, states]);
  // const words = useMemo(() => rebuildListeningWords(candidates, states, new Date().toISOString()), [key]);
  const progress = useQuery({ queryKey: documentsKey("vocabulary"), queryFn: () => desktop.documents<WordProgress>("vocabulary"),
    enabled: enabled && desktopAvailable() });
  const key = JSON.stringify([candidates, states]);
  const words = useMemo(() => rebuildListeningWords(candidates, states, new Date().toISOString(), progress.data), [key, progress.data]);
  const refresh = () => Promise.all([recordsKey, documentsKey("listening-highlights"), documentsKey("settings"),
    // 2026-12-21：手动刷新也反映合并或恢复后的实际进度。
    // ["teacher-listening"]].map((queryKey) => cache.invalidateQueries({ queryKey })));
    documentsKey("vocabulary"), ["teacher-listening"]].map((queryKey) => cache.invalidateQueries({ queryKey })));
  return {
    words, states, refresh,
    refreshedAt: highlights.dataUpdatedAt || undefined,
    isLoading: diagnosis.recordsLoading || highlights.isLoading || dictionary.isLoading || settings.isLoading,
    // 2026-12-21：读取失败须提示，避免把缺失误判为零次。
    // error: settings.error ?? highlights.error ?? diagnosis.recordsError ?? (words.length ? undefined : dictionary.error),
    error: settings.error ?? progress.error ?? highlights.error ?? diagnosis.recordsError ?? (words.length ? undefined : dictionary.error),
  };
}
