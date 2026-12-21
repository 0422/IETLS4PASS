// 2026-12-17：题目讲解存入题源 JSON 并支持页面内编辑，范文分析作为内置资料在侧栏只读展示。
import { useMutation, useQueryClient } from "@tanstack/react-query";
// import { useEffect, useState } from "react";
// 2026-12-19：剪贴板不可用时可直接选中编辑框中的草稿。
import { useEffect, useRef, useState } from "react";
// 2026-12-19：只在明确要求时保存题源，离页确认沿用本次编辑的原始版本。
import { saveStatus, useWorkspaceDraft } from "../components/WorkspaceGuard";
import { trackWorkspaceWrite } from "../services/workspaceWrites";
import { NoteMarkdown } from "../components/NoteMarkdown";
import type { WritingQuestion } from "../domain/writing";
import { errorText } from "../services/desktop";
// import { saveWritingExplanation, writingCatalogKey } from "../services/writingBank";
// 2026-12-19：编辑入口加载当前题源，保存只使用同一次编辑捕获的版本。
import { openWritingExplanation, saveWritingExplanation, writingCatalogKey } from "../services/writingBank";

// 2026-12-17：按题源字段保存 Markdown，停笔前不写入题库，保存后刷新题目缓存。
function useWritingMarkdownEditor(question: WritingQuestion, bankId: string, stored: string) {
  const cache = useQueryClient();
  // const [editing, setEditing] = useState(false);
  // 2026-12-19：读到原文再进入编辑状态，保存失败时保留原文、版本和用户输入。
  const [original, setOriginal] = useState<Awaited<ReturnType<typeof openWritingExplanation>>>();
  const [content, setContent] = useState(stored);
  const [draft, setDraft] = useState(stored);
  // 2026-12-17：外部题源更新时同步已保存内容，编辑中的草稿不随之覆盖。
  useEffect(() => { setContent(stored); }, [stored]);
  const save = useMutation({
    // mutationFn: (next: string) => saveWritingExplanation(bankId, question.file, next),
    // 2026-12-19：不在保存时重新读取并覆盖原版本。
    mutationFn: (base: NonNullable<typeof original>) => saveWritingExplanation(bankId, question.file, base, draft),
    gcTime: 0,
    onSuccess: (next) => {
      setContent(next);
      // setEditing(false);
      setOriginal(undefined);
      // 2026-12-19：保存完成后释放本次编辑的题源快照。
      save.reset();
      void cache.invalidateQueries({ queryKey: writingCatalogKey });
    },
  });
  // 2026-12-19：重载前确认是否放弃草稿，只有读取成功后才替换编辑内容。
  const load = useMutation({
    mutationFn: () => openWritingExplanation(bankId, question),
    gcTime: 0,
    onSuccess: (base) => {
      save.reset();
      setOriginal(base);
      setContent(base.content);
      setDraft(base.content);
    },
  });
  // const busy = load.isPending || save.isPending;
  // 2026-12-19：桌面端 window.confirm 异步返回且当前窗口没有原生消息框权限，改为面板内确认。
  const [confirming, setConfirming] = useState<"reload" | "cancel">();
  const busy = !!confirming || load.isPending || save.isPending;
  const dirty = !!original && draft !== original.content;
  useWorkspaceDraft(original && dirty && !save.isPending ? {
    label: "写作讲解有未保存的修改",
    save: () => save.mutateAsync(original),
  } : undefined);
  // 2026-12-19：重载失败后可保留原草稿重试，每次提交只显示本次的结果。
  function submit() {
    if (busy || !original) return;
    load.reset();
    // save.mutate(original);
    void trackWorkspaceWrite(save.mutateAsync(original)).catch(() => {});
  }
  // function edit() {
  // 2026-12-19：只有明确同意才放弃草稿，重载仍须读取成功才替换正文。
  function changeEditor(action: "reload" | "cancel", discard = false) {
    // save.reset();
    // setDraft(content);
    // setEditing(true);
    if (load.isPending || save.isPending) return;
    // if (original && draft !== original.content && !window.confirm("重新加载将放弃当前草稿。请确认已复制需要保留的内容。")) return;
    if (original && draft !== original.content && !discard) {
      setConfirming(action);
      return;
    }
    setConfirming(undefined);
    if (action === "reload") {
      load.mutate();
      return;
    }
    // function cancel() {
    // if (save.isPending) return;
    // if (draft !== content && !window.confirm("放弃未保存的修改？")) return;
    // if (busy || (draft !== original?.content && !window.confirm("放弃未保存的修改？"))) return;
    load.reset();
    save.reset();
    // setEditing(false);
    setOriginal(undefined);
  }
  // return { editing, content, draft, setDraft, edit, cancel, save };
  return { original, dirty, busy, load, content, draft, setDraft, save, submit, confirming,
    edit: () => changeEditor("reload"), cancel: () => changeEditor("cancel"),
    keepDraft: () => setConfirming(undefined),
    discardDraft: () => confirming && changeEditor(confirming, true) };
}

type WritingMarkdownEditor = ReturnType<typeof useWritingMarkdownEditor>;

