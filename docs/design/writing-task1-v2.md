> **快照说明（2026-12-11）**：本文写于目录重构前。`data/` 现对应 `library/banks/`，`resource/泛听素材` 现对应 `library/media/泛听素材`；以根 `README.md` 为准。

# Task 1 V2 实施与验收记录

2026-12-10

本次对照了 `01-Task1-V2-实施要求.md`、`02-雅思写作批改请求Prompt-V2.md`、`03-IELTS-Writing-Task1-Skill-V2.md` 和 `04-Task1-回归测试案例.md`，并检查了题库中的 `C18T2W1_剑雅18 Test 2.json` 和 `img_3a42f45f51.png`。项目代码见下表，另对照了 `package.json`、`tsconfig.json`、`AiModelSettings.tsx`、`ai_models.rs`、`backup.rs`、`writingBank.ts`、`bankSource.ts` 和已有的三个写作词汇回归案例。

## 问题与改动

旧批改请求把剑雅出处同时写入 `source` 和 `visual`，文本接口没有发送图像。原报告直接以 Markdown 保存，学习诊断还可能用已有的分项推算总分。这使模型有机会声称核对了原图，也使缺失的 TA 无法准确反映在诊断中。

| 改动 | 文件 |
|---|---|
| 模板初始化、运行时读取、实际使用版本记录 | `src-tauri/src/store/prompts.rs`、`src-tauri/default-prompts/writing-coach-task1-v2.md`、`src-tauri/default-prompts/IELTS-Writing-Task1-Skill-V2.md` |
| 图文请求、已绑定题库资源读取、报告事务保存 | `src-tauri/src/llm.rs`、`src-tauri/src/llm/writing_task1.rs`、`src-tauri/src/llm/openai_compatible.rs`、`src-tauri/src/store/bank.rs`、`src-tauri/src/store.rs`、`src-tauri/src/main.rs` |
| 题源、模型能力与批改入口 | `src/domain/writing.ts`、`src/domain/writingAnalysis.ts`、`src/domain/writingVisual.ts`、`src/services/desktop.ts`、`src/features/AiModelSettings.tsx`、`src/features/WritingExercise.tsx`、`src/features/WritingAnalysisPanel.tsx` |
| 评分和引文校验、学习诊断与词汇联动 | `src/domain/writingTask1V2.ts`、`src/domain/writingDiagnosis.ts`、`src/domain/writingSpelling.ts`、`src/domain/writingVocabularySources.ts`、`src/features/WritingDiagnosis.tsx` |
| 确定性测试 | `tests/writing-task1-v2.test.mjs`、`src-tauri/src/llm/openai_compatible.rs` 内的传输序列化测试 |

## 与提供的两份模板的差异

- 请求 Prompt 保留文档 02 全文，增加接入日期说明。`source` 只标识出处，`visual` 由后端根据实际请求生成，`target_band` 默认为 7。模板缺少变量时在发出请求前报错。
- Skill 保留文档 03 全文，增加「程序接口」，约定 0–6 节标题、评分行、原文引文标记和 JSON 附录。用户看到的报告仍为 0–6 节，评分、证据和校验状态单独保存。规则仍要求先评原文再给教学建议，允许合理省略，并区分真实错误与可选优化。
- 新版文件在「设置 → Prompt 文档 → 写作」，本地开发工作区为 `data/prompts/写作/`。每轮重新读取有效文件并记录哈希。旧 Task 1 模板继续可查看和编辑，Task 2 继续调用原两份模板。

## 图表证据与校验

在「设置 → AI 模型 → 编辑连接」的「支持 Task 1 题图的模型」中填入已配置且支持 OpenAI 兼容图像输入的模型名。Task 1 正式提交或手动重批时，从已绑定写作题库读取题面关联图，原始字节随本轮用户消息发送。多张图全部可用时一并发送，支持 PNG、JPEG、WebP 和 GIF，请求上限为 20 张、原始字节合计 20 MiB。图像能力按模型名配置，旧配置留空时走纯文本。

