// 2026-12-16：只用合成提交验证五科的最新记录、学情素材与跨科边界。
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
// 2026-12-20：核验助手、总览与诊断共用的报告边界。
import { currentListeningReport } from "../src/domain/aiTeacher/contracts.ts";
// 2026-12-20：按实际题库和新旧题号验证批量定位前的筛选。
import { latestListeningAttempts } from "../src/domain/studyDiagnosis.ts";
// 2026-12-21：未分析题也能用于本机判断，汇总成本与实际分批逻辑一致。
import { latestListeningRecords, objectiveBreakdown, summaryRequests } from "../src/domain/studyDiagnosis.ts";
import { readingFeedback, speakingReportStatus, speakingSamples } from "../src/domain/studyDiagnosis.ts";
// 2026-12-20：阅读诊断用真实版本算法校验合成题面，不读用户的题库目录。
import { readingSourceHash } from "../src/domain/readingVersion.ts";
import { accuracy, diagnosisViews, listeningSource, newestBy, readingSources, recordIdentity, sourceVersions,
  speakingSources, summaryRequest, writingSources } from "../src/domain/studyDiagnosis.ts";

const old = "2026-12-01T00:00:00Z";
const recent = "2026-12-02T00:00:00Z";
test("最近一次未分析的听力保留在本机诊断，排除缺失或不一致的逐题分值", () => {
  const records = [
    { id: "one", kind: "listening", bankId: "b", examId: "old", submittedAt: old },
    { id: "two", kind: "listening", bankId: "b", examId: "sec", submittedAt: recent, points: 2, possible: 3,
      details: [{ type: "fill-blank", points: 0, possible: 1 }, { type: "multiple-choice", points: 2, possible: 2 }] },
    { id: "bad", kind: "listening", bankId: "b", examId: "other", submittedAt: recent, points: 8, possible: 8,
      details: [{ type: "fill-blank", points: 8, possible: 1 }] },
  ];
  const aliases = [{ bankId: "b", examId: "sec", legacyExamId: "old" }];
  const all = latestListeningRecords(records, aliases);
  assert.deepEqual(all.map((item) => item.id), ["two", "bad"]);
  assert.deepEqual(latestListeningAttempts(records, aliases, { one: { hasReport: true } }), []);
  assert.deepEqual(objectiveBreakdown(all), { scored: 1, points: 2, possible: 3, groups: [
    { type: "fill-blank", points: 0, possible: 1, mistakes: 1 },
    { type: "multiple-choice", points: 2, possible: 2, mistakes: 0 },
  ] });
  assert.deepEqual([0, 1, 100, 101, 10001].map(summaryRequests), [0, 1, 1, 3, 104]);
});
const base = { kind: "reading", id: "a", bankId: "bank", examId: "exam", title: "合成篇目", submittedAt: old,
  points: 3, possible: 4 };
const latest = { ...base, id: "b", submittedAt: recent };
const report = { content: "合成分析", createdAt: old };

// 2026-12-20：只传角色、消息数、版本和正文非空标志时，总览必须与诊断一致。
test("精简口语报告与完整报告对作答和报告状态的判断一致", () => {
  const session = { id: "s", topicId: "t", phase: "finished", revision: 6, messageRevision: 5,
    messages: [{ role: "assistant", content: "question" }, { role: "user", content: "answer" }] };
  const compact = { ...session, messages: session.messages.map(({ role }) => ({ role })) };
  for (const sessionRevision of [undefined, 4, 5, 6, 7]) {
    for (const content of ["", " \uFEFF", "feedback"]) {
      const fields = { sessionId: "s", topicId: "t", messages: 2, sessionRevision };
      assert.deepEqual(speakingReportStatus(compact, { ...fields, hasContent: Boolean(content.trim()) }),
        speakingReportStatus(session, { ...fields, content }));
    }
  }
});

