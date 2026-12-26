# 测试与桌面验收

按改动选择测试层次。规则测试适合核对计分和数据转换，浏览器可检查控件交互，文件权限、持久化与原生窗口需要在桌面上验证。请使用合成资料和独立工作区。

## 常用命令

按[开发环境](build-env.md)安装依赖，在仓库根目录执行。命令定义见 [package.json](../../package.json)。

| 目的 | 命令 | 判断依据 |
|---|---|---|
| TypeScript 检查 | `pnpm typecheck` | 类型检查退出码为 0 |
| 前端规则与协议 | `pnpm test:domain` | Node.js 24 运行 `node --test`，查看失败、跳过和取消项 |
| 单独检查听读判分 | `node --test tests/objective-scoring.test.mjs tests/practice-followup.test.mjs` | 看题型匹配、错题复测、历史分数和跟进记录 |
| 桌面后端 | `pnpm test:desktop` | Cargo 编译并运行启用 `ai-teacher` 的 Rust 测试，核对数据库、目录与命令边界 |
| 前端分发 | `pnpm build` | 类型检查、Vite 构建和 `verify:dist` 均通过，详见[发布检查](release.md) |

单独运行 `pnpm dev` 后，打开[练习边界测试页](http://127.0.0.1:1422/tests/browser/practice-boundary.html)。页面应显示汇总且失败数为 0。泛听的普通和长文测试见[专项验收](extensive-listening-acceptance.md)。切换到桌面开发前先停止占用 1422 端口的进程。

## 隔离桌面工作区

普通 `pnpm tauri dev` 使用默认应用标识。换一个源码目录只改变开发版的默认资源根，仍可能打开已有学习数据库。

1. 使用不含个人 `library/`、`user_data/`、`third_party/` 和本机配置的源码副本。核对 [layout-acceptance.json](../../tests/desktop/layout-acceptance.json) 中的标识为 `dev.ietls4pass.desktop.layoutcheck`。重复使用同一标识会沿用之前的验收库。
2. 在该副本的根目录安装依赖，另开 PowerShell，指定单独的构建缓存和 WebView2 数据目录。以下命令会构建并运行测试用桌面程序。

```powershell
$env:CARGO_TARGET_DIR = Join-Path (Get-Location) '.local\cache\layout-target'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path (Get-Location) '.local\cache\layout-webview2'
$env:IETLS4PASS_BUNDLE_BANKS = '0'
pnpm tauri dev --config tests/desktop/layout-acceptance.json
```

3. 核对数据库位于 `%APPDATA%\dev.ietls4pass.desktop.layoutcheck\ietls4pass.db`，资源目录指向验收副本，页面没有正式资料。任何一项不符合时停止写入测试。结束后关闭该 PowerShell 窗口，让临时环境变量随进程退出。
4. 若要验证安装形态的默认资源根，在同一隔离环境执行 `pnpm tauri build --no-bundle --config tests/desktop/layout-acceptance.json`，打开 `$env:CARGO_TARGET_DIR\release\ietls4pass.exe`。此时默认资源也在验收应用数据目录。不要把验收程序当作正式发行包。

## 桌面抽查

| 场景 | 操作与预期 |
|---|---|
| 首次启动 | 空库进入总览和设置，缺少可选资料时能看到提示。按[口语示例](../design/data-contracts.md#口语)提交本机回答，重启后可回看 |
| 听力与阅读 | 使用[自编题库](../design/data-contracts.md)交卷，核对题号、得分和草稿状态。错题复测后，原成绩保持不变。临时移走录音时仍能查看题面 |
| 写作 | 保存草稿后重开，再提交和修订。编辑讲解后核对题源。外部修改同一文件时应提示冲突，避免覆盖另一版本 |
| 资源迁移 | 对测试副本依次验证默认路径、手动绑定、恢复默认和[已知旧路径](../architecture/directory-layout.md#资源查找顺序)。抽查同名听力、旧题号、9988 单词与章节、笔记和 Prompt 的实际读写位置 |
| 备份恢复 | 保存测试备份并预览。合并时核对重复项，覆盖时核对回退点和恢复后的目录关联。旧窗口的迟到请求不能覆盖新内容 |
| AI 与语音 | 先确认取消发送后保留原记录。只有具备可用服务和获准测试样本时才验证真实模型。缺少服务时单独记录未测范围 |
| 发布边界 | 根据[发布指南](release.md)确认源码和包中都没有真实题库、私人文件、密钥或大体积外部依赖 |

## 报告问题

在「设置 → 日志 → 本地诊断」可临时启用 15 分钟的详细记录。持久化诊断最多保留最近 7 天内的 2,000 条事件。无法写入 SQLite 时，当前窗口最多保留 200 条失败事件。日志导出文件只在本机排查，公开前提取必要且已脱敏的现象。

反馈请注明提交版本、系统与工具版本、最小合成输入、复现步骤、预期和实际结果。分开记录通过、失败及未执行的检查。历史测试总数和某台设备的运行结果不作为新版本通过标准。
