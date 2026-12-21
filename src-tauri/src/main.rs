// 2026-11-19：启动独立桌面应用，通过 Tauri 命令访问 SQLite。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod store;
// 2026-11-21：文本模型调用层与练习业务分别维护。
mod llm;
// 2026-11-28：教师工作区在独立开关内注册，原生练习提交无需等待教师任务。
mod ai_teacher;
// 2026-12-08：虚拟助手会话及备忘录写入命令。
mod assistant;

// 2026-11-20：启动时用屏幕工作区和实际窗框尺寸计算窗口高度。
use tauri::{utils::config::WindowConfig, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

fn fit_startup_height(window: &WebviewWindow, config: &WindowConfig) -> tauri::Result<()> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return Ok(());
    };

    let work_area = monitor.work_area();
    let inner = window.inner_size()?;
    let outer = window.outer_size()?;
    let frame_height = outer.height.saturating_sub(inner.height);
    let height = work_area.size.height.saturating_sub(frame_height);
    if height == 0 {
        return Ok(());
    }

    if let Some(min_height) = config.min_height {
        let minimum = LogicalSize::new(config.min_width.unwrap_or_default(), min_height)
            .to_physical::<u32>(monitor.scale_factor());
        if height < minimum.height {
            window.set_min_size(Some(PhysicalSize::new(minimum.width, height)))?;
        }
    }

    let horizontal_margin = work_area.size.width.saturating_sub(outer.width) / 2;
    let left = work_area.position.x.saturating_add(horizontal_margin as i32);
    window.set_size(PhysicalSize::new(inner.width, height))?;
    window.set_position(PhysicalPosition::new(left, work_area.position.y))?;
    Ok(())
}

