// 2026-11-19：只记录固定操作标识和结果，SQLite 不可用时保留最近的内存事件。
// 2026-12-20：前后端共用诊断白名单，诊断自身及无当前入口的兼容命令不递归记录。
import { invoke, isTauri } from "@tauri-apps/api/core";
import policy from "../../shared/contracts/ipc/diagnostics.json" with { type: "json" };

type Result = "error" | "ok";
// interface Event { occurredAt: string; operation: string; result: Result }
interface Event { occurredAt: string; operation: string; result: Result; errorCode?: string }
interface Preference { enabled: boolean; detailedUntil: string | null }
interface NativeReport { version: string; preference: Preference; events: Event[] }

let preference: Preference = { enabled: true, detailedUntil: null };
const memory: Event[] = [];
let startupFailureRecorded = false;

// 2026-12-20：仅在内存中识别错误类别，禁止将原始异常、路径和请求参数发往日志。
function errorCode(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  if (typeof code === "string" && policy.errorCodes.includes(code)) return code;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (/已取消|已中止|aborted|cancelled/i.test(message)) return "cancelled";
  if (/超时|timed? ?out/i.test(message)) return "timeout";
  if (/冲突|已变化|已更新|已过期|工作区已切换|版本不一致|已被修改/.test(message)) return "conflict";
  if (/专用|禁止|不允许|已停用|无权|拒绝访问|permission denied/i.test(message)) return "denied";
  if (/无效|格式|校验|缺少|不匹配|不受支持|invalid/i.test(message)) return "invalid";
  if (/网络|请求失败|连接失败|network|fetch failed/i.test(message)) return "network";
  if (/数据库|文件|磁盘|读写|写入失败|sqlite|database is locked/i.test(message)) return "storage";
  if (/不可用|未配置|未启用|不存在|unavailable/i.test(message)) return "unavailable";
  return "unknown";
}

// export function reportDiagnostic(operation: string, result: Result = "error") {
// if (!isTauri() || !preference.enabled || (result === "ok" && Date.now() >= Date.parse(preference.detailedUntil ?? ""))) return;
// if (result === "ok" && !preference.detailedUntil) return;
// const event = { operation, result, occurredAt: new Date().toISOString() };
// void invoke<boolean>("record_diagnostic", { operation, result }).catch(() => {
export function reportDiagnostic(operation: string, result: Result = "error", failure?: unknown) {
  if (!isTauri() || !preference.enabled || (result !== "ok" && result !== "error")) return;
  if (!policy.commands.includes(operation) && !policy.events.includes(operation)) return;
  if (result === "ok" && !(Date.parse(preference.detailedUntil ?? "") > Date.now())) return;
  const fields = { operation, result, ...(result === "error" ? { errorCode: errorCode(failure) } : {}) };
  const event = { ...fields, occurredAt: new Date().toISOString() };
  void invoke<boolean>("record_diagnostic", fields).catch(() => {
    if (!preference.enabled || result !== "error") return;
    memory.unshift(event);
    if (memory.length > 200) memory.length = 200;
  });
}

export async function diagnosticReport() {
  try {
    const report = await invoke<NativeReport>("diagnostic_report");
    preference = report.preference;
    if (!preference.enabled) memory.length = 0;
    return { ...report, storage: "sqlite" as const, memory: [...memory] };
  } catch {
    if (preference.enabled && !startupFailureRecorded) {
      startupFailureRecorded = true;
      // memory.unshift({ operation: "startup", result: "error", occurredAt: new Date().toISOString() });
      memory.unshift({ operation: "startup", errorCode: "storage", result: "error", occurredAt: new Date().toISOString() });
      if (memory.length > 200) memory.length = 200;
    }
    return { version: null, preference, events: [], storage: "memory" as const, memory: [...memory] };
  }
}

export async function configureDiagnostics(enabled: boolean, detailed: boolean) {
  preference = await invoke<Preference>("configure_diagnostics", { enabled, detailed });
  if (!enabled) memory.length = 0;
}

export async function clearDiagnostics(persistent: boolean) {
  if (persistent) await invoke("clear_diagnostics");
  memory.length = 0;
}
