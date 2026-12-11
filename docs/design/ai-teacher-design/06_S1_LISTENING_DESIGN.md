> **快照说明（2026-12-11）**：本文写于目录重构前。`data/` 现对应 `library/banks/`，`resource/泛听素材` 现对应 `library/media/泛听素材`；以根 `README.md` 为准。

# 06 · S1 听力分析链路

[入口架构](00_ARCHITECTURE.md) · [输入输出协议](07_S1_PROMPTS_AND_SCHEMAS.md) · [现有听力审计](../ai-teacher-audit/02_LISTENING_MODULE.md)

## VERIFIED · 现有事实

| 位置 | 已实现 |
|---|---|
| `src/domain/listening.ts` · `listeningRows`、`latestListeningResult` | Section 从册／Test／Section 或场景进入。列表「查看」按 Section 的有效提交取最近一次；该行为与全局练习记录的 ID 路由不同 |
| `src/features/ListeningSection.tsx` 170–219 · `exportedListeningExam`、`loadSection` | 用 `desktop.bankText(folderId,file)` 读本地题源。支持导出 JSON、结构化 Part 和旧 HTML。导出块映射到题目顺序、作答控件、图、解析、原文 |
| `src/domain/listeningExport.ts` 32–205 · `scoreListeningExport`、`questionBlocks`、`parseListeningExport` | 一般评分委托 `scoreReading`。导出的配对填空走专门规则，临时控件 ID 可折回正式题号。标准答案源可提供多个接受值 |
| `src/features/ListeningSection.tsx` 706–739 · `SectionAttempt` | 先保存并冻结当前草稿，然后构造记录及评分结果。提交成功后更新记录、草稿缓存。教师入口需等待成功返回的记录 |
| `src/services/desktop.ts` · `submitListeningSection`；`src-tauri/src/store/listening.rs` · `commit_listening_section` | IPC 原子保存成绩并以草稿版本清除对应草稿。原生记录可按 ID 回溯用户答案与已存判分 |
| `src/features/ListeningSection.tsx` · `ListeningResultPage`、`ListeningResult`、`ListeningIntensive`；`src/features/Records.tsx` · `RecordDetail`、`RecordAnswers` | 题库结果有原题、答案对比及精听。全局记录详情可只用已存字段查看。逐句文本有播放器关联，未发现通用的题号到句子 ID 映射 |

原始导出沿用真实字段 `meta.book/test/section/questionId`、`questions.raw.data.navList[].{orderId,scoreCode,pageId}`、`contentList[].content`。`content` 通常是又一层 JSON 字符串，内含 `sctype`、`sccode`、`title`、`options[{name,option}]` 等。答案候选来自 `answers[{questionIndex,scoreCode,rightAnswer,accepted}]`。解析来自 `analysis[{pageId,text}]`。精听使用 `listening.sentences[{sortNum,start,end,en,zh}]` 和本地音频，题图有 `questions.images[{url,file}]` 映射。日期和发布版本没有通用可靠字段。256 节范围来自前次审计，本次只读复核下表的 5 个 JSON，观察到 101、201、202、208、216、223 六种块代码。其余 Section 此刻资源状态 UNKNOWN。

## 建议的规范化输入

模型实际接收范围与格式见 [07](07_S1_PROMPTS_AND_SCHEMAS.md)。以下 DTO 是应用内部投影，字段经安全筛选后才可进入远端请求。它依附共享的 `LearningAttempt`、快照和证据协议。

