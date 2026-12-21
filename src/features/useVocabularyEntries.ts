// 2026-12-03：词汇浏览和打字出题共用有效词表，包含保存的编辑与即时删除状态。
import { useQuery } from "@tanstack/react-query";
import { useMemo, useSyncExternalStore } from "react";
import { listeningVocabularyWords } from "../domain/listeningVocabulary";
// import { vocabularyEntries, type VocabularyEdit, type VocabularyListId } from "../domain/vocabulary";
// 2026-12-03：静态词表和动态词表使用同一个有效词条出口。
// import { isStaticVocabularyList, vocabularyEntries, vocabularyListSources, type VocabularyEdit, type VocabularyListId } from "../domain/vocabulary";
// 2026-12-20：沿用原词条 ID 和复习进度，读取时一并归集各篇出处。
import { isStaticVocabularyList, readingVocabularyWords, vocabularyEntries, vocabularyListSources, type VocabularyEdit, type VocabularyListId } from "../domain/vocabulary";
// import type { TypingCapture } from "../domain/typing";
// import { writingVocabularyWords } from "../domain/writingVocabulary";
// 2026-12-03：写作词表统一从本机来源投影。
import { useWritingVocabulary } from "./useWritingVocabulary";
import { readWordList } from "../services/banks";
import { desktop, desktopAvailable, documentsKey } from "../services/desktop";
import { vocabularyEditsKey, vocabularyRemovals } from "../services/vocabularyRemovals";
// 2026-12-20：词表直接使用领域层的阅读词条类型。
import type { ReadingWord } from "../domain/types";
import { useListeningVocabulary } from "./useListeningVocabulary";

export const vocabularyListLabels: Record<VocabularyListId, string> = {
  ielts_core: "IELTS 核心词表", ielts_538: "538 考点词", awl: "AWL 学术词汇表", reading: "阅读生词", listening: "听力真题生词",
  // 2026-12-03：词汇中心统一提供两个写作词表名称。
  writing_words: "写作练习生词", writing_errors: "写作拼写错词",
};

// 2026-12-03：沿用写作收录的文档集合和备份格式，统一查询键。
// export const writingCapturesKey = documentsKey("typing-captures");

export function useVocabularyEntries(list: VocabularyListId, enabled = true) {
  // const words = useQuery({ queryKey: ["words", list], queryFn: () => list === "reading" || list === "listening" ? [] : readWordList(list),
  //   enabled: enabled && list !== "reading" && list !== "listening", staleTime: Infinity });
  // 2026-12-03：按来源读取，动态词表不访问静态资源目录。
  const source = vocabularyListSources[list];
  const words = useQuery({ queryKey: ["words", list], queryFn: () => isStaticVocabularyList(list) ? readWordList(list) : [],
    enabled: enabled && source === "static", staleTime: Infinity });
  const reading = useQuery({ queryKey: documentsKey("reading-words"), queryFn: () => desktop.documents<ReadingWord>("reading-words"),
    enabled: enabled && desktopAvailable() && list === "reading" });
  const listening = useListeningVocabulary(enabled && list === "listening");
  // 2026-12-03：写作词条按收录类型投影，所有消费者共享原收录查询。
  // const captures = useQuery({ queryKey: writingCapturesKey, queryFn: () => desktop.documents<TypingCapture>("typing-captures"),
  //   enabled: enabled && desktopAvailable() && source === "writing" });
  // 2026-12-03：按所选写作词表读取对应的高亮或批改数据。
  const writing = useWritingVocabulary(enabled && (list === "writing_words" || list === "writing_errors") ? list : undefined);
  // const readingWords = useMemo(() => [...new Map((reading.data ?? []).map(({ value }) => [value.word, value])).values()], [reading.data]);
  const readingWords = useMemo(() => readingVocabularyWords(reading.data ?? []), [reading.data]);
  const listeningWords = useMemo(() => listeningVocabularyWords({ words: listening.words }), [listening.words]);
  // const writingWords = useMemo(() => list === "writing_words" || list === "writing_errors" ?
  //   writingVocabularyWords((captures.data ?? []).map(({ value }) => value), list) : [], [captures.data, list]);
  const edits = useQuery({ queryKey: vocabularyEditsKey, queryFn: () => desktop.documents<VocabularyEdit>("vocabulary-edits"),
    enabled: enabled && desktopAvailable() });
  const pendingRemovals = useSyncExternalStore(vocabularyRemovals.subscribe, vocabularyRemovals.pending);
  // const savedEntries = useMemo(() => vocabularyEntries(list,
  //   list === "reading" ? readingWords : list === "listening" ? listeningWords : words.data ?? [], edits.data ?? []),
  // [list, readingWords, listeningWords, words.data, edits.data]);
  // 2026-12-03：所有来源在同一步应用编辑和删除，然后供浏览及出题使用。
  // const sourceWords = { static: words.data, reading: readingWords, listening: listeningWords, writing: writingWords }[source];
  // 2026-12-03：打字及复习统一取得合并并补足词典后的写作词条。
  const sourceWords = { static: words.data, reading: readingWords, listening: listeningWords, writing: writing.words }[source];
  const savedEntries = useMemo(() => vocabularyEntries(list, sourceWords ?? [], edits.data ?? []), [list, sourceWords, edits.data]);
  const available = useMemo(() => pendingRemovals.size
    ? savedEntries.filter(({ id }) => !pendingRemovals.has(id)) : savedEntries, [savedEntries, pendingRemovals]);
  // return { available, listening, editsReady: edits.isSuccess, editsError: edits.error, loading: enabled && (words.isLoading || reading.isLoading || edits.isLoading
  //   || (list === "listening" && listening.isLoading && !listening.words.length)),
  // error: enabled ? words.error || reading.error || listening.error || edits.error : undefined };
  // 2026-12-03：只报告当前来源的查询状态，旧词表的缓存错误不阻断其他来源。
  const loading = { static: words.isLoading, reading: reading.isLoading, listening: listening.isLoading && !listening.words.length,
    writing: writing.loading }[source];
  const error = { static: words.error, reading: reading.error, listening: listening.error, writing: writing.error }[source];
  return { available, listening, writing, editsReady: edits.isSuccess, editsError: edits.error,
    loading: enabled && (loading || edits.isLoading), error: enabled ? error || edits.error : undefined };
}
