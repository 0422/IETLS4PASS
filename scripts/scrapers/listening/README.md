# 剑雅听力导出（ieltscat.xdf.cn）

把 `https://ieltscat.xdf.cn/practice/listen/order` 里每本剑雅的 **每个 Test 的每个 Section**，
导成「一个 Section 一个 JSON」：精听原文 + 音频 + 题目原文 + 答案 + 逐题解析。

## 先说结论：不用点页面，直接打接口

这个站是 Vue 单页应用，页面上的「点击」本质是接口请求。真正要调的只有 3 个：

| 用途 | 请求 |
|---|---|
| 书目 + Test + Section 清单 | `GET /api/list/ielts/1/order?value=0`（全部书目）<br>`GET /api/list/ielts/1/order?value={bookId}`（某本书的 4 个 Test 和每个 Test 的 4 个 Section） |
| 精听原文 + 音频（点「精听练习」） | `POST /api/newquestion/getIntensive`，表单 `qId={listenId}` |
| 题目 + 原文 + 音频 + 答案 + 解析 | `GET /api/questionPreviewQuestion/{questionId}` |

要点：

- 请求头必须带 `FromURL: ieltscat.xdf.cn`，URL 上带一个 `_t=毫秒时间戳`，否则返回 `{"status":42,"message":"非法请求"}`。
  这两个是站点自己 axios 拦截器加的，不是签名，照抄即可。
- **精听原文接口不需要登录**，直接就能拿到逐句中英文、起止时间和 mp3 地址。
- **题目接口需要登录 Cookie**（不带就是 `非法请求`）。
- `Section` 的 `listenId` 和 `questionId` 是两个不同的 id：`listenId` 喂给精听接口，`questionId` 喂给题目接口。
  清单接口一次就把两个都给了，不用去详情页里翻。

### 为什么用「预览」接口，而不是做题页 / 结果页

站内三条页面链路，各有各的坑：

| 页面 | 背后接口 | 问题 |
|---|---|---|
| `/practice/detail/listen/{qId}/{examId}` 做题页 | `/api/question/{examId}/{qId}` | `contentAnalyze` 是 `null`，**没有答案也没有解析** |
| `/practice/result/listen/{qId}/{reportId}` 结果页 | `/api/report/practice/{reportId}` | 必须先交卷生成 report，且会在你账号下留练习记录 |
| `/practice/analyze/listen/{qId}/{examId}` 解析页 | `/api/questionReviewQuestion/{examId}` | 同样要先交卷，否则返回 `{"code":1012,"data":"报告信息不存在"}` |

`/api/questionPreviewQuestion/{questionId}` 是模考「预览」用的接口，一次返回全了：

- `docList[code=7]` → 听力原文（HTML）
- `docList[code=6]` → 音频地址
- `contentList[].content` → 题目块（HTML，表格/选项都在里面）
- `contentList[].contentAnalyze` → 逐题解析（HTML）
- `bPA.scoreList[].rightAnswer` → 标准答案（多解用 `|` 分隔，选择题是字母组合如 `BD`）

**不需要 examId，不需要交卷，不产生任何练习记录。**

## 题目格式是怎么保留的

站点的题目不是一张图，而是**有序的 HTML 块**，每块的 `sctype` 决定渲染成什么控件：

| sctype | 含义 | 例子 |
|---|---|---|
| `101` | 富文本（题组说明） | `Questions 1–10 / Complete the table below.` |
| `201` | 文本选择题 | 题干 + A–E 选项 |
| `202` | 多媒体选择题 | 选项 A/B/C 是**图片**（如饼图比例题） |
| `208` | 拖拽填空 | 小标题 + 空位 + 词库 |
| `216` | 文本填空（表格/摘要） | 完整 `<table>`，空位是输入框 |

导出时按顺序保留每块的原始 HTML（`questions.blocks[].html`），所以：

- **表格题的合并单元格、列宽、表头** = 原样 `<table>`，浏览器打开就能还原；
- **选择题的选项顺序和 A/B/C** 在 HTML 里，`answers` 里给的是字母（如 `BD`）；
- **空位**就是 HTML 里的输入框位置，配合 `answers[].questionIndex` 能一一对应。

