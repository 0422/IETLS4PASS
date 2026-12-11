# 10 · 实施任务清单

本页供审核后排期。每项的「文件」是拟允许变动范围，`（新）` 标记计划新增，名称可由评审确认。各切片可修改直接关联的测试夹具和同页设计文档。业务实现、生产迁移和远端调用均须在新阶段获批。现有 DB 设计、原生题库文件和其他 AI 入口属于回归边界。

## 顺序

`S0-E01 → E05 → E02 → E03 → E04 → E06`。`E07` 在 E01／E05 确认后可并行设计。`S1-E01` 在 E01／E02／E05 就绪后着手，`S1-E02` 在 E05／E06／E07 与 S1-E01 后定版。S1-E03、E04、E05 依序集成。所有新业务都在功能开关后落地，原生模块仍可单独运行。

## S0-E01 · 统一学习记录适配器

- **目标、依赖**　第一项工程任务。以宿主已接纳的听力 Section、阅读 Passage、口语 Session、写作 Task 提交为输入，产出统一 ID、完成时间依据及原生事实。依赖 S-1 验收和对 ID 的人工确认。宿主负责备份恢复及历史格式准入。
- **文件**　（新）`src-tauri/src/ai_teacher/contracts.rs`、`adapters.rs`、`mod.rs`，及上层 Rust 模块声明。（新）`src/domain/aiTeacher/contracts.ts`、`src-tauri/tests/teacher_attempts.rs`。现有各科业务代码只读。
- **接口、数据**　纯适配 `adapt_attempt(nativeOrigin, nativeRecord) → LearningAttempt | AdapterIssue`。统一 ID、时间来源、原生科目专属字段见 [01](01_S0_DATA_CONTRACTS.md)。无数据库、UI 或 IPC 变化。
- **测试、验收**　四科正式记录夹具分别验证唯一练习单位、两次同题、跨来源原生 ID 重名、字段缺失及有歧义时间。未完成口语和草稿不建索引。ID 在重试和恢复后稳定，原记录无写入。使用宿主提供的已接纳记录夹具。
- **风险、回退**　口语完成时间近似、原生旧值字段不统一。显式缺失与来源标记；回退适配模块和其测试。

## S0-E02 · 构建和读取证据

- **目标、依赖**　基于 E01/E05 生命周期契约提供版本化快照、脱敏投影、资源许可和验证回退。
- **文件**　（新）`src-tauri/src/ai_teacher/evidence.rs`、`src-tauri/tests/teacher_evidence.rs`、`src/domain/aiTeacher/evidence.ts`。数据持久层由 E03 加入，当前可用内存假仓库。
- **接口、数据**　`build_snapshot(attempt, evidence)`、`resolve_evidence(attemptId,evidenceId)`、`project_allowed_evidence(snapshot,scope)`。JCS、哈希、权限、降级见 [03](03_S0_EVIDENCE_AND_VERSIONING.md)。
- **测试、验收**　构造可重现摘要、缺题源、题源改变、状态和权限冲突、引用不可定位、路径穿越。访问范围只含该尝试和快照。
- **风险、回退**　哈希跨语言、旧资源可变。用固定向量和未知标识；回退关停教师读取，保留原生资料。

## S0-E03 · 增量数据库与备份

- **目标、依赖**　E01/E02/E05 稳定后加入统一索引、快照、任务、报告、观察和事务。候选结构与备份策略须获人工确认。
- **文件**　`src-tauri/src/store.rs`、（新）`src-tauri/migrations/010_ai_teacher.sql`、（新）`src-tauri/src/ai_teacher/repository.rs`、`src-tauri/tests/teacher_db.rs`；备份仅在 V2 获批后改 `src-tauri/src/store/backup.rs`。
- **接口、数据**　`ensure_attempt`、`find_snapshot`、`insert_job`、`claim_job`、`commit_report` 等内部接口按 [02](02_S0_DATABASE_DESIGN.md) 实现同事务幂等、外键和版本分配。V1 继续兼容。
- **测试、验收**　DB01–DB06；用临时库做注入故障与恢复。执行前后原生数据摘要保持一致，任务运行中其他业务可写。
- **风险、回退**　Schema 旧版程序拒绝 v10。失败回滚保持 v9；上线后关特性并使用兼容 v10 的构建，人工确认才恢复迁移前副本。

## S0-E04 · 分析作业运行框架

