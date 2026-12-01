# S0-E04/E06 · 教师任务、Prompt 与模型调用

本文件为候选实现规格。当前 `src-tauri/src/llm.rs::{generate_llm_text,test_ai_model}` 与 `llm/openai_compatible.rs::complete` 是文本路径。`src-tauri/src/store/prompts.rs::compose` 加载顺序文档、模板替换及冲突用 revision。`ai_models::load_text_model` 读当前模型和参数。全部沿用已有配置存储，口语考官和转写继续用原命令。 [现状](../ai-teacher-audit/07_AI_INFRASTRUCTURE.md)。

## 候选 IPC 与授权时序

| 命令，均未实现 | 请求 | 响应及规则 |
|---|---|---|
| `teacher_prepare_analysis` | `{attemptId,mode,preferredSnapshotId?}`。首次可由原生记录键解析为统一 ID，随后显式传 ID | `{previewId,attemptId,snapshotId,mode,quality,missing,scope,expiresAt}`。scope 列证据类别/数量、实际目的地、预计上限。无模型调用，可从只读原生记录建预览；长期证据可在独立本地捕获路径写入 |
| `teacher_start_analysis` | `{attemptId,previewId,requestId,confirmExternal:boolean}` | `{jobId,state,version,reused}`。预览绑定模式、用户同意范围、配置/目的地、模型、Prompt 指纹和 native.digest。重复 requestId 按同摘要幂等返回；作用域变化返回冲突/重新预览 |
| `teacher_get_job` | `{attemptId,jobId}` | `{state,phase,revision,version,retryAt,errorCode,reportId}` 的稳定投影，无原始模型正文。客户端见分析状态，不窥探请求内容 |
| `teacher_cancel_job` | `{attemptId,jobId,revision}` | 当前终态或更新后的状态。已完成不会抹除报告。取消传输只属尽力，已发请求可能有费用 |
| `teacher_list_reports` | `{attemptId,cursor?,limit?}` | `{reports,nextCursor,activeJob,lastJob}`。报告按版本倒序返回 ID、时间、模式和证据等级，分页上限 50；后两项仅首屏返回摘要（可空），让重开页面在没有旧 jobId 的情况下恢复状态 |
| `teacher_get_report` | `{attemptId,reportId}` | [报告协议](01_S0_DATA_CONTRACTS.md)。证据阅读另用 `teacher_get_evidence({attemptId,reportId,evidenceId})`，后端验证归属，输出允许的短数据和验证过的定位 |
| `teacher_open_listening_source` | `{bankId,examId,section}`，应用解析目录与文件 | `{text,captureToken,sourceHash}`。复用题库路径许可，token 只对应这次加载，正文仍由现有前端解析。无法建立 token 时允许正常阅读 |
| `teacher_capture_listening_evidence` | `{nativeRecordId,captureToken}` | 成功返回 `{attemptId,snapshotId}` 或可降级原因。token 来自实际加载版本的短命本地见证，外发不可用 |

IPC 不暴露自由拼装 system 指令、路径读取、模型配置或密钥。重复 start 先在对应尝试下查 requestId，核对原 previewId 与请求摘要；精确重放返回原任务及其状态，即使原预览已过期也不再派发。新 requestId 才校验当前预览和许可。重新分析用同一 prepare/start 接口及新 requestId；若保留原证据，显式传 preferredSnapshotId。只想打开已保存报告不得触发任务。ID 均需属于当前工作区和同一尝试。建议命令注册在现有 `main.rs`，新增业务服务与 `desktop.teacher` 包装见 [实施任务](10_IMPLEMENTATION_TASKS.md)。

## 状态机和恢复

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: 领取租约
    running --> queued: 本机任务崩溃并安全恢复
    running --> retry_wait: 可证明安全的暂时失败
    retry_wait --> running: 到期重新领取
    running --> succeeded: 事务内校验并写报告
    running --> failed: 不可恢复或有限次数耗尽
    running --> interrupted: 外发结果不明 / 权限失效
    queued --> interrupted: 外发确认过期
    retry_wait --> interrupted: 外发确认过期
    queued --> canceled
    retry_wait --> canceled
    running --> cancel_requested
    cancel_requested --> canceled
