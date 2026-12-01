<!-- 2026-12-01：记录 ielts9988.com 的接口结构、权限门禁、素材抓取方式，以及本项目「9988答案词」页面的实现方案。 -->
# 9988 答案词：站点调研、素材抓取与实现方案

本文回答两件事：**这个网站的资料怎么拿**，以及**拿到之后在 IETLS4PASS 里怎么落地成一个和站点等效的训练页面**。结论先行，后面是证据与细节。

---

## 0. 结论

1. 站点是一个 Create React App 单页应用，业务全部走 `/api/*` JSON 接口；前端 bundle 的 source map 未关闭，**页面交互逻辑可以完整读到**，因此复刻「常速/慢速/错词复盘」的时序规则没有猜测成分。
2. **目录结构是公开的**：`GET /api/test/catalog` 不需要登录，返回 49 个单元、17 个易丢分专项的名称、编号、词条数和全局播放参数（间隔 5s / 慢速 6s / 交卷检查 120s / 随机乱序）。
3. **单词、答案、单词音频需要登录态，且需要该单元的训练权限**：匿名访问 `POST /api/test/create/...` 直接 403；单词音频接口按 `wordId` 取，无效 ID 会返回一段固定的“错误占位音”。
4. 站点在 2025-12-07 起已对非付费用户关闭「配套音频」入口（页面原文说明是盗版流量导致），所以**左入口的整段音频比右入口更难拿**。
5. 因此本项目的实现应当**把 9988 素材当成本机资料包**（`data/answer-words/`，`.gitignore` 已排除），App 只负责读取和训练，**不随安装包分发、不进 Git**。抓取只作为“用户自己导入”的工具，见第 2 节。
6. 不依赖抓取的替代路线也成立：项目已内置 Kokoro（`bm_george` 英氏男声），可以用同一份词表本地合成音频，做到音色与站点一致、完全合规。见 2.6。

---

## 1. 站点结构

### 1.1 前端形态

| 项 | 值 |
|---|---|
| 入口 | `https://www.ielts9988.com/index`（根路径 302 到 `/index`） |
| 框架 | React + react-router + mobx + antd（桌面端）、antd-mobile（`/mobile/`） |
| 打包 | `main.<hash>.js` + **可访问的 `.map`**（`/index/static/js/main.357059aa.js.map`） |
| 移动端 | `m.ielts9988.com` → `/mobile/`，只做「错词复盘」查看和笔纸听写 |
| 登录 | 服务端页面 `/sign_in`，登录后种 `SESSION` Cookie |

从 source map 里读到的页面模块：

```
views/Home.tsx         首页两个入口卡片
views/Audio.tsx        「配套音频」播放器（唱片机 UI、±5s/±30s、进度条）
views/AudioIndex.tsx   音频章节折叠列表
views/Catalog.tsx      「听写」单元/专项卡片列表（常速、慢速、错词复盘三个按钮）
views/Test.tsx         听写页（开始 → 逐词播放 → 交卷倒计时 → 结果）
views/TestResult.tsx   结果详情（对错、正确答案、喇叭重听、人工改判）
views/TestHistory.tsx  历史听写记录（完整听写 → 挂在下面的多轮复盘）
store/test/test.ts     听写状态机（播放时序、判分提交、复盘）
```

其中 `store/test/test.ts` 是唯一需要精确复刻的文件：它定义了间隔、指示箭头提前量、交卷倒计时、复盘父子关系。

### 1.2 路由

| 路由 | 页面 |
|---|---|
| `/#/home` | 两个入口（左=配套音频，右=听写软件） |
| `/#/audio` → `/#/audio/{章节}-{音轨}` | 章节列表 → 播放器 |
| `/#/catalog` | 按单元 / 按易丢分专项 |
| `/#/Unit/{code}/{Normal\|Slow}` `/#/Category/{code}/...` | 听写（第三个参数 `null` 表示错词复盘） |
| `/#/result/{testId}` | 结果详情 |
| `/#/history` | 历史记录 |

### 1.3 接口清单