代价是：`questions.questionText` 是把 HTML 拍平后的纯文本，方便肉眼扫，但**表格结构会丢**。
要还原版式请用 `blocks[].html` 或 `raw`。

### 图片（地图题、平面图、图表、图片选项）

图有两种藏法，都要处理：

1. **块 HTML 里的 `<img>`** —— 地图题、平面图、图表，是块 `title` 的绝对地址；
2. **选项里的 `<img>`** —— `sctype=202`「多媒体选择题」，A/B/C 本身就是图片。
   这类选项必须保留原始 HTML（`options[].html`），只留纯文本会把图丢掉。

导出时会：

1. 把每个 `<img>`（块内 + 选项内 + 解析内）下载到 `<Section>_files/` 目录（按 URL 的 md5 命名）；
2. 把 HTML 里的 `src` 改成本地相对路径，文件离线可看；
3. 原始地址保留在 `questions.images[]`，方便核对或重下。

```jsonc
"images": [ { "url": "https://ieltscat-oss.xdf.cn/1004/1618470065959180.png",
              "file": "Test 1_Section 2_files/img_9bc20e3f2d.png" } ],
"options": [ { "name": "A",
               "html": "<p><img src=\"Test 3_Section 2_files/img_4521843a7e.png\"></p>",
               "text": "" } ]
```

256 个 Section 里有 33 个带图，共 40 张（地图题集中在 Section 2）。

### 可读版 HTML

JSON 里的 HTML 是给程序用的，直接看不太方便。加 `--html` 会额外生成一份 `<Section>.html`：
音频播放器、听力原文、排版好的表格/地图/选项、答案表、逐题解析，**双击用浏览器打开就能看**。

```powershell
py fetch_ieltscat_listen.py --html-only    # 给已有的 256 个 JSON 补生成 HTML
```

## 用法

```powershell
cd scripts

# 0) 只检查 Cookie 有没有效
py fetch_ieltscat_listen.py --probe

# 1) 先跑一本一个小样
py fetch_ieltscat_listen.py --books 20 --tests 1

# 2) 补齐题目/答案/解析（需要本机登录态）
py fetch_ieltscat_listen.py --books 20 --tests 1 --resume

# 3) 全量：剑雅 5-20，共 16 本 × 4 Test × 4 Section = 256 个
py fetch_ieltscat_listen.py --resume
```

常用参数：

| 参数 | 说明 |
|---|---|
| `--books 20`、`--books 19-20`、`--books 5,8,20` | 只导指定书 |
| `--tests 1`、`--sections 1,4` | 只导指定 Test / Section |
| `--no-audio` | 不下载 mp3 |
| `--no-questions` | 只导精听原文，不碰登录接口 |
| `--resume` | 跳过已存在的 JSON（断点续跑，补跑都靠它） |
| `--out 目录` | 输出目录，默认 `library/banks/listening/剑雅听力导出` |

## Cookie 怎么拿

**方式一（推荐，最不容易抄错）**：Network 面板里右键任意一条 `/api/...` 的 xhr 请求 →
Copy → **Copy as cURL (bash)** → 整段粘进 `.local/secrets/scrapers/listening.txt`。脚本会自动从里面取出 Cookie。

**方式二**：右键请求 → 在 Headers → **Request Headers** 里找到 `Cookie:` 那一行，
复制冒号后面**整串**，粘进 `.local/secrets/scrapers/listening.txt`（单行，不要带 `Cookie:` 前缀也行）。

**方式三**：Application（应用）→ Cookies → `https://ieltscat.xdf.cn`，
把 `U2AT`、`e2mf`、`JSESSIONID` 等拼成 `名=值; 名=值` 的格式。

存好后先验证：

```powershell
py fetch_ieltscat_listen.py --probe
```

返回 `code:200` 才有效。Cookie 会过期（几小时到几天），失效后脚本会提示
`Cookie 无效或已过期`，重新复制一次即可。

## 输出结构

