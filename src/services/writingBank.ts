// 2026-11-21：复用本机题库扫描与文件修订号，打开写作题库即可读取增量资料。
import { useQuery, useQueryClient } from "@tanstack/react-query";
// import { parseWritingQuestion, writingFileTask } from "../domain/writing";
// 2026-12-10：题库、总览与诊断共用按来源定位写作题目的索引。
// 2027-01-11：旧备份中的题源文件路径兼容已核验的分类迁移。
// 2026-12-17：题目讲解按题源字段保存，范文分析继续作为内置资料读取。
// 2026-12-19：目录扫描和打开讲解编辑框统一解析题源。
import { parseWritingQuestion, parseWritingSource, sameWritingSource, updateWritingExplanationDocument,
  writingFileTask, writingQuestionKey } from "../domain/writing";
// 2026-11-23：写作作答页和总览订阅同一份已提交作文。
// 2026-12-01：草稿和 AI 批改分别按题目、提交标识读取。
import type { WritingAnalysis, WritingDraft, WritingQuestion, WritingSubmission } from "../domain/writing";
// 2026-12-02：写作诊断的汇总报告按筛选范围读取。
// import type { WritingDiagnosisReport } from "../domain/writingDiagnosis";
// 2026-12-20：旧写作报告改为诊断页内只读，不再维护专用写入缓存和 Hook。

import { desktop, desktopAvailable, documentsKey, errorText } from "./desktop";
// 2026-12-20：总览共用本次目录读取，诊断和助手主动调用时仍独立获取。
import { bankFoldersQuery, folderRefreshInterval } from "./folderBanks";

export const writingCatalogKey = ["writing-catalog"] as const;
export const writingSubmissionsKey = documentsKey("writing-submissions");
export const writingDraftsKey = documentsKey("writing-drafts");
export const writingAnalysesKey = documentsKey("writing-analyses");
// 2026-12-02：写作诊断的汇总报告独立保存，切换筛选时读取对应范围的最新一份。
// export const writingDiagnosesKey = documentsKey("writing-diagnoses");


// export async function saveWritingExplanation(bankId: string, file: string, content: string) {
//   const source = await desktop.bankText(bankId, file);
//   const document = updateWritingExplanationDocument(source, content);
//   await desktop.saveWritingExplanation(bankId, file, document);
//   return content;
// }
// 2026-12-19：编辑时固定原文与 SHA-256，包含 BOM 和换行，讲解直接来自同一份题源。
export async function openWritingExplanation(bankId: string, question: WritingQuestion) {
  const source = await desktop.bankText(bankId, question.file);
  const data = parseWritingSource(source);
  if (parseWritingQuestion(data, question.file).id !== question.id) {
    throw new Error("题源中的题号已更改，请返回题库刷新后再编辑。");
  }
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const revision = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { source, revision, content: typeof data.explanation === "string" ? data.explanation : "" };
}

// 2026-12-19：保存失败或重试都使用本次编辑的版本，只有主动重载才更换基准。
export async function saveWritingExplanation(bankId: string, file: string,
  original: Awaited<ReturnType<typeof openWritingExplanation>>, content: string) {
  const document = updateWritingExplanationDocument(original.source, content);
  await desktop.saveWritingExplanation(bankId, file, document, original.revision);
  return content;
}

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
// export function useWritingDiagnoses() {
// return useQuery({
// queryKey: writingDiagnosesKey,
// queryFn: () => desktop.documents<WritingDiagnosisReport>("writing-diagnoses"),
// enabled: desktopAvailable(),
// });
// }


interface WritingFolder {
  id: string;
  revision: string;
  files: string[];
  questions: WritingQuestion[];
  problems: string[];
  // 2026-12-10：记录已解析的文件修订，目录变化时重用未修改的题目。
  fileRevisions?: Record<string, string>;
}