test("口语进行中与完成独立判断，旧反馈可识别但不进入诊断", () => {
  const session = { id: "a", topicId: "t", phase: "long-turn", startedAt: old, revision: 3, messageRevision: 2,
    messages: [{ role: "user" }] };
  const saved = { ...report, sessionId: "a", topicId: "t", messages: 1, sessionRevision: 2 };
  assert.deepEqual(speakingReportStatus(session, saved), { sessionStatus: "进行中", reportStatus: "报告有效" });
  assert.equal(speakingReportStatus(session).reportStatus, "暂无报告");
  const done = { ...session, phase: "finished" };
  assert.deepEqual(speakingReportStatus(done, saved), { sessionStatus: "已完成", reportStatus: "报告有效" });
  const next = { ...session, revision: 4, messageRevision: 4, messages: [...session.messages, { role: "user" }] };
  assert.equal(speakingReportStatus(next, saved).reportStatus, "报告过期");
  assert.deepEqual(speakingSources([next], [saved]), []);
  assert.deepEqual(speakingSamples([{ ...done, messages: [] }], [saved]), []);
  assert.equal(speakingSamples([session, { ...next, id: "b", startedAt: recent }], [saved])[0].reportStatus, "暂无报告");
});

test("阅读仅提取匹配作答的限长反馈和本机正确率，隔离题面、原始答案和其他记录", () => {
  const record = { ...base, answers: { q: "PRIVATE" }, readingSourceHash: "hash" };
  const analysis = { ...report, content: "analysis".repeat(400), recordId: "a", readingSourceHash: "hash", passage: "PRIVATE" };
  const result = readingFeedback(record, analysis);
  assert.deepEqual(Object.keys(result).sort(), ["aiFeedback", "createdAt", "localAccuracy"]);
  assert.equal(result.localAccuracy, accuracy(base));
  assert.ok(result.aiFeedback.startsWith("analysis") && result.aiFeedback.length <= 1600);
  assert.equal(readingFeedback(record, { ...analysis, recordId: "b" }), undefined);
  assert.equal(readingFeedback(record, { ...analysis, readingSourceHash: "other" }), undefined);
  // 2026-12-21：题面版本只有一侧缺失时，助手也禁止展示过期正文。
  assert.equal(readingFeedback(record, { ...analysis, readingSourceHash: undefined }), undefined);
  assert.equal(readingFeedback(base, { ...report, recordId: base.id }).aiFeedback, report.content);
});

test("听力只消费当前作答选中的有效模型版，不从历史页或另一作答回退", () => {
  const model = { attemptId: "x", snapshotId: "x2", version: 2, mode: "model", subject: "listening", subjectData: { subject: "listening" } };
  const local = { ...model, version: 3, mode: "localRules" };
  const view = { nativeId: "a", attemptId: "x", modelReport: model, stale: false, history: { reports: [local, model] } };
  assert.equal(currentListeningReport("a", view), model);
  assert.equal(currentListeningReport("b", view), undefined);
  for (const patch of [{ attemptId: "y" }, { stale: true }, { modelReport: null }, { modelReport: local }]) {
    assert.equal(currentListeningReport("a", { ...view, ...patch }), undefined);
  }
});

test("听力按库匹配旧题号，最新作答无报告时不借用历史，词表候选不受学情去重影响", () => {
  const record = { ...base, kind: "listening", examId: "old", submittedAt: old };
  const rows = [{ bankId: "bank", examId: "current", legacyExamId: "old" }];
  const attempts = [record, { ...record, id: "b", examId: "current", submittedAt: recent },
    { ...record, id: "c", bankId: "other" }, { ...record, id: "d", bankId: "other", examId: "current" },
    { ...record, id: "e", kind: "reading" }];
  const states = Object.fromEntries(attempts.map(r => [r.id, { hasReport: r.id !== "b" }]));
  const selected = () => latestListeningAttempts(attempts, rows, states).map(r => r.id);
  assert.deepEqual(selected(), ["c", "d"]);
  states.b.hasReport = true;
  assert.deepEqual(selected(), ["b", "c", "d"]);
  assert.equal(attempts[0].examId, "old");
  assert.deepEqual(attempts.map(r => r.id), ["a", "b", "c", "d", "e"]);
});

