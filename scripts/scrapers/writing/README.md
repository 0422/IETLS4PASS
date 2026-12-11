# 剑雅写作导出（ieltscat.xdf.cn）

把 `/practice/write/task1`、`/practice/write/task2` 下各分类的真题导出成 JSON，
按站点自己的分类建目录，每题带题干、图表图片、写作范文。

## 调用链

和听力一样，不用点页面，两个接口就够：

| 用途 | 请求 |
|---|---|
| 按分类列题 | `GET /api/list/ielts/4/sppt?value={分类参数}` |
| 取题干 / 图表 / 范文 | `GET /api/questionPreviewQuestion/{questionId}` |

分类参数的拼法（这就是页面上那几个 tab 背后的东西）：

| 视图 | value 格式 | 例子 |
|---|---|---|
| Task 1 按图表类型 | `1301_0_{类型key}` | `1301_0_1303` = 线型图 |
| Task 2 按题型 | `1302_0_{题型key}` | `1302_0_1309` = 利弊分析 |
| Task 2 题型 × 话题 | `1302_{话题key}_{题型key}` | `1302_1312_1309` = 环境类 + 利弊分析 |

key 来自 `GET /api/label/query/all`（`parentId=1301` 是 Task 1 的类型，`parentId=1302` 是 Task 2 的题型和话题）：

```python
Task 1: 1303 线型图 / 1304 柱状图 / 1305 流程图 / 1306 饼型图 / 1307 表格 / 1308 地图 / 1364 拼图
Task 2 题型: 1309 利弊分析 / 1310 是否同意 / 1311 说明文 / 1365 双边讨论
Task 2 话题: 1312 环境类 / 1313 政府类 / 1314 教育类 / 1315 媒体类 / 1316 社会生活类 / 1317 犯罪类
```

要点：

- 请求头要带 `FromURL: ieltscat.xdf.cn`，URL 带 `_t=毫秒`，否则 `{"status":42,"message":"非法请求"}`。
- 预览接口 `questionPreviewQuestion` 不需要 examId、不产生练习记录，直接就能拿到范文。
- `docList[code=9]` 就是**写作范文**（HTML，正文里带 `Band 6.5` 之类的分数）。
- `contentList[0]`（`sctype=302 写作题`）是题干；Task 1 的图表是题干 HTML 里的 `<img src="https://ieltscat-oss.xdf.cn/...">`。

## 目录结构

```
Writing/
├─ 导出清单.csv
├─ _index.json
├─ Task 1/
│  ├─ 线型图/
│  │  ├─ C19T1W1_剑雅19 Test 1.json
│  │  ├─ C19T1W1_剑雅19 Test 1.html
│  │  └─ C19T1W1_剑雅19 Test 1_files/   ← 图表图片
│  └─ 柱状图 / 流程图 / 饼型图 / 表格 / 地图 / 拼图/
└─ Task 2/
   ├─ 利弊分析/ 是否同意/ 说明文/ 双边讨论/
```

## 用法

```powershell
cd scripts

py fetch_ieltscat_writing.py --probe          # 检查 .local/secrets/scrapers/writing.txt 登录态
py fetch_ieltscat_writing.py --task 1         # 只导 Task 1
py fetch_ieltscat_writing.py --task 2 --html  # 导 Task 2 + 生成 HTML
py fetch_ieltscat_writing.py --html           # 全部（128 题）
```

| 参数 | 说明 |
|---|---|
| `--task 1` / `--task 2` | 只导对应 Task，缺省全导 |
| `--html` | 额外生成可读版 HTML |
| `--refresh` | 覆盖已有文件（默认跳过已存在的） |
| `--no-topics` | 不探测 Task 2 话题标签（省 24 次请求，但 `topics` 会空） |
| `--reindex` | 不联网，只重建 `_index.json` 和 `导出清单.csv` |
| `--out 目录` | 题库输出目录，默认 library/banks/writing |

## 单题 JSON

