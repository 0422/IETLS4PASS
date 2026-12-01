# 阅读套题残留审计

2026-11-28。基线为当前工作区和提交 `88cfd92`。前一提交 `a0a1a49` 仅用于确认旧代码出处。本报告列出已实现行为、条件可达路径和建议。未触发读档维护、导入、交卷或数据删除。

本文保留清理前的证据与建议。当前边界、数据库操作结果及验收状态见 [最终清理报告](../ai-teacher-implementation/S-1-E02_FINAL_CLEANUP.md)。

## 结论

**独立的阅读套题功能已移除，兼容代码和历史数据仍在。** 在当前源码中未找到组卷、跨 Passage 答题会话、套题续做、套题提交或父子成绩生成的调用链。仍有可执行的成绩、草稿、备份和旧格式导入过滤分支。另有一个单篇输入边界缺口：已纳入目录的旧版多篇 HTML 如包含不同题号和完整答案，阅读回退解析器可能将其当作单篇，继而走现有单篇草稿与提交。该情形是静态推导，未实际导入或作答。

本机主库有 **0 条套题正式成绩、0 条套题活动草稿、4 条带套题标记的中断归档**。另有 1 条无套题标记的中断归档，含非空作答，应单独处理。没有本机回退点。其他设备及用户持有的外部备份为 **UNKNOWN**。

正式练习单位为听力 Section、阅读 Passage、含用户回答的已结束口语会话、写作 Task 提交。P1/P2/P3、听力册/Test/Section、一道题内的题组及一节听力的多选或配对均属于当前业务。

## 1. 正常练习链路

| 问题 | 源码证据 | 判定 |
|---|---|---|
| 能否创建阅读套题或从旧页面启动套题 | `src/app/App.tsx:300–352` 只注册题库 `/library`、单篇 `/reading/:bankId/:examId` 和通用历史入口，未注册套题或旧中断页面。`src/features/Library.tsx:20–45` 以单个篇目索引生成进度，`src/features/reading/ReadingPractice.tsx:1` 指向 `ReadingWorkspace` | **无已实现路径**。旧地址没有可用的套题路由 |
| 能否继续套题专用草稿 | `ReadingWorkspace.tsx:15–74` 加载一份 `ReadingAsset`，按 `bankId:examId` 建一份草稿。`useDraftWriter.ts:8–41` 写单一 writer/revision。后端 `store/reading.rs:115–166` 拒绝套题标记，集合白名单无 `suites` | **无套题续做路径**。通用文档入口的边界缺口见 A02 |
| 能否提交套题或生成父子结果 | `ReadingAttempt.tsx:131–166` 对一份 `exam` 调用 `scoreReading`，冻结一份结果，请求 `save_record`。`src-tauri/src/store.rs:230–291` 校验并插入一条成绩，拒绝套题 kind、显式子篇标记和非空值的 `children` 字段（空数组也不接受）。无展开或汇总路径 | **无父子成绩生成**。A01 的旧 HTML 可误入单篇链路。重复提交可从已存在 ID 原样返回记录，是幂等读取 |
| 有无套题专用 IPC、组件或状态 | `src-tauri/src/main.rs:80–150` 命令注册；`src/services/desktop.ts:18–23,179–212` 封装；`src/domain/types.ts:35–54,75–135` 当前类型。源码与文件清单均无套题专用模块 | **未发现**。当前类型中没有 `Suite`、父子成绩或套题草稿接口，剩余字段只在通用 JSON 的兼容分支识别 |
| 已存成绩如何进入统计 | `list_records → read_records`，调用方包括 `Records.tsx:37–55,186–215`、`StudyOverview.tsx:32–95`、`Achievements.tsx:17`、`Library.tsx:23–45`、`ReadingReplay.tsx:22–33`。`src/services/banks.ts:82–117` 进一步按科目和题目归集；`src/domain/achievements.ts:52–53` 按科目过滤 | **依赖服务端过滤**。前端无套题去重或父子结果聚合。带阅读 kind 的旧子记录若放过，可能进入历史、阅读进度和成就 |
| 能否组合听力 | `src/domain/listeningCatalog.ts:210–231` 按册与 Test 列四节；`src/features/ListeningSection.tsx:193–239,706–739` 解析/提交单节。`store/listening.rs:70–89` 校验 10 题、草稿身份及答案一致后提交一笔 | **无组合听力业务**。旧 HTML 有听力专用拒绝多节检测，见 A03。共享成绩层可识别带旧标记的任一科记录，本机无旧听力组合成绩 |