```
剑雅听力导出/
├─ 导出清单.csv
├─ _index.json                     总索引
└─ 剑雅16/
   └─ Test 1/
      ├─ Test 1_Section 2.json     ← 一个 Section 一个 JSON
      ├─ Test 1_Section 2.html     ← 可读版（--html）
      ├─ Test 1_Section 2.mp3
      └─ Test 1_Section 2_files/   ← 题目里的图片
```

每个 JSON 的结构：

```jsonc
{
  "meta":      { "book", "test", "section", "subTitle", "listenId", "questionId",
                 "questionPage", "answerSource", ... },
  "listening": {                      // 精听页那部分
    "audioUrl": "...mp3",
    "audioFile": "Test 1_Section 1.mp3",
    "transcript": "整段原文，按句换行",
    "sentences": [                    // 逐句，带时间轴，可直接做字幕
      { "sortNum": 1, "start": "0.0", "end": "4.32", "en": "...", "zh": "..." }
    ],
    "transcriptHtml": "<p>WOMAN: ...</p>"   // 原文的原始 HTML
  },
  "questions": {
    "ok": true,
    "blocks": [                       // 有序题目块，逐块保留原始 HTML
      { "sctype": "101", "kind": "富文本",     "html": "<p>Questions 1–10</p>", "text": "...",
        "options": [], "value": null, "blanks": [] },
      { "sctype": "216", "kind": "文本填空题", "html": "<table>...</table>",    "text": "...",
        "options": [], "value": null, "blanks": [] },
      { "sctype": "201", "kind": "文本选择题", "html": "<p>Which ...</p>",      "text": "Which ...\nA. ...\nB. ...",
        "options": [ { "name": "A", "text": "receiving support from local restaurants" } ],
        "value": "BD",               // 块内自带的标准答案
        "blanks": [] },
      { "sctype": "208", "kind": "拖拽填空题", "html": "<p>...<input ...></p>",  "text": "...",
        "options": [ { "name": "A", "text": "This is only relevant to young people." } ],
        "value": null,
        "blanks": [ { "sccode": "Q8485_732449", "value": "D", "order": 1 } ] }
    ],
    "questionText": "拍平后的纯文本（表格结构会丢，仅供快速阅读）",
    "raw": { "data": { "docList": [...], "contentList": [...], "bPA": {...} } }
  },
  "answers": [                        // 标准答案，按题号排序
    { "questionIndex": 1, "scoreCode": "Q8534_933330",
      "rightAnswer": "fish", "accepted": ["fish"], "answerContent": null }
  ],
  "analysis": [                       // 逐题解析
    { "pageId": "12670", "html": "<p>1. 根据表头……</p>", "text": "1. 根据表头……" }
  ]
}
```

几个字段的用法：

- `answers[].accepted` 已经把 `rightAnswer` 按 `|` 拆好：`"115|£115|a hundred fifteen"` → 三个可接受写法；
  选择题是字母组合，如 `"BD"`（多选两道）。
- `questions.blocks[].html` 是**唯一能还原版式**的地方（表格、空位、选项顺序）。
- `questions.raw` 是接口原样返回，字段最全，排查问题看它。

## 常用参数补充

| 参数 | 说明 |
|---|---|
| `--refresh` | 重抓并覆盖已有 JSON（音频已存在则不重下）。改了导出逻辑后用它全量重刷 |
| `--images-only` | 不调接口，只给已有 JSON 补下图片、改本地路径（秒级） |
| `--html` / `--html-only` | 生成 / 重新生成可读版 HTML |
| `--no-images` | 只留远程图片地址，不下载 |

## 注意事项

- 默认每次请求之间随机停 0.25–0.6 秒，别把间隔调到 0，容易被限流。
- 全量音频大约 1.1–1.5 GB。
- 用「预览」接口取题目，**不会在你账号下创建练习记录**，可以放心反复跑。
  （只有预览失败、回退到「建练习 + 取详情」时才会留记录。）
- 导出的内容是剑桥雅思版权材料，仅作个人离线复习，别二次分发。

默认录音目录为 library/media/listening/剑雅听力导出/，归档目录为 library/archive/剑雅真题/listening/scraper-exports/。可用 --audio-out、--archive-out 覆盖。只传 --out 时兼容原有单目录。