| 方法 | 路径 | 登录 | 用途 | 备注 |
|---|---|---|---|---|
| GET | `/api/test/catalog` | 否 | 单元、专项、权限位、播放参数 | 本项目可直接用 |
| POST | `/api/test/create/:type/:code/:speed` | 是 | 创建一轮听写 | 返回 `test` + `details`；无权限 403 |
| POST | `/api/test/create/:type/:code` | 是 | 创建错词复盘（无 speed） | 随机顺序、常速 |
| POST | `/api/test/start/:id` | 是 | 开始计时 | |
| POST | `/api/test/submitAnswers/:id` | 是 | 逐词/整卷提交答案 | body 为 `[{index, value}]` |
| POST | `/api/test/terminate/:id` | 是 | 结束并出结果 | 之后才能读结果 |
| POST | `/api/test/abandon/:id` | 是 | 终止 | |
| POST | `/api/test/terminateUncompletedTests` | 是 | 清掉未结束的训练 | 用于解 400「还有未提交的训练」 |
| GET | `/api/test/:id` | 是 | 读结果 | `details[].description` 是正确答案 |
| GET | `/api/test/query` | 是 | 历史记录分页 | 匿名返回空列表 |
| GET | `/api/audio/data` | 是 | 音频章节树 | 非付费用户 `children: []` |
| GET | `/api/audio/audioData?path=` | 是 | 音频流 | |
| GET | `/api/word/audio/:wordId` | 视 ID 而定 | 单个答案词发音 | 无效 ID 返回固定占位音 |

响应统一为 `{ code, message, data }`，`code !== 200` 即失败。

### 1.4 数据形状

`GET /api/test/catalog`（匿名）关键字段：

```jsonc
{
  "userType": "None",                      // None / Normal / Paid
  "units": [{ "code": "A1-1", "name": "Unit A1 (Block A1-1)  纯数字 {64个数字}", "unitNumber": 1, "blockNumber": 1, "hidden": false }],
  "categories": [{ "code": "C2A", "name": "【专项1】时刻/日期/…（上）{78个词条}", "categoryNumber": 1 }],
  "accessibleUnitCodes": ["A29", "A30", …],// 匿名可见的单元
  "accessibleCategoryCodes": [],
  "testConfigs": [{ "testType": "Unit", "userType": "Paid", "randomable": true, "audioInterval": 5, "slowAudioInterval": 6, "checkDuration": 120 }]
}
```

`POST /api/test/create`（有权限时）返回：

```jsonc
{
  "test": { "id": "…", "total": 64, "audioInterval": 5, "checkDuration": 120, "randomable": true, "parentId": null, "playbackSpeed": "Normal", "startTime": "1970-…" },
  "details": [
    { "wordId": "…", "wordCode": "…", "unitBeginning": true,  "deltaSeconds": 3 },  // 单元开场白（可选）
    { "wordId": "…", "wordCode": "…", "unitBeginning": false, "deltaSeconds": 0 }   // 每个答案词一条
  ]
}
```

`GET /api/test/:id`（结束之后）的 `details[]` 多出结果字段：

```jsonc
{ "wordNumber": 1, "wordId": "…", "wordCode": "…", "answer": "我输入的", "correct": false, "description": "250", "selfJudgment": false, "deltaSeconds": 0 }
```

同时还有 `wordCategories: [{ wordCode, categoryCode, categoryAttribute }]` 与 `categories: [{ code, name }]`——**这两个数组让「专项」可以在本地由单元数据聚合出来**，不必逐个抓专项（详见 2.3）。

### 1.5 业务规则（复刻时必须对齐）

| 规则 | 值 | 出处 |
|---|---|---|
| 听写间隔 | 常速 5s，慢速 6s；再加该词 `deltaSeconds`（长数字/时间额外留时间） | `testConfigs` + `details[].deltaSeconds` |
| 指示箭头提前量 | 下一词播放前 500ms 把红箭头移到下一个空格 | `INDICATOR_LEAD_IN_INTERVAL` |
| 开场白等待 | 单元开场白结束后 3s 进入第一词 | `BEGINNING_INTERVAL` |
| 交卷缓冲 | 结束后 120s 可改，超时自动提交 | `checkDuration` |
| 顺序 | `randomable: true`，每轮重新洗牌（英音/男声/乱序） | `testConfigs.randomable` |
| 播放控制 | 听写过程中**不提供暂停/回退** | 使用说明文章 |
| 键盘 | Tab / Enter 跳到下一个输入框，模拟机考 | `store/test` |
| 错误率门槛 | 正确率 < 50% 时服务端不生成结果记录 | `views/Test.tsx` 文案 |
| 人工改判 | 时间/日期/价格类（C2）可点「正确」改判 | `updateSelfJudgment` |
| 价格类 | 货币符号以 `addonBefore` 固定显示，只输入数字 | `CURRENCY_SYMBOLS` + `categoryAttribute` |
| 复盘 | 复盘记录 `parentId` 指向本轮完整听写，可多轮嵌套 | `test.parentId` |

