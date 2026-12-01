# S0-E02 · 学习证据、身份和版本

## 已有来源与快照等级

| 来源 | 本地证据候选 | 版本和访问 |
|---|---|---|
| 听读正式记录 | 作答快照、逐题标准答案/判分、总分。阅读部分有批注与时间 | 已存事实，随 native.digest 固定。不使用可变题库重新判该次 |
| 听读题库 | 题干、选项、图片、解析、原文、音频/句时间 | 用目录 ID 与安全相对文件关联，内容经哈希验证。题面可能变更 |
| 口语会话 | 保存的消息、独立题卡、已确认转写、每条消息音频引用 | 由 session.id 和 message audioId 检验归属。WAV 长度信息不是声学评估 |
| 写作提交 | 原始正文、当前 Task 题面、图表、范文 | Task:id 可能有文件歧义，禁止按首个匹配盲补。同题素材也不等于当时版本 |

`at_attempt` 需要呈现版本证明及已存答卷绑定。`current_reference` 表示只找到了当前库、身份唯一但没有提交时同版本证明，可用作有标记的参考。`facts_only` 用于找不到题源、已知发生版本变化、候选重号或禁止访问。所有级别可带缺失项，等级不代表材料齐全。对旧记录缺答卷/分值的字段为 null，不能用空数组伪造漏答，R/W/S 历史同理。

## 证据 manifest 候选

```ts
interface EvidenceItem {
  evidenceId: string;
  kind: "question"|"user_answer"|"answer_key"|"objective_result"|"explanation"|"transcript_sentence"
    |"image"|"audio"|"essay"|"cue_card"|"speaking_turn"|"annotation";
  storage: "copy"|"reference";
  contentHash: string|null;
  policy: "local_only"|"external_if_authorized";
  anchor: {
    questionIds: string[];
    groupId?: string;
    pageId?: string;
    sentenceId?: string;
    startMs?: number;
    endMs?: number;
    mediaHash?: string;
  };
  // 逻辑位置由 Rust 校验，永远不作为模型可读的文件名。
  locator: { source: "record"|"bank"|"session_audio"|"inline"; ref: string|null };
}
interface EvidenceManifest {
  schemaVersion: 1;
  attemptId: string;
  nativeDigest: string;
  sourceVersion: string|null;
  parserVersion: string;
  quality: "at_attempt"|"current_reference"|"facts_only";
  missing: string[];
  items: EvidenceItem[];
}
```

- `sha256(bytes)` 以小写 64 hex 表示。结构使用 UTF-8 的 RFC 8785 JCS（不额外改变 Unicode），schema/parser 版本参与。整数时码和 UTC 毫秒先定型，不让浏览器/Rust 浮点格式各自决定哈希。对 blob 原始 bytes 单独算摘要，存取及备份恢复再校验。旧 V1 的现有哈希算法用于原封套，不替换成 JCS。 [RFC 8785](https://www.rfc-editor.org/info/rfc8785/)。
- `sourceVersion = sha256(JCS({parserVersion, questionContentHash, scoringMetadataHash, selectedAssets}))`。asset 内容已读则用实际哈希；未读媒体显式 `hash:null`，版本只证明已捕获的部分。为了避免假装同一题，两个有值而不同的哈希版本不兼容。迁移或修改仅有路径、时间戳、标题不足以证明字节相同。
- `evidenceId = "e_" + sha256(JCS([kind,anchor,contentHash,locator.source,locator.ref])).slice(0,32)`。作用域为 snapshot。碰撞时比较完整内容并拒绝，不用模型或 array index 兜底。manifest 按 evidenceId 排序，时间戳、存储物理目录和临时权限票据排除哈希域。`snapshotId = "snap_" + sha256(JCS(manifest))`，manifest 含 attempt ID；同次被请求重试可复用。
- 所有 `questionIds` 在本次合法题号出现，原文段落/时间片使用快照中验证的定位。解析优先保留页的范围，句序导出编号重号时采用稳定文件版本内的序号。时间戳必须有限、非负、end>start，音频已知长度时限内。初次不保存模型自动对齐为已证事实。找不到可信定位便展示文字出处及「时间未知」，精听回放不跳到 0 当作成功。
- 建议文本快照每次 256 KiB、单 Blob 上限 1 MiB、另在索引层设总量配额（阈值待批准）。音图首版默认引用，不复制整盘。已有 user audio 继续走 SQLite 的附件，不新增一份 WAV。相同 hash 允许去重，当前外发授权与保留范围按每条 item 判断。活跃预览过期释放内存 payload，未落库记录不会孤立出现。
- 现有 `bank.rs::read_bank_text/read_bank_media` 验证目录授权。候选证据服务追加后端解析，只可访问允许目录、净化文本，不允绝对路径、网络抓取、模板工具执行。听力导出 raw 可能包含站点 userInfo，绝对禁止整对象直接发送或保存到教师证据。

## 捕获、复用和历史降级

| 时机 | 设计 |
|---|---|
| 显示新题 | S1 在 `loadSection` 保留解析所用的原始字节哈希、版本和已实际呈现的标准证据。页面持有临时 capture 输入。正式交卷成功后，可通过本地捕获命令校验提交 ID、行来源及读取 hash 后提交快照。教师捕获失败不阻塞交卷。无法证明是同次显示内容时按历史规则降级 |
| 读取历史 | 查已有 attempt 和快照优先。没有固定快照时只接受精确 ID/来源唯一的当前资料作为参考，经预览标明。知道当时版本但发现不同、只能按标题猜测、或者题库缺失时只保留原答卷事实 |
| 分析预览 | 根据引用存在性、版本、权利状态即时构造允许项清单，模型输入只用通过授权的最少文本。准确预览数据类别和目的地。输入缺失项加 permission/input_budget 等记录，先保留错题相关证据，不为截断补造；无授权可用本地规则报告 |
| 重新分析 | 默认沿用原快照和最新配置/Prompt 形成新报告版本。只在当前参考资格成立且用户确认时按新证据建 manifest。旧报告继续读取其原快照，证据不跨版本混用 |
| 删除和备份 | 仅回收无引用 blob。默认备份 V1 不带教师数据；教师备份受权限条目和快照哈希约束，恢复后对未随包的文件只能提示、重新绑定后核对 hash，不静默替换 |

## 外发与保留风险

资料购买或可在本机打开不足以证明第三方传输权，书、录音、题图及题库解析的可外发授权为 **UNKNOWN**。个人答案、转写与录音可能包含身份信息。远端执行前需明确提供方、数据分类、目的、留存及可能费用，按样本白名单检查。禁止外发原生路径、凭据、账户字段、整题库或未同意音频。拒绝外发不影响既有练习。删除本地数据后，外发副本及已导出存档的可撤回性仍为 **UNKNOWN**。 [架构决策](00_ARCHITECTURE.md#设计评审必须确认) · [任务策略](04_S0_LLM_AND_JOB_SYSTEM.md)。
