// 2026-12-20：用同号合成题包验证季度来源、历史链接与会话身份。
import assert from "node:assert/strict";
import test from "node:test";
import { mergeSpeakingTopics, parseSpeakingFile, speakingLink, speakingTopicId } from "../src/domain/speaking.ts";

const pack = {
  format: "ietls4pass-speaking-v1", part: 2,
  topics: [{ id: "river", category: "Places", title: "季度新题", book: "2026-Q4", questions: ["Describe a river."] }],
};

test("历年题不从标题或来源猜测季度，已有 Part、分类与话题链接不变", () => {
  const [topic] = parseSpeakingFile(pack);
  assert.equal(topic.season, undefined);
  assert.equal(speakingTopicId(topic), "2:river");
  assert.equal(speakingLink(2, "Places", speakingTopicId(topic)), "/speaking?part=2&category=Places&topic=2%3Ariver");
  assert.equal(speakingLink(2), "/speaking?part=2");
});

test("季度包按季度和 Part 区分同号题，重复扫描只留一次，分类与回退保留季度视图", () => {
  const topics = mergeSpeakingTopics([parseSpeakingFile(pack), ...["2026-Q3", "2026-Q4", "2026-Q4"]
    .map(season => parseSpeakingFile({ ...pack, season })), parseSpeakingFile({ ...pack, season: "2026-Q4", part: 1 })]);
  assert.equal(topics.length, 4);
  assert.equal(new Set(topics.map(speakingTopicId)).size, 4);
  const topic = topics[2];
  assert.equal(topic.season, "2026-Q4");
  const detail = new URL(speakingLink(topic.part, topic.category, speakingTopicId(topic), true), "http://localhost");
  assert.equal(detail.searchParams.get("topic"), speakingTopicId(topic));
  detail.searchParams.delete("topic");
  assert.equal(detail.pathname + detail.search, speakingLink(2, "Places", "", true));
  assert.equal(detail.searchParams.get("view"), "seasonal");
});

test("空题包无季度话题，损坏的季度标识不能混入历年题", () => {
  assert.deepEqual(parseSpeakingFile({ ...pack, season: "2026-Q4", topics: [] }), []);
  for (const season of [" ", 2026, null]) assert.throws(() => parseSpeakingFile({ ...pack, season }), /season/);
});