---

## 2. 素材抓取

### 2.1 能拿到什么

| 素材 | 匿名 | 登录（无权限） | 本人有权限 |
|---|---|---|---|
| 单元/专项目录、词条数、播放参数 | ✅ | ✅ | ✅ |
| 单元词表（wordId、顺序、deltaSeconds） | ❌ 403 | ❌ 403 | ✅ |
| 答案文本 | ❌ | ❌ | ✅（结束训练后从结果取） |
| 单词音频 | ❌（只有占位音） | ❌ | ✅ |
| 配套音频整段（左入口） | ❌ `children: []` | ❌ | ✅（付费期内） |

> 站点在「配套音频」页写明：2025-12-07 起对非付费用户关闭该功能，付费用户有效期内不受影响。手机端页面也提示“微信内打开会丢 Cookie”。

### 2.2 抓取链路

工具已写好：`resource/9988听力答案词/scripts/fetch-9988.mjs`（无第三方依赖）。它复刻的是站点自己创建/结束听写记录的流程：

```
catalog   → GET /api/test/catalog                       → index.json（公开）
unit A1-1 → POST /api/test/create/Unit/A1-1/Normal
          → 若 details 已带 description 直接用
          → 否则 POST submitAnswers(空答案) → POST terminate → GET /api/test/:id
          → 逐词 GET /api/word/audio/{wordId}           → audio/words/{wordId}.mp3
          → words 里带上 wordCategories 的标签
chapters  → GET /api/audio/data → 逐条 /api/audio/audioData?path=… → audio/chapters/*.mp3
verify    → 对比名称里的 {64个数字} 与实际条数、缺失文本、缺失音频
```

用法：

```powershell
node resource/9988听力答案词/scripts/fetch-9988.mjs catalog                      # 先跑，公开
node resource/9988听力答案词/scripts/fetch-9988.mjs probe                        # 检查登录态（读 resource/9988听力答案词/scripts/.9988-cookie.txt）
node resource/9988听力答案词/scripts/fetch-9988.mjs unit A1-1                    # 先抓一个小单元验路
node resource/9988听力答案词/scripts/fetch-9988.mjs unit A1-1 --speed Slow       # 对比慢速是否换音频
node resource/9988听力答案词/scripts/fetch-9988.mjs all                          # 全量 49 个单元，已有文件自动跳过
node resource/9988听力答案词/scripts/fetch-9988.mjs chapters
node resource/9988听力答案词/scripts/fetch-9988.mjs verify
```

全量按 400ms 间隔估算约 30–50 分钟（4036 条词 + 音频）。注意 `unit`/`all` 走的是“建训练 → 结束”的真实链路，**会在你的账号下留听写记录**（正确率 0 的记录可能被站点按 50% 规则丢弃），介意的话用小号或抓完清理。

### 2.2.1 登录态怎么拿

站点登录后种的是 `SESSION`（HttpOnly，**浏览器控制台 `document.cookie` 里看不到**），有效期约 90 天。三种拿法，任选其一：

1. **Copy as cURL（推荐）**：登录后 F12 → Network → 刷新页面 → 点任意一条 `api/...` 请求 → 右键 → Copy → Copy as cURL (bash) → 整段粘贴进 `resource/9988听力答案词/scripts/.9988-cookie.txt`。脚本会自己从 `-H 'cookie: …'` 里取。
2. **Request Headers**：同一条请求 → Headers → Request Headers → `Cookie:` 那一行，复制冒号后面的整串（形如 `SESSION=xxxx`）。
3. **Application**：F12 → Application（应用）→ Storage → Cookies → `https://www.ielts9988.com` → 找到 `SESSION` → 复制 Value。

粘贴后先 `probe`：

```text
已读取登录态：scripts\.9988-cookie.txt
登录有效：<用户名>（Paid）
可训练单元 49 个、专项 17 个。
```

看到「登录有效」才继续。也可以不落盘：`--cookie "SESSION=…"` 或环境变量 `IELTS9988_SESSION`（优先级：参数 > 环境变量 > 文件）。`resource/9988听力答案词/scripts/.9988-cookie.txt` 已在 `.gitignore` 里。

> 这一步和 `resource/剑雅真题/listening/scripts/cookie.txt` 是同一套约定：脚本自动跑，登录态由你提供。区别是剑雅的「精听原文+音频」不需要登录（所以感觉更“自动”），而 9988 的词表、答案、音频全在登录之后。

