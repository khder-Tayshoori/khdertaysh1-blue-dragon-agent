//! Graphical clients for the same interactive agent as the terminal.
#[cfg(all(target_os = "android", feature = "mobile-runtime"))]
pub(crate) mod android;
#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
pub(crate) mod desktop;
mod http;
mod personal;

use crate::agent::{Agent, AgentEvent, ApprovalMode};
use crate::{config::Settings, tools::ApprovalRequest};
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

type Shared = Arc<Mutex<View>>;
#[derive(Default)]
struct View {
    studio: bool,
    personal_busy: bool,
    offline: bool,
    read_only: bool,
    receipt: Value,
    rows: VecDeque<Value>,
    workspace: String,
    session: String,
    model: String,
    draft: String,
    busy: bool,
    revision: u64,
    sequence: u64,
    approvals: VecDeque<(u64, ApprovalRequest)>,
}

impl View {
    fn row(&mut self, role: &str, text: &str) {
        if self.rows.len() == 160 {
            self.rows.pop_front();
        }
        self.rows
            .push_back(json!([role, text.chars().take(24000).collect::<String>()]));
    }
    fn snapshot(&self) -> Value {
        json!({"revision":self.revision,"workspace":self.workspace,"session":self.session,"model":self.model,
            "studio":self.studio,"offline":self.offline,"read_only":self.read_only,
            "receipt":self.receipt,
            "rows":self.rows,"draft":self.draft,"busy":self.busy,
            "approval":self.approvals.front().map(|(id,a)|json!({"id":id,"task":a.action==crate::tools::TASK_APPROVAL,"action":a.action,"detail":a.detail,"page_reads":crate::browser::group_approval(&a.action)}))})
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    State {
        since: Option<u64>,
    },
    Sessions,
    Open {
        workspace: String,
        session: Option<String>,
    },
    Send {
        session: String,
        text: String,
    },
    Studio {
        session: String,
        op: String,
        #[serde(default)]
        data: Value,
    },
    Local {
        session: String,
        model: String,
        prompt: String,
        pictures: Vec<String>,
    },
    Approve {
        id: u64,
        allow: bool,
    },
}
enum Work {
    Open(String, Option<String>),
    Send(String),
    Studio(String, Value, Option<mpsc::Sender<Result<Value>>>),
    Local(String, String, Vec<String>),
    Stop,
}

struct Client {
    cancel: Arc<std::sync::atomic::AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
    work: mpsc::Sender<Work>,
    view: Shared,
    sessions: std::path::PathBuf,
}
impl Drop for Client {
    fn drop(&mut self) {
        self.cancel
            .store(true, std::sync::atomic::Ordering::Release);
        let _ = self.work.send(Work::Stop);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
impl Client {
    fn api(&self, request: Request) -> Result<Value> {
        if matches!(request, Request::Sessions) {
            return Ok(json!(crate::session::list_sessions(&self.sessions)?
                .into_iter()
                .take(100)
                .map(|s| json!({"id":s.id,"workspace":s.workspace,"updated":s.updated_at}))
                .collect::<Vec<_>>()));
        }
        let mut v = self.view.lock().unwrap();
        if v.personal_busy && !matches!(request, Request::State { .. }) {
            anyhow::bail!("Wait for the personal assistant to finish");
        }
        match request {
            Request::State { since } => {
                return Ok(if since == Some(v.revision) {
                    Value::Null
                } else {
                    v.snapshot()
                })
            }
            Request::Studio { session, op, data } => {
                ensure!(v.studio && session == v.session, "Stale Studio session");
                ensure!(!v.busy, "A task is running");
                let changes_files = matches!(
                    op.as_str(),
                    "save" | "restore" | "apply_set" | "rollback_set"
                );
                if changes_files {
                    ensure!(!v.read_only, "Read-only session");
                    v.receipt = Value::Null;
                    self.work.send(Work::Studio(op, data, None))?;
                    v.busy = true;
                } else {
                    let (tx, rx) = mpsc::channel();
                    let exclusive = op.starts_with("person_");
                    self.work.send(Work::Studio(op, data, Some(tx)))?;
                    v.personal_busy = exclusive;
                    drop(v);
                    let wait = rx.recv_timeout(std::time::Duration::from_secs(150));
                    return wait?;
                }
            }
            Request::Local {
                session,
                model,
                prompt,
                pictures,
            } => {
                ensure!(v.offline && v.session == session, "Use Studio offline");
                ensure!(!v.busy, "A task is running");
                v.row("You", &prompt);
                v.receipt = Value::Null;
                self.work.send(Work::Local(model, prompt, pictures))?;
                v.busy = true;
            }
            Request::Approve { id, allow } => {
                ensure!(
                    v.approvals.front().is_some_and(|(n, _)| *n == id),
                    "Approval expired"
                );
                v.approvals
                    .pop_front()
                    .unwrap()
                    .1
                    .respond_to
                    .send(allow)
                    .context("Approval expired")?;
            }
            Request::Open { workspace, session } => {
                ensure!(!v.busy, "A task is running");
                self.work.send(Work::Open(workspace, session))?;
                v.busy = true;
            }
            Request::Send { session, text } => {
                ensure!(!v.offline, "Offline mode accepts local inference only");
                v.receipt = Value::Null;
                ensure!(
                    v.session == session,
                    "Session changed; review the current workspace"
                );
                ensure!(!v.busy, "A task is running");
                ensure!(!text.trim().is_empty(), "Enter a message");
                self.work.send(Work::Send(text.clone()))?;
                v.row("You", &text);
                v.busy = true;
            }
            Request::Sessions => unreachable!(),
        }
        v.revision += 1;
        Ok(json!({"ok":true}))
    }
}

fn open(
    settings: &Settings,
    approval: &ApprovalMode,
    resume: Option<&str>,
    view: &Shared,
) -> Result<Agent> {
    let mut agent = Agent::new(settings.clone(), approval.clone(), resume)?;
    agent.quota_picker =
        Box::new(|_| anyhow::bail!("Select a provider/model with /model before continuing"));
    let mut v = view.lock().unwrap();
    if v.studio {
        agent.enable_studio()?;
    }
    v.receipt = Value::Null;
    v.session = agent.session_id().into();
    v.model = agent.model().into();
    v.workspace = settings.root.display().to_string();
    v.rows.clear();
    v.draft.clear();
    if resume.is_some() {
        let saved =
            crate::session::load(&settings.sessions_dir, agent.session_id(), &settings.root)?;
        for (i, msg) in saved.messages.iter().enumerate() {
            let role = match msg["role"].as_str() {
                Some("user") if saved.user_turns.contains(&i) => "You",
                Some("assistant") => "Dragon",
                _ => continue,
            };
            if let Some(s) = msg["content"].as_str().filter(|s| !s.is_empty()) {
                v.row(role, s);
            }
        }
    }
    Ok(agent)
}

pub fn run(
    settings: Settings,
    read_only: bool,
    resume: Option<String>,
    launch: bool,
) -> Result<()> {
    http::serve(start(settings, read_only, resume, false)?, launch)
}

pub fn studio(
    settings: Settings,
    read_only: bool,
    resume: Option<String>,
    launch: bool,
    offline: bool,
) -> Result<()> {
    let client = spawn(settings, read_only, resume, false, true, offline)?;
    http::serve(client, launch)
}

fn start(
    settings: Settings,
    read_only: bool,
    resume: Option<String>,
    desktop: bool,
) -> Result<Client> {
    spawn(settings, read_only, resume, desktop, false, false)
}

fn spawn(
    settings: Settings,
    read_only: bool,
    resume: Option<String>,
    desktop: bool,
    studio: bool,
    offline: bool,
) -> Result<Client> {
    let sessions = settings.sessions_dir.clone();
    let view = Arc::new(Mutex::new(View {
        studio,
        offline,
        read_only,
        ..View::default()
    }));
    let (work, rx) = mpsc::channel();
    let (ready, started) = mpsc::channel();
    let (approve, approvals) = mpsc::channel::<ApprovalRequest>();
    let display = view.clone();
    thread::spawn(move || {
        for req in approvals {
            let mut v = display.lock().unwrap();
            v.revision += 1;
            v.sequence += 1;
            let id = v.sequence;
            v.approvals.push_back((id, req));
        }
    });
    let display = view.clone();
    let cancel = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let token = cancel.clone();
    let worker = thread::spawn(move || {
        let mode = if read_only {
            ApprovalMode::ReadOnly
        } else {
            ApprovalMode::Tui(approve)
        };
        let mut agent = match open(&settings, &mode, resume.as_deref(), &display) {
            Ok(a) => a,
            Err(e) => {
                let _ = ready.send(Err(e));
                return;
            }
        };
        agent.set_cancellation(token.clone());
        let _ = ready.send(Ok(()));
        let mut personal = personal::Personal::new(&settings.sessions_dir, offline, read_only);
        for task in rx {
            let result = match task {
                Work::Stop => break,
                Work::Open(path, id) => (|| {
                    let mut next = settings.clone();
                    next.root = std::path::Path::new(&path).canonicalize()?;
                    ensure!(next.root.is_dir(), "Choose a workspace directory");
                    if id.as_deref() != Some(agent.session_id()) || next.root != agent.root() {
                        agent = open(&next, &mode, id.as_deref(), &display)?;
                        agent.set_cancellation(token.clone());
                        personal.reset();
                    }
                    Ok(())
                })(),
                Work::Studio(op, data, Some(reply)) => {
                    let result = if op.starts_with("person_") {
                        personal.run(&agent, &op, &data)
                    } else {
                        agent.studio_request(&op, &data)
                    };
                    if op.starts_with("person_") {
                        display.lock().unwrap().personal_busy = false;
                    }
                    let _ = reply.send(result);
                    continue;
                }
                Work::Studio(op, data, None) => agent.studio_request(&op, &data).map(|receipt| {
                    let mut v = display.lock().unwrap();
                    v.row("Editor", &receipt.to_string());
                    v.receipt = receipt;
                }),
                Work::Local(model, prompt, pictures) => {
                    crate::studio::local(&model, &prompt, &pictures).map(|mut receipt| {
                        let mut v = display.lock().unwrap();
                        v.row("Dragon", receipt["text"].as_str().unwrap_or_default());
                        receipt["text"] = Value::Null;
                        v.receipt = receipt;
                        v.model = model;
                    })
                }
                Work::Send(text) => {
                    let (tx, events) = mpsc::sync_channel(256);
                    agent.set_output(tx.clone());
                    thread::scope(|scope| {
                        let v = &display;
                        scope.spawn(move || {
                            for event in events {
                                let mut v = v.lock().unwrap();
                                v.revision += 1;
                                match event {
                                    AgentEvent::Finished(_) => break,
                                    AgentEvent::Delta(s) => {
                                        if v.draft.len() < 100000 {
                                            v.draft.push_str(&s)
                                        }
                                    }
                                    AgentEvent::Answer(s) => {
                                        v.draft.clear();
                                        v.row("Dragon", &s)
                                    }
                                    AgentEvent::ToolStart(s) => v.row("Tool", &s),
                                    AgentEvent::ToolResult(s)
                                    | AgentEvent::EditorToolResult(s, _) => v.row("Result", &s),
                                    AgentEvent::Notice(s) => v.row("System", &s),
                                    AgentEvent::Plan(s) => v.row("Plan", &s),
                                    AgentEvent::Model(s) => v.model = s,
                                    AgentEvent::ModelChoices(choices, _) => v.row(
                                        "Models",
                                        &choices
                                            .into_iter()
                                            .map(|c| c.id)
                                            .collect::<Vec<_>>()
                                            .join("\n"),
                                    ),
                                }
                            }
                        });
                        let result = if text.trim_start().starts_with('/') {
                            crate::tui::run_slash(&mut agent, &tx, text.trim())
                        } else if (desktop || studio) && !read_only {
                            agent.terminal_task(&text, false)
                        } else {
                            agent.turn(&text)
                        };
                        let _ = tx.send(AgentEvent::Finished(Ok(())));
                        result
                    })
                }
            };
            let mut v = display.lock().unwrap();
            if let Err(e) = result {
                v.row("Error", &format!("{e:#}"));
                v.receipt = json!({"error":e.to_string()});
            }
            v.approvals.clear();
            v.draft.clear();
            v.revision += 1;
            v.busy = false;
        }
    });
    started.recv()??;
    Ok(Client {
        cancel,
        worker: Some(worker),
        work,
        view,
        sessions,
    })
}
