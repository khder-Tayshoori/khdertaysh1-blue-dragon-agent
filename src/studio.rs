//! Private per-workspace notes and immutable text checkpoints. No project scripts.
mod workbench;
use crate::intelligence::code::hash;
use crate::tools::ToolBox;
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use similar::TextDiff;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

const KEEP: usize = 64;

pub fn command(line: &str) -> bool {
    matches!(line, "/history" | "/undo")
        || [
            "/checkpoint ",
            "/diff ",
            "/restore ",
            "/undo ",
            "/skills install ",
        ]
        .iter()
        .any(|prefix| line.starts_with(prefix))
}

pub fn directory(sessions: &Path, root: &Path) -> Result<PathBuf> {
    let home = sessions.parent().context("Missing app home")?;
    let key = hash(root.as_os_str().as_encoded_bytes());
    Ok(home.join("studio").join(key))
}

fn write(dir: &Path, name: &str, data: &Value) -> Result<()> {
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut file, data)?;
    file.as_file().sync_all()?;
    file.persist(dir.join(name))?;
    Ok(())
}

fn read(path: &Path) -> Result<Value> {
    let m = fs::symlink_metadata(path)?;
    ensure!(m.is_file() && m.len() <= 900_000, "Invalid Studio record");
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

fn ids(dir: &Path) -> Result<Vec<String>> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut names = Vec::new();
    for item in fs::read_dir(dir)? {
        let item = item?;
        let name = item.file_name().to_string_lossy().into_owned();
        if valid(&name) && item.file_type()?.is_file() {
            names.push(name);
        }
    }
    names.sort_unstable_by(|a, b| b.cmp(a));
    Ok(names)
}

fn valid(id: &str) -> bool {
    id.len() == 24 && id.bytes().all(|c| c.is_ascii_hexdigit())
}

fn version(dir: &Path, id: &str) -> Result<Value> {
    ensure!(valid(id), "Invalid checkpoint ID");
    let v = read(&dir.join(id))?;
    ensure!(
        v["id"] == id && v["sha256"] == hash(field(&v, "content")?.as_bytes()),
        "Checkpoint damaged"
    );
    Ok(v)
}

pub fn capture(dir: &Path, path: &str, text: &str, reason: &str) -> Result<Value> {
    ensure!(text.len() <= 131_072, "Checkpoint exceeds 128 KiB");
    fs::create_dir_all(dir)?;
    let _lock = crate::session::lock(dir, "journal")?;
    let now = chrono::Utc::now();
    let mut salt = [0; 4];
    getrandom::fill(&mut salt).map_err(|e| anyhow::anyhow!("{e}"))?;
    let id = format!(
        "{:016x}{:08x}",
        now.timestamp_micros(),
        u32::from_le_bytes(salt)
    );
    let mut item = json!({"id":id,"at":now,"path":path,"reason":reason,
        "sha256":hash(text.as_bytes()),"content":text});
    write(dir, &id, &item)?;
    for name in ids(dir)?.into_iter().skip(KEEP) {
        fs::remove_file(dir.join(name))?;
    }
    item.as_object_mut().unwrap().remove("content");
    Ok(item)
}

fn notes(dir: &Path) -> Result<Value> {
    let path = dir.join("notes.json");
    if !path.try_exists()? {
        return Ok(json!({"revision":0,"text":""}));
    }
    read(&path)
}

fn field<'a>(data: &'a Value, key: &str) -> Result<&'a str> {
    data[key].as_str().with_context(|| format!("Missing {key}"))
}

