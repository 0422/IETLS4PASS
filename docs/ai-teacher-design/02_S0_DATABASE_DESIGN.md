# S0-E03 · SQLite 增量迁移候选

**现状** `src-tauri/src/store.rs::Database::open` 在 WAL、busy_timeout 和单 Mutex 连接下执行 001–009，支持最高版本 9。真实表已记录于 [数据库审计](../ai-teacher-audit/06_DATABASE_AND_HISTORY.md)。旧成绩与文档继续由原生接口写入。下面是候选 `010_ai_teacher.sql`，仅用于评审。时间列单位为 Unix 毫秒，报告 JSON 的 UTC 时间为可读冗余。

## 候选 DDL

```sql
CREATE TABLE learning_attempts (
    attempt_id TEXT PRIMARY KEY NOT NULL,
    subject TEXT NOT NULL CHECK (subject IN ('listening','reading','speaking','writing')),
    native_store TEXT NOT NULL,
    native_id TEXT NOT NULL,
    native_digest TEXT NOT NULL CHECK (length(native_digest) = 64),
    adapter_version TEXT NOT NULL,
    question_key TEXT,
    capture_source_version TEXT,
    completed_at_ms INTEGER,
    completion_basis TEXT NOT NULL CHECK (completion_basis IN ('submitted_at','finished_updated_at','unavailable')),
    summary_json TEXT NOT NULL CHECK (json_valid(summary_json)),
    indexed_at_ms INTEGER NOT NULL,
    next_analysis_version INTEGER NOT NULL DEFAULT 1 CHECK (next_analysis_version > 0),
    UNIQUE (native_store, native_id),
    CHECK ((subject IN ('listening','reading') AND native_store = 'practice_records')
        OR (subject = 'speaking' AND native_store = 'speaking-sessions')
        OR (subject = 'writing' AND native_store = 'writing-submissions')),
    CHECK ((completed_at_ms IS NULL) = (completion_basis = 'unavailable'))
) STRICT;
CREATE INDEX learning_attempts_by_subject_time ON learning_attempts(subject, completed_at_ms DESC, attempt_id DESC);
CREATE INDEX learning_attempts_by_time ON learning_attempts(completed_at_ms DESC, attempt_id DESC);
CREATE INDEX learning_attempts_by_question ON learning_attempts(subject, question_key, completed_at_ms DESC);

CREATE TABLE learning_evidence_blobs (
    content_hash TEXT PRIMARY KEY NOT NULL CHECK (length(content_hash) = 64),
    byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 0 AND 1048576),
    data BLOB NOT NULL,
    created_at_ms INTEGER NOT NULL,
    CHECK (length(data) = byte_length)
) STRICT;

CREATE TABLE learning_evidence_snapshots (
    snapshot_id TEXT PRIMARY KEY NOT NULL,
    attempt_id TEXT NOT NULL REFERENCES learning_attempts(attempt_id) ON DELETE CASCADE,
    manifest_hash TEXT NOT NULL CHECK (length(manifest_hash) = 64),
    native_digest TEXT NOT NULL CHECK (length(native_digest) = 64),
    source_version TEXT,
    quality TEXT NOT NULL CHECK (quality IN ('at_attempt','current_reference','facts_only')),
    manifest_json TEXT NOT NULL CHECK (json_valid(manifest_json)),
    created_at_ms INTEGER NOT NULL,
    UNIQUE (attempt_id, manifest_hash),
    UNIQUE (snapshot_id, attempt_id)
) STRICT;
CREATE INDEX learning_evidence_by_attempt ON learning_evidence_snapshots(attempt_id, created_at_ms DESC);

CREATE TABLE learning_evidence_items (
    snapshot_id TEXT NOT NULL REFERENCES learning_evidence_snapshots(snapshot_id) ON DELETE CASCADE,
    evidence_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN
      ('question','user_answer','answer_key','objective_result','explanation','transcript_sentence',
       'image','audio','essay','cue_card','speaking_turn','annotation')),
    storage TEXT NOT NULL CHECK (storage IN ('copy','reference')),
    content_hash TEXT CHECK (content_hash IS NULL OR length(content_hash) = 64),
    blob_hash TEXT REFERENCES learning_evidence_blobs(content_hash) ON DELETE RESTRICT,
    locator_json TEXT NOT NULL CHECK (json_valid(locator_json)),
    policy TEXT NOT NULL CHECK (policy IN ('local_only','external_if_authorized')),
    PRIMARY KEY (snapshot_id, evidence_id),
    CHECK ((storage = 'copy' AND blob_hash IS NOT NULL AND content_hash IS NOT NULL AND blob_hash = content_hash)
        OR (storage = 'reference' AND blob_hash IS NULL))
) STRICT;
CREATE INDEX learning_evidence_items_by_blob ON learning_evidence_items(blob_hash) WHERE blob_hash IS NOT NULL;

CREATE TABLE ai_analysis_jobs (
    job_id TEXT PRIMARY KEY NOT NULL,
    attempt_id TEXT NOT NULL,
    snapshot_id TEXT NOT NULL,
    version_no INTEGER NOT NULL CHECK (version_no > 0),
    request_id TEXT NOT NULL,
    request_digest TEXT NOT NULL CHECK (length(request_digest) = 64),
    input_hash TEXT NOT NULL CHECK (length(input_hash) = 64),
    mode TEXT NOT NULL CHECK (mode IN ('local_rules','model')),
    state TEXT NOT NULL CHECK (state IN
      ('queued','running','retry_wait','cancel_requested','succeeded','failed','canceled','interrupted')),
    phase TEXT NOT NULL CHECK (phase IN ('queued','preflight','requesting','validating','saving','done')),
    dispatch_state TEXT NOT NULL CHECK (dispatch_state IN ('not_sent','maybe_sent','response_committed')),
    run_count INTEGER NOT NULL DEFAULT 0 CHECK (run_count >= 0),
    remote_count INTEGER NOT NULL DEFAULT 0 CHECK (remote_count >= 0),
    lease_token TEXT,
    lease_until_ms INTEGER,
    next_run_at_ms INTEGER,
    revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
    error_code TEXT,
    request_json TEXT NOT NULL CHECK (json_valid(request_json)),
    telemetry_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(telemetry_json)),
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    FOREIGN KEY (snapshot_id, attempt_id) REFERENCES learning_evidence_snapshots(snapshot_id, attempt_id) ON DELETE CASCADE,
    UNIQUE (attempt_id, request_id),
    UNIQUE (attempt_id, version_no),
    UNIQUE (job_id, attempt_id, snapshot_id, version_no),
    CHECK ((lease_token IS NULL) = (lease_until_ms IS NULL))
) STRICT;
CREATE UNIQUE INDEX ai_attempt_one_active_job ON ai_analysis_jobs(attempt_id)
    WHERE state IN ('queued','running','retry_wait','cancel_requested');
CREATE INDEX ai_analysis_runnable ON ai_analysis_jobs(state, next_run_at_ms, created_at_ms);

CREATE TABLE ai_session_reports (
    report_id TEXT PRIMARY KEY NOT NULL,
    job_id TEXT NOT NULL UNIQUE,
    attempt_id TEXT NOT NULL,
    snapshot_id TEXT NOT NULL,
    version_no INTEGER NOT NULL CHECK (version_no > 0),
    schema_version INTEGER NOT NULL CHECK (schema_version >= 1),
    taxonomy_version TEXT NOT NULL,
    report_hash TEXT NOT NULL CHECK (length(report_hash) = 64),
    report_json TEXT NOT NULL CHECK (json_valid(report_json)),
    created_at_ms INTEGER NOT NULL,
    FOREIGN KEY (job_id, attempt_id, snapshot_id, version_no)
        REFERENCES ai_analysis_jobs(job_id, attempt_id, snapshot_id, version_no) ON DELETE CASCADE,
    UNIQUE (attempt_id, version_no),
    UNIQUE (report_id, attempt_id)
) STRICT;

CREATE TABLE ai_weakness_observations (
    observation_id TEXT PRIMARY KEY NOT NULL,
    report_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    taxonomy_code TEXT NOT NULL,
    question_id TEXT,
    finding_id TEXT NOT NULL,
    reliability TEXT NOT NULL CHECK (reliability IN ('observed','supported','tentative')),
    evidence_ids_json TEXT NOT NULL CHECK (json_valid(evidence_ids_json)),
    FOREIGN KEY (report_id, attempt_id) REFERENCES ai_session_reports(report_id, attempt_id) ON DELETE CASCADE
) STRICT;
CREATE UNIQUE INDEX ai_weakness_once ON ai_weakness_observations(report_id,taxonomy_code,coalesce(question_id,''),finding_id);
CREATE INDEX ai_weakness_by_attempt ON ai_weakness_observations(attempt_id,taxonomy_code);
CREATE INDEX ai_weakness_by_code ON ai_weakness_observations(taxonomy_code, reliability);
```

