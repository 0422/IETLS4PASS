// 2026-12-03：独立管理发音评估连接和全局选择，并保持密钥输入单向。
import { useState } from "react";
import type { FormEvent } from "react";
import { capabilities } from "../../domain/pronunciation";
import type { AssessmentModel, AssessmentSettings, ProviderId } from "../../domain/pronunciation";
import { desktopAvailable, errorText, pronunciationDesktop } from "../../services/desktop";
import { usePronunciationSettings } from "./usePronunciationData";

const providerNames: Record<ProviderId, string> = {
  remote: "第三方远程 API（JSON）", local: "本地推理服务（JSON）", gop: "GOP / GOPT（本地 JSON）",
  continuous: "自研连续语流（本地 JSON）", speechace: "Speechace（待接入）", calliphon: "Calliphon（待接入）",
  // 2026-12-10：Pronunciada 是随应用提供的本机评估选项。
  pronunciada: "内置模型",
};
const createModel = (): AssessmentModel => ({
  id: crypto.randomUUID(), name: "", providerId: "local", endpoint: "", model: "", version: "",
  timeoutSeconds: 30, enabled: true, parameters: {}, capabilities: {}, hasKey: false,
});

export function PronunciationModelSettings() {
  const settings = usePronunciationSettings();
  const [draft, setDraft] = useState<AssessmentModel>();
  const [parameters, setParameters] = useState("{}");
  const [apiKey, setApiKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<string>();

  function edit(model: AssessmentModel) {
    setDraft(model);
    setParameters(JSON.stringify(model.parameters, null, 2));
    setApiKey("");
    setClearKey(false);
  }

  async function run(action: () => Promise<AssessmentSettings>, done?: () => void, message = "") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      settings.update(await action());
      done?.();
      setNotice(message);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    let parsed: unknown;
    try { parsed = JSON.parse(parameters); } catch { setError("其他参数必须是有效的 JSON 对象。"); return; }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { setError("其他参数必须是 JSON 对象。"); return; }
    void run(() => pronunciationDesktop.saveModel({ ...draft, name: draft.name.trim(), endpoint: draft.endpoint.trim(),
      parameters: parsed as Record<string, unknown> }, clearKey ? "" : apiKey.trim() || null),
    () => { setDraft(undefined); setApiKey(""); setClearKey(false); });
  }

  if (!desktopAvailable()) return <section className="card empty"><p>请在桌面应用设置发音评估模型。</p></section>;
  return <section className="pronunciation-page">
    {/* <h1>发音评估模型</h1> */}
    {(error || settings.error) && <p className="notice danger" role="alert">{error || errorText(settings.error)}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {/* 2026-12-03：移除设置页标题，将添加操作合入模型工具栏。 */}
    <div className="card pronunciation-topbar">
      <div className="pronunciation-toolbar">
        <label>当前评估模型 <select value={settings.data?.selectedId ?? ""} disabled={busy || !settings.data}
          onChange={(event) => { const id = event.currentTarget.value; void run(() => pronunciationDesktop.selectModel(id || null)); }}>
          <option value="">离线练习</option>
          {/* {settings.data?.models.filter((model) => model.enabled).map((model) => <option key={model.id} value={model.id}>{model.name}</option>)} */}
          {/* 2026-12-10：缺少运行环境的本机选项显示明确状态。 */}
          {/* {settings.data?.models.filter((model) => model.enabled).map((model) => <option key={model.id} value={model.id}
            disabled={model.providerId === "pronunciada" && settings.runtime.data === false}>
            {model.name}{model.providerId === "pronunciada" && settings.runtime.data === false ? " · 需运行环境" : ""}
          </option>)} */}
          {/* 2026-12-20：设置和训练页显示同一组可用选项与检测状态。 */}
          {settings.options.map(({ id, label, disabled }) =>
            <option key={id} value={id} disabled={disabled}>{label}</option>)}
        </select></label>
      </div>
      <button className="button primary" disabled={busy || !settings.data} onClick={() => edit(createModel())}>添加模型</button>
    </div>
    {settings.isPending ? <p role="status">正在读取模型…</p> : settings.data?.models.map((model) => <article className="card" key={model.id}>
      <div className="section-heading">
        <div><h2>{model.name}</h2><span className="muted">{providerNames[model.providerId]} · {model.enabled ? "已启用" : "已禁用"}</span></div>
        <div className="table-actions">
          {/* 2026-12-10：内置模型的运行环境可以检查，自定义模型继续提供配置管理。 */}
          {model.providerId === "pronunciada" ? <button className="button secondary" disabled={busy} onClick={() => void run(
            () => pronunciationDesktop.testModel(model.id), undefined, "本机 Pronunciada 服务已就绪。")}>检查本机服务</button> : <>
            <button className="button secondary" disabled={busy} onClick={() => edit(model)}>编辑</button>
            <button className="button secondary" disabled={busy} onClick={() => void run(
              () => pronunciationDesktop.saveModel({ ...model, enabled: !model.enabled }, null))}>{model.enabled ? "禁用" : "启用"}</button>
            <button className="button secondary" disabled={busy} onClick={() => void run(
              () => pronunciationDesktop.testModel(model.id), undefined, "连接成功，已更新评估能力。")}>测试连接</button>
            {deleting === model.id
              ? <><button className="button dangerous" disabled={busy} onClick={() => void run(
                () => pronunciationDesktop.removeModel(model.id), () => { setDeleting(undefined); if (draft?.id === model.id) setDraft(undefined); })}>
                确认删除</button><button className="text-button" onClick={() => setDeleting(undefined)}>取消</button></>
              : <button className="text-button" disabled={busy} onClick={() => setDeleting(model.id)}>删除</button>}
          </>}
        </div>
      </div>
      <details><summary>评估能力</summary><div className="pronunciation-capabilities">
        {Object.entries(capabilities).map(([id, title]) => {
          const support = model.capabilities[id as keyof typeof capabilities];
          return <span key={id}>{title} · {support === "supported" ? "支持" : support === "unsupported" ? "不支持" : "尚未验证"}</span>;
        })}
      </div></details>
      {/* 2026-12-10：在实际录音前说明本机依赖与首次使用状态。 */}
      {model.providerId === "pronunciada" && <p className="muted" role="status">
        {/* {settings.runtime.isPending ? "正在查看本机运行环境…" : settings.runtime.data */}
        {settings.runtimeAvailable === undefined ? "正在查看本机运行环境…" : settings.runtimeAvailable
          ? "已找到本机运行环境，首次评估可能需要下载模型。"
          : "请按项目 README 准备 third_party/pronunciada 运行环境。"}
      </p>}
    </article>)}
    {draft && <form className="card pronunciation-model-form" onSubmit={submit} autoComplete="off">
      <h2>{settings.data?.models.some(({ id }) => id === draft.id) ? "编辑模型" : "添加模型"}</h2>
      <label>名称<input required maxLength={65} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })} /></label>
      <label>Provider<select value={draft.providerId} onChange={(e) => setDraft({ ...draft, providerId: e.currentTarget.value as ProviderId })}>
        {/* {Object.entries(providerNames).map(([id, label]) => <option value={id} key={id}>{label}</option>)} */}
        {/* 2026-12-10：添加表单只列出需要用户配置的服务类型。 */}
        {Object.entries(providerNames).filter(([id]) => id !== "pronunciada")
          .map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label>
      <label>服务地址<input required type="url" value={draft.endpoint} placeholder="http://127.0.0.1:8000/"
        onChange={(e) => setDraft({ ...draft, endpoint: e.currentTarget.value })} /></label>
      <label>API Key<input type="password" autoComplete="new-password" value={apiKey} disabled={clearKey}
        placeholder={draft.hasKey ? "已保存" : "可选"} onChange={(e) => setApiKey(e.currentTarget.value)} /></label>
      {draft.hasKey && <label className="pronunciation-checkbox"><input type="checkbox" checked={clearKey}
        onChange={(e) => setClearKey(e.currentTarget.checked)} />移除已保存的 Key</label>}
      <label>模型标识<input value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.currentTarget.value })} /></label>
      <label>版本<input value={draft.version} onChange={(e) => setDraft({ ...draft, version: e.currentTarget.value })} /></label>
      <label>超时（秒）<input type="number" required min="1" max="120" value={draft.timeoutSeconds}
        onChange={(e) => setDraft({ ...draft, timeoutSeconds: e.currentTarget.valueAsNumber })} /></label>
      <label>其他参数（JSON）<textarea rows={3} value={parameters} onChange={(e) => setParameters(e.currentTarget.value)} /></label>
      <div className="table-actions">
        <button className="button primary" disabled={busy}>保存</button>
        <button className="button secondary" type="button" disabled={busy} onClick={() => { setDraft(undefined); setApiKey(""); }}>取消</button>
      </div>
    </form>}
  </section>;
}
