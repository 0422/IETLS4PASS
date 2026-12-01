# S0 AI 教师公共基础设施实施与验收

2026-11-28，Windows。实施依据为 [S0/S1 架构](../ai-teacher-design/00_ARCHITECTURE.md)、[实施任务](../ai-teacher-design/10_IMPLEMENTATION_TASKS.md) 和 E01–E07 相关设计。正式数据库清理结果已按用户提供的本机复查追加至 [S-1 最终清理](S-1-E02_FINAL_CLEANUP.md)。本轮所有 SQLite 写入测试使用合成记录和隔离库。

## 实施结果

| 工程项 | 状态 | 实际结果 |
|---|---|---|
| S0-E01 统一学习记录 | PASS | 听力 Section、阅读 Passage、含用户回答的已结束口语 Session、写作 Task 分别从宿主正式来源适配。稳定 ID 由科目、原生存储和记录 ID 构成，同题重做保留独立 ID。保留原始作答、已有评分及完成时间依据，字段缺失时保留空值 |
| S0-E02 证据 | PASS | 快照绑定原生摘要、材料版本和解析版本。文本以内容哈希去重，媒体使用带哈希的逻辑引用。已知版本冲突时降级为已存事实，身份可核实时才允许标记为当前参考。资源路径、证据范围、题号和时间边界均验证 |
| S0-E03 数据库 | PASS | 候选迁移 010 新增教师索引、快照、任务、报告和观察表。隔离验证迁移回滚、外键、事务原子性、原生删除级联、旧 V1 备份以及独立教师报告存档 |
| S0-E04 异步任务 | PASS | 已注册手动预览、启动、状态查询、取消及记录读取 IPC。模拟验证全局单并发、重复请求、版本分配、租约过期恢复、取消与晚到结果、超时、有限重试、数据库独立写入 |
| S0-E05 报告协议 | PASS | 四科报告、JSON Schema、Rust/TypeScript 类型及确定性验证已实现。事实、判分和可用模态由程序生成。拒绝改分、伪造或越权证据引用、非法时码及不支持的声学或图像声明 |
| S0-E06 Prompt 与模型 | PASS | 两份 Markdown 注册到现有「设置 → Prompt 文档」。验证默认初始化、编辑、保存、修订冲突和版本绑定。模拟模型验证同一输入至多一次结构修复，总请求数至多两次，外发结果未知时保持中断，等待用户重新确认 |
| S0-E07 薄弱点字典 | PASS | 按 ielts-skill-taxonomy-v1 锁定分类，听力 15 个适用条目，其余科目和跨科为预留接口。观察关联报告、练习、题号与证据。单次观察保持独立，重分析形成新版本 |

## 核心结构和调用

- [ai_teacher](../../src-tauri/src/ai_teacher/) 包含适配器、证据、仓库、任务、模型、报告和分类服务。**adapt_attempt** 只接收宿主已接纳的记录。**build_snapshot** 从保存的作答及可信材料构建内容寻址快照。**validate_findings / validate_report** 在报告落盘前校验身份、事实、证据、题号和分类。
- [store.rs](../../src-tauri/src/store.rs) 加入隔离启用的迁移及只读宿主记录入口。写入的原生字段与历史迁移保持现有行为。口语媒体引用核验归属及 WAV 内容哈希。无可验证媒体时证据返回不可用状态，时码不会作为可跳转位置提供。
- [010_ai_teacher.sql](../../src-tauri/migrations/010_ai_teacher.sql) 建立 learning_attempts、learning_evidence_blobs、learning_evidence_snapshots、learning_evidence_items、ai_analysis_jobs、ai_session_reports、ai_weakness_observations。尝试与报告版本唯一，复合外键绑定快照、任务和报告。原生记录删除会释放对应租约、报告和证据，并回收无引用 Blob。
- [commands.rs](../../src-tauri/src/ai_teacher/commands.rs) 提供 teacher_prepare_analysis、teacher_start_analysis、teacher_get_job、teacher_cancel_job、teacher_list_reports、teacher_get_report、teacher_get_evidence、teacher_export_reports、teacher_restore_reports。前端类型与包装位于 [contracts.ts](../../src/domain/aiTeacher/contracts.ts) 和 [desktop.ts](../../src/services/desktop.ts)，没有加入四科练习页面。
- 任务发送前提交派发标记，等待模型期间释放数据库锁。取消及晚到结果由租约和状态条件约束。每次请求存入批准范围、输入摘要与模板绑定。报告、任务成功状态及观察使用同一事务。

