// 2026-11-19：恢复前展示实际写入范围，并允许下载和恢复本机回退点。
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FolderUp } from "lucide-react";
import { useState } from "react";
import type { ChangeEvent } from "react";
import { readBackupInput } from "../domain/legacyWorkspace";
import type { BackupInput } from "../domain/legacyWorkspace";
// import { desktop, desktopAvailable, downloadFile, errorText } from "../services/desktop";
// import type { Backup, RestoreMode, RestorePreview } from "../services/desktop";
// 2026-12-10：桌面备份通过原生文件或回退点标识处理。
import { desktop, desktopAvailable, errorText } from "../services/desktop";
import type { BackupLocation, RestoreMode, RestorePreview } from "../services/desktop";
import { useBankIndex } from "../services/banks";
import { reportDiagnostic } from "../services/diagnostics";
// 2026-11-23：建立备份和恢复范围之前，先等后台删词操作结束。
import { vocabularyRemovals } from "../services/vocabularyRemovals";
// 2026-12-10：备份事务前等待刚离开的练习页写完草稿。
// 2026-12-19：覆盖成功切换整个页面与查询缓存，合并仍刷新原工作区。
import { flushWorkspaceWrites } from "../services/workspaceWrites";
import { useWorkspace } from "../components/WorkspaceGuard";
// 2026-12-10：重新绑定原题库之后刷新该编号的题库索引。
import { importFolder } from "../services/folderBanks";

const backupsKey = ["workspace-backups"] as const;
// 2026-12-10：恢复的题库来源单独呈现，直到用户选择目标机器上的目录。
const unboundBanksKey = ["unbound-backup-banks"] as const;
const bankKindLabels = { reading: "阅读", listening: "听力", speaking: "口语", writing: "写作" };
const sourceLabels = { desktop: "桌面备份", "legacy-v2": "原版 v2 备份", "legacy-records": "原版成绩文件" };
// const download = (backup: Backup, suffix = new Date().toISOString().slice(0, 10)) =>
//   downloadFile(`ietls4pass-backup-${suffix}.json`, JSON.stringify(backup, null, 2), "application/json");
// 2026-12-10：原版导入继续做兼容转换，桌面备份只传文件选择标识。
// 2026-12-20：按恢复计划显示分项数字，原版转换损耗只在展示时加回一次。
type RestoreInput = BackupInput | { source: "desktop"; location: BackupLocation; archived: 0; ignored: 0 };

const reasons: Record<string, string> = {
  suite: "退役套题", suiteChild: "退役套题子记录", invalidRecord: "无效成绩", duplicate: "原版文件内重复",
  retiredCollection: "退役集合或中断状态", retiredArchive: "退役归档", retiredDraft: "退役草稿",
  retiredLink: "关联退役作答", invalidDocument: "资料格式或标识无效", invalidPlan: "复习计划无效或缺少对应成绩",
  submittedDraft: "草稿已交卷", olderDraft: "同题已有更新草稿", notImported: "原版系统或备份信息",
  missingSource: "缺少原始作答或会话", missingAudio: "缺少录音", invalidAudio: "录音数据无效",
  audioMismatch: "录音与所属会话或作答不符", version: "分析与来源版本不符", groupConflict: "同组内容冲突",
  identical: "同键同内容", different: "同键不同内容", hidden: "本机已有未导出的同键项",
};
const describe = (counts: Record<string, number>) => Object.entries(counts)
  .map(([key, count]) => `${reasons[key] ?? key} ${count}`).join("、");

// 2026-12-20：明确区分冲突组内未写入的主体、反馈和录音，避免把附件误算成新的会话。
const linkedLabels: Record<string, string> = {
  "speaking-sessions": "口语会话", "speaking-analyses": "口语报告", "speaking-audio": "口语录音",
  "pronunciation-attempts": "发音练习", "pronunciation-audio": "发音录音", "reading-analyses": "阅读报告",
  "annotations": "批注", "review-plans": "复习计划", "listening-highlights": "听力标注",
  "writing-submissions": "作文", "writing-analyses": "批改", "writing-highlights": "写作标注",
};

