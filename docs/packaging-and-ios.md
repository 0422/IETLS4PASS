<!-- 2026-11-30：记录 Windows 发布产物流程与 iPhone 端移植的约束、改造清单和验证要求。 -->
# 打包成可执行程序与在 iPhone 上运行

本文按当前代码状态（Tauri 2.12.5、`dev.ietls4pass.desktop`、版本 0.1.0）说明两件事：怎样产出 Windows 可执行程序，以及让同一套代码在苹果手机上运行需要做什么。

## 一、现状与本次验证

- 桌面端是 Tauri 2 + Rust 后端（`rusqlite` 本地库、`reqwest` 文本模型与转写）+ React/Vite 前端，`src-tauri/tauri.conf.json` 已经把 Windows NSIS 安装包配置好。
- 本次实际执行并留下的结果：
  - `pnpm tauri build --no-bundle` 成功，产物 `src-tauri/target/release/ietls4pass.exe`，90,150,912 字节，SHA-256 `ACD51F9803F672D470AC78F908C2D8A824F1C72E35E77770E2D3954D6F152679`（前端 17 s，Rust release 增量 1 m 32 s）。
  - `node scripts/verify-release.mjs --assets-only` 通过：阅读 239 篇、解析 238 份、题图 4 张、ECDICT 20229 项。
- 安装包（NSIS）这一步本次没有产出：打包引导会下载 NSIS 工具链和 WebView2 引导程序，本机到 GitHub 的连接失败。代码和配置本身不需要改。

## 二、Windows：exe 与安装包

### 2.1 单文件 exe（要"绿色版/便携版"用这个）

```powershell
pnpm install --frozen-lockfile
pnpm tauri build --no-bundle
```

产物为 `src-tauri/target/release/ietls4pass.exe`。约 90 MB 是因为前端产物全部嵌进二进制：阅读题库、词表、Kokoro 模型（`dist/tts/kokoro/onnx/model_quantized.onnx` 约 88 MB）都在里面，运行时不再需要 `dist/`。

运行前提是 Windows 10/11 自带的 Edge WebView2；更老的系统需要先装运行时。

便携用法：把 exe 单独放进一个目录即可启动；听力、口语、写作题库属于用户自备数据，需要时把 `data/listening`、`data/speaking`、`data/writing` 放到 exe 同级的 `data/` 下。这个"exe 旁的 data"就是 `src-tauri/src/store/bank.rs:69` 的 `program_directory()` 推导出来的默认目录。

### 2.2 NSIS 安装包

```powershell
pnpm tauri build
node scripts/verify-release.mjs
```

产物在 `src-tauri/target/release/bundle/nsis/`，形如 `IETLS4PASS_0.1.0_x64-setup.exe`；`bundle.windows.nsis.installMode` 是 `currentUser`，安装不需要管理员权限。

几个容易踩的点：

1. **首次打包需要网络**。Tauri 会下载 NSIS 工具链和 WebView2 引导程序到本机缓存，离线或受限网络会在 bundling 阶段失败（本次就是这种情况）。要彻底离线，可把 `bundle.windows.webviewInstallMode` 改成 `embedBootstrapper` 或 `offlineInstaller`，并预先准备本机缓存。
2. **安装目录里的 `data/` 会随升级/卸载被覆盖或删除**。长期使用建议在「设置 → 资源目录」把题库指到 `%APPDATA%` 或独立资料盘，而不是放进安装目录。
3. **未签名的安装包会触发 SmartScreen 警告**。需要消除就得买 Authenticode 代码签名证书，在 `bundle.windows` 里配置 `certificateThumbprint`、`digestAlgorithm`、`timestampUrl`（或用 `signCommand` 走自定义签名）。
4. **版本与图标**。`package.json` 和 `tauri.conf.json` 的 `version` 要保持一致；图标目前只有 `icons/icon.png`、`icons/icon.ico`，用 `pnpm tauri icon <1024×1024.png>` 一次生成全平台尺寸（同时会补齐后面 iOS 需要的 AppIcon）。
5. **特性开关**。`tauri.conf.json` 的 `build.features: ["ai-teacher"]` 只对 `tauri build` / `tauri dev` 生效；直接用 `cargo build --release` 时不会带上，教师相关命令不会注册。
6. `bundle.targets` 现在是 `["nsis"]`，这是 Windows 专用目标；以后加 macOS 要改成 `"all"` 或用 `--bundles app,dmg`。

## 三、iPhone：先明确三条硬约束

