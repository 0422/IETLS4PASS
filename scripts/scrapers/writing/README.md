# 导入写作题目和题图

[写作导入脚本](fetch_ieltscat_writing.py)按 Task 和分类整理本人有权使用的 IELTS Cat 题目。若已有自己的 JSON，可直接使用[写作格式](../../../docs/design/data-contracts.md#写作)。

## 准备和导入

在仓库根目录用 `python --version` 确认是 Python 3。若使用 Windows 启动器，把下文的 `python` 换成 `py -3`。

将本人有效的站点 Cookie 值作为单行文本存入 `.local/secrets/scrapers/writing.txt`，或用 `--cookie-file` 指向仓库外的私有文件。

```powershell
python scripts/scrapers/writing/fetch_ieltscat_writing.py --probe
```

确认显示「登录态有效」后，按需选择一条命令。省略 `--task` 会处理两种任务。

```powershell
python scripts/scrapers/writing/fetch_ieltscat_writing.py --task 1
python scripts/scrapers/writing/fetch_ieltscat_writing.py --task 2
```

- 题面和配图写入 `library/banks/writing/Task 1/` 或 `Task 2/` 下的分类目录。将「写作真题」绑定到 `writing/`，打开一道题核对文字和图片。题源未提供范文时 `modelAnswer` 可为空。
- `library/archive/剑雅真题/Writing/scraper-exports/` 保存原始响应、`_index.json`、`导出清单.csv` 和 `--html` 生成的预览。`--reindex` 只根据已有文件重建索引和清单，无需联网。
- `--out` 更改题库输出目录，`--archive-out` 指定归档目录。只传 `--out` 时归档会与题库同根，原始响应会留在题目 JSON 内。自定义路径应在仓库外。

## 导入后找不到小作文

[题库页面](../../../src/features/WritingPractice.tsx)按图表类型精确筛选。[解析器](../../../src/domain/writing.ts)优先读取 `meta.category`。导出时的「线型图」「饼型图」「拼图」可能与界面上的「曲线图」「饼状图」「混合图」不一致。先对照题图确认类型，在题库副本中修正分类后重新打开。只改文件夹名不会覆盖已有的 `meta.category`。

## 更新已有资料

默认会跳过大于 1 KiB 的已有题目文件。**重新导入可能覆盖本机编辑的讲解、范文分析和标签。** 使用 `--refresh` 前先备份整个题库及题图，最好先导入另一目录比较。`--no-topics` 可跳过 Task 2 话题查询。

需要另外匹配分类时，可先预览[标签工具](apply_koolearn_tags.py)的匹配结果。此命令会联网查询标签，但不会改写题库。

```powershell
python scripts/scrapers/writing/apply_koolearn_tags.py --dry-run
```

去掉 `--dry-run` 会写回题目并重建索引，`--reorganize` 还会按分类移动文件。对依赖文件相对路径的旧记录，请先在副本中验证题号和历史关联。自定义题库请沿用相同的 `--out` 和 `--archive-out`。