function RestoreSummary({ preview, input }: { preview: RestorePreview; input: RestoreInput }) {
  const omitted = Object.entries(preview.omittedDocuments).filter(([key]) => linkedLabels[key]);
  const rows = [
    { label: "成绩", counts: preview.records, previous: "backup" in input && input.recordSkips },
    { label: "文档", counts: preview.documents, previous: "backup" in input && input.documentSkips },
    { label: "教师作答", counts: preview.teachers, previous: undefined },
  ].filter(row => row.label !== "教师作答" || row.counts.original > 0).map(({ label, counts, previous }) => {
    const reasons = { ...counts.reasons };
    let extra = 0;
    for (const [key, n] of Object.entries(previous || {})) {
      reasons[key] = (reasons[key] ?? 0) + n;
      extra += n;
    }
    return { ...counts, label, reasons, original: counts.original + extra, skipped: counts.skipped + extra };
  });
  return <>
    <table aria-label="恢复数量"><thead><tr>
      <th>类别</th><th>原始</th><th>可接纳</th><th>略过</th><th>可接纳中冲突</th><th>预计写入</th>
    </tr></thead><tbody>{rows.map(row => <tr key={row.label}>
      <td>{row.label}</td><td>{row.original}</td><td>{row.accepted}</td><td>{row.skipped}</td>
      <td>{row.conflicts}</td><td>{row.planned}</td>
    </tr>)}</tbody></table>
    {input.source === "legacy-v2" && <p className="muted">原版文档按转换候选统计，包含单独归档的资料组。</p>}
    {rows.map(row => (row.skipped > 0 || row.conflicts > 0) && <p key={row.label}>
      {row.skipped > 0 && `${row.label}略过　${describe(row.reasons)}。`}
      {row.conflicts > 0 && `${row.label}冲突　${describe(row.conflictReasons)}。`}
    </p>)}
    {omitted.length > 0 && <p>上述未写入项中包含{omitted.map(([key, n]) => `${linkedLabels[key]} ${n}`).join("、")}。</p>}
    {rows.some(row => row.conflicts > 0) && <p className="muted">冲突已计入可接纳，保留本机版本。来源不同则整组不写入。</p>}
    {preview.incomingModels > 0 && <p>另含 {preview.incomingModels} 项模型配置。</p>}
  </>;
}

