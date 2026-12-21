// 2026-12-13：三个真题模块及总览使用同一套剑雅 5–9 册筛选条件。
import { cambridgeIdentity } from "./listening";

export function isVisibleCambridgeBook(source: number | string | undefined, showBooks5To9: boolean) {
  if (showBooks5To9) return true;
  const label = typeof source === "string" ? source.normalize("NFKC").trim() : undefined;
  const book = label === undefined ? source : cambridgeIdentity(label)?.book
    ?? Number(/^(?:剑雅|Cambridge(?:\s+IELTS)?)[ _-]*(\d{1,3})$/i.exec(label)?.[1]);
  return typeof book !== "number" || !Number.isInteger(book) || book < 5 || book > 9;
}