### 2.2.2 实测记录（2026-12-01，账号类型 `Normal`）

| 观测 | 结论 |
|---|---|
| 带 Cookie 的 GET 正常，POST 一律 `403 {"message":"Forbidden"}` | 站点是 Spring Security + Cookie 仓库式 CSRF：POST 必须带 `X-XSRF-TOKEN` 头，值取 Cookie 里同名项。不带时返回的是框架通用 `Forbidden`，不是业务 403 |
| 直接 `terminate` 报 400「听力训练未开始」 | 必须先 `POST /api/test/start/:id` 再提交/结束 |
| 创建后 `details` 里没有答案文本 | 答案在结束后的 `GET /api/test/:id` 的 `description` 里 |
| 正确率 0% 仍拿到了结果 | 50% 门槛只影响是否生成“学习记录”，没有拦住结果读取 |
| `Normal` 类型账号 | `accessibleUnitCodes` 为全部 49 个单元，单元可训练；`/api/audio/data` 也有内容，配套音频可下 |
| 答案文本形如 `2.05 pm/2:05 pm`、`115/£115` | `/` 是同一答案的多种写法，导入时应拆成 `accepted[]` |
| `A1-1` 全部 `deltaSeconds = -2` | 负数合法：5s + (-2s) = 3s，数字类需要更短的间隔 |

全量抓完的实际结果（2026-12-01）：

| 项 | 数量 |
|---|---|
| 单元 | 49 个，4033 个词条，4033 个唯一 `wordId`（跨单元无重复） |
| 专项 | 17 个可用（`C1/C2/C3/C4/C5/C8` 这几个大类码不是合法专项，站点返回「无效类别」；细分码 `C2A … C8C` 才对），1306 个词条、1223 个唯一 `wordId`，全部落在单元词集内 |
| 单词音频 | 4033 个 mp3，125.7 MB |
| 配套章节音频 | 139 段，902 MB（第2章英音正序 43 段、澳音乱序 43 段、第3章替换词 53 段） |
| 总占用 | 约 1.03 GB |
| 失败 | 0 个单元；只有 6 个大类码按预期失败 |
| 对账差异 | `A4/A11/A24` 与 `C2A` 的名称比实际多 1，都是站点把开场白或历史遗留算进名称造成的，数据本身不缺 |




产物（默认 `data/answer-words/`，已被 `.gitignore` 排除）：

```text
data/answer-words/
├── index.json            单元/专项目录 + 播放参数
├── catalog.json          接口原始返回（留档、便于对账）
├── units/A1-1.json       单词表（含答案文本、音频相对路径、额外时长、专项标签）
├── categories/C2A.json   按需
├── chapters.json         配套音频清单
├── audio/words/<wordId>.mp3
└── audio/chapters/01-01.mp3
```

### 2.3 专项只能单独抓（实测修正）

原计划想用 `wordCategories` 标签聚合出「易丢分专项」，**实测不成立**：49 个单元全量抓完后，标签只出现 `C1`（62 条，货币属性）和 `C2`（229 条，时刻/日期/价格类），C3–C8 完全没有出现在单元结果里。原因是大类标签和专项码是两套体系：

- 单元结果里的标签是大类 `C1…C8`；
- 「专项」列表用的是拆分码 `C2A/C2B/C2C`、`C3A…`、`C6`、`C7`、`C8A…`（`accessibleCategoryCodes` 共 23 个码）。

所以专项必须用 `node resource/9988听力答案词/scripts/fetch-9988.mjs category C2A` 这类方式单独抓，靠单元标签只能还原 C1/C2 两个大类。专项与单元的音频按 `wordId` 去重，重复下载很少。

### 2.4 已知的坑

1. **50% 门槛可能挡住答案**：正确率 < 50% 时站点不生成结果记录，因此“全交空白 → 读结果”这条路有失败风险。脚本先检查创建阶段是否已有 `description`，没有才走结束流程，并在失败时明确报错，不做静默降级。
2. **一次只允许一轮未结束的训练**：连续创建会 400，脚本会自动 `terminateUncompletedTests` 后重试一次。
3. **无效 wordId 返回占位音**：脚本会先取 `/api/word/audio/error` 的哈希，逐条比对，避免把同一段“错误提示音”铺满磁盘。
4. **慢速是否更换音频**：`playbackSpeed` 可能只改间隔，也可能返回另一套“更慢的录音”。用 `--speed Slow` 抓一个小单元对比 `wordId` 与 `deltaSeconds` 即可确认；若只是间隔不同，本地只需 `playbackRate` + 间隔，不用存两套音频。
5. **限速与断点**：默认每次请求间隔 400ms，音频已存在则跳过；重跑幂等。
6. **音频总量**：实测单词音频 4033 个 / 125.7 MB，配套章节音频 139 段 / 902 MB，合计约 1.03 GB。单词音频按 `wordId` 全局唯一，跨单元和专项共用一份，重复下载为 0；章节音频每段 2–5 MB，用 `--concurrency 3` 并发下载，串行要 40 分钟以上。

