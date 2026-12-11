// 2026-12-08：用已确认的转写和原录音在本机评估每条口语回答，结果随录音归档。
use std::{
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::mpsc,
    time::Duration,
};

use reqwest::{redirect::Policy, Client};
use rusqlite::Connection;
use serde_json::Value;
// use tauri::{AppHandle, Manager, State};
// 2026-12-10：共用本机评估的命令支持桌面运行时和内存测试运行时。
use tauri::{AppHandle, Manager, Runtime, State};
use tokio::sync::Mutex;

use super::{key, reading::{document, write_document}, speaking, CommandResult, Database};

// const ENGINE_VERSION: &str = "1.3.0";
// 2026-12-10：发音纠正的内置模型与口语使用同一个版本声明。
pub(super) const ENGINE_VERSION: &str = "1.3.0";
const MAX_RESPONSE_BYTES: usize = 8_000_000;
const RUNTIME_EXECUTABLE: &str = if cfg!(windows) { "runtime/Scripts/python.exe" } else { "runtime/bin/python" };
// 2026-12-08：由系统分配回环端口，应用退出后标准输入关闭，子进程随之退出。
const SERVER: &str = r#"
import sys
import threading
# from pronunciada import __version__
# 2026-12-08：进入口语时预载已缓存的模型，新环境仍在首次评分时下载。
from pronunciada import Scorer, __version__
from pronunciada.acoustic import model_cached, resolve_precision
from pronunciada.server import make_server
# 2026-12-08：在 Python 主线程加载 Windows 原生音频和推理模块。
import onnxruntime
from pronunciada import audio

if __version__ != "1.3.0":
    raise RuntimeError("Unexpected Pronunciada version")
# server = make_server("127.0.0.1", 0)
# 2026-12-08：首次评分复用口语页面启动时已加载的英语模型。
precision = resolve_precision(None)
english = Scorer("en", precision=precision) if model_cached(precision=precision) else None
def scorer_for(lang):
    if lang == "en" and english is not None:
        return english
    return Scorer(lang, precision=precision)
server = make_server("127.0.0.1", 0, scorer_factory=scorer_for)
def close_with_parent():
    sys.stdin.buffer.read()
    server.shutdown()
threading.Thread(target=close_with_parent, daemon=True).start()
print(server.server_address[1], flush=True)
server.serve_forever()
"#;

#[derive(Default)]
pub struct SpeakingPronunciation(Mutex<Option<Worker>>);

struct Worker {
    child: Child,
    port: u16,
}

impl Worker {
    fn start(root: PathBuf) -> CommandResult<Self> {
        let mut command = Command::new(root.join(RUNTIME_EXECUTABLE));
        command.args(["-B", "-X", "utf8", "-c", SERVER])
            .env("PRONUNCIADA_CACHE", root.join("model-cache"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let child = command.spawn().map_err(|_| "无法启动本机 Pronunciada 运行环境。".to_string())?;
        let mut worker = Self { child, port: 0 };
        let stdout = worker.child.stdout.take().ok_or("无法读取 Pronunciada 的启动状态。")?;
        let (send, ready) = mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let mut line = String::new();
            let port = BufReader::new(stdout).read_line(&mut line).ok()
                .and_then(|_| line.trim().parse::<u16>().ok()).filter(|port| *port != 0);
            let _ = send.send(port);
        });
        // worker.port = ready.recv_timeout(Duration::from_secs(12)).ok().flatten()
        // 2026-12-08：就绪信号在已缓存模型加载完成后发出，给首次加载留出时间。
        worker.port = ready.recv_timeout(Duration::from_secs(30)).ok().flatten()
            .ok_or("Pronunciada 未能启动。请检查本机运行环境及其版本。")?;
        Ok(worker)
    }

    fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

// fn runtime_root(app: &AppHandle) -> CommandResult<PathBuf> {
// 2026-12-10：口语和发音纠正从相同位置加载运行环境。
fn runtime_root<R: Runtime>(app: &AppHandle<R>) -> CommandResult<PathBuf> {
    // let development = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../third_party/pronunciada");
    // let bundled = app.path().resource_dir().ok().map(|path| path.join("third_party/pronunciada"));
    // bundled.into_iter().chain([development])
    // 2027-01-11：安装版优先使用用户数据目录，旧位置的运行环境和同根缓存仍可使用。
    let default = super::resources::third_party_directory(app)?.join("pronunciada");
    let legacy_resource = app.path().resource_dir().ok().map(|path| path.join("third_party").join("pronunciada"));
    let legacy_workspace = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../third_party/pronunciada");
    std::iter::once(default.clone()).chain(legacy_resource).chain([legacy_workspace])
        .find(|root| root.join(RUNTIME_EXECUTABLE).is_file())
        // .ok_or_else(|| "找不到本机 Pronunciada。请在 third_party/pronunciada 准备运行环境。".into())
        .ok_or_else(|| format!("找不到本机 Pronunciada。请在 {} 准备运行环境。", super::resources::desktop_path(&default)))
}

// 2026-12-10：选择评估前检查运行环境文件，服务测试仍负责验证模型能否启动。
#[tauri::command]
pub fn pronunciada_runtime_available(app: AppHandle) -> bool {
    runtime_root(&app).is_ok()
}

// 2026-12-08：口语页预启动与实际评分共用进程，重复进入或同时请求时只启动一次。
// async fn ensure_worker(app: &AppHandle, worker: &mut Option<Worker>) -> CommandResult<u16> {
// 2026-12-10：两个模块共用服务进程的启动和重试逻辑。
async fn ensure_worker<R: Runtime>(app: &AppHandle<R>, worker: &mut Option<Worker>) -> CommandResult<u16> {
    if !worker.as_mut().is_some_and(Worker::is_running) {
        let root = runtime_root(app)?;
        *worker = Some(tauri::async_runtime::spawn_blocking(move || Worker::start(root)).await
            .map_err(|_| "本机 Pronunciada 启动中断。".to_string())??);
    }
    worker.as_ref().map(|worker| worker.port).ok_or_else(|| "本机 Pronunciada 未就绪。".into())
}

/*
#[tauri::command]
pub async fn prepare_speaking_pronunciation(app: AppHandle, service: State<'_, SpeakingPronunciation>) -> CommandResult<()> {
    let mut worker = service.0.lock().await;
    ensure_worker(&app, &mut worker).await.map(|_| ())
}
*/
// 2026-12-10：启动和评分可直接用参考文本与 WAV，练习录音无需创建口语会话。
impl SpeakingPronunciation {
    pub(super) async fn prepare<R: Runtime>(&self, app: &AppHandle<R>) -> CommandResult<()> {
        let mut worker = self.0.lock().await;
        ensure_worker(app, &mut worker).await.map(|_| ())
    }

