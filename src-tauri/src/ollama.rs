use crate::storage::{normalize_ollama_url, MessageMetrics};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

#[derive(Debug, Clone, Serialize)]
pub struct HealthStatus {
    pub online: bool,
    pub version: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelDetails {
    #[serde(default)]
    pub family: Option<String>,
    #[serde(default)]
    pub parameter_size: Option<String>,
    #[serde(default)]
    pub quantization_level: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    pub name: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub modified_at: Option<String>,
    #[serde(default)]
    pub details: Option<ModelDetails>,
}

#[derive(Debug, Deserialize)]
struct TagsResponse {
    #[serde(default)]
    models: Vec<ModelInfo>,
}

#[derive(Debug, Deserialize)]
struct VersionResponse {
    version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OllamaMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoadedModel {
    pub name: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub size_vram: u64,
    #[serde(default)]
    pub expires_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PsResponse {
    #[serde(default)]
    models: Vec<LoadedModel>,
}

#[derive(Debug, Serialize)]
struct GenerateControlRequest<'a> {
    model: &'a str,
    prompt: &'a str,
    stream: bool,
    keep_alive: serde_json::Value,
}

#[derive(Debug, Serialize)]
struct ChatOptions {
    temperature: f32,
    top_p: f32,
    num_ctx: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    num_predict: Option<u32>,
}

#[derive(Debug, Serialize)]
struct ChatRequest {
    model: String,
    messages: Vec<OllamaMessage>,
    stream: bool,
    options: ChatOptions,
    #[serde(skip_serializing_if = "Option::is_none")]
    keep_alive: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize)]
struct SimpleChatResponse {
    #[serde(default)]
    message: Option<ChatChunkMessage>,
}

#[derive(Debug, Deserialize)]
struct ChatChunkMessage {
    #[serde(default)]
    content: String,
}

#[derive(Debug, Deserialize)]
struct ChatChunk {
    #[serde(default)]
    message: Option<ChatChunkMessage>,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    eval_count: Option<u64>,
    #[serde(default)]
    eval_duration: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum StreamEventPayload {
    Token {
        request_id: String,
        conversation_id: String,
        content: String,
    },
    Done {
        request_id: String,
        conversation_id: String,
        stopped: bool,
        metrics: Option<MessageMetrics>,
    },
    Error {
        request_id: String,
        conversation_id: String,
        message: String,
    },
}

pub async fn check_health(client: &Client, base_url: &str) -> HealthStatus {
    let url = match normalize_ollama_url(base_url) {
        Ok(u) => format!("{u}/api/version"),
        Err(e) => {
            return HealthStatus {
                online: false,
                version: None,
                error: Some(e),
            }
        }
    };

    match client
        .get(&url)
        .timeout(Duration::from_secs(4))
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let version = resp.json::<VersionResponse>().await.ok().map(|v| v.version);
            HealthStatus {
                online: true,
                version,
                error: None,
            }
        }
        Ok(resp) => HealthStatus {
            online: false,
            version: None,
            error: Some(format!("Réponse HTTP {}", resp.status())),
        },
        Err(e) => HealthStatus {
            online: false,
            version: None,
            error: Some(friendly_reqwest_error(&e)),
        },
    }
}