- **目标、依赖**　E03/E05 完成后实现异步作业、租约、恢复、进度、取消；先用假模型。
- **文件**　`src-tauri/src/main.rs`、（新）`src-tauri/src/ai_teacher/jobs.rs`、`commands.rs`、`src-tauri/tests/teacher_jobs.rs`，`src/services/desktop.ts` 的 teacher 子封装。正式首页/练习页不在此项修改。
- **接口、数据**　发布 prepare/start/get/cancel/list/get_evidence IPC 候选，JobState、requestId、lease、scope 按 [04](04_S0_LLM_AND_JOB_SYSTEM.md)。查报告只读。
- **测试、验收**　过期授权、并发、终态 CAS、进度、超时、重启，未确认风险时模拟服务请求计数不增加。原生提交不等后台。
- **风险、回退**　可能投递后崩溃与多扣费。默认需用户澄清重试；关闭 worker 后保留记录和已存报告。

## S0-E05 · 报告协议与语义验证

- **目标、依赖**　以 E01 的事实和 ID 类型为底座，定义可演进并可交叉验证的协议。
- **文件**　`src-tauri/src/ai_teacher/contracts.rs`、（新）`report_validation.rs`、`src/domain/aiTeacher/contracts.ts`、（新）`shared/contracts/ai-teacher/schemas/session-analysis.v1.json`、`src-tauri/tests/teacher_report.rs`。
- **接口、数据**　`SessionAnalysisReport`、`validate_candidate`、`validate_report`。TS/Rust JSON 形状、照录评分、引用校验和版本由 [01](01_S0_DATA_CONTRACTS.md) 定义。
- **测试、验收**　四科扩展 fixture roundtrip、field 版本、假证据、客观事实和历史兼容。无一条未校验候选进入报告层。
- **风险、回退**　跨端类型漂移、历史报告增加字段。存 schemaVersion，拒绝无支持版本的写入；回退显示旧版与保留原记录。

## S0-E06 · Prompt 和模型调用

- **目标、依赖**　E04/E05 通过后加入独立教师类型分支，使用现有 Prompt 和文本客户端。
- **文件**　`src-tauri/src/store/prompts.rs` 的文档键及只读装配；`src-tauri/src/store/ai_models.rs` 仅复用连接读取；`src-tauri/src/llm/openai_compatible.rs` 的共享调用能力；（新）`src-tauri/src/ai_teacher/model.rs`、`src-tauri/tests/teacher_model.rs`。现有 speaking Prompt 与业务逻辑不作内容更新。
- **接口、数据**　`assemble_teacher_prompts`、`analyze_reserved_scope`、模型 JSON 能力标记和内容哈希/配置指纹。结构化失败按 [04](04_S0_LLM_AND_JOB_SYSTEM.md)。
- **测试、验收**　仅用本地模型模拟。更换 Prompt/模型新任务生效，已确认任务不漂移；所有限额、修复和 payload 白名单可验证；考官旧入口不变。
- **风险、回退**　远端授权、敏感信息和费用。关教师外发开关，本机事实模式继续，考官连接保留。

## S0-E07 · 薄弱点版本

- **目标、依赖**　E01/E05 后落听力初版和跨科预留，允许基本事实和证据支持的候选并存。
- **文件**　（新）`src-tauri/src/ai_teacher/taxonomy.rs`、`shared/contracts/ai-teacher/taxonomy/listening.v1.json`、`src-tauri/tests/teacher_taxonomy.rs`。
- **接口、数据**　`resolve_code(version,code)`、`validate_observation`，分类见 [05](05_S0_TAXONOMY.md)。
- **测试、验收**　同名旧码、错题型、假证据和重分析重复计数。拒绝不适用码，能查旧版本，不产生长期诊断。
- **风险、回退**　分类过细、模式不清。试行先积累观察，后续加新版本，旧标签保留，撤销 UI 聚合。

## S1-E01 · 听力输入投影

