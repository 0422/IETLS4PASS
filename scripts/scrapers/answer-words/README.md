# 导入 9988 答案词

[导入工具](fetch-9988.mjs)读取你本人有权访问的单元、专项和章节音频。已有资料可直接[绑定两个目录](../../../docs/ops/local-resources.md#绑定资源目录)，无需联网导入。

> **单元和专项导入会改变站点训练状态。** `unit`、`category`、`all` 和 `all-categories` 会创建听写训练，可能提交空答案、结束训练，遇到冲突时还会尝试结束账号内未完成的训练。请先在站点处理未完成的练习。若不希望账号发生这些变化，请只使用已有资料。

## 查询目录

在仓库根目录使用 Node.js 24。`catalog` 生成目录清单，不包含实际答案与音频。将个人登录信息保存在 `.local/secrets/scrapers/answer-words.txt`，也可用 `--cookie-file` 指向仓库外的私有文件。`probe` 查询可用权限，输出可能含账号信息，请勿公开。

```powershell
$tool = 'scripts/scrapers/answer-words/fetch-9988.mjs'
node $tool catalog
node $tool probe
```

## 按需准备内容

在同一 PowerShell 窗口中按需选择命令。示例编号需换成本人有权限的编号。单项命令会写入对应 JSON，请先备份已有的手工修改。

| 命令 | 产物或作用 |
|---|---|
| `node $tool unit A1-1` | 一份单元 JSON 和对应单词音频 |
| `node $tool category C2A` | 一份专项 JSON 和对应单词音频 |
| `node $tool chapters` | 章节录音和 `chapters.json` |
| `node $tool all`、`node $tool all-categories` | 按索引批量处理单元或专项，默认跳过已有条目。注意账号影响和磁盘空间 |
| `node $tool summary` | 根据本机已有文件按 `wordId` 去重，写入总览使用的 `summary.json` |
| `node $tool verify` | 检查索引对应的单元和专项、答案、已引用单词音频与条数。只导入部分时会报告其他缺项 |

请阅读终端列出的缺项。即使有缺项，`verify` 的退出码仍可能是 0。它不检查章节音频，请在「专项练习 → 9988答案词」分别试播单词和章节。

## 输出目录

- `library/banks/answer-words/` 存放 `index.json`、`units/`、`categories/` 及汇总和章节清单。
- `library/media/answer-words/` 存放 `words/` 和 `chapters/`。清单里的 `audio/` 前缀要保留。
- `library/archive/9988听力答案词/raw/` 存放原始目录响应，留在本机。

自定义目录时，各步沿用相同的 `--out`、`--audio-out` 和 `--raw-out`。只指定 `--out` 会将音频写在它的 `audio/` 下，原始响应仍使用默认归档根。`--force` 可能覆盖已有内容。
