# 构建资源检查

在有前端产物时用 `pnpm verify:dist` 校验。`pnpm build` 会在构建前端后自动执行该校验。只有获准分发的阅读题库和词表才设置 `IETLS4PASS_BUNDLE_BANKS=1`。

`scripts/build/release-assets.json` 是静态输入允许清单。程序依赖中允许的 ONNX 推理运行时随应用部署，外置 Kokoro 模型和 Pronunciada 环境由用户独立准备。5 个内置发音示范的对外分发许可仍须核实。

需要核验一个已有的正式 NSIS 安装包时，使用 `pnpm verify:release <安装包路径>`。工具通过 `7z` 或 `SEVEN_ZIP` 指定的 7-Zip 读取安装包及其中程序的资源表。它不会生成安装包。
