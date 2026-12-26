# 本地资源与备份

桌面版可以先空库启动。第一次体验可只准备[一份自编口语题](../design/data-contracts.md#口语)。如果已有可用题库，直接选目录即可，后续的转换和联网导入都可以跳过。

## 绑定资源目录

在「设置 → 系统 → 资源目录」选择资料类型，点击「更改目录」，选中表中对应层级。按钮「恢复默认」清除该类型的手动绑定。先核对界面显示的实际路径，再打开对应题库。

- 开发版的资源根是仓库根目录。普通安装版的资源根是 `%APPDATA%\dev.ietls4pass.desktop\`。
- 本仓库的资料脚本默认写入**仓库根目录**下的 `library/`。安装包不附带导入工具。如果只安装了应用，请另取同版本源码，在源码根目录运行脚本，再把应用指向输出目录。也可以把输出按相同层级复制到安装版资源根。
- 数据库使用应用数据目录，切换题库不会切换学习库。请先备份已编辑的题源，保留题号、相对路径和配套文件名。

| 设置中的类型 | 默认子目录 | 选中这一级时应看到 |
|---|---|---|
| 阅读题库 | `library/banks/reading/` | `index.json` 和 `reading/`，题图在 `media/` |
| 听力真题 | `library/banks/listening/` | 分节 JSON 或 `剑雅听力导出/` 等子目录 |
| 听力真题音频 | `library/media/listening/` | 与题目根对应的子目录和录音，保留相同相对层级 |
| 口语真题 | `library/banks/speaking/` | 含 `topics` 的 JSON，允许按 Part 分目录 |
| 写作真题 | `library/banks/writing/` | `Task 1/` 或 `Task 2/`，内含题目和配图 |
| 词表与查词 | `library/banks/vocabulary/` | `ielts_core.json`、`ielts_538.json`、`awl.json`、`ecdict.json` |
| 9988答案词 | `library/banks/answer-words/` | `index.json`、单元和专项文件，可另有章节与汇总清单 |
| 9988 答案词音频 | `library/media/answer-words/` | `words/`、`chapters/`，无需再套一层 `audio/` |
| 泛听素材 | `library/media/泛听素材/` | 按人物或合集划分的一级文件夹 |
| 课程技巧、Prompt 文档 | `user_data/notes/`、`user_data/prompts/` | 个人 Markdown、子目录及已有的初始化标记 |
| Kokoro 模型 | `third_party/kokoro/` | 模型配置、`onnx/`、`voices/` |

如果能看到题目却无法播放，先核对**音频**绑定。若阅读索引通过但单篇打不开，检查 `reading/<examId>.json` 与索引的对应关系。详见[题库格式](../design/data-contracts.md)和[兼容路径](../architecture/directory-layout.md#资源查找顺序)。

## 转换阅读与词典

以下两个脚本读取已有的兼容源项目。请将 `$source` 换成包含 `assets/` 的目录。省略参数时，脚本从仓库下的 `IELTS-practice-main/` 读取。脚本不会下载源项目，再次运行会重写同名输出。

```powershell
$source = 'D:\资料\IELTS-practice-main'
pnpm banks:convert "$source"
node scripts/data/convert-reading-dictionary.mjs "$source"
```

| 脚本 | 必需输入及预期产物 |
|---|---|
| [阅读转换](../../scripts/data/convert-reading-bank.mjs) | `assets/generated/` 下的 `reading-exams/` 和 `reading-explanations/` 各自要有 `manifest.js` 与对应注册文件。另需题图和 `assets/wordlists/ielts_core.json`。生成阅读索引、单篇数据、题图和核心词表 |
| [词典转换](../../scripts/data/convert-reading-dictionary.mjs) | `assets/wordlists/` 下的 `ecdict_reading.bundle.js` 和 `ECDICT_LICENSE.txt`。生成 `ecdict.json` 并复制许可证 |

提示「不支持的题目登记」时，检查登记 ID 是否形如 `p1-demo-1`、`script` 是否为 `./p1-demo-1.js`，并核对注册文件中的 `examId`。不要直接把 PDF 或普通 JSON 目录当成源项目。

完成后，终端会报告转换数量。打开一篇阅读，核对题面和插图，再选词查义。两个脚本均不生成 `ielts_538.json` 和 `awl.json`。手动绑定「词表与查词」会检查表中四个 JSON，缺少的词表需另行准备。

## 从账号导入资料

请只导入本人有权使用的资料。在仓库根目录准备私有目录。若使用 Git 克隆，第二条命令应列出三个被忽略的路径。若目录已存在，可跳过第一条。

```powershell
New-Item -ItemType Directory -Path '.local\secrets\scrapers' -Force | Out-Null
git check-ignore -- .local/secrets/scrapers/listening.txt .local/secrets/scrapers/writing.txt .local/secrets/scrapers/answer-words.txt
```

只创建自己需要的文件。用文本编辑器把本人的站点 Cookie 保存为一行 UTF-8 文本，勿写入命令行、示例、截图或问题报告。也可用对应工具的 `--cookie-file` 指向仓库外的私有文件。

| 工具 | `.local/secrets/scrapers/` 下的文件 | 导入前确认 |
|---|---|---|
| [听力](../../scripts/scrapers/listening/README.md) | `listening.txt` | 缺少有效登录信息时可能只有精听资料。导题可能在账号内创建练习 |
| [写作](../../scripts/scrapers/writing/README.md) | `writing.txt` | 先验证登录状态，更新前备份本机改过的讲解和标签 |
| [9988 答案词](../../scripts/scrapers/answer-words/README.md) | `answer-words.txt` | 单元与专项导入可能结束账号内未完成的听写 |

先小范围验证题目和音频。应用读取题库与媒体目录，原始响应和归档仅供本机核对。自定义输出请选仓库外的私有目录。

## 添加泛听原文

自备可播放的音频即可开始泛听。需要逐句定位时，再把针对该音频制作的 UTF-8 双语原文放在旁边。仓库提供[格式校验工具](extensive-listening-acceptance.md#只读样本检查)，节目和原文需自行准备。

```text
library/media/泛听素材/
└── 城市访谈/
    ├── 第1期.街道 (1).mp3
    └── 第1期.街道 (1).transcript.json
```

1. 只替换音频最后一个扩展名，保留空格、标点和下载副本编号。`访谈.mp3` 对应 `访谈.transcript.json`，`访谈(1).mp3` 则要保留 `(1)`。先确认内容配套，再纠正文件名。
2. 在「专项练习 → 泛听磨耳」打开合集，点击「刷新目录」或重新加载该曲。核验期间可正常播放。通过后默认显示英文，可切换英中双语。
3. 点时间戳播放整句，点文字从对应短段开始。选择「短句」粒度和「单句循环」可以反复听该段。手动滚动后用「回到当前播放句」恢复跟随。

`alignment.sourceFiles` 记录制作来源，无需另放 TXT 或 SRT。录制日期未知时，保留 `"recordedDate": ""`，界面显示「日期未知」。省略字段或填写 `null` 会校验失败。

| 现象 | 排查步骤 |
|---|---|
| 暂无双语原文 | 检查文件扩展名、同目录主名和编号。只有同名 TXT、Markdown 或 SRT 时可点「显示原文」 |
| 读取失败、格式错误或时长不符 | 等待文件同步完成后重试，核对 [v1 格式和时长](../design/extensive-listening.md#原文与时间轴) |
| 未验证或 SHA-256 不符 | 找回制作时的录音。重编码、编辑标签都可能改变字节，请勿替换哈希强行配对 |
| 候选或身份冲突 | 核对同名多音轨、重复副本、重复资源 ID。保留原文件和进度，确认归属后再调整 |
| 进度或偏好保存失败 | 先点「重试保存进度」或「重试偏好」。重新读取已保存进度会在确认后放弃本次未保存的位置 |

## 可选模型

- **文本与图像**　在「设置 → AI 模型」保存并测试连接。小作文读图需单独登记[支持题图的模型](../design/writing-task1-v2.md)。使用外部服务前核对发送范围和费用。
- **Kokoro 考官音色**　一个模型根内需同时存在 `config.json`、`tokenizer.json`、`tokenizer_config.json`、`onnx/model_quantized.onnx`、`voices/bf_emma.bin` 和 `voices/bm_george.bin`。推理运行时随应用提供。
- **发音评估**　在「设置 → 发音评估模型」选择服务。使用本机 Pronunciada 时还需单独准备 Python 环境，首次使用可能下载模型。该环境按资源根定位。

已安装 `uv` 时可按下例准备开发版环境。安装版请将第一行改为 `$root = Join-Path $env:APPDATA 'dev.ietls4pass.desktop\third_party\pronunciada'`。保留已有环境，勿在正在使用的目录中重建。

```powershell
$root = Join-Path (Get-Location) 'third_party\pronunciada'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $root 'python'
$env:UV_CACHE_DIR = Join-Path (Get-Location) '.local\cache\uv\pronunciada'
uv venv --python 3.12 --managed-python (Join-Path $root 'runtime')
uv pip install --python (Join-Path $root 'runtime\Scripts\python.exe') 'pronunciada==1.3.0'
```

在设置中点「检查本机服务」。模型缓存位于同根 `model-cache/`，迁移 Python 环境前需核对内部绝对路径。

## 备份与换机

1. 在「设置 → 系统 → 备份与恢复」点「保存备份」。JSON 可包含作答、草稿、个人录音、分析、AI 会话、模型配置和题库关联信息。备份含个人内容，请私下保管。
2. 另存外部题库、音频、泛听原文、笔记、Prompt 和所需模型。写作题目讲解会写回题源 JSON，也要一起保存。另行管理密钥和登录凭据。
3. 在新电脑上点击「选择桌面备份」，核对预览。合并会保留冲突的本机记录。覆盖前会为可导出内容创建本机回退点。回退点不能完整恢复数据库，仍需保留原始备份。
4. 为恢复的题库选择原题库目录，核对音频绑定，重新配置密钥。抽查一条历史作答、一个草稿、一段录音和一份 Markdown。原版 v1/v2 记录使用「导入原版记录」走合并流程。