没有可用原图输入时，只接受题库明确提供并通过完整性检查的 `prompt.visual`。顶层使用 `version: 1`、`complete: true` 和 `panels`。数字图表保留标题、单位、时段和完整序列，每项显式标记 `approximate`，静态数据的 `periods` 为 `null`。地图保留各时期的对象、方位和关系，流程保留节点、连线、起止或循环。结构的完整性可以由程序检查，数据准确性由提供该题库数据的人核实。本次未批量生成结构化数据。

- 没有可靠图表时，TA、原始均值和总分存为 `null`，CC、LR、GRA 继续独立评分。若模型仍给出 TA 分数，请求结果会被拒绝保存。
- 程序按四个整数分项复算，均值取最近的 0.5，中点向上。模型的均值或展示分有冲突时，界面提示并使用复算结果。
- 引文只归一化空白、换行和 Unicode 格式。未匹配引用排除出错词来源。关键证据异常时，对应分项及总分不计入学习诊断。带有未核实引用的正文不用于诊断归纳。
- 写作词汇和打字练习仅消费匹配到实际原词位置、分类为拼写的 Error。旧报告与旧词汇来源继续兼容。历史重批归档旧报告，保存时在同一事务检查原提交和报告版本。未批量重评或迁移历史数据。

2026-12-10 复测后，正文短引文改为直接核对提交原文，允许正文与附录引用同一片段的长短不同。新版 Skill 显式标出逐字引用，改写和教学例句保留原样。AI 分析面板仅展示当前提交的最新报告。

## 验收结果

| 验收 | 状态 | 范围 |
|---|---|---|
| `pnpm.cmd typecheck` | PASS | TypeScript 静态类型检查，不生成应用构建产物 |
| `node --test` | PASS | 31 项通过，包括 11 项 Task 1 V2 回归 |
| 两份模板源文与运行时文件 | PASS | 新模板包含文档 02、03 全文。工作区模板和内置版本 SHA-256 一致 |
| C18T2W1 原图字节校验 | PASS | 本机原图为 27,695 字节的 PNG，Base64 编解码前后 SHA-256 一致 |
| Rust 图文传输序列化测试 | NOT_RUN | 测试已写入，执行需要编译 Rust |
| 新版桌面应用端到端验证 | BLOCKED | 由用户编译并启动新版桌面应用 |
| 真实模型回归 | BLOCKED | 等待新版桌面应用和已配置的真实模型。无真实模型输出或评分记录 |

| 案例 | 确定性回归 | 真实模型或桌面 |
|---|---|---|
| T01–T07、T10–T11 | NOT_RUN。须由模型评价作文和图表 | BLOCKED |
| T08、T12 | PASS。校验原词位置、分类与词汇收录 | BLOCKED。评分和分类质量待验 |
| T09 | PASS。缺图时空分及诊断统计 | BLOCKED。缺图实跑待验 |
| T13 | PASS。拒绝无效分项，复算不一致的总分 | BLOCKED。桌面展示待验 |
| T14 | PASS。旧 Markdown、重批归档和词汇联动 | BLOCKED。桌面历史操作待验 |
| T15 | PASS。Task 2 请求继续使用原模板 | BLOCKED。桌面 Task 2 待验 |
| T16 | PASS。本机题图文件选择、历史绑定和提示词注册 | BLOCKED。实际发送及模型读图待验 |

## 桌面复测入口

1. 按现有流程编译启动桌面应用。确认「设置 → Prompt 文档 → 写作」中出现两份 V2 文档，并在模型连接里配置具备图像输入能力的模型名。
2. 在写作模块选 `C18T2W1`，使用文档 04 对应的样本和题库原图。查看报告顶部是否显示已发送原图、评分表与程序复算一致，再按 T01–T08、T10–T12 核对评分行为。记录模型、原图张数、输出和实际结论，避免用固定分数作为验收标准。
3. 选不具备图像输入能力的模型，且题库没有结构化数据，执行 T09。预期 TA 和总分显示「无法可靠评估」，其余三项独立评分。回到支持题图的模型后，在「历史」展开指定提交，在 AI 分析栏手动重批，核对 T14 和 T16。
4. 在 Task 2 提交一篇样本，核对原批改流程和诊断入口。检查新版 Task 1 的新词汇来源只收录经过校验的实际拼写错误。