test("听读使用本机正确率，同题新交卷不能回退到旧分析", () => {
  assert.equal(accuracy(base), "正确率 75%（3/4）");
  assert.equal(accuracy({ ...base, possible: 0 }), "未提供正确率");
  const rows = [latest, base];
  assert.deepEqual(readingSources(rows, [{ ...report, recordId: "a" }]), []);
  const docs = readingSources(rows, [{ ...report, recordId: "b" }]);
  assert.equal(docs[0].id, "b");
  assert.equal(newestBy([...rows, { ...base, bankId: "other" }], recordIdentity, (r) => r.submittedAt).length, 2);
  const item = { reportId: "r", mode: "model", findings: [{ statement: "定位错误", kind: "hypothesis" }],
    subjectData: { subject: "listening", tips: [{ action: "重听", successCriterion: "能定位原句" }] } };
  assert.deepEqual(listeningSource(base, { ...item, mode: "rule" }), []);
  const [source] = listeningSource(base, item);
  assert.match(source.content, /待核实：定位错误/);
  assert.match(source.content, /重听/);
});

test("口语过滤空会话、旧会话和新增回答前生成的报告", () => {
  const a = { id: "a", topicId: "t", startedAt: old, messages: [{ role: "user" }] };
  const b = { ...a, id: "b", startedAt: recent };
  const doc = { ...report, sessionId: "a", topicId: "t", messages: 1 };
  assert.equal(speakingSources([a, { ...b, messages: [] }], [doc]).length, 1);
  assert.deepEqual(speakingSources([a, b], [doc]), []);
  assert.deepEqual(speakingSources([a, b], [{ ...doc, sessionId: "b", messages: 2 }]), []);
  // 2026-12-20：同消息数但修订号不同的旧报告不能进入学情和助手。
  const session = { ...a, revision: 3 };
  assert.deepEqual(speakingSources([session], [{ ...doc, sessionRevision: 2 }]), []);
  // 2026-12-20：计时更新不触发重复分析，早于最后一次消息变更的版本仍然过期。
  assert.equal(speakingSources([{ ...session, messageRevision: 2 }], [{ ...doc, sessionRevision: 2 }]).length, 1);
  assert.deepEqual(speakingSources([{ ...session, messageRevision: 2 }], [{ ...doc, sessionRevision: 1 }]), []);
  assert.equal(speakingSources([session], [{ ...doc, sessionRevision: 3 }]).length, 1);
  assert.equal(speakingSources([session], [doc]).length, 1);
});

test("大小作文、题库、同题不同提交及重新分析互不混用", () => {
  const a = { ...base, task: "1", questionId: "question" };
  const b = { ...a, id: "b", submittedAt: recent };
  const c = { ...a, task: "2", id: "c" };
  const d = { ...a, bankId: "another", id: "d" };
  const reports = [a, c, d].map((s) => ({ ...report, task: s.task, submissionId: s.id, questionId: s.questionId }));
  const key = (s) => s.bankId + s.task + s.questionId;
  const inputs = [a, b, c, d];
  assert.deepEqual(writingSources("1", inputs, reports, key).map((s) => s.id), ["d"]);
  assert.deepEqual(writingSources("2", inputs, reports, key).map((s) => s.id), ["c"]);
  const updated = { ...reports[0], createdAt: recent, content: "最新反馈" };
  assert.equal(writingSources("1", [a], [updated, ...reports], key)[0].content, updated.content);
});

// 2026-12-19：T09 仍验证旧版统计，此处独立验证当前学情请求保留缺图提示。
test("小作文缺少可靠图表时，现行学情汇总保留评分限制和语言反馈", () => {
  const submission = { ...base, task: "1", questionId: "chart" };
  const analysis = { ...report, task: "1", questionId: "chart", submissionId: submission.id,
    task1V2: { scores: { TA: null } }, content: "语言反馈样例" };
  const sources = writingSources("1", [submission], [analysis], (item) => item.questionId);
  const material = JSON.parse(summaryRequest("task1", sources).messages[0].content);
  assert.match(material.报告[0].题目, /TA 和总分无法可靠评估/);
  assert.equal(material.报告[0].单题分析, analysis.content);
});

