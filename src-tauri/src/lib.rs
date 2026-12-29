mod ollama;
mod storage;

use ollama::{HealthStatus, LoadedModel, ModelInfo, OllamaMessage, StreamChatParams};
use reqwest::Client;
use serde::Serialize;
use std::collections::HashMap;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use storage::{now_ms, Conversation, ConversationSummary, Settings, Storage};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WindowEvent};
use tokio::sync::{oneshot, Mutex};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LifecycleEventPayload {
    Preloading { model: String },
    Loaded { model: String },
    Unloaded { reason: String, models: Vec<String> },
    AutoStarted,
    TitleUpdated { conversation_id: String, title: String },
}

#[derive(Debug, Clone, Serialize)]
pub struct EnsureOllamaResult {
    pub online: bool,
    pub started_by_app: bool,
    pub version: Option<String>,
    pub error: Option<String>,
}

struct AppState {
    client: Client,
    storage: Storage,
    active_streams: Arc<Mutex<HashMap<String, oneshot::Sender<()>>>>,
    owned_ollama_child: Arc<StdMutex<Option<Child>>>,
    last_activity_ms: Arc<AtomicU64>,
    preloading_model: Arc<Mutex<Option<String>>>,
    shutdown_ran: Arc<AtomicBool>,
}

impl AppState {
    fn touch(&self) {
        self.last_activity_ms.store(now_ms(), Ordering::Relaxed);
    }
}

