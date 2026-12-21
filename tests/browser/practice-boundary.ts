// 2027-01-11?????????????????????
// 2026-11-28：用浏览器的真实 HTML 解析器验证合成题源，无需加载桌面或本机数据库。
import { discoverEntries, legacyHtmlPaper } from "../../src/domain/bankSource";
import type { FolderCatalog, LocalEntry } from "../../src/domain/bankSource";
import { questionsPerSection } from "../../src/domain/listening";
// 2026-12-21：泛听升级回归使用实际题源生成 Section 行，空目录不应虚构可练习条目。
import { listeningRows } from "../../src/domain/listening";
import { listeningOrderGroups } from "../../src/domain/listeningCatalog";
import { scoreListeningExport } from "../../src/domain/listeningExport";
import { scoreReading } from "../../src/domain/scoring";
import { desktop } from "../../src/services/desktop";
import { folderReadingAsset } from "../../src/services/folderBanks";

const entry: LocalEntry = { kind: "html", file: "P1/fixture.html", examId: "fixture", title: "Synthetic", category: "P1" };
const catalog: FolderCatalog = { folderId: "test-folder", title: "Synthetic catalog", entries: [entry], files: [entry.file!, "P1/figure.png"] };
const textbox = (n: number, answer = "lake") => `<input name="q${n}" data-answer="${answer}">`;
const passage = (n: number, inner = "Original synthetic text.") =>
  `<article class="reading-passage" data-passage-id="${n}"><p>${inner}</p></article>`;
const reading = (html: string) => legacyHtmlPaper(html, entry, catalog.files, "reading");
const listening = (html: string) => legacyHtmlPaper(html, entry, catalog.files, "listening");

function assert(ok: unknown, message = "断言失败"): asserts ok {
  if (!ok) throw new Error(message);
}

async function reject(action: () => unknown, expected: RegExp) {
  try {
    await action();
  } catch (error) {
    assert(expected.test(String(error)), String(error));
    return;
  }
  throw new Error(`预期拒绝 ${expected}`);
}

async function folderAsset(text: string, kind: LocalEntry["kind"] = "html", id = entry.examId) {
  const read = desktop.bankText;
  desktop.bankText = async () => text;
  try {
    return await folderReadingAsset({ ...catalog, entries: [{ ...entry, kind }] }, id);
  } finally {
    desktop.bankText = read;
  }
}

const results = document.querySelector<HTMLPreElement>("#results")!;
let failures = 0;
let passed = 0;
async function test(name: string, action: () => unknown) {
  try {
    await action();
    passed++;
    results.append(`PASS ${name}\n`);
  } catch (error) {
    failures++;
    results.append(`FAIL ${name} ${error}\n`);
  }
}

const readingError = /仅支持单篇阅读练习/;
await test("合法单篇 HTML 可读取并判分", async () => {
  const asset = await folderAsset(passage(1) + textbox(1));
  assert(!asset.resourceOnly && asset.exam.questionOrder.join() === "q1");
  assert(scoreReading(asset.exam, { q1: "lake" })[0].points === 1);
});
await test("单篇包含多个正文段落及嵌套正文容器", () => {
  const { exam, graded } = reading('<div class="reading-passage"><article><p>First</p><p>Second</p></article></div>' + textbox(1));
  assert(graded && exam.passage.blocks[0].html?.includes("<p>First</p><p>Second</p>"));
});
await test("单篇包含多个题组和复用同一正文标识", () => {
  const html = passage(1) + `<fieldset class="test-page" data-passage-id="1">First group ${textbox(1)}</fieldset>`
    + `<fieldset class="test-page">Second group ${textbox(2)}</fieldset>`;
  const { exam, graded } = reading(html);
  assert(graded && exam.questionOrder.length === 2);
  assert(exam.questionGroups[0].bodyHtml.includes("Second group"));
});
await test("单篇表格、题图与题区共同保留", () => {
  const html = '<div data-reading-passage><article><table><tbody><tr><td>Content</td></tr></tbody></table>'
    + '<img src="figure.png"></article>' + textbox(1) + "</div>";
  const { exam, media, graded } = reading(html);
  assert(graded && exam.passage.blocks[0].html?.includes("<table>"));
  assert(exam.passage.blocks[0].html?.includes("media/local-0"));
  assert(media["media/local-0"] === "P1/figure.png");
  assert(exam.questionGroups[0].bodyHtml.includes('name="q1"'));
});
await test("明确两个 Passage，题号连续", () =>
  reject(() => reading(passage(1) + textbox(1) + passage(2) + textbox(2)), readingError));
await test("明确三个 Passage，题号重复", () =>
  reject(() => reading([1, 2, 3].map((n) => passage(n) + textbox(1)).join("")), readingError));
