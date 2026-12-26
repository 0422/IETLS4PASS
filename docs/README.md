# IETLS4PASS 文档

[项目首页](../README.md) · [启动桌面版](ops/build-env.md) · [用自编题练一次口语](design/data-contracts.md#口语)

## 使用和维护

| 我想做什么 | 从哪里开始 |
|---|---|
| 安装依赖、预览界面、排查启动问题 | [开发环境](ops/build-env.md) |
| 绑定题库和音频、选配模型、换机 | [本地资源与备份](ops/local-resources.md) |
| 自备题目，检查文件格式和题号 | [题库格式与示例](design/data-contracts.md) |
| 为现有音频加双语原文 | [添加泛听原文](ops/local-resources.md#添加泛听原文) |
| 理解本机统计与 AI 报告的区别 | [单次分析与学情汇总](design/ai-teacher.md) |
| 判断小作文为什么缺少总分 | [Task 1 图表证据与评分](design/writing-task1-v2.md) |

## 开发和验证

1. 从[目录与数据流](architecture/directory-layout.md)定位前端、Rust、SQLite 和共享协议的职责。
2. 修改播放器时，先读[泛听原文、时间轴与进度](design/extensive-listening.md)。修改练习或 AI 功能时，沿上表对应协议查找实现与用例。
3. 用[测试与桌面验收](ops/desktop-acceptance.md)验证常规改动。媒体定位、循环和恢复另见[泛听专项验收](ops/extensive-listening-acceptance.md)。
4. 分发前按[构建与发布检查](ops/release.md)检查前端产物、内置资源和 Windows 安装包。

本机资料导入工具分别维护[听力](../scripts/scrapers/listening/README.md)、[写作](../scripts/scrapers/writing/README.md)和 [9988 答案词](../scripts/scrapers/answer-words/README.md)说明。阅读源项目的转换步骤见[阅读与词典](ops/local-resources.md#转换阅读与词典)。

## 文档怎么维护

- `architecture/` 说明模块所有权和路径约定，`design/` 解释数据格式、算法和限制，`ops/` 给出可执行步骤和预期结果。可由源码维护的字段和清单直接链接到实现。
- 行为改变时同步对应指南与合成示例。变更过程查 Git 历史。截图和日志可能含有题面、账号或个人路径，公开前请使用合成资料重现。
- 本机历史记录放 `reports/history/`，实测报告放 `reports/generated/`。两者由 Git 忽略。报告注明提交版本、环境、样本、预期、实测和未测项，公开反馈前移除路径、个人记录和凭据。
