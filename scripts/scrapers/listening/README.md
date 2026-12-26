# 导入听力题目和录音

[听力导入脚本](fetch_ieltscat_listen.py)按册、Test 和 Section 整理本人有权使用的 IELTS Cat 资料。已有分节 JSON 和音频时可直接[绑定目录](../../../docs/ops/local-resources.md#绑定资源目录)。

> 导入题目时，预览失败后脚本可能改用创建练习的方式获取详情，在站点账号中留下记录。只需要精听资料时用 `--no-questions`。请先备份已有题源。

## 先导一节

在仓库根目录用 `python --version` 确认是 Python 3。若使用 Windows 启动器，把下文的 `python` 换成 `py -3`。

需要题面和答案时，将本人有效的站点 Cookie 值作为单行文本存入 `.local/secrets/scrapers/listening.txt`。也可用 `--cookie-file` 指向仓库外的私有文件。**请勿把登录信息填入已跟踪的 `cookie.example.txt`。**

```powershell
python scripts/scrapers/listening/fetch_ieltscat_listen.py --probe
```

确认终端显示「已配置有效登录态」后，再选择有权限的一节。未提供有效凭据时脚本会跳过题目，终端显示完成也可能只有精听资料。

```powershell
python scripts/scrapers/listening/fetch_ieltscat_listen.py --books 20 --tests 1 --sections 1 --resume
```

| 默认目录 | 核对内容 |
|---|---|
| `library/banks/listening/剑雅听力导出/` | 分节 JSON 和题图。核对 `questions.ok`、`answers` 以及 `listening.sentences` |
| `library/media/listening/剑雅听力导出/` | 同层级录音，可对照 `listening.audioFile` |
| `library/archive/剑雅真题/listening/scraper-exports/` | `_index.json` 和可选的 HTML 预览 |

分别将「听力真题」和「听力真题音频」绑定到上表前两行的 `listening/` 层。打开对应 Section，确认能看到题目、播放录音并定位原文。导出索引只作留档。

## 调整范围

- `--books`、`--tests`、`--sections` 可用单值、逗号列表或范围。去掉筛选会扩大导入范围，先确认目录空间。
- `--resume` 在已有 JSON 大于 2 KiB 且找到录音或已选 `--no-audio` 时跳过该节。它不会核实旧文件有没有题目。需补题时确认登录有效，限定到该节并用 `--refresh` 重写 JSON，已有录音会复用。
- `--no-audio` 跳过录音下载，`--no-images` 不下载题图。`--images-only` 会下载缺失图片并可能改写已有 JSON。`--html` 额外生成预览，`--html-only` 根据已有 JSON 重建预览。
- 分别用 `--out`、`--audio-out`、`--archive-out` 指定题库、录音和归档。只指定 `--out` 时三类内容写入同一根目录。请选择仓库外的私有位置。
