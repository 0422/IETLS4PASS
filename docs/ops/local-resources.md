# 准备本地资源

开发版的默认目录相对于项目根，安装版相对于应用数据目录。「设置 → 系统 → 资源目录」可覆盖各类资源位置。题库支持的格式见 [数据契约](../design/data-contracts.md)。

| 资料 | 默认子目录 | 准备方式 |
|---|---|---|
| 听力题目 | `library/banks/listening/` | 保持书号、Test 和 Section 的相对层级，以及 JSON 引用的题图 |
| 听力录音 | `library/media/listening/` | 镜像题库的相对路径，使用同名文件或稳定题号，例如 `cambridge-20-1-1.mp3` |
| 9988 | `library/banks/answer-words/`、`library/media/answer-words/` | 题库根放索引、单元、分类和章节清单。独立媒体根放原 `audio/` 下的 `words/` 与 `chapters/` |
| 泛听 | `library/media/泛听素材/` | 一级目录是人物或合集。音频、视频与可选 `.txt`、`.md` 可以按同目录同主文件名关联 |
| 笔记和 Prompt | `user_data/notes/`、`user_data/prompts/` | 应用读写 UTF-8 Markdown，保留已有子目录和本机初始化标记 |

口语可以使用系统语音。需要 Kokoro 英式考官音色时，准备 `third_party/kokoro/` 下的 `config.json`、`tokenizer.json`、`tokenizer_config.json`、`onnx/model_quantized.onnx`、`voices/bf_emma.bin` 和 `voices/bm_george.bin`。可以在资源设置绑定其他已准备位置。

Pronunciada 的开发版默认根是项目的 `third_party/pronunciada/`，安装版默认根是应用数据目录下同名子目录。在选择的根创建 Python 环境即可，旧配置的环境与模型缓存应一起保留。

```powershell
$pronunciadaRoot = Join-Path (Get-Location) 'third_party\pronunciada'
$env:UV_PYTHON_INSTALL_DIR = Join-Path $pronunciadaRoot 'python'
$env:UV_CACHE_DIR = Join-Path (Get-Location) '.local\cache\uv\pronunciada'
uv venv --python 3.12 --managed-python (Join-Path $pronunciadaRoot 'runtime')
uv pip install --python (Join-Path $pronunciadaRoot 'runtime\Scripts\python.exe') 'pronunciada==1.3.0'
```

配置文本模型时，在「设置 → AI 模型」保存并测试自己的连接。学习数据导出不含个人 Markdown 或外部媒体。备份时单独保存这些目录。完整路径和兼容规则见 [目录架构规范](../architecture/directory-layout.md)。