```ts
type ListeningItemKind =
  | "fill" | "single_choice" | "multi_choice" | "matching" | "map"
  | "table" | "other";
type ListeningOutcome = "correct" | "incorrect" | "partially_correct" | "unanswered" | "unknown";
type ListeningAnalysisItem = {
  questionId: string; reportOrder: number; navNumber: number | null;
  itemKind: ListeningItemKind;
  groupId: string | null; relatedQuestionIds: string[];
  instructionId: string | null; stemIds: string[];
  choices: { key: string; textEvidenceId: string | null; imageEvidenceId: string | null }[];
  response: { raw: string[]; presence: "answered" | "blank" | "unknown"; evidenceId: string | null };
  marking: { outcome: ListeningOutcome; points: number | null; possible: number | null;
    storedResultEvidenceId: string | null; acceptedAnswerEvidenceIds: string[];
    ordering: "ordered" | "unordered" | "unknown" };
  explanationIds: string[]; pictureIds: string[];
  anchors: { evidenceId: string; basis: "source_anchor" | "unique_quote" | "heuristic" }[];
};
type ListeningAttemptAnalysisInput = {
  schemaVersion: 1; attemptId: string; snapshotId: string; inputHash: string;
  source: { book: number | null; test: number | null; section: number | null;
    version: string | null; quality: "at_attempt" | "current_reference" | "facts_only" };
  items: ListeningAnalysisItem[];
  missing: { part: string; questionId?: string; reason: string }[];
};
```

字段以 Section 内的正式题号、现有 source slot 和评分证据关联。以实际评分记录为权威，导出键、交互控件 ID 与题号冲突时保留 mismatch 标记。一个题干或解析块可以关联多个答题槽，同一题目的稳定键不得依赖选择题字母、显示标题、行位置或模型输出。已存详项无法可靠归组时保留原细项并输出 `unknown`，不重复累计组分。`reportOrder` 从原题顺序取，只有历史记录的可按已存细项顺序展示，明确标记题号未知项。题源文件/索引未进入题目评分快照的历史记录仍可生成仅客观事实的本地报告。

| 题型 | 已审计样本（`data/listening/剑雅听力导出/` 下） | 归并及分析规则 |
|---|---|---|
| 填空 | `剑雅10/Test 1/Test 1_Section 1.json`，包含 101 | 保留原输入、空白和已存标准答案。接受词的数组是备选答案；区分标点、空格、大小写或等价答案。仅在已知题组说明时报告字数限制 |
| 单选 | `剑雅7/Test 3/Test 3_Section 2.json`，包含 202 | 保留原选项键与文字／图证据。已选项可确认，选择的心理原因仅能提出假设 |
| 多选 | `剑雅10/Test 1/Test 1_Section 2.json`，包含 201 的成组题 | 系统评分明确无序时可展示命中集合，不把交换位置当错题。部分命中按已存评分标记。选择不足可以观察，检查是否为漏听仍需证据 |
| 匹配 | `剑雅10/Test 2/Test 2_Section 2.json`，包含 208 | 保存共享选项、题干与每个正式答题槽，选项能否复用由题目说明决定 |
| 地图 | `剑雅11/Test 1/Test 1_Section 2.json`，包含 223 | 图片可按证据在本地看。图片不存在时，依靠已存答案和文字；方位推断需要足够原文和题图。S1 文本模型不会看到地图图像 |
| 表格 | `剑雅10/Test 1/Test 1_Section 1.json`，包含 216 | 保留行／列标题和槽位，来自 HTML 的格式去除后再传。仅从单元格内容无法确认标题的，保留缺失 |
| 其他／旧 HTML | `legacyHtmlPaper` 与 `parseListeningPaper` | 仅适配已识别控件和可验证证据。无法还原标题布局时，退回题干文本/已存答案，保留缺项 |

`unanswered` 需要正式槽位存在且保存的作答明确为空，接受空白时依评分。存档没带该槽位或格式歧义为 `unknown`。支持部分分语义以 `0 < points < possible` 且关联明确为条件。现有判分有兼容路径，审计不足以宣称所有版本评分都可重算一致。若已存结果和参考题源冲突，只读显示来源标记；应用禁止变更旧分数、用现行答案覆盖历史标准答案或由模型补齐分数。

## 生成与执行顺序