1. **必须在 macOS + Xcode 上构建和签名**。Tauri 官方 iOS 签名文档写明：签名需要加入 Apple Developer 计划，并且要有一台 Apple 设备执行签名（Keychain 与描述文件都在 macOS 上）。
2. **Windows 版 Tauri CLI 没有 iOS 能力**。本机 `pnpm tauri --help` 的子命令只有 `android`，没有 `ios`（`tauri ios` 直接报 `unrecognized subcommand`）；`tauri build -b` 的可选值也只有 `msi, nsis`。所以"在 Windows 上打出 ipa"这条路不存在。
3. **装到手机上必须有签名身份**。免费 Apple ID 可以自签安装到自己的设备，但有效期 7 天、过期要重新连 Mac 签名；付费开发者账号（99 美元/年，国内约 688 元/年）可以走 TestFlight，有效期一年，也能上架。上架审核另有内容风险：题库是第三方雅思真题，个人学习用建议 TestFlight 或自签，不要贸然提交 App Store。

### 3.1 在 Mac 上的最短路径

```bash
xcode-select --install                     # 或安装完整 Xcode
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
pnpm install
pnpm tauri ios init                        # 生成 src-tauri/gen/apple 下的 Xcode 工程
pnpm tauri ios dev                         # 模拟器 / 真机热调试
pnpm tauri ios build --export-method debugging
```

之后用 Xcode 打开 `src-tauri/gen/apple/*.xcodeproj`，在 Signing & Capabilities 里选 Team、确认 Bundle Identifier 与 `identifier`（`dev.ietls4pass.desktop`）一致。

## 四、这套代码要跑在 iPhone 上，必须先改的地方

按阻塞程度排序。"阻塞"指不改就编译不过或功能直接不可用。

| # | 位置 | 现在 | iOS 上的结果 | 改法 |
|---|---|---|---|---|
| 1 | `src-tauri/Cargo.toml`、`src-tauri/src/main.rs` | 只有一个二进制 crate，`fn main` 里直接 `tauri::Builder` | 移动端要求库 crate + `tauri::mobile_entry_point`，编译不通过 | 加 `[lib] crate-type = ["staticlib", "cdylib", "rlib"]`，把现有 `main` 主体改成 `lib.rs` 的 `pub fn run()` 并加 `#[cfg_attr(mobile, tauri::mobile_entry_point)]`，`main.rs` 只保留 `fn main() { app_lib::run() }` |
| 2 | `src-tauri/src/store/resources.rs:189` | `app.dialog().file().blocking_pick_folder()` | 该方法在插件里是 `#[cfg(desktop)]`，iOS 编译失败 | 用 `#[cfg(desktop)]` 包住目录选择分支；iOS 走其它导入方式（见第 6 项） |
| 3 | `src-tauri/src/main.rs:13-45` | `fit_startup_height` 用 `current_monitor` / `outer_size` / `set_size` / `set_position` | 桌面窗口语义，iOS 没有可调整的窗口 | 调用处加 `#[cfg(desktop)]`，iOS 直接跳过；`window.show()` 保留 |
| 4 | `src/app/App.tsx:221,244`、`src/styles.css:946` 起 | `preview = !desktopAvailable()` 决定加不加 `desktop-workspace`，而响应式规则写在 `.workspace:not(.desktop-workspace)` 下 | Tauri iOS 里 `isTauri()` 为真 → 套用 1320×850 桌面布局，手机上基本没法用 | 按平台判断：iOS 时不加 `desktop-workspace`、不渲染 `WindowControls`（`App.tsx:289`），并用 `env(safe-area-inset-*)` 处理刘海和底部指示条 |
| 5 | `src-tauri/src/store/resources.rs:35-44`、`src-tauri/src/store/bank.rs:69-75` | 默认目录 = exe 同级的 `data/`，靠 `current_exe()` 推导 | iOS 的 `current_exe()` 在只读 .app 里，听力/口语/写作题库全空，`bind_default_library` 也登记不到东西 | 默认目录改为 `app_data_dir()/data/<kind>`（可写），首次启动创建；内置资源继续走 `asset_resolver` 回退 |
| 6 | 题库导入 | 桌面用系统目录选择器绑定 `data/<科目>` | iOS 没有文件夹选择器（`tauri-plugin-dialog` 明确返回 `FolderPickerNotImplemented`），「设置 → 资源目录」不可用 | 二选一：① 应用内「导入题库」用 `pick_file` 选 zip，Rust 解压到 `app_data_dir/data/<kind>`；② Info.plist 打开 `UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace`，让「文件」App 直接把 JSON/音频拷进 App 的 Documents，Rust 扫描该目录 |
| 7 | `src/features/useSpeakingRecorder.ts:151-167` | `getUserMedia` + `MediaRecorder` 录音 | WKWebView 需要 `NSMicrophoneUsageDescription`，媒体采集在原生 WebView 里能否拿到流必须真机验证 | 先在真机验证；不可用就改用原生录音插件输出 WAV，复用现有 `transcribe_speaking_audio` IPC，前端只保留回放 |
| 8 | `src-tauri/src/store/resources.rs:247` | 内置资源回退带 `!cfg!(debug_assertions)` 条件 | `tauri ios dev` 是 debug 构建 → 阅读/词表读不到（因为默认目录不存在） | 改为"默认目录不存在就回退"，不要和 debug 绑死 |
| 9 | `src-tauri/tauri.conf.json` | `bundle.targets: ["nsis"]`、`bundle.icon` 只有 png/ico、没有 `bundle.iOS` | 打不出 iOS 目标，也缺 AppIcon | 图标用 `pnpm tauri icon` 生成；targets 改 `"all"` 或按平台覆盖；按需补 `bundle.iOS.minimumSystemVersion` |
| 10 | `src-tauri/src/store/bank.rs:305`（`open_bank_pdf` → `tauri-plugin-opener`） | 用系统默认程序打开 PDF | iOS 的 `open_path` 走默认程序，沙盒内文件的可预览性要实测 | 需要稳定体验就换成应用内 PDF 视图（前端已有 `LocalPdf.tsx` 可参考） |