await test("旧式独立答题页拒绝合并且提示，答案完整仍拒绝", () => {
  const html = '<div class="suite-container">' + [1, 2].map((n) =>
    `<section class="test-page"><article><p>Text ${n}</p></article>${textbox(n)}</section>`).join("") + "</div>";
  return reject(() => folderAsset(html), readingError);
});
await test("仅有通用正文元素和标题的歧义页面沿用旧读取", () => {
  const { exam, graded } = reading('<article><h2>Passage 1</h2><p>First</p></article><article><h2>Passage 2</h2><p>Second</p></article>' + textbox(1));
  assert(graded && exam.questionOrder.length === 1);
});
await test("扫描识别 P1 文件，实际加载时才拒绝明确多篇文件", async () => {
  const [discovered] = await discoverEntries(["P1/fixture.html"], "reading");
  assert(discovered?.category === "P1" && discovered.kind === "html");
  await reject(() => folderAsset(passage(1) + passage(2)), readingError);
});

const structured = { exam: {
  examId: "fixture", meta: { title: "Synthetic", category: "P1" },
  passage: { blocks: [{ blockId: "a", kind: "html", html: "<p>One</p>" }, { blockId: "b", kind: "html", html: "<p>Two</p>" }] },
  questionOrder: ["q1"], questionGroups: [{ groupId: "g1", kind: "other", questionIds: ["q1"], bodyHtml: textbox(1) }],
  answerKey: { q1: "lake" },
}, explanation: null };
await test("结构化阅读 JSON 与登记 JS 保留合法单篇", async () => {
  const asset = await folderAsset(JSON.stringify(structured), "converted");
  assert(asset.exam.passage.blocks.length === 2 && asset.exam.answerKey.q1 === "lake");
  const generated = await folderAsset(`registry.register("fixture", ${JSON.stringify(structured.exam)});`, "generated");
  assert(generated.exam.examId === "fixture" && generated.exam.questionGroups.length === 1);
});
await test("拒绝不匹配的结构化 ID、正文数组和无效答案表", async () => {
  const invalidExam = [
    { ...structured.exam, examId: "different" },
    { ...structured.exam, passage: [structured.exam.passage, structured.exam.passage] },
    { ...structured.exam, answerKey: [] },
  ];
  for (const exam of invalidExam) {
    await reject(() => folderAsset(JSON.stringify({ ...structured, exam }), "converted"), /登记数据与阅读索引不一致/);
  }
});
await test("合法听力旧 HTML 仍能解析正好 10 题", () => {
  const { exam, graded } = listening('<section class="test-page">' +
    Array.from({ length: questionsPerSection }, (_, i) => textbox(i + 1)).join("") + "</section>");
  assert(graded && exam.questionOrder.length === questionsPerSection);
});
await test("明确多个 Section 继续拒绝", () =>
  reject(() => listening(`<section class="test-page">${textbox(1)}</section><section class="test-page">${textbox(11)}</section>`), /听力 HTML 按 Section/));
await test("单节多选与配对继续按原规则计分", () => {
  const { exam, graded } = listening('<section class="test-page"><input type="checkbox" name="q1" value="A" data-correct>'
    + '<input type="checkbox" name="q1" value="C" data-correct>' + textbox(2, "path") + textbox(52, "garden") + "</section>");
  assert(graded && scoreReading(exam, { q1: ["C", "A"] })[0].points === 1);
  const paired = scoreListeningExport(exam, { q1: ["C", "A"], q2: "garden", q52: "path" }, [{ ids: ["q2", "q52"], exchange: true }]);
  assert(paired.some((item) => item.questionId === "q2" && item.points === item.possible));
  assert(paired.every((item) => item.questionId !== "q52"));
});
await test("剑雅 Test 继续作为 Section 目录", () => {
  // const groups = listeningOrderGroups(20, []);
  // 2026-12-21：现行目录过滤无题源的节。保留 4 × 4 断言并分别验证空目录及只有一个节的目录。
  const entries = Array.from({ length: 16 }, (_, i) => {
    const title = `剑雅20 Test ${Math.floor(i / 4) + 1} Section ${i % 4 + 1}`;
    return { ...entry, title, examId: `section-${i}`, file: `${title}.html` };
  });
  const rows = listeningRows([{ id: "synthetic", value: { title: "Synthetic", catalog: { ...catalog, entries, files: entries.map((e) => e.file) } } }]);
  assert(listeningOrderGroups(20, []).length === 0);
  const [partial] = listeningOrderGroups(20, rows.slice(0, 1));
  assert(partial.items.length === 1 && partial.items[0].row?.section === 1);
  const groups = listeningOrderGroups(20, rows);
  assert(groups.length === 4 && groups[0].test === 1 && groups.every((group) => group.items.length === 4));
  assert(groups.every((group) => group.items.every((item, i) => item.row?.section === i + 1 && item.row?.test === group.test)));
});
results.append(`总计 ${passed} PASS，${failures} FAIL\n`);
results.dataset.status = failures ? "failed" : "passed";