// 2026-12-10：有来源的记录按题库匹配，缺来源的旧记录只匹配唯一题目。
export function indexWritingQuestions(folders: readonly WritingFolder[]) {
  const questions = new Map<string, { bankId: string; question: WritingQuestion }>();
  const legacy = new Map<string, string | null>();
  for (const folder of folders) {
    for (const question of folder.questions) {
      const key = writingQuestionKey(question.task, question.id, folder.id);
      const formerKey = writingQuestionKey(question.task, question.id);
      if (questions.has(key)) continue;
      questions.set(key, { bankId: folder.id, question });
      legacy.set(formerKey, legacy.has(formerKey) ? null : key);
    }
  }
  function matchesLegacy(record: Pick<WritingSubmission, "task" | "questionId" | "file">) {
    const key = legacy.get(writingQuestionKey(record.task, record.questionId));
    // return key && (!record.file || questions.get(key)?.question.file === record.file) ? key : undefined;
    const file = key ? questions.get(key)?.question.file : undefined;
    return key && (!record.file || (file && sameWritingSource(file, record.file))) ? key : undefined;
  }
  function recordKey(record: Pick<WritingSubmission, "task" | "questionId" | "bankId" | "file">) {
    return record.bankId ? writingQuestionKey(record.task, record.questionId, record.bankId) : matchesLegacy(record);
  }
  return { questions, recordKey, matchesLegacy };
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
    // queryFn: async (): Promise<WritingFolder[]> => {
    // 2026-12-13：写作页面与助手共用题库解析。
    // queryFn: () => readWritingCatalog(cache.getQueryData<WritingFolder[]>(writingCatalogKey)),
    queryFn: () => readWritingCatalog(cache.getQueryData<WritingFolder[]>(writingCatalogKey), cache.fetchQuery(bankFoldersQuery)),
  });
}

// 2026-12-13：复用现有增量扫描，支持按需读取完整写作题库。
// export async function readWritingCatalog(cached?: WritingFolder[]): Promise<WritingFolder[]> {
// const folders = (await desktop.bankFolders()).filter((folder) => folder.kind === "writing");
export async function readWritingCatalog(cached?: WritingFolder[], directories = desktop.bankFolders()): Promise<WritingFolder[]> {
      const folders = (await directories).filter((folder) => folder.kind === "writing");
      // const previous = new Map(cache.getQueryData<WritingFolder[]>(writingCatalogKey)?.map((folder) => [folder.id, folder]));
      const previous = new Map(cached?.map((folder) => [folder.id, folder]));
      return Promise.all(folders.map(async ({ id, title }): Promise<WritingFolder> => {
        const prior = previous.get(id);
        try {
          const scan = await desktop.scanBank(id);
          if (prior && prior.revision === scan.revision) return prior;
          // const results = await Promise.all(scan.files.filter(writingFileTask).map(async (file) => {
          //   try {
          //     const data: unknown = JSON.parse((await desktop.bankText(id, file)).replace(/^\uFEFF/, ""));
          //     return { question: parseWritingQuestion(data, file) };
          //   } catch (reason) {
          //     return { problem: `${file} · ${errorText(reason)}` };
          //   }
          // }));
          // return { id, files: scan.files, revision: scan.revision, questions: results.flatMap(({ question }) => question ?? []),
          //   problems: results.flatMap(({ problem }) => problem ?? []) };
          // 2026-12-10：每批最多读取八个文件，未改动且已解析的题目直接复用。
          const previousQuestions = new Map(prior?.questions.map((question) => [question.file, question]));
          const files = scan.files.filter(writingFileTask);
          const questions: WritingQuestion[] = [];
          const problems: string[] = [];
          for (let offset = 0; offset < files.length; offset += 8) {
            const batch = await Promise.all(files.slice(offset, offset + 8).map(async (file) => {
              const previousQuestion = previousQuestions.get(file);
              if (previousQuestion && scan.fileRevisions[file] && scan.fileRevisions[file] === prior?.fileRevisions?.[file]) {
                return { question: previousQuestion };
              }
              try {
                // const data: unknown = JSON.parse((await desktop.bankText(id, file)).replace(/^\uFEFF/, ""));
                // 2026-12-19：识别重复 BOM 并在题库问题中给出具体提示。
                const data = parseWritingSource(await desktop.bankText(id, file));
                return { question: parseWritingQuestion(data, file) };
              } catch (reason) {
                return { problem: `${file} · ${errorText(reason)}` };
              }
            }));
            for (const { question, problem } of batch) {
              if (question) questions.push(question);
              if (problem) problems.push(problem);
            }
          }
          return { id, files: scan.files, revision: scan.revision, fileRevisions: scan.fileRevisions, questions, problems };
        } catch (reason) {
          return { id, revision: "", files: prior?.files ?? [], questions: prior?.questions ?? [], problems: [`${title} · ${errorText(reason)}`] };
        }
      }));
    // },
  // });
}
