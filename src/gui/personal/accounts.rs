//! Account links belong to a single local user profile. Never expose provider
//! credentials, link state or arbitrary HTTP tools to a model.
use anyhow::{bail, ensure, Context, Result};
use reqwest::{blocking::Client, Method, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::time::{Duration, Instant};

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    key: String,
    configs: BTreeMap<String, String>,
    #[serde(default)]
    allow_writes: bool,
}

#[derive(Default, Serialize, Deserialize)]
struct Profile {
    user: String,
    links: BTreeMap<String, String>,
    log: Vec<Value>,
}

#[derive(Serialize, Deserialize)]
struct Service {
    slug: String,
    name: String,
    read: Vec<String>,
    write: Vec<String>,
}

struct Pending {
    nonce: String,
    created: Instant,
    user: String,
    account: String,
    service: String,
    action: String,
    arguments: Value,
}

#[derive(Default)]
pub(super) struct Hub {
    pending: Option<Pending>,
}

const CATALOG: &str = include_str!("../services.json");
const CONFIG: &str = ".env.blue-dragon-connections";
const PROFILE: &str = ".env.blue-dragon-profile";

fn valid(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn random_id() -> Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| anyhow::anyhow!("{e}"))?;
    Ok(crate::intelligence::code::hash(&bytes))
}

fn read<T: serde::de::DeserializeOwned + Default>(path: &Path) -> Result<T> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(T::default()),
        Err(e) => return Err(e.into()),
    };
    ensure!(
        meta.is_file() && meta.len() <= 131072,
        "Invalid personal settings file"
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        ensure!(
            meta.permissions().mode() & 0o077 == 0,
            "Personal settings must be private (chmod 600)"
        );
    }
    serde_json::from_slice(&fs::read(path)?)
        .map_err(|_| anyhow::anyhow!("Invalid private settings JSON"))
}

impl Profile {
    fn save(&self, home: &Path) -> Result<()> {
        let mut file = tempfile::NamedTempFile::new_in(home)?;
        serde_json::to_writer(&mut file, self)?;
        file.as_file().sync_all()?;
        file.persist(home.join(PROFILE))?;
        Ok(())
    }

    fn note(&mut self, action: &str, service: &str, outcome: &str) {
        self.log.insert(
            0,
            json!({"at":chrono::Utc::now(),"service":service,"action":action,"outcome":outcome}),
        );
        self.log.truncate(100);
    }
}

trait Transport {
    fn call(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value>;
}

struct Broker<'a>(&'a str);

impl Transport for Broker<'_> {
    fn call(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value> {
        let http = Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(35))
            .build()?;
        let mut req = http
            .request(
                method,
                format!("https://backend.composio.dev/api/v3/{path}"),
            )
            .header("x-api-key", self.0);
        if let Some(value) = body {
            req = req.json(&value);
        }
        let res = req.send().map_err(|_| {
            anyhow::anyhow!("Connection interrupted. Check provider activity before retrying")
        })?;
        ensure!(
            res.status().is_success(),
            "Provider returned HTTP {}",
            res.status().as_u16()
        );
        let mut buf = Vec::new();
        res.take(2_000_001).read_to_end(&mut buf)?;
        ensure!(
            buf.len() <= 2_000_000,
            "Response too large. Narrow your request"
        );
        if buf.is_empty() {
            return Ok(json!({}));
        }
        serde_json::from_slice(&buf).map_err(|_| anyhow::anyhow!("Invalid connector response"))
    }
}

fn check_link(value: &str) -> Result<()> {
    let link = Url::parse(value)?;
    ensure!(
        link.scheme() == "https"
            && link.host_str() == Some("connect.composio.dev")
            && link.port().is_none()
            && link.username().is_empty()
            && link.password().is_none()
            && link.path().starts_with("/link/"),
        "Unsupported provider link"
    );
    Ok(())
}

fn field<'a>(data: &'a Value, name: &str) -> Result<&'a str> {
    data[name]
        .as_str()
        .filter(|s| valid(s))
        .context("Missing or invalid identifier")
}

fn permitted(service: &Service, action: &str, write: bool) -> Result<bool> {
    if service.read.iter().any(|a| a == action) {
        return Ok(false);
    }
    ensure!(
        write && service.write.iter().any(|a| a == action),
        "Action not enabled for this installation"
    );
    Ok(true)
}