1. 当前提交链路先完成现有 `commit_listening_section`。成功后结果页立刻可用，不等待教师。题源捕获若暂时失败，以教师区轻量状态提示并可重试，原生提交成功仍成立。
2. 设计用 `teacher_open_listening_source` 包装原有 `read_bank_text` 受限读取并返回题文和短期加载凭据。正常题库入口可继续用原读法。Rust 在有容量和过期上限的内存中暂存允许留存的解析结果与摘要。提交完成后，候选 `teacher_capture_listening_evidence` 按已保存记录 ID 校验原题身份、源摘要和加载凭据。凭据失效且历史版本未知时可提供 `current_reference`；已知旧摘要与现题源不同且旧材料未留存时，只能使用 `facts_only`。图片和音频按实际已校验文件与许可确定可用范围。暂停、重启或缓存驱逐导致凭据失效时，不能只靠前端声明恢复同版身份。
3. 现 UI 解析依赖 DOM 和 TS 域函数。候选在新增 Rust 投影层做权威核对，使用归档原生判分、所读题源哈希和受控解析。可复用前端结构投影做对照或提供候选关联，Rust 仍检验槽位、源版本、文件可访问性及引用。解析器用同一固定夹具跑 Rust/TS 对照，出现差异降级；S1 不迁移现有判分。各题源形态的完整映射仍待实施确认。
4. 手动点分析，或者从全局历史明确选一笔提交，再调用 `teacher_prepare_analysis`。Rust 用来源键和原生 ID 精确定位同科记录，计算统一 ID，选／建快照，反馈证据覆盖、用途和将传内容。载荷按科目与 scope 筛选，来源丢失时可选本机事实模式。
5. 通过 `teacher_start_analysis` 排队。后台按保存的有效范围构造输入，任务期间 DB 事务与网络互不重叠。胜任公用状态、超时和恢复机制见 [任务系统](04_S0_LLM_AND_JOB_SYSTEM.md)。本机事实只产生确定可证结论。外部模式把内容当不可信引文，禁用工具调用，验证响应并在必要时有限修复。
6. 校验通过后，Rust 用同一提交事务保存 `SessionAnalysisReport`、薄弱点观察和任务完成状态。进度订阅仅作提示，`teacher_get_job` 为权威。用户离开或切题不改变任务归属。失败不会回写原生练习进度或覆盖已保存报告。

## 原文定位与错误约定

源锚点必须来自显式可信映射。唯一命中定位需有应用可重复匹配的已授权解析引用，且在同版本音频的逐句原文中唯一。`pageId` 仅表明解析或题组关联。释义相似、邻近句、模型建议均可提示搜索，证据等级是 `heuristic`，不能作为准确秒点。只有快照内校验通过的非负秒值、顺序正确且可绑定当前同源音频时才能操作 seek。无音频时读文字；字幕完整但缺戳时只定位句子；镜像或当前参考题源不能假装是做题时的资源。

| 候选错误码 | 界面行为 |
|---|---|
| `ATTEMPT_NOT_FOUND` / `ATTEMPT_SOURCE_MISMATCH` | 保留历史入口提示，无自动切换到其他提交 |
| `EVIDENCE_VERSION_MISMATCH` | 优先查找同版已存快照；缺失时查看本机事实 |
| `EVIDENCE_UNAVAILABLE` / `PERMISSION_REQUIRED` | 报告保留；按证据或授权状态给出可用操作 |
| `PREVIEW_EXPIRED` / `CONFIG_CHANGED` | 刷新范围及目的地并重新确认 |
| `MODEL_INVALID_OUTPUT` / `MODEL_UNCERTAIN` | 显示失败类别并保留旧版本，允许明确发起下一版 |

历史可回溯边界以 [证据质量](03_S0_EVIDENCE_AND_VERSIONING.md) 划分。单一记录 ID 能确定原生事实，历史原题、原文与资源完整程度仍依本地数据可达性。具体 UI 及旧路由见 [08](08_S1_UI_DESIGN.md)。
