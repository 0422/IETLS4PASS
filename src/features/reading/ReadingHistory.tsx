// 2026-12-20：题库和交卷成绩共用按篇归组的只读历史，回放始终定位到原库和原作答。
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { dateText, usableScore } from "../../domain/records";
import { readingReportState, type ReadingAnalysis } from "../../domain/studyDiagnosis";
import { readingReplayPath, readingRecordsFor, useBankIndex, useCustomBanks } from "../../services/banks";
import { desktop, documentsKey, errorText, recordsKey } from "../../services/desktop";

export function ReadingHistory({ bankId, examId, title, onClose }: {
  bankId: string; examId: string; title: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const index = useBankIndex();
  const banks = useCustomBanks();
  const records = useQuery({ queryKey: recordsKey, queryFn: desktop.records });
  const reports = useQuery({ queryKey: documentsKey("reading-analyses"),
    queryFn: () => desktop.documents<ReadingAnalysis>("reading-analyses") });
  const rows = readingRecordsFor(bankId, records.data ?? [], index.data, banks.data ?? []).get(examId) ?? [];
  const byRecord = new Map(reports.data?.map(({ id, value }) => [id, value]));
  return <dialog ref={dialog} className="card reading-score-dialog" aria-labelledby="reading-score-title" onClose={onClose}>
    <div className="section-heading">
      <h2 id="reading-score-title">同题历史</h2>
      <button type="button" className="button secondary" onClick={() => dialog.current?.close()}>关闭</button>
    </div>
    <p className="muted">{title} · {rows.length} 次作答</p>
    {records.error || reports.error ? <p role="alert">{errorText(records.error || reports.error)}</p> : null}
    {records.isLoading ? <p role="status">正在读取成绩…</p> : !rows.length ? <p>没有可用的提交记录。</p>
      : <table>
        <thead><tr><th scope="col">提交时间</th><th scope="col">得分</th><th scope="col">本次报告</th><th scope="col">回放</th></tr></thead>
        <tbody>{rows.map((record, i) => {
          const report = byRecord.get(record.id);
          const state = readingReportState(record, report);
          const path = readingReplayPath(record);
          const saved = report?.recordId === record.id && report.content?.trim();
          return <tr key={record.id}>
            <td>{dateText(record.submittedAt)} <span className="muted">{i ? "历史" : "最新"}</span></td>
            <td className="reading-score">{usableScore(record) ? `${record.points} / ${record.possible}` : "—"}</td>
            <td>{reports.isLoading ? "读取中…" : reports.error ? "读取失败" : i && state === "待分析" ? "未分析" : state}</td>
            <td>{path ? <Link to={path + "&history=1" + (saved ? "&analysis=1" : "")}>
              {saved ? "查看报告" : "查看回放"}</Link> : "缺少题号"}</td>
          </tr>;
        })}</tbody>
      </table>}
  </dialog>;
}
