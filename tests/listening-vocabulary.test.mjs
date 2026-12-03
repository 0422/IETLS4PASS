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
const { collectListeningCandidates, mergeListeningWords, listeningVocabularyWords } = await import("../src/domain/listeningVocabulary.ts");
hooks.deregister();

const at = "2026-12-03T10:00:00Z";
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