pub async fn list_models(client: &Client, base_url: &str) -> Result<Vec<ModelInfo>, String> {
    let url = format!("{}/api/tags", normalize_ollama_url(base_url)?);
    let resp = client
        .get(&url)
        .timeout(Duration::from_secs(6))
        .send()
        .await
        .map_err(|e| friendly_reqwest_error(&e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Erreur Ollama ({status}) : {body}"));
    }

    let mut data: TagsResponse = resp
        .json()
        .await
        .map_err(|e| format!("Réponse JSON invalide d'Ollama : {e}"))?;
    data.models.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(data.models)
}

pub struct StreamChatParams {
    pub base_url: String,
    pub model: String,
    pub messages: Vec<OllamaMessage>,
    pub temperature: f32,
    pub top_p: f32,
    pub num_ctx: u32,
    pub idle_unload_minutes: u32,
    pub request_id: String,
    pub conversation_id: String,
}

pub fn keep_alive_json(idle_unload_minutes: u32) -> serde_json::Value {
    if idle_unload_minutes == 0 {
        serde_json::Value::String("5m".to_string())
    } else {
        serde_json::Value::String(format!("{idle_unload_minutes}m"))
    }
}

pub fn is_local_url(raw: &str) -> bool {
    let lower = raw.trim().to_lowercase();
    let rest = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
        .unwrap_or(&lower);
    let host = rest.split('/').next().unwrap_or("");
    let host = if let Some(after) = host.strip_prefix('[') {
        after.split(']').next().unwrap_or("")
    } else {
        host.split(':').next().unwrap_or("")
    };
    matches!(host, "localhost" | "127.0.0.1" | "::1" | "0.0.0.0")
}

pub async fn list_loaded_models(client: &Client, base_url: &str) -> Result<Vec<LoadedModel>, String> {
    let url = format!("{}/api/ps", normalize_ollama_url(base_url)?);
    let resp = client
        .get(&url)
        .timeout(Duration::from_secs(4))
        .send()
        .await
        .map_err(|e| friendly_reqwest_error(&e))?;

    if !resp.status().is_success() {
        return Err(format!("Erreur Ollama (HTTP {})", resp.status()));
    }

    let data: PsResponse = resp
        .json()
        .await
        .map_err(|e| format!("Réponse /api/ps invalide : {e}"))?;
    Ok(data.models)
}

pub async fn preload_model(
    client: &Client,
    base_url: &str,
    model: &str,
    idle_unload_minutes: u32,
) -> Result<(), String> {
    if model.trim().is_empty() {
        return Ok(());
    }
    let url = format!("{}/api/generate", normalize_ollama_url(base_url)?);
    let body = GenerateControlRequest {
        model,
        prompt: "",
        stream: false,
        keep_alive: keep_alive_json(idle_unload_minutes),
    };
    let resp = client
        .post(&url)
        .timeout(Duration::from_secs(60))
        .json(&body)
        .send()
        .await
        .map_err(|e| friendly_reqwest_error(&e))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(extract_ollama_error(&text)
            .unwrap_or_else(|| format!("Impossible de précharger {model} (HTTP {status})")));
    }
    Ok(())
}

pub async fn unload_model(client: &Client, base_url: &str, model: &str) -> Result<(), String> {
    let url = format!("{}/api/generate", normalize_ollama_url(base_url)?);
    let body = GenerateControlRequest {
        model,
        prompt: "",
        stream: false,
        keep_alive: serde_json::json!(0),
    };
    let resp = client
        .post(&url)
        .timeout(Duration::from_secs(10))
        .json(&body)
        .send()
        .await
        .map_err(|e| friendly_reqwest_error(&e))?;

    if !resp.status().is_success() {
        return Err(format!("Impossible de décharger {model} (HTTP {})", resp.status()));
    }
    Ok(())
}

pub async fn unload_all_models(client: &Client, base_url: &str) -> Result<Vec<String>, String> {
    let loaded = list_loaded_models(client, base_url).await?;
    let mut unloaded = Vec::new();
    for m in loaded {
        if unload_model(client, base_url, &m.name).await.is_ok() {
            unloaded.push(m.name);
        }
    }
    Ok(unloaded)
}