## 2. 可执行残留与边界缺口

以下路径以仓库根目录为基准，缩写 `store/` 指 `src-tauri/src/store/`。分类号对应本次委托。调用链用源码核对，条件可达项未做写入验证。

| 编号／分类 | 文件、行号、符号 | 职责、调用方、触发条件 | 删除影响与建议 |
|---|---|---|---|
| A01／1 条件可达 | `src/domain/bankSource.ts:179–198,285–343` · `discoverEntries`、`legacyHtmlPaper`；`src/services/folderBanks.ts:128–156` · `folderReadingAsset` | 目录扫描可将符合分类的 HTML 纳入索引。旧 HTML 的多容器检测只用于听力。阅读扫描整份页的控件以生成单一 `questionOrder`，只取第一个正文匹配。有完整答案即 `graded`，可进入单篇练习。重复题号还可能被合并。结构化自定义题源只校验索引身份和若干数组，此路径也不对正文语义做多篇识别 | **替换检查**。复用单练习单位的 HTML 边界检测，拒绝明确多篇源进入答题，提示拆成多个 Passage 文件。继续支持正常单篇的多段正文和多个题组。优先验证旧 HTML，不为结构化正文凭题数推断套题 |
| A02／1 通用写入缺口 | `src-tauri/src/store.rs:142–157,353–373` · `collection`、`put_document`；`store/reading.rs:115–166` · `open_reading_draft`、`save_reading_draft` | `suites`、`interrupted` 不能由通用分类进入。无 writer 的 `drafts` 通用写入没有相同的拒绝规则，因而从代码上能原样保存不受支持的 JSON。正常阅读前端用专用 IPC。正常专用打开保存及备份恢复仍过滤／拒绝旧草稿 | **替换写入约束**。确认没有正常调用依赖通用 `drafts` 写入后可关闭该分类的通用写入，或共用当前单篇草稿校验。保留备份恢复的合法读取和恢复。此处不需要套题接口 |
| A03／9 兼容题源只读验证 | `src/domain/bankSource.ts:286–295` · `legacyHtmlPaper`；`src/features/ListeningSection.tsx:214–217` | `[data-suite-id]` 等是旧 HTML 容器选择器，仅用于识别有控件的外层候选数量。多个同层候选会报错；单个容器内的无标记多节不保证能识别。后续还检查 10 个不同题号和答案 | **保留或改为通用单节校验**。删除会放宽旧听力 HTML 的拒绝条件。选择器名称不能证明现存组合练习功能 |
| A04／3 旧字段读取 | `src-tauri/src/store.rs:175–187,230–237` · `retired_record`、`retired_draft`、`retired_document`、`add_record`；`store/backup.rs:64–78` · `validate_record` | 在 JSON 边界读取 `kind=suite`、`suiteId`、`suitePosition`、草稿键前缀 `suite:`、集合 `suites` 和历史 `children`。当前类型无对应定义。写入成绩入口仍调用，备份另有验证 | **迁移后简化**。保留只接受当前记录种类与单次身份的验证。旧字段若需继续识别，集中放在旧导入适配层。不能把旧标记直接抹掉，否则旧子成绩会被当成单篇 |
| A05／4 历史成绩 | `src-tauri/src/store.rs:199–206,248–250,419–427` · `read_records`、`list_records`、`export_workspace`；`store/backup.rs:49–56` · `snapshot` | 列表读和新备份导出在反序列化后排除 `retired_record`。同一边界同时影响听、读。当前原始库无被拦成绩，但旧库可以有 | **先清数据、封入口，再删过滤**。无替换时，父记录可能进入「全部」历史或导出且标签为空，旧子成绩可当听读正式记录。仅加 kind 白名单不足以识别 kind 仍为 reading 的旧子记录 |
| A06／4 草稿、旧中断和回放 | `src-tauri/src/store.rs:175–225,329–345` · `retired_document`、`read_documents`、`reading_replay_source`；`store/reading.rs:55–86,115–166,170–183` · `has_replay_source`、`prune_stale_drafts` | 通用文档读取/快照排除旧集合、设置归档和旧草稿。回放按 `annotations.id` 或 `review-plans.value.recordId` 查真实单篇来源。草稿维护故意避开旧标记，正常草稿仍按 30 天回收。打开／保存草稿另有拒绝分支 | **分拆职责**。回放来源校验及单篇回放批注删除继续保留；清理数据后可移除草稿过期 SQL 的旧套题豁免。仅删除过滤会让旧归档进入全量备份，旧草稿在未过期且题目身份命中时还可能出现在「继续」 |
| A07／5 桌面旧备份 | `src-tauri/src/store/backup.rs:107–145,176–182,193–234,278–284` · `prepare_restore`、`merge`、`preview_workspace_restore`、`apply_workspace_restore`、`read_workspace_backup` | 设置页上传原件或打开本机回退点时，先验原 checksum。过滤已识别旧成绩，并从旧父记录的 `children` 提取子 ID，排除相应批注和计划。相同 ID 有独立有效正式记录时优先保留，继续校验结构和预览 token。子 ID 仅用于排除关联文档，不展开放入历史。全为旧内容时拒绝 | **现阶段保留或集中移入独立转换入口**。直接删分支会使混合备份可能整包失败（旧父记录、旧 collections 或写入检查），并可能失去旧回放资料过滤。同时保留 checksum、去重、合并/覆盖和回退点机制 |
| A08／5 上游 v1/v2 成绩 | `src/domain/legacyImport.ts:20–47,72–82,138–165` · `legacyKind`、`normalize`、`legacyPracticeRecords`；`src/domain/legacyWorkspace.ts:158–169`、`src/features/Backups.tsx:45–73` | V2 先按同一记录 ID 合并摘要、详情和批注。V1/V2 再通过类型、显式标记及已知非空子数组剔除旧组合来源，正常记录规范化并保存 `raw`。没有把子篇拆成单篇的逻辑 | **保留在旧格式进口**，或停用该进口后整体删除。提前移除会使带阅读分类或 P1/P2/P3 ID 的旧数据被误投影成规范成绩，同时原字段藏进 `raw`。V2 结构校验与正常单篇兼容仍有用 |
| A09／5 上游 v2 草稿与归档 | `src/domain/legacyWorkspace.ts:18–30,61–101,104–120,213–255` · `legacyEnvelopes`、`recoveryDraft`、`readBackupInput`；`store.rs:184–187` | 草稿转换要求 `reading_draft` 并排除显式套题标记。回放计划只关联已接纳成绩。V2 通用归档仍把 `recovery.interrupted` 原样包装成 `settings/legacy-import:recovery.interrupted`，随后 Rust 过滤该记录；原始 `recovery.drafts` 等其他获准层依旧可能把旧形状藏在 settings 归档。各层仍先验原件和封套 | **可先消除重复包装**。在通过原始校验后跳过退役的归档层，实际 `archived` 计数只统计保存项；现有原版 v2 文件仍须识别该层，否则整包被拒。若保留旧草稿输入，转换有效单篇并防止原始套题条目经通用归档重新落库 |
| A10／4、5 统计与回放边界 | `src/features/Records.tsx:37–55,186–215`；`src/features/StudyOverview.tsx:32–95`；`src/domain/achievements.ts:52–53`；`src/services/banks.ts:82–117` | 调用方都是活的。前端用种类和题目映射当前成绩，无旧子记录的去重规则。历史 URL 按返回值 ID 查找。 `has_replay_source` 仍承担孤立批注／文章复习计划校验 | **保留正常查询**。在存储／导入边界保证输入，不为统计和 AI 各加一套同样的兼容判断 |
| A11／2 废弃模块盘点 | `src/`、`src-tauri/src/` 当前源清单及 `git diff --name-status a0a1a49..88cfd92` | 当前未发现无调用方的套题页面、模块或会话函数。旧提交中 `src/features/Recovery.tsx` 已删除。旧版本 `store.rs` 曾接受 `suite` kind 和 `suites` / `interrupted` 集合 | **无需删文件**。历史提交记录正常保留。现存 `retired_*` 都有调用方，不能按死代码归类 |
| A12／6 迁移 | `src-tauri/migrations/001_practice.sql:2–15`、`002_reading_writers.sql:2–7`、`004_backup_diagnostics.sql:2–9`；`src-tauri/src/store.rs:33–101` | 001–009 都未定义套题表、套题列或套题专用迁移。原先通过通用 JSON 记录和文档保存。001/002/004 仍是现有成绩、正常阅读草稿并发、备份所需 | **全部保留**。另行批准的本地数据清理使用事务或独立迁移，既有迁移不修改 |
| A13／7 测试和夹具 | `package.json:12–19`、`src-tauri/Cargo.toml`、`scripts/verify-release.mjs:1–36`、当前版本测试文件与 `#[test]`/测试配置搜索 | 未发现套题自动化测试、夹具目录或可执行的套题测试命令。资产检查测试主阅读题库和配套资源；`src-tauri/default-prompts/model-connection-test.md` 只是模型连接提示词 | **无废弃测试可删**。旧手工验收条目见文档部分。日后清理验证用合成资料，保留单篇及旧进口边界覆盖 |
| A14／9 正常命名 | `src/domain/types.ts:2,35–54,75–135`、`src/domain/listeningCatalog.ts:210–231`、`src/domain/scoring.ts:95–118`、`src-tauri/src/store/resources.rs:248–249`、`src-tauri/src/store/bank.rs:191–196` | P1/P2/P3、Cambridge Test、`listening-set` 多选计分、资源打包 `bundle`、目录/React `children` 都有现用调用方。口语的 sessionId 是本次口语会话和录音关联 | **保留**。删除会影响现有读题、听力浏览、多选评分、资源分发或口语录音 |