// 2026-12-17：沿用提示词与备忘录一致的操作区，编辑时提供取消和保存。
function WritingMarkdownActions({ editor, label }: { editor: WritingMarkdownEditor; label: string }) {
  return <div className="table-actions">
    {/* 2026-12-19：加载和保存期间不允许重复提交，重试始终沿用原版本。 */}
    {editor.original ? <>
      <button type="button" className="button secondary" disabled={editor.busy}
        aria-label={`取消编辑${label}`} onClick={editor.cancel}>取消</button>
      <button type="button" className="button primary" disabled={editor.busy}
        aria-label={`保存${label}`} onClick={editor.submit}>
        {editor.save.isPending ? "保存中…" : "保存"}
      </button>
    </> : <button type="button" className="button secondary" disabled={editor.busy}
      aria-label={`编辑${label}`} onClick={editor.edit}>{editor.load.isPending ? "读取中…" : "编辑"}</button>}
  </div>;
}

// 2026-12-17：侧栏题目讲解复用作答页右侧文档布局，支持 Markdown 预览和整篇编辑。
export function WritingExplanationPanel({ question, bankId }: { question: WritingQuestion; bankId: string }) {
  const editor = useWritingMarkdownEditor(question, bankId, question.explanation);
  // 2026-12-19：冲突或磁盘错误不关闭编辑框，允许复制后再决定是否重新加载。
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [copyStatus, setCopyStatus] = useState("");
  // 2026-12-19：内容变化或重载后，不再显示上一个草稿的复制结果。
  useEffect(() => { setCopyStatus(""); }, [editor.original, editor.draft]);
  const error = editor.load.error ?? editor.save.error;
  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(editor.draft);
      setCopyStatus("已复制草稿。");
    } catch {
      textarea.current?.focus();
      textarea.current?.select();
      setCopyStatus("请按 Ctrl+C 复制已选中的草稿。");
    }
  }
  return <section className="course-note-detail writing-document-detail" aria-label="题目讲解">
    <header className="writing-analysis-heading">
      <h3>题目讲解</h3>
      <WritingMarkdownActions editor={editor} label="题目讲解" />
    </header>
    {/* 2026-12-19：编辑状态与实际写入结果一致。 */}
    {/* {editor.original && <span className="muted" role="status"> */}
    {/* 2026-12-19：保存后切回讲解预览，保留已保存状态，不延长题源快照寿命。 */}
    {(editor.original || editor.content) && <span className="muted" role="status">
      {saveStatus(editor.dirty, editor.save.isPending, editor.save.isError)}
    </span>}
    {/* {editor.save.error && <p className="notice danger" role="alert">{errorText(editor.save.error)}</p>} */}
    {/* 2026-12-19：区分读取失败与未保存的草稿，提供手动恢复操作。 */}
    {/* 2026-12-19：继续编辑不改变版本、输入和原错误提示，不增加桌面权限。 */}
    {editor.confirming && <div role="group" aria-label="确认放弃讲解草稿">
      <p className="notice" role="alert">{editor.confirming === "reload"
        ? "重新加载会放弃当前草稿。请先复制需要保留的内容。" : "要放弃尚未保存的讲解修改吗？"}</p>
      <div className="table-actions">
        <button type="button" className="button secondary" onClick={editor.keepDraft}>继续编辑</button>
        <button type="button" className="button secondary" onClick={editor.discardDraft}>
          {editor.confirming === "reload" ? "放弃并重载" : "放弃草稿"}
        </button>
      </div>
    </div>}
    {/* {error && <div> */}
    {!editor.confirming && error && <div>
      <p className="notice danger" role="alert">
        {editor.load.error ? "读取题源失败。" : "讲解保存失败。"}{errorText(error)}
        {editor.original && " 草稿仍在当前编辑框中。"}
      </p>
      {editor.original && <div className="table-actions">
        <button type="button" className="button secondary" disabled={editor.busy}
          onClick={copyDraft}>复制草稿</button>
        <button type="button" className="button secondary" disabled={editor.busy}
          onClick={editor.edit}>重新加载</button>
        {copyStatus && <span role="status">{copyStatus}</span>}
      </div>}
    </div>}
    {editor.original ? <textarea ref={textarea} className="course-note-editor" aria-label="题目讲解 Markdown 正文"
      value={editor.draft} disabled={editor.busy}
      onChange={(event) => editor.setDraft(event.currentTarget.value)} />
      : editor.content.trim() ? <NoteMarkdown content={editor.content} />
        : <p className="muted">暂无题目讲解内容。</p>}
  </section>;
}

// 2026-12-17：范文分析移到侧栏展示，每篇范文的内置分析依次排列，页面不提供修改入口。
export function WritingExampleAnalysisPanel({ question }: { question: WritingQuestion }) {
  const analyses = question.examples.flatMap((example, index) =>
    example.analysis.trim() ? [{ analysis: example.analysis, band: example.band, index }] : []);
  const multiple = question.examples.length > 1;
  return <section className="course-note-detail writing-document-detail writing-example-analysis-detail" lang="zh-CN" aria-label="范文分析">
    <header className="writing-analysis-heading">
      <h3>范文分析</h3>
    </header>
    {analyses.length ? <div className="writing-example-analysis-body">
      {analyses.map(({ analysis, band, index }) => <section className="writing-example-analysis-block" key={index}>
        {multiple && <h4>范文 {index + 1}{band ? ` · Band ${band}` : ""}</h4>}
        <NoteMarkdown content={analysis} />
      </section>)}
    </div> : <p className="muted">暂无范文分析。</p>}
  </section>;
}