fn spawn_ollama_serve() -> Result<Child, String> {
    let mut cmd = Command::new("ollama");
    cmd.arg("serve")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.spawn()
        .map_err(|e| format!("Impossible de démarrer 'ollama serve' : {e}"))
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<Settings, String> {
    state.storage.load_settings()
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, settings: Settings) -> Result<Settings, String> {
    state.touch();
    state.storage.save_settings(settings)
}

#[tauri::command]
fn touch_activity(state: State<'_, AppState>) {
    state.touch();
}

#[tauri::command]
async fn ensure_ollama_started(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<EnsureOllamaResult, String> {
    let settings = state.storage.load_settings()?;
    let url = settings.ollama_url.clone();

    let initial = ollama::check_health(&state.client, &url).await;
    if initial.online {
        return Ok(EnsureOllamaResult {
            online: true,
            started_by_app: false,
            version: initial.version,
            error: None,
        });
    }

    if !settings.auto_start_ollama || !ollama::is_local_url(&url) {
        return Ok(EnsureOllamaResult {
            online: false,
            started_by_app: false,
            version: None,
            error: initial.error,
        });
    }

    // Ne pas relancer si nous possédons déjà un processus vivant
    let need_spawn = {
        let mut guard = state
            .owned_ollama_child
            .lock()
            .map_err(|_| "Verrou interne corrompu")?;
        match guard.as_mut() {
            Some(child) => match child.try_wait() {
                Ok(None) => false,
                _ => {
                    *guard = None;
                    true
                }
            },
            None => true,
        }
    };

    if need_spawn {
        match spawn_ollama_serve() {
            Ok(child) => {
                if let Ok(mut guard) = state.owned_ollama_child.lock() {
                    *guard = Some(child);
                }
            }
            Err(err) => {
                return Ok(EnsureOllamaResult {
                    online: false,
                    started_by_app: false,
                    version: None,
                    error: Some(err),
                });
            }
        }
    }

    // Attendre jusqu'à ~8 s que le serveur réponde
    for _ in 0..27 {
        tokio::time::sleep(Duration::from_millis(300)).await;
        let check = ollama::check_health(&state.client, &url).await;
        if check.online {
            let _ = app.emit("ollama-lifecycle", LifecycleEventPayload::AutoStarted);
            return Ok(EnsureOllamaResult {
                online: true,
                started_by_app: true,
                version: check.version,
                error: None,
            });
        }
    }

    Ok(EnsureOllamaResult {
        online: false,
        started_by_app: true,
        version: None,
        error: Some("Ollama a été lancé mais ne répond pas encore.".to_string()),
    })
}

#[tauri::command]
async fn check_ollama(
    state: State<'_, AppState>,
    base_url: Option<String>,
) -> Result<HealthStatus, String> {
    let url = match base_url {
        Some(u) if !u.trim().is_empty() => u,
        _ => state.storage.load_settings()?.ollama_url,
    };
    Ok(ollama::check_health(&state.client, &url).await)
}

#[tauri::command]
async fn list_models(
    state: State<'_, AppState>,
    base_url: Option<String>,
) -> Result<Vec<ModelInfo>, String> {
    let url = match base_url {
        Some(u) if !u.trim().is_empty() => u,
        _ => state.storage.load_settings()?.ollama_url,
    };
    ollama::list_models(&state.client, &url).await
}

#[tauri::command]
async fn get_loaded_models(state: State<'_, AppState>) -> Result<Vec<LoadedModel>, String> {
    let url = state.storage.load_settings()?.ollama_url;
    ollama::list_loaded_models(&state.client, &url).await
}

#[tauri::command]
async fn preload_model(
    app: AppHandle,
    state: State<'_, AppState>,
    model: String,
) -> Result<bool, String> {
    let model = model.trim().to_string();
    if model.is_empty() {
        return Ok(false);
    }
    state.touch();

    let settings = state.storage.load_settings()?;

    // Déjà en train de précharger ce même modèle ?
    {
        let mut p = state.preloading_model.lock().await;
        if p.as_deref() == Some(model.as_str()) {
            return Ok(false);
        }
        *p = Some(model.clone());
    }

    // Déjà chargé en RAM ?
    if let Ok(loaded) = ollama::list_loaded_models(&state.client, &settings.ollama_url).await {
        if loaded.iter().any(|m| m.name == model) {
            let mut p = state.preloading_model.lock().await;
            *p = None;
            return Ok(false);
        }
    }

    let _ = app.emit(
        "ollama-lifecycle",
        LifecycleEventPayload::Preloading {
            model: model.clone(),
        },
    );

    let res = ollama::preload_model(
        &state.client,
        &settings.ollama_url,
        &model,
        settings.idle_unload_minutes,
    )
    .await;

    {
        let mut p = state.preloading_model.lock().await;
        *p = None;
    }

    match res {
        Ok(()) => {
            state.touch();
            let _ = app.emit("ollama-lifecycle", LifecycleEventPayload::Loaded { model });
            Ok(true)
        }
        Err(e) => Err(e),
    }
}

#[tauri::command]
async fn unload_all_models(app: AppHandle, state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let url = state.storage.load_settings()?.ollama_url;
    let unloaded = ollama::unload_all_models(&state.client, &url).await?;
    let _ = app.emit(
        "ollama-lifecycle",
        LifecycleEventPayload::Unloaded {
            reason: "manual".to_string(),
            models: unloaded.clone(),
        },
    );
    Ok(unloaded)
}

#[tauri::command]
async fn generate_conversation_title(
    app: AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
    model: String,
    user_message: String,
    assistant_message: String,
) -> Result<Option<String>, String> {
    if conversation_id.trim().is_empty() || model.trim().is_empty() {
        return Ok(None);
    }
    state.touch();

    let settings = state.storage.load_settings()?;
    let generated = ollama::generate_title(
        &state.client,
        &settings.ollama_url,
        &model,
        &user_message,
        &assistant_message,
        settings.idle_unload_minutes,
    )
    .await?;

    state.touch();

    if generated.is_empty() {
        return Ok(None);
    }

    let updated = state
        .storage
        .update_auto_title(&conversation_id, &generated)?;
    if let Some(summary) = updated {
        let _ = app.emit(
            "ollama-lifecycle",
            LifecycleEventPayload::TitleUpdated {
                conversation_id,
                title: summary.title.clone(),
            },
        );
        return Ok(Some(summary.title));
    }

    Ok(None)
}

#[tauri::command]
fn list_conversations(state: State<'_, AppState>) -> Result<Vec<ConversationSummary>, String> {
    state.storage.list_conversations()
}

#[tauri::command]
fn get_conversation(state: State<'_, AppState>, id: String) -> Result<Option<Conversation>, String> {
    state.storage.get_conversation(&id)
}

#[tauri::command]
fn create_conversation(
    state: State<'_, AppState>,
    model: String,
    system_prompt: Option<String>,
) -> Result<Conversation, String> {
    state.storage.create_conversation(model, system_prompt)
}

#[tauri::command]
fn save_conversation(
    state: State<'_, AppState>,
    conversation: Conversation,
) -> Result<Conversation, String> {
    state.storage.upsert_conversation(conversation)
}

#[tauri::command]
fn rename_conversation(
    state: State<'_, AppState>,
    id: String,
    title: String,
) -> Result<ConversationSummary, String> {
    state.storage.rename_conversation(&id, &title)
}

#[tauri::command]
fn delete_conversation(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.storage.delete_conversation(&id)
}

#[tauri::command]
async fn start_chat_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
    conversation_id: String,
    model: String,
    messages: Vec<OllamaMessage>,
    system_prompt: Option<String>,
) -> Result<(), String> {
    if model.trim().is_empty() {
        return Err("Veuillez sélectionner un modèle Ollama.".to_string());
    }

    state.touch();
    let settings = state.storage.load_settings()?;
    let mut final_messages = Vec::with_capacity(messages.len() + 1);

    let effective_system = system_prompt
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| settings.system_prompt.clone());

    if !effective_system.trim().is_empty() {
        final_messages.push(OllamaMessage {
            role: "system".to_string(),
            content: effective_system,
        });
    }

    for msg in messages {
        if matches!(msg.role.as_str(), "user" | "assistant" | "system") {
            final_messages.push(msg);
        }
    }

    let (cancel_tx, cancel_rx) = oneshot::channel();
    {
        let mut streams = state.active_streams.lock().await;
        streams.insert(request_id.clone(), cancel_tx);
    }

    let client = state.client.clone();
    let active_streams = Arc::clone(&state.active_streams);
    let last_activity_ms = Arc::clone(&state.last_activity_ms);
    let req_id_cleanup = request_id.clone();

    let params = StreamChatParams {
        base_url: settings.ollama_url,
        model,
        messages: final_messages,
        temperature: settings.temperature,
        top_p: settings.top_p,
        num_ctx: settings.num_ctx,
        idle_unload_minutes: settings.idle_unload_minutes,
        request_id,
        conversation_id,
    };

    tokio::spawn(async move {
        ollama::stream_chat(app, client, params, cancel_rx).await;
        last_activity_ms.store(now_ms(), Ordering::Relaxed);
        let mut streams = active_streams.lock().await;
        streams.remove(&req_id_cleanup);
    });

    Ok(())
}