**过滤的覆盖上限。** `retired_record` 只查特定顶层 JSON 标记。历史行若顶层含 `children` 却无套题 kind/位置，普通读表本身不检 `children`；新写入和 V1 验证会拒绝。V1 对 `children` 提取的子 ID 只过滤关联文档，未单独排除同批另一条没有标记的顶层成绩。既有真实旧格式未覆盖的变体 **UNKNOWN**，建议仅凭明确字段和来源关系处理，避免按题名或题号猜删。另一个相邻问题是通用 `put_document` 和听力草稿结构允许额外 JSON 字段；本机草稿未发现旧标记。

## 3. 本机数据库只读检查

范围为 Windows 当前应用身份 `dev.ietls4pass.desktop` 的主数据库 `%APPDATA%/dev.ietls4pass.desktop/ietls4pass.db`。数据库版本 9，`PRAGMA quick_check` 返回 `ok`。以 `node:sqlite` 的 `readOnly:true` 打开，启用 `PRAGMA query_only=ON`，在读事务中检查原始表。绕过应用侧的 `list_records` 和会触发过期草稿清理的 `list_documents(drafts)`。以下均为结构和数量，没有输出用户答案、记录 ID、题库文件原文或密钥。

| 检查位置 | 实际结果 |
|---|---|
| `sqlite_schema` 与迁移目录 | 0 个套题专用表、列或索引 |
| `practice_records` | 1 条正式记录，kind 为 listening。旧 kind、套题 ID 前缀、非空 `suiteId/suitePosition/children`、已知嵌套套题形状均 0 |
| `workspace_documents` 的活跃草稿 | 阅读 2 条，听力 3 条；无套题标记或套题前缀。正常阅读 writer 2 条，旧套题前缀 0 |
| `workspace_documents.suites` | 0 条 |
| `workspace_documents.interrupted` | 5 条。4 条带非空顶层 `suiteId/suitePosition`，在各自 `readingTiming` 中也有同类字段，共 4 个不同的套题 ID。4 条均无非空作答。余下 1 条无套题标记，有非空作答。5 条均无待提交结果 |
| `annotations`、`review-plans` 与 `settings` | 当前无批注和复习计划，无 `legacy-import:*` 设置归档。本机无套题附属回放文档可另清 |
| `workspace_backups` | 0 个本机回退点。外部 JSON 备份和其他设备的数据库未提供，内容 UNKNOWN |

