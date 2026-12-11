# 9988 答案词导入

工具只读取当前账号已有权限的资料。默认写入 `library/banks/answer-words/` 的题目清单、`library/media/answer-words/` 的音频，以及 `library/archive/9988听力答案词/raw/` 的原始目录响应。

需要登录时，可在 `.local/secrets/scrapers/answer-words.txt` 保存自己的 Cookie。显式 `--cookie`、`--cookie-file` 和 `IELTS9988_SESSION` 仍可用。凭据只供本机工具使用。

使用 `node scripts/scrapers/answer-words/fetch-9988.mjs verify` 核对已有资料，该命令只检查本机文件。`--out` 指定独立资料包时默认使用其 `audio/` 子目录，也可以用 `--audio-out` 指定另一位置。
