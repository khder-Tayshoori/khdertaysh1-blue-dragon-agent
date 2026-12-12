//! The packaged Android client talks to Studio in-process. No URL, external
//! command interpreter, browser transport or local HTTP listener is exported.
use super::*;
use std::ffi::{c_char, CString};
use std::path::PathBuf;
use std::sync::OnceLock;

struct Runtime {
    client: Arc<Client>,
    connections: Value,
}

static ENGINE: Mutex<Option<Runtime>> = Mutex::new(None);
static HOME: OnceLock<PathBuf> = OnceLock::new();

pub(crate) fn home() -> Option<PathBuf> {
    HOME.get().cloned()
}

pub(crate) fn connections() -> Result<Value> {
    let engine = ENGINE
        .lock()
        .map_err(|_| anyhow::anyhow!("Restart the app"))?;
    Ok(engine
        .as_ref()
        .context("Studio not open")?
        .connections
        .clone())
}

fn start_studio(data: Value) -> Result<Value> {
    let dir = PathBuf::from(
        data["directory"]
            .as_str()
            .context("Private storage missing")?,
    );
    let dir = dir.canonicalize()?;
    ensure!(dir.is_dir(), "Private storage unavailable");
    let home = dir.join("state");
    ensure!(
        HOME.get_or_init(|| home.clone()) == &home,
        "Unexpected data directory"
    );
    let project = data["project"].as_str().unwrap_or("MyProject");
    ensure!(
        (1..=40).contains(&project.len())
            && project
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'),
        "Use a short project name with letters, digits, - or _"
    );
    let root = dir.join("projects").join(project);
    std::fs::create_dir_all(&root)?;
    ensure!(root.canonicalize()? == root, "Invalid project directory");
    let provider = data["provider"].as_str().unwrap_or("offline");
    let (url, default) = match provider {
        "offline" => ("http://127.0.0.1:11434/v1", "local"),
        "kilo" => (crate::models::KILO_BASE, crate::models::KILO_MODEL),
        "openai" => ("https://api.openai.com/v1", ""),
        "openrouter" => ("https://openrouter.ai/api/v1", ""),
        _ => anyhow::bail!("Unsupported provider"),
    };
    let id = data["model"].as_str().unwrap_or("").trim();
    let id = if id.is_empty() { default } else { id };
    ensure!(
        !id.is_empty() && id.len() <= 160 && !id.chars().any(char::is_control),
        "Enter the model ID"
    );
    let mut settings = Settings::new(root, url.into(), id.into())?;
    if matches!(provider, "openai" | "openrouter") {
        let key = data["key"].as_str().unwrap_or("").trim();
        ensure!(!key.is_empty(), "Enter your provider key");
        settings.api_key = Some(key.into());
    }
    settings.stream = false;
    settings.free_rotation = false;
    settings.free_model_fallback = false;
    settings.project_memory = false;
    let mut guard = ENGINE
        .lock()
        .map_err(|_| anyhow::anyhow!("Restart the app"))?;
    if let Some(existing) = guard.as_ref() {
        let view = existing.client.view.lock().unwrap();
        ensure!(
            !view.busy && !view.personal_busy && Arc::strong_count(&existing.client) == 1,
            "Finish or deny the pending action first"
        );
    }
    let client = Arc::new(spawn(
        settings,
        false,
        None,
        false,
        true,
        provider == "offline",
    )?);
    let connections = data
        .get("connections")
        .cloned()
        .unwrap_or_else(|| json!({"key":"","configs":{}}));
    *guard = Some(Runtime {
        client,
        connections,
    });
    Ok(json!({"ready":true}))
}

fn mobile_request(data: Value) -> Result<Value> {
    let client = {
        let engine = ENGINE
            .lock()
            .map_err(|_| anyhow::anyhow!("Restart the app"))?;
        engine
            .as_ref()
            .context("Open a project first")?
            .client
            .clone()
    };
    let req: Request = serde_json::from_value(data)?;
    match req {
        Request::Open { .. } | Request::Sessions => anyhow::bail!("Choose a project on Home"),
        Request::Send { session, text } => {
            // Typed prompts, including slash-prefixed input, are text only.
            let offline = client.view.lock().unwrap().offline;
            ensure!(!offline, "Choose a model in settings");
            let answer = client.api(Request::Studio {
                session,
                op: "person_chat".into(),
                data: json!({"messages":[{"role":"user","content":text}]}),
            })?;
            let mut v = client.view.lock().unwrap();
            v.row("You", &text);
            v.row("Dragon", answer["text"].as_str().context("No reply")?);
            v.revision += 1;
            Ok(json!({"ok":true}))
        }
        Request::Studio { ref op, .. } => {
            ensure!(
                matches!(
                    op.as_str(),
                    "list"
                        | "read"
                        | "graph"
                        | "evidence"
                        | "history"
                        | "diff"
                        | "checkpoint"
                        | "save"
                        | "restore"
                        | "check_draft"
                        | "apply_set"
                        | "preview_set"
                        | "rollback_set"
                        | "change_history"
                        | "catalog"
                        | "skills"
                        | "guide"
                        | "install"
                        | "agenda"
                        | "update_agenda"
                        | "notes"
                        | "update_notes"
                        | "preferences"
                        | "update_preferences"
                        | "person_apps"
                        | "person_link"
                        | "person_status"
                        | "person_schema"
                        | "person_prepare"
                        | "person_confirm"
                        | "person_chat"
                        | "person_similar"
                ),
                "Unsupported mobile action"
            );
            client.api(req)
        }
        _ => client.api(req),
    }
}

// The companion JNI adapter owns the input for the duration of this call.
// The caller returns each result exactly once through dragon_mobile_free.
#[no_mangle]
unsafe extern "C" fn dragon_mobile_call(start: i32, bytes: *const u8, len: usize) -> *mut c_char {
    let result = std::panic::catch_unwind(|| -> Result<Value> {
        ensure!(!bytes.is_null() && len <= 1_500_000, "Message too large");
        let input = unsafe { std::slice::from_raw_parts(bytes, len) };
        let data = serde_json::from_slice(input)?;
        if start == 1 {
            start_studio(data)
        } else {
            mobile_request(data)
        }
    });
    let envelope = match result {
        Ok(Ok(value)) => json!({"value":value}),
        Ok(Err(err)) => json!({"error":err.to_string()}),
        Err(_) => json!({"error":"Restart Blue Dragon Mobile"}),
    };
    CString::new(envelope.to_string()).unwrap().into_raw()
}

#[no_mangle]
unsafe extern "C" fn dragon_mobile_free(value: *mut c_char) {
    if !value.is_null() {
        drop(unsafe { CString::from_raw(value) });
    }
}
