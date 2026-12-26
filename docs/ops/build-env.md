# 开发环境

以下命令在 Windows PowerShell 中执行，工作目录为仓库根目录。只想看界面时可先运行浏览器预览。录音归档、资源目录、SQLite 和模型调用请在桌面版验证。

## 准备工具

| 工具 | 用途与核对方式 |
|---|---|
| Node.js 24 | 用 `node --version` 确认。`package.json` 声明最低版本为 20.19.0，仓库测试还直接导入 TypeScript，建议统一用 24 |
| pnpm 10.32.1 | 用 `pnpm --version` 核对 [packageManager](../../package.json)。已安装 Node.js 且缺少 pnpm 时可执行 `npm install --global pnpm@10.32.1` |
| Rust 稳定版 MSVC 工具链 | 桌面版需要。用 `rustc -Vv` 检查 `host` 以 `windows-msvc` 结尾，用 `cargo --version` 确认 Cargo 可用 |
| Visual Studio Build Tools | 选择「使用 C++ 的桌面开发」，安装 MSVC 和 Windows SDK |
| Microsoft Edge WebView2 Runtime | 桌面窗口用它显示界面，可在 Windows 已安装的应用中核对 |

SQLite 由 Rust 依赖编入。首次安装前端依赖、拉取 Rust 依赖和首次构建需要相应的网络访问或已有缓存。常规练习无需另装数据库服务、Python 或本地语音模型。

## 启动

在包含 [package.json](../../package.json) 和 [pnpm-lock.yaml](../../pnpm-lock.yaml) 的目录先执行一次安装。锁文件变化后重新安装。

```powershell
pnpm install --frozen-lockfile
```

**已有正式学习库时先看[隔离桌面工作区](desktop-acceptance.md#隔离桌面工作区)。** 普通开发版的资源根是项目目录，但数据库仍按应用标识打开，启动时可能迁移已有数据。

| 目标 | 命令 | 成功时看到什么 |
|---|---|---|
| 桌面开发 | `pnpm tauri dev` | 自动启动 Vite 并构建 Rust，打开 IETLS4PASS 桌面窗口 |
| 浏览器预览 | `pnpm dev` | 打开 <http://127.0.0.1:1422/> 可查看界面。桌面功能会提示需要桌面应用 |
| 查看已构建的前端 | `pnpm preview` | 从已有 `dist/` 启动本机预览，仍无 Tauri 桌面接口 |

三种方式都使用 1422 端口，逐一运行。`pnpm tauri dev` 已包含 `pnpm dev`，切换前在原终端按 Ctrl+C 停止服务。开发服务器的 `/data/` 接口只提供默认阅读与词汇文件，开发用 Kokoro 走 `/tts/kokoro/`。

桌面端可按[口语示例](../design/data-contracts.md#口语)验证读取、作答和保存。更多命令见[测试与验收](desktop-acceptance.md)和[发布检查](release.md)。

## 常见问题

| 现象 | 先检查 |
|---|---|
| PowerShell 阻止执行 `pnpm.ps1` | 用 `pnpm.cmd` 执行相同命令，例如 `pnpm.cmd dev` |
| 端口占用或窗口连不到前端 | 检查是否已有 Vite 进程。[Vite 配置](../../vite.config.ts)固定端口，[Tauri 配置](../../src-tauri/tauri.conf.json)使用同一地址 |
| 找不到 `link.exe` 或系统库 | 检查 MSVC、Windows SDK 和 Rust 的宿主工具链，安装后重开终端 |
| 界面能打开但没有题目 | 检查是否为桌面版，再核对[资源目录](local-resources.md)中的绑定层级、文件名和格式 |
| 提示缺少源码、共享 JSON 或嵌入文件 | 检查是否取到了同一提交的 `src/`、`src-tauri/`、`shared/contracts/` 和静态资源，另见[发布前检查](release.md#检查源码完整性) |

## 可选的本机目录

`CARGO_TARGET_DIR` 改变 Cargo 产物位置，`WEBVIEW2_USER_DATA_FOLDER` 改变 WebView2 数据位置。两者都不会迁移 SQLite。需要长期定制时可在 Git 忽略的 `.cargo/config.toml` 中分别设置，示例路径按本机情况替换。

```toml
[build]
target-dir = "D:/dev/ietls4pass/target"

[env]
WEBVIEW2_USER_DATA_FOLDER = { value = "D:/dev/ietls4pass/webview2", force = false }
```

请把浏览器数据放在构建缓存外。迁移前退出应用和对应的 WebView2 进程，备份后再核对新位置。
