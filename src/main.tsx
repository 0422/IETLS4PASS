// 2026-11-19：以 React 18、HashRouter 和 TanStack Query 启动桌面渲染层。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// import { StrictMode } from "react";
// 2026-12-19：按持久代次重新挂载页面与查询缓存，旧异步回调只能访问原缓存。
import { StrictMode, useEffect, useMemo, useState } from "react";
import { desktop, desktopAvailable } from "./services/desktop";
import type { Workspace } from "./components/WorkspaceGuard";
import { practiceGrantKey } from "./services/workspaceWrites";
import { createRoot } from "react-dom/client";
// import { HashRouter } from "react-router-dom";
// 2026-12-19：保留原哈希地址，使用路由自带的阻止机制覆盖链接、后退和程序导航。
import { createHashRouter, RouterProvider } from "react-router-dom";
import { WorkspaceGuard } from "./components/WorkspaceGuard";
import { App } from "./app/App";
import "./styles.css";

// const queryClient = new QueryClient({
//   defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 10_000 } },
// });
function DesktopWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace>();
  const cache = useMemo(() => new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 10_000 } },
  }), [workspace?.generation]);
  useEffect(() => {
    let active = true;
    if (!desktopAvailable()) setWorkspace({ generation: "" });
    else void desktop.workspaceGeneration().then(
      (generation) => { if (active) setWorkspace({ generation }); },
      () => { if (active) setWorkspace({ generation: "" }); },
    );
    return () => { active = false; };
  }, []);
  if (!workspace) return null;
  function change(next: Workspace) {
    if (next.generation !== workspace?.generation) {
      try { localStorage.removeItem(practiceGrantKey); } catch { /* 代次校验仍会拒绝旧授权。 */ }
      cache.clear();
    }
    setWorkspace(next);
  }
  return <QueryClientProvider key={workspace.generation} client={cache}>
    <WorkspaceGuard workspace={workspace} change={change}><App /></WorkspaceGuard>
  </QueryClientProvider>;
}

const root = document.getElementById("root");
if (!root) throw new Error("桌面页面缺少 React 挂载点。");
// 2026-12-19：单一离页确认入口覆盖现有所有页面。
// const router = createHashRouter([{ path: "*", element: <WorkspaceGuard><App /></WorkspaceGuard> }]);
const router = createHashRouter([{ path: "*", element: <DesktopWorkspace /> }]);
createRoot(root).render(
  <StrictMode>
    {/* <QueryClientProvider client={queryClient}> */}
      {/* <HashRouter><App /></HashRouter> */}
      <RouterProvider router={router} />
    {/* </QueryClientProvider> */}
  </StrictMode>,
);
