# IETLS4PASS · S0/S1 架构与决策

2026-11-28。**S-1 为实查验收，S0/S1 为待审核设计**。本文的新增表、命令、模块、Prompt、策略和阈值均为候选。本次没有实施业务或执行迁移。

## 范围和真实基线

- S-1 的主侧栏已真实显示四科题库、AI教师、能力提升、学习资料及底部入口。季度新题在口语题库内，Prompt 位于设置。具体 PASS、BLOCKED 和 NOT TESTED 见 [S-1 验收](../../reports/history/ai-teacher/11_S_MINUS_1_ACCEPTANCE.md)。
- 现存 Schema 9。听读正式成绩在 `practice_records`，口语会话/附件和写作提交在 `workspace_documents`。四科列表是 React 查询投影。听力题库及句级时间来自本地导出，题号、解析页和句音频没有跨全库的固定对应。见 [数据库审计](../ai-teacher-audit/06_DATABASE_AND_HISTORY.md) · [听力审计](../ai-teacher-audit/02_LISTENING_MODULE.md) · [数据矩阵](../ai-teacher-audit/09_DATA_AVAILABILITY_MATRIX.md)。
- 教师系统的输入由宿主应用接纳，练习单位为听力 Section、阅读 Passage、已完成且含用户作答的口语 Session、写作 Task 提交。历史格式辨识与恢复由宿主数据边界负责。见 [数据契约](01_S0_DATA_CONTRACTS.md)。
- 现存 LLM 读取当前模型配置及 Markdown，通过 Rust OpenAI-compatible 文本适配器发请求。口语考官使用该路径，ASR 和 Kokoro 独立。S0/S1 使用新的教师业务入口，保留考官的消息格式、Prompt 组合与调用行为。设置中的新位置沿用现有 `PromptDocuments`。见 [AI 审计](../ai-teacher-audit/07_AI_INFRASTRUCTURE.md) · [前次上下文](../ai-teacher-audit/12_AI_TEACHER_CONTEXT.md)。
- S1 只落到单次听力 Section 分析。阅读、口语、写作先定义契约及适配边界。学习诊断聚合、专项训练、学习计划模板及模型评分的完整业务为后续阶段。见 [原接入点](../ai-teacher-audit/08_UI_AND_INTEGRATION_POINTS.md) · [风险审计](../ai-teacher-audit/10_GAPS_AND_RISKS.md)。

## 模块边界和关键数据流

```mermaid
flowchart LR
    Practice["现有练习提交"] --> Native["原生正式成绩 / 文档"]
    Native --> Adapter["S0 科目适配器 · LearningAttempt"]
    Catalog["当前题库与可验证的呈现版本"] --> Evidence["证据快照与引用白名单"]
    Adapter --> Evidence
    Evidence --> Preview["范围预览 · 外发许可"]
    Preview --> Jobs["SQLite 任务队列"]
    Jobs --> Rules["本地客观事实与初步证据"]
    Jobs --> LLM["授权后调用文本模型"]
    Rules --> Valid["合并与双层校验"]
    LLM --> Valid
    Valid --> Report["版本化报告与薄弱点观察"]
    Report --> UI["本次结果 / 指定历史尝试"]
```

1. **成绩先保存。** 继续用 `commit_listening_section`、`save_record`、`save_speaking_session`、`put_document`。按需幂等建立索引，统一 ID 指向既有记录，现有成绩/草稿和页面可独立工作。
2. **证据先固定。** 每次分析绑定完成记录的内容摘要、一个不可变证据快照、已批准的外发清单和 Prompt 版本。历史只有当前题源时明确降级，对已知变化的题面拒绝合并。图像或音频未获授权时仅保留本地引用。
3. **人工触发。** 结果页和历史页用传入的尝试 ID 查询，不以最近一次提交代替。可先做本地基础分析。外部发送需单独确认准许的证据及目的地。外部调用从结果页生命周期分离，允许返回后继续同一任务。
4. **后台短事务。** 数据库负责去重、领取、提交和版本号。LLM 请求期间释放锁，持有有限租约。模型只返回解释候选，Rust 文件/证据链和已保存的判分决定最终事实。结构校验与语义校验成功后，报告与观察同事务提交。
5. **为长期聚合留事实接口。** 将题型、观察级别、尝试 ID、完成日期和题源版本保存为可查询字段。重复原题和证据不充分的观察不能被直接升级为长期薄弱点。

## 设计评审必须确认

| 决策 | 当前候选 | 待确认的影响 |
|---|---|---|
| D1 外发默认与资源权利 | 本地优先，按任务披露目的、提供商和字段。S1 外发仅白名单短文本，第三方题干、解析及原文默认不外发，权利及个人授权均须通过；图像、音频在 S1 不传 | 有权传的内容、保留政策和用户告知。UNKNOWN |
| D2 证据留存和体积 | 结构化快照 + 本地内容哈希。短文本受限拷贝，媒体默认引用，敏感拷贝与带证据备份另选 | 磁盘配额、删除保留周期及是否允许题库片段入备份 |
| D3 任务和重试 | 手动发起。一次最多一任务/尝试。请求已发送且结果未知时暂停，用户明示后重新分析。结果从助手候选验证再入库 | 费用预算、可接受延迟、中止未完成的供应商请求能力。UNKNOWN |
| D4 数据库与回退 | 用候选 Schema 10 加表。功能关闭回退至现有业务，旧二进制遇版本 10 会拒绝打开 | 发布前回退流程、V1/V2 导出兼容和允许存档范围 |
| D5 结果协议与教学口径 | JSON Schema 2020-12 作为公共契约，Rust 做全量语义校验。S1 不给 IELTS 官方 Band，心理过程只能标为待验证 | 运行时 schema 校验依赖的选型、分类词表命名与学习诊断升格阈值 |

唯一原生事实源是已有记录，因为历史题面可能不可重建。候选默认参考 [统一契约](01_S0_DATA_CONTRACTS.md)、[数据库](02_S0_DATABASE_DESIGN.md)、[证据与版本](03_S0_EVIDENCE_AND_VERSIONING.md)、[任务与 LLM](04_S0_LLM_AND_JOB_SYSTEM.md)、[听力端到端](06_S1_LISTENING_DESIGN.md)。

## 第一项工程任务

批准设计后先做 **S0-E01 纯数据适配器和现有题库/历史脱敏夹具**。交付可重复验证的身份规则、时间和答案缺失处理、听力已存分边界与同题多次尝试。初始任务可以不改 Schema、不动界面、不调模型。验收与允许文件见 [实施任务](10_IMPLEMENTATION_TASKS.md)。