// 2026-12-20：验证当前批次不混入其他科目、原始作文或历史版本。
// 2026-12-21：不能通过警告语把无效小作文评分和总分继续暴露给助手与诊断。
test("失效分项和总分从实际请求排除，保留可用分项", () => {
  const submission = { ...base, task:"1", questionId:"chart" };
  const analysis = { ...report, task:"1", questionId:"chart", submissionId:submission.id,
    task1V2:{scores:{TA:6},overall:7,invalidQuotes:1,invalidDimensions:["TA"]},
    content:"### 1. 评分\n| TA | 6 | 未核实 |\n| LR | 7 | 有效 |\nAI 练习估分：7.0\n### 2. 反馈\n继续练习" };
  const [item] = writingSources("1", [submission], [analysis], s=>s.questionId);
  assert.doesNotMatch(item.content, /未核实|7\.0/);
  assert.match(item.content, /有效/);
  assert.match(item.content, /继续练习/);
  assert.match(analysis.content, /7\.0/);
});

test("小作文缺总分不推算，大作文汇总只送匹配的最新反馈", () => {
  const one = { ...base, task: "1", questionId: "q", answer: "private" };
  const two = { ...one, task: "2", id: "b" };
  const key = (s) => s.questionId;
  const chart = { ...report, task: "1", submissionId: one.id, questionId: "q", task1V2: { scores: { TA: 7 }, overall: null } };
  const essay = { ...report, task: "2", submissionId: two.id, questionId: "q", content: "旧版反馈" };
  const reports = [chart, essay, { ...essay, createdAt: recent, content: "新反馈", previousVersions: [essay] }];
  const material = (task) => JSON.parse(summaryRequest("task" + task,
    writingSources(task, [one, two], reports, key)).messages[0].content);
  assert.match(material("1").报告[0].题目, /总分缺失/);
  assert.equal(material("2").科目, "大作文");
  assert.deepEqual(material("2").报告.map((item) => item.单题分析), ["新反馈"]);
  assert.doesNotMatch(JSON.stringify(material("2")), /旧版反馈|private|总分缺失/);
});

test("五个视图共用模板，长素材保留末题，各次请求不带原始提交或私有标识", () => {
  const inputs = Array.from({ length: 100 }, (_, n) => ({ ...report, id: "private-" + n, title: "题目" + n,
    content: "### 一\n" + "练习".repeat(900) + "\n### 二\n复习目标" }));
  assert.equal(Object.keys(diagnosisViews).length, 5);
  for (const [id, label] of Object.entries(diagnosisViews)) {
    const request = summaryRequest(id, inputs);
    assert.deepEqual(request.promptIds, ["study-summary.md"]);
    const material = JSON.parse(request.messages[0].content);
    assert.equal(material.科目, label);
    assert.equal(material.素材数量, 100);
    assert.equal(material.报告.at(-1).题目, "题目99");
    assert.match(material.报告[0].单题分析, /复习目标/);
    assert.doesNotMatch(request.messages[0].content, /private-/);
  }
  assert.throws(() => summaryRequest("task2", []));
  assert.deepEqual(sourceVersions(inputs), sourceVersions(inputs.reverse()));
});