pub async fn generate_title(
    client: &Client,
    base_url: &str,
    model: &str,
    user_message: &str,
    assistant_message: &str,
    idle_unload_minutes: u32,
) -> Result<String, String> {
    let url = format!("{}/api/chat", normalize_ollama_url(base_url)?);
    let user_snippet: String = user_message.trim().chars().take(500).collect();
    let assistant_snippet: String = assistant_message.trim().chars().take(500).collect();

    let messages = vec![
        OllamaMessage {
            role: "system".to_string(),
            content: "Tu génères uniquement un titre très court (3 à 5 mots maximum) en français pour résumer une conversation. Pas de guillemets, pas de point final, pas de préfixe comme 'Titre:'. Réponds uniquement par le titre.".to_string(),
        },
        OllamaMessage {
            role: "user".to_string(),
            content: format!("Question : {user_snippet}\n\nRéponse : {assistant_snippet}\n\nTitre court :"),
        },
    ];

    let body = ChatRequest {
        model: model.to_string(),
        messages,
        stream: false,
        options: ChatOptions {
            temperature: 0.2,
            top_p: 0.85,
            num_ctx: 2048,
            num_predict: Some(28),
        },
        keep_alive: Some(keep_alive_json(idle_unload_minutes)),
    };

    let resp = client
        .post(&url)
        .timeout(Duration::from_secs(30))
        .json(&body)
        .send()
        .await
        .map_err(|e| friendly_reqwest_error(&e))?;

    if !resp.status().is_success() {
        return Err(format!("Erreur génération du titre (HTTP {})", resp.status()));
    }

    let parsed: SimpleChatResponse = resp
        .json()
        .await
        .map_err(|e| format!("Réponse de titre invalide : {e}"))?;

    let raw = parsed
        .message
        .map(|m| m.content)
        .unwrap_or_default();

    Ok(clean_generated_title(&raw))
}

fn clean_generated_title(raw: &str) -> String {
    // Retirer d'éventuels blocs <think>...</think>
    let mut s = raw.to_string();
    while let Some(start) = s.find("<think>") {
        if let Some(end_rel) = s[start..].find("</think>") {
            let end = start + end_rel + "</think>".len();
            s.replace_range(start..end, "");
        } else {
            s.truncate(start);
            break;
        }
    }

    let first_line = s
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");

    let mut clean = first_line
        .trim_matches(|c: char| matches!(c, '"' | '\'' | '«' | '»' | '`' | '*' | '_' | ' ' | '\t'))
        .to_string();

    for prefix in ["Titre :", "Titre:", "title:", "Title:"] {
        if let Some(rest) = clean.strip_prefix(prefix) {
            clean = rest.trim().to_string();
        }
    }

    clean = clean
        .trim_matches(|c: char| matches!(c, '"' | '\'' | '«' | '»' | '`' | '*' | '_'))
        .trim_end_matches(|c: char| matches!(c, '.' | ':' | ';' | '!' | '?' | ' '))
        .trim()
        .to_string();

    let capped: String = clean.chars().take(60).collect();
    capped.trim().to_string()
}

pub async fn stream_chat(
    app: AppHandle,
    client: Client,
    params: StreamChatParams,
    mut cancel_rx: oneshot::Receiver<()>,
) {
    let url = match normalize_ollama_url(&params.base_url) {
        Ok(u) => format!("{u}/api/chat"),
        Err(e) => {
            emit_error(&app, &params.request_id, &params.conversation_id, e);
            return;
        }
    };

    let body = ChatRequest {
        model: params.model,
        messages: params.messages,
        stream: true,
        options: ChatOptions {
            temperature: params.temperature,
            top_p: params.top_p,
            num_ctx: params.num_ctx,
            num_predict: None,
        },
        keep_alive: Some(keep_alive_json(params.idle_unload_minutes)),
    };

    let response = tokio::select! {
        _ = &mut cancel_rx => {
            emit_done(&app, &params.request_id, &params.conversation_id, true, None);
            return;
        }
        res = client.post(&url).json(&body).send() => match res {
            Ok(r) => r,
            Err(e) => {
                emit_error(&app, &params.request_id, &params.conversation_id, friendly_reqwest_error(&e));
                return;
            }
        }
    };

    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        let msg = extract_ollama_error(&text).unwrap_or_else(|| {
            if text.trim().is_empty() {
                format!("Erreur Ollama (HTTP {status})")
            } else {
                format!("Erreur Ollama (HTTP {status}) : {text}")
            }
        });
        emit_error(&app, &params.request_id, &params.conversation_id, msg);
        return;
    }

    let mut byte_stream = response.bytes_stream();
    let mut buffer: Vec<u8> = Vec::new();
    let mut final_metrics: Option<MessageMetrics> = None;

    loop {
        tokio::select! {
            _ = &mut cancel_rx => {
                emit_done(&app, &params.request_id, &params.conversation_id, true, final_metrics);
                return;
            }
            next = byte_stream.next() => {
                match next {
                    Some(Ok(chunk)) => {
                        buffer.extend_from_slice(&chunk);
                        while let Some(pos) = buffer.iter().position(|&b| b == b'\n') {
                            let line_bytes: Vec<u8> = buffer.drain(..=pos).collect();
                            let line = String::from_utf8_lossy(&line_bytes);
                            if !handle_line(&app, &params.request_id, &params.conversation_id, line.trim(), &mut final_metrics) {
                                return;
                            }
                        }
                    }
                    Some(Err(e)) => {
                        emit_error(&app, &params.request_id, &params.conversation_id, friendly_reqwest_error(&e));
                        return;
                    }
                    None => {
                        if !buffer.is_empty() {
                            let line = String::from_utf8_lossy(&buffer);
                            if !handle_line(&app, &params.request_id, &params.conversation_id, line.trim(), &mut final_metrics) {
                                return;
                            }
                        }
                        emit_done(&app, &params.request_id, &params.conversation_id, false, final_metrics);
                        return;
                    }
                }
            }
        }
    }
}

