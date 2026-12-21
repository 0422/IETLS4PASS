// 2026-12-20：保护正式发布的静态资源和推理运行时，并复用安装包路径校验。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
// 2026-12-20：在 Node 中复用前端实际清单读取函数，解析其无扩展名的 TypeScript 依赖。
import { registerHooks } from "node:module";
import test from "node:test";
import { verifyAssetPaths, verifyInstallerPaths } from "../scripts/build/verify-release.mjs";

const manifest = JSON.parse(await readFile(new URL("../scripts/build/release-assets.json", import.meta.url), "utf8"));
const assets = ["index.html", "assets/kokoro.worker-lg03wq4G.js", ...manifest.public,
  ...manifest.runtime.map((file) => `tts/kokoro/runtime/${file}`)];

// 2026-12-20：静态清单不再分发录音，Kokoro 推理运行时仍是必需资源。
test("正式前端不含 WAV，且仍要求 ONNX Runtime", () => {
  assert.ok(!manifest.public.some((file) => /\.wav$/i.test(file)));
  assert.doesNotThrow(() => verifyAssetPaths(assets, [], "dist"));
  assert.throws(() => verifyAssetPaths(assets.filter((file) => !file.endsWith(".wasm")), [], "dist"), /ort-wasm-simd-threaded\.wasm/);
});

test("发布校验逐一报告模型、学习音频和本机数据泄漏的路径", () => {
  const privateFiles = ["tts/kokoro/onnx/model_quantized.onnx", "tts/kokoro/tokenizer.json", "tts/kokoro/voices/bf_emma.bin",
    "pronunciation-audio/extra.wav", "data/listening/section.mp3", "data/answer-words/audio/word.mp3", "library/media/BBC.mp3",
    "library/archive/raw.zip", "library/banks/prompts/custom.md", "library/banks/notes/private.md", "backup.json", "ietls4pass.db",
    // 2027-01-11：新的个人文档与本机快照、抓取凭据也禁止出现在安装包资源中。
    "user_data/notes/private.md", "user_data/prompts/local.md", ".local/secrets/scrapers/listening.txt", ".local/backups/snapshot.db",
    // 2027-01-11：两个第三方目录都禁止作为构建产物部署。
    "third_party/kokoro/onnx/model_quantized.onnx", "third_party/kokoro/tokenizer.json", "third_party/kokoro/voices/bf_emma.bin",
    "third_party/pronunciada/runtime/Scripts/python.exe", "third_party/pronunciada/model-cache/resource.onnx"];
  assert.throws(() => verifyAssetPaths([...assets, ...privateFiles], [], "dist"), (error) => {
    for (const path of privateFiles) assert.ok(error.message.includes(path), path);
    return true;
  });
  assert.doesNotThrow(() => verifyInstallerPaths(["ietls4pass.exe", "$PLUGINSDIR/System.dll", "uninstall.exe"]));
  assert.throws(() => verifyInstallerPaths(["ietls4pass.exe", "library/media/exam.wav"]), /exam\.wav/);
});

// 2026-12-20：复核正式 NSIS 包中的安装资源，禁止同名文件散落在应用目录或子目录。
test("NSIS 向导与下载组件仅允许出现在插件目录第一层", () => {
  for (const name of ["LangDLL.dll", "NSISdl.dll", "modern-wizard.bmp"]) {
    assert.doesNotThrow(() => verifyInstallerPaths(["ietls4pass.exe", `$PLUGINSDIR/${name}`]));
    for (const prefix of ["", "assets/", "$PLUGINSDIR/sub/"]) {
      assert.throws(() => verifyInstallerPaths(["ietls4pass.exe", prefix + name]), /未允许/);
    }
  }
  assert.throws(() => verifyInstallerPaths(["ietls4pass.exe", "$PLUGINSDIR/other.bmp"]), /未允许/);
  assert.throws(() => verifyInstallerPaths(["ietls4pass.exe", "$PLUGINSDIR/extra.dll"]), /未允许/);
});

// 2026-12-20：空安装的 404 不应解析正文，也不能吞掉已有文件的格式、权限和网络错误。
test("阅读与 9988 清单只在文件缺失时返回空状态", async (t) => {
  const hooks = registerHooks({ resolve(name, context, resolve) {
    if (!context.parentURL?.includes("/src/") || !name.startsWith(".")) return resolve(name, context);
    if (name.endsWith(".json")) return { ...resolve(name, context), importAttributes: { type: "json" } };
    return resolve(name.endsWith(".ts") ? name : name + ".ts", context);
  } });
  const { optionalResourceIndex } = await import("../src/services/resourceDirectories.ts").finally(() => hooks.deregister());
  const url = "http://study-data.localhost/reading/index.json";
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("<!DOCTYPE html>", { status: 404 }));
  assert.equal(await optionalResourceIndex(url), null);
  fetch.mock.mockImplementation(async () => Response.json({ entries: [{ examId: "one" }] }));
  assert.deepEqual(await optionalResourceIndex(url), { entries: [{ examId: "one" }] });
  fetch.mock.mockImplementation(async () => new Response(null, { status: 500 }));
  await assert.rejects(optionalResourceIndex(url), /500/);
  for (const body of ["<!DOCTYPE html>", "{", "null"]) {
    fetch.mock.mockImplementation(async () => new Response(body));
    await assert.rejects(optionalResourceIndex(url), /JSON/);
  }
  fetch.mock.mockImplementation(async () => { throw new TypeError("offline"); });
  await assert.rejects(optionalResourceIndex(url), /offline/);
});