fn main() {
    // 2027-01-11：发布校验直接读取安装包内应用的 Tauri 资源表，无需启动窗口或打开用户数据库。
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    if std::env::args_os().nth(1).is_some_and(|arg| arg == "--list-bundled-assets") {
        let mut names: Vec<_> = context.assets().iter().map(|(key, _)| key.into_owned()).collect();
        names.sort();
        println!("{}", serde_json::json!(names));
        return;
    }
    tauri::Builder::default()
        // 2026-11-19：由 Rust 发起题库目录选择及本地 PDF 打开。
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // 2026-11-23：供题面图片、静态 JSON 及 Kokoro Worker 读取已绑定的资源。
        .register_asynchronous_uri_scheme_protocol("study-data", |context, request, responder| {
            if context.webview_label() != "main" {
                responder.respond(tauri::http::Response::new(Vec::<u8>::new()));
                return;
            }
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond(store::resources::respond(&app, request)));
        })
        .setup(|app| {
            // 2026-11-19：SQLite 启动失败时仍可打开设置与导出内存诊断。
            let database = match app.path().app_data_dir() {
                Ok(directory) => {
                    // 2026-12-11：启动瞬间可能被旧实例或杀毒软件短暂占用，重试再兜底。
                    let mut opened = None;
                    for attempt in 0..3 {
                        match store::Database::open(&directory) {
                            Ok(database) => { opened = Some(database); break; }
                            Err(error) => {
                                eprintln!("数据库打开失败（第 {} 次，{:?}）：{error}", attempt + 1, directory);
                                std::thread::sleep(std::time::Duration::from_millis(300));
                            }
                        }
                    }
                    opened.unwrap_or_else(|| {
                        eprintln!("数据库仍无法打开，本次以只读界面启动");
                        store::Database::unavailable()
                    })
                }
                Err(error) => {
                    eprintln!("无法获取应用数据目录: {error}");
                    store::Database::unavailable()
                }
            };
            // 2026-11-21：运行题库从 data 自动登记，迁移原默认目录绑定。
            // if let Err(error) = store::bank::bind_default_library(&database) {
            // 2027-01-11：默认资料目录首次启动自动创建，无法创建时仍允许应用继续打开。
            if let Err(error) = store::resources::prepare_default_directories(app.handle()) {
                eprintln!("无法创建默认资源目录：{error}");
            }
            if let Err(error) = store::bank::bind_default_library(app.handle(), &database) {
                eprintln!("无法登记本地题库目录：{error}");
            }
            app.manage(database);
            // 2026-12-21：按主窗口当前音频管理限量缓存和待确认的核验结果。
            app.manage(store::extensive_listening::transcript::Access::default());
            // 2026-11-21：独立管理课程笔记文件访问。
            app.manage(store::notes::CourseNotes::default());
            // 2026-11-22：Prompt 文档的编辑和模型读取共享本机文件锁。
            app.manage(store::prompts::PromptDocuments::default());
            // 2026-12-03：统一管理发音评估中的并发请求和取消。
            app.manage(store::pronunciation::PronunciationAssessmentService::default());
            // 2026-12-10：桌面备份记录由用户选择的原生文件，避免大 JSON 经过渲染器来回传输。
            app.manage(store::backup::SelectedBackupFile::default());
            // 2026-12-08：注册口语评估状态，由口语页面触发后台启动。
            app.manage(store::speaking_pronunciation::SpeakingPronunciation::default());
            app.manage(ai_teacher::commands::Teacher::default());
            ai_teacher::commands::start_worker(app.handle().clone());
            // 2026-11-20：先调整高度和顶部位置再显示主窗口，检测失败时仍正常启动。
            if let Some(window) = app.get_webview_window("main") {
                if let Some(config) = app.config().app.windows.iter().find(|config| config.label == "main") {
                    let _ = fit_startup_height(&window, config);
                }
                window.show()?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            store::list_records,
            store::save_record,
            // 2026-12-10：把作文正式提交和草稿清理交给同一个桌面命令。
            store::commit_writing_submission,
            // 2026-12-20：写作和口语在发送前核对原版本，失败正文独立于成功报告。
            store::begin_report,
            store::save_writing_failure,
            store::delete_records,
            store::list_documents,
            store::put_document,
            // 2026-12-10：Task 1 批改保存时检查既有报告版本。
            store::save_writing_task1_analysis,
            // 2026-11-23：后台事务保存词表删除操作。
            store::remove_vocabulary_words,
            store::delete_document,
            store::export_workspace,
            // 2026-11-23：恢复统一使用后面的预览和确认接口。
            // 2026-11-19：提供恢复管理、数据检查与明确确认后的本机重置。
            store::workspace_info,
            store::reset_workspace,
            // 2026-12-19：读取持久代次、单独重试重置后的默认目录绑定。
            store::workspace_generation,
            store::retry_default_library,
            // 2026-11-21：设置页管理本机模型连接，密钥仅通过保存命令写入。
            store::ai_models::list_ai_models,
            store::ai_models::save_ai_model,
            store::ai_models::select_ai_model,
            store::ai_models::delete_ai_model,
            // 2026-11-21：注册模型热切换、连接测试与通用文本生成。
            store::ai_models::set_ai_model_variant,
            llm::test_ai_model,
            llm::generate_llm_text,
            // 2026-12-10：Task 1 V2 的图文批改入口。
            llm::writing_task1::grade_writing_task1,
            // 2026-12-08：对话、历史和备忘录追加共用桌面会话存储。
            assistant::list_assistant_sessions,
            assistant::list_assistant_turns,
            assistant::send_assistant_message,
            assistant::apply_assistant_append,
            // 2026-12-08：助手可在确认标题后直接创建并保存备忘录正文。
            assistant::create_assistant_note,
            // 2026-12-08：独立 AI 会话页面按文件夹整理历史。
            assistant::history::list_assistant_folders,
            assistant::history::manage_assistant_history,
            // 2026-11-21：口语问答独立保存，录音交给配置的语音转写服务。
            llm::asr::transcribe_speaking_audio,
            // 2026-12-03：发音模型配置、评估和练习存储独立于口语转写。
            store::pronunciation::pronunciation_settings,
            store::pronunciation::save_pronunciation_model,
            store::pronunciation::delete_pronunciation_model,
            store::pronunciation::select_pronunciation_model,
            store::pronunciation::test_pronunciation_model,
            store::pronunciation::save_pronunciation_attempt,
            store::pronunciation::read_pronunciation_audio,
            store::pronunciation::assess_pronunciation,
            store::pronunciation::cancel_pronunciation_assessment,
            store::speaking::save_speaking_session,
            // 2026-11-21：支持按需回放已经发送的作答录音。
            store::speaking::read_speaking_audio,
            // 2026-12-08：首次进入口语后，提前准备本机发音服务。
            store::speaking_pronunciation::prepare_speaking_pronunciation,
            // 2026-12-10：训练大厅和设置页可预先显示本机运行环境状态。
            store::speaking_pronunciation::pronunciada_runtime_available,
            // 2026-12-08：按已保存的口语录音执行本机发音评估。
            store::speaking_pronunciation::assess_speaking_reply,
            // 2026-11-23：注册单篇阅读恢复、中断和复习反馈命令。
            store::reading::open_reading_draft,
            store::reading::save_reading_draft,
            store::reading::apply_review_feedback,
            // 2026-11-19：读取用户选定的题库及其本地资产。
            store::bank::list_bank_folders,
            // 2026-12-10：恢复的历史题库可重新关联本机目录。
            store::bank::list_unbound_backup_banks,
            store::bank::reconnect_backup_bank,
            store::bank::scan_bank_folder,
            store::bank::read_bank_text,
            // 2026-12-17：写作题目讲解和范文分析写回已绑定题源。
            store::bank::save_writing_explanation,
            store::bank::read_bank_media,
            store::bank::open_bank_pdf,
            // 2026-11-23：系统设置管理每种资源的生效位置。
            store::resources::list_resource_directories,
            store::resources::choose_resource_directory,
            store::resources::reset_resource_directory,
            // 2026-12-11：前端按人物浏览本机泛听音视频和听力文本。
            store::extensive_listening::list_extensive_listening,
            // 2026-12-21：核验和协议校验均通过后才关联学习记录。
            store::extensive_listening::transcript::load_extensive_track,
            store::extensive_listening::transcript::release_extensive_track,
            store::extensive_listening::transcript::extensive_track_changed,
            store::extensive_listening::progress::open_extensive_progress,
            store::extensive_listening::progress::save_extensive_progress,
            store::extensive_listening::progress::extensive_preferences,
            // 2026-12-11：人物卡片可新建、隐藏或按确认删除本地素材。
            // store::extensive_listening::add_extensive_listening_person,
            // 2026-12-11：添加人物由素材目录自动发现，卡片管理只保留删除入口。
            store::extensive_listening::remove_extensive_listening_person,
            // 2026-12-20：恢复已有目录的卡片显示，不启用旧添加命令。
            store::extensive_listening::restore_extensive_listening_person,
            // 2026-11-21：课程笔记通过桌面命令读取和保存 Markdown。
            store::notes::list_course_notes,
            store::notes::read_course_note,
            store::notes::create_course_note,
            store::notes::save_course_note,
            store::notes::delete_course_note,
            store::notes::rename_course_note,
            // 2026-12-07：文档树拖拽由备忘录命令移动 Markdown 文件。
            store::notes::move_course_note,
            // 2026-12-07：注册备忘录一级文件夹管理命令。
            store::notes::create_course_note_folder,
            store::notes::rename_course_note_folder,
            store::notes::delete_course_note_folder,
            // 2026-11-22：Prompt 文档可在独立页面读取和保存。
            store::prompts::list_prompt_documents,
            store::prompts::read_prompt_document,
            store::prompts::save_prompt_document,
            ai_teacher::commands::teacher_prepare_analysis,
            ai_teacher::commands::teacher_start_analysis,
            ai_teacher::commands::teacher_get_job,
            ai_teacher::commands::teacher_cancel_job,
            ai_teacher::commands::teacher_list_reports,
            ai_teacher::commands::teacher_get_report,
            ai_teacher::commands::teacher_get_evidence,
            ai_teacher::commands::teacher_listening_status,
            ai_teacher::commands::teacher_open_listening_source,
            ai_teacher::commands::teacher_capture_listening_evidence,
            // 2026-12-20：按批读取已有听力报告，不触发分析。
            ai_teacher::commands::teacher_listening_overview,
            ai_teacher::commands::teacher_listening_reports,
            ai_teacher::commands::teacher_listening_states,
            ai_teacher::commands::teacher_listening_manifest,
            ai_teacher::commands::teacher_listening_clip,
            // 2026-11-19：注册备份恢复和本地诊断入口。
            store::backup::preview_workspace_restore,
            store::backup::apply_workspace_restore,
            // 2026-12-10：桌面文件和本机回退点在后端进行读取和恢复。
            store::backup::choose_workspace_backup_file,
            store::backup::preview_workspace_backup_location,
            store::backup::apply_workspace_backup_location,
            store::backup::export_workspace_backup_file,
            store::backup::list_workspace_backups,
            store::backup::create_workspace_backup,
            store::backup::read_workspace_backup,
            store::backup::delete_workspace_backup,
            store::diagnostics::record_diagnostic,
            store::diagnostics::diagnostic_report,
            store::diagnostics::configure_diagnostics,
            store::diagnostics::clear_diagnostics,
            // 2026-11-19：保留听力 Section 的续做和原子提交。
            store::listening::save_listening_draft,
            store::listening::commit_listening_section,
        ])
        // .run(tauri::generate_context!())
        // 2027-01-11：运行与发布校验共用同一份嵌入资源。
        .run(context)
        .expect("IETLS4PASS 无法启动");
}
