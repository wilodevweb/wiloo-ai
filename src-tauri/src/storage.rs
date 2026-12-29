use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub ollama_url: String,
    pub default_model: String,
    pub system_prompt: String,
    pub temperature: f32,
    pub top_p: f32,
    pub num_ctx: u32,
    pub auto_start_ollama: bool,
    pub idle_unload_minutes: u32,
    pub unload_on_exit: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            ollama_url: "http://127.0.0.1:11434".to_string(),
            default_model: String::new(),
            system_prompt: "Tu es Wiloo, un assistant IA local utile, précis et concis. Si on te demande qui tu es ou comment tu t'appelles, présente-toi simplement comme Wiloo. Ne te présente jamais comme Qwen ou un autre modèle. Réponds en français sauf si l'utilisateur écrit dans une autre langue.".to_string(),
            temperature: 0.7,
            top_p: 0.9,
            num_ctx: 4096,
            auto_start_ollama: true,
            idle_unload_minutes: 3,
            unload_on_exit: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageMetrics {
    pub eval_count: Option<u64>,
    pub eval_duration_ms: Option<f64>,
    pub tokens_per_sec: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub id: String,
    pub role: String,
    pub content: String,
    pub created_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metrics: Option<MessageMetrics>,
    #[serde(default)]
    pub stopped: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Conversation {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub title_manual: bool,
    pub model: String,
    #[serde(default)]
    pub system_prompt: String,
    pub created_at: u64,
    pub updated_at: u64,
    #[serde(default)]
    pub messages: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversationSummary {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub title_manual: bool,
    pub model: String,
    pub created_at: u64,
    pub updated_at: u64,
    pub message_count: usize,
}

impl From<&Conversation> for ConversationSummary {
    fn from(c: &Conversation) -> Self {
        Self {
            id: c.id.clone(),
            title: c.title.clone(),
            title_manual: c.title_manual,
            model: c.model.clone(),
            created_at: c.created_at,
            updated_at: c.updated_at,
            message_count: c.messages.len(),
        }
    }
}

pub struct Storage {
    data_dir: PathBuf,
    lock: Mutex<()>,
}

impl Storage {
    pub fn new(data_dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&data_dir)
            .map_err(|e| format!("Impossible de créer le dossier de données : {e}"))?;
        Ok(Self {
            data_dir,
            lock: Mutex::new(()),
        })
    }

    fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }

    fn conversations_path(&self) -> PathBuf {
        self.data_dir.join("conversations.json")
    }

    fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Impossible de créer le répertoire parent : {e}"))?;
        }
        let tmp_name = format!(
            ".{}.{}.tmp",
            path.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("data"),
            Uuid::new_v4()
        );
        let tmp_path = path.with_file_name(tmp_name);
        fs::write(&tmp_path, content)
            .map_err(|e| format!("Échec d'écriture temporaire : {e}"))?;
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        fs::rename(&tmp_path, path)
            .map_err(|e| format!("Échec de sauvegarde atomique : {e}"))?;
        Ok(())
    }

    pub fn load_settings(&self) -> Result<Settings, String> {
        let _guard = self.lock.lock().map_err(|_| "Verrou interne corrompu")?;
        let path = self.settings_path();
        if !path.exists() {
            return Ok(Settings::default());
        }
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Impossible de lire les paramètres : {e}"))?;
        serde_json::from_str(&raw).map_err(|e| format!("Paramètres invalides : {e}"))
    }

    pub fn save_settings(&self, mut settings: Settings) -> Result<Settings, String> {
        let _guard = self.lock.lock().map_err(|_| "Verrou interne corrompu")?;
        settings.ollama_url = normalize_ollama_url(&settings.ollama_url)?;
        settings.temperature = settings.temperature.clamp(0.0, 2.0);
        settings.top_p = settings.top_p.clamp(0.0, 1.0);
        settings.num_ctx = settings.num_ctx.clamp(512, 131_072);
        settings.idle_unload_minutes = settings.idle_unload_minutes.min(120);

        let json = serde_json::to_string_pretty(&settings)
            .map_err(|e| format!("Sérialisation des paramètres impossible : {e}"))?;
        Self::atomic_write(&self.settings_path(), &json)?;
        Ok(settings)
    }

    fn read_conversations_unlocked(&self) -> Result<Vec<Conversation>, String> {
        let path = self.conversations_path();
        if !path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Impossible de lire l'historique : {e}"))?;
        if raw.trim().is_empty() {
            return Ok(Vec::new());
        }
        let mut convs: Vec<Conversation> =
            serde_json::from_str(&raw).map_err(|e| format!("Historique invalide : {e}"))?;
        convs.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(convs)
    }

    fn write_conversations_unlocked(&self, convs: &[Conversation]) -> Result<(), String> {
        let json = serde_json::to_string_pretty(convs)
            .map_err(|e| format!("Sérialisation de l'historique impossible : {e}"))?;
        Self::atomic_write(&self.conversations_path(), &json)
    }

    pub fn list_conversations(&self) -> Result<Vec<ConversationSummary>, String> {
        let _guard = self.lock.lock().map_err(|_| "Verrou interne corrompu")?;
        let convs = self.read_conversations_unlocked()?;
        Ok(convs.iter().map(ConversationSummary::from).collect())
    }

    pub fn get_conversation(&self, id: &str) -> Result<Option<Conversation>, String> {
        let _guard = self.lock.lock().map_err(|_| "Verrou interne corrompu")?;
        let convs = self.read_conversations_unlocked()?;
        Ok(convs.into_iter().find(|c| c.id == id))
    }

    pub fn upsert_conversation(&self, mut conv: Conversation) -> Result<Conversation, String> {
        let _guard = self.lock.lock().map_err(|_| "Verrou interne corrompu")?;
        let mut convs = self.read_conversations_unlocked()?;
        if conv.id.trim().is_empty() {
            conv.id = Uuid::new_v4().to_string();
        }
        if conv.created_at == 0 {
            conv.created_at = now_ms();
        }
        conv.updated_at = now_ms();

        if let Some(pos) = convs.iter().position(|c| c.id == conv.id) {
            convs[pos] = conv.clone();
        } else {
            convs.push(conv.clone());
        }
        convs.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        self.write_conversations_unlocked(&convs)?;
        Ok(conv)
    }

    pub fn rename_conversation(&self, id: &str, title: &str) -> Result<ConversationSummary, String> {
        let _guard = self.lock.lock().map_err(|_| "Verrou interne corrompu")?;
        let clean = title.trim();
        if clean.is_empty() {
            return Err("Le titre ne peut pas être vide.".to_string());
        }
        let mut convs = self.read_conversations_unlocked()?;
        let conv = convs
            .iter_mut()
            .find(|c| c.id == id)
            .ok_or_else(|| "Conversation introuvable.".to_string())?;
        conv.title = clean.chars().take(120).collect();
        conv.title_manual = true;
        conv.updated_at = now_ms();
        let summary = ConversationSummary::from(&*conv);
        convs.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        self.write_conversations_unlocked(&convs)?;
        Ok(summary)
    }

    pub fn update_auto_title(
        &self,
        id: &str,
        title: &str,
    ) -> Result<Option<ConversationSummary>, String> {
        let _guard = self.lock.lock().map_err(|_| "Verrou interne corrompu")?;
        let clean = title.trim();
        if clean.is_empty() {
            return Ok(None);
        }
        let mut convs = self.read_conversations_unlocked()?;
        let Some(conv) = convs.iter_mut().find(|c| c.id == id) else {
            return Ok(None);
        };
        if conv.title_manual {
            return Ok(None);
        }
        conv.title = clean.chars().take(80).collect();
        let summary = ConversationSummary::from(&*conv);
        self.write_conversations_unlocked(&convs)?;
        Ok(Some(summary))
    }

    pub fn delete_conversation(&self, id: &str) -> Result<(), String> {
        let _guard = self.lock.lock().map_err(|_| "Verrou interne corrompu")?;
        let mut convs = self.read_conversations_unlocked()?;
        convs.retain(|c| c.id != id);
        self.write_conversations_unlocked(&convs)
    }

    pub fn create_conversation(
        &self,
        model: String,
        system_prompt: Option<String>,
    ) -> Result<Conversation, String> {
        let now = now_ms();
        let conv = Conversation {
            id: Uuid::new_v4().to_string(),
            title: "Nouvelle conversation".to_string(),
            title_manual: false,
            model,
            system_prompt: system_prompt.unwrap_or_default(),
            created_at: now,
            updated_at: now,
            messages: Vec::new(),
        };
        self.upsert_conversation(conv)
    }
}

pub fn normalize_ollama_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("L'URL Ollama ne peut pas être vide.".to_string());
    }
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("L'URL Ollama doit commencer par http:// ou https://".to_string());
    }
    Ok(trimmed.to_string())
}
