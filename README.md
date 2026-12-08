<!-- 2026-11-23：按当前桌面功能和源码仓库的资源边界编写项目介绍。 -->
# IETLS4PASS

<!-- 2026-12-03：更新项目简介和功能导航，方便初次使用者了解练习范围。 -->
IETLS4PASS 是一款以本地题库为基础的 Windows 雅思备考应用，覆盖听、说、读、写四科练习，并提供逐句精听、AI 口语陪练与写作批改、发音训练和错词复练。练习记录保存在本机，可随时续做、复盘和查看学习进度。

[安装与运行](#安装与运行) · [准备题库和本地资源](#准备题库和本地资源) · [配置 AI](#配置-ai) · [功能模块](#功能模块)

## 安装与运行

需要 Node.js 20.19 或更高版本、pnpm 10.32.1、Rust 的 MSVC 工具链、Visual Studio Build Tools 的「使用 C++ 的桌面开发」工作负载和 Microsoft Edge WebView2。 [Tauri Windows 环境说明](https://v2.tauri.app/start/prerequisites/#windows) · [pnpm 安装说明](https://pnpm.io/installation)

下载或克隆仓库后，在项目根目录打开 PowerShell。已有指定版本的 pnpm 时，可跳过第一条安装命令。

```powershell
npm install --global pnpm@10.32.1
pnpm install --frozen-lockfile
pnpm tauri dev
```

`pnpm tauri dev` 会启动桌面窗口和 `127.0.0.1:1422` 的前端开发服务。`pnpm dev` 用于浏览器预览。题库目录管理、SQLite 保存和 AI 调用在桌面版使用。

<!-- 2026-12-03：将随源码克隆不可用的本机文档链接改为可选路径说明。 -->
生成 Windows 安装程序可执行 `pnpm tauri build`。NSIS 安装包位于 `src-tauri/target/release/bundle/nsis/`。构建无需自备题库或 Kokoro 模型文件。构建时已准备的阅读和词汇目录，以及完整的 Kokoro 模型，可随应用打包。只取单文件 exe 可用 `pnpm tauri build --no-bundle`。持有本机文档时，可在 `docs/packaging-and-ios.md` 查看发布流程和 iOS 移植说明。

## 准备题库和本地资源

Git 仓库中的 `data/` 和 `resource/` 仅保留目录占位。把已整理的运行资料放在 `data/`，原始 PDF、压缩包或导出留档放在 `resource/`。也可在桌面版「设置 → 系统 → 资源目录」单独指定每类资料的位置。

| 资料 | 开发版默认位置 | 准备方式 |
|---|---|---|
| 听力 | `data/listening/` | 每个 Section 放一份 UTF-8 JSON，音频通常使用同目录、同名的 `.mp3`。文件名或父目录应能识别书号、Test 和 Section，例如 `剑雅20/Test 1/Test 1_Section 1.json`。支持 `ietls4pass-listening-v1` 和现有导出格式。准备十道题及完整答案可交卷评分。导出格式支持题图、逐题解析和带 `start`、`end` 的精听原文。 |
| 阅读 | `data/reading/` | 根目录放 `index.json`，`schemaVersion` 为 `IETLS4PASSBankV1`。单篇放在 `reading/<examId>.json`，包含 `exam` 和 `explanation`，题图按题目引用放在对应路径。 |
| 口语 | `data/speaking/` | 按 Part 1、2、3 保存 UTF-8 JSON。使用 `ietls4pass-speaking-v1` 格式，每个话题填写 ID、分类、标题，以及问题列表或 Part 2 题卡。 |
| 写作 | `data/writing/` | 在 `Task 1/` 和 `Task 2/` 的分类子目录放题目 JSON。`meta` 提供题号、Task 和分类，`prompt` 提供题面与题图引用，`modelAnswer` 可提供范文。题图保留原有相对路径。 |
| 词汇 | `data/vocabulary/` | IELTS 核心词表、538 考点词、AWL 和阅读词典分别使用 `ielts_core.json`、`ielts_538.json`、`awl.json` 和 `ecdict.json`。 |
| 9988 答案词 | `data/answer-words/` | 根目录放 `index.json`，`format` 为 `ietls4pass-answer-words-v1`，配合 `units/`、`categories/`、`chapters.json` 与 `audio/`。已有本机导入脚本时，可用 `resource/9988听力答案词/scripts/fetch-9988.mjs` 从本人官网账号导入。 |
| 本机文档 | `data/notes/`、`data/prompts/` | 备忘录和 Prompt 使用 UTF-8 Markdown，可在软件内查看、编辑和保存。 |

<!-- 2026-12-03：说明数据契约与 9988 导入脚本的本机资源边界。 -->
题库格式见上表，持有本机文档时可在 `docs/data-contracts.md` 查阅字段与示例。9988 导入脚本和这份数据契约均在 Git 忽略范围内。已有上游阅读源目录时，可运行 `pnpm banks:convert "D:\path\to\IELTS-practice-main"` 生成 `data/reading/`。

安装版默认在程序同目录的 `data/` 查找题库、词表和模型。备忘录与 Prompt 默认存放在 `%APPDATA%\dev.ietls4pass.desktop\data\` 的对应子目录。资源目录设置可覆盖这些默认位置。

## 配置 AI

1. 在「设置 → AI 模型」填入服务商的 API Base URL、API Key 和模型名。保存连接，选中并启用模型，可用「测试」验证。后续请求使用当前启用的连接与模型。
   听力 AI 教师随常规桌面启动启用。听力结果页点击「AI 分析」在右侧栏选择要发送的数据并直接查看分析结果。
2. 在「Prompt 文档」编辑 `system.md`、`speaking-examiner.md`、`speaking-coach.md`、`speaking-progress.md` 和 `model-connection-test.md`。程序会在首次使用时补齐缺失的默认模板，每次请求会读取最新保存的内容。口语考官模板可引用 `{{part}}`、`{{stage}}` 和 `{{topic_reference}}`；口语陪练分析模板可引用 `{{part}}`、`{{stage}}`、`{{topic_reference}}`、`{{transcript}}` 和 `{{previous}}`；多次练习对比模板可引用 `{{part}}`、`{{topic_reference}}` 和 `{{attempts}}`。
3. 需要本地考官音色时，从 Kokoro 模型仓库下载下列文件，保持相对路径。缺少模型或合成失败时，口语页可尝试使用系统语音。 [Kokoro-82M-v1.0-ONNX](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/tree/main)

```text
data/models/kokoro/
├── config.json
├── tokenizer.json
├── tokenizer_config.json
├── onnx/model_quantized.onnx
├── voices/bf_emma.bin
└── voices/bm_george.bin
```

口语可用键盘回答。按住说话的语音转写使用已启用的 `api.deepseek.com` 连接及其 API Key，需要相应服务可用。

## 功能模块

### 听力题库

按场景或剑雅顺序浏览。支持 Section 作答、继续草稿和交卷评分；交卷后得分显示在题面工具栏，题面底部的内容框列出标准答案，答案解析和逐句精听共用右侧栏，点击对应按钮切换展示。

![听力题库的场景筛选与 Section 列表](docs/screenshots/listening.jpg)

### 阅读练习

单篇双栏作答、计时、续做、原文高亮与取消、提交评分、成绩记录和回放复习。

![阅读练习的篇目筛选、练习进度和得分列](docs/screenshots/reading.jpg)

### 口语题库

按 Part 浏览话题，使用 AI 考官问答。列表按话题显示练习状态（未练习 / 进行中 / 已练习 N 次），操作列对应开始练习、继续练习或再练一次。支持 Part 2 题卡和准备计时、文本或语音作答、会话保存和录音回放。Part 1 不计时，答满默认 4 轮后不自动结束，可继续提问或结束；Part 2、3 可选择严格计时（按 Part 时长到点自动结束）或练习模式（两倍时长兜底、按轮数结束）。题目内容始终展开；结束练习后对话区显示全部考官文本并自动生成本轮 AI 分析（逐轮问题、改进方向和示例回答）；点「再练一轮」继续同一话题后，新的分析会对照之前几次给出本轮改进效果，并可用「对比多次练习」生成整体进步对比。

![口语题库的 Part 切换、分类和话题列表](docs/screenshots/speaking.jpg)

<!-- 2026-12-08：记录考官对话发音卡片及其本机运行环境的准备方式。 -->
语音回答发送后，应用用已确认的转写在本机进行 Pronunciada 发音评估。点击自己语音条左侧的图标，可查看评分、逐词音素和录音质量，也可以回听单词片段。

<!-- Windows 开发环境首次配置时，在仓库根目录通过 uv 建立独立的 Python 运行环境。应用在首次评估时自动启动它，模型放在同一目录的 `model-cache` 下。 -->
<!-- 2026-12-08：将后台启动提前到首次打开口语页。 -->
Windows 开发环境首次配置时，在仓库根目录通过 uv 建立独立的 Python 运行环境。首次进入口语模块时，应用会在后台启动服务并加载 `model-cache` 下已有的模型。首次评分会下载缺失的模型。

```powershell
$pronunciadaRoot = Join-Path (Get-Location) 'third_party\pronunciada'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $pronunciadaRoot 'python'
$env:UV_CACHE_DIR = Join-Path $pronunciadaRoot 'uv-cache'
uv venv --python 3.12 --managed-python (Join-Path $pronunciadaRoot 'runtime')
uv pip install --python (Join-Path $pronunciadaRoot 'runtime\Scripts\python.exe') 'pronunciada==1.3.0'
```

<!-- 2026-12-03：说明季度口语入口已接入口语题库。 -->
季度口语入口会打开口语题库的「季度新题」视图，题目随本地季度题库提供。

### 写作题库

按小作文和大作文筛选，支持题图、范文、作答计时、实时词数、草稿续答、本机提交、按题历史和 AI 批改。

![写作题库的作文类型切换、题型筛选和作答入口](docs/screenshots/writing.jpg)

### 词汇基石

分页浏览与跳页、编辑词条、本机删除及复习，可使用阅读收集的生词。

![词汇基石的分页词表、释义、例句和音标](docs/screenshots/vocabulary.jpg)

### 总览

查看四科提交次数、题库进度、9988 答案词的单元/专项练习进度、按学习年度展示的学习活动热力图，以及按听/说/读/写/其他分类的学习成就。

![总览中的四科提交次数、学习活动和练习进度](docs/screenshots/overview.jpg)

### 备忘录

管理本机 Markdown 笔记。

![备忘录的列表和 Markdown 示例预览](docs/screenshots/course-notes.jpg)

### AI 分析

按听力、口语、阅读、写作切换。听力按真题列出最新 AI 分析，口语按每次练习列出分析结果；点击表项在弹窗中查看完整分析。

### 9988 答案词

按书中顺序播放《9988雅思听力真题答案词汇》的配套音频；按单元或易丢分专项进入常速/慢速听写，逐词播放、Tab 切换输入框，结束后 120 秒内可改并自动提交。记录保存在本机，可从错词继续复盘、对时间价格类答案人工改判。资料放在 `data/answer-words/`，也可在设置中换目录。

### Prompt 文档

查看、编辑和保存本机模型提示词。

![Prompt 文档中的口语考官模板预览](docs/screenshots/prompts.jpg)

### 设置

管理外观、资源目录、备份与恢复、本机重置、诊断日志及模型连接。

![系统设置的外观、资源目录和备份入口](docs/screenshots/settings.jpg)

<!-- 2026-12-03：将已上线的发音纠正列为独立功能模块。 -->
### 发音纠正

<!-- 2026-12-03：记录发音训练大厅和第一阶段的评估服务接入方式。 -->
发音纠正提供训练大厅、专项练习、知识库和练习记录。当前素材覆盖元音辨析、单词重音和弱读，其余课程入口随素材扩充启用。模型可在「设置 → 发音评估模型」配置，并在大厅切换。未接入服务时可离线练习。

通用评估服务接受 `GET /health` 和 `POST /assess`。连接测试读取 `schemaVersion: 1` 以及 `capabilities`，能力值为 `supported`、`unsupported` 或 `unverified`。评估请求和结果字段见 [桌面评估接口](src-tauri/src/store/pronunciation.rs) 及 [统一结果类型](src/domain/pronunciation.ts)。配置后的 Speechace 和 Calliphon 条目需等待专用适配器接入。

<!-- 2026-12-03：补充已上线的打字练习及本机记录。 -->
### 打字练习

支持看词跟打和看义拼写。可使用词汇表、写作收录词汇、写作拼写错词开展练习，也可复练打字易错词。练习记录保存在本机，可查看首答正确率，也可选择记录输入速度。

「入乡随俗」目前为预留入口。

<!-- 2026-12-03：将技术栈移到功能说明之后，优先呈现使用信息。 -->
## 技术栈

- 前端使用 React 18、TypeScript、Vite 6、Tailwind CSS 4、React Router 6、TanStack Query 5 和 Lucide。
- 桌面端使用 Tauri 2、Rust、SQLite 和 Reqwest。口语考官使用 OpenAI 兼容的文本接口，本地播报使用 Kokoro 和 ONNX Runtime Web。

## 本机数据与 Git

Windows 本机数据库位于 `%APPDATA%\dev.ietls4pass.desktop\ietls4pass.db`。API Key 存在其中的 `ai_model_credentials` 表。数据库位于仓库外，项目的 Git 忽略规则也覆盖同名数据库和 SQLite 写入文件。

「备份与恢复」的 JSON 包含工作区记录、文档数据、听力 AI 教师报告（含证据与任务）以及模型连接配置（不含 API Key），支持恢复预览、合并、覆盖与回退点。恢复时教师报告按学习尝试整包补入，模型连接只补充本机缺少的条目、同名同地址的配置保留本机版本。模型密钥及原始题库、模型、Markdown 文件各自留在本机，移机时按需复制资料并在新设备重新填写密钥。

源码许可见 [LICENSE](LICENSE)。
