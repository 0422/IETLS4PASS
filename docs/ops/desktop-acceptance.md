# 目录变更的桌面验收

- 桌面路径验收使用 `tests/desktop/layout-acceptance.json` 的独立应用标识和单独的 `WEBVIEW2_USER_DATA_FOLDER`。用 `pnpm tauri build --no-bundle --config tests/desktop/layout-acceptance.json` 准备验收程序，并为 `CARGO_TARGET_DIR` 指定单独的构建路径。验收前核对打开的数据库和 WebView2 位置。
- 核对设置页默认和显式绑定，抽查同名听力、剑雅 12 的历史 Test 映射、9988 单词及章节和泛听音视频。移除夹具中的一份音频后核对题面仍可用。
- 核对旧目录回退和已知搬迁绑定。另用缺失或不完整模型检查启动和错误反馈，再验证外置 Kokoro 合成和 Pronunciada 环境。
- 从隔离的旧 Markdown 目录读写测试笔记及 Prompt，确认保存位置、原有内容和初始化标记。恢复到新默认目录后再次复核。
- 复查历史作答、题库 ID、读写权限和便携备份。浏览器的解析及评分边界入口为 `/tests/browser/practice-boundary.html`。
