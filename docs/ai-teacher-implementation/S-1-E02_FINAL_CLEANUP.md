# S-1-E02 废弃套题功能最终清理

2026-11-28，Windows。基线为 [残留审计](../ai-teacher-design/12_DEPRECATED_TEST_LOGIC_AUDIT.md)、[E02.1 实施](S-1-E02.1_IMPLEMENTATION.md) 和 [E02.1 验收](S-1-E02.1_ACCEPTANCE.md)。本轮核对了 Rust 存储、草稿、备份、旧版导入和前端统计入口。

## 结果

| 阶段 | 状态 | 实际结果 |
|---|---|---|
| E02.2 正式库备份与预检 | PASS | 全库在线备份已生成，以独立文件副本打开验证。正式库确认 4 条带标记、无作答、无待提交结果的旧归档，以及 1 条有作答的正常归档。未发现需联动删除的关联行 |
| E02.2 隔离清理 | PASS | 同一清理命令对验证副本依次删除 4 条、0 条。保留 1 条正常归档。事务内逐表比较，除这 4 行外，所有表的行及数据库结构一致。两种异常输入均中止并保留全部 5 条归档 |
| E02.2 正式库删除 | BLOCKED | 当前环境对 `%APPDATA%/dev.ietls4pass.desktop/ietls4pass.db` 仅有读取权限。实际尝试在写事务开始时收到 `attempt to write a readonly database`。事后只读复核全库行摘要与备份一致，5 条归档仍在，Schema 9，完整性检查通过 |
| E02.3 兼容边界与回归 | PASS | Rust 存储边界和 TypeScript 原版导入均验证了混合备份。正常成绩、草稿、回放来源和统计保留，明确退役的记录及附属资料被排除 |
| E02.4 AI 教师设计 | PASS | 已修订 S0/S1 的数据契约、索引范围、任务及验收标准。教师输入来自宿主已接纳的 Section、Passage、Session 和 Task。S0-E01 仍待确认 |
| 本阶段桌面交互 | NOT TESTED | 本轮按要求采用自动化验证。已有桌面验收见 E02.1 |

## 数据与备份

- **正式库**位于 `%APPDATA%/dev.ietls4pass.desktop/ietls4pass.db`。仅执行了只读盘点、在线备份和一次未能开始的写事务。盘点与审计中的 1 条听力正式成绩、2 条阅读草稿、3 条听力草稿、2 条阅读 writer、0 个本机回退点一致。候选归档都含不同的 `suiteId`，顶层及计时位置标记一致，作答为空。另 1 条无标记且有作答。
- **全库备份**为 `%TEMP%/ietls4pass-s1-e02-backup-Bdz2C2/ietls4pass.db`，在本机用户临时目录，仓库之外。使用 SQLite Online Backup API 获取含 WAL 已提交状态的一致快照。验证副本打开时 Schema 为 9，`PRAGMA integrity_check` 为 `ok`，`PRAGMA foreign_key_check` 返回 0 行，全部表和结构摘要与正式库读事务一致。备份文件 SHA-256 为 `33a24266d337c3da4d876488854d4760c7d8b2b95ed2bd215754b70e8ec54d72`。该文件含本机数据库中的私人数据和模型配置，应保存在本机。
- **隔离清理**使用上面目录中的 `verification-copy.db`。清理脚本持有 `BEGIN IMMEDIATE` 写事务，再验证待删行与整库备份。删除以 `collection='interrupted'`、原始 ID 及原始 JSON 同时匹配。事务内核对结构、其余行、完整性及外键后提交。带实际作答的旧标记归档或不匹配的备份会阻止事务。未发现专用表，也未改动任何迁移或数据库版本。

正式库仍需在具有当前用户写权限的本机 PowerShell 完成。退出正式应用后，从项目根目录执行下列命令。若完整备份与目标数据已不一致，脚本会停止，需要先重新备份并核对。

```powershell
$db = Join-Path $env:APPDATA 'dev.ietls4pass.desktop/ietls4pass.db'
$backup = Join-Path $env:TEMP 'ietls4pass-s1-e02-backup-Bdz2C2/ietls4pass.db'
node --disable-warning=ExperimentalWarning scripts/cleanup-retired-reading.mjs --dry-run $db
node --disable-warning=ExperimentalWarning scripts/cleanup-retired-reading.mjs --apply $db --backup $backup
node --disable-warning=ExperimentalWarning scripts/cleanup-retired-reading.mjs --dry-run $db
```