test("内置分析文档只注册七份主流程模板且保留独立功能", async () => {
  const read = (file) => readFile(new URL("../src-tauri/" + file, import.meta.url), "utf8");
  const registry = (await read("src/store/prompts.rs")).split("\n").filter((s) => !s.trim().startsWith("//")).join("\n");
  const active = registry.split("const DEFAULTS:")[1].split("const FOLDER_ORDER")[0];
  // 2026-12-16：内置模板按模块保存，保留调用方的短标识。
  const names = [...active.matchAll(/default-prompts\/([\w-]+\/[\w.-]+\.md)/g)].map((m) => m[1]);
  assert.equal(names.length, 12);
  for (const name of ["system.md", "ai-teacher-listening.md", "speaking-analysis.md", "reading-analysis.md",
    "writing-task1.md", "writing-task2.md", "study-summary.md", "speaking-examiner.md",
    "model-connection-test.md", "assistant.md", "assistant-notes.md", "assistant-context.md"]) {
    const location = names.find((file) => file.endsWith("/" + name));
    assert.ok(location, name);
    assert.ok((await read("default-prompts/" + location)).trim());
  }
  // 2026-12-19：两份听力协议单独嵌入，历史模板不属于当前构建输入。
  const embedded = [...registry.matchAll(/include_str!\("\.\.\/\.\.\/default-prompts\/([^"]+)"\)/g)].map((m) => m[1]);
  const protocols = ["protocol/ai-teacher-system.md", "protocol/ai-teacher-repair.md"];
  assert.deepEqual(embedded.sort(), [...names, ...protocols].sort());
  for (const file of protocols) assert.ok((await read("default-prompts/" + file)).trim());
});
// 2026-12-16：用隔离的内存接口验证跨视图异步保存、分组与失败保护，无需真实模型或数据库。
// 2026-12-20：单篇状态测试和原汇总测试共用隔离的桌面调用替身。
async function isolatedDiagnosis() {
  const { registerHooks } = await import("node:module");
  const bankModule = `export const MAIN_BANK = "main", assets = new Map();
    export const readBankIndex = async () => ({ aliases: { "old-exam": "exam" } });
    export const readingAsset = async (bank, id) => {
      const paper = assets.get(bank + ":" + id);
      if (!paper) throw Error("missing");
      return { exam: paper };
    };`;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL?.endsWith("/src/services/studyDiagnosis.ts")) {
        const modules = {
          "./desktop": "export const desktop = {};",
          "./banks": bankModule,
          "./writingBank": "export const indexWritingQuestions = () => ({}), readWritingCatalog = async () => [];",
          "../domain/listening": "export const listeningRows = () => [];",
        };
        if (modules[name]) return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(modules[name]) };
        if (name === "../domain/studyDiagnosis") return next(name + ".ts", context);
        if (name === "../domain/readingVersion") return next(name + ".ts", context);
        // 2026-12-20：隔离测试沿用真实的听力版本选择函数。
        if (name === "../domain/aiTeacher/contracts") return next(name + ".ts", context);
      }
      return next(name, context);
    },
  });
  let service, desktop;
  try {
    service = await import("../src/services/studyDiagnosis.ts");
    ({ desktop } = await import("data:text/javascript," + encodeURIComponent("export const desktop = {};")));
  } finally { hooks.deregister(); }
  const { assets } = await import("data:text/javascript," + encodeURIComponent(bankModule));
  return { service, desktop, assets };
}

test("阅读同篇 5/10 已分析和 8/10 待分析只取最近一次，旧题号归并，跨库同号独立", async () => {
  const { service, desktop, assets } = await isolatedDiagnosis();
  const exam = { examId: "exam", meta: { title: "lake" }, passage: { blocks: [] },
    questionGroups: [], questionOrder: ["q1"], answerKey: { q1: "lake" } };
  const hash = await readingSourceHash(exam);
  assets.set("main:exam", exam);
  assets.set("bank:exam", exam);
  const first = { ...base, bankId: "main", examId: "old-exam", points: 5, possible: 10,
    readingSourceHash: hash, details: [{ questionId: "q1" }] };
  const second = { ...first, examId: "exam", id: "b", points: 8, submittedAt: recent };
  const other = { ...second, id: "c", bankId: "bank" };
  const rows = [first, second, other];
  const docs = [{ id: "a", value: { ...report, recordId: "a", readingSourceHash: hash } }];
  desktop.records = async () => rows;
  desktop.documents = async (key) => key === "reading-analyses" ? docs : [];
  const initial = await service.loadReadingDiagnosis();
  assert.deepEqual(initial.reading.map(({ record, status }) => [record.id, status]), [["b", "待分析"], ["c", "待分析"]]);
  assert.deepEqual(initial.sources, []);
  docs.push({ id: "b", value: { ...report, recordId: "b", content: "new report", readingSourceHash: hash } });
  const analysed = await service.loadReadingDiagnosis();
  assert.deepEqual(analysed.sources.map(({ id, content }) => [id, content]), [["b", "new report"]]);
  assert.match(analysed.sources[0].title, /8\/10/);
  for (const [changes, state] of [[{ readingSourceHash: "old" }, "报告过期"],
    [{ recordId: "c" }, "来源不匹配"], [{ content: "   " }, "待分析"]]) {
    const original = docs[1].value;
    docs[1].value = { ...original, ...changes };
    const excluded = await service.loadReadingDiagnosis();
    assert.equal(excluded.reading[0].status, state);
    assert.deepEqual(excluded.sources, []);
    docs[1].value = original;
  }
  assets.set("main:exam", { ...exam, answerKey: { q1: "river" } });
  assert.equal((await service.loadReadingDiagnosis()).reading[0].status, "来源不匹配");
  assets.clear();
  assert.equal((await service.loadReadingDiagnosis()).reading[0].status, "题源不可用");
  second.readingSourceHash = undefined;
  assert.equal((await service.loadReadingDiagnosis()).reading[0].status, "来源未核验");
  assert.equal(docs[0].value.content, report.content);
});