pub fn request(
    tools: &ToolBox,
    sessions: &Path,
    op: &str,
    data: &Value,
    writable: bool,
) -> Result<Value> {
    let dir = directory(sessions, tools.workspace_root())?;
    let path = || field(data, "path");
    match op {
        "list" => tools.list_files(data["path"].as_str().unwrap_or(".")),
        "read" => tools.read_file(path()?),
        "notes" => notes(&dir),
        "preferences" | "update_preferences" => {
            let home = sessions.parent().context("Missing home")?;
            let path = home.join(".env.blue-dragon-preferences");
            let _lock = crate::session::lock(home, "preferences")?;
            let old = if path.try_exists()? {
                read(&path)?
            } else {
                json!({"revision":0,"text":""})
            };
            if op == "preferences" {
                return Ok(old);
            }
            ensure!(writable, "Read-only session");
            let text = field(data, "text")?;
            ensure!(text.len() <= 8192, "Keep personal notes under 8 KiB");
            ensure!(old["revision"] == data["revision"], "Refresh notes first");
            let revision = old["revision"].as_u64().context("Invalid revision")? + 1;
            let value = json!({"revision":revision,"text":text});
            write(home, ".env.blue-dragon-preferences", &value)?;
            Ok(value)
        }
        "check_draft" => workbench::inspect(tools, data),
        "agenda" => workbench::agenda(&dir, None),
        "update_agenda" => {
            ensure!(writable, "Read-only session");
            workbench::agenda(&dir, Some(data))
        }
        "preview_set" | "change_history" => workbench::changes(tools, &dir, op, data),
        "apply_set" | "rollback_set" => {
            ensure!(writable, "Read-only session");
            workbench::changes(tools, &dir, op, data)
        }
        "update_notes" => {
            ensure!(writable, "Read-only session");
            let text = field(data, "text")?;
            ensure!(text.len() <= 32_768, "Notes exceed 32 KiB");
            fs::create_dir_all(&dir)?;
            let _lock = crate::session::lock(&dir, "journal")?;
            let current = notes(&dir)?;
            ensure!(
                current["revision"] == data["revision"],
                "Reload notes first"
            );
            let revision = current["revision"].as_u64().context("Invalid notes")? + 1;
            let value = json!({"revision":revision,"text":text});
            write(&dir, "notes.json", &value)?;
            Ok(value)
        }
        "history" => {
            let mut entries = Vec::new();
            for id in ids(&dir)?.into_iter().take(KEEP) {
                let mut v = version(&dir, &id)?;
                v.as_object_mut().unwrap().remove("content");
                entries.push(v);
            }
            Ok(json!(entries))
        }
        "checkpoint" => {
            ensure!(writable, "Read-only session");
            let f = tools.read_file(path()?)?;
            capture(&dir, field(&f, "path")?, field(&f, "content")?, "manual")
        }
        "version" => version(&dir, field(data, "id")?),
        "diff" => {
            let a = version(&dir, field(data, "id")?)?;
            let path = field(&a, "path")?;
            let b = match data["to"].as_str() {
                Some(id) => version(&dir, id)?,
                None => tools.read_file(path)?,
            };
            ensure!(b["path"] == path, "Choose versions of the same file");
            let patch = TextDiff::from_lines(field(&a, "content")?, field(&b, "content")?)
                .unified_diff()
                .header(&format!("a/{path}"), &format!("b/{path}"))
                .to_string();
            Ok(json!({"path":path,"patch":patch}))
        }
        "save" | "restore" => {
            ensure!(writable, "Read-only session");
            let item = if op == "restore" {
                version(&dir, field(data, "id")?)?
            } else {
                data.clone()
            };
            let path = field(&item, "path")?;
            let file = tools.read_file(path)?;
            ensure!(
                file["sha256"] == data["expected"],
                "File changed. Reload first"
            );
            tools.write_file_checked(
                path,
                field(&item, "content")?,
                Some(field(&file, "content")?),
            )
        }
        "skills" => crate::skills::list(sessions),
        "guide" => Ok(json!({"text":crate::skills::load(sessions,field(data,"name")?)?})),
        "install" => {
            ensure!(writable, "Read-only session");
            crate::skills::install(sessions, field(data, "name")?)
        }
        _ => anyhow::bail!("Unknown Studio operation"),
    }
}

