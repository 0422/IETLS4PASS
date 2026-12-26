# 题库格式与示例

每个例子都是自编数据，使用 UTF-8 JSON。先在空白测试目录中准备一种题库，再到桌面版「设置 → 系统 → 资源目录」选择对应类型，点击「更改目录」。已有学习记录时请用[隔离工作区](../ops/desktop-acceptance.md#隔离桌面工作区)。

[口语](#口语) · [阅读](#阅读) · [听力](#听力) · [写作](#写作) · [词汇和答案词](#词汇和答案词) · [成绩与草稿](#成绩与草稿)

## 口语

**第一次运行建议从这份文件开始。** 在空目录中保存 `weekend.json`，将「口语真题」绑定到该目录。

```json
{
  "format": "ietls4pass-speaking-v1",
  "part": 1,
  "topics": [
    {
      "id": "demo-weekend-01",
      "category": "日常生活",
      "title": "Weekends",
      "questions": ["What do you usually do on Sunday mornings?"]
    }
  ]
}
```

1. 进入「真题练习 → 口语题库 → 历年真题 → Part 1」，找到 **Weekends**，点「开始练习」。
2. 保持「题库原题 · 本机」，在详情中开始练习。输入一句英文，例如 `I usually take a walk by the river.`，点「提交本机回答」。
3. 这份题包只有一道题，提交后本轮结束。重新进入话题，应能看到刚才的问答。没有系统语音时仍可看文字作答。

`part` 为 1、2 或 3。每个话题需要非空的 `id`、`category` 和 `title`。Part 1 和 3 的本机提问依赖 `questions`，Part 2 可另用 `cueCard` 提供题卡。顶层添加非空 `season` 后，题包会出现在「季度新题」。历年话题由 Part 和 ID 标识，季度题还包括季度名。重复标识会合并，请勿用已有 ID 发布另一题。

实现见[题包解析](../../src/domain/speaking.ts)和[练习状态](../../src/domain/speakingPractice.ts)。

## 阅读

绑定「阅读题库」时，选择直接包含 `index.json` 的目录。单篇文件还要放在这一层下的 `reading/` 中。例如下面两份文件构成一个完整的单题题库。

**`index.json`**

```json
{
  "schemaVersion": "IETLS4PASSBankV1",
  "source": "demo",
  "aliases": {},
  "entries": [
    { "examId": "p1-demo-1", "title": "Library hours", "category": "P1", "hasExplanation": false }
  ]
}
```

**`reading/p1-demo-1.json`**

```json
{
  "exam": {
    "examId": "p1-demo-1",
    "meta": { "title": "Library hours", "category": "P1" },
    "passage": {
      "blocks": [{ "blockId": "p1", "kind": "html", "html": "<p>The library opens at noon.</p>" }]
    },
    "questionGroups": [{
      "groupId": "g1",
      "kind": "fill-blank",
      "questionIds": ["q1"],
      "bodyHtml": "<p>The library opens at <input name=\"q1\">.</p>"
    }],
    "questionOrder": ["q1"],
    "answerKey": { "q1": "noon" }
  },
  "explanation": null
}
```

打开 **Library hours**，填写 `noon`，预期得 1/1 分。读不到篇目时先核对索引、文件名和 `exam.examId`。能看到文章却不能作答时，检查输入框的 `name`、题组的 `questionIds`、`questionOrder` 和 `answerKey` 是否使用相同题号。

分类取 `P1`、`P2` 或 `P3`。题图保留 `media/` 相对位置。`aliases` 用于旧题号映射。完整字段见[阅读类型](../../src/domain/types.ts)，已有兼容源项目可[批量转换](../ops/local-resources.md#转换阅读与词典)。

## 听力

目录扫描依靠文件名识别书号、Test 和 Section。下面的 `剑雅21 Test 1-Section 2.json` 仅借用命名规则，内容完全虚构，请放在独立示例目录，避免与已有题号冲突。

```json
{
  "format": "ietls4pass-listening-v1",
  "parts": [{
    "part": 2,
    "questions": [
      { "prompt": "The tour starts at ____.", "answer": ["9:30", "9.30"] },
      { "prompt": "Meet outside the ____.", "answer": "library" },
      { "prompt": "Which day?", "options": ["A. Monday", "B. Friday"], "answer": "B. Friday" },
      { "prompt": "Bring a ____.", "answer": "notebook" },
      { "prompt": "The guide is called ____.", "answer": "Sam" },
      { "prompt": "Take bus number ____.", "answer": "12" },
      { "prompt": "Get off at ____ Street.", "answer": "King" },
      { "prompt": "The first stop is the ____.", "answer": "museum" },
      { "prompt": "Lunch is in the ____.", "answer": "park" },
      { "prompt": "The tour lasts ____ hours.", "answer": "3", "explanation": "The tour ends at 12:30." }
    ]
  }]
}
```

- 新建可判分的分节文件时，每份放一节、每节 10 题。`part` 取 1 至 4，与文件名一致。示例从第 11 题排到第 20 题。填空的数组表示多种可接受写法，单选题可填写完整选项。
- 默认把同名录音放在独立音频根下的相同相对位置。上面的 JSON 定义题面和答案，练习听音还需配套录音。旧同目录录音与声明文件名的规则见[资源查找顺序](../architecture/directory-layout.md#资源查找顺序)。
- [听力工具](../../scripts/scrapers/listening/README.md)的导出格式另走[导出解析器](../../src/domain/listeningExport.ts)。`questions.ok` 为假时要检查题面是否可用。`listening.sentences` 的起止时间单位是**秒**，与[泛听双语原文](extensive-listening.md)的**整数毫秒**不同。

实现见[目录发现](../../src/domain/bankSource.ts)、[分节解析](../../src/domain/listening.ts)与[题面读取](../../src/services/listeningBank.ts)。

## 写作

将以下文件保存为 `Task 2/同意与否题/demo.json`，将「写作真题」绑定到 `Task 2` 的上一级。在「写作题库 → 大作文」中选择全部话题与题型，查找 **Weekend classes**。

```json
{
  "meta": {
    "task": "Task 2",
    "questionId": "demo-classes-01",
    "book": "Weekend classes",
    "category": "同意与否题",
    "topics": ["教育类"]
  },
  "prompt": { "text": "Schools should offer optional weekend classes. To what extent do you agree or disagree?" },
  "modelAnswer": []
}
```

- 目录与 `meta.task` 必须一致。应提供稳定的 `meta.questionId`，缺省时使用相对文件名，移动文件可能改变关联。题面可用 `prompt.text` 或 `prompt.blocks[].html`。
- Task 1 题图用 `prompt.images[].file` 指向配套文件。列表按图表类型精确筛选，`meta.category` 应与[界面分类](../../src/features/WritingPractice.tsx)一致，例如「柱状图」「曲线图」。[小作文批改](writing-task1-v2.md)另说明原图和结构化图表的使用条件。
- 「题目讲解」会把编辑后的 Markdown 写回顶层 `explanation`。`modelAnswer[].analysis` 是题库提供的只读范文分析。重新导入前先备份编辑过的题源。

实现见[写作解析](../../src/domain/writing.ts)和[题源读写](../../src-tauri/src/store/bank.rs)。

## 词汇和答案词

| 入口 | 文件约定 |
|---|---|
| 词表与查词 | `ielts_core.json` 和 `awl.json` 为数组，`ielts_538.json` 含 `words` 数组和 `notes` 对象，`ecdict.json` 含 `entries` 对象。词条编辑和复习记录另存于工作区 |
| 9988答案词 | `index.json` 的 `format` 为 `ietls4pass-answer-words-v1`，含 `units` 与 `categories` 数组。`units/<code>.json` 和 `categories/<code>.json` 使用 `ietls4pass-answer-words-item-v1` |
| 听写与章节 | `words[].wordId` 标识单词，`accepted` 提供可接受写法，`audio` 保留 `audio/words/` 前缀。`chapters.json` 记录章节音频，`summary.json` 提供总览词数 |

听写自动前进时，两词间等待时间为 `interval + extraSeconds` 秒，下限为 0.3 秒。听写结果保存在 `answer-word-attempts`，与四科成绩分开。详见[答案词工具](../../scripts/scrapers/answer-words/README.md)与[判分规则](../../src/features/answerWords/dictationRules.ts)。

## 成绩与草稿

- 听读记录的 `id` 标识一次交卷，`bankId` 和 `examId` 用于定位题源。`details` 记录逐题作答、标准答案和得分。`points / possible` 表示实际得分与满分，不能直接当作雅思 Band。复测结果单独保存，原成绩保持不变。
- `elapsedMs` 以毫秒计。阅读的 `readingTiming` 将前台作答时间分到单题、共享题组和未分配部分。共享题组时间不能直接当成某一道题的用时。待提交草稿的 `pendingResult` 保存冻结结果，正常单篇阅读草稿按最后更新时间清理满 30 天的记录。
- 口语按会话保存，已结束且有用户回答时计入练习次数。写作区分 `writing-drafts`、`writing-submissions` 和 `writing-analyses`。学习数据、题库和文件权限的迁移范围见[备份与换机](../ops/local-resources.md#备份与换机)。

判分与持久化可查[客观题评分](../../src/domain/scoring.ts)、[复测](../../src/domain/retest.ts)、[阅读事务](../../src-tauri/src/store/reading.rs)和[口语会话](../../src-tauri/src/store/speaking.rs)。
