// 2026-11-29：练习记录视图移除后，只保留各模块共用的日期和得分工具。
import type { PracticeRecord } from "./types";

export function dateText(value?: string) {
  const date = new Date(value ?? "");
  return Number.isNaN(date.valueOf()) ? "日期未知" : new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium", timeStyle: "short",
  }).format(date);
}

export function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// 2026-11-23：整份成绩和逐题成绩共用分值有效性检查。
export function usableScore(record: Pick<PracticeRecord, "points" | "possible">) {
  const { points, possible } = record;
  return points !== null && possible !== null && Number.isFinite(points) && Number.isFinite(possible)
    && points >= 0 && possible > 0 && points <= possible;
}