    pub(super) async fn score_recording<R: Runtime>(&self, app: &AppHandle<R>, text: &str, wav: Vec<u8>) -> CommandResult<Value> {
        let mut worker = self.0.lock().await;
        let port = ensure_worker(app, &mut worker).await?;
        score(port, text, wav).await
    }
}

#[tauri::command]
pub async fn prepare_speaking_pronunciation(app: AppHandle, service: State<'_, SpeakingPronunciation>) -> CommandResult<()> {
    service.prepare(&app).await
}

fn recorded_answer(connection: &Connection, session_id: &str, audio_id: &str) -> CommandResult<(String, Value)> {
    let session = document(connection, speaking::COLLECTION, session_id)?.ok_or("口语练习已不可用。")?;
    let text = session["messages"].as_array().and_then(|messages| messages.iter().find(|item|
        item["role"] == "user" && item["input"] == "voice" && item["audioId"].as_str() == Some(audio_id)))
        .and_then(|item| item["content"].as_str()).map(str::trim).filter(|text| !text.is_empty())
        .ok_or("这条语音回答缺少已确认的转写。")?.to_owned();
    let recording = document(connection, speaking::AUDIO_COLLECTION, audio_id)?
        .filter(|value| value["sessionId"].as_str() == Some(session_id)).ok_or("这条口语录音已不可用。")?;
    Ok((text, recording))
}

pub(super) fn valid_result(result: &Value) -> bool {
    let probability = |value: &Value| value.as_f64().is_some_and(|score| (0.0..=1.0).contains(&score));
    result["text"].as_str().is_some_and(|text| !text.is_empty())
        && result["lang"].is_string() && probability(&result["prob"]) && probability(&result["strictness"])
        && result["words"].as_array().is_some_and(|words| words.iter().all(|word| {
            word["text"].is_string() && probability(&word["prob"])
                && word["phones"].as_array().is_some_and(|phones| phones.iter().all(|phone| {
                    phone["ipa"].is_string() && probability(&phone["prob"])
                }))
                && word["syllables"].is_array()
        }))
        && result["warnings"].as_array().is_some_and(|items| items.iter().all(Value::is_string))
        && result["scores"].is_object()
        && (result["audio"].is_null() || result["audio"]["issues"].as_array()
            .is_some_and(|items| items.iter().all(Value::is_string)))
}

async fn score(port: u16, text: &str, wav: Vec<u8>) -> CommandResult<Value> {
    let client = Client::builder().no_proxy().redirect(Policy::none()).timeout(Duration::from_secs(150))
        .build().map_err(|_| "无法连接本机 Pronunciada。".to_string())?;
    let mut response = client.post(format!("http://127.0.0.1:{port}/v1/score"))
        .query(&[("text", text), ("lang", "en")]).header("Content-Type", "audio/wav").body(wav)
        .send().await.map_err(|error| if error.is_timeout() {
            "本机发音评估超时，请重试。".to_string()
        } else { "本机发音评估连接中断，请重试。".to_string() })?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            400 | 422 => "Pronunciada 无法用这条转写和录音完成评估。".to_string(),
            503 => "Pronunciada 模型暂不可用，请检查本机模型缓存。".to_string(),
            status => format!("本机 Pronunciada 返回 HTTP {status}，请重试。"),
        });
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "本机发音评估响应中断。".to_string())? {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES { return Err("本机发音评估结果过大。".into()); }
        bytes.extend_from_slice(&chunk);
    }
    let mut result: Value = serde_json::from_slice(&bytes).map_err(|_| "本机发音评估结果格式无效。".to_string())?;
    if result["text"].as_str() != Some(text) || !valid_result(&result) {
        return Err("本机发音评估结果与这条回答不匹配。".into());
    }
    result["version"] = Value::from(ENGINE_VERSION);
    if let Some(words) = result["words"].as_array_mut() {
        for word in words {
            if let Some(phones) = word["phones"].as_array_mut() {
                for phone in phones.iter_mut().filter_map(Value::as_object_mut) {
                    phone.remove("features");
                }
            }
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn assess_speaking_reply(app: AppHandle, db: State<'_, Database>, service: State<'_, SpeakingPronunciation>,
    session_id: String, audio_id: String,
) -> CommandResult<Value> {
    key(&session_id)?;
    key(&audio_id)?;
    let mut worker = service.0.lock().await;
    let (text, recording) = recorded_answer(&*db.lock()?, &session_id, &audio_id)?;
    let saved = &recording["pronunciation"];
    if saved["text"].as_str() == Some(text.as_str()) && valid_result(saved) { return Ok(saved.clone()); }
    let wav = speaking::recording_bytes(recording["wav"].as_str().ok_or("口语录音格式无效。")?)?;
    /* if !worker.as_mut().is_some_and(Worker::is_running) {
        let root = runtime_root(&app)?;
        *worker = Some(tauri::async_runtime::spawn_blocking(move || Worker::start(root)).await
            .map_err(|_| "本机 Pronunciada 启动中断。".to_string())??);
    }
    let port = worker.as_ref().ok_or("本机 Pronunciada 未就绪。")?.port; */
    // 2026-12-08：评分可以重试预启动失败的进程，并复用已就绪的进程。
    let port = ensure_worker(&app, &mut worker).await?;
    let result = score(port, &text, wav).await?;
    // let connection = db.lock()?;
    // let (current_text, mut current) = recorded_answer(&connection, &session_id, &audio_id)?;
    // 2026-12-10：发音评估的录音元数据和二进制附件更新一起提交。
    let mut connection = db.lock()?;
    let tx = connection.transaction().map_err(super::message)?;
    let (current_text, mut current) = recorded_answer(&tx, &session_id, &audio_id)?;
    if current_text != text || current["wav"] != recording["wav"] { return Err("这条回答在评估期间已更改，请重试。".into()); }
    current["pronunciation"] = result.clone();
    // write_document(&connection, speaking::AUDIO_COLLECTION, &audio_id, &current)?;
    // 2026-12-10：重评成功和录音附件同步落盘。
    write_document(&tx, speaking::AUDIO_COLLECTION, &audio_id, &current)?;
    tx.commit().map_err(super::message)?;
    Ok(result)
}
