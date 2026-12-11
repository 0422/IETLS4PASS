// 2026-12-10：关窗、备份和重置统一等待编辑器的最新草稿与离页后仍在进行的写入。
const editors = new Set<() => Promise<unknown>>();
const pending = new Set<Promise<unknown>>();

export function registerWorkspaceWriter(save: () => Promise<unknown>) {
  editors.add(save);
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
  const editorsSaving = [...editors].map((save) => save());
  await Promise.all([...current, ...editorsSaving]);
  while (pending.size) await Promise.all([...pending]);
}
