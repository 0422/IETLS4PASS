// 2026-12-03：覆盖无 AI 报告时的本地高亮收录和反复刷新去重。
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const hooks = registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === "./scoring" && context.parentURL?.endsWith("/domain/listeningVocabulary.ts")) {
    return nextResolve("./scoring.ts", context);
  }
  return nextResolve(specifier, context);
} });
// const { collectListeningCandidates, mergeListeningWords, listeningVocabularyWords } = await import("../src/domain/listeningVocabulary.ts");
// 2026-12-19：当前库重新提取来源，旧状态必须确认，不能重新带入旧库的原文。
const { collectListeningCandidates, mergeListeningWords, listeningVocabularyWords, claimListeningState, listeningState,
  listeningStateId, rebuildListeningWords, readLegacyListeningVocabulary, listeningVocabularyStorageKey } =
  await import("../src/domain/listeningVocabulary.ts");

// 2026-12-21：词表按具体错题取证，无模型时只用相似拼写。猜测、整节与同名他科记录不能串入。
test("同节两题拼写归因隔离，可独立恢复词汇进度", () => {
  const record = { kind:"listening", title:"一节", id:"a", details: [
    { questionId:"q1", label:"1", points:0, possible:1, userAnswer:"enviroment", correctAnswer:"environment" },
    { questionId:"q2", label:"2", points:0, possible:1, userAnswer:"train", correctAnswer:"museum" },
  ] };
  const build = weaknesses => collectListeningCandidates(weaknesses ? [{record,report:{weaknesses}}] : [], [], {}, [record]);
  const code = "L_SPELLING_FORM";
  for (const value of [undefined, [], [{ code }], [{code,questionId:"q1",reliability:"supported"}],
    [{code,questionId:"q2",reliability:"tentative"}],[{code,questionId:null,reliability:"supported"}]]) {
    assert.deepEqual(build(value).map(c=>c.word),["environment"]);
  }
  const progress = (id, extra) => ({id,value:{lastReviewed:"2026-12-21",nextReview:"2026-12-23",repetitions:0,...extra}});
  const word = rebuildListeningWords(build(), [], "2026-12-21", [progress("reading:environment",{reviewCount:50}),
    progress("listening:environment",{reviewCount:3})])[0];
  assert.equal(word.reviews,3);
  assert.equal(word.nextReview,"2026-12-23");
  assert.equal(word.mastered,false);
  const legacy = rebuildListeningWords(build(), [], "2026-12-21", [progress("listening:environment",{repetitions:2})])[0];
  assert.equal(legacy.reviews,2);
  assert.equal(legacy.countIsMinimum,true);
});
hooks.deregister();

const at = "2026-12-03T10:00:00Z";
test("旧听力词表只读隔离，认领去重且不导入旧错答、出处或无关词", (t) => {
  const value = JSON.stringify({ words: [
    { word: "House", reviews: 8, mastered: true, times: 9, wrongAnswer: "old", context: "旧题", note: "旧笔记" },
    { word: "unrelated", times: 2 },
  ] });
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key) => { assert.equal(key, listeningVocabularyStorageKey); return value; },
    setItem: assert.fail, removeItem: assert.fail,
  } });
  t.after(() => { if (storage) Object.defineProperty(globalThis, "localStorage", storage); else delete globalThis.localStorage; });
  const before = readLegacyListeningVocabulary();
  const items = [{ word: "house", source: "highlight", sourceTitle: "新题", context: "新题原文", occurrenceIds: ["new"] }];
  assert.equal(rebuildListeningWords(items, [], at)[0].reviews, 0);
  const states = claimListeningState([], before.words[0]);
  assert.deepEqual(states, [{ key: "house", reviews: 8, mastered: true, legacyTimes: 9 }]);
  assert.deepEqual(claimListeningState(states, before.words[0]), states);
  const restored = listeningState([{ id: listeningStateId, value: JSON.parse(JSON.stringify(states)) }]);
  const words = rebuildListeningWords(items, restored, at);
  assert.equal(words.length, 1);
  assert.equal(words[0].context, "新题原文");
  assert.equal(words[0].wrongAnswer, undefined);
  assert.equal(words[0].reviews, 8);
  assert.equal(words[0].times, 9);
  assert.deepEqual(rebuildListeningWords([], restored, at), []);
  assert.deepEqual(readLegacyListeningVocabulary(), before);
});

