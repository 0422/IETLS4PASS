// 2026-12-01：读取 9988 答案词的目录、章节清单和单个单元/专项，音频与听写共用同一资料目录。
import { useQuery } from "@tanstack/react-query";
import { desktopAvailable } from "../../services/desktop";
// import { resourceFile } from "../../services/resourceDirectories";
// 2026-12-20：区分可缺省的答案词清单与练习中必须存在的单元文件。
import { optionalResourceIndex, resourceFile } from "../../services/resourceDirectories";

export interface AnswerWordEntry {
  code: string;
  name: string;
  count: number | null;
  file: string;
  unitNumber?: number;
  blockNumber?: number;
  categoryNumber?: number;
}

export interface AnswerWordIndex {
  format: string;
  generatedAt: string;
  config: { normalInterval: number; slowInterval: number; checkDuration: number; randomable: boolean; language: string };
  units: AnswerWordEntry[];
  categories: AnswerWordEntry[];
}

export interface AnswerWordWord {
  number: number;
  text: string;
  accepted?: string[];
  wordId: string;
  audio: string;
  extraSeconds: number;
  tags: string[];
  currency: number;
}

export interface AnswerWordItem {
  format: string;
  kind: "unit" | "category";
  code: string;
  name: string;
  playbackSpeed: string;
  randomable: boolean;
  interval: number;
  total?: number;
  hasBeginning?: boolean;
  fetchedAt: string;
  words: AnswerWordWord[];
}

export interface AnswerWordTrack {
  chapter: string;
  name: string;
  file: string;
}

export interface AnswerWordChapters {
  format: string;
  tracks: AnswerWordTrack[];
}

// 2026-12-02：总览用去重词数做分母，由 fetch-9988.mjs 的 summary 生成。
export interface AnswerWordSummary {
  format: string;
  generatedAt: string;
  units: { files: number; words: number };
  categories: { files: number; words: number };
}

export const answerWordChaptersKey = ["answer-words-chapters"] as const;
export const answerWordIndexKey = ["answer-words-index"] as const;
export const answerWordSummaryKey = ["answer-words-summary"] as const;
export const answerWordItemKey = (kind: string, code: string) => ["answer-words-item", kind, code] as const;

// 目录或文件缺失时页面显示空态，而不是报错。
export const ANSWER_WORDS_MISSING = "尚未导入 9988 答案词资料。";
// export const ANSWER_WORDS_HINT = "把资料放到 data/answer-words，或用 resource/9988听力答案词/scripts/fetch-9988.mjs 导入。";
// 2027-01-11：题目清单和音轨可以分别放到设置页给出的默认位置，或各自绑定。
export const ANSWER_WORDS_HINT = "请在设置 → 资源目录配置 9988 答案词资料。音频可单独配置。";
export const ANSWER_WORD_AUDIO_ERROR = "无法播放这段音频。请检查设置中的 9988 答案词音频目录。";

async function json<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (response.status === 404) throw new Error(ANSWER_WORDS_MISSING);
  if (!response.ok) throw new Error(`无法读取 9988 答案词资料（${response.status}）。`);
  return response.json() as Promise<T>;
}

export function useAnswerWordIndex() {
  return useQuery({
    queryKey: answerWordIndexKey,
    // queryFn: () => json<AnswerWordIndex>(resourceFile("answer-words", "index.json")),
    // 2026-12-20：无资料时允许保留本机记录，损坏的清单仍报告错误。
    queryFn: async () => {
      const index = await optionalResourceIndex<AnswerWordIndex>(resourceFile("answer-words", "index.json"));
      if (index !== null && (!Array.isArray(index.units) || !Array.isArray(index.categories))) {
        throw new Error("9988 答案词索引缺少单元或专项列表。");
      }
      return index;
    },
    staleTime: Infinity,
    enabled: desktopAvailable(),
  });
}

export function useAnswerWordChapters() {
  return useQuery({
    queryKey: answerWordChaptersKey,
    queryFn: () => json<AnswerWordChapters>(resourceFile("answer-words", "chapters.json")),
    staleTime: Infinity,
    enabled: desktopAvailable(),
  });
}

export function useAnswerWordSummary() {
  return useQuery({
    queryKey: answerWordSummaryKey,
    // queryFn: () => json<AnswerWordSummary>(resourceFile("answer-words", "summary.json")),
    // 2026-12-20：缺少汇总时仅词数分母未知，不能将损坏的汇总当成空数据。
    queryFn: async () => {
      const summary = await optionalResourceIndex<AnswerWordSummary>(resourceFile("answer-words", "summary.json"));
      if (summary !== null && (!Number.isFinite(summary.units?.words) || !Number.isFinite(summary.categories?.words))) {
        throw new Error("9988 答案词汇总缺少单元或专项词数。");
      }
      return summary;
    },
    staleTime: Infinity,
    enabled: desktopAvailable(),
  });
}

export function useAnswerWordItem(kind: "unit" | "category", code: string) {
  return useQuery({
    queryKey: answerWordItemKey(kind, code),
    queryFn: () => json<AnswerWordItem>(resourceFile("answer-words", `${kind === "unit" ? "units" : "categories"}/${code}.json`)),
    staleTime: Infinity,
    enabled: desktopAvailable() && Boolean(code),
  });
}