```

- 进度以 `queued → preflight → requesting → validating → saving → done` 标签呈现，无虚构百分比。每次可见状态变化递增 revision；活跃时客户端每秒轮询，隐藏时降低轮询，终态停止。关闭结果面板不取消任务。失败显示经过净化的原因，核心业务错误码见 [06](06_S1_LISTENING_DESIGN.md)，另有 `MODEL_UNAVAILABLE` 和 `RATE_LIMIT`。已排队授权丢失或模型配置变化时可转 interrupted。界面的「等待重新确认」是 interrupted 的可选操作，需开新任务。
- Worker 在程序实例里默认单并发。领取短事务使用 lease_token 和 lease_until，候选每 10 秒续租 30 秒，崩溃后等待到期。每次领取、续租和事务落盘都以 state+token+revision 比对，旧 worker 不能提交。文件读、模板组装、等待模型和结构校验均在锁外执行。正式保存通道与教师任务争锁应有忙重试而非保持事务等待。
- **本地任务**崩溃后可安全重新排队，终态不上队。**远端任务**发请求前提交 `dispatch_state=maybe_sent`；崩溃时已有此标记而未写结果则转 interrupted。尚未发送但用户授权只在进程内，也转为需重确认的 interrupted。不会因刷新界面、开机或超时而再次扣费。服务重启恢复时同样清掉过期租约，复查原生记录、恢复代次、用户同意与模型配置。
- **自动重试**只给本地暂时失败或可确认为未送达/被拒收的暂时请求，远端限同授权范围和次数。例如明确无外发、或已收到允许重试的限流响应、遵 Retry-After 和本地总耗时。候选最多两次执行尝试，2–10 秒退避。401/403、配置变动、权限不足、非法 schema 不能无限自动重试。网络断开/超时无法证明远端未接收，返回 interrupted。服务端幂等键是否生效属 UNKNOWN。
- **有限修复**单次任务的模型请求预算候选至多 2 次，其中至多一次用于结构修复。仅对返回是 JSON 但可归类为 schema 结构偏差，且仍在有效授权/预算内，重发同一原始允许输入及简短错误码，不拼回未过滤的坏输出。伪造证据 ID、归属不符、输出泄露迹象直接拒绝并记安全错误。恢复、重试与修复共用远端硬上限。
- 取消与保存竞态由终态 CAS 决定。仍 queued/retry_wait 可直接取消，running 先置 cancel_requested，取消 future 或丢弃晚到回复。删除原尝试/覆盖恢复同时令租约失效。任务成功、报告和观察一起提交；没有成功标记的半成品不可读。原生提交不等待本流程。[数据库设计](02_S0_DATABASE_DESIGN.md)。

## Prompt 版本、权限和 I/O

- 教师候选文档 `ai-teacher-system.md`、`ai-teacher-listening.md` 使用现有 Prompt 编辑器和版本冲突校验，可沿用 Markdown 加载器。教师入口固定选择对应策略与业务文档，普通口语 `generate_llm_text` 继续读它原本的 system 和 speaking-examiner。教师安全限制由应用代码和 schema 强制，用户自定义 Prompt 不能扩大外发范围或伪造证据。
- 每次入队固定已渲染 Prompt 指纹、schema/taxonomy/adapter/截断策略版本、活动连接安全指纹、已获准的 evidence IDs 和 model 参数。Prompt 哈希以规范化段落字节及顺序计算。候选将使用的模板快照与报告保存在本地、单独权限控制，绝不把密钥写入版本。对可重启的任务，缺对应快照则失败而不改用新版。考官仍会在下一次请求读取最新保存 Prompt。
- 用户确认作用范围为 `previewId + snapshotId + inputHash + destination + mode`，内存授权有有效期（候选 10 分钟）。刷新模型或 Prompt 后重新预览，修改参数不绕过批准。远端须为已审核的 HTTPS 连接，测试可用本地受控假服务；同一会话启用考官 ASR 不代表同意教师发送第三方内容。
- 可在教师适配器探测/配置支持时发送 provider 严格输出格式，否则要求单一 JSON，并在 Rust 做路径级校验。提供商实际支持 UNKNOWN。当前公开 `TextCompletion` 只含字符串、模型、finishReason；新增建议独立教师 DTO，不改现有对话响应。不给模型媒体原始位置、任何工具执行权限或完整原题抓取对象。
- 候选预算为一次听力 Section、请求输入最多 24 KiB 的经授权文本、输出 max_tokens 4096、硬限响应 128 KiB、总任务 180 秒，单调用 timeout 取该配置和剩余预算较小者。先用本地证据检索裁剪，每处排除记许可或预算缺失。预案不足时可用 local_rules 渲染判分事实，不暗中切换不同服务商。
- 只记录 jobId、阶段耗时、错误码、请求次数、供应商逻辑标签、模型/版本、输入摘要、许可类别和可用的 usage。响应未给 token/费用则 null，估算要标记来源。失败响应原文、音频、用户原文、API Key 不进日志；用途所需的问题文本仅在有权材料和正式快照。升级工作流前明确 retention 及删除策略。 [听力 Prompt 和校验](07_S1_PROMPTS_AND_SCHEMAS.md)。
