// 2026-12-11：将同一人物目录下的同名音频、视频和原文合并为一项素材。
import type { ExtensiveListeningPerson } from "../services/desktop";

export interface ExtensiveMaterial {
  id: string;
  title: string;
  // 2026-12-11：同名素材仅在同一文件夹内配对。
  folder: string;
  audio?: string;
  video?: string;
  transcript?: string;
}

// 2026-12-11：素材列表从节目导出的文件名中提取主题，播放仍使用完整相对路径。
export function extensiveMaterialTitle(filename: string) {
  const [first, ...rest] = filename.split(/\s+[-–—]\s+/u);
  if (!rest.length) return filename;
  const topic = /^[^：:]+[：:]\s*(.+)$/u.exec(first)?.[1].trim();
  return topic || rest.at(-1)?.trim() || filename;
}

export function extensiveMaterials(files: ExtensiveListeningPerson["files"]) {
  const materials = new Map<string, ExtensiveMaterial>();
  for (const { path, kind } of [...files].sort((left, right) => left.path.localeCompare(right.path, "zh-CN"))) {
    // const title = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
    // 2026-12-11：将目录加入素材标识，避免不同分类的同名访谈混在一起。
    const divider = path.lastIndexOf("/");
    const folder = divider < 0 ? "" : path.slice(0, divider);
    const title = path.slice(divider + 1).replace(/\.[^.]+$/, "");
    if (!title) continue;
    // const id = title.normalize("NFC").toLowerCase();
    // const material = materials.get(id) ?? { id, title };
    const id = `${folder}/${title.normalize("NFC").toLowerCase()}`;
    const material = materials.get(id) ?? { id, title, folder };
    // 2026-12-11：若原文先被扫描到，列表标题仍采用实际播放文件的名称。
    if (kind !== "transcript" && !material.audio && !material.video) material.title = title;
    material[kind] ??= path;
    materials.set(id, material);
  }
  return [...materials.values()].filter((material) => material.audio || material.video)
    .sort((left, right) => left.title.localeCompare(right.title, "zh-CN", { numeric: true }));
}

// 2026-12-11：左侧按本机文件夹组成树，文件标题只显示主文件名。
export interface ExtensiveFolder {
  path: string;
  title: string;
  folders: ExtensiveFolder[];
  materials: ExtensiveMaterial[];
}

export function extensiveMaterialTree(person: string, paths: string[], materials: ExtensiveMaterial[]): ExtensiveFolder {
  const root: ExtensiveFolder = { path: person, title: person, folders: [], materials: [] };
  const byPath = new Map([[person, root]]);

  function folderFor(path: string) {
    if (path === person) return root;
    const prefix = `${person}/`;
    if (!path.startsWith(prefix)) return undefined;
    let folder = root;
    for (const title of path.slice(prefix.length).split("/")) {
      const current = `${folder.path}/${title}`;
      let child = byPath.get(current);
      if (!child) {
        child = { path: current, title, folders: [], materials: [] };
        folder.folders.push(child);
        byPath.set(current, child);
      }
      folder = child;
    }
    return folder;
  }

  for (const path of [...paths].sort((left, right) => left.localeCompare(right, "zh-CN", { numeric: true }))) folderFor(path);
  for (const material of materials) folderFor(material.folder)?.materials.push(material);
  return root;
}
