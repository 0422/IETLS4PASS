<!-- 2027-01-11：入口说明与长期目录架构规范分开维护。 -->
# IETLS4PASS

IETLS4PASS 是一款以本地题库为基础的 Windows 雅思备考应用，覆盖听、说、读、写四科练习，并提供逐句精听、泛听、AI 陪练、发音训练和错词复练。学习记录保存在本机。

![应用总览](docs/assets/screenshots/overview.jpg)

## 运行

在项目根目录安装依赖并启动桌面开发版。使用项目指定的 pnpm 版本。Node 自动化回归使用 Node 24。

```powershell
pnpm install --frozen-lockfile
pnpm tauri dev
```

`pnpm dev` 可单独启动浏览器预览。桌面运行需要 Rust、Windows C++ 工具链和 WebView2。更多说明见 [开发与运行环境](docs/ops/build-env.md)。

## 准备资料

在「设置 → 系统 → 资源目录」选择已有题库、音频或模型目录，也可以按默认结构放置文件。开发版的资源根是项目目录，安装版的资源根是 Windows 的 `%APPDATA%\dev.ietls4pass.desktop\`。

| 目录 | 内容 |
|---|---|
| `library/banks/` | 题目、答案、解析、题图和词表 |
| `library/media/` | 听力真题、9988 和泛听的外置音频 |
| `library/materials/`、`library/archive/` | 学习参考资料及原始留档 |
| `user_data/` | 本机笔记、备忘录和自定义 Prompt |
| `third_party/` | 外置 Kokoro 模型及 Pronunciada 环境 |
| `src/`、`src-tauri/`、`shared/` | 前端和 Rust 实现及跨端协议 |
| `public/`、`scripts/`、`tests/`、`docs/` | 内置静态资源、工程工具、测试及维护文档 |

[本地资源使用说明](docs/ops/local-resources.md) · [题库格式](docs/design/data-contracts.md) · [目录架构规范](docs/architecture/directory-layout.md)

## 检查与备份

设置页可以导出工作区备份。Markdown 笔记、Prompt 和题库媒体应另外保管。单独更换音频目录时，历史记录仍通过题源关联。

`pnpm test:domain` 运行 Node 回归。`pnpm verify:dist` 检查现有前端产物。桌面验收和分发边界见 [验收指南](docs/ops/desktop-acceptance.md) 与 [构建资源检查](docs/ops/release.md)。
