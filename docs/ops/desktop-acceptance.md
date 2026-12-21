# 桌面验收与回归基线

<!-- 2026-12-21：将媒体时钟、听感和桌面数据隔离分别验收。 -->
泛听双语原文、时间边界、桌面操作和性能测量见[泛听专项验收](extensive-listening-acceptance.md)。

## S0 兼容基线（2026-12-19）

Node 24 下先复核了原有 49 项（46 项 MJS、3 项 TS）。本次增加跨库旧题号和小作文缺图反馈两项，合计 51 项。Rust 使用内存库、临时工作区和模拟 IPC，另测旧报告往返。用现有的 `pnpm test:domain`、`pnpm test:desktop` 和 `pnpm build` 分别复核。不要为测试绑定个人资料。

| 范围 | 核对依据 |
|---|---|
| 版本输入 | 相对导入、Worker 和 Worklet、Rust 模块与嵌入文件应能从同一份源码取出。包括迁移 014、五视图、助手查询和会话模块协议。空题库也能通过默认前端构建 |
| 模板 | `tests/study-diagnosis.test.mjs` 核对 12 个登记模板和 2 个协议。13 个旧模板只留在本机归档。用户自定义文档由本机维护 |
| 历史导入 | `tests/legacy-cleanup.test.ts` 覆盖原版 v1/v2、同号独立记录和旧题号。Rust 的 `mixed_backup_retains_current_records_drafts_and_replay_only` 覆盖混合档。原版有略过数，桌面预览目前仅有过滤后数量。空 children 等边界待 A38 裁决 |
| 诊断与统计 | `tests/writing-task1-v2.test.mjs` 的 T09 保留旧统计断言。当前汇总另测缺图提示。Rust 的 `legacy_diagnoses_round_trip_without_creating_study_summaries` 保留旧听力场景和写作分组报告原键 |
| 旧写入与整包读取 | `delete_records` 仍注册，旧记录页已退出。`export_workspace`、`read_workspace_backup` 仍由模拟 IPC 使用。原版对象导入仍走预览和应用命令 |
| 教师查询 | `teacher_get_job` 有封装，页面轮询概览。`teacher_list_reports`、`teacher_get_report`、`teacher_get_evidence`、`teacher_listening_manifest`、`teacher_listening_clip` 仍注册，未见当前页面直调。保留接口 |

两项已知问题单独复核，不计入绿色用例。A01 用带 BOM 的合成 JSON 检查前端保留前缀后 Rust 再补前缀的结果。A16 用内存 SQLite 对照两个证据副本仅一个有引用时的清理谓词。S0 不改变判定或运行历史清理脚本。

## 目录变更的桌面验收

- 桌面路径验收使用 `tests/desktop/layout-acceptance.json` 的独立应用标识和单独的 `WEBVIEW2_USER_DATA_FOLDER`。用 `pnpm tauri build --no-bundle --config tests/desktop/layout-acceptance.json` 准备验收程序，并为 `CARGO_TARGET_DIR` 指定单独的构建路径。验收前核对打开的数据库和 WebView2 位置。
- 核对设置页默认和显式绑定，抽查同名听力、剑雅 12 的历史 Test 映射、9988 单词及章节和泛听音视频。移除夹具中的一份音频后核对题面仍可用。
- 核对旧目录回退和已知搬迁绑定。另用缺失或不完整模型检查启动和错误反馈，再验证外置 Kokoro 合成和 Pronunciada 环境。
- 从隔离的旧 Markdown 目录读写测试笔记及 Prompt，确认保存位置、原有内容和初始化标记。恢复到新默认目录后再次复核。
- 复查历史作答、题库 ID、读写权限和便携备份。浏览器的解析及评分边界入口为 `/tests/browser/practice-boundary.html`。