### 2.5 合规边界（重要）

- 站点内容是《9988雅思听力真题答案词汇》（第2版）的配套录音与词表，**版权属于作者/出版方**；站点条款只授权“正版书个人读者本人使用”。
- 因此本项目的正确姿势是：**素材只存在用户本机 `data/` 下**，由用户用自己的账号导入；**不随安装包分发、不进 Git、不做公开镜像**。
- 站点明确表示音频入口因盗版流量对非付费用户关闭。绕过登录/付费限制抓取，既违反站点条款也有版权风险，不要做；`resource/9988听力答案词/scripts/fetch-9988.mjs` 也只在调用者自带有效 `SESSION` 时工作，不实现任何鉴权绕过。
- 建议在 9988 页面加一行说明和“打开官网”链接，引导用户去官网注册/扫码，而不是内置素材。

### 2.6 不抓取也能做：Kokoro 本地合成

项目已有 Kokoro 与两种英式音色（`bf_emma`、`bm_george`，见 `src/domain/kokoroSpeech.ts`），`bm_george` 正好是“英音男声”。做法：

1. 用户按书录入（或从官方音频转写）词条文本；
2. 用 `createKokoroSpeech().synthesize(word, "bm_george")` 生成 24kHz WAV，缓存到 `audio/words/<hash>.wav`；
3. 训练逻辑与第 3 节完全相同。

这条路完全离线、无版权风险，缺点是发音是合成音，且不会复刻“含连读/吞音”的专项难点。可以作为**没有官网账号时的兜底**，或作为“新词表导入”的默认音频来源。

---

## 3. 在本项目中的实现方案

### 3.1 路由与页面

`src/features/Training.tsx` 目前是空占位，入口已在 `src/app/App.tsx`（`/ai-examiner/training`）。沿用现有 URL 驱动的写法：

| 路由 | 视图 | 对应站点 |
|---|---|---|
| `/ai-examiner/training` | 首页：两个入口卡片 + 最近记录 | `/#/home` |
| `?view=audio` | 配套音频：章节折叠列表 + 选中音轨播放器 | `/#/audio` |
| `?view=practice` | 听写训练：`按单元` / `按易丢分专项` 两个 Tab，卡片上三个按钮 | `/#/catalog` |
| `?view=dictation&unit=A1-1&mode=normal\|slow\|replay&parent=…` | **独立视图**：听写过程 + 结果 | `/#/Unit/...`、`/#/result/...` |
| `?view=history` | 历史记录树：完整听写 → 挂在下面的多轮复盘 | `/#/history` |

「练习模式单独一个视图」按你的要求做成整页切换（不是弹窗、不是侧栏），进入后隐藏列表，只保留题头、进度、音频状态和输入区。

### 3.2 数据契约

`index.json`（工具已生成，可直接用）：

```jsonc
{
  "format": "ietls4pass-answer-words-v1",
  "generatedAt": "2026-12-01T…",
  "source": { "site": "https://www.ielts9988.com", "book": "《9988雅思听力真题答案词汇》（第2版）" },
  "config": { "normalInterval": 5, "slowInterval": 6, "checkDuration": 120, "randomable": true, "language": "en-GB" },
  "units": [{ "code": "A1-1", "name": "Unit A1 (Block A1-1)  纯数字 {64个数字}", "unitNumber": 1, "blockNumber": 1, "count": 64, "file": "units/A1-1.json" }],
  "categories": [{ "code": "C2A", "name": "【专项1】…", "categoryNumber": 1, "count": 78, "file": "categories/C2A.json" }]
}
```

`units/<code>.json`：

