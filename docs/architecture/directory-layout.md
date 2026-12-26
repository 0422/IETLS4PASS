# 目录架构规范

应用由 React 界面和 Tauri 桌面进程组成。前端负责展示、交互和练习规则。Rust 负责文件访问、持久化、模型请求和原生窗口。SQLite 保存学习状态，外部题库和媒体独立管理。

## 一次练习怎样流转

以阅读为例，前端从题库读取文章和题组，在本机判分，交卷时将成绩和草稿变更一起提交。按需发起的 AI 分析另存为报告，保留原始成绩。

```mermaid
flowchart LR
    UI["React 页面"] --> Rules["作答与判分"]
    UI --> Client["桌面服务"]
    Rules --> Client
    Client -->|Tauri 命令| Store["Rust 存储层"]
    Client -->|study-data| Resources["资源解析"]
    Store --> DB[("SQLite")]
    Resources --> Files["外部题库和媒体"]
    Client -->|按需请求| Model["Rust 模型服务"]
```

- **读取**　[阅读客户端](../../src/services/banks.ts)按题库和题号取索引与单篇文件。[资源地址](../../src/services/resourceDirectories.ts)为路径分段编码，[Rust 资源模块](../../src-tauri/src/store/resources.rs)校验根目录边界。浏览器预览使用 [Vite 开发服务](../../vite.config.ts)提供的有限资源。
- **作答与保存**　[阅读页面](../../src/features/reading/ReadingAttempt.tsx)收集作答，[判分函数](../../src/domain/scoring.ts)计算逐题得分。[桌面客户端](../../src/services/desktop.ts)调用 [Rust 命令](../../src-tauri/src/main.rs)，[阅读事务](../../src-tauri/src/store/reading.rs)核对草稿写入权限和提交状态。
- **恢复与离页**　[WorkspaceGuard](../../src/components/WorkspaceGuard.tsx)协调未保存的修改。[工作区写入管理](../../src/services/workspaceWrites.ts)与后端使用工作区代次识别旧请求。覆盖恢复或重置后，[前端入口](../../src/main.tsx)更换查询缓存，避免旧页面继续写入新工作区。

## 源码的职责

| 位置 | 维护内容 |
|---|---|
| [src/app](../../src/app/) · [src/features](../../src/features/) | 导航、路由和功能页面。页面入口从 [App.tsx](../../src/app/App.tsx) 查找 |
| [src/domain](../../src/domain/) · [src/services](../../src/services/) | 题库解析、判分与复习规则，以及桌面通信、资源客户端和音频服务 |
| [src/components](../../src/components/) · [src/hooks](../../src/hooks/) | 跨页面组件与 Hook。录音采集见 [useAudioRecorder](../../src/hooks/useAudioRecorder.ts)，音频处理见 [Worklet](../../src/services/audio/recordingWorklet.js) |
| [src-tauri/src](../../src-tauri/src/) | 进程入口、存储、助手、模型访问和听力分析任务。权限配置在 [capabilities](../../src-tauri/capabilities/) |
| [src-tauri/migrations](../../src-tauri/migrations/) | SQLite 结构变更。执行顺序和条件由 [store.rs](../../src-tauri/src/store.rs) 管理 |
| [shared/contracts](../../shared/contracts/) | 前后端共用的静态协议，包括 AI 报告、助手查询、备份过滤、诊断和泛听原文。单端类型与对应模块放在一起 |
| [src-tauri/default-prompts](../../src-tauri/default-prompts/) · [public](../../public/) | Rust 嵌入的系统模板、应用图片、字体和许可。运行时模板的注册见 [prompts.rs](../../src-tauri/src/store/prompts.rs) |
| [scripts](../../scripts/) | `build/` 检查发布内容，`data/` 转换已有数据，`scrapers/` 导入资料，`maintenance/` 执行专项维护 |
| [tests](../../tests/) · [docs](../README.md) | 自动化用例、合成样本、浏览器和桌面验收入口，以及架构、协议与操作指南 |

## 数据归属和生命周期

| 数据 | 谁读写、如何保管 |
|---|---|
| `library/banks/`、`library/media/` | 工具或用户提供题库与录音，应用按需读取。写作讲解可写回原题 JSON。迁移时保留题号、引用和相对路径 |
| `library/materials/`、`library/archive/` | 参考资料、原始来源与导出留档。自行备份，运行时无需把归档绑定为题库 |
| `user_data/` | 用户笔记和可编辑 Prompt，由应用与用户共同维护。备份时保留子目录和初始化标记 |
| `third_party/` | 本机模型、音色、Python 环境与缓存。重新安装环境前核对模型位置和版本 |
| 应用数据目录 | `ietls4pass.db` 包含成绩、草稿、个人录音、目录绑定、回退点和设置。WAL、SHM 等伴随文件也属于私有数据 |
| `.local/` | `secrets/scrapers/` 存导入凭据，`backups/` 存私有快照，`cache/` 存可重建缓存，`reports/` 存工具报告 |
| `dist/`、Cargo target、`src-tauri/gen/` | 构建或工具生成，可重新生成。WebView2 用户数据应与构建缓存分开 |

普通开发版和安装版都按应用标识定位数据库。资源根、配置方式与备份范围见[本地资源与备份](../ops/local-resources.md)。数据库先按 `user_version` 迁移，启用 `ai-teacher` 时应用 010。后续扩展按 `workspace_schema_migrations` 中的名称登记，不能用 SQL 文件的最大编号推断实际版本。

## 资源查找顺序

1. 优先使用显式绑定。旧路径失效时，只有实现中登记的同根迁移规则可以替代，其他目录需重新绑定。解析兼容路径不会在启动时重写用户设置。
2. 未绑定时读取当前资源根的默认目录。阅读、词表和 9988 索引兼容旧安装位置。阅读和词表还可回退到经显式构建选项带入的内置资源。
3. [听力音频](../../src/domain/bankSource.ts)先尝试独立音频目录中的相对路径、声明名和稳定题号，再兼容题源旁的录音。剑雅 12 的旧 Test 5–8 声明与新编号冲突时优先核对同节文件。9988 清单沿用 `audio/` 前缀，独立根读取其后缀，没有单独绑定时兼容题库的 `audio/`。
4. 新默认 Markdown 目录尚无资料时，可继续读写旧 `library/banks/notes/` 或 `library/banks/prompts/`。Kokoro 按显式绑定、完整的新默认目录、已知旧目录选择一套模型。Pronunciada 按[本机服务实现](../../src-tauri/src/store/speaking_pronunciation.rs)定位运行环境。

## 新增文件前

先确认所有者、读取入口、写入方式、生命周期和发布范围。变更资源路径时检查显式绑定、新旧默认路径、搬迁映射和历史记录。新增共享协议须同时检查前端与 Rust 消费者。内置资源变更还需更新[发布允许清单](../../scripts/build/release-assets.json)和[回归用例](../../tests/release-assets.test.mjs)。

只将源码、锁文件、通用配置、合成测试、维护文档和获准的应用资产纳入 Git。公开前分别检查[源码与安装包](../ops/release.md)，用[隔离工作区](../ops/desktop-acceptance.md#隔离桌面工作区)完成写入验证。
