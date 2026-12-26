# IETLS4PASS

IETLS4PASS 是一款 Windows 雅思备考桌面应用。用自己的题库和音频练习听、说、读、写，记录、草稿和录音保存在本机。基础练习无需 AI 密钥。

[快速开始](#快速开始) · [补齐本机资料](#补齐本机资料) · [开发文档](docs/README.md) · [许可证](LICENSE)

- **听力与阅读**　按节或单篇作答，查看逐题得分与解析。单独复测失分题，保留原成绩。
- **口语与写作**　按题库原题练习口语，对照两次回答。写作支持草稿、历史提交和修订对比。
- **专项练习**　用自己的音频做泛听和逐句循环，练习答案词听写、发音、词汇及打字。
- **学习回顾**　在「总览」查看进度，按需启用 AI 陪练、单次批改和分科汇总。

## 快速开始

准备 Windows、Node.js 24、pnpm 10.32.1、Rust MSVC 工具链、Visual Studio C++ 桌面开发工具和 WebView2。详见[环境配置](docs/ops/build-env.md)。

> **已使用安装版的用户请注意**　开发版默认打开同一个学习数据库。试用新代码前请先看[隔离桌面工作区](docs/ops/desktop-acceptance.md#隔离桌面工作区)。

克隆仓库后，在包含 `package.json` 的目录打开 PowerShell。

```powershell
pnpm install --frozen-lockfile
pnpm tauri dev
```

桌面窗口打开后，可用[一组自编口语题](docs/design/data-contracts.md#口语)完成首次练习，无需真题、麦克风或密钥。只预览界面时可单独运行 `pnpm dev`。

## 补齐本机资料

仓库不含真题、学习记录、泛听素材、9988 资料或外部模型。**已有资料**时，直接在「设置 → 系统 → 资源目录」按[目录对照表](docs/ops/local-resources.md#绑定资源目录)绑定题库和音频。

**需要导入**时，请取同版本源码，在仓库根目录打开 PowerShell。联网前先按[登录文件说明](docs/ops/local-resources.md#从账号导入资料)准备个人凭据。

脚本默认把题目写入 `library/banks/`，音频写入 `library/media/`。使用安装版时，也要把应用指向这些输出目录。

- [口语](docs/design/data-contracts.md#口语)　按示例制作 JSON，放入 `library/banks/speaking/`。
- [泛听](docs/ops/local-resources.md#添加泛听原文)　把自备音视频放入 `library/media/泛听素材/合集名/`。同名 `.transcript.json` 可选。项目提供[原文校验工具](docs/ops/extensive-listening-acceptance.md#只读样本检查)，节目和原文需自行准备。

<details>
<summary><strong>阅读、核心词表与词典</strong> · 转换已有的兼容源项目</summary>

先核对[必需的输入文件](docs/ops/local-resources.md#转换阅读与词典)，把路径换成自己的源目录。转换会重写同名输出。

```powershell
$source = 'D:\资料\IELTS-practice-main'
pnpm banks:convert "$source"
node scripts/data/convert-reading-dictionary.mjs "$source"
```

</details>

<details>
<summary><strong>听力与写作</strong> · 用 Python 3 按需导入</summary>

先用 `python --version` 确认是 Python 3。只有 Windows 启动器时，将 `python` 换成 `py -3`。仅导入本人获准使用的资料。

按[听力指南](scripts/scrapers/listening/README.md)或[写作指南](scripts/scrapers/writing/README.md)验证登录状态。

听力先试一节。脚本可能在站点账号中创建练习记录。

```powershell
python scripts/scrapers/listening/fetch_ieltscat_listen.py --books 20 --tests 1 --sections 1 --resume
```

写作可单独导入小作文。需要大作文时将 `1` 改为 `2`。

```powershell
python scripts/scrapers/writing/fetch_ieltscat_writing.py --task 1
```

</details>

<details>
<summary><strong>9988 答案词</strong> · 查询目录并按权限导入</summary>

先按[9988 指南](scripts/scrapers/answer-words/README.md)准备个人登录文件。以下命令生成目录并查询权限，不会下载单元内容。

```powershell
$tool = 'scripts/scrapers/answer-words/fetch-9988.mjs'
node $tool catalog
node $tool probe
```

**导入单元或专项可能自动结束账号中未完成的听写。** 先在站点处理已有练习，再按指南选用 `unit`、`category` 或 `chapters`。导入后用 `node $tool verify` 核对缺项，并在应用中试播音频。

</details>

## 隐私与备份

在线分析、AI 对话或语音转写可能将相关文本、题图或录音发送给服务商。使用前请核对接收方、范围和费用。密钥只在本机设置，勿提交 Cookie、个人笔记、数据库或备份文件。

在「设置 → 系统 → 备份与恢复」保存学习记录。外部题库、媒体、Markdown 笔记和自定义 Prompt 需[单独备份](docs/ops/local-resources.md#备份与换机)。

## 参与开发

前端使用 React 和 TypeScript，桌面端使用 Tauri 2、Rust 和 SQLite。请先阅读[目录与数据流](docs/architecture/directory-layout.md)、[测试与验收](docs/ops/desktop-acceptance.md)及[发布前检查](docs/ops/release.md)。反馈问题时请附合成样例和复现步骤。

项目采用 [GNU GPL v3](LICENSE)。第三方字体见[字体许可](public/fonts/source-sans-3/LICENSE.md)。
