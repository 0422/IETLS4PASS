// 2026-12-01：学习诊断和词汇基石共用的听力分析数据，按听力练习记录读取最新 AI 报告。
// import { useQueries, useQuery } from "@tanstack/react-query";
// 2026-12-20：词表保留所有有分析的作答，批量只读取弱项代码。
import { useQuery } from "@tanstack/react-query";
import type { PracticeRecord } from "../../domain/types";
// import type { SessionAnalysisReport } from "../../domain/aiTeacher/contracts";
import type { ListeningReportFields } from "../../domain/aiTeacher/contracts";
// 2026-12-20：保留各次词汇来源，但不使用过期或其他作答的报告。
// import { currentListeningReport } from "../../domain/aiTeacher/contracts";

import { listeningRows, latestListeningResult } from "../../domain/listening";
import type { ListeningDocument, ListeningRow, ListeningScene } from "../../domain/listening";
import { sceneForSection } from "../../domain/listeningCatalog";
import { desktop, desktopAvailable, documentsKey, recordsKey } from "../../services/desktop";
import { useListeningTeacherStates } from "./ListeningTeacher";

export interface ListeningDiagnosisEntry {
  record: PracticeRecord;
  // report: SessionAnalysisReport;
  report: ListeningReportFields["vocabulary"];
  row?: ListeningRow;
  scene?: ListeningScene;
}

export function useListeningDiagnosis(enabled = true) {
  const active = desktopAvailable() && enabled;
  const records = useQuery({ queryKey: recordsKey, queryFn: desktop.records, enabled: active });
  const states = useListeningTeacherStates(active);
  const documents = useQuery({
    queryKey: documentsKey("listening"),
    queryFn: () => desktop.documents<ListeningDocument>("listening"),
    enabled: active,
  });
  const rows = listeningRows(documents.data ?? []);
  const listening = (records.data ?? []).filter((record) => record.kind === "listening");
  // 只读取确实有分析报告的练习，避免每次进入页面都触发所有历史查询。
  const analyzed = listening.filter((record) => Boolean(states.data?.[record.id]?.hasReport));
  // // teacher_list_reports 接收 attemptId；原生记录 id 需要通过 overview 换取 attemptId 和最新报告。
  // const overviews = useQueries({
  // queries: analyzed.map((record) => ({
  // queryKey: ["teacher-listening", "overview", record.id],
  // queryFn: () => desktop.teacher.overview(record.id),
  // enabled: active,
  // })),
  // });
  // const entries: ListeningDiagnosisEntry[] = analyzed.flatMap((record, index) => {
  // // 旧的本机规则报告不算 AI 分析，取最近一版模型报告。
  // // const report = overviews[index]?.data?.history.reports.find((item) => item.mode === "model");
  // // if (!report || report.subject !== "listening") return [];
  // const report = currentListeningReport(record.id, overviews[index]?.data);
  const ids = analyzed.map(({ id }) => id);
  const reports = useQuery({
    queryKey: ["teacher-listening", "overview", "vocabulary", ids],
    queryFn: () => desktop.teacher.listeningReports(ids, "vocabulary"),
    enabled: active && ids.length > 0,
  });
  const entries: ListeningDiagnosisEntry[] = analyzed.flatMap((record) => {
    const report = reports.data?.get(record.id)?.report;
    if (!report) return [];
    const row = rows.find((item) => latestListeningResult(item, [record])?.id === record.id);
    const scene = (row?.scene as ListeningScene | undefined) ?? sceneForSection(row?.book, row?.test, row?.section);
    return [{ record, report, row, scene }];
  }).sort((left, right) => Date.parse(right.record.submittedAt) - Date.parse(left.record.submittedAt));
  return {
    entries,
    listening,
    // 2026-12-03：词表用本地题库标题标识不依赖报告的原文高亮。
    rows,
    recordsLoading: records.isLoading,
    recordsError: records.error,
    // isLoading: records.isLoading || states.isLoading || documents.isLoading || overviews.some((query) => query.isLoading),
    // error: records.error ?? states.error ?? documents.error ?? overviews.find((query) => query.error)?.error,
    isLoading: records.isLoading || states.isLoading || documents.isLoading || reports.isLoading,
    error: records.error ?? states.error ?? documents.error ?? reports.error,
  };
}
