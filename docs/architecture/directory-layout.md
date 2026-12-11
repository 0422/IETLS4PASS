# 目录架构规范

目录按文件的用途、所有权和生命周期划分。新增文件前，应确认谁读取、谁写入、是否随程序发布，以及移动后是否影响既有数据。只为已经存在的资源或入口建立目录。

## 源码与工程目录

| 目录 | 职责 |
|---|---|
| `src/app/`、`src/features/` | 前端入口、导航和具体业务模块 |
| `src/domain/`、`src/services/` | 前端业务规则、本地协议客户端、通用音频服务 |
| `src/components/`、`src/hooks/` | 跨页面渲染组件及 React Hook。Markdown 和列表操作在组件层，录音 Hook 在 Hook 层，AudioWorklet 在 `services/audio/` |
| `src-tauri/` | Rust 实现、SQLite 结构版本、权限、图标和系统默认 Prompt。`gen/` 由工具生成 |
| `shared/contracts/` | 前端与 Rust 共同维护的协议资源。当前 `ai-teacher/` 有报告 Schema 和题型分类数据。单端代码保留在其实现模块 |
| `public/` | 可随程序使用的明确静态输入，包括图片、字体、许可证及已列入允许清单的发音示范 |
| `scripts/build/` | 构建资源允许清单和产物检查 |
| `scripts/data/`、`scripts/maintenance/` | 题库和词表转换工具、数据库或工作区维护工具 |
| `scripts/scrapers/` | 按来源的本机资料导入工具和无凭据示例 |
| `tests/` | 自动化测试和合成夹具。`browser/` 是开发服务上的浏览器验收入口 |
| `docs/` | `architecture/` 存长期架构约定，`design/` 存设计，`ops/` 存操作指南，`assets/` 存文档图片。历史本机与生成报告分别放 `reports/history/` 和 `reports/generated/` |

## 默认资源路径

开发版以项目根为资源根。安装版以 Tauri 的应用数据目录为资源根，Windows 为 `%APPDATA%\dev.ietls4pass.desktop\`。两者使用相同相对结构。

| 相对路径 | 文件与生命周期 |
|---|---|
| `library/banks/{listening,reading,speaking,writing,vocabulary,answer-words}/` | 结构化题库、答案、题图、必要原文与词表。题号和题源相对路径是历史关联的一部分 |
| `library/media/listening/`、`library/media/answer-words/` | 听力和 9988 外置录音。听力保留题源镜像路径，9988 的实际目录包含 `words/`、`chapters/` |
| `library/media/泛听素材/` | 泛听音视频及其配套文本，保留合集和子目录 |
| `library/materials/`、`library/archive/` | 可单独阅读的学习资料、原始来源及历史导出。原始归档单独做备份 |
| `user_data/notes/`、`user_data/prompts/` | 可编辑笔记和 Prompt，包含各自子目录及初始化标记。系统模板从程序内提供 |
| `third_party/kokoro/` | 外部 Kokoro 模型、音色和分词配置。ONNX Runtime 由 pnpm 依赖提供 |
| `third_party/pronunciada/` | 外部 Python 环境、运行环境和配套 `model-cache/`。环境与同根模型一起使用，Python 虚拟环境搬迁前须检查绝对路径 |

SQLite 仍使用应用数据目录中的 `ietls4pass.db`，WAL 和 SHM 与数据库同目录。个人录音、诊断、应用内快照和学习记录由 SQLite 管理。测试以独立应用标识或隔离数据库运行。便携备份 JSON 通过设置导出，用户可指定文件位置。题库源文件、个人 Markdown、绑定路径和抓取凭据需要各自保管。整库快照含本机设置和潜在密钥，应当作为私有文件。

## 路径解析顺序

1. 用户显式绑定的有效目录优先。绑定随原目录失效时，只识别已核验的旧后缀和同根的新位置，并校验实际目录边界。无对应映射的目录可重新绑定。不会在启动时改写绑定记录。
2. 无显式绑定时，优先使用当前应用形态的默认位置。阅读、词汇、9988 题目保留旧安装资料回退。阅读和词汇最后可读取明确带入构建的内置数据。
3. 听力优先在独立音频库解析题源相对路径、声明文件名或稳定题号，再尝试已绑定题库旁的旧同目录录音。剑雅 12 的旧声明与重编号文件不一致时，优先使用核验过的同节文件。9988 的 `audio/...` 清单引用保持原样，独立目录读取其后缀，无单独绑定时兼容原题库 `audio/`。泛听使用现有绑定或默认素材目录。
4. 用户 Markdown 的当前默认目录还没有资料时，允许从旧 `library/banks/notes/`、`library/banks/prompts/` 继续读写。读写、创建和设置页共用位置。有效的显式绑定及其路径检查优先于默认回退。
5. Kokoro 依次检查显式绑定、新默认目录和已知旧目录，一套文件从同一个模型根读取。Pronunciada 先检查第三方默认目录，再兼容已准备的旧运行环境。

路径匹配以稳定 ID 或目录内相对路径为基础。读文件时应验证规范路径和根目录边界。历史兼容保留在负责的解析模块及回归测试中，业务代码使用当前路径。

## 构建、缓存与分发

- `dist/`、Cargo target、Vite 缓存和依赖安装目录是生成物。`CARGO_TARGET_DIR` 或本机 `.cargo/config.toml` 可覆盖 Cargo 输出。WebView2 的默认位置由 Tauri 在本机应用数据范围内管理，`WEBVIEW2_USER_DATA_FOLDER` 可覆盖。设备专有路径只放入忽略的本地配置。参考 [构建环境](../ops/build-env.md)。
- `.local/backups/` 保存私有迁移快照和逐文件清单，`.local/cache/` 保存可再生成的工具缓存，`.local/reports/` 保存生成报告。`.local/secrets/scrapers/` 只保存开发凭据。凭据兼容显式参数和旧输入文件，禁止进入日志、Git、发布产物和学习备份。
- Vite 只发布允许清单中的 `public/` 资源和 ONNX Runtime。阅读题、题图和词表需经授权，并通过显式构建选项准备。Tauri 嵌入 `dist/` 和自身系统资产。外部题库音频、素材、归档、第三方模型、Python 环境、个人文档和数据库不进入正式分发。
- 源码、锁文件、正常配置、合成测试、维护文档和获准的内置资产纳入 Git。忽略本机资料、凭据、私有报告以及构建、测试和运行产物。新增内置文件需要同时更新发布允许清单和验证用例。

新增题库格式时，先确定 ID、关联媒体相对路径、根目录解析和历史兼容。新增第三方组件时，在 `third_party/` 下按技术依赖归类，区分程序依赖、模型、运行环境和可清理下载缓存。新增生成文件时，先定义产生方式、归档和清理边界。
