#!/usr/bin/env node
// 2026-12-01：9988 答案词素材导入工具。
// 位置：scripts/scrapers/answer-words/fetch-9988.mjs。运行时代码由它生成 library/banks/answer-words/。
// 用途：把 www.ielts9988.com 上「本人已注册且有权限」的答案词素材整理成本项目可直接读取的本地资料包。
// 边界：只在调用者自己持有有效登录态时下载其账号可见的内容；产物留在 library/banks/（.gitignore 已排除），不得再分发。
//
// 用法（在仓库根目录执行）：
//   node scripts/scrapers/answer-words/fetch-9988.mjs catalog        # 公开接口，列出全部单元/专项
//   node scripts/scrapers/answer-words/fetch-9988.mjs unit A1-1      # 需登录态
//   node scripts/scrapers/answer-words/fetch-9988.mjs unit A1-1 --speed Slow
//   node scripts/scrapers/answer-words/fetch-9988.mjs category C2A   # 需登录态
//   node scripts/scrapers/answer-words/fetch-9988.mjs chapters       # 配套音频章节（需登录态）
//   node scripts/scrapers/answer-words/fetch-9988.mjs verify         # 校验本地资料完整性
//
// 登录态（三选一，优先级从高到低）：
//   1. --cookie "SESSION=……"
//   2. 环境变量 IELTS9988_SESSION
//   3. 文件：--cookie-file <路径>，默认读 .local/secrets/scrapers/answer-words.txt，兼容旧文件。
//      文件里可以整段粘贴「Copy as cURL」，也可以是 "SESSION=……" 或裸值；
//      带中文说明文字会被当成模板忽略。
//
// 先验证登录态：node scripts/scrapers/answer-words/fetch-9988.mjs probe
//
// 可选参数：--out <目录>（默认仓库下的 library/banks/answer-words）、--delay <毫秒>（默认 400）、
//          --audio-out <目录>（独立音频目录）、--raw-out <目录>（原始响应归档）、--force（覆盖已有文件）

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const ORIGIN = "https://www.ielts9988.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const INDEX_FORMAT = "ietls4pass-answer-words-v1";
const UNIT_FORMAT = "ietls4pass-answer-words-item-v1";
const SCRIPT_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
// 脚本在 scripts/scrapers/answer-words/，仓库根目录要往上三层。
const REPOSITORY_ROOT = path.resolve(SCRIPT_DIRECTORY, "../../..");
const DEFAULT_OUTPUT = path.join(REPOSITORY_ROOT, "library", "banks", "answer-words");
// 原始接口返回留档在脚本上一层的 raw/，不参与运行时读取。
// const RAW_DIRECTORY = path.resolve(SCRIPT_DIRECTORY, "../raw");
// 2027-01-11：运行清单、录音、原始响应与凭据各用独立目录。
const RAW_DIRECTORY = path.join(REPOSITORY_ROOT, "library", "archive", "9988听力答案词", "raw");
const DEFAULT_AUDIO = path.join(REPOSITORY_ROOT, "library", "media", "answer-words");
const COOKIE_PATH = path.join(REPOSITORY_ROOT, ".local", "secrets", "scrapers", "answer-words.txt");

function parseArgs(argv) {
  const [command = "help", ...rest] = argv;
  const options = { out: DEFAULT_OUTPUT, audioOut: null, rawOut: RAW_DIRECTORY, delay: 400, speed: "Normal", force: false, cookie: "", cookieFile: "", code: "", concurrency: 3 };
  let customOut = false;
  for (let index = 0; index < rest.length; index += 1) {
    const value = rest[index];
    if (value === "--out") { options.out = rest[++index]; customOut = true; }
    else if (value === "--audio-out") options.audioOut = rest[++index];
    else if (value === "--raw-out") options.rawOut = rest[++index];
    else if (value === "--delay") options.delay = Number(rest[++index]) || 0;
    else if (value === "--speed") options.speed = rest[++index] === "Slow" ? "Slow" : "Normal";
    else if (value === "--concurrency") options.concurrency = Math.max(1, Number(rest[++index]) || 1);
    else if (value === "--cookie") options.cookie = rest[++index] ?? "";
    else if (value === "--cookie-file") options.cookieFile = path.resolve(rest[++index] ?? "");
    else if (value === "--force") options.force = true;
    else if (!value.startsWith("--") && !options.code) options.code = value;
  }
  options.out = path.resolve(options.out);
  options.audioOut = path.resolve(options.audioOut ?? (customOut ? path.join(options.out, "audio") : DEFAULT_AUDIO));
  options.rawOut = path.resolve(options.rawOut);
  return { command, options };
}

