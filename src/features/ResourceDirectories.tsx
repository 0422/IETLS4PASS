// 2026-11-23：系统页显示每类资源的有效目录，允许单独替换或恢复默认。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderOpen } from "lucide-react";
import { useState } from "react";
import { desktop, desktopAvailable, documentsKey, errorText } from "../services/desktop";
import type { ResourceDirectory, ResourceDirectoryKind } from "../services/desktop";
import { importFolder } from "../services/folderBanks";
import { notifyKokoroDirectoryChanged } from "../services/resourceDirectories";

const directoriesKey = ["resource-directories"] as const;
const labels: Record<ResourceDirectoryKind, string> = {
  // 2026-11-28：资源目录名称与真题练习下的阅读题库一致。
  reading: "阅读题库",
  listening: "听力真题",
  speaking: "口语真题",
  writing: "写作真题",
  vocabulary: "词表与查词",
  // 2026-12-01：9988 答案词的词表、音频与章节清单同目录管理。
  "answer-words": "9988答案词",
  notes: "课程技巧",
  prompts: "Prompt 文档",
  kokoro: "Kokoro 模型",
};
const affectedQueries: Record<ResourceDirectoryKind, readonly (readonly string[])[]> = {
  reading: [["reading-index"], ["reading-asset", "main"]],
  listening: [["bank-folders"], ["local-bank-sync", "listening"], documentsKey("listening"), ["listening-asset"]],
  speaking: [["bank-folders"], ["speaking-catalog"]],
  writing: [["bank-folders"], ["writing-catalog"]],
  vocabulary: [["words"], ["reading-ecdict"]],
  "answer-words": [["answer-words-chapters"], ["answer-words-index"], ["answer-words-item"]],
  notes: [["course-notes"], ["course-note"]],
  prompts: [["prompt-documents"], ["prompt-document"]],
  kokoro: [],
};

export function ResourceDirectories() {
  const cache = useQueryClient();
  const enabled = desktopAvailable();
  const directories = useQuery({ queryKey: directoriesKey, queryFn: desktop.resourceDirectories, enabled });
  const change = useMutation({
    mutationFn: ({ kind, reset }: { kind: ResourceDirectoryKind; reset: boolean }) =>
      reset ? desktop.resetResourceDirectory(kind) : desktop.chooseResourceDirectory(kind),
    onSuccess: async (directory) => {
      if (!directory) return;
      cache.setQueryData<ResourceDirectory[]>(directoriesKey, (current) => current?.map((item) => item.kind === directory.kind ? directory : item));
      if (directory.kind === "kokoro") notifyKokoroDirectoryChanged();
      try {
        // 2026-11-23：在返回听力详情前重建索引，使原题号的续做链接仍能解析。
        if (directory.kind === "listening") {
          const folders = (await desktop.bankFolders()).filter(({ kind }) => kind === "listening");
          for (const folder of folders) await importFolder(folder, undefined, true);
        }
      } finally {
        await Promise.all(affectedQueries[directory.kind].map((queryKey) => cache.resetQueries({ queryKey })));
      }
    },
  });
  const error = errorText(change.error || directories.error || "");
  // 2026-12-01：左侧只显示一个目录选择，右侧复用同一行地址和操作。
  const [selectedKind, setSelectedKind] = useState<ResourceDirectoryKind>();
  const selected = directories.data?.find((item) => item.kind === selectedKind) ?? directories.data?.[0];
  return <section className="card settings-card resource-directories">
    <h2>资源目录</h2>
    {!enabled && <p className="muted">请在桌面应用中管理资源目录。</p>}
    {directories.isLoading && <p role="status">正在读取资源目录…</p>}
    {error && <p className="notice danger" role="alert">{error}</p>}
    {selected && <div className="resource-directory-control">
      <select className="resource-directory-select" aria-label="资源目录类型" value={selected.kind}
        onChange={(event) => setSelectedKind(event.currentTarget.value as ResourceDirectoryKind)}>
        {directories.data?.map((item) => <option key={item.kind} value={item.kind}>{labels[item.kind]}</option>)}
      </select>
      <div className="resource-directory-detail">
        <div className="resource-directory-path" title={selected.path}>{selected.path}</div>
        {!selected.available && <div className="muted resource-directory-note">{selected.bundled ? "当前使用内置资源" : "目录尚不可用"}</div>}
        {selected.overridden && <div className="muted resource-directory-note" title={selected.defaultPath}>默认 {selected.defaultPath}</div>}
      </div>
      <div className="table-actions resource-directory-actions" role="group" aria-label={`${labels[selected.kind]}操作`}>
        <button type="button" className="button secondary" disabled={change.isPending}
          onClick={() => change.mutate({ kind: selected.kind, reset: false })}><FolderOpen size={16} aria-hidden="true" />更改目录</button>
        <button type="button" className="text-button" disabled={change.isPending || !selected.overridden}
          onClick={() => change.mutate({ kind: selected.kind, reset: true })}>恢复默认</button>
      </div>
    </div>}
  </section>;
}