打开应用列表不会显示 4 条旧套题归档，原因是读边界过滤且旧页面已删除。**过滤没有删除物理记录**。移除该过滤后，当前用户历史不会凭空出现套题成绩，现存归档却可被全量备份重新带出。其他有旧成绩的库会有 A05 所列风险。附属批注查不到可用源仍应被拒绝。

默认阅读题库另行只读抽查了全部索引篇目：239 篇（P1 74、P2 78、P3 87），全部通过当前读取路径找到单个 `exam.passage.blocks`，未见上述套题字段。自备旧 HTML 的范围与形状没有全量验证，条件可达问题仍存在。

## 4. 文件清理与实施顺序建议

以下步骤等待确认。兼容码是否最终删除取决于未来是否继续支持旧备份与原版导入。

1. **先修单练习单位入口。** 最小范围是 `src/domain/bankSource.ts:285–343`、`src/services/folderBanks.ts:128–156`。阅读旧 HTML 要明确拒绝已识别的多篇内容；保留单篇正文、多个题组和正常表格。听力现有多容器拒绝继续回归。若同时收口 `store.rs::put_document`，确认正常页面仍使用专用草稿写入，并保持备份的合法草稿恢复可用。
2. **再做一次性数据清理。** 由用户决定是否处理本机 4 条带标记归档。先只读生成分组计数并保留可恢复副本，再用同一事务清除经明确标记确认的历史记录及唯一归属于它的批注、复习计划、草稿和 writer。该库预计只命中 4 条归档。保留那条无套题标记且有作答的旧归档，除非用户另行确认。被多个记录复用的 ID、无法证明来源的内容不猜删；遇到新旧 ID 冲突先报告。重复执行应为零变更。若其他库存在旧备份回退点，先计数和验证，原始备份保留校验完整性，由入口策略决定是转换或拒绝。既有 SQL 迁移按原样保留。
3. **明确外部导入政策后缩小兼容面。** 保留旧导入时，将 A07–A09 限定在受控读档／转换入口，先校验原件，排除确凿旧格式后再校验新数据，显示跳过的成绩/草稿/归档数量。正常备份、历史和 AI 只接收合格记录。若要完全移除旧套题判断，须先为旧混合备份选「显式拒绝」或「一次性转换为新版本」策略。因为新旧桌面包同叫 `ietls4pass-backup-v1`，仅看 format 不能隔离；要靠结构预检或新的格式契约。继续允许旧子成绩进入的宽松投影必须封住。明确停用原版 v1/v2 导入后，才可删除 A08/A09 的整条旧转换路径，并更新可导入格式说明。
4. **最后拆除读写时的兼容分支。** 只有在数据清理及入口策略生效后，才能从 `read_records`、`read_documents`、`prune_stale_drafts`、专用草稿 open/save 和 `has_replay_source` 移出旧标记判断。保留正确科目、单次身份、writer/revision、合法来源、普通过期草稿清理及当前评分流程。未清理而跳过过滤情况下，保持现有隔离。读／导出不应借机无提示篡改数据。
5. **回归确认。** 在隔离库用合成夹具验证同一份新旧混合备份、仅旧备份、旧父子 ID 与合法同 ID、无标记普通归档、回放关联、幂等恢复与回退。一份单篇与一份明确多篇的 HTML 应分别可练与不可练。测试正常阅读暂停、继续、提交、历史评分和复习计划，以及听力按 Test 浏览后只提交一个 Section。最终复核数据库、统计、备份和新写入边界。若回归失败，保留隔离过滤和原始副本，等待修正规则。

