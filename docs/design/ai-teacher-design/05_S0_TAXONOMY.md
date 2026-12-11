# S0-E07 · 薄弱点分类与观察口径

候选字典版本 `ielts-skill-taxonomy-v1`。词条是观测口径，不是稳定画像。按科目、子技能、证据、反例、默认可靠性和训练建议单位版本化。测试应覆盖“证据不足未被迫选标签”的情况。

## 条目定义

```ts
interface TaxonomyEntry {
  code: string; parent: string; labels: { zh: string; en: string };
  subjects: ("listening"|"reading"|"speaking"|"writing")[];
  requiredEvidenceKinds: string[];
  allowedReliability: ("observed"|"supported"|"tentative")[];
  observableRule: string; counterEvidence: string; practiceMeasure: string;
  status: "active"|"reserved"|"retired"; replacedBy: string|null;
}
```

每个 observation 都来自已保存报告的 manifest，含 `(reportId,attemptId,questionId,findingId,evidenceIds)`。听力若有真实题号必须明确填 qN，禁止用 synthetic slot 作为第二个考题。候选观察用默认支撑门槛校验，输入不足时用 finding.kind=insufficient。旧标签退役时保留原 code/版本，跨版本映射另审定，不能覆盖历史代码。

## 先覆盖听力

| Code / 父类 | 何时可标 | 不足或反例 | 可靠性与复测 |
|---|---|---|---|
| `L_UNANSWERED` / 作答完整性 | 已存答卷有题且空、或双空之一缺，客观本地事实区分整题/部分空 | 旧记录没有答案字段不能看作漏答 | observed。陌生题完整作答比例 |
| `L_CHOICE_SET` / 作答完整性 | 已知选项、真实选数与题规则，可证明多选少选、超选 | 合法顺序变化或同选项集合无扣分不标 | observed。给不同多选题练选数 |
| `L_FORMAT_LIMIT` / 题面约束 | 有可信说明（精确字数、数字类型）和用户答案，应用规则确定不符 | 一般长度提示或指令不可解析只能给假设 | observed/supported。标出并遵守词数限制 |
| `L_SPELLING_FORM` / 词形 | 已确认可接受答案和差一字母/词尾形态，保存文本本身可比 | 同义可接受变体或 scorer 接受宽松答法不算错 | supported。听写与校对，复测目标形式命中 |
| `L_NUMBER_DATE` / 词形 | 题干要求时间/日期/数字，原文及用户值可核对 | 允许等值表达或缺少单位规则，无充分证据则不标 | supported。不同数据和日期的填写与归一 |
| `L_NAME_ADDRESS` / 信息辨识 | 名字、地址、拼写提示且用户书写可比 | 遇到同音拼写和多个可接受写法需区分 | supported。陌生人名/地名拼写辨认 |
| `L_PARAPHRASE` / 理解 | 有题干/选项和确切原文短语可形成同义对照 | 仅看到错项或选了出现词不能得出心理归因 | supported 或 tentative。换字表达的新题命中 |
| `L_DISTRACTOR_CORRECTION` / 理解 | 题目与对话明确有先提到后纠正、候选/最终答案和作答一致 | 只出现多个答案词而没有明确修正，不提升 | supported 或 tentative。记录先项和最终项 |
| `L_DISTRACTOR_LITERAL` / 理解 | 用户选项对应原文词面，另有清晰语义反证 | 无可信题↔句锚时提示作为假设 | tentative 或 supported。对比录音词面和定义 |
| `L_NEGATION_QUALIFIER` / 理解 | 有否定、转折、比较、限定词，能区分两个候选选项 | 缺题项锚点或话语语境不确定 | supported/tentative。辨别否定、例外和范围 |
| `L_MATCH_FEATURE` / 关系匹配 | 选项、对象标签和题/录音对应证据可验证 | 小节级的 pageId 或排序无法代表逐题证据 | supported。新 matching 题对象-特征对齐 |
| `L_MAP_DIRECTION` / 空间 | 图/图文字标签及方向词证据足以支持，能判断所用地图版本 | 缺题图无法说哪条路线走错，S1 外发图禁用时多半只能本地/不足 | supported/tentative。不同地图的起点/方向识别 |
| `L_TABLE_SLOT` / 形式定位 | 表列/单元用题干可证明，作答数据写到另项有对照 | 仅错字或只剩旧答案文本不证实错列 | supported/tentative。先预测列类型再填写 |
| `L_AUDIO_DISCRIMINATION` / 声学 | 有可验证音频片段时可提供待验证建议，S1 无声学分析 | 转写文本与答案差异不能证明漏听/音位混淆 | tentative。使用新短句最小对立对做复测 |
| `L_TRACK_LOSS` / 过程 | 同一局连续相邻漏答可给复测建议，需要个性化过程证据才升级 | 现有记录无重播/切走事件，不能说考生走神或“第 N 秒跟丢” | tentative。量化新练习连续空题，不记心理原因 |

**口径不同** `L_UNANSWERED` 可以本地做事实；正确项可记录“此项答对”的正向事实，无法从一次答对宣称掌握全类。模型候选只可给 infer/hypothesis 或明确 insufficient，不能提交 observed 或事实分。弱项 code 必须跨题组保持相同检测口径。

## 扩展和长期聚合

- 阅读预留 `R_PARAPHRASE`、`R_EVIDENCE_LOCATION`、`R_TRUE_FALSE_SCOPE`、`R_HEADING_MAIN_IDEA`。口语预留 `S_FLUENCY`、`S_LEXICAL`、`S_GRAMMAR`、`S_PRONUNCIATION`。写作预留 `W_TASK_FULFILMENT`、`W_COHESION`、`W_LEXICAL`、`W_GRAMMAR`、`W_DATA_INTERPRETATION`。跨科候选 `X_VOCAB_PRECISION`、`X_GRAMMAR_AGREEMENT`、`X_PARAPHRASE`。标记 reserved，S1 不输出它们，跨科使用需要同质证据。
- 同一次重跑为版本，不计多次观测。未来按 attempt/题目/证据签名归并，原题重复、历史参考版和不同工具评分分别分层。分母是可观察题数，不把 UNKNOWN 当 0 或错。
- 称为持续薄弱点以前，需要不同题源、多个有效尝试与同维度复测。候选门槛至少 3 次不同尝试、至少 2 个不同题目 key、有两个以上 observed/supported 证据，窗口 4 周。小样本仅展示“观察到”，具体阈值待人工批准，现阶段不实现标签升级逻辑。