test("同词换库只统计当前来源，重复刷新不会改变已有日期", () => {
  const source = (context) => [{ id: "question:q1", value: [{ text: "House", learning: {
    id: "same", reasons: ["word"], createdAt: at, context,
  } }] }];
  const build = (context, now) => rebuildListeningWords(collectListeningCandidates([], source(context), {}), [], now);
  assert.equal(build("第一库", at)[0].context, "第一库");
  const next = build("第二库", "2026-12-04");
  assert.equal(next[0].context, "第二库");
  assert.equal(next[0].times, 1);
  assert.deepEqual(build("第二库", "2026-12-05"), next);
});
const mark = (id, text, reasons = ["unknown"], note = "") => ({ blockId: "example", start: 0, end: text.length, text,
  learning: { id, reasons, note } });

test("无 AI 报告也收录本地题面、原文和解析中的生词，字典仅补充信息", () => {
  const record = { id: "r1", title: "Test 1 Section 1", questionHighlights: [mark("old", "obsolete")] };
  const documents = [
    { id: "question:r1", value: [mark("a", "accommodation"), mark("b", "public transport"), mark("c", "discard", ["grammar"])] },
    { id: "transcript-attempt:r1", value: [mark("d", "field trip", [], "不认识")] },
    { id: "transcript:row", value: [mark("e", "workshop")] },
    { id: "explanation-attempt:r1", value: [mark("f", "schedule")] },
  ];
  const dictionary = { accommodation: { t: "住宿", p: "test", x: "Book accommodation." } };
  const candidates = collectListeningCandidates([], documents, dictionary, [record], new Map([["row", "题库原文"]]));
  assert.deepEqual(candidates.map(({ word }) => word), ["accommodation", "public transport", "field trip", "workshop", "schedule"]);
  assert.equal(candidates[0].meaning, "住宿");
  assert.equal(candidates[0].phonetic, "test");
  assert.equal(candidates[1].meaning, "");
  assert.equal(candidates[3].sourceTitle, "题库原文");
  assert.equal(collectListeningCandidates([], [], {}, [record])[0].word, "obsolete");
  assert.deepEqual(collectListeningCandidates([], [{ id: "question:r1", value: [] }], {}, [record]), []);
});

test("刷新按具体出处去重，已存的拼写错词优先且空报告不会阻断生词", () => {
  const record = { id: "r1", title: "Test 1", details: [{ label: "1", points: 0, possible: 1,
    userAnswer: "enviroment", correctAnswer: "environment" }] };
  const text = { id: "transcript-attempt:r1", value: [mark("a", "Environment"), mark("a", "Environment"), mark("b", "environment")] };
  let words = mergeListeningWords([], collectListeningCandidates([], [text], {}, [record]), at).words;
  assert.equal(words.length, 1);
  assert.equal(words[0].times, 2);
  const candidates = collectListeningCandidates([{ record, report: { weaknesses: [] } }], [text], {}, [record]);
  words = mergeListeningWords(words, candidates, at).words;
  assert.equal(words[0].source, "spelling");
  assert.equal(words[0].wrongAnswer, "enviroment");
  assert.equal(words[0].times, 3);
  assert.equal(mergeListeningWords(words, candidates, "2026-12-04").words[0].times, 3);
  const legacy = { ...words[0], times: 9, occurrenceIds: undefined };
  assert.equal(mergeListeningWords([legacy], candidates, at).words[0].times, 9);
  // 2026-12-03：旧累计值保留，详情另外报告有实际来源标识的数量。
  const rebuilt = mergeListeningWords([legacy], candidates, at).words;
  const detail = listeningVocabularyWords({ words: rebuilt })[0].listening;
  assert.equal(detail.legacyTimes, 9);
  assert.equal(detail.verifiedOccurrences, 3);
});
