// 2026-12-12：新会话以首条消息所在的工作区路由自动归档。
import assistantSessionModules from "../../shared/contracts/assistant/session-modules.json";
// 2026-12-20：同一轮会话的查询上限继续读取跨端共享协议。
import protocol from "../../shared/contracts/assistant/practice-query.json";

export const maxPracticeQueries = protocol.maxQueries;

export { assistantSessionModules };
export type AssistantSessionModule = keyof typeof assistantSessionModules;

const modulesByPath: Readonly<Partial<Record<string, AssistantSessionModule>>> = {
  "/listening": "listening",
  "/library": "reading",
  "/speaking": "speaking",
  "/writing-practice": "writing",
  "/extensive-listening": "extensive-listening",
  "/ai-examiner/training": "answer-words",
  "/pronunciation": "pronunciation",
  "/typing": "typing",
  "/vocabulary": "vocabulary",
  "/ai-examiner/diagnosis": "diagnosis",
  "/course-notes": "notes",
};

export function assistantSessionModuleForPath(pathname: string): AssistantSessionModule {
  if (pathname.startsWith("/reading/")) return "reading";
  return modulesByPath[pathname.replace(/\/+$/, "")] ?? "general";
}
