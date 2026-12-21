// 2026-12-13：备忘录、做题侧栏及助手用相同的相对路径组织子目录。
import type { CourseNoteTreeEntry } from "../services/desktop";

export function courseNoteParent(path: string) {
  const separator = path.lastIndexOf("/");
  return separator < 0 ? null : path.slice(0, separator);
}

export function courseNoteFolderName(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function courseNoteAncestors(path: string | null) {
  const parents: string[] = [];
  for (let folder = path; folder; folder = courseNoteParent(folder)) parents.unshift(folder);
  return parents;
}

export function indexCourseNoteTree(folders: readonly string[], notes: readonly CourseNoteTreeEntry[]) {
  const foldersByParent = new Map<string | null, string[]>();
  for (const folder of [...folders].sort((a, b) => a.localeCompare(b, "zh-CN"))) {
    const parent = courseNoteParent(folder);
    const siblings = foldersByParent.get(parent) ?? [];
    siblings.push(folder);
    foldersByParent.set(parent, siblings);
  }
  const notesByFolder = new Map<string | null, CourseNoteTreeEntry[]>();
  for (const note of [...notes].sort((a, b) => a.title.localeCompare(b.title, "zh-CN"))) {
    const siblings = notesByFolder.get(note.folder) ?? [];
    siblings.push(note);
    notesByFolder.set(note.folder, siblings);
  }
  return { foldersByParent, notesByFolder };
}