## 主外键及事务边界

- `learning_attempts.summary_json` 只缓存标题、来源分类、缺失标记和聚合所需值。录音、全文和答卷由证据服务按需获取。`native_store/native_id` 是多表逻辑外键，Rust 向宿主来源服务验证原记录。索引只接收宿主已接纳的四科正式完成记录。验证同源记录在首次索引、重试和数据恢复后取得同一 ID。
- 快照归属的复合 FK 防止 A 的报告混用 B 的证据。报告用 job+attempt+snapshot+version 四元 FK；SQL 只校验 JSON 语法，Rust 再校验字段、归属范围、证据权限及哈希。JSON 存一组证据引用，写观察时逐条验证存在于报告快照。新尝试需要另建快照，重复证据内容可共享 Blob，权限属于证据实例。
- `T1` 生成最终范围后短事务 upsert 尝试、写不可变快照、Blob 和证据项，核对原生摘要。相同哈希复用，已有 ID 但 bytes 不同拒绝。`T2` 先核对 requestId 幂等重放，再校验新请求的 preview、权限和当前 native 摘要。按尝试领取 next_analysis_version、递增计数并写任务，三步同事务。仅删除报告或任务不会复用版本号。活跃唯一索引处理并发。
- `T3` 领取和 lease/进度 CAS 使用独立短事务。文件读取、内容裁剪、序列化和 HTTP 在事务外完成。`T4` 完成时同一事务核对租约、状态、原生摘要、删除/恢复代次、写报告和对应观察，并将任务更新为 succeeded。没有报告半写入，取消与保存以谁先拿到终态 CAS 为准。失败也不影响原来的成绩事务。 [SQLite 事务](https://www.sqlite.org/lang_transaction.html)。
- 候选新程序须在开启事务前设置并读回 `PRAGMA foreign_keys=ON`，显式检查。现状源码未主动在该位置设置；既有数据库的编译/连接默认值不作假定。启用前检查旧凭据 FK，无故障自动删数据。集成测试确认级联，附加业务逻辑不依赖诊断表。 [SQLite 外键](https://sqlite.org/foreignkeys.html)。

## 删除、备份和回退

| 场景 | 候选行为 |
|---|---|
| 原生删除、重置 | `delete_records` 与 `reset_workspace` 的现有事务中，先标记生命周期/移除对应尝试，再用级联处理快照、任务、报告及观察。内存 worker 后续 CAS 无法写回，通知取消。语音等原生附件仍由原逻辑清理。无原生来源的逻辑孤儿不展示，经只读检查后明确修复 |
| 仅删除报告 | 实施阶段需独立确认权限与 UI。删除目标 job/report 及观察（job 是已完成版本的载体），其他版本和原始成绩保留。无引用快照仅在回收事务清理，保留供显示/合规的策略由 D2 确认 |
| Blob 回收 | 只删除无 item 引用的内容。开启 FK，短事务批处理，失败可重试。旧备份已有归档副本需明确提示，普通删除不能承诺撤回外部或已导出副本 |
| 兼容备份 | 现有默认 V1 成绩/文档格式保留。另候选明确选择的 `ietls4pass-backup-v2` 包含原 V1 workspace 封套和 teacher 子树。仅带成功任务的精简元数据、报告、观察及其必要快照、已分配版本的高水位。每份纳入的快照必须带齐其 copy 型字节；如有不可导出的 copy 内容，跳过该份报告和快照，列出原因。reference 型证据只导引用，恢复时显示“媒体未随备份”。不带活动作业、授权 token、密钥、原生绝对路径。恢复将 next_analysis_version 设置为本机计数、备份计数和导入最大版本加一中的最大值 |
| 恢复 | 先检查原备份及教师包哈希、数据配额和结构，再按 attempt→snapshot/items→成功 job→report→observations 事务恢复。合并时仅接受原生摘要一致的归属，历史报告冲突跳过并列出。相同 ID 同哈希幂等。执行覆盖先生成兼容回退点，停止活动作业、使旧租约失效。V1 覆盖没有教师数据，预览明确将清除侧车分析索引及报告。恢复的成功任务永不重新派发 |
| 迁移失败 | `Database::open` 的 IMMEDIATE 事务执行候选 DDL、约束检查、最后更新 user_version=10；失败整体回滚，Schema 仍为 9。真实用户数据只能在批准发布后运行。无大批量历史回填 |
| 发布回退 | 用功能旗标停止教师入口和 worker，保留新表并用支持 Schema 10 的补丁运行原业务。现有旧二进制拒绝版本 10；若必须回旧版本，取迁移前经人工确认的数据库副本或旧格式导出恢复到单独环境，先保存迁移后新增原生记录。禁止靠直接改 user_version 下放或覆盖唯一用户库 |

候选文件归属、审批顺序和验收见 [实施任务](10_IMPLEMENTATION_TASKS.md)。此轮未运行 SQL 或生成迁移文件。
