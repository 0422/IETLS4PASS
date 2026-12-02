// 2026-11-21：复用本机题库扫描与文件修订号，打开写作题库即可读取增量资料。
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { parseWritingQuestion, writingFileTask } from "../domain/writing";
// 2026-11-23：写作作答页和总览订阅同一份已提交作文。
// 2026-12-01：草稿和 AI 批改分别按题目、提交标识读取。
import type { WritingAnalysis, WritingDraft, WritingQuestion, WritingSubmission } from "../domain/writing";
// 2026-12-02：写作诊断的汇总报告按筛选范围读取。
import type { WritingDiagnosisReport } from "../domain/writingDiagnosis";
import { desktop, desktopAvailable, documentsKey, errorText } from "./desktop";
import { folderRefreshInterval } from "./folderBanks";

export const writingCatalogKey = ["writing-catalog"] as const;
export const writingSubmissionsKey = documentsKey("writing-submissions");
export const writingDraftsKey = documentsKey("writing-drafts");
export const writingAnalysesKey = documentsKey("writing-analyses");
// 2026-12-02：写作诊断的汇总报告独立保存，切换筛选时读取对应范围的最新一份。
export const writingDiagnosesKey = documentsKey("writing-diagnoses");

// 2026-11-23：只有桌面端读取 SQLite 中的作文记录。
export function useWritingSubmissions() {
  return useQuery({ queryKey: writingSubmissionsKey, queryFn: () => desktop.documents<WritingSubmission>("writing-submissions"), enabled: desktopAvailable() });
}

// 2026-12-01：草稿在每次打开题目时重新读取，避免恢复过期版本。
export function useWritingDrafts() {
  return useQuery({
    queryKey: writingDraftsKey,
    queryFn: () => desktop.documents<WritingDraft>("writing-drafts"),
    enabled: desktopAvailable(),
    refetchOnMount: "always",
  });
}

// 2026-12-01：批改结果按提交标识读取，和正式提交一起进入备份。
export function useWritingAnalyses() {
  return useQuery({ queryKey: writingAnalysesKey, queryFn: () => desktop.documents<WritingAnalysis>("writing-analyses"), enabled: desktopAvailable() });
}

// 2026-12-02：写作诊断读取所有已保存的汇总报告，筛选和版本比较交给页面。
export function useWritingDiagnoses() {
  return useQuery({
    queryKey: writingDiagnosesKey,
    queryFn: () => desktop.documents<WritingDiagnosisReport>("writing-diagnoses"),
    enabled: desktopAvailable(),
  });
}

interface WritingFolder {
  id: string;
  revision: string;
  files: string[];
  questions: WritingQuestion[];
  problems: string[];
}

export function useWritingCatalog(browsing: boolean) {
  const cache = useQueryClient();
  return useQuery({
    queryKey: writingCatalogKey,
    enabled: desktopAvailable(),
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: browsing,
    refetchInterval: browsing ? folderRefreshInterval : false,
    queryFn: async (): Promise<WritingFolder[]> => {
      const folders = (await desktop.bankFolders()).filter((folder) => folder.kind === "writing");
      const previous = new Map(cache.getQueryData<WritingFolder[]>(writingCatalogKey)?.map((folder) => [folder.id, folder]));
      return Promise.all(folders.map(async ({ id, title }): Promise<WritingFolder> => {
        const prior = previous.get(id);
        try {
          const scan = await desktop.scanBank(id);
          if (prior && prior.revision === scan.revision) return prior;
          const results = await Promise.all(scan.files.filter(writingFileTask).map(async (file) => {
            try {
              const data: unknown = JSON.parse((await desktop.bankText(id, file)).replace(/^\uFEFF/, ""));
              return { question: parseWritingQuestion(data, file) };
            } catch (reason) {
              return { problem: `${file} · ${errorText(reason)}` };
            }
          }));
          return { id, files: scan.files, revision: scan.revision, questions: results.flatMap(({ question }) => question ?? []),
            problems: results.flatMap(({ problem }) => problem ?? []) };
        } catch (reason) {
          return { id, revision: "", files: prior?.files ?? [], questions: prior?.questions ?? [], problems: [`${title} · ${errorText(reason)}`] };
        }
      }));
    },
  });
}
