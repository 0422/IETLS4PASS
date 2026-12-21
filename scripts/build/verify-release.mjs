/* 2026-11-19：检查 Windows 发布输出的内置题库、词表、许可与 NSIS 文件指纹。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = new URL("../../", import.meta.url);
const assetsOnly = process.argv[2] === "--assets-only";
const config = JSON.parse(await readFile(new URL("src-tauri/tauri.conf.json", root), "utf8"));
// 2026-11-21：以相同结构验证开发数据和发布数据中的阅读与词汇文件。
const data = new URL(assetsOnly ? "library/banks/" : "dist/data/", root);
const assets = new URL("reading/", data);
const vocabulary = new URL("vocabulary/", data);
const json = async (relative) => JSON.parse(await readFile(new URL(relative, assets), "utf8"));
const index = await json("index.json");
assert.equal(index.schemaVersion, "IETLS4PASSBankV1");
assert.equal(index.entries.length, 239);
let explanations = 0;
for (const { examId, hasExplanation } of index.entries) {
  const asset = await json(`reading/${examId}.json`);
  assert.equal(asset.exam.examId, examId);
  assert.equal(Boolean(asset.explanation), hasExplanation, examId);
  explanations += Number(hasExplanation);
}
assert.equal(explanations, 238);
// 2026-11-21：验证词表和阅读词典来自独立的词汇目录。
const wordJson = async (relative) => JSON.parse(await readFile(new URL(relative, vocabulary), "utf8"));
const words = await wordJson("ielts_core.json");
assert.ok(Array.isArray(words) && words.length > 0, "ielts_core");
const dictionary = await wordJson("ecdict.json");
assert.equal(Object.keys(dictionary.entries).length, 20_229);
assert.match(await readFile(new URL("ECDICT_LICENSE.txt", vocabulary), "utf8"), /MIT License/i);
assert.match(await readFile(new URL(config.bundle.licenseFile, new URL("src-tauri/", root)), "utf8"), /GENERAL PUBLIC LICENSE/);
const images = await readdir(new URL("media/", assets));
assert.equal(images.length, 4);
console.log(`阅读 ${index.entries.length} 篇，解析 ${explanations} 份，题图 ${images.length} 张，ECDICT ${Object.keys(dictionary.entries).length} 项。`);

if (!assetsOnly) {
  assert.ok((await stat(new URL("dist/index.html", root))).size > 0);
  // 2026-12-11：优先读环境变量，其次读 .cargo/config.toml 的 target-dir，
  // 最后回退 cargo 默认目录，兼容外置构建缓存。
  let targetDirectory = process.env.CARGO_TARGET_DIR;
  if (!targetDirectory) {
    try {
      const config = await readFile(new URL(".cargo/config.toml", root), "utf8");
      const matched = config.match(/^\s*target-dir\s*=\s*["']([^"']+)["']/m);
      if (matched) targetDirectory = matched[1];
    } catch {}
  }
  if (!targetDirectory) targetDirectory = fileURLToPath(new URL("src-tauri/target/", root));
  const directory = pathToFileURL(join(targetDirectory, "release", "bundle", "nsis") + "/");
  const installers = (await readdir(directory)).filter((name) => name.endsWith("-setup.exe") && name.includes(`_${config.version}_`));
  assert.ok(installers.length, `找不到 ${config.version} 的 NSIS 安装程序。`);
  for (const name of installers) {
    const file = new URL(name, directory);
    const hash = createHash("sha256");
    for await (const part of createReadStream(file)) hash.update(part);
    console.log(`${name}  ${(await stat(file)).size} bytes  SHA-256 ${hash.digest("hex")}`);
  }
}
*/

// 2027-01-11：同一允许清单校验 Vite 输出、Tauri 嵌入文件和 NSIS 安装内容。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const manifest = JSON.parse(await readFile(new URL("./release-assets.json", import.meta.url), "utf8"));
const config = JSON.parse(await readFile(join(root, "src-tauri/tauri.conf.json"), "utf8"));
const runtime = manifest.runtime.map((file) => `tts/kokoro/runtime/${file}`);
const staticFiles = new Set(["index.html", ...manifest.public, ...runtime]);
// const generated = /^assets\/(?:index|speakingAudio|kokoro\.worker)-[\w-]{8}\.(?:js|css)$/;
// 2027-01-11：录音 Worklet 从公共音频服务生成，旧产物仍可做边界检查。
const generated = /^assets\/(?:index|recordingWorklet|speakingAudio|kokoro\.worker)-[\w-]{8}\.(?:js|css)$/;
const readingIndex = "data/reading/index.json";
const optionalBankFiles = [...manifest.readingImages.map((file) => `data/reading/media/${file}`),
  ...manifest.vocabulary.map((file) => `data/vocabulary/${file}`)];

export function verifyAssetPaths(paths, examIds, label) {
  const bankFiles = examIds.length ? [readingIndex, ...optionalBankFiles,
    ...examIds.map((id) => `data/reading/reading/${id}.json`)] : [];
  const bankAllowed = new Set(bankFiles);
  const rejected = paths.filter((name) => !staticFiles.has(name) && !bankAllowed.has(name) && !generated.test(name));
  assert.ok(!rejected.length, `${label} 包含未允许的资源：\n${rejected.join("\n")}`);
  // 2027-01-11：源码字体和许可证与其他允许的静态资源同为发布输入。
  const required = ["index.html", ...manifest.public, ...runtime, ...bankFiles];
  const present = new Set(paths);
  const missing = required.filter((name) => !present.has(name));
  assert.ok(!missing.length, `${label} 缺少资源：\n${missing.join("\n")}`);
}

