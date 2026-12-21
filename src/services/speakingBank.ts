// 2026-12-20：题库页按目录修订号复用传入的话题，助手每轮独立读取。
import { parseSpeakingFile, type SpeakingTopic } from "../domain/speaking";
import { desktop, errorText } from "./desktop";

export interface SpeakingFolder {
  id: string;
  revision: string;
  topics: SpeakingTopic[];
  problems: string[];
}

// 2026-12-13：将口语题库的读取与页面订阅分开，允许助手按需调用。
// export async function readSpeakingCatalog(cached?: SpeakingFolder[]) {
// const folders = (await desktop.bankFolders()).filter((folder) => folder.kind === "speaking");
// 2026-12-20：允许题库页复用本次目录读取，助手仍按请求独立获取。
export async function readSpeakingCatalog(cached?: SpeakingFolder[], directories = desktop.bankFolders()) {
  const folders = (await directories).filter((folder) => folder.kind === "speaking");
  // const previous = new Map<string, SpeakingFolder>(cache.getQueryData<SpeakingFolder[]>(speakingCatalogKey)?.map((folder) => [folder.id, folder]));
  const previous = new Map<string, SpeakingFolder>(cached?.map((folder) => [folder.id, folder]));
  return Promise.all(folders.map(async ({ id, title }): Promise<SpeakingFolder> => {
    const prior = previous.get(id);
    try {
      const scan = await desktop.scanBank(id);
      if (prior && prior.revision === scan.revision) return prior;
      const topics: SpeakingTopic[] = [];
      const problems: string[] = [];
      for (const file of scan.files.filter((name) => /\.json$/i.test(name))) {
        try {
          const json: unknown = JSON.parse((await desktop.bankText(id, file)).replace(/^\uFEFF/, ""));
          topics.push(...parseSpeakingFile(json));
        } catch (reason) { problems.push(`${file} · ${errorText(reason)}`); }
      }
      return { id, revision: scan.revision, topics, problems };
    } catch (reason) {
      return { id, revision: "", topics: prior?.topics ?? [], problems: [`${title} · ${errorText(reason)}`] };
    }
  }));
}
