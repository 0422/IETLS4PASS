# 公开源码与构建发布

GitHub 仓库、前端 `dist/` 和 Windows 安装包分别有自己的文件清单。发布前逐层核对。只运行前端检查无法判断 Git 历史是否含有个人资料。

## 检查源码完整性

从仓库根目录检查实际准备提交的文件。把同一功能用到的前端模块、Rust 子模块、共享 JSON、迁移、合成测试和说明一起核对。尤其留意 `??` 标记的新文件，漏掉它们会导致其他人克隆后缺少依赖。

```powershell
git status --short --untracked-files=all
git diff --cached --name-status
git diff --cached --check
git ls-files --cached --ignored --exclude-standard
```

最后一条列出已跟踪却命中忽略规则的路径，预期为空。[.gitignore](../../.gitignore) 只影响新文件的默认加入方式，无法移除已跟踪文件、按大小过滤文件或清理旧提交。请按路径选择要提交的文件，避免强制加入被忽略的资料。

- 保留 `src/`、`src-tauri/`、`shared/contracts/`、`scripts/`、`tests/`、`docs/`、通用配置、许可和两端锁文件。`src-tauri/default-prompts/` 下的系统模板和 `public/` 下允许发布的字体及图片是构建输入。
- 题库、泛听、9988、个人录音、用户文档、数据库、备份、日志、截图、模型权重和登录文件均留在本机。自定义输出路径也需检查。提交前在本机检查差异中的账号、API 密钥和个人路径，避免将原始输出贴入公开问题。

## 提交前检查大文件和凭据

以下命令检查 Git 暂存区的完整快照，包括以前就已跟踪的文件。第一步列出至少 1 MiB 的文件，输出字节数和路径。这个大小仅供复核，例如 `public/whale-girl-assistant.png` 属于[应用资源清单](../../scripts/build/release-assets.json)。第二步只显示疑似密钥或会话凭据所在的文件名。

```powershell
git ls-files --format='%(objectsize) %(path)' | Where-Object {
    $_ -match '^(\d+) ' -and [long]$Matches[1] -ge 1MB
}

$tokens = 'sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}'
$sessions = '(SESSION=|Bearer[[:space:]]+)[A-Za-z0-9._%+/=-]{18,}|-----BEGIN ([A-Z]+ )?PRIVATE KEY-----'
git grep --cached -IlE -e $tokens -e $sessions --
$LASTEXITCODE
```

`git grep` 返回 0 表示有匹配，1 表示未匹配，其他值表示检查出错。这里只覆盖常见文本格式，仍需人工检查自定义凭据、图片、私人路径和提交内容。确认安全后在本机提交。

## 首次公开已有项目

**删除当前版本中的文件仍会保留旧提交里的副本。** 先用 `git log --format= --name-only HEAD | Sort-Object -Unique` 查看当前分支历次提交涉及的路径，并检查旧版本内容。 若历史中出现私有材料，不要直接把这条历史推到公开仓库。可从已审查的提交导出纯源码，在仓库外解压，复查后为公开版本独立初始化 Git。原仓库及历史保持不变。

```powershell
$archive = Join-Path $env:TEMP ("ietls4pass-source-" + [guid]::NewGuid() + ".zip")
git archive --format=zip --output="$archive" HEAD
$archive
```

导出只包含 `HEAD` 的文件，未提交和未跟踪的改动不会进入 ZIP。它不会自动筛除该提交中已有的敏感文件。请在干净目录验证[安装与启动](build-env.md)和[回归用例](desktop-acceptance.md)，确认示例和链接可用。如有真实凭据外泄，先撤销并换新凭据。

## 前端资源检查

默认发布不带学习资料。在新的 PowerShell 中明确关闭题库打包，再构建。

```powershell
$env:IETLS4PASS_BUNDLE_BANKS = '0'
pnpm build
```

`pnpm build` 依次执行类型检查、Vite 构建和 `pnpm verify:dist`。对已有产物可单独运行 `pnpm verify:dist`。普通发行版应显示 **0 篇内置阅读**，且没有未允许文件或缺失项。

- [Vite 配置](../../vite.config.ts)按[资源清单](../../scripts/build/release-assets.json)输出应用图片、字体、许可和 ONNX Runtime。Kokoro 权重、音色、Pronunciada 环境与个人文件独立准备。
- `IETLS4PASS_BUNDLE_BANKS=1` 会额外读取阅读索引、篇目、指定题图和词表。仅在已有明确分发授权且准备了全部输入时使用，公开的通用包保持关闭。
- 调整内置资源时，同步核对[资源回归用例](../../tests/release-assets.test.mjs)。[Tauri 配置](../../src-tauri/tauri.conf.json)使用 `../dist`，`bundle.resources` 应保持为空。

## Windows 安装包

在已配置的 Windows 环境中执行。第一条构建 NSIS 安装包，第二条校验已有安装包与当前 `dist/`，需要 7-Zip。

```powershell
pnpm tauri build
pnpm verify:release
```

[校验脚本](../../scripts/build/verify-release.mjs)依次从 `CARGO_TARGET_DIR`、本机 `.cargo/config.toml` 或 `src-tauri/target` 推断产物目录，在 `release/bundle/nsis/` 内查找当前版本的安装包。也可以传入明确路径，例如 `pnpm verify:release "D:\release\IETLS4PASS-setup.exe"`。找不到 7-Zip 时，将 `SEVEN_ZIP` 设为 `7z.exe` 的完整路径。

只检查可信的本机构建。脚本会解出并运行包内的 `ietls4pass.exe --list-bundled-assets`，比较嵌入资源路径与 `dist/` 文件列表，并输出安装包大小和 SHA-256。路径一致无法证明每个文件的内容都相同，仍需在隔离环境验证安装和首次启动。
