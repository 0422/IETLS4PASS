// 2026-12-13：真题目录和总览共用持久化的题库展示设置。
import { useQuery } from "@tanstack/react-query";
import { desktop, desktopAvailable, documentsKey } from "./desktop";

export const showCambridgeBooks5To9Setting = "show-cambridge-books-5-9";

export function useShowCambridgeBooks5To9() {
  return useQuery({
    queryKey: documentsKey("settings"),
    queryFn: () => desktop.documents<unknown>("settings"),
    enabled: desktopAvailable(),
    select: (values) => values.find(({ id }) => id === showCambridgeBooks5To9Setting)?.value !== false,
  });
}