#[tauri::command]
async fn stop_generation(state: State<'_, AppState>, request_id: String) -> Result<bool, String> {
    state.touch();
    let tx = {
        let mut streams = state.active_streams.lock().await;
        streams.remove(&request_id)
    };
    if let Some(cancel) = tx {
        let _ = cancel.send(());
        Ok(true)
    } else {
        Ok(false)
    }
}

fn spawn_idle_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(15));
        interval.tick().await; // ignorer le premier tick immédiat
        loop {
            interval.tick().await;
            let state = app.state::<AppState>();

            let Ok(settings) = state.storage.load_settings() else {
                continue;
            };
            if settings.idle_unload_minutes == 0 {
                continue;
            }

            // Ne jamais décharger pendant une génération ou un préchargement
            let busy = !state.active_streams.lock().await.is_empty()
                || state.preloading_model.lock().await.is_some();
            if busy {
                state.touch();
                continue;
            }

            let elapsed_ms = now_ms().saturating_sub(state.last_activity_ms.load(Ordering::Relaxed));
            let threshold_ms = settings.idle_unload_minutes as u64 * 60_000;
            if elapsed_ms < threshold_ms {
                continue;
            }

            // Vérifier si un modèle est réellement chargé en mémoire
            if let Ok(loaded) = ollama::list_loaded_models(&state.client, &settings.ollama_url).await {
                if loaded.is_empty() {
                    continue;
                }
                if let Ok(unloaded) = ollama::unload_all_models(&state.client, &settings.ollama_url).await {
                    if !unloaded.is_empty() {
                        let _ = app.emit(
                            "ollama-lifecycle",
                            LifecycleEventPayload::Unloaded {
                                reason: "idle".to_string(),
                                models: unloaded,
                            },
                        );
                    }
                }
            }
        }
    });
}