test("生成中切换视图仍按原视图保存，分批失败不覆盖历史报告", async () => {
  const { service, desktop } = await isolatedDiagnosis();

  const stored = new Map();
  const calls = [];
  // desktop.put = async (category, key, item) => { assert.equal(category, "study-summaries"); stored.set(key, item); };
  // desktop.generateText = async (input) => {
  // 2026-12-19：分批请求和最终写入都必须使用起始代次。
  let active = "A";
  // 2026-12-20：一次点击绑定同一接收方与两份模板版本，后续任务重新读取。
  let revision = "v1";
  desktop.readPrompt = async (id) => ({ revision: id + revision });
  const connection = { id: 1, model: "mock", baseUrl: "http://localhost", apiKey: "not-for-transport" };
  const target = await service.summaryTarget(connection);
  assert.ok(!("apiKey" in target));
  let progress;
  const run = (view, sources) => service.generateStudySummary(view, sources, active, stored.get(view)?.createdAt, target,
    (value) => { progress = value; });
  desktop.put = async (category, key, item, _, { generation, expectedCreatedAt }) => {
    assert.equal(category, "study-summaries");
    if (active !== generation) throw new Error("工作区已切换");
    assert.equal(expectedCreatedAt, stored.get(key)?.createdAt);
    stored.set(key, item);
  };
  desktop.generateText = async (input, generation) => {
    assert.equal(generation, "A");
    assert.deepEqual(input.summaryTarget.promptRevisions, { "system.md": "system.mdv1", "study-summary.md": "study-summary.mdv1" });
    revision = "v2";
    const { 科目, 素材数量 } = JSON.parse(input.messages[0].content);
    calls.push([科目, 素材数量]);
    return { content: 科目 + "汇总" };
  };
  const all = Array.from({ length: 101 }, (_, i) => ({ id: String(i), title: "样本" + i, ...report }));
  // await Promise.all([service.generateStudySummary("task1", all), service.generateStudySummary("task2", all.slice(0, 1))]);
  // await Promise.all([service.generateStudySummary("task1", all, active), service.generateStudySummary("task2", all.slice(0, 1), active)]);
  await Promise.all([run("task1", all), run("task2", all.slice(0, 1))]);
  assert.equal(progress.total, 3);
  assert.equal(progress.completed.length, 3);
  assert.notDeepEqual(await service.summaryTarget(connection), target);
  assert.equal(stored.get("task1").count, 101);
  assert.equal(stored.get("task1").content, "小作文汇总");
  assert.equal(stored.get("task2").content, "大作文汇总");
  assert.deepEqual(calls.filter(([subject]) => subject === "小作文").map(([, n]) => n), [100, 1, 2]);
  desktop.generateText = async () => ({ content: "不完整", finishReason: "length" });
  // await assert.rejects(service.generateStudySummary("task1", all));
  // await assert.rejects(service.generateStudySummary("task1", all, active));
  await assert.rejects(run("task1", all), /未生成完整/);
  let sent = 0;
  desktop.generateText = async () => {
    sent++;
    progress.controller.abort();
    return { content: "已完成的首批" };
  };
  await assert.rejects(run("task1", all), /停止后续批次/);
  assert.equal(sent, 1);
  assert.deepEqual(progress.completed, ["已完成的首批"]);
  desktop.generateText = async () => ({ content: "ab".repeat(2100000) });
  await assert.rejects(run("task1", all), /4 MiB/);
  desktop.generateText = async () => ({ content: "单批完成", model: String(++sent) });
  await assert.rejects(run("task1", all), /模型发生变化/);
  desktop.generateText = async () => { active = "B"; return { content: "旧请求迟到" }; };
  // await assert.rejects(service.generateStudySummary("task1", all, active, stored.get("task1").createdAt), /工作区已切换/);
  await assert.rejects(run("task1", all), /工作区已切换/);
  assert.equal(stored.get("task1").content, "小作文汇总");
});