**可立刻从后续设计工作移除的内容**为 AI 适配器/DDL 中的重复旧套题判断及过时的人工验收描述。**可以优先清的实现**为验证原始 v2 后又包装必被拒绝的 `recovery.interrupted` 归档，前提是保留原件校验、报告计数和已有备份入口行为。**暂不能直接删**的是正常读档/恢复所依赖的筛选、合法回放源校验和既有迁移。现有数据无套题专用表可删。

## 5. 文档清理清单

| 文件与行号 | 来源与建议 |
|---|---|
| `docs/ai-teacher-design/01_S0_DATA_CONTRACTS.md:51–52` | 「排除旧套题标记」「排除套题及其子成绩」来自当前真实的 Rust 过滤及旧导入，但放在适配器合同容易造成重复建设。改为「已接纳的正式 Section 成绩」「已接纳的正式 Passage 成绩」，按 ID 取原生记录。AI 不读取备份原件及退役数据 |
| `docs/ai-teacher-design/02_S0_DATABASE_DESIGN.md:140` | 「旧套题和未完成状态不建立索引」混合了两层职责。改为「只对来源服务已接纳的正式完成记录建索引；未完成状态不索引」。候选 DDL 当前无套题字段，保留 |
| `docs/ai-teacher-design/00_ARCHITECTURE.md:7–10,30–34`、`10_IMPLEMENTATION_TASKS.md` | 可在设计阶段总边界处列四个正式单位，注明旧数据兼容只在宿主应用边界。只有人工确认后更新并恢复 S0-E01。教师测试覆盖正常四科，不新增套题 fixtures 或适配器 |
| `docs/ai-teacher-audit/06_DATABASE_AND_HISTORY.md:59–61`、`10_GAPS_AND_RISKS.md:18` | 是有代码支撑的现状证据。保留历史证据；清理获批完成后追加日期、实际仍保留的导入过滤范围与本报告链接。区分 0 条套题成绩、4 条旧归档与其他库 UNKNOWN |
| `docs/migration-status.md:7,29,34–36` | 注释内旧功能及「子篇回放仍可读」「套题计时详情」「套题去重」等状态已经过时。去除旧注释和当前功能声称，保留单篇、正常历史及旧进口的实情 |
| `docs/IETLS4PASS-MIGRATION.md:72–75,142,176–194,206–207,232–233`；`docs/change-log.md:15–24` | 前者是旧范围、迁移步骤、验收和实体规划。若保留原版迁移记录，明确历史语境和失效段，不把它作为后续工作。变更日志是过去状态，保留记录并在新变更中说明已停用 |
| `docs/data-contracts.md:134–153`、`docs/acceptance.md:56–58` | 目前描述备份过滤本身是正确的。按获批准的保留/转换/拒绝政策再更新，并保留普通单篇备份验收。旧混合备份如仍支持，应移入过渡验收 |