```jsonc
{
  "format": "ietls4pass-answer-words-item-v1",
  "kind": "unit",                       // unit | category
  "code": "A1-1",
  "name": "Unit A1 (Block A1-1)  纯数字",
  "playbackSpeed": "Normal",
  "randomable": true,
  "interval": 5,
  "words": [
    {
      "number": 1,
      "text": "250",                   // 正确答案（唯一必填文本）
      "accepted": ["250"],             // 可接受写法；缺省时等于 [text]
      "wordId": "…",                   // 全局唯一，用于音频去重
      "audio": "audio/words/….mp3",     // 相对资料根目录
      "extraSeconds": 0,               // 站点 deltaSeconds
      "tags": ["C2"],                  // 易丢分专项标签
      "currency": 0                    // 0/1/2/3 → 无/￡/$/€
    }
  ]
}
```

写入 SQLite 的记录（新集合 `answer-word-attempts`，一个 id 一条）：

```ts
export interface AnswerWordAttempt {
  id: string;
  kind: "unit" | "category";
  code: string;                 // A1-1 / C2A
  name: string;                 // 显示用
  mode: "normal" | "slow" | "replay";
  parentId?: string;            // 复盘挂在父轮次下
  startedAt: string;
  submittedAt: string;
  elapsedMs: number;
  total: number;
  correct: number;
  words: {
    number: number; wordId: string; input: string;
    correct: boolean; selfJudgment?: boolean;
  }[];
}
```

### 3.3 存储落点

**不塞进 `PracticeRecord`**：它的 `kind` 只有 `"reading" | "listening"`，总览（`learningActivity.ts`）、成就（`achievements.ts`）、诊断都按 kind 投影，塞进去会污染“听力提交次数/题库进度”。用独立文档集合更干净：

| 改动点 | 文件 | 内容 |
|---|---|---|
| 集合白名单 | `src-tauri/src/store.rs:158` `collection()` | 加 `"answer-word-attempts" => Ok(())` |
| 前端集合类型 | `src/services/desktop.ts:21` `Collection` | 加 `"answer-word-attempts"` |
| 备份/恢复 | 无需改 | 备份按集合整体导出，自动包含 |

若以后希望在总览里看到 9988 的训练量，再加一个独立投影，不动听力统计。

### 3.4 音频与素材读取

`study-data` 自定义协议只放行白名单类型（`src-tauri/src/store/resources.rs:220` `asset_type`），现在音频和 JSON 都读不到。两条路：

**方案 A（推荐，改动最小）**：新增资源类型 `answer-words`

1. `resources.rs:13` `KINDS` 加 `"answer-words"`；
2. `validate_directory` 加分支：要求 `index.json` 的 `format` 为 `ietls4pass-answer-words-v1`，抽检 `units/*.json` 可解析；
3. `asset_type` 加分支：放行 `audio/` 下的 `.mp3/.wav/.m4a` 与 `.json`；
4. `src/services/desktop.ts:36` `ResourceDirectoryKind`、`src/services/resourceDirectories.ts` 的 `resourceBase/resourceFile` 同步加 `"answer-words"`。

之后 `<audio src={resourceFile("answer-words", word.audio)}>` 直接可用，`convertFileSrc` 会走协议读文件。

**方案 B**：把资料当 bank folder（`bank_folders` + `read_bank_media`），但 `bank::validate_subject_directory` 只认听力/阅读/口语/写作的目录结构，要新增 kind 和校验，比 A 更绕。

注意：自定义协议不支持 HTTP Range，整段音频要整文件下发（单词音频几十 KB 无所谓；几 MB 的章节音频在本地也就一次读完）。若以后需要拖动长音频，再给 `respond()` 补 `Range` 处理。

### 3.5 听写状态机

忠实复刻 `store/test/test.ts`，但判分在本地：

```ts
type Phase = "idle" | "playing" | "waiting" | "finished" | "submitted";

// 每轮开始时
queue = randomable ? shuffle(words) : words;
hasIntro = 站点 details 里带 unitBeginning;
position = 0;

function step() {
  if (position >= queue.length) return finish();       // 进入 120s 缓冲
  const word = queue[position];
  moveIndicator(position);                             // 提前一个词显示红箭头
  audio.src = resourceFile("answer-words", word.audio);
  audio.play();
  audio.onended = () => {
    const ms = (interval + (word.extraSeconds ?? 0)) * 1000;  // 5s/6s + 额外时长
    timer = setTimeout(() => { position += 1; step(); }, Math.max(ms, 10));
  };
}

function finish() {
  phase = "finished";
  countdown = checkDuration * 1000;                     // 120s
  tick = setInterval(() => { countdown -= 1000; if (countdown <= 0) submit(); }, 1000);
}
```