// 2027-01-11：清单继续写 audio/ 相对路径，读取兼容原来的同目录音频。
function audioPath(options, relative) {
  const parts = relative.replaceAll("\\", "/").split("/");
  if (parts.shift() !== "audio" || !parts.length || parts.some((part) => !part || part === "." || part === ".." || part.includes(":"))) {
    throw new Error("答案词音频相对路径无效。");
  }
  return path.join(options.audioOut, ...parts);
}

async function availableAudio(options, relative) {
  return await exists(audioPath(options, relative)) || await exists(path.join(options.out, relative));
}

// 与 scripts/scrapers/listening 的 cookie.txt 保持同一套粘贴习惯：
// 裸值、"SESSION=…"、"Cookie: …"、整段 Copy as cURL 都能认。
function normalizeCookie(raw) {
  const text = String(raw ?? "").replace(/^\uFEFF/, "").trim();
  if (!text) return "";
  // Cookie 只能是 ASCII 的 name=value；带中文说明的模板、未替换的示例一律判为无效。
  const pick = (value) => {
    const candidate = String(value ?? "").replace(/\s+/g, " ").trim();
    return candidate && !/[^\x20-\x7E]/.test(candidate) && candidate.includes("=") ? candidate : "";
  };
  const curl = text.match(/-(?:H|-header)\s+(['"])Cookie:\s*([\s\S]*?)\1/i) ?? text.match(/-b\s+(['"])([\s\S]*?)\1/i);
  if (curl) return pick(curl[2]);
  const header = text.match(/Cookie:\s*([^\r\n'"]+)/i);
  if (header) return pick(header[1]);
  if (/[\u4e00-\u9fa5]/.test(text)) return "";
  return pick(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join(" "));
}

function withSessionPrefix(value) {
  const single = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!single || /[^\x20-\x7E]/.test(single)) return "";
  return /(^|;\s*)[^=;\s]+=/.test(single) ? single : `SESSION=${single}`;
}

async function resolveCookie(options) {
  const candidates = [
    ["--cookie 参数", normalizeCookie(options.cookie) || options.cookie],
    ["环境变量 IELTS9988_SESSION", normalizeCookie(process.env.IELTS9988_SESSION) || process.env.IELTS9988_SESSION],
  ];
  for (const [source, value] of candidates) {
    const cookie = withSessionPrefix(value);
    if (cookie) return cookie;
    if (value) console.warn(`${source} 的内容不像 Cookie（含有中文或缺少 name=value），已忽略。`);
  }
  for (const file of (options.cookieFile ? [options.cookieFile] : [COOKIE_PATH, path.join(SCRIPT_DIRECTORY, ".9988-cookie.txt"), path.join(SCRIPT_DIRECTORY, "cookie.txt"), path.join(REPOSITORY_ROOT, "scripts", ".9988-cookie.txt")])) {
    const text = await fs.readFile(file, "utf8").catch(() => null);
    if (!text) continue;
    const cookie = withSessionPrefix(normalizeCookie(text));
    if (!cookie) {
      console.warn(`${path.relative(process.cwd(), file)} 里还是说明文字，已忽略。`);
      continue;
    }
    console.log(`已读取登录态：${path.relative(process.cwd(), file)}`);
    return cookie;
  }
  return "";
}

async function request(options, pathname, { method = "GET", body, binary = false } = {}) {
  const headers = { "user-agent": UA, referer: `${ORIGIN}/index`, origin: ORIGIN, "accept-language": "zh-CN,zh;q=0.9" };
  if (options.cookie) {
    headers.cookie = options.cookie;
    // 站点是 Spring Security + CookieCsrfTokenRepository：POST 必须带上与 XSRF-TOKEN 相同的头，否则 403 Forbidden。
    const token = /(?:^|;\s*)XSRF-TOKEN=([^;]+)/i.exec(options.cookie)?.[1];
    if (token) headers["x-xsrf-token"] = decodeURIComponent(token);
  }
  // 站点自己的 axios 拦截器会带这个头，部分接口会校验。
  headers["x-original-url"] = pathname;
  if (body !== undefined) headers["content-type"] = "application/json;charset=UTF-8";
  headers.accept = binary ? "*/*" : "application/json, text/plain, */*";
  const response = await fetch(ORIGIN + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  await sleep(options.delay);
  if (binary) {
    // 2027-01-11：媒体请求的 URL 可能带签名或凭据，仅记录 HTTP 状态。
    if (response.status !== 200) throw new Error(`音频接口返回 HTTP ${response.status}`);
    return { contentType: response.headers.get("content-type") || "", bytes: Buffer.from(await response.arrayBuffer()) };
  }
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`接口返回非 JSON 内容（HTTP ${response.status}）`); }
  return { status: response.status, json };
}

// 站点所有业务接口都用 { code, message, data } 包一层。
async function api(options, pathname, init) {
  const { status, json } = await request(options, pathname, init);
  if (json.code !== 200) {
    const error = new Error(`接口失败（HTTP ${status}，业务状态 ${Number(json.code) || "未知"}）`);
    error.code = json.code;
    throw error;
  }
  return json.data;
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await fs.rename(temporary, file);
}

async function exists(file) {
  try { await fs.access(file); return true; } catch { return false; }
}

function itemCount(name) {
  const match = String(name).match(/[（(]?\s*(\d+)\s*个/);
  return match ? Number(match[1]) : null;
}

function now() {
  return new Date().toISOString();
}

// 目录结构来自公开接口 /api/test/catalog，不需要登录。
async function catalog(options) {
  const data = await api(options, "/api/test/catalog");
  const config = data.testConfigs?.find((item) => item.testType === "Unit" && item.userType === "Paid")
    ?? data.testConfigs?.[0] ?? {};
  const units = (data.units ?? []).filter((item) => !item.hidden).map((item) => ({
    id: item.id, code: item.code, name: item.name.trim(), unitNumber: item.unitNumber,
    blockNumber: item.blockNumber, count: itemCount(item.name), file: `units/${item.code}.json`,
  }));
  const categories = (data.categories ?? []).filter((item) => !item.hidden).map((item) => ({
    id: item.id, code: item.code, name: item.name.trim(), categoryNumber: item.categoryNumber,
    count: itemCount(item.name), file: `categories/${item.code}.json`,
  }));
  const index = {
    format: INDEX_FORMAT,
    generatedAt: now(),
    source: {
      site: ORIGIN, book: "《9988雅思听力真题答案词汇》（第2版）",
      note: "目录来自公开接口 /api/test/catalog；单词与音频需在本人账号下用 unit/category 命令补充。",
    },
    config: {
      normalInterval: config.audioInterval ?? 5,
      slowInterval: config.slowAudioInterval ?? 6,
      checkDuration: config.checkDuration ?? 120,
      randomable: config.randomable ?? true,
      language: "en-GB",
    },
    units,
    categories,
  };
  await writeJson(path.join(options.out, "index.json"), index);
  // 原始返回只作留档，放在 resource 下，不参与运行时读取。
  const rawFile = path.join(options.rawOut, `catalog-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await writeJson(rawFile, data);
  const known = units.filter((item) => item.count !== null).reduce((sum, item) => sum + item.count, 0);
  console.log(`已写入 ${path.join(options.out, "index.json")}`);
  console.log(`原始返回留档 ${rawFile}`);
  console.log(`单元 ${units.length} 个，专项 ${categories.length} 个，标称词条合计 ${known} 条。`);
}

// create → 结束 → 读取结果：这是站点自己生成听写记录的同一条链路。
async function extract(options, kind, code) {
  if (!options.cookie) throw new Error("缺少登录态：请用 --cookie、IELTS9988_SESSION 或 scripts/scrapers/answer-words/.9988-cookie.txt 提供（先跑 probe 验证）。");
  if (!/^[A-Za-z0-9-]+$/.test(code)) throw new Error(`无效的编号：${code}`);
  const testType = kind === "unit" ? "Unit" : "Category";
  const payload = { testType, referenceCode: code, playbackSpeed: options.speed };

  let created;
  try {
    created = await api(options, `/api/test/create/${testType}/${code}/${options.speed}`, { method: "POST", body: payload });
  } catch (error) {
    // 站点一次只允许一个未结束的听写训练，先收尾再重试一次。
    if (error.code === 400) {
      console.warn("存在未结束的听写训练，先自动结束并重试一次…");
      await api(options, "/api/test/terminateUncompletedTests", { method: "POST", body: {} }).catch(() => {});
      created = await api(options, `/api/test/create/${testType}/${code}/${options.speed}`, { method: "POST", body: payload });
    } else {
      throw error;
    }
  }

  const test = created.test ?? {};
  const sketch = created.details ?? [];
  if (!test.id) throw new Error("创建听写训练后没有拿到训练 ID，接口结构可能已更新。");
  console.log(`训练 ${test.id}：${test.total} 个词条，间隔 ${test.audioInterval}s，可乱序 ${test.randomable}`);
  // 创建阶段若已带出释义就不必再走一次提交；没有就结束训练后从结果里取。
  const hasText = sketch.some((item) => typeof item.description === "string" && item.description.trim());

  let details = sketch;
  let wordCategories = created.wordCategories ?? [];
  if (!hasText) {
    // 站点要求先 start 才能提交/结束，否则 terminate 返回「听力训练未开始」。
    await api(options, `/api/test/start/${test.id}`, { method: "POST", body: {} }).catch((error) => {
      console.warn(`开始训练失败：${error.message}`);
    });
    await api(options, `/api/test/submitAnswers/${test.id}`, {
      method: "POST",
      body: sketch.filter((item) => !item.unitBeginning).map((item, index) => ({ index: index + 1, value: "" })),
    }).catch(() => {});
    await api(options, `/api/test/terminate/${test.id}`, { method: "POST", body: {} });
    const result = await api(options, `/api/test/${test.id}`);
    details = result.details ?? [];
    wordCategories = result.wordCategories ?? wordCategories;
    if (!details.some((item) => typeof item.description === "string" && item.description.trim())) {
      throw new Error("结果里没有答案文本（很可能触发了 50% 正确率不生成记录的规则）。请先在网页上完整做一次该单元，或用正版书词表补录。");
    }
  }

  const tagMap = new Map();
  for (const item of wordCategories) {
    if (!tagMap.has(item.wordCode)) tagMap.set(item.wordCode, []);
    if (item.categoryCode) tagMap.get(item.wordCode).push(item.categoryCode);
  }

  await fs.mkdir(path.join(options.audioOut, "words"), { recursive: true });
  const errorAudio = await request(options, "/api/word/audio/error", { binary: true }).catch(() => null);
  const errorHash = errorAudio ? crypto.createHash("sha256").update(errorAudio.bytes).digest("hex") : "";

  const words = [];
  for (const [offset, item] of details.entries()) {
    if (item.unitBeginning) continue;
    const number = item.wordNumber ?? offset;
    const text = String(item.description ?? "").trim();
    const wordId = String(item.wordId ?? "");
    const audioFile = wordId ? path.join("audio", "words", `${wordId}.mp3`) : "";
    if (wordId && (!(await availableAudio(options, audioFile)) || options.force)) {
      let audio;
      try {
        audio = await request(options, `/api/word/audio/${encodeURIComponent(wordId)}`, { binary: true });
      } catch (error) {
        console.warn(`第 ${number} 条音频下载失败：${error.message}`);
        audio = null;
      }
      if (audio) {
        const hash = crypto.createHash("sha256").update(audio.bytes).digest("hex");
        if (errorHash && hash === errorHash) console.warn(`第 ${number} 条音频是站点的错误占位音（wordId 无效）。`);
        else await fs.writeFile(audioPath(options, audioFile), audio.bytes);
      }
    }
    words.push({
      number,
      text,
      // 站点把同一答案的多种写法用 "/" 连在一起，例如 "2.05 pm/2:05 pm"、"115/£115"。
      accepted: [...new Set(text.split("/").map((part) => part.trim()).filter(Boolean))],
      wordId,
      audio: audioFile.replace(/\\/g, "/"),
      extraSeconds: Number(item.deltaSeconds) || 0,
      tags: [...new Set(tagMap.get(item.wordCode) ?? [])].sort(),
      currency: Number(item.categoryAttribute) || 0,
    });
  }

  const file = path.join(options.out, kind === "unit" ? "units" : "categories", `${code}.json`);
  const name = created.unit?.name ?? created.category?.name ?? code;
  // 站点把单元开场白（unitBeginning）也算进 total 和名称里的词条数，所以真实词条数要减 1。
  const hasBeginning = details.some((item) => item.unitBeginning);
  await writeJson(file, {
    format: UNIT_FORMAT,
    kind,
    code,
    name: String(name).trim(),
    playbackSpeed: test.playbackSpeed ?? options.speed,
    randomable: Boolean(test.randomable),
    interval: Number(test.audioInterval) || 5,
    total: Number(test.total) || words.length,
    hasBeginning,
    fetchedAt: now(),
    words,
  });
  const missing = words.filter((item) => !item.text).length;
  console.log(`已写入 ${file}（${words.length} 条${missing ? `，其中 ${missing} 条缺答案文本` : ""}）。`);
  console.log(`标称 ${itemCount(name) ?? "未知"}，服务端 total ${test.total ?? "?"}，实际单词 ${words.length}${hasBeginning ? "（含 1 条开场白）" : ""}。`);
}

// 左入口的“按书中顺序”配套音频。整段音频单个文件就有几 MB，下载比接口慢得多，
// 所以允许 --concurrency 并发（默认 3），已存在的文件自动跳过，可反复重跑。
async function chapters(options) {
  if (!options.cookie) throw new Error("缺少登录态：请用 --cookie、IELTS9988_SESSION 或 scripts/scrapers/answer-words/.9988-cookie.txt 提供（先跑 probe 验证）。");
  const data = await api(options, "/api/audio/data");
  const queue = [];
  for (const [chapterIndex, chapter] of (data ?? []).entries()) {
    for (const [trackIndex, track] of (chapter.children ?? []).entries()) {
      queue.push({
        chapterIndex, trackIndex, chapter: chapter.name, url: track.url, name: track.name,
        relative: `audio/chapters/${String(chapterIndex + 1).padStart(2, "0")}-${String(trackIndex + 1).padStart(2, "0")}.mp3`,
      });
    }
  }
  console.log(`共 ${queue.length} 条音频，并发 ${options.concurrency}，已有文件会跳过。`);
  const tracks = [];
  let cursor = 0;
  let finished = 0;
  async function worker() {
    while (cursor < queue.length) {
      const item = queue[cursor++];
      const file = audioPath(options, item.relative);
      if (!options.force && await availableAudio(options, item.relative)) {
        tracks.push(item);
        continue;
      }
      try {
        const audio = await request(options, `/api/audio/audioData?path=${encodeURIComponent(item.url)}`, { binary: true });
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, audio.bytes);
        tracks.push(item);
      } catch (error) {
        console.error(`✗ ${item.relative} ${item.name}：${error.message}`);
      }
      finished += 1;
      if (finished % 10 === 0) console.log(`进度 ${finished}/${queue.length}`);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency) }, worker));
  tracks.sort((a, b) => a.chapterIndex - b.chapterIndex || a.trackIndex - b.trackIndex);
  await writeJson(path.join(options.out, "chapters.json"), {
    format: "ietls4pass-answer-words-chapters-v1", generatedAt: now(),
    tracks: tracks.map(({ chapter, name, relative }) => ({ chapter, name, file: relative })),
  });
  console.log(`完成 ${tracks.length}/${queue.length} 条，清单写入 chapters.json。`);
}

// 扫描本地单元/专项文件，生成总览用的去重词数。
async function summary(options) {
  const index = JSON.parse(await fs.readFile(path.join(options.out, "index.json"), "utf8").catch(() => {
    throw new Error("缺少 index.json，先运行 catalog。");
  }));
  const collect = async (entries, folder) => {
    const ids = new Set();
    for (const entry of entries) {
      const text = await fs.readFile(path.join(options.out, folder, `${entry.code}.json`), "utf8").catch(() => null);
      if (!text) continue;
      for (const word of JSON.parse(text).words ?? []) ids.add(word.wordId);
    }
    return { files: entries.length, words: ids.size };
  };
  const result = {
    format: "ietls4pass-answer-words-summary-v1",
    generatedAt: now(),
    units: await collect(index.units ?? [], "units"),
    categories: await collect(index.categories ?? [], "categories"),
  };
  await writeJson(path.join(options.out, "summary.json"), result);
  console.log(`单元 ${result.units.words} 个词、专项 ${result.categories.words} 个词，已写入 summary.json。`);
}

async function verify(options) {
  const indexFile = path.join(options.out, "index.json");
  if (!(await exists(indexFile))) throw new Error("缺少 index.json，先运行 catalog。");
  const index = JSON.parse(await fs.readFile(indexFile, "utf8"));
  let problems = 0;
  const notes = [];
  for (const item of [...index.units.map((unit) => ({ ...unit, kind: "unit" })), ...index.categories.map((category) => ({ ...category, kind: "category" }))]) {
    const file = path.join(options.out, item.file);
    if (!(await exists(file))) { console.log(`缺少 ${item.file}`); problems += 1; continue; }
    const data = JSON.parse(await fs.readFile(file, "utf8"));
    const noText = data.words.filter((word) => !word.text).length;
    const noAudio = data.words.filter((word) => !word.audio || !word.audio.length).length;
    const missingAudio = [];
    for (const word of data.words) {
      if (word.audio && !(await availableAudio(options, word.audio))) missingAudio.push(word.number);
    }
    // 只有缺答案、缺音频、total 与实物对不上才算问题。
    const bad = noText + missingAudio.length;
    // 名称和 total 都把开场白算作一条，所以期望条数是单词数 + 开场白。
    const expected = data.hasBeginning ? data.words.length + 1 : data.words.length;
    const totalMismatch = typeof data.total === "number" && data.total !== expected;
    if (bad || totalMismatch) {
      problems += 1;
      console.log(`${item.code}：total ${data.total ?? "?"}，期望 ${expected}（单词 ${data.words.length}${data.hasBeginning ? " + 开场白" : ""}），缺答案 ${noText}，缺音频 ${missingAudio.length}${noAudio ? `，无 wordId ${noAudio}` : ""}`);
    } else if (item.count !== null && item.count !== expected) {
      // 站点名称里的 {N个词条} 偶尔比实物多 1，属于站点自己的计数口径，不影响数据。
      notes.push(`${item.code}(名称 ${item.count} / 实际 ${expected})`);
    }
  }
  console.log(problems ? `发现 ${problems} 个条目不完整。` : "全部条目完整：答案文本、音频、条数都对得上。");
  if (notes.length) console.log(`提示：${notes.length} 个名称计数比实物多 1，是站点口径（开场白也算一条），数据不缺：${notes.join("、")}`);
}

// 只检查登录态是否可用，不产生任何训练记录。
async function probe(options) {
  if (!options.cookie) throw new Error("没有找到登录态：请用 --cookie、IELTS9988_SESSION 或 scripts/scrapers/answer-words/.9988-cookie.txt 提供。");
  const me = await request(options, "/api/currentUser");
  if (me.status !== 200 || me.json.code !== 200) {
    console.log(`登录态无效（HTTP ${me.status}）`);
    console.log("请重新登录 www.ielts9988.com 后再复制一次 Cookie（SESSION 有效期约 90 天）。");
    process.exitCode = 1;
    return;
  }
  const user = me.json.data ?? {};
  const data = await api(options, "/api/test/catalog");
  const units = data.accessibleUnitCodes ?? [];
  const categories = data.accessibleCategoryCodes ?? [];
  console.log(`登录有效：${user.username ?? user.name ?? "(未返回用户名)"}（${data.userType ?? "?"}）`);
  console.log(`可训练单元 ${units.length} 个、专项 ${categories.length} 个。`);
  console.log(units.length ? `单元示例：${units.slice(0, 6).join("、")}` : "当前账号没有可训练单元：需要正版书读者权限或付费权限。");
}

// 全量：按 index.json 顺序逐个单元跑，已有文件自动跳过，适合放着不管。
async function all(options) {
  if (!options.cookie) throw new Error("缺少登录态：请用 --cookie、IELTS9988_SESSION 或 scripts/scrapers/answer-words/.9988-cookie.txt 提供（先跑 probe 验证）。");
  const indexFile = path.join(options.out, "index.json");
  const index = JSON.parse(await fs.readFile(indexFile, "utf8").catch(() => {
    throw new Error("缺少 index.json，先运行 catalog。");
  }));
  let done = 0;
  let skipped = 0;
  const failed = [];
  for (const unit of index.units) {
    if (!options.force && await exists(path.join(options.out, unit.file))) { skipped += 1; continue; }
    try {
      await extract(options, "unit", unit.code);
      done += 1;
    } catch (error) {
      failed.push(`${unit.code}: ${error.message}`);
      console.error(`✗ ${unit.code} ${error.message}`);
    }
  }
  console.log(`\n完成 ${done} 个，跳过 ${skipped} 个，失败 ${failed.length} 个。`);
  if (failed.length) console.log(failed.join("\n"));
  if (done) console.log("建议接着跑 chapters 和 verify。");
}

// 全部「易丢分专项」：编号取自 index.json 的 categories（已过滤隐藏项和非法大类码）。
// C1/C2/C3/C4/C5/C8 这类大类码在站点上不是合法专项（create 返回「无效类别」），所以不在这里。
async function allCategories(options) {
  if (!options.cookie) throw new Error("缺少登录态：请用 --cookie、IELTS9988_SESSION 或 scripts/scrapers/answer-words/.9988-cookie.txt 提供（先跑 probe 验证）。");
  const index = JSON.parse(await fs.readFile(path.join(options.out, "index.json"), "utf8").catch(() => {
    throw new Error("缺少 index.json，先运行 catalog。");
  }));
  const codes = (index.categories ?? []).map((item) => item.code);
  let done = 0;
  let skipped = 0;
  const failed = [];
  for (const code of codes) {
    if (!options.force && await exists(path.join(options.out, "categories", `${code}.json`))) { skipped += 1; continue; }
    try {
      await extract(options, "category", code);
      done += 1;
    } catch (error) {
      failed.push(`${code}: ${error.message}`);
      console.error(`✗ ${code} ${error.message}`);
    }
  }
  console.log(`\n专项完成 ${done} 个，跳过 ${skipped} 个，失败 ${failed.length} 个。`);
  if (failed.length) console.log(failed.join("\n"));
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  options.cookie = await resolveCookie(options);
  switch (command) {
    case "probe": return probe(options);
    case "catalog": return catalog(options);
    case "unit": return extract(options, "unit", options.code);
    case "category": return extract(options, "category", options.code);
    case "all": return all(options);
    case "all-categories": return allCategories(options);
    case "chapters": return chapters(options);
    case "summary": return summary(options);
    case "verify": return verify(options);
    default:
      console.log(await fs.readFile(new URL(import.meta.url), "utf8").then((text) => text.split("\n").slice(1, 26).join("\n")));
  }
}

main().catch((error) => {
  console.error(`失败：${error.message}`);
  if (error.code === 401) console.error("登录态无效或已过期，请重新登录后更新 SESSION。");
  if (error.code === 403) console.error("当前账号没有该单元/专项的权限（站点对未登录、非正版书读者会返回 403）。");
  process.exitCode = 1;
});
