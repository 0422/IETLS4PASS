// 2027-01-11：词汇、笔记与助手共用列表菜单位置和键盘行为。
// import { FilePlus2, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
// 2026-12-13：备忘录文件夹菜单增加独立的新建子文件夹操作。
import { FilePlus2, FolderPlus, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import type { MouseEvent } from "react";

export function placeListMenu(menu: HTMLDetailsElement, listSelector: string) {
  if (!menu.open) {
    delete menu.dataset.placement;
    return;
  }
  // 2026-11-21：按当前列表滚动容器判断浮层方向。
  const list = menu.closest(listSelector)?.getBoundingClientRect();
  const anchor = menu.getBoundingClientRect();
  const panel = menu.querySelector<HTMLElement>(".vocabulary-word-menu-pop");
  if (!list || !panel) return;
  const roomBelow = Math.min(list.bottom, window.innerHeight) - anchor.bottom;
  const roomAbove = anchor.top - Math.max(list.top, 0);
  menu.dataset.placement = roomBelow < panel.offsetHeight + 4 && roomAbove > roomBelow ? "above" : "below";
}

// 2027-01-11：不同页面提供列表边界和创建动作的显示文字。
// export function ListItemMenu({ title, busy, listSelector, onCreate, createLabel = "在此新建文档", onRename, onDelete }: {
// 2026-12-13：文件夹行同时支持在当前目录创建文档和子目录。
export function ListItemMenu({ title, busy, listSelector, onCreate, createLabel = "在此新建文档", onCreateFolder, onRename, onDelete }: {
  title: string;
  busy: boolean;
  listSelector: string;
  onCreate?: () => void;
  createLabel?: string;
  onCreateFolder?: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  function run(event: MouseEvent<HTMLButtonElement>, action: () => void) {
    const menu = event.currentTarget.closest("details");
    if (menu) menu.open = false;
    action();
  }

  return <details className="vocabulary-word-menu" onToggle={(event) => placeListMenu(event.currentTarget, listSelector)}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={(event) => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.currentTarget.open = false;
      event.currentTarget.querySelector("summary")?.focus({ preventScroll: true });
    }}>
    <summary aria-label={`${title} 的操作`}><MoreHorizontal size={16} aria-hidden="true" /></summary>
    <div className="vocabulary-word-menu-pop">
      {onCreate && <button type="button" disabled={busy} onClick={(event) => run(event, onCreate)}>
        {/* <FilePlus2 size={14} aria-hidden="true" />在此新建文档 */}
        {/* 2026-12-08：会话文件夹菜单显示「在此新建会话」。 */}
        <FilePlus2 size={14} aria-hidden="true" />{createLabel}
      </button>}
      {/* 2026-12-13：子目录使用与新建文档不同的菜单入口。 */}
      {onCreateFolder && <button type="button" disabled={busy} onClick={(event) => run(event, onCreateFolder)}>
        <FolderPlus size={14} aria-hidden="true" />新建子文件夹
      </button>}
      <button type="button" disabled={busy} onClick={(event) => run(event, onRename)}>
        <Pencil size={14} aria-hidden="true" />重命名
      </button>
      <button type="button" className="note-tree-delete" disabled={busy} onClick={(event) => run(event, onDelete)}>
        <Trash2 size={14} aria-hidden="true" />删除
      </button>
    </div>
  </details>;
}