fn clean(value: &mut Value, depth: usize) {
    if depth > 9 {
        *value = Value::Null;
        return;
    }
    match value {
        Value::Object(map) => {
            map.retain(|k, _| {
                let key = k.to_lowercase();
                ![
                    "token",
                    "cookie",
                    "secret",
                    "password",
                    "api_key",
                    "apikey",
                    "authorization",
                    "base64",
                    "attachment",
                    "raw",
                    "headers",
                ]
                .iter()
                .any(|word| key.contains(word))
            });
            for child in map.values_mut() {
                clean(child, depth + 1);
            }
        }
        Value::Array(items) => {
            items.truncate(30);
            for item in items {
                clean(item, depth + 1);
            }
        }
        Value::String(s) if s.len() > 4000 => {
            s.truncate(s.floor_char_boundary(4000));
        }
        _ => {}
    }
}

impl Hub {
    pub(super) fn request(
        &mut self,
        home: &Path,
        op: &str,
        data: &Value,
        offline: bool,
        read_only: bool,
    ) -> Result<Value> {
        let services: Vec<Service> = serde_json::from_str(CATALOG)?;
        if offline {
            ensure!(op == "person_apps", "Connectors are unavailable offline");
            return Ok(
                json!({"offline":true,"services":services,"linked":[],"configured":[],"writes":false,"log":[]}),
            );
        }
        let _lock = crate::session::lock(home, "personal")?;
        #[cfg(all(target_os = "android", feature = "mobile-runtime"))]
        let config: Config = serde_json::from_value(crate::gui::android::connections()?)?;
        #[cfg(not(all(target_os = "android", feature = "mobile-runtime")))]
        let config: Config = read(&home.join(CONFIG))?;
        let mut profile: Profile = read(&home.join(PROFILE))?;
        let write = config.allow_writes && !read_only;
        if op == "person_apps" {
            let ready: Vec<_> = config
                .configs
                .keys()
                .filter(|key| !config.key.is_empty() && valid(&config.configs[*key]))
                .collect();
            let linked: Vec<_> = profile.links.keys().collect();
            return Ok(
                json!({"services":services,"linked":linked,"configured":ready,"writes":write,"log":profile.log}),
            );
        }
        ensure!(
            !config.key.trim().is_empty(),
            "Set up the optional connection broker first"
        );
        let service = services
            .iter()
            .find(|s| data["service"] == s.slug)
            .context("Unknown service")?;
        let slug = service.slug.as_str();
        let config_id = config
            .configs
            .get(slug)
            .filter(|v| valid(v))
            .context("Service not configured")?;
        let broker = Broker(&config.key);
        if op == "person_link" {
            ensure!(
                !read_only && !profile.links.contains_key(slug),
                "Already linked or read-only"
            );
            if profile.user.is_empty() {
                profile.user = random_id()?;
                profile.save(home)?;
            }
            let value = broker.call(
                Method::POST,
                "connected_accounts/link",
                Some(json!({"user_id":profile.user,"auth_config_id":config_id})),
            )?;
            let link = value["redirect_url"].as_str().context("No provider link")?;
            check_link(link)?;
            let id = field(&value, "connected_account_id")?;
            profile.links.insert(slug.into(), id.into());
            profile.note("connect", slug, "pending");
            profile.save(home)?;
            return Ok(json!({"link":link}));
        }
        let account = profile
            .links
            .get(slug)
            .filter(|v| valid(v))
            .context("Connect this service first")?
            .clone();
        let path = format!("connected_accounts/{account}");
        let response = broker.call(Method::GET, &path, None)?;
        let status = check_owner(&response, &profile.user, &account, slug, config_id)?;
        if op == "person_status" {
            return Ok(json!({"status":status}));
        }
        let action = field(data, "action")?;
        let deleting = action == "disconnect";
        if deleting {
            ensure!(!read_only, "Read-only session");
        } else {
            ensure!(status == "ACTIVE", "Finish authorization or reconnect");
            permitted(service, action, write)?;
        }
        if op == "person_schema" && !deleting {
            let schema = broker.call(Method::GET, &format!("tools/{action}"), None)?;
            ensure!(
                schema["slug"] == action && schema["toolkit"]["slug"] == slug,
                "Unexpected tool metadata"
            );
            return Ok(json!({"fields":schema["input_parameters"]}));
        }
        if op == "person_prepare" {
            let arguments = &data["arguments"];
            ensure!(
                arguments.is_object() && arguments.to_string().len() <= 30000,
                "Use a small arguments object"
            );
            let nonce = random_id()?;
            self.pending = Some(Pending {
                nonce: nonce.clone(),
                created: Instant::now(),
                user: profile.user.clone(),
                account,
                service: slug.into(),
                action: action.into(),
                arguments: arguments.clone(),
            });
            return Ok(json!({"nonce":nonce,"service":slug,"action":action,"arguments":arguments}));
        }
        ensure!(op == "person_confirm", "Unknown connector request");
        let choice = self.take(&profile, slug, action, field(data, "nonce")?)?;
        if !read_only {
            profile.note(action, slug, "pending · check provider if interrupted");
            profile.save(home)?;
        }
        let outcome = execute(&broker, &choice);
        if !read_only {
            if outcome.is_ok() && deleting {
                profile.links.remove(slug);
            }
            profile.note(
                action,
                slug,
                if outcome.is_ok() {
                    "accepted"
                } else {
                    "unconfirmed"
                },
            );
            profile
                .save(home)
                .context("Action attempted. Check provider before retrying")?;
        }
        outcome
    }

