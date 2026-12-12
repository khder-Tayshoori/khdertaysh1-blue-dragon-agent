//! Human-reviewed change sets and a separate workspace agenda.
use super::{field, hash, read, write};
use crate::{edit_proposals as edits, tools::ToolBox};
use anyhow::{ensure, Context, Result};
use chrono::{NaiveDate, NaiveTime};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

pub(super) fn inspect(tools: &ToolBox, data: &Value) -> Result<Value> {
    let path = field(data, "path")?;
    let content = field(data, "content")?;
    ensure!(content.len() <= 131_072, "Draft exceeds 128 KiB");
    let base = if data["expected_sha256"] == "absent" {
        None
    } else {
        let file = tools.read_file(path)?;
        ensure!(
            file["sha256"] == data["expected_sha256"],
            "File changed on disk. Reopen before checking"
        );
        Some(file)
    };
    let old = base.as_ref().and_then(|f| f["content"].as_str());
    crate::intelligence::code::draft_review(path, old, content)
}

fn fingerprint(proposal: &Value) -> Result<String> {
    let mut files = proposal["files"].clone();
    for item in files.as_array_mut().context("Missing change list")? {
        item.as_object_mut()
            .context("Invalid change")?
            .remove("before_content");
    }
    Ok(hash(&serde_json::to_vec(&files)?))
}

fn verify(id: &str, proposal: &Value) -> Result<()> {
    ensure!(
        id.len() == 88 && id.bytes().all(|b| b.is_ascii_hexdigit()),
        "Invalid change set ID"
    );
    ensure!(
        &id[24..] == fingerprint(proposal)?.as_str(),
        "Proposal differs from preview"
    );
    Ok(())
}

fn history(dir: &Path, tools: &ToolBox) -> Result<Value> {
    let mut entries = Vec::new();
    if !dir.try_exists()? {
        return Ok(json!([]));
    }
    for item in fs::read_dir(dir)? {
        let item = item?;
        let path = item.path();
        if item.file_type()?.is_file() && path.extension().is_some_and(|s| s == "journal") {
            entries.push((item.metadata()?.modified()?, path));
        }
    }
    entries.sort_unstable_by(|a, b| b.cmp(a));
    let mut rows = Vec::new();
    for (time, path) in entries.into_iter().take(64) {
        let record = read(&path).context("Unreadable change journal. Inspect before retrying")?;
        let id = field(&record, "identity")?;
        verify(id, &record)?;
        ensure!(
            path == edits::journal_path(dir, id)
                && record["workspace"] == json!(tools.workspace_root()),
            "Mismatched change journal"
        );
        let paths: Vec<_> = record["files"]
            .as_array()
            .context("Missing changes")?
            .iter()
            .map(|f| &f["path"])
            .collect();
        let at = chrono::DateTime::<chrono::Utc>::from(time);
        rows.push(json!({"id":id,"state":record["state"],"paths":paths,"at":at}));
    }
    Ok(json!(rows))
}

pub(super) fn changes(tools: &ToolBox, dir: &Path, op: &str, data: &Value) -> Result<Value> {
    let dir = dir.join("changes");
    if op == "change_history" {
        return history(&dir, tools);
    }
    if op == "rollback_set" {
        let id = field(data, "id")?;
        let record = read(&edits::journal_path(&dir, id))?;
        verify(id, &record)?;
        return edits::parent_action(tools, &dir, id, &record, "rollback_edits");
    }
    let proposal = edits::propose(tools, data, |path| path.starts_with(tools.workspace_root()))?;
    if op == "preview_set" {
        let mut random = [0; 12];
        getrandom::fill(&mut random).map_err(|e| anyhow::anyhow!("{e}"))?;
        let id = format!("{}{}", &hash(&random)[..24], fingerprint(&proposal)?);
        let mut response = edits::parent_action(tools, &dir, &id, &proposal, "review_edits")?;
        response["id"] = json!(id);
        let mut reviews = Vec::new();
        for file in proposal["files"].as_array().context("Missing drafts")? {
            reviews.push(inspect(tools, file)?);
        }
        response["reviews"] = json!(reviews);
        return Ok(response);
    }
    ensure!(op == "apply_set", "Unknown operation");
    let id = field(data, "id")?;
    verify(id, &proposal)?;
    edits::parent_action(tools, &dir, id, &proposal, "apply_edits")
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Task {
    id: String,
    title: String,
    day: String,
    time: String,
    minutes: u16,
    priority: u8,
    #[serde(rename = "done")]
    _done: bool,
    after: String,
}

fn validate(items: &[Task]) -> Result<()> {
    ensure!(items.len() <= 200, "The board holds up to 200 tasks");
    let mut links = BTreeMap::new();
    for task in items {
        ensure!(
            task.id.len() == 32
                && task.id.bytes().all(|b| b.is_ascii_hexdigit())
                && links.insert(&task.id, &task.after).is_none(),
            "Invalid or duplicate task ID"
        );
        ensure!(
            !task.title.trim().is_empty()
                && task.title.len() <= 512
                && !task.title.chars().any(char::is_control)
                && (5..=480).contains(&task.minutes)
                && (1..=3).contains(&task.priority),
            "Check title, duration and priority"
        );
        let day = NaiveDate::parse_from_str(&task.day, "%Y-%m-%d")?;
        ensure!(day.to_string() == task.day, "Invalid date");
        if !task.time.is_empty() {
            let time = NaiveTime::parse_from_str(&task.time, "%H:%M")?;
            ensure!(
                time.format("%H:%M").to_string() == task.time,
                "Invalid time"
            );
        }
    }
    for task in items {
        let mut parent = &task.after;
        let mut steps = 0;
        while !parent.is_empty() {
            steps += 1;
            ensure!(steps < items.len(), "Dependency cycle");
            parent = links.get(parent).context("Missing prerequisite")?;
        }
    }
    Ok(())
}

pub(super) fn agenda(dir: &Path, data: Option<&Value>) -> Result<Value> {
    let path = dir.join("agenda.json");
    let _lock = if data.is_some() {
        fs::create_dir_all(dir)?;
        Some(crate::session::lock(dir, "agenda")?)
    } else {
        None
    };
    let current = if path.try_exists()? {
        read(&path)?
    } else {
        json!({"revision":0,"items":[]})
    };
    let Some(data) = data else {
        return Ok(current);
    };
    ensure!(
        data["revision"] == current["revision"],
        "Agenda changed. Refresh before editing"
    );
    let items: Vec<Task> = serde_json::from_value(data["items"].clone())?;
    validate(&items)?;
    let revision = current["revision"].as_u64().context("Invalid revision")? + 1;
    let result = json!({"revision":revision,"items":data["items"]});
    write(dir, "agenda.json", &result)?;
    Ok(result)
}
