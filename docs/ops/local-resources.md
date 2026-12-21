# 准备本地资源

开发版的默认目录相对于项目根，安装版相对于应用数据目录。「设置 → 系统 → 资源目录」可覆盖各类资源位置。题库支持的格式见 [数据契约](../design/data-contracts.md)。

| 资料 | 默认子目录 | 准备方式 |
|---|---|---|
| 听力题目 | `library/banks/listening/` | 保持书号、Test 和 Section 的相对层级，以及 JSON 引用的题图 |
| 听力录音 | `library/media/listening/` | 镜像题库的相对路径，使用同名文件或稳定题号，例如 `cambridge-20-1-1.mp3` |
| 9988 | `library/banks/answer-words/`、`library/media/answer-words/` | 题库根放索引、单元、分类和章节清单。独立媒体根放原 `audio/` 下的 `words/` 与 `chapters/` |
| 泛听 | `library/media/泛听素材/` | 一级目录是人物或合集。保留现有音视频和子目录，按需[添加泛听原文](#添加泛听原文) |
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

<!-- 2026-12-21：单曲增量接入，无需变更整个素材库。 -->
## 添加泛听原文

<!-- 2026-12-21：说明成品 JSON 与制作来源文件的区别，避免误以为还要复制 TXT 和 SRT。 -->

已经有 MP3 时，每期只需再放一份为该音频制作的完整双语 `.transcript.json`。其中 `alignment.sourceFiles` 列出的 TXT、SRT 等只记录制作来源，播放时不用另外准备。即使是同一嘉宾的两期访谈，也要各用自己的 JSON。没有配套文件的节目仍可单独播放。

1. 在现有泛听目录找到要听的那一期。可在播放器左侧的素材标题上悬停，查看完整相对路径。Windows 资源管理器建议打开“文件扩展名”。
2. 对照本机实际音频文件名，只去掉最后一个扩展名，原样追加 `.transcript.json`。将制作好的 UTF-8 Schema v1 文件放在音频旁边。保留主名中的空格、多个句点、数字、括号、全角符号和大小写。
3. 在“专项练习 → 泛听磨耳”打开对应合集。点击“刷新目录”，也可以重选这条音频或点播放器右上角的重新加载按钮。核验时即可普通播放。核验通过后默认只显示英文，可切换为英中双语。
4. 时间戳播放整句。点击英、中文内的文字从对应短段开始。选择“短句”可反复听这个短段。手动滚动后如需跟随播放，点击“回到当前播放句”。

| 本机实际音频 | 放在旁边的原文 |
|---|---|
| `BBC.HARDtalk.2024.01.mp3` | `BBC.HARDtalk.2024.01.transcript.json` |
| `BBC.访谈 第2期(3).MP3` | `BBC.访谈 第2期(3).transcript.json` |
| `A city's sounds.mp3` | `A city's sounds.transcript.json` |

下载时的简称不能代替完整主名。JSON 里的 `audio` 可以保留制作时的旧副本名，例如多了 `(3)`。应用使用 SHA-256 核验当前音频的原始字节。无需修改 JSON 内容、移动其他节目、安装语音模型或配置 AI。应用只读外部原文，备份时请和音频一起单独保存。

| 提示或现象 | 排查方法 |
|---|---|
| 当前音频暂无双语原文 | 核对完整路径、双重扩展名、拼写和实际节目。仍可听音频，有旧 TXT、Markdown 或 SRT 时可点“显示原文” |
| 文件已移除或读取失败 | 检查目录绑定、外接磁盘、同步和写入是否已结束。文件可读后点“重试” |
| JSON 损坏、字段错误、版本不支持、时长不符 | 取回对应音频的完整 v1 文件。参考[字段校验与边界](../design/extensive-listening.md) |
| 未验证或哈希格式错误 | 请资源提供者核对 `audioSha256`。文件名相似和时长接近都不能证明是同一期 |
| SHA-256 不匹配 | 确认使用原版录音。重新编码或编辑标签都可能改变字节。不要把另一文件的哈希填回 JSON |
| 存在多个候选、版本或身份冲突 | 保留原记录和文件，先核对是否有同主名多音轨、Unicode 等价名、重复副本或复用的资源 ID。只对归属明确的文件使用配套原文 |
| 播放进度保存失败 | 先点“重试保存进度”。如果其他窗口已更新记录，可点“重新读取已保存进度”。取消保留本页位置，确认只放弃本次未保存的进度，并在库中上次保存的位置暂停 |
| 偏好读取或保存失败 | 可点“重试偏好”。会先读取原设置，合并这次已调整的字段，保留当前音频和位置 |

遇到未通过核验的原文时，应用保留普通播放并暂停关联这次进度。详细规则与[只读样本检查](extensive-listening-acceptance.md)可用于排查。
