// 2026-12-03：将已有写作收录投影为词汇中心的两个动态词表，保留原始出处。
import type { TypingCapture } from "./typing";
import { typingText } from "./typingDifference";
import { vocabularyEntries, type VocabularyEdit, type VocabularyOrigin, type VocabularyWord } from "./vocabulary";
// 2026-12-03：复用听力的单词归一化和本地词典字段。
import { normalizeWord, type ListeningDictionary } from "./listeningVocabulary";

export const writingVocabularyLists = { "writing-word": "writing_words", "writing-error": "writing_errors" } as const;
export type WritingVocabularyKind = keyof typeof writingVocabularyLists;
export type WritingVocabularyListId = (typeof writingVocabularyLists)[WritingVocabularyKind];
type Edit = { id: string; value: VocabularyEdit };
type Origin = VocabularyOrigin & { kind: WritingVocabularyKind };

export function writingVocabularyEntryId(list: WritingVocabularyListId, entryKey: string) {
  const normalized = typingText(entryKey);
  const bytes = new TextEncoder().encode(normalized);
  if (bytes.length <= 210 && !/\p{Cc}/u.test(normalized)) return `${list}:word:${normalized}`;
  // 2026-12-03：较长或含控制字符的旧收录使用固定长度标识，适配现有 SQLite 文档键限制。
  const hash = bytes.reduce((value, byte) => BigInt.asUintN(64, (value ^ BigInt(byte)) * 0x100000001b3n), 0xcbf29ce484222325n);
  return `${list}:hash:${hash.toString(16).padStart(16, "0")}`;
}

function isWritingOrigin(origin: VocabularyOrigin): origin is Origin {
  return origin.kind === "writing-word" || origin.kind === "writing-error";
}

