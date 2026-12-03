// 2026-11-20：本机词条编辑沿用原来的复习标识，删除状态和内容编辑用同一条记录保存。
import type { ListeningVocabularyMeta } from "./listeningVocabulary";
import type { Word } from "./types";

// 2026-11-20：单独保存考点词的资料元数据，编辑普通词条字段时继续显示原详解。
// 2026-11-20：为 AWL 学术词汇表保留独立的编辑和复习标识。
// 2026-12-01：听力真题生词作为词汇基石的可选词表。
// export const vocabularyListIds = ["ielts_core", "ielts_538", "awl", "reading", "listening"] as const;
// 2026-12-03：用来源登记词表，动态来源与静态文件共用浏览、编辑和练习入口。
export const vocabularyListSources = {
  ielts_core: "static", ielts_538: "static", awl: "static", reading: "reading", listening: "listening",
  writing_words: "writing", writing_errors: "writing",
} as const;
export const vocabularyListIds = Object.keys(vocabularyListSources) as (keyof typeof vocabularyListSources)[];
export type VocabularyListId = (typeof vocabularyListIds)[number];
export type StaticVocabularyListId = { [List in VocabularyListId]: typeof vocabularyListSources[List] extends "static" ? List : never }[VocabularyListId];

// 2026-12-03：词汇中心持有收录出处定义，打字题目仍可保存同格式快照。
export interface VocabularyOrigin {
  kind: "writing-word" | "writing-error" | "vocabulary" | "listening-error";
  label: string;
  createdAt?: string;
  questionId?: string;
  bankId?: string;
  file?: string;
  task?: string;
  submissionId?: string;
  surface?: "question" | "example" | "analysis" | "submission";
  context?: string;
  wrong?: string;
  listId?: string;
  entryId?: string;
  // 2026-12-03：标注、手动收录与批改使用原文位置去重。
  occurrenceKey?: string;
  collectedBy?: "highlight" | "analysis" | "manual";
}
export const writingVocabularySurfaceLabels: Record<NonNullable<VocabularyOrigin["surface"]>, string> = {
  question: "题目", example: "范文", analysis: "解析", submission: "已提交作文",
};

export function isStaticVocabularyList(list: VocabularyListId): list is StaticVocabularyListId {
  return vocabularyListSources[list] === "static";
}
interface VocabularyStudyFields {
  category: 1 | 2 | 3;
  rank?: number;
  substitutions?: string;
  relatedWords?: string[];
}

interface VocabularyStudyNote {
  number: number;
  word: string;
  file: string;
  page: number;
  text: string;
}

// 2026-11-20：保留 AWL 词族成员、最常用词形和来源页。
interface VocabularyWordFamily {
  sublist: number;
  commonForm: string;
  variants: string[];
  source: { file: string; page: number };
}

export type VocabularyWord = Word & {
  title?: string;
  // 2026-12-03：动态写作词条具有独立于显示拼写的标识及多个原始出处。
  entryId?: string;
  origins?: VocabularyOrigin[];
  // 2026-12-03：打字出题按已有收录日期排序，静态词表没有日期时保留原顺序。
  savedAt?: string;
  // 2026-12-01：听力真题生词保留提取来源和练习信息。
  listening?: ListeningVocabularyMeta;
  study?: VocabularyStudyFields & { notes: VocabularyStudyNote[] };
  wordFamily?: VocabularyWordFamily;
};
export type VocabularyEntry = VocabularyWord & { id: string };
// export type VocabularyEdit = { kind: "replace"; word: Word } | { kind: "remove" };
// 2026-12-03：主动恢复写作词条时取回删除前的编辑内容。
export type VocabularyEdit = { kind: "replace"; word: Word } | { kind: "remove"; previousWord?: Word };

// 2026-11-20：同一份详解只随词表打包一次，主词与对应的替换词共享引用。
export interface VocabularyPdfList {
  words: (Word & { study: VocabularyStudyFields & { noteIds: number[] } })[];
  notes: Record<number, VocabularyStudyNote | undefined>;
}

export function vocabularyPdfWords(data: VocabularyPdfList): VocabularyWord[] {
  return data.words.map(({ study, ...word }) => {
    const { noteIds, ...fields } = study;
    return { ...word, study: { ...fields, notes: noteIds.flatMap((id) => data.notes[id] ?? []) } };
  });
}

export function vocabularyEntries(
  list: VocabularyListId,
  words: readonly VocabularyWord[],
  edits: readonly { id: string; value: VocabularyEdit }[],
) {
  const changes = new Map(edits.map(({ id, value }) => [id, value]));
  const entries = new Map<string, VocabularyEntry>();
  for (const word of words) {
    // const id = `${list}:${word.word}`;
    // 2026-12-03：写作词表按归组标识保存编辑、删除状态和学习进度。
    const id = word.entryId ?? `${list}:${word.word}`;
    if (entries.has(id)) continue;
    const edited = changes.get(id);
    if (edited?.kind === "remove") continue;
    const display = edited?.kind === "replace" ? edited.word : word;
    // 2026-11-20：保留原资料的分类和详解，复习和编辑继续使用同一词条标识。
    // 2026-11-20：改拼写或释义后仍显示原词族资料。
    // 2026-12-01：听力真题生词的来源和练习信息随词条保留。
    // entries.set(id, { ...display, id, title: word.title, listening: word.listening, study: word.study, wordFamily: word.wordFamily });
    // 2026-12-03：保留词条随附词性，拼写未改时继承已有合法变体。
    entries.set(id, { ...display, id, title: word.title, savedAt: word.savedAt, listening: word.listening, study: word.study, wordFamily: word.wordFamily,
      origins: word.origins,
      partOfSpeech: display.partOfSpeech ?? word.partOfSpeech,
      acceptedSpellings: display.acceptedSpellings ?? (display.word === word.word ? word.acceptedSpellings : undefined) });
  }
  return [...entries.values()];
}