## 6. 检查范围与限制

- 读取 `src/app/App.tsx`、`src/services/desktop.ts`、`src/services/banks.ts`、`src/services/folderBanks.ts`、`src/domain/{types,scoring,bankSource,legacyImport,legacyWorkspace,records,achievements,listeningCatalog}.ts`、`src/features/reading/`、`Library.tsx`、`Listening.tsx`、`ListeningSection.tsx`、`Records.tsx`、`StudyOverview.tsx`、`Backups.tsx`。核对路由、查询、评分、输入输出和具体调用方。
- 读取 `src-tauri/src/main.rs`、`store.rs`、`store/{reading,listening,backup,bank,resources}.rs`、`src-tauri/migrations/001–009`、`src-tauri/tauri.conf.json` 及注册权限。查询版本文件、测试清单、旧提交的文件差异和审计/设计文档。关键词扩展至父子成绩、草稿、中断归档、旧 HTML 和实际 bundle 语义。
- 执行 `rg` 多组源码检索、`git ls-files` 及 `git diff --name-status`。用 `node:sqlite` 做只读检查，`node scripts/verify-release.mjs --assets-only` 通过（239 篇，238 份解析，4 张题图）。另按主程序的题目路径解析 239 个文件，仅统计结构。
- 没有编译、调用业务 IPC、执行桌面导入、修改或删除任何练习/题库数据，也没有调用模型。真实外部旧备份、各用户库及旧 HTML 缺口的运行时表现仍待隔离验证。
