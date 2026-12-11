# 开发与运行环境

工程命令从项目根目录运行。Node 自动化测试使用 Node 24，依赖管理使用 `package.json` 指定的 pnpm 版本。桌面构建需要 Rust、平台工具链和 WebView。

Windows 可使用仅本机生效的 `.cargo/config.toml` 覆盖构建和浏览器数据目录。两个路径应指向不同的用途，均可以通过调用进程的对应环境变量覆盖。

```toml
[build]
target-dir = "D:/path/to/cargo-target/ietls4pass"

[env]
WEBVIEW2_USER_DATA_FOLDER = { value = "D:/path/to/app-runtime/ietls4pass/webview2", force = false }
```

未设置 WebView2 覆盖时，桌面程序使用 Tauri 提供的本机应用路径。迁移配置前退出应用和使用该配置的 WebView2，保留并核对原目录的副本。不要把用户的 WebView2 配置放进 Cargo target。SQLite 位置独立于两者。

第三方依赖、用户文件和凭据的路径规则见 [目录架构规范](../architecture/directory-layout.md)。
