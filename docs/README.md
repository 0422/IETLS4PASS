# 文档索引

维护中的架构、设计、操作指南和文档资源随源码版本化。历史本机报告留在 `reports/history/`，生成报告留在 `reports/generated/`。

## architecture/
- [目录架构规范](architecture/directory-layout.md)

## design/
<!-- 2026-12-21：集中维护泛听跨端协议和验收入口。 -->
- [泛听双语原文、播放与进度](design/extensive-listening.md)
- `data-contracts.md`：题库字段、样例与校验约定
- `writing-task1-v2.md`：Task 1 V2 批改设计
- `9988-answer-words-plan.md`：9988 答案词导入方案
- `ai-teacher-design/`：AI 教师设计

## ops/
- [开发与运行环境](ops/build-env.md)
- [本地资源](ops/local-resources.md)
- [构建资源检查](ops/release.md)
- [桌面验收](ops/desktop-acceptance.md)
- [泛听专项验收](ops/extensive-listening-acceptance.md)

## reports/
- `history/`：历次验收、迁移、审计与构建记录
- `generated/`：本机生成验收报告，逐文件迁移及备份索引保留于 `.local/`

## assets/screenshots/
README 引用的界面截图。
历史记录中的目录名反映当时状态，当前路径以目录架构规范为准。