## Prompt 管理

| 文档 ID | 注册名称 | 运行用途 |
|---|---|---|
| ai-teacher-system.md | AI 教师公共系统指令 | 以当前候选 Schema 渲染系统消息。授权范围中的运行时证据作为独立结构化消息传入 |
| ai-teacher-repair.md | AI 教师结构修复 | 首次返回 JSON 存在结构偏差、预算和授权仍有效时使用；传入简短错误码和同一组允许的证据 |

两份文档沿用 [prompts.rs](../../src-tauri/src/store/prompts.rs) 和现有 Prompt 编辑器。默认文件只在管理页初始化缺失项。任务加载时直接查找现有文件，缺失、空文档、必要变量缺失或无法读取都会报错。已有定制文件保持原内容。每项任务保存已渲染绑定、文档 ID、Revision、SHA-256、模板组合摘要，并记录是否发起结构修复。报告保存实际使用的版本，并以 repairUsed 指明是否使用修复文档。普通口语考官沿用原 Prompt 与文本入口，教师文档只由教师任务使用。

## 测试结果

| 状态 | 检查 | 结果 |
|---|---|---|
| PASS | cargo test --locked --offline --manifest-path src-tauri/Cargo.toml --features ai-teacher | 20 项通过，包含本轮 12 项与已有 8 项。覆盖四科适配、原始事实、哈希、证据版本、备份与迁移、Prompt 热更新、模型修复、租约及事务回滚 |
| PASS | 同一 Rust 测试生成真实 wire 值，再以本机 jsonschema 校验 | 四科报告通过，五个变异或不允许的模型夹具被拒绝，一个合法模型候选通过。使用现有 Draft4Validator 加上本方案用到的 const 校验。完整 Draft 2020-12 引擎未安装 |
| PASS | pnpm.cmd typecheck | TypeScript 类型检查通过 |
| PASS | cargo check --locked --offline --manifest-path src-tauri/Cargo.toml（默认及 --features ai-teacher） | 两种构建均通过 |
| PASS | Node 模块解析钩子运行 tests/legacy-cleanup.ts | 三项旧格式导入和成就统计回归通过 |
| PASS | node scripts/verify-release.mjs --assets-only | 原检查通过。阅读 239 篇，解析 238 份，题图 4 张 |
| PASS | git -c core.safecrlf=false -c core.excludesFile= diff --check 及新增文件空白校验 | 通过 |
| NOT TESTED | 实际桌面交互、外部模型、正式数据库迁移 | 按本轮范围使用隔离文件、SQLite 和模拟模型验收，未启动应用或执行远端请求 |
| NOT TESTED | 真实外部模型提供商使用量及结构化扩展 | 保留现有 OpenAI-compatible 公共传输，教师应用的远端调用在 S0 关闭。跨供应商输出和计费留待授权后验证 |

## 设计差异与迁移方案

1. 默认编译保持 Schema 9。启用 Cargo 特性 ai-teacher 的构建才会在打开数据库时执行 010。未来上线前先关闭正式应用并制作、验证正式 SQLite 全库备份，在隔离副本上完成版本、完整性、外键、记录和回放核对，获批后再运行启用该特性的构建。迁移失败时同一事务回滚。关闭教师特性的当前构建可读取已在 Schema 10 的库。早期只支持 Schema 9 的二进制需配合迁移前备份恢复。
2. 普通设置页工作区备份继续为 V1。教师报告可按尝试独立导出并在原生记录先恢复后合并，包含不可变文本快照、必要引用和版本高水位。活动任务、模型密钥及本机绝对路径未纳入。V1 覆盖恢复会删除原练习并级联清理对应报告，有教师数据时需先保存独立报告存档。存档要求原生摘要一致，缺失或改动过的原生记录会阻止恢复。带题库原文的快照暂不进入存档。
3. 当前 IPC 从原生记录生成历史事实快照。版本证明和当前参考能力在共用证据构建器中验收，页面捕获实际呈现版本、解析具体题面及结果界面在 S1 接入。S0 没有新增科目提示词、长期弱点归纳、专项训练或学习计划算法。
4. 模型候选仅生成发现和观察。程序校验能够统一以结构化字段表达的分数、时码、证据引用及模态范围，并拦截常见的无依据音图声明。自由文字的教学推断仍需要结合已知证据阅读。
