// 2026-12-10：关窗、备份和重置统一等待编辑器的最新草稿与离页后仍在进行的写入。
// const editors = new Set<() => Promise<unknown>>();
// 2026-12-19：侧栏笔记有延迟写入，换页前也需等待。手动草稿只登记，不随备份自动保存。
const editors = new Map<() => Promise<unknown>, boolean>();
const pending = new Set<Promise<unknown>>();
// 2026-12-19：仅撤销真题查询授权，窗口位置、大小等独立偏好保留。
export const practiceGrantKey = "ietls4pass-assistant-practice-grants";
export function practiceModelKey(generation: string, { id, baseUrl, model }: { id: number; baseUrl: string; model: string }) {
  // return JSON.stringify([generation, id, baseUrl, model]);
  // 2026-12-20：新增阅读反馈摘要和进行中口语反馈，旧授权不得静默扩大发送范围。
  return JSON.stringify([generation, id, baseUrl, model, "practice-reports-v2"]);
}
export interface WorkspaceDraft {
  label: string;
  save?: () => Promise<unknown>;
}
const drafts = new Set<WorkspaceDraft>();

export function registerWorkspaceDraft(draft: WorkspaceDraft) {
  drafts.add(draft);
  return () => { drafts.delete(draft); };
}

export function workspaceDrafts() {
  return [...drafts];
}

export function hasWorkspaceChanges() {
  return drafts.size > 0 || pending.size > 0 || [...editors.values()].some(Boolean);
}

// export function registerWorkspaceWriter(save: () => Promise<unknown>) {
//   editors.add(save);
export function registerWorkspaceWriter(save: () => Promise<unknown>, waitOnNavigation = false) {
  editors.set(save, waitOnNavigation);
  return () => { editors.delete(save); };
}

export function trackWorkspaceWrite<T>(write: Promise<T>): Promise<T> {
  pending.add(write);
  const settled = () => { pending.delete(write); };
  void write.then(settled, settled);
  return write;
}

export async function flushWorkspaceWrites() {
  const current = [...pending];
  // const editorsSaving = [...editors].map((save) => save());
  // 2026-12-19：只触发已有自动保存回调，不把手动稿或网络请求纳入此处。
  const editorsSaving = [...editors.keys()].map((save) => save());
  await Promise.all([...current, ...editorsSaving]);
  while (pending.size) await Promise.all([...pending]);
}