/// Rank a small, explicitly selected corpus without persisting the vectors.
pub(crate) fn similar(data: &Value) -> Result<Value> {
    let model = field(data, "model")?;
    let input: Vec<String> = serde_json::from_value(data["input"].clone())?;
    ensure!(
        !model.is_empty() && model.len() <= 160 && !model.to_lowercase().contains("cloud"),
        "Choose a local embedding model"
    );
    ensure!(
        (2..=33).contains(&input.len())
            && input
                .iter()
                .all(|s| !s.trim().is_empty() && s.len() <= 6000)
            && input.iter().map(String::len).sum::<usize>() <= 64000,
        "Select a question and up to 32 excerpts within 64 KB"
    );
    let response = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(90))
        .build()?
        .post("http://127.0.0.1:11434/api/embed")
        .json(&json!({"model":model,"input":input,"truncate":false}))
        .send()
        .context("Start local Ollama and install the embedding model")?;
    ensure!(response.status().is_success(), "Local embedding failed");
    let mut bytes = Vec::new();
    response.take(8_000_001).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 8_000_000, "Embedding response too large");
    #[derive(serde::Deserialize)]
    struct Reply {
        embeddings: Vec<Vec<f64>>,
    }
    let mut rows = serde_json::from_slice::<Reply>(&bytes)?.embeddings;
    ensure!(rows.len() == input.len(), "Missing embedding");
    let width = rows[0].len();
    for row in &mut rows {
        let norm = row.iter().map(|x| x * x).sum::<f64>().sqrt();
        ensure!(
            row.len() == width && norm.is_finite() && norm > 0.0,
            "Invalid embedding"
        );
        for x in row {
            *x /= norm;
        }
    }
    let scores: Vec<f64> = rows[1..]
        .iter()
        .map(|v| v.iter().zip(&rows[0]).map(|(x, y)| x * y).sum())
        .collect();
    Ok(json!({"scores":scores}))
}

// The offline path never uses the general provider, tool loop, proxies or redirects.
pub fn local(model: &str, prompt: &str, pictures: &[String]) -> Result<Value> {
    use base64::Engine;
    ensure!(
        !prompt.trim().is_empty() && prompt.len() <= 32768 && pictures.len() <= 2,
        "Enter a prompt up to 32 KiB with at most two images"
    );
    ensure!(
        !model.is_empty() && model.len() <= 160 && !model.to_lowercase().contains("cloud"),
        "Choose an installed local model"
    );
    for image in pictures {
        let raw = base64::engine::general_purpose::STANDARD.decode(image)?;
        ensure!(
            raw.len() <= 512_000 && raw.starts_with(&[255, 216, 255]),
            "Use a JPEG up to 512 KB"
        );
    }
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(120))
        .build()?;
    let response = client
        .post("http://127.0.0.1:11434/api/generate")
        .json(&json!({"model":model,"prompt":prompt,"stream":false,"images":pictures}))
        .send()
        .context("Local Ollama is unavailable. Start it and install the selected model.")?;
    ensure!(response.status().is_success(), "Local model request failed");
    let mut bytes = Vec::new();
    response.take(524_289).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= 524_288, "Local response too long");
    let r: Value = serde_json::from_slice(&bytes)?;
    ensure!(r["done"] == true, "Incomplete local response");
    let n = r["eval_count"].as_f64().unwrap_or_default();
    let ns = r["eval_duration"].as_f64().unwrap_or_default();
    Ok(
        json!({"text":field(&r,"response")?,"input":r["prompt_eval_count"],
        "output":r["eval_count"],"tokens_per_second":(ns>0.0).then(||n*1e9/ns)}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::ApprovalMode;
    #[test]
    fn scoped_notes_history_and_stale_writes() {
        let home = tempfile::tempdir().unwrap();
        let sessions = home.path().join("sessions");
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let tools = ToolBox::new(a.path().into(), ApprovalMode::ReadOnly);
        let other = ToolBox::new(b.path().into(), ApprovalMode::ReadOnly);
        let req = |name, data: Value| request(&tools, &sessions, name, &data, true);
        let edit = json!({"revision":0,"text":"قرار"});
        assert!(request(&tools, &sessions, "update_notes", &edit, false).is_err());
        req("update_notes", edit.clone()).unwrap();
        assert!(req("update_notes", edit).is_err());
        let empty = request(&other, &sessions, "notes", &Value::Null, false).unwrap();
        assert_eq!(empty["text"], "");
        let path = a.path().join("file.txt");
        fs::write(&path, "a\n").unwrap();
        let v = req("checkpoint", json!({"path":"file.txt"})).unwrap();
        fs::write(&path, "b\n").unwrap();
        let args = json!({"id":v["id"],"expected":v["sha256"]});
        let diff = req("diff", args.clone()).unwrap();
        assert!(diff["patch"].as_str().unwrap().contains("+b"));
        assert!(req("restore", args).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "b\n");
        assert!(req("version", json!({"id":"../file.txt"})).is_err());
        assert!(req("read", json!({"path":".env"})).is_err());
    }
}
