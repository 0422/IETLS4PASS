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

// 2026-12-26：节目简介中常有主持人介绍，须与标题里的提问和人物身份区分。
const interviewIntro = /\b(?:(?:speaks?|talks?) (?:to|with|about)|\S+ (?:interviews|asks|introduces)|looks? back (?:at|on))\b/iu;
const interviewQuestion = /^(?:what|why|how|where|when|who|whose|which|is|are|was|were|do|does|did|can|could|will|would|should|has|have|must)\b/iu;
const interviewRole = /^(?:former\b|(?:\S+ )?(?:ambassador|chair|director|economist|minister|president|secretary|writer)(?: (?:of|for|to)\b|,|$))/iu;

// 2026-12-26：只有人物和采访介绍时才省去逗号分隔的职务，保留独立主题中的逗号。
function shortInterviewTitle(subject: string, description: string) {
  const [first, second] = subject.split(/,\s*/u);
  if (first && second) {
    if (interviewRole.test(first)) return second;
    if (/^\p{Lu}\S*(?:\s+\p{Lu}\S*){1,3}$/u.test(first) || interviewRole.test(second)) return first;
  }
  // 2026-12-26：长职务与人名没有分隔符时，只在简介也提到同一姓名时省略职务。
  const name = /(?:\S+\s+){2}(\p{Lu}[\p{L}.’'-]* \p{Lu}[\p{L}.’'-]*)(?: MP| MEP)?$/u.exec(subject)?.[1];
  return name && description.includes(name) ? name : subject;
}

// 2026-12-11：素材列表从节目导出的文件名中提取主题，播放仍使用完整相对路径。
export function extensiveMaterialTitle(filename: string) {
  // const [first, ...rest] = filename.split(/\s+[-–—]\s+/u);
  // if (!rest.length) return filename;
  // const topic = /^[^：:]+[：:]\s*(.+)$/u.exec(first)?.[1].trim();
  // return topic || rest.at(-1)?.trim() || filename;
  // 2026-12-26：只简化列表文字，去掉重名节目附带的扩展名和 BBC 编号，保留词内连字符。
  const title = filename.trim().replace(/\.(?:mp3|m4a|wav|aac|ogg|flac|mp4|webm)$/iu, "")
    .replace(/\s+\[[bpw]\d[a-z0-9]{6}\]$/iu, "");
  // 2026-12-26：保留原分隔符，主题内部的破折号及其后续文字要一起显示。
  const tokens = title.split(/(\s+[-–—]\s+)/u);
  const parts = tokens.filter((_, index) => index % 2 === 0);
  const topic = /^(?!\d{1,2}[:：]\d{2}\b)[^：:]+[：:]\s*(\S.*)$/u.exec(parts[0])?.[1];
  if (topic) {
    const continues = parts.length > 2 && /^\p{Ll}/u.test(parts[1]) && !interviewIntro.test(parts[1]);
    return continues ? topic + tokens[1] + parts[1] : topic;
  }
  if (parts.length === 1) return title || filename;

  // 2026-12-26：先排除采访介绍，再定位问题，兼容“人物 - 主题 - 介绍”和“身份 - 人物 - 主题”。
  const intro = parts.findIndex((part, index) => index > 0 && !interviewQuestion.test(part) && interviewIntro.test(part));
  const headings = intro > 0 ? parts.slice(0, intro) : parts;
  const question = headings.findIndex((part) => interviewQuestion.test(part) && !/^(?:Can|Will) \p{Lu}\S*$/u.test(part));
  if (question === 0) return headings[0];
  if (question > 0) {
    const tail = headings.slice(question + 1);
    if (tail.length && tail.every((part) => /^\p{Ll}/u.test(part))) {
      return tokens.slice(2 * question, 2 * headings.length - 1).join("");
    }
    return headings[question];
  }
  // 2026-12-26：独立主题优先于简介。若提问跟在一段人物介绍后面，仅保留问题本身。
  const last = headings.at(-1) || title || filename;
  if (intro > 1 && !interviewRole.test(last)) return last;
  const description = intro > 0 ? parts[intro] : last;
  const followUp = description.split(/[.!?]\s+/u).slice(1).find((part) => interviewQuestion.test(part));
  if (followUp) return followUp;
  const asked = /\basks?\s+[^,]+,\s*(.+)$/iu.exec(description)?.[1];
  if (asked && interviewQuestion.test(asked)) return asked;
  return intro > 0 ? shortInterviewTitle(headings[0], description) : last;
}

export function extensiveMaterials(files: ExtensiveListeningPerson["files"]) {
// 2026-12-21：保留原合并逻辑。规范化名称不再作为文件身份，同主名的多音轨必须都能打开。
//   const materials = new Map<string, ExtensiveMaterial>();
//   for (const { path, kind } of [...files].sort((left, right) => left.path.localeCompare(right.path, "zh-CN"))) {
//     // const title = path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");
//     // 2026-12-11：将目录加入素材标识，避免不同分类的同名访谈混在一起。
//     const divider = path.lastIndexOf("/");
//     const folder = divider < 0 ? "" : path.slice(0, divider);
//     const title = path.slice(divider + 1).replace(/\.[^.]+$/, "");
//     if (!title) continue;
//     // const id = title.normalize("NFC").toLowerCase();
//     // const material = materials.get(id) ?? { id, title };
//     const id = `${folder}/${title.normalize("NFC").toLowerCase()}`;
//     const material = materials.get(id) ?? { id, title, folder };
//     // 2026-12-11：若原文先被扫描到，列表标题仍采用实际播放文件的名称。
//     if (kind !== "transcript" && !material.audio && !material.video) material.title = title;
//     material[kind] ??= path;
//     materials.set(id, material);
//   }
//   return [...materials.values()].filter((material) => material.audio || material.video)
//     .sort((left, right) => left.title.localeCompare(right.title, "zh-CN", { numeric: true }));
// }
  // 2026-12-21：显示标题与选中键分离。只合并同目录唯一的同主名音视频，具体原文交给 Rust 对当前音频核验。
  const groups = new Map<string, { folder: string; title: string; audio: string[]; video: string[]; transcript: string[] }>();
  for (const { path, kind } of files) {
    const divider = path.lastIndexOf("/");
    const folder = path.slice(0, divider);
    const title = path.slice(divider + 1).replace(/\.[^.]+$/, "");
    if (divider < 0 || !title) continue;
    const key = folder + "/" + title;
    const group = groups.get(key) ?? { folder, title, audio: [], video: [], transcript: [] };
    group[kind].push(path);
    groups.set(key, group);
  }
  const result: ExtensiveMaterial[] = [];
  for (const { folder, title, audio, video, transcript } of groups.values()) {
    if (!audio.length && !video.length) continue;
    if (audio.length <= 1 && video.length <= 1) {
      result.push({ id: audio[0] ?? video[0], folder, title, audio: audio[0], video: video[0],
        transcript: transcript.length === 1 ? transcript[0] : undefined });
    } else {
      for (const path of audio) result.push({ id: path, folder, title: path.slice(folder.length + 1), audio: path });
      for (const path of video) result.push({ id: path, folder, title: path.slice(folder.length + 1), video: path });
    }
  }
  return result.sort((a, b) => a.title.localeCompare(b.title, "zh-CN", { numeric: true }) || a.id.localeCompare(b.id));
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