预检应为 `matched=4, removed=0, retained=1`。提交后应为 `removed=4, retained=1`，复查应为 `matched=0, retained=1`。保留备份原件供恢复核验。

## 代码改动与保留的兼容范围

| 文件 | 改动及保留理由 |
|---|---|
| `src-tauri/src/store/legacy.rs` | 集中识别已知标记、历史嵌套字段及显式子 ID。对并列旧子成绩、相关草稿、回放资料和限于旧恢复封套的原始归档使用同一策略。子 ID 相同且能确认题源或时间等身份不同时，保留独立记录。身份不足时隔离该子 ID 对应的数据 |
| `src-tauri/src/store/backup.rs` | 校验原始包，再过滤并重算校验值。混合包继续支持合并、覆盖和回退点。仅含退役资料的包在预览阶段被拒绝。保留单篇成绩、草稿和有合法阅读来源的回放资料 |
| `src/domain/legacyImport.ts`、`src/domain/legacyWorkspace.ts` | 原版 v1/v2 在投影前检查旧标记和关联 ID。v2 保留封套原件校验，先检查各数据层，避免合并时掩盖旧标记，再转换正常草稿并清理相应归档。原有合法设置、词汇和成绩继续导入 |
| `src-tauri/src/store.rs`、`store/reading.rs`、`store/listening.rs` | 分散的旧字段分支改为调用同一存储边界。保留读库防护，因为已有旧 SQLite 可直接打开并绕过外部备份入口。回放只使用已接纳的阅读成绩，重复交卷也走已接纳的成绩。正常 writer/revision、草稿过期维护和听力十题判分保持原业务约束 |
| `scripts/cleanup-retired-reading.mjs` | 限定为本机已审计归档形状的一次性工具。支持只读预检、全库备份一致性检查、精确删除和重复执行。应用启动时不会运行该工具 |

旧 `interrupted` 仍是退役集合。含作答的那条正常归档保留在 SQLite 和全库备份中，桌面 JSON 恢复继续遵循当前集合约定。其他设备、外部备份及缺少标记和可核实父来源的记录识别覆盖为 **UNKNOWN**。保留读入防护可以隔离已知旧形状，无法从单条无标记数据推断其原始业务来源。

## 自动化与设计验收

| 状态 | 检查 | 结果 |
|---|---|---|
| PASS | `pnpm.cmd typecheck` | 通过 |
| PASS | `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml` | 8 项通过。覆盖阅读 writer/revision、通用写入边界、混合恢复与回退点、先验证原始 checksum、旧库回放可见性、阅读历史及听力单节提交 |
| PASS | `cargo check --locked --offline --manifest-path src-tauri/Cargo.toml` | Rust 编译检查通过 |
| PASS | Node 24 模块解析钩子运行 `tests/legacy-cleanup.ts` | 3 项通过，覆盖原版 v1/v2、合法单篇草稿、校验失败和成就统计。钩子为相对且省略扩展名的导入补全 `.ts` |
| PASS | `cleanup-retired-reading.mjs` 对实际备份的隔离副本预检、执行、重跑及异常注入 | 删除 4 条后重跑 0 条。发现带实际答案的候选和过期备份时都拒绝写入，异常副本保留原文件摘要和全部 5 条归档 |
| PASS | `node scripts/verify-release.mjs --assets-only` | 阅读 239 篇、解析 238 份、题图 4 张及 ECDICT 20,229 项通过原检查 |
| PASS | `git -c core.safecrlf=false -c core.excludesFile= diff --check`，外加新增文件空白检查 | 通过 |

设计已更新 `00_ARCHITECTURE.md`、`01_S0_DATA_CONTRACTS.md`、`02_S0_DATABASE_DESIGN.md`、`09_TEST_AND_ACCEPTANCE.md`、`10_IMPLEMENTATION_TASKS.md`。测试范围改为四科获接纳的练习单位、未完成状态、稳定 ID 及重复练习。教师层的旧格式适配、父子成绩去重和专项统计要求已经移除。

本轮保留题库、数据库 Schema、历史迁移和 E02.1 桌面验收记录。代码变更可独立回退。正式库落地仍为 BLOCKED，S0 实施仍待人工确认。

## 正式库补充验收（用户操作）

**PASS。** 用户随后在本机执行正式库清理，确认删除 4 条旧套题归档，保留 1 条正常归档。用户反馈复查为 `matched=0`、Schema 9、`integrity=ok`。本处追加用户提供的结果，未再次打开、审计或清理正式数据库。
