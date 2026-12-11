// 2027-01-11：保护正式发布仅含允许的演示音频和推理运行时，并复用安装包路径校验。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { verifyAssetPaths, verifyInstallerPaths } from "../scripts/build/verify-release.mjs";

const manifest = JSON.parse(await readFile(new URL("../scripts/build/release-assets.json", import.meta.url), "utf8"));
const assets = ["index.html", "assets/kokoro.worker-lg03wq4G.js", ...manifest.public,
  ...manifest.runtime.map((file) => `tts/kokoro/runtime/${file}`)];

test("正式前端允许五个发音示范与 ONNX Runtime", () => {
  assert.equal(manifest.public.filter((file) => file.endsWith(".wav")).length, 5);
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