- **目标、依赖**　E01/E02/E05 后接本地题源、评分和媒体元数据；迟于 E03 的完成项可先用内存仓库审查。
- **文件**　`src/domain/listeningExport.ts`、`src/features/ListeningSection.tsx` 的加载凭据/投影所需最小变更；`src-tauri/src/store/bank.rs` 的可信读取摘要；（新）`src-tauri/src/ai_teacher/listening.rs`、`src-tauri/tests/teacher_listening_input.rs`。
- **接口、数据**　`ListeningAttemptAnalysisInput` 和加载包装 `teacher_open_listening_source`。提供原生题号、分类、答案、资源、缺失和加载凭据。详细规则见 [06](06_S1_LISTENING_DESIGN.md)。
- **测试、验收**　地图等六类、旧 HTML、缺证据、均对、均错、组内部分得分；TS/Rust 固定投影一致且不改现有 scoring。
- **风险、回退**　题源变化和识别失败。降级到参考或仅原始事实，回退凭据读取无需动旧记录。

## S1-E02 · 听力教师 Prompt 与模型契约

- **目标、依赖**　E05/E06/E07 与 S1-E01 完成后形成按题候选并具备证据校验。
- **文件**　（新）`shared/contracts/ai-teacher/schemas/listening-candidate.v1.json`、`src-tauri/default-prompts/ai-teacher-system.md`、`src-tauri/default-prompts/ai-teacher-listening.md` 和模型夹具；在 `store/prompts.rs` 中注册两键，`ai_teacher/listening.rs` 和 `model.rs` 适配验证。
- **接口、数据**　`ListeningModelCandidateV1`、共用系统及听力 Prompt、`modelEvidence`。见 [07](07_S1_PROMPTS_AND_SCHEMAS.md)。
- **测试、验收**　非法 JSON、伪证据、分数篡改、只剩已存成绩、全对。可验证，不擅补原文或秒点。
- **风险、回退**　模型输出温度、提示词注入影响。禁用工具，校验、拒绝或降级。关闭远端科目策略可回退。

## S1-E03 · 听力任务执行集成

- **目标、依赖**　S0 公用任务及 S1-E01/E02 可用后，从已保存听力 ID 安排教师任务、保存报告。
- **文件**　`src/features/ListeningSection.tsx` 提交成功回调、`src/services/desktop.ts`、`src-tauri/src/main.rs` 及 `ai_teacher/listening.rs`、`commands.rs`、`repository.rs`；（新）`src-tauri/tests/teacher_listening_flow.rs`。若加入原生删除/恢复对教师索引的清理，仅改 `store.rs` 的相应事务。
- **接口、数据**　`teacher_capture_listening_evidence` 和既有候选队列接口，串起按原生 ID 读取、Scope、报告和观察。
- **测试、验收**　提交成功与失败、快照并发、重试、重启、同 Section 多次均通过。原生交卷从不依赖教师写入。
- **风险、回退**　新 IPC 出错拖慢交卷。提交后独立捕获，教师按旗标停止，无修改原生记录。

## S1-E04 · 听力结果与历史 UI

- **目标、依赖**　S1-E03 后接即时成绩、查看、全局历史、分析版本和证据定位。
- **文件**　`src/features/Listening.tsx`、`ListeningSection.tsx`、`Records.tsx`、（新）`src/features/aiTeacher/ListeningAnalysisPanel.tsx`、`src/services/desktop.ts`、对应 CSS 和 UI 测试，不调整主侧栏。
- **接口、数据**　教师查询键、`mode=result&attempt=…`、`/records/:id?view=analysis&report=…`，交互见 [08](08_S1_UI_DESIGN.md)。
- **测试、验收**　手动分析、确认范围取消、音频 seek、结果完整、同节历史匹配、缩放和窄窗。已存报告可离线打开。
- **风险、回退**　生存期或跨记录 UI 缓存。以 attemptId 分区，关 UI 开关回到原成绩，数据保留。

## S1-E05 · 验收和上线准备

- **目标、依赖**　其余 S0/S1 和 S-1 遗留的隔离验证准备完成后，验证真实交互、模型模拟和回归。
- **文件**　teacher 单元／集成／桌面夹具及本设计目录的验收记录，按 [09](09_TEST_AND_ACCEPTANCE.md)；任何发现的现有功能变更按缺陷另行确认。
- **接口、数据**　验证上述全部 IPC、数据库、V1备份、批准后才验证 V2 恢复。
- **测试、验收**　保留封闭环境记录、状态、request counts、DB 摘要和原生数据验收。旧报告可读，S1 幂等并完整追溯，桌面运行与静态验收分开。
- **风险、回退**　缺真实授权或设备缩放未覆盖。保持关闭外发或仅内部验证，阻塞项清晰标注，等待批准再上线。
