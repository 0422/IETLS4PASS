// 2026-12-01：页面只按资源类型和相对文件取用数据，桌面端集中解析实际目录。
import { convertFileSrc } from "@tauri-apps/api/core";
import { desktopAvailable } from "./desktop";

// 2026-12-01：9988 答案词与阅读、词汇共用 data 目录下的资源配置。
// export type StudyResourceKind = "reading" | "vocabulary" | "answer-words" | "kokoro";
// 2026-12-11：泛听使用现有本机资源协议，切换目录后刷新人物、素材和原文。
// export type StudyResourceKind = "reading" | "vocabulary" | "answer-words" | "kokoro" | "extensive-listening";
// 2027-01-11：听力真题独立音轨由已有本机协议加载。
export type StudyResourceKind = "reading" | "vocabulary" | "answer-words" | "kokoro" | "extensive-listening" | "listening-audio";
export const extensiveListeningKey = ["extensive-listening"] as const;
export const listeningAudioKey = ["listening-audio"] as const;

export function resourceBase(kind: StudyResourceKind) {
  if (desktopAvailable()) return `${convertFileSrc(kind, "study-data")}/`;
  return kind === "kokoro"
    ? `${import.meta.env.BASE_URL}tts/kokoro/`
    : `${import.meta.env.BASE_URL}data/${kind}/`;
}

// export function resourceFile(kind: "reading" | "vocabulary" | "answer-words", relative: string) {
// 2026-12-11：泛听文件名沿用按路径段编码的本机资源地址。
export function resourceFile(kind: Exclude<StudyResourceKind, "kokoro">, relative: string) {
  return resourceBase(kind) + relative.split("/").map(encodeURIComponent).join("/");
}

// 2026-12-20：首次启动可以没有阅读、9988 清单。只把 404 视为未提供，保留读取及格式错误。
export async function optionalResourceIndex<T>(url: string): Promise<T | null> {
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`无法读取资料清单（${response.status}）。`);
  try {
    const data = await response.json();
    if (data === null) throw new SyntaxError();
    return data;
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("资料清单不是有效的 JSON，请检查资源目录中的文件。");
    throw error;
  }
}

// 2026-11-23：切换模型目录时重新加载推理线程和音色缓存。
let modelDirectoryVersion = 0;
export const kokoroDirectoryVersion = () => modelDirectoryVersion;
export function notifyKokoroDirectoryChanged() {
  modelDirectoryVersion += 1;
}