```jsonc
{
  "meta": {
    "task": "Task 1", "category": "线型图", "topics": [],
    "code": "C19T1W1", "book": "剑雅19 Test 1", "questionId": "8517",
    "qType": "线型图", "questionPage": "https://ieltscat.xdf.cn/practice/detail/write/8517"
  },
  "prompt": {
    "blocks": [ { "sctype": "302", "kind": "写作题", "html": "<p>The graph below...</p><img ...>", "text": "..." } ],
    "text": "题干纯文本",
    "images": [ { "url": "https://ieltscat-oss.xdf.cn/1004/xxx.png", "file": "…_files/img_xxx.png" } ]
  },
  "modelAnswer": [ { "html": "<p><b>考生作文</b>…", "text": "…", "band": "6.5" } ],
  "modelAnswerAvailable": true,
  "note": null,
  "raw": { "data": { …接口原样… } }
}
```

`prompt.blocks[].html` 保留原始排版；`images[].file` 是本地图片（已把 `src` 改成相对路径）。

## 现状与注意事项

- 共 **128 题**：Task 1 64 题（线型图12 / 柱状图12 / 流程图10 / 饼型图8 / 表格5 / 地图11 / 拼图6），
  Task 2 64 题（利弊分析17 / 是否同意18 / 说明文7 / 双边讨论22）。
- **剑雅 17、18 的 16 道题源站没有范文**（`docList[code=9]` 的 body 是 `null`），
  这些题 `modelAnswerAvailable=false`，`note` 里写明了原因——不是抓漏。
- 另有部分范文正文里**没有标注 Band 分数**（源站直接放正文，没有「考生作文/Band x.x」前言），
  这类 `models[].band` 是 `null`，清单里对应列为空。
- Task 2 的话题标签是通过 24 个「话题×题型」组合反查出来的，一道题可能属于多个话题。
- 图片共 61 张（Task 1 的图表），已本地化，离线可用。
- 内容为剑桥雅思版权材料，仅作个人离线复习。

## 标签以 koolearn 为准（apply_koolearn_tags.py）

ieltscat 的分类和 `liuxue.koolearn.com` 的分类是两套体系，后者更细。所以标签字段统一以
**https://liuxue.koolearn.com/ielts/write-0-{bookId}-0/** 为准，用脚本覆盖：

```powershell
py apply_koolearn_tags.py                 # 覆盖标签 + 重建 HTML/索引
py apply_koolearn_tags.py --dry-run       # 只看会改什么
py apply_koolearn_tags.py --reorganize    # 顺便按新分类移动目录
```

两套标签对照：

| Task 1（ieltscat → koolearn） | Task 2 题型（ieltscat → koolearn） |
|---|---|
| 线型图 → 曲线图 | 利弊分析 → 利弊比较题 |
| 饼型图 → 饼状图 | 是否同意 → 同意与否题 |
| 拼图 → 混合图 | 说明文 → 报告类 |
| 柱状图 / 流程图 / 表格 / 地图（同名） | 双边讨论 → 双边讨论题 |

koolearn 的话题比 ieltscat 多：还分 `城市化与全球化`、`科技类`、`抽象类`、`教育与科技类`。

题号对应规则：我们的 `C20T1W1` ↔ koolearn 的 `C20-T1-T1`。
**注意剑雅12**：ieltscat 把 Test 编成 5–8，对应 koolearn 的 T1–T4，脚本会自动换算。

覆盖后每个 JSON 的 `meta` 多出这些字段：

```jsonc
{
  "category": "报告类",              // ← 已改成 koolearn 的值
  "topics": ["抽象类"],              // ← 已改成 koolearn 的值
  "categoryIeltscat": "说明文",       // 原值留档
  "topicsIeltscat": ["社会生活类"],
  "tags": ["报告类", "抽象类"],       // koolearn 的完整标签
  "koolearnCode": "C5-T4-T2",
  "tagSource": "liuxue.koolearn.com"
}
```

覆盖范围：128 题里 **127 题匹配成功**，`category` 被改写 90 个，`topics` 被改写 24 个。
唯一没匹配的是 **C8T3W2**（剑雅8 Test 3 Task 2）——koolearn 的剑8 列表缺这一题，
它保留 ieltscat 的 `是否同意`，`tagSource` 标为 `ieltscat（koolearn 未收录）`。

重新用 `fetch_ieltscat_writing.py --refresh` 抓取后，标签会退回 ieltscat 那套，
再跑一次 `apply_koolearn_tags.py --reorganize` 即可还原。

默认归档根为 library/archive/剑雅真题/Writing/scraper-exports/。索引、CSV、原始写作响应和可选 HTML 归档，题面及题图留在题库。只传 --out 时兼容单目录输出，另用 --archive-out 覆盖归档根。
