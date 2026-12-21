// 2026-12-19：离页、关窗和切换文档共用应用内确认，不依赖桌面异步 window.confirm。
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useBlocker } from "react-router-dom";
import { flushWorkspaceWrites, hasWorkspaceChanges, registerWorkspaceDraft, trackWorkspaceWrite, workspaceDrafts } from "../services/workspaceWrites";
import type { WorkspaceDraft } from "../services/workspaceWrites";

type Choice = "stay" | "save" | "discard";
type Confirm = (local?: WorkspaceDraft[]) => Promise<boolean>;
const LeaveContext = createContext<Confirm>(async () => false);

// 2026-12-19：页面请求捕获渲染时的代次。切库后只传递本次操作反馈，不沿用旧页面或授权。
export interface Workspace {
  generation: string;
  notice?: string;
  bindingError?: string | null;
}
const WorkspaceContext = createContext<Workspace & {
  change: (workspace: Workspace) => void;
  confirm: (message: string, action: string) => Promise<boolean>;
}>({ generation: "", change: () => {}, confirm: async () => false });

export function useWorkspace() {
  return useContext(WorkspaceContext);
}

export function useWorkspaceLeave() {
  return useContext(LeaveContext);
}

// 2026-12-19：登记当前渲染的保存函数，用户决定离开时使用最新编辑内容。
export function useWorkspaceDraft(draft?: WorkspaceDraft) {
  useLayoutEffect(() => draft && registerWorkspaceDraft(draft), [draft]);
}

export function saveStatus(dirty: boolean, saving: boolean, failed: boolean) {
  return saving ? "保存中…" : failed ? "保存失败" : dirty ? "未保存" : "已保存";
}

// export function WorkspaceGuard({ children }: { children: ReactNode }) {
// 2026-12-19：复用已验证的桌面确认框，重置、覆盖和授权都需明确点击。
export function WorkspaceGuard({ children, workspace, change }: {
  children: ReactNode; workspace: Workspace; change: (workspace: Workspace) => void;
}) {
  const blocker = useBlocker(hasWorkspaceChanges);
  const dialog = useRef<HTMLDialogElement>(null);
  const deciding = useRef(false);
  // const [prompt, setPrompt] = useState<{ message: string; save?: boolean; answer?: (choice: Choice) => void; error?: boolean }>();
  const [prompt, setPrompt] = useState<{ message: string; action?: string; save?: boolean; answer?: (choice: Choice) => void; error?: boolean }>();

  async function confirm(message: string, action: string) {
    if (deciding.current) return false;
    deciding.current = true;
    const choice = await new Promise<Choice>((answer) => setPrompt({ message, action, answer }));
    setPrompt(undefined);
    deciding.current = false;
    return choice === "save";
  }

  useLayoutEffect(() => {
    const node = dialog.current;
    if (prompt && !node?.open) node?.showModal();
    if (!prompt) node?.close();
  }, [prompt]);

  const leave = useCallback<Confirm>(async (local) => {
    if (deciding.current) return false;
    deciding.current = true;
    try {
      if (!local) {
        setPrompt({ message: "正在等待保存完成…" });
        await flushWorkspaceWrites();
      }
      const items = local ?? workspaceDrafts();
      if (!items.length) return true;
      const message = items.map(({ label }) => label).join("、") + "。放弃后将无法恢复，是否返回继续？";
      const choice = await new Promise<Choice>((answer) => setPrompt({
        message, save: items.every((item) => item.save), answer,
      }));
      if (choice === "stay") return false;
      if (choice === "save") {
        setPrompt({ message: "保存中…" });
        for (const item of items) await trackWorkspaceWrite(item.save!());
      }
      return true;
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : String(reason);
      await new Promise<Choice>((answer) => setPrompt({
        message: "保存失败，已留在当前页面。请检查后重试。" + detail, error: true, answer,
      }));
      return false;
    } finally {
      setPrompt(undefined);
      deciding.current = false;
    }
  }, []);

  useEffect(() => {
    if (blocker.state !== "blocked") return;
    void leave().then((allowed) => allowed ? blocker.proceed() : blocker.reset());
  }, [blocker, leave]);

  return <LeaveContext.Provider value={leave}>
    <WorkspaceContext.Provider value={{ ...workspace, change, confirm }}>{children}</WorkspaceContext.Provider>
    <dialog className="card reading-score-dialog" ref={dialog} aria-labelledby="workspace-leave-title"
      onCancel={(event) => { event.preventDefault(); prompt?.answer?.("stay"); }}>
      {/* <h2 id="workspace-leave-title">{prompt?.error ? "保存失败" : prompt?.answer ? "还有内容未保存" : "正在保存"}</h2> */}
      <h2 id="workspace-leave-title">{prompt?.action ?? (prompt?.error ? "保存失败" : prompt?.answer ? "还有内容未保存" : "正在保存")}</h2>
      <p className="muted" role="status">{prompt?.message}</p>
      {prompt?.answer && <div className="table-actions">
        {/* 2026-12-19：独立确认只有取消、执行两项，原草稿保留三项选择。 */}
        <button className="button secondary" type="button" onClick={() => prompt.answer?.("stay")}>{prompt.action ? "取消" : "返回继续"}</button>
        {prompt.action && <button className="button primary" type="button" onClick={() => prompt.answer?.("save")}>{prompt.action}</button>}
        {!prompt.action && !prompt.error && <button className="button secondary" type="button" onClick={() => prompt.answer?.("discard")}>放弃</button>}
        {prompt.save && <button className="button primary" type="button" onClick={() => prompt.answer?.("save")}>保存并继续</button>}
      </div>}
    </dialog>
  </LeaveContext.Provider>;
}
