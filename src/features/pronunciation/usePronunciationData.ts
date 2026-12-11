// 2026-12-03：大厅、课程、历史和设置共享同一份本机发音数据。
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AssessmentSettings, PronunciationAttempt } from "../../domain/pronunciation";
import { desktopAvailable, pronunciationDesktop } from "../../services/desktop";

const settingsKey = ["pronunciation", "settings"] as const;
const attemptsKey = ["pronunciation", "attempts"] as const;
export function usePronunciationSettings() {
  const cache = useQueryClient();
  const query = useQuery({ queryKey: settingsKey, queryFn: pronunciationDesktop.settings, enabled: desktopAvailable() });
  // 2026-12-10：模型选项共用运行环境状态，回到页面时重新检查。
  const runtime = useQuery({ queryKey: ["pronunciation", "runtime"], queryFn: pronunciationDesktop.runtimeAvailable,
    enabled: desktopAvailable(), refetchOnMount: "always" });
  const update = (data: AssessmentSettings) => cache.setQueryData(settingsKey, data);
  const current = query.data?.models.find((model) => model.enabled && model.id === query.data?.selectedId);
  // return { ...query, update, current };
  // 2026-12-10：供大厅、设置页与作答页区分当前评估是否可用。
  return { ...query, update, current, runtime };
}

export function usePronunciationAttempts() {
  const cache = useQueryClient();
  const query = useQuery({ queryKey: attemptsKey, queryFn: pronunciationDesktop.attempts, enabled: desktopAvailable() });
  function append(attempt: PronunciationAttempt) {
    cache.setQueryData<PronunciationAttempt[]>(attemptsKey, (list) => {
      const existing = list?.find(({ id }) => id === attempt.id);
      if (!existing) return [...(list ?? []), attempt];
      if ((existing.assessments?.length ?? 0) >= (attempt.assessments?.length ?? 0)) return list;
      return list?.map((item) => item.id === attempt.id ? attempt : item);
    });
  }
  return { ...query, append };
}