/// Retourne `false` si le flux a déjà émis un événement terminal (`Done` ou `Error`).
fn handle_line(
    app: &AppHandle,
    request_id: &str,
    conversation_id: &str,
    line: &str,
    final_metrics: &mut Option<MessageMetrics>,
) -> bool {
    if line.is_empty() {
        return true;
    }

    let chunk: ChatChunk = match serde_json::from_str(line) {
        Ok(c) => c,
        Err(_) => return true,
    };

    if let Some(err) = chunk.error {
        emit_error(app, request_id, conversation_id, err);
        return false;
    }

    if let Some(msg) = chunk.message {
        if !msg.content.is_empty() {
            let _ = app.emit(
                "chat-stream",
                StreamEventPayload::Token {
                    request_id: request_id.to_string(),
                    conversation_id: conversation_id.to_string(),
                    content: msg.content,
                },
            );
        }
    }

    if chunk.done {
        let eval_duration_ms = chunk.eval_duration.map(|ns| ns as f64 / 1_000_000.0);
        let tokens_per_sec = match (chunk.eval_count, chunk.eval_duration) {
            (Some(count), Some(ns)) if ns > 0 => Some(count as f64 / (ns as f64 / 1_000_000_000.0)),
            _ => None,
        };
        *final_metrics = Some(MessageMetrics {
            eval_count: chunk.eval_count,
            eval_duration_ms,
            tokens_per_sec,
        });
        emit_done(app, request_id, conversation_id, false, final_metrics.clone());
        return false;
    }

    true
}

fn emit_done(
    app: &AppHandle,
    request_id: &str,
    conversation_id: &str,
    stopped: bool,
    metrics: Option<MessageMetrics>,
) {
    let _ = app.emit(
        "chat-stream",
        StreamEventPayload::Done {
            request_id: request_id.to_string(),
            conversation_id: conversation_id.to_string(),
            stopped,
            metrics,
        },
    );
}

fn emit_error(app: &AppHandle, request_id: &str, conversation_id: &str, message: String) {
    let _ = app.emit(
        "chat-stream",
        StreamEventPayload::Error {
            request_id: request_id.to_string(),
            conversation_id: conversation_id.to_string(),
            message,
        },
    );
}

fn extract_ollama_error(body: &str) -> Option<String> {
    #[derive(Deserialize)]
    struct ErrBody {
        error: String,
    }
    serde_json::from_str::<ErrBody>(body).ok().map(|b| b.error)
}

fn friendly_reqwest_error(e: &reqwest::Error) -> String {
    if e.is_connect() {
        "Impossible de joindre Ollama. Vérifiez qu'Ollama est bien démarré (ollama serve).".to_string()
    } else if e.is_timeout() {
        "Délai d'attente dépassé lors de la communication avec Ollama.".to_string()
    } else {
        format!("Erreur réseau : {e}")
    }
}