async function files(directory, base = directory) {
  const children = await readdir(directory, { withFileTypes: true });
  const result = [];
  for (const entry of children) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await files(path, base));
    else {
      assert.ok(entry.isFile(), `发布目录含链接或特殊文件：${path}`);
      result.push(relative(base, path).split(sep).join("/"));
    }
  }
  return result.sort();
}

async function verifyDist(directory) {
  const paths = await files(directory);
  const index = paths.includes(readingIndex) ? JSON.parse(await readFile(join(directory, readingIndex), "utf8")) : undefined;
  if (index) assert.ok(index.schemaVersion === "IETLS4PASSBankV1" && Array.isArray(index.entries) && index.entries.length, readingIndex);
  const ids = index?.entries.map(({ examId }) => examId) ?? [];
  assert.ok(ids.every((id) => typeof id === "string" && /^[\w-]{1,120}$/.test(id)), `无效的阅读题号：${readingIndex}`);
  verifyAssetPaths(paths, ids, "dist");
  for (const id of ids) {
    const file = `data/reading/reading/${id}.json`;
    assert.equal(JSON.parse(await readFile(join(directory, file), "utf8")).exam.examId, id, file);
  }
  const sizes = await Promise.all(paths.map(async (path) => (await stat(join(directory, path))).size));
  console.log(`dist ${paths.length} 个文件，${sizes.reduce((total, bytes) => total + bytes, 0)} 字节，${ids.length} 篇内置阅读。`);
  return { paths, ids };
}

const binaryName = "ietls4pass.exe";
const nsisPlugins = new Set(["nsdialogs.dll", "system.dll", "nsis_tauri_utils.dll", "inetc.dll", "shelllink.dll", "startmenu.dll"]);
// 2026-12-20：NSIS 3.13 的语言选择、WebView2 下载和默认向导图片只允许出现在安装器插件目录。
nsisPlugins.add("langdll.dll");
nsisPlugins.add("nsisdl.dll");
nsisPlugins.add("modern-wizard.bmp");

export function verifyInstallerPaths(paths) {
  const rejected = paths.filter((path) => {
    const name = path.toLowerCase();
    return name !== binaryName && name !== "uninstall.exe"
      && !(/^\$pluginsdir\/[^/]+$/.test(name) && nsisPlugins.has(basename(name)));
  });
  assert.ok(!rejected.length, `NSIS 安装包包含未允许的文件：\n${rejected.join("\n")}`);
  assert.ok(paths.some((name) => name.toLowerCase() === binaryName), `NSIS 安装包缺少 ${binaryName}`);
}

async function verifyInstaller(installer, inventory) {
  const sevenZip = process.env.SEVEN_ZIP ?? ["C:/Program Files/7-Zip/7z.exe", "C:/Program Files (x86)/7-Zip/7z.exe"]
    .find((file) => existsSync(file)) ?? "7z";
  const run7z = (args) => {
    try { return execFileSync(sevenZip, args, { encoding: "utf8", windowsHide: true }); }
    catch (error) {
      if (error.code === "ENOENT") throw new Error("核验实际 NSIS 内容需要 7-Zip。可用 SEVEN_ZIP 指向 7z.exe。");
      throw error;
    }
  };
  const listing = run7z(["l", "-slt", "-sccUTF-8", installer]);
  assert.match(listing, /^Type = Nsis\s*$/im, `非 NSIS 安装包：${installer}`);
  const entries = listing.split(/^----------\s*$/m).at(-1);
  const paths = [...entries.matchAll(/^Path = (.+)$/gm)].map((match) => match[1].trim().replaceAll("\\", "/"));
  verifyInstallerPaths(paths);
  const temp = await mkdtemp(join(tmpdir(), "ietls4pass-nsis-"));
  try {
    run7z(["x", "-y", "-sccUTF-8", `-o${temp}`, installer, binaryName]);
    const bundled = JSON.parse(execFileSync(join(temp, binaryName), ["--list-bundled-assets"], { encoding: "utf8", windowsHide: true }))
      .map((name) => name.replace(/^\//, ""));
    verifyAssetPaths(bundled, inventory.ids, installer);
    assert.deepEqual(bundled.sort(), inventory.paths, `安装包实际嵌入资源与 dist 不一致：${installer}`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  const bytes = await readFile(installer);
  console.log(`${installer}\n  ${bytes.length} 字节，SHA-256 ${createHash("sha256").update(bytes).digest("hex")}`);
}

async function main() {
  assert.deepEqual(config.bundle.resources ?? [], [], "Tauri bundle.resources 必须为空，外部资源不由安装器复制。");
  assert.equal(config.build.frontendDist, "../dist", "Tauri 必须使用已校验的 dist。");
  const inventory = await verifyDist(join(root, "dist"));
  if (process.argv.includes("--dist-only")) return;
  const explicit = process.argv[2];
  if (explicit) return verifyInstaller(resolve(explicit), inventory);
  let localCargo = "";
  try { localCargo = await readFile(join(root, ".cargo/config.toml"), "utf8"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const target = process.env.CARGO_TARGET_DIR ?? localCargo.match(/^\s*target-dir\s*=\s*["']([^"']+)["']/m)?.[1] ?? "src-tauri/target";
  const directory = resolve(root, target, "release/bundle/nsis");
  const installers = existsSync(directory) ? (await readdir(directory)).filter((name) => name.endsWith("-setup.exe") && name.includes(`_${config.version}_`)) : [];
  assert.ok(installers.length, `找不到 ${config.version} 的 NSIS 安装程序：${directory}`);
  for (const file of installers) await verifyInstaller(join(directory, file), inventory);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