### 4.1 可以直接沿用的部分

- **SQLite**：`src-tauri/src/store.rs:41-51` 用 `app_data_dir()` 建库、开 WAL，iOS 沙盒内可写；`rusqlite` 的 bundled SQLite 会用 Xcode 的 clang 一起编译，不需要额外依赖。
- **AI 与语音转写**：所有网络请求都在 Rust 里走 `reqwest` + `rustls`（`src-tauri/src/llm/`），不经过 WebView，不受浏览器 CORS 影响。唯一要注意的是 App Transport Security 默认只放行 HTTPS；如果允许用户填 `http://` 的 Base URL，要在 Info.plist 加 ATS 例外。
- **阅读、词汇、Kokoro**：`vite.config.ts:18,64-67,73-118` 已经把 `data/reading`、`data/vocabulary`、`tts/kokoro` 打进前端产物，运行时经 `study-data` 自定义协议读取；`resources.rs:261-262` 的来源白名单里已包含 `tauri://localhost`（iOS 的 WebView 来源），CSP 也放行了 `study-data:`。iOS 上自定义协议走 `study-data://localhost/...`，需要真机确认大体量文件（88 MB 模型）的读取表现。
- **Kokoro 推理**：`src/services/kokoro.worker.ts:13` 固定 `numThreads = 1`，不依赖 SharedArrayBuffer 和 COOP/COEP 头，理论上在 WKWebView 里可运行。但 88 MB 量化模型在手机上的内存占用和首包耗时风险较高，建议 iOS 默认回退系统语音，本地音色作为可选项。

### 4.2 真机验证清单

启动不白屏 → 阅读做题与题图 → 听力音频播放（自定义协议取 mp3 转 Blob）→ 口语录音与转写 → Kokoro 或系统 TTS → 题库导入 → SQLite 保存与杀进程后恢复 → AI 连接与生成 → 锁屏/来电对音频和录音的中断 → 弱网与后台切换。

### 4.3 如果只是"先在手机上用起来"

- **最快（半小时）**：`pnpm build` 后把 `dist/` 放到内网静态服务器，Safari 打开 → 分享 → 添加到主屏幕。代价是 `desktopAvailable()` 为 false，本机保存、AI、Prompt 等入口都会禁用（`App.tsx:297` 已有"正在浏览器预览"的提示），实际只能用阅读练习和词汇浏览。
- **要完整功能又不想做原生包**：加一个轻后端，把 `src/services/desktop.ts` 里的 `invoke` 换成 HTTP 请求，手机浏览器连电脑或 NAS。工作量中等，但失去离线能力。

## 五、建议顺序

1. **桌面**：现在就能出 exe（已验证）。需要安装包时换到能访问 GitHub 的网络重跑 `pnpm tauri build`，再用 `node scripts/verify-release.mjs` 校验。
2. **手机**：先用内网静态站点确认内容与交互值不值得移植；确认要长期用，再准备 Mac。
3. **iOS**：先解决第四节里 1–6 项（结构、窗口、路径、导入），再做第 4 项的移动布局，最后处理录音与 TTS 的降级方案；这些改完才谈得上 TestFlight。

参考：[Tauri 前置要求](https://v2.tauri.app/start/prerequisites/) · [iOS 代码签名](https://v2.tauri.app/distribute/sign/ios/) · [App Store 分发](https://v2.tauri.app/distribute/app-store/) · [嵌入资源](https://v2.tauri.app/develop/resources/) · [Dialog 插件](https://v2.tauri.app/plugin/dialog/)