与站点的差异只剩“不做服务端提交”：

- 开始时保存一份 `answer-word-drafts/<id>`（可选），崩溃后能续做；
- 交卷时本地判分 → 写 `answer-word-attempts` → 切到结果视图；
- 慢速 = `interval = slowInterval`，并可加 `audio.playbackRate = 0.9`（是否降速看 2.4 第 4 条的实测结论）。

### 3.6 判分与复盘

```ts
normalize(input) = input.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase()
matched = accepted.some(v => normalize(v) === normalize(input))
```

- 货币类（`currency > 0`）输入框左侧固定显示符号，判分时拼回 `"£" + input`；
- C2（时间/日期/价格/重量…）在结果页提供「改判为正确」，写入 `selfJudgment: true`；
- 复盘词集 = 父轮次中 `!correct && !selfJudgment` 的 `wordId`，按原 `words` 顺序或重新洗牌（站点为洗牌）；
- 复盘也支持常速/慢速；复盘记录 `parentId` 指向父 id，允许第二轮、第三轮继续挂。

### 3.7 组件拆分与复用

```
src/features/answerWords/
├── AnswerWords.tsx        路由分发（读 searchParams）
├── Home.tsx               两个入口卡片 + 最近记录
├── AudioLibrary.tsx       章节折叠列表 + 播放条
├── PracticeCatalog.tsx    Tab + 卡片 + 三个按钮
├── Dictation.tsx          独立听写视图（状态机）
├── DictationResult.tsx    结果：对错、正确拼写、喇叭重听、改判
├── History.tsx            记录树
├── useAnswerWordBank.ts   读 index.json / 单条目 / 音频 URL
└── useDictation.ts        状态机 hook（播放、计时、提交）
```

可直接复用的现有样式：`card`、`study-view-tabs`、`table-scroll`、`button primary/secondary`、`notice`、`muted`、`sr-only`；播放条可参考 `ListeningSection.tsx:289` 的 `ListeningMedia`（进度条 + 语速 + 音量）。键盘用 `onKeyDown` 处理 Tab/Enter，和站点一致。

### 3.8 里程碑

| 阶段 | 内容 | 估时 |
|---|---|---|
| M1 | `answer-words` 资源类型（Rust+前端）、读取 hook、配套音频列表与播放 | 1–1.5 天 |
| M2 | 听写视图：队列、时序、输入、Tab 切换、120s 倒计时 | 2–3 天 |
| M3 | 本地判分、结果页、改判、错词复盘、历史树、SQLite 集合 | 2 天 |
| M4 | 空态/错误态、导入说明页、磁盘与性能检查、文档与验收 | 1 天 |

### 3.8.1 M1 实施记录（2026-12-01）

- **资源类型**：`resources.rs` 的 `KINDS` 增加 `answer-words`，`validate_directory` 校验 `index.json` 的 `format`，`asset_type` 放行 `json/mp3/m4a/wav`；新增 3 个单元测试覆盖类型、MIME 和目录校验。
- **设置项**：`ResourceDirectoryKind`、`resourceBase/resourceFile`、`ResourceDirectories.tsx` 的标签与失效查询同步，设置 → 系统 → 资源目录出现「9988答案词」，路径为 `data/answer-words`，可更改或恢复默认。
- **页面**：`/ai-examiner/training` 由 `AnswerWordAudio` 承载——章节标签（`?chapter=`）+ 播放条（播放/暂停、进度、时间、上一段/下一段）+ 音轨表（当前行高亮，行内播放/暂停）；复用 `card`、`study-view-tabs`、`listening-player` 等既有样式。
- **CSP**：`media-src` 追加 `study-data:` 与 `http://study-data.localhost`，否则 `<audio>` 会被内容安全策略拦掉。
- 未做：听写与判分仍属 M2/M3；页面暂不显示第二个入口，避免空占位。

### 3.8.2 M2 实施记录（2026-12-01）

- **视图切换**：`AnswerWords` 按 `?view=` 分发，顶部「配套音频 / 听写训练」两个标签；听写进入独立视图，隐藏标签只留一个返回链接。
- **分页**：抽取 `Pagination` 组件（与词表分页同一套外观和页码跳转），音轨列表和训练列表都按 20 条/页；切章节或切训练方式时回到第 1 页。
- **训练目录**：按单元 49 个 / 按专项 17 个，表格三列（名称、词条、听写），每行「常速 / 慢速」两个入口。
- **听写**：开始后按 `interval + extraSeconds` 逐词播放，最后一词结束进入 120 秒缓冲（可改答案，倒计时结束自动提交）；列表按播放顺序排列并自动滚到当前行，Tab / Enter 跳到下一个输入框；结束后显示正确答案列和对错，顶部显示对题数。
- **判分**：`dictationRules.ts` 负责归一化（NFKC、空白、大小写）、`accepted` 多写法、货币符号补全；慢速按 `playbackRate 0.85` + 间隔加 1 秒近似（素材只有一套录音）。
- 未做：错词复盘、历史记录、结果持久化（M3）。