export function Backups() {
  const enabled = desktopAvailable();
  const cache = useQueryClient();
  const workspace = useWorkspace();
  const index = useBankIndex();
  const backups = useQuery({ queryKey: backupsKey, queryFn: desktop.backups, enabled });
  // 2026-12-10：备份页持续显示尚未关联目录的历史题库。
  const unboundBanks = useQuery({ queryKey: unboundBanksKey, queryFn: desktop.unboundBackupBanks, enabled });
  // const [input, setInput] = useState<BackupInput>();
  // 2026-12-10：预览兼容原版资料与原生选择的桌面备份。
  const [input, setInput] = useState<RestoreInput>();
  const [mode, setMode] = useState<RestoreMode>("merge");
  const [preview, setPreview] = useState<RestorePreview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    // 2026-12-19：新操作开始时停止展示上一轮切库提示，仍保留未解决的绑定警告。
    if (workspace.notice) workspace.change({ generation: workspace.generation, bindingError: workspace.bindingError });
    // 2026-11-23：备份快照不能漏掉刚提交的词条删除，恢复也不能被延迟写入覆盖。
    try {
      // await vocabularyRemovals.flush(cache);
      // 2026-12-10：写入失败时先处理失败，避免备份或恢复与未提交写入交错。
      await flushWorkspaceWrites();
      if (!await vocabularyRemovals.flush(cache)) throw new Error("词条变更未能保存，请检查后重试。");
      await action();
    }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }

  // async function changePreview(incoming: BackupInput, nextMode: RestoreMode) {
  // 2026-12-10：桌面备份在后端生成预览。
  async function changePreview(incoming: RestoreInput, nextMode: RestoreMode) {
    setInput(incoming);
    setMode(nextMode);
    setPreview(undefined);
    // setPreview(await desktop.previewRestore(incoming.backup, nextMode));
    // 2026-12-10：避免经过 WebView 解析整份桌面文件。
    // setPreview(await ("location" in incoming ? desktop.previewBackupLocation(incoming.location, nextMode)
    // : desktop.previewRestore(incoming.backup, nextMode)));
    const plan = await ("location" in incoming ? desktop.previewBackupLocation(incoming.location, nextMode)
      : desktop.previewRestore(incoming.backup, nextMode));
    if (incoming.source !== "desktop" && !plan.records.accepted && !plan.documents.accepted) plan.canApply = false;
    setPreview(plan);
  }

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setInput(undefined);
    setPreview(undefined);
    void run(async () => {
      let parsed: BackupInput;
      try { parsed = readBackupInput(JSON.parse((await file.text()).replace(/^\uFEFF/, "")), index.data?.aliases); }
      // catch (error) { reportDiagnostic("backup_file"); throw error; }
      // 2026-12-20：原版文件解析失败只提取诊断类别，不写入文件内容。
      catch (error) { reportDiagnostic("backup_file", "error", error); throw error; }
      await changePreview(parsed, "merge");
    });
  }

  // function apply() {
  async function apply() {
    // if (!input || !preview) return;
    if (!input || !preview?.canApply) return;
    // if (mode === "replace" && !window.confirm("覆盖当前成绩和工作区资料？应用会先保存一份本机回退点。")) return;
    // if (mode === "replace" && !await workspace.confirm("覆盖当前成绩和工作区资料？应用会先保存一份本机回退点，并撤销原工作区的真题资料授权。", "执行覆盖")) return;
    if (mode === "replace" && !await workspace.confirm("覆盖当前成绩和工作区资料，并撤销原工作区的真题资料授权？自动回退点只保存可导出的数据，无法找回被过滤的退役资料。请保留原始备份。", "执行覆盖")) return;
    void run(async () => {
      setPreview(undefined);
      // const result = await desktop.applyRestore(input.backup, mode, preview.token);
      // 2026-12-10：桌面文件由后端重新载入并核对预览令牌。
      const result = await ("location" in input ? desktop.applyBackupLocation(input.location, mode, preview.token)
        : desktop.applyRestore(input.backup, mode, preview.token));
      setInput(undefined);
      // cache.removeQueries({ queryKey: ["reading-asset"] });
      // cache.removeQueries({ queryKey: ["listening-asset"] });
      // await cache.invalidateQueries();
      // setNotice(`${mode === "merge" ? "合并" : "覆盖"}完成。写入 ${result.addedRecords} 条成绩和 ${result.addedDocuments} 项资料`
      // + (result.addedTeacherAttempts > 0 ? `、${result.addedTeacherAttempts} 次教师分析` : "")
      // + (result.addedModels > 0 ? `、${result.addedModels} 项模型配置` : "")
      // // 2026-12-10：恢复成功后说明实际转入的助手会话。
      // + (result.addedAssistantSessions > 0 ? `、${result.addedAssistantSessions} 个 AI 会话` : "")
      // + "。"
      // + (result.rollbackId === null ? "" : ` 可从本机回退点 #${result.rollbackId} 恢复。`));
      const message = `${mode === "merge" ? "合并" : "覆盖"}完成。写入 ${result.addedRecords} 条成绩和 ${result.addedDocuments} 项资料`
        + (result.addedTeacherAttempts > 0 ? `、${result.addedTeacherAttempts} 次教师分析` : "")
        + (result.addedModels > 0 ? `、${result.addedModels} 项模型配置` : "")
        // 2026-12-10：恢复成功后说明实际转入的助手会话。
        + (result.addedAssistantSessions > 0 ? `、${result.addedAssistantSessions} 个 AI 会话` : "")
        + "。"
        + (result.rollbackId === null ? "" : ` 可从本机回退点 #${result.rollbackId} 恢复。`);
      if (result.generation) {
        workspace.change({ generation: result.generation, notice: message });
        return;
      }
      cache.removeQueries({ queryKey: ["reading-asset"] });
      cache.removeQueries({ queryKey: ["listening-asset"] });
      await cache.invalidateQueries();
      setNotice(message);
    });
  }

  return <section className="card settings-card bank-folders">
    {/* 2026-11-21：备份区块直接显示标题和操作。 */}
    <h2>备份与恢复</h2>
    <p className="muted">本机回退点仅保存桌面备份支持的成绩、工作区文档及录音、教师分析、AI 会话、模型配置和题库关联信息。
      不含退役套题及其关联项、孤立回放批注、运行中任务、密钥、外部题库文件或个人 Markdown 与 Prompt。回退点无法完整还原数据库，请保留原始备份。</p>
    <div className="table-actions">
      {/* <button type="button" className="button secondary" disabled={!enabled || busy} onClick={() => void run(async () => download(await desktop.export()))}>
        <Download size={16} />下载备份
      </button> */}
      {/* 2026-12-10：文件由原生选择器读写，旧版成绩导入保留原数据转换。 */}
      <button type="button" className="button secondary" disabled={!enabled || busy} onClick={() => void run(async () => {
        if (await desktop.exportBackupFile()) setNotice("已保存桌面备份。");
      })}><Download size={16} />保存备份</button>
      <button type="button" className="button secondary" disabled={!enabled || busy} onClick={() => void run(async () => {
        const id = await desktop.chooseBackupFile();
        if (id) await changePreview({ location: { kind: "file", id }, source: "desktop", archived: 0, ignored: 0 }, "merge");
      })}><FolderUp size={16} />选择桌面备份</button>
      {/* <label className="button secondary file-button"><FolderUp size={16} />选择恢复文件 */}
      <label className="button secondary file-button">导入原版记录
        <input type="file" accept=".json,application/json" disabled={!enabled || busy} onChange={upload} />
      </label>
      <button type="button" className="button secondary" disabled={!enabled || busy} onClick={() => void run(async () => {
        const id = await desktop.createBackup();
        await cache.invalidateQueries({ queryKey: backupsKey });
        setNotice(`本机回退点 #${id} 已创建。`);
      })}>创建本机回退点</button>
    </div>
    {/* {(error || backups.error) && <p className="notice danger" role="alert">{error || errorText(backups.error)}</p>} */}
    {/* 2026-12-10：题库目录选择和备份使用同一错误提示区。 */}
    {(error || backups.error || unboundBanks.error) && <p className="notice danger" role="alert">{error || errorText(backups.error || unboundBanks.error)}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {input && <div className="folder-list">
      <h3>{sourceLabels[input.source]}恢复预览</h3>
      {preview && <>
        {/* <p>文件中有 {preview.incomingRecords} 条成绩和 {preview.incomingDocuments} 项资料
          {preview.incomingTeacherAttempts > 0 ? `、${preview.incomingTeacherAttempts} 次教师分析` : ""}
          {preview.incomingModels > 0 ? `、${preview.incomingModels} 项模型配置` : ""}。</p>
        {mode === "merge" ? <p>同标识的 {preview.conflictingRecords} 条成绩和 {preview.conflictingDocuments} 项资料保留本机版本。</p>
          : <p>当前 {preview.existingRecords} 条成绩和 {preview.existingDocuments} 项资料会先存入回退点，再由文件内容覆盖。</p>} */}
        <RestoreSummary input={input} preview={preview} />
        {!preview.canApply && <p className="notice danger" role="alert">{mode === "replace"
          ? "没有可恢复的资料或关联组不完整，已停用覆盖。" : "没有可合并的成绩或资料，请核对原始备份。"}</p>}
        {mode === "replace" && preview.canApply && <p>覆盖前将为当前可导出的 {preview.existingRecords} 条成绩和 {preview.existingDocuments} 项文档创建回退点。</p>}
        {/* 2026-12-10：预览显示助手会话覆盖范围和文件校验口径。 */}
        <p>{preview.incomingAssistantSessions === null ? "这份备份未包含 AI 会话，本机现有会话将保留。"
          : `备份含 ${preview.incomingAssistantSessions} 个 AI 会话。${mode === "replace" ? `当前 ${preview.existingAssistantSessions} 个会话会存入回退点。` : "同标识会话保留本机版本。"}`}</p>
        {/* <p className="muted">{preview.verified || input.source === "legacy-v2" ? "文件校验已通过。" : "文件只提供结构校验。"} */}
        <p className="muted">{preview.checksumVersion === 2 ? "完整备份校验已通过。" : preview.verified
          ? "旧版校验已通过，校验和覆盖成绩及工作区文档。" : input.source === "legacy-v2" ? "原版文件校验已通过。" : "文件只提供结构校验。"}
          {/* {input.ignored > 0 && ` 略过 ${input.ignored} 条无效或重复的原版成绩。`} */}

          {/* {input.archived > 0 && ` 同时保留 ${input.archived} 组原版字段供后续迁移。`}</p> */}
          {input.archived > 0 && ` 含 ${input.archived} 组原版字段归档，按文档规则合并。`}</p>
      </>}
      <div className="table-actions">
        {input.source === "desktop" && <label>恢复方式<select value={mode} disabled={busy} onChange={(event) => {
          const next = event.target.value === "replace" ? "replace" : "merge";
          void run(() => changePreview(input, next));
        }}><option value="merge">合并</option><option value="replace">覆盖</option></select></label>}
        {/* {preview ? <button type="button" className={`button ${mode === "replace" ? "dangerous" : "primary"}`} disabled={busy} onClick={apply}> */}
        {preview ? <button type="button" className={`button ${mode === "replace" ? "dangerous" : "primary"}`} disabled={busy || !preview.canApply} onClick={apply}>
          {mode === "replace" ? "确认覆盖" : "确认合并"}
        </button> : <button type="button" className="button secondary" disabled={busy} onClick={() => void run(() => changePreview(input, mode))}>重新生成预览</button>}
        <button type="button" className="text-button" disabled={busy} onClick={() => { setInput(undefined); setPreview(undefined); }}>关闭预览</button>
      </div>
    </div>}
    {/* 2026-12-10：目标机器补选原题库目录，历史作答继续使用备份中的逻辑编号。 */}
    {!!unboundBanks.data?.length && <div className="folder-list">
      <h3>待重新关联的题库</h3>
      <p className="muted">为每项选择备份时使用的题库目录，即可继续访问对应草稿和回看。</p>
      {unboundBanks.data.map((source) => <div key={source.id} className="recent-row">
        <span>{bankKindLabels[source.kind]} · {source.title}</span>
        <button className="button secondary" type="button" disabled={busy} onClick={() => void run(async () => {
          const folder = await desktop.reconnectBackupBank(source.id);
          if (!folder) return;
          try {
            if (folder.kind === "reading" || folder.kind === "listening") await importFolder(folder, undefined, true);
          } finally { await cache.invalidateQueries(); }
          setNotice(`已重新关联「${folder.title}」。`);
        })}>选择原题库目录</button>
      </div>)}
    </div>}
    {!!backups.data?.length && <div className="folder-list">
      <h3>本机回退点</h3>
      {backups.data.map((entry) => <div key={entry.id} className="recent-row">
        <span>#{entry.id} · {entry.source === "before-replace" ? "覆盖前自动保存" : "手动创建"} · {new Date(entry.createdAt).toLocaleString()}
          <small className="folder-path">{entry.records} 条成绩 · {entry.documents} 项资料</small></span>
        <div className="table-actions">
          <button type="button" className="button secondary" disabled={busy} onClick={() => void run(async () => {
            // const backup = await desktop.readBackup(entry.id);
            // await changePreview({ backup, source: "desktop", archived: 0, ignored: 0 }, "replace");
            // 2026-12-10：由后端根据回退点编号生成恢复预览。
            await changePreview({ location: { kind: "snapshot", id: entry.id }, source: "desktop", archived: 0, ignored: 0 }, "replace");
          })}>预览恢复</button>
          {/* <button type="button" className="text-button" disabled={busy} onClick={() => void run(async () => download(await desktop.readBackup(entry.id), `snapshot-${entry.id}`))}>下载</button> */}
          {/* 2026-12-10：回退点直接写入用户选择的文件。 */}
          <button type="button" className="text-button" disabled={busy} onClick={() => void run(async () => {
            if (await desktop.exportBackupFile(entry.id)) setNotice(`已保存本机回退点 #${entry.id}。`);
          })}>保存文件</button>
          <button type="button" className="text-button" disabled={busy} onClick={() => {
            if (window.confirm(`删除本机回退点 #${entry.id}？`)) void run(async () => {
              await desktop.deleteBackup(entry.id);
              await cache.invalidateQueries({ queryKey: backupsKey });
            });
          }}>删除</button>
        </div>
      </div>)}
    </div>}
  </section>;
}