fn perform_shutdown_cleanup(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.shutdown_ran.swap(true, Ordering::SeqCst) {
        return;
    }

    if let Ok(settings) = state.storage.load_settings() {
        if settings.unload_on_exit {
            let client = state.client.clone();
            let url = settings.ollama_url.clone();
            let _ = tauri::async_runtime::block_on(async move {
                let _ = tokio::time::timeout(
                    Duration::from_millis(2500),
                    ollama::unload_all_models(&client, &url),
                )
                .await;
            });
        }
    }

    // Ne stopper 'ollama serve' QUE si c'est notre app qui l'a lancé
    let owned_child = {
        let mut child_opt = None;
        if let Ok(mut guard) = state.owned_ollama_child.lock() {
            child_opt = guard.take();
        }
        child_opt
    };
    if let Some(mut child) = owned_child {
        let _ = child.kill();
        let _ = child.wait();
    }
}

fn position_side_window(window: &tauri::WebviewWindow) {
    let target_w: u32 = 530;
    let target_h: u32 = 840;

    let Ok(Some(monitor)) = window.primary_monitor() else {
        let _ = window.set_size(PhysicalSize::new(target_w, target_h));
        return;
    };

    let scale = monitor.scale_factor();
    let work = monitor.work_area();
    let margin = (12.0 * scale).round() as i32;

    let max_w = (work.size.width as i32 - margin * 2).max((320.0 * scale).round() as i32) as u32;
    let max_h = (work.size.height as i32 - margin * 2).max((380.0 * scale).round() as i32) as u32;

    let win_w = target_w.min(max_w);
    let win_h = target_h.min(max_h);

    let x = work.position.x + work.size.width as i32 - win_w as i32 - margin;
    let y = work.position.y + ((work.size.height as i32 - win_h as i32) / 2).max(margin);

    let _ = window.set_size(PhysicalSize::new(win_w, win_h));
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Impossible de résoudre app_data_dir : {e}"))?;
            let storage = Storage::new(data_dir)?;
            let client = Client::builder()
                .user_agent("ollama-chat-tauri/0.1.0")
                .build()?;

            app.manage(AppState {
                client,
                storage,
                active_streams: Arc::new(Mutex::new(HashMap::new())),
                owned_ollama_child: Arc::new(StdMutex::new(None)),
                last_activity_ms: Arc::new(AtomicU64::new(now_ms())),
                preloading_model: Arc::new(Mutex::new(None)),
                shutdown_ran: Arc::new(AtomicBool::new(false)),
            });

            if let Some(window) = app.get_webview_window("main") {
                position_side_window(&window);
                let _ = window.show();
            }

            spawn_idle_watcher(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { .. } = event {
                perform_shutdown_cleanup(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            touch_activity,
            ensure_ollama_started,
            check_ollama,
            list_models,
            get_loaded_models,
            preload_model,
            unload_all_models,
            generate_conversation_title,
            list_conversations,
            get_conversation,
            create_conversation,
            save_conversation,
            rename_conversation,
            delete_conversation,
            start_chat_stream,
            stop_generation,
        ])
        .build(tauri::generate_context!())
        .expect("Erreur lors de la construction de Ollama Chat")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                perform_shutdown_cleanup(app_handle);
            }
        });
}