### 3.8.3 M3 实施记录（2026-12-01）

- **记录**：新建文档集合 `answer-word-attempts`（Rust `collection()` 白名单 + `Collection` 类型 + 一个单元测试），每条记录保存训练编号、模式、父轮次、起止时间和逐词答案，随工作区备份一起导出。
- **记录页**：顶部第三个标签「听写记录」，完整听写按提交时间倒序，复盘轮次缩进挂在它下面（多轮复盘会统一挂到最初那次），每行显示正确数，有错词就能再复盘。
- **错词复盘**：结果页和记录页的「复盘」都进入同一个听写视图（`?replay=<记录 ID>`），只取上一轮 `!correct && !selfJudgment` 的词，重新洗牌。
- **改判**：结果页对 `tags` 含 `C2` 的错词提供「判对 / 撤销」，改判后重新落库，并影响正确数与复盘词集。
- **重听**：结果页每行的正确答案旁可以单独重听该词。
- **分页**：音轨、训练目录、记录三处改为按可用高度计算每页条数（`useFitRows`，最少 8 条），页面按窗口高度布局，列表在卡片内滚动。

### 3.8.4 M4 实施记录（2026-12-01）

- **导入说明**：三个视图的空态都补一行导入提示（`data/answer-words` 或 `fetch-9988.mjs`），不再是空白页。
- **章节与播放条同一行**：章节 chip 和播放条放进 `answer-word-toolbar`，常见窗口宽度下一行放下，窄窗口自动换行。
- **切目录失效**：资源目录切换后同时失效 `answer-words-chapters / -index / -item` 三类查询。
- **性能**：列表只渲染当前页，音频按需读取；单元 JSON 约 30–100 KB，1080p 窗口下每页约 10–14 条，翻页不触发额外扫描。
- **文档**：README 的功能说明、数据契约里的记录结构、本文件的 M1–M4 记录已同步。

### 3.9 验收清单

- [ ] 无资料时页面给出“请先导入 `data/answer-words`”的明确提示，而不是空白；
- [ ] 目录 49 单元 / 17 专项与 `index.json` 一致，词条数与名称里的 `{64个数字}` 一致；
- [ ] 常速 5s、慢速 6s，`extraSeconds` 生效；
- [ ] 听写中不可暂停/回退；Tab/Enter 能顺序切换输入框；
- [ ] 结束后 120s 可修改，倒计时结束自动提交；
- [ ] 结果页正确显示对错、正确答案、可重听，C2 类可改判；
- [ ] 复盘只包含上一轮错词，且能多轮嵌套；
- [ ] 记录写入 SQLite，重启后仍在，且不影响听力/总览统计；
- [ ] 备份导出包含 9988 记录；素材本身不进安装包。

---

## 4. 风险

| 风险 | 影响 | 处理 |
|---|---|---|
| 站点改版/换了 hash | 脚本失效 | 脚本按接口而不是 DOM 抓；失败时打印响应码与首段文本 |
| 50% 门槛不给结果 | 拿不到答案文本 | 先检查创建返回是否已带 `description`；失败明确报错，退回书稿录入 |
| 账号权限不足 | 403 | 脚本提示“当前账号无该单元权限”，不重试 |
| 版权/条款 | 分发即侵权 | 仅本机 `data/`，不进 Git/安装包；页面上引导去官网 |
| 音频体积 | 磁盘占用 | `wordId` 全局去重；`verify` 可列出缺失项按需补抓 |

---

## 5. 下一步

1. 用你自己的账号跑 `node resource/9988听力答案词/scripts/fetch-9988.mjs unit A1-1`，确认创建阶段是否已带 `description`（决定是否需要“结束后再读结果”这一步）。
2. 用 `--speed Slow` 抓一个小单元对比，确认慢速是“换音频”还是“只改间隔”。
3. 确认后按 M1 → M4 实施；M1 的 `answer-words` 资源类型是后面所有视图的前提。