    fn take(
        &mut self,
        profile: &Profile,
        slug: &str,
        action: &str,
        nonce: &str,
    ) -> Result<Pending> {
        let p = self.pending.take().context("Review the action first")?;
        ensure!(
            p.created.elapsed() < Duration::from_secs(120)
                && p.nonce == nonce
                && p.service == slug
                && p.action == action
                && p.user == profile.user
                && profile.links.get(slug) == Some(&p.account),
            "Review expired or changed"
        );
        Ok(p)
    }
}

fn check_owner<'a>(
    v: &'a Value,
    user: &str,
    id: &str,
    service: &str,
    config: &str,
) -> Result<&'a str> {
    ensure!(
        !user.is_empty()
            && v["user_id"] == user
            && v["id"] == id
            && v["toolkit"]["slug"] == service
            && v["auth_config"]["id"] == config,
        "Connection does not match this profile"
    );
    field(v, "status")
}

fn execute(broker: &impl Transport, p: &Pending) -> Result<Value> {
    if p.action == "disconnect" {
        let result = broker.call(
            Method::DELETE,
            &format!("connected_accounts/{}", p.account),
            None,
        )?;
        ensure!(
            result["success"] != false && result["error"].is_null(),
            "Disconnect not confirmed"
        );
        return Ok(json!({"disconnected":true}));
    }
    let body = json!({"connected_account_id":p.account,"user_id":p.user,"arguments":p.arguments});
    let result = broker.call(
        Method::POST,
        &format!("tools/execute/{}", p.action),
        Some(body),
    )?;
    if result["successful"] != true || !result["error"].is_null() {
        bail!("Provider did not confirm this action. Check the account before trying again");
    }
    let mut data = result["data"].clone();
    clean(&mut data, 0);
    let output = serde_json::to_string_pretty(&data)?;
    Ok(
        json!({"display":output.chars().take(30000).collect::<String>(),"limited":output.chars().count()>30000}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture;
    impl Transport for Fixture {
        fn call(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value> {
            assert_eq!(method, Method::POST);
            assert_eq!(path, "tools/execute/GMAIL_FETCH_EMAILS");
            let body = body.unwrap();
            assert_eq!(body["user_id"], "user1");
            assert_eq!(body["arguments"]["max_results"], 2);
            Ok(json!({"successful":true,"data":[{"subject":"test","access_token":"omit_me"}]}))
        }
    }

    #[test]
    fn ownership_and_confirmations_are_scoped() {
        let list: Vec<Service> = serde_json::from_str(CATALOG).unwrap();
        let service = &list[0];
        assert!(permitted(service, "GMAIL_SEND_EMAIL", false).is_err());
        assert!(permitted(service, "GMAIL_SEND_EMAIL", true).unwrap());
        assert!(permitted(service, "UNKNOWN", true).is_err());
        let data = json!({"id":"ca1","user_id":"user1","status":"ACTIVE","toolkit":{"slug":"gmail"},"auth_config":{"id":"ac1"}});
        assert!(check_owner(&data, "user2", "ca1", "gmail", "ac1").is_err());
        assert_eq!(
            check_owner(&data, "user1", "ca1", "gmail", "ac1").unwrap(),
            "ACTIVE"
        );
        let profile = Profile {
            user: "user1".into(),
            links: BTreeMap::from([("gmail".into(), "ca1".into())]),
            log: Vec::new(),
        };
        let action = "GMAIL_FETCH_EMAILS";
        let mut hub = Hub {
            pending: Some(Pending {
                nonce: "once".into(),
                created: Instant::now(),
                user: "user1".into(),
                account: "ca1".into(),
                service: "gmail".into(),
                action: action.into(),
                arguments: json!({"max_results":2}),
            }),
        };
        let choice = hub.take(&profile, "gmail", action, "once").unwrap();
        assert!(hub.take(&profile, "gmail", action, "once").is_err());
        let result = execute(&Fixture, &choice).unwrap().to_string();
        assert!(result.contains("subject") && !result.contains("omit_me"));
        assert!(check_link("https://example.org/link/abc").is_err());
        assert!(check_link("https://connect.composio.dev/link/test").is_ok());
    }
}
