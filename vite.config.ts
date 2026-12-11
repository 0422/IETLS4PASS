// 2026-11-19：沿用 Della CRM 的 Vite、React 和 Tailwind 配置模式，使用独立开发端口。
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// 2026-11-21：开发和正式构建共用 data 中的静态阅读与词汇资源。
// 2026-11-23：发布时允许仓库中没有用户自备资源。
// import { createReadStream, existsSync, readdirSync, readFileSync } from "node:fs";
// 2027-01-11：构建只读取发布允许清单中的文件。
import { createReadStream, existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
// 2026-11-21：从已锁定的运行库解析 Kokoro 的 WASM 文件。
import { createRequire } from "node:module";
import type { IncomingMessage, ServerResponse } from "node:http";
// 2026-11-21：发布 Kokoro 所需的本地运行库和模型文件。
// import { dirname, extname, join, relative, sep } from "node:path";
// 2027-01-11：静态文件校验使用规范化目录边界。
import { dirname, extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

const dataRoot = fileURLToPath(new URL("./library/banks/", import.meta.url));
const bundledFolders = ["reading", "vocabulary"];
// 2027-01-11：发布题库显式启用，干净检出和个人资料齐全的工作区默认生成同一份程序资源。
const releaseAssets = JSON.parse(readFileSync(new URL("./scripts/build/release-assets.json", import.meta.url), "utf8")) as Record<
  "public" | "runtime" | "vocabulary" | "readingImages", string[]
>;
const includeBanks = process.env.IETLS4PASS_BUNDLE_BANKS === "1";

function approvedFile(root: string, name: string) {
  const base = realpathSync(root);
  const file = join(base, name);
  if (!lstatSync(file).isFile() || !realpathSync(file).startsWith(base + sep)) {
    throw new Error(`发布资源必须是允许目录中的普通文件：${file}`);
  }
  return readFileSync(file);
}
const contentTypes: Record<string, string> = {
  ".json": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".avif": "image/avif",
  ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
};

function studyData(): Plugin {
  return {
    name: "ietls4pass-study-data",
    configureServer(server) {
      server.middlewares.use("/data", async (request: IncomingMessage, response: ServerResponse) => {
        // 2026-11-21：开发服务只通过此路由提供阅读和词汇静态文件。
        const missing = () => { response.statusCode = 404; response.end(); };
        if (request.method !== "GET" && request.method !== "HEAD") return missing();
        try {
          const pathname = decodeURIComponent((request.url ?? "").split("?", 1)[0]);
          const [folder, ...segments] = pathname.replace(/^\//, "").split("/");
          if (!bundledFolders.includes(folder) || !segments.length || segments.some((part) => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) return missing();
          const base = await realpath(join(dataRoot, folder));
          const file = await realpath(join(base, ...segments));
          const type = contentTypes[extname(file).toLowerCase()];
          const info = await stat(file);
          if (!file.startsWith(base + sep) || !type || !info.isFile()) return missing();
          response.setHeader("Content-Type", type);
          response.setHeader("Cache-Control", "no-cache");
          response.setHeader("Content-Length", info.size);
          if (request.method === "HEAD") return response.end();
          createReadStream(file).on("error", () => response.destroy()).pipe(response);
        } catch {
          missing();
        }
      });
    },
    /* generateBundle() {
      const emitDirectory = (directory: string) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          const file = join(directory, entry.name);
          if (entry.isDirectory()) emitDirectory(file);
          else if (entry.isFile() && Object.hasOwn(contentTypes, extname(file).toLowerCase())) {
            const name = relative(dataRoot, file).split(sep).join("/");
            this.emitFile({ type: "asset", fileName: `data/${name}`, source: readFileSync(file) });
          }
        }
      };
      // 2026-11-23：只把实际准备好的默认阅读和词汇目录打包。
      for (const folder of bundledFolders) {
        const directory = join(dataRoot, folder);
        if (existsSync(directory)) emitDirectory(directory);
      }
    }, */
    // 2027-01-11：只有显式启用的阅读索引篇目、题图及固定词表可以随程序发布。
    generateBundle() {
      if (!includeBanks) return;
      const indexSource = approvedFile(dataRoot, "reading/index.json");
      const index = JSON.parse(indexSource.toString("utf8"));
      if (index.schemaVersion !== "IETLS4PASSBankV1" || !Array.isArray(index.entries) || !index.entries.length) {
        throw new Error("发布阅读索引无效：library/banks/reading/index.json");
      }
      const titles = new Set<string>();
      for (const entry of index.entries) {
        const id = entry?.examId;
        if (typeof id !== "string" || !/^[\w-]{1,120}$/.test(id) || titles.has(id.toLowerCase())) {
          throw new Error(`发布阅读索引包含无效或重复的题号：${id}`);
        }
        titles.add(id.toLowerCase());
        const name = `reading/reading/${id}.json`;
        const source = approvedFile(dataRoot, name);
        if (JSON.parse(source.toString("utf8")).exam?.examId !== id) throw new Error(`题号与索引不一致：${name}`);
        this.emitFile({ type: "asset", fileName: `data/${name}`, source });
      }
      this.emitFile({ type: "asset", fileName: "data/reading/index.json", source: indexSource });
      const names = [...releaseAssets.readingImages.map((name) => `reading/media/${name}`),
        ...releaseAssets.vocabulary.map((name) => `vocabulary/${name}`)];
      for (const name of names) this.emitFile({ type: "asset", fileName: `data/${name}`, source: approvedFile(dataRoot, name) });
    },
  };
}

// 2026-11-21：开发和打包只发布 Kokoro 推理所需的同源资源。
function kokoroAssets(): Plugin {
  // 2026-11-23：默认模型和音色也由项目 data 文件夹提供。
  // const root = fileURLToPath(new URL("./library/banks/models/kokoro/", import.meta.url));
  const require = createRequire(import.meta.url);
  const modelFiles = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx",
    "voices/bf_emma.bin", "voices/bm_george.bin"];
  // const runtimeFiles = ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"];
  // 2027-01-11：开发可访问本地模型，发布只输出明确列出的推理运行时。
  const runtimeFiles = releaseAssets.runtime;
  // const model = new Map(modelFiles.map((name) => [name, join(root, name)]));
  // const assets = () => {
  //   const runtime = dirname(require.resolve("onnxruntime-web"));
  //   return new Map([...model, ...runtimeFiles.map((file): [string, string] => [`runtime/${file}`, join(runtime, file)])]);
  // };
  // 2027-01-11：仅开发服务读取 third_party 中的外置模型，旧工作区可从原目录回退。
  const developmentAssets = () => {
    const current = fileURLToPath(new URL("./third_party/kokoro/", import.meta.url));
    const legacy = fileURLToPath(new URL("./library/banks/models/kokoro/", import.meta.url));
    const root = [current, legacy].find((directory) => modelFiles.every((file) => existsSync(join(directory, file)))) ?? current;
    const model = new Map(modelFiles.map((name) => [name, join(root, name)]));
    const runtime = dirname(require.resolve("onnxruntime-web"));
    return new Map([...model, ...runtimeFiles.map((file): [string, string] => [`runtime/${file}`, join(runtime, file)])]);
  };
  return {
    name: "ietls4pass-kokoro",
    configureServer(server) {
      // const files = assets();
      // 2027-01-11：预览使用与桌面开发版相同的默认模型位置。
      const files = developmentAssets();
      server.middlewares.use("/tts/kokoro", async (request, response) => {
        const path = files.get((request.url ?? "").split("?")[0].replace(/^\//, ""));
        if (!path || (request.method !== "GET" && request.method !== "HEAD")) {
          response.statusCode = 404;
          return response.end();
        }
        try {
          const file = await stat(path);
          const extension = extname(path);
          response.setHeader("Content-Type", contentTypes[extension] ?? (
            extension === ".wasm" ? "application/wasm" : extension === ".mjs" ? "text/javascript" : "application/octet-stream"));
          response.setHeader("Content-Length", file.size);
          if (request.method === "HEAD") return response.end();
          createReadStream(path).on("error", () => response.destroy()).pipe(response);
        } catch {
          response.statusCode = 404;
          response.end();
        }
      });
    },
    generateBundle() {
      // 2026-11-23：允许不捆绑模型，但保留加载外置 Kokoro 所需的运行时。
      // const bundleModel = [...model.values()].every((path) => existsSync(path));
      // for (const [name, path] of assets()) {
      //   if (!bundleModel && model.has(name)) continue;
      //   this.emitFile({ type: "asset", fileName: `tts/kokoro/${name}`, source: readFileSync(path) });
      // }
      // 2027-01-11：不探测也不复制模型文件，ONNX Runtime 仍随程序部署。
      const runtime = dirname(require.resolve("onnxruntime-web"));
      for (const name of runtimeFiles) {
        this.emitFile({ type: "asset", fileName: `tts/kokoro/runtime/${name}`, source: approvedFile(runtime, name) });
      }
    },
  };
}

// export default defineConfig({
// 2027-01-11：关闭正式构建的 public 整目录复制，保留开发环境的读取方式。
export default defineConfig(({ command }) => ({
  // 2026-11-21：静态题库从统一数据目录部署。
  // 2026-11-21：将 Kokoro 模型和运行时打包为本地资源。
  // plugins: [react(), tailwindcss(), studyData(), kokoroAssets()],
  // 2027-01-11：正式构建仅发出允许的界面资源和五个内置 WAV。
  publicDir: command === "serve" ? "public" : false,
  plugins: [react(), tailwindcss(), studyData(), kokoroAssets(), {
    name: "ietls4pass-release-public",
    generateBundle() {
      const root = fileURLToPath(new URL("./public/", import.meta.url));
      for (const name of releaseAssets.public) {
        // 字体文件在当前仓库未入 Git，应用已有系统字体回退。
        // if (name.startsWith("fonts/") && !existsSync(join(root, name))) continue;
        // 2027-01-11：允许清单中的项目字体与许可证是构建输入，缺少时报告错误。
        this.emitFile({ type: "asset", fileName: name, source: approvedFile(root, name) });
      }
    },
  }],
  clearScreen: false,
  // 2027-01-11：开发服务的普通文件路由不应暴露本机数据，题库和模型仅走专用中间件。
  server: { host: "127.0.0.1", port: 1422, strictPort: true,
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.local/**", "**/.data-backup/**", "**/user_data/**", "**/library/**",
      "**/third_party/**", "**/cookie.txt", "**/.9988-cookie.txt", "**/*.db", "**/*.db-{wal,shm,journal}"] } },
  envPrefix: ["VITE_", "TAURI_ENV_*"],
  // 2026-11-21：Kokoro 线程以 ES 模块加载同源 WASM 运行库。
  worker: { format: "es" },
  // build: { target: "chrome105" },
  // 2027-01-11：先由 Vite 清除上一轮产物，避免残留资源和隐式内联的外部文件。
  build: { target: "chrome105", emptyOutDir: true, assetsInlineLimit: 0 },
}));