// export function writingVocabularyWords(captures: readonly TypingCapture[], list: WritingVocabularyListId) {
// 2026-12-03：合并手动、标注和批改候选，补足词典信息并保留历史词条 ID。
export function writingVocabularyWords(captures: readonly TypingCapture[], list: WritingVocabularyListId, dictionary: ListeningDictionary = {}) {
  const words = new Map<string, VocabularyWord>();
  // 2026-12-03：使用收录时间而非随机文档 ID 决定基础内容，新增出处不会替换已有释义。
  const firstDate = (capture: TypingCapture) => capture.word.origins
    .map((origin) => origin.createdAt).filter((date): date is string => Boolean(date)).sort()[0] ?? "";
  const ordered = captures.map((capture) => ({ capture, date: firstDate(capture) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.capture.id.localeCompare(b.capture.id));
  // 2026-12-03：既有手动词条优先给自动出处提供归组键，保留旧编辑和删除记录。
  const manual = ordered.filter(({ capture }) => !capture.word.origins.every((origin) => origin.collectedBy === "highlight" || origin.collectedBy === "analysis"));
  const aliases = new Map<string, Set<string>>();
  for (const { capture } of manual) {
    if (!capture.word.origins.some((origin) => isWritingOrigin(origin) && writingVocabularyLists[origin.kind] === list)) continue;
    const normalized = normalizeWord(capture.word.target);
    const keys = aliases.get(normalized) ?? new Set<string>();
    keys.add(typingText(capture.entryKey || capture.word.target));
    aliases.set(normalized, keys);
  }
  for (const { capture } of ordered) {
    const { word } = capture;
    // const key = typingText(capture.entryKey || word.target);
    const automatic = word.origins.every((origin) => origin.collectedBy === "highlight" || origin.collectedBy === "analysis");
    const alias = aliases.get(normalizeWord(word.target));
    const key = automatic ? (alias?.size === 1 ? [...alias][0] : normalizeWord(word.target)) : typingText(capture.entryKey || word.target);
    const origins = word.origins.filter(isWritingOrigin).filter((origin) => writingVocabularyLists[origin.kind] === list);
    if (!key || !origins.length) continue;
    const id = writingVocabularyEntryId(list, key);
    const existing = words.get(id);
    words.set(id, { entryId: id, word: existing?.word || word.target, meaning: existing?.meaning || word.meaning || "",
      example: existing?.example || word.context, partOfSpeech: existing?.partOfSpeech || word.partOfSpeech,
      acceptedSpellings: [...new Set([...(existing?.acceptedSpellings ?? []), ...(word.acceptedSpellings ?? [])])],
      origins: [...(existing?.origins ?? []), ...origins],
      savedAt: origins.reduce((latest, origin) => origin.createdAt && origin.createdAt > latest ? origin.createdAt : latest,
        existing?.savedAt ?? ""),
    });
  }
  // return [...words.values()];
  // 2026-12-03：同一实际位置只计一次，旧手动出处用提交、错拼和原句匹配已核实的 AI 出处。
  const compareText = (text?: string) => text?.trim().replace(/\s+/g, " ").toLowerCase();
  return [...words.values()].map((word) => {
    const origins = word.origins ?? [];
    const seen = new Map<string, VocabularyOrigin>();
    for (const origin of origins) {
      // 2026-12-03：无法确定唯一实际位置的旧收录保留为单独出处，避免误吞同一句里的不同标记。
      const matching = !origin.occurrenceKey && origin.context ? origins.filter((other) => {
        if (!other.occurrenceKey || compareText(other.context) !== compareText(origin.context)) return false;
        if (origin.wrong) return other.collectedBy === "analysis" && origin.submissionId && other.submissionId === origin.submissionId
          && compareText(other.wrong) === compareText(origin.wrong);
        return other.collectedBy === "highlight" && other.surface === origin.surface && other.questionId === origin.questionId
          && other.bankId === origin.bankId && other.submissionId === origin.submissionId;
      }) : [];
      const unique = new Set(matching.map((match) => match.occurrenceKey));
      const key = origin.occurrenceKey || (unique.size === 1 ? matching[0].occurrenceKey : undefined)
        || JSON.stringify([origin.bankId, origin.questionId, origin.surface, origin.submissionId, compareText(origin.wrong), compareText(origin.context), origin.label]);
      const prior = seen.get(key);
      if (!prior || (prior.collectedBy === "analysis" && origin.collectedBy !== "analysis")) seen.set(key, origin);
    }
    const entry = dictionary[normalizeWord(word.word)];
    return { ...word, origins: [...seen.values()], meaning: word.meaning || entry?.t || entry?.d || "",
      phonetic: entry?.p, example: word.example || entry?.x || entry?.d };
  });
}

export function writingCaptureDestination(captures: readonly TypingCapture[], edits: readonly Edit[], kind: WritingVocabularyKind, target: string) {
  const list = writingVocabularyLists[kind];
  const key = typingText(target);
  // const canonical = writingVocabularyEntryId(list, key);
  // 2026-12-03：新收录使用统一归一化写法，已存在的 ID 优先保留。
  const normalized = normalizeWord(key) || key;
  const originalKey = writingVocabularyEntryId(list, key);
  const canonical = writingVocabularyEntryId(list, normalized);
  const words = writingVocabularyWords(captures, list);
  // 2026-12-03：恢复检测也需要读取被隐藏词条曾经编辑过的拼写。
  const display = vocabularyEntries(list, words, edits.flatMap(({ id, value }) => {
    if (value.kind === "replace") return [{ id, value }];
    return value.previousWord ? [{ id, value: { kind: "replace" as const, word: value.previousWord } }] : [];
  }));
  // const matches = display.filter((word) => typingText(word.word) === key);
  const matches = display.filter((word) => (normalizeWord(word.word) || typingText(word.word)) === normalized);
  // 2026-12-03：相同目标写法并存时追加到一个既有词条，不合并其余词条的学习历史。
  const deleted = new Set(edits.filter(({ value }) => value.kind === "remove").map(({ id }) => id));
  // const match = matches.find((word) => word.id === canonical) ?? matches.find((word) => !deleted.has(word.id)) ?? matches[0];
  const match = matches.find((word) => word.id === originalKey) ?? matches.find((word) => word.id === canonical)
    ?? matches.find((word) => !deleted.has(word.id)) ?? matches[0];
  const id = match?.id ?? (display.some((word) => word.id === originalKey) ? originalKey : canonical);
  const original = captures.find((capture) =>
    capture.word.origins.some((origin) => origin.kind === kind) &&
    writingVocabularyEntryId(list, capture.entryKey || capture.word.target) === id);
  const edit = edits.find((entry) => entry.id === id)?.value;
  // return { id, entryKey: typingText(original?.entryKey || original?.word.target || target),
  return { id, entryKey: original ? typingText(original.entryKey || original.word.target) : normalized,
    removed: edit?.kind === "remove" ? edit : undefined };
}
