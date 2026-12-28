//! Platform owner and clients. Each client has its own PostgreSQL schema, connection pool and router,
//! so the shop code never has to filter by client. The owner's account lives in the "platform" schema.
use crate::{auth, db::Db, dbtools, error::{AppError, Result}, security};
use axum::{
    body::Body,
    extract::{ConnectInfo, Path, Request, State},
    http::{header::AUTHORIZATION, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Connection, PgConnection};
use std::{collections::HashMap, net::SocketAddr, sync::Arc};
use tokio::sync::RwLock;
use tower::ServiceExt;

/// The business that existed before there were clients. It stays in the "erp" schema.
pub const MAIN: &str = "main";

/// The only email that can sign in as platform owner. PLATFORM_OWNER_EMAIL overrides it.
pub fn owner_email() -> String {
    std::env::var("PLATFORM_OWNER_EMAIL").ok().filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| "nangendodennis@gmail.com".into()).trim().to_lowercase()
}

const SETUP: &str = "
CREATE SCHEMA IF NOT EXISTS platform;
CREATE TABLE IF NOT EXISTS platform.clients (
  code TEXT PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,29}$'),
  name TEXT NOT NULL, schema_name TEXT NOT NULL UNIQUE,
  active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE platform.clients ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT '';
ALTER TABLE platform.clients ADD COLUMN IF NOT EXISTS paid_until DATE;
INSERT INTO platform.clients (code, name, schema_name) VALUES ('main', 'Main business', 'erp') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS platform.owners (id BIGSERIAL PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS platform.owner_sessions (
  token_hash TEXT PRIMARY KEY, owner_id BIGINT NOT NULL REFERENCES platform.owners(id), expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS platform.audit (
  id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), action TEXT NOT NULL, client_code TEXT);
CREATE TABLE IF NOT EXISTS platform.login_throttle (LIKE erp.login_throttle INCLUDING ALL);
";

fn valid_code(c: &str) -> bool {
    (2..=30).contains(&c.len())
        && c.starts_with(|x: char| x.is_ascii_lowercase())
        && c.chars().all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || x == '_')
}

/// `erp migrate`: create the platform tables, then bring every client's schema up to date.
pub async fn migrate_all(owner_url: &str, app_url: Option<&str>) -> anyhow::Result<()> {
    let mut c = PgConnection::connect(owner_url).await?;
    sqlx::raw_sql(SETUP).execute(&mut c).await?;
    if let Some(app) = app_url {
        dbtools::grant_platform(owner_url, app).await?;
    }
    let schemas: Vec<String> = sqlx::query_scalar("SELECT schema_name FROM platform.clients WHERE schema_name <> 'erp'")
        .fetch_all(&mut c)
        .await?;
    for s in schemas {
        crate::db::migrate_schema(owner_url, &s).await?;
        if let Some(app) = app_url {
            dbtools::grant_schema(owner_url, app, &s).await?;
        }
    }
    Ok(())
}

pub async fn bootstrap_owner(control: &Db) -> anyhow::Result<()> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM owners").fetch_one(control).await?;
    if n > 0 {
        return Ok(());
    }
    let Ok(pw) = std::env::var("PLATFORM_OWNER_PASSWORD") else {
        println!("no platform owner yet: set PLATFORM_OWNER_PASSWORD and restart");
        return Ok(());
    };
    if auth::check_password(&pw, "owner").is_err() {
        eprintln!("warning: PLATFORM_OWNER_PASSWORD is too weak; platform owner not created");
        return Ok(());
    }
    let hash = auth::hash_password(&pw).map_err(|_| anyhow::anyhow!("hash failed"))?;
    sqlx::query("INSERT INTO owners (username, password_hash) VALUES ('owner', $1) ON CONFLICT DO NOTHING")
        .bind(hash)
        .execute(control)
        .await?;
    println!("Created platform owner 'owner'");
    Ok(())
}

pub struct Platform {
    pub control: Db,
    pub app_url: String,
    /// Schema-owner connection, needed to create client schemas. Without it no client can be added.
    pub owner_url: Option<String>,
    pub routers: RwLock<HashMap<String, Router>>,
    pub build: fn(Db, &str) -> Router,
}
type Shared = Arc<Platform>;

/// Forgot password without a business code: every business that has this email sends its own link.
async fn forgot_everywhere(p: Shared, req: Request<Body>) -> Result<Response> {
    let (parts, body) = req.into_parts();
    let bytes = axum::body::to_bytes(body, 8 * 1024)
        .await
        .map_err(|_| AppError::BadRequest("invalid request".into()))?;
    let email = serde_json::from_slice::<Value>(&bytes)
        .ok()
        .and_then(|v| v["email"].as_str().map(|e| e.trim().to_lowercase()))
        .unwrap_or_default();
    let clients: Vec<(String, String)> = sqlx::query_as("SELECT code, schema_name FROM clients WHERE active ORDER BY code")
        .fetch_all(&p.control)
        .await?;
    let sql = clients
        .iter()
        .map(|(code, schema)| format!("SELECT '{code}'::text FROM {schema}.users WHERE lower(email)=$1 AND active"))
        .collect::<Vec<_>>()
        .join(" UNION ALL ");
    let mut codes: Vec<String> = if sql.is_empty() {
        Vec::new()
    } else {
        sqlx::query_scalar(&sql).bind(&email).fetch_all(&p.control).await?
    };
    // An unknown address goes to the main business, so the answer looks the same.
    if codes.is_empty() {
        codes.push(MAIN.into());
    }
    let mut answer = None;
    for code in codes {
        let mut parts = parts.clone();
        parts.headers.insert("x-business", code.parse().map_err(|_| AppError::Busy)?);
        let req = Request::from_parts(parts, Body::from(bytes.clone()));
        let res = Box::pin(dispatch(State(p.clone()), req)).await?;
        if answer.is_none() || res.status().is_success() {
            answer = Some(res);
        }
    }
    answer.ok_or(AppError::Busy)
}

/// Sets X-Business on a sign-in request. When several businesses have a user with this name, the
/// password decides. If it fits more than one, the person is asked to use their email instead.
/// The lookup uses the platform pool, so it opens no extra connections per business.
async fn find_business(p: &Platform, req: Request<Body>) -> Result<Request<Body>> {
    let (mut parts, body) = req.into_parts();
    let bytes = axum::body::to_bytes(body, 8 * 1024)
        .await
        .map_err(|_| AppError::BadRequest("invalid sign-in request".into()))?;
    let l: Login = serde_json::from_slice(&bytes)
        .map_err(|_| AppError::BadRequest("enter your email or username and password".into()))?;
    let name = l.username.trim().to_string();
    // Anything too long is left to the normal sign-in to refuse.
    if !name.is_empty() && name.len() <= 254 && l.password.len() <= 512 {
        let clients: Vec<(String, String)> = sqlx::query_as("SELECT code, schema_name FROM clients ORDER BY code")
            .fetch_all(&p.control)
            .await?;
        // Schema names are "erp" or "c_<validated code>", never free text.
        let sql = clients
            .iter()
            .map(|(code, schema)| {
                format!("(SELECT '{code}'::text, password_hash FROM {schema}.users WHERE (username=$1 OR lower(email)=lower($1)) AND active ORDER BY (username=$1) DESC LIMIT 1)")
            })
            .collect::<Vec<_>>()
            .join(" UNION ALL ");
        let mut found: Vec<(String, String)> = if sql.is_empty() {
            Vec::new()
        } else {
            sqlx::query_as(&sql).bind(&name).fetch_all(&p.control).await?
        };
        if found.len() > 1 {
            // Passwords are tried here, so lockouts must apply here too.
            let peer = parts
                .extensions
                .get::<ConnectInfo<SocketAddr>>()
                .map(|c| c.0)
                .ok_or(AppError::Busy)?;
            let ip = security::client_ip(&parts.headers, peer);
            let key = name.to_lowercase();
            if let Some(s) = security::blocked(&p.control, &ip, &key).await? {
                return Err(AppError::TooMany(s));
            }
            let _attempt = crate::limits::Attempt::start(format!("find|{ip}|{key}"), 2)?;
            let mut matches = Vec::new();
            for (code, hash) in &found {
                let slot = crate::limits::hash_permit().await?;
                let (pw, hash) = (l.password.clone(), hash.clone());
                let (ok, _slot) = crate::limits::hashing(slot, move || auth::verify(&hash, &pw)).await?;
                if ok {
                    matches.push(code.clone());
                }
            }
            match matches.as_slice() {
                [] => {
                    security::record_failure(&p.control, &ip, &key).await?;
                    return Err(AppError::Unauthorized);
                }
                [one] => found.retain(|(code, _)| code == one),
                _ => return Err(AppError::Conflict("sign in with your email address".into())),
            }
        }
        // No match goes to the main business, which answers like any wrong password.
        if let Some((code, _)) = found.first() {
            parts.headers.insert("x-business", code.parse().map_err(|_| AppError::Busy)?);
        }
    }
    Ok(Request::from_parts(parts, Body::from(bytes)))
}

/// Sends a request to the business named in X-Business, if it is active.
/// The header only chooses where to look: a session token is valid only inside its own business.
pub async fn dispatch(State(p): State<Shared>, mut req: Request<Body>) -> Result<Response> {
    // Sign-in needs no business code: the server finds the business from the email or username
    // and names it in the response, so later requests can send it.
    if req.method() == axum::http::Method::POST
        && req.uri().path() == "/password/forgot"
        && !req.headers().contains_key("x-business")
    {
        return forgot_everywhere(p, req).await;
    }
    let signing_in = req.method() == axum::http::Method::POST
        && req.uri().path() == "/login"
        && !req.headers().contains_key("x-business");
    if signing_in {
        req = find_business(&p, req).await?;
    }
    let code = req
        .headers()
        .get("x-business")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.trim().to_lowercase())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| MAIN.into());
    // A client is suspended from the day after `paid_until` (Nairobi time). No date means no expiry.
    let row: Option<(String, bool, bool)> = sqlx::query_as(
        "SELECT schema_name, active, COALESCE(paid_until < (now() AT TIME ZONE 'Africa/Nairobi')::date, FALSE) FROM clients WHERE code=$1")
        .bind(&code)
        .fetch_optional(&p.control)
        .await?;
    let Some((schema, active, expired)) = row else {
        return Ok((StatusCode::NOT_FOUND, Json(json!({"error": "unknown business code"}))).into_response());
    };
    if !active {
        return Ok((StatusCode::FORBIDDEN, Json(json!({"error": "this business account is deactivated"}))).into_response());
    }
    if expired {
        return Ok((StatusCode::FORBIDDEN, Json(json!({"error": "subscription expired: contact your provider to renew"}))).into_response());
    }
    let cached = p.routers.read().await.get(&code).cloned();
    let router = match cached {
        Some(r) => r,
        None => {
            let mut all = p.routers.write().await;
            match all.get(&code) {
                Some(r) => r.clone(),
                None => {
                    let pool = crate::db::client_pool(&p.app_url, &schema)
                        .await
                        .map_err(|_| AppError::Busy)?;
                    let r = (p.build)(pool, &code);
                    all.insert(code.clone(), r.clone());
                    r
                }
            }
        }
    };
    let mut res = router.oneshot(req).await.into_response();
    if signing_in {
        if let Ok(v) = code.parse() {
            res.headers_mut().insert("x-business", v);
        }
    }
    Ok(res)
}

pub fn routes() -> Router<Shared> {
    Router::new()
        .route("/platform/api/login", post(login))
        .route("/platform/api/logout", post(logout))
        .route("/platform/api/password", post(change_password))
        .route("/platform/api/audit", get(activity))
        .route("/platform/api/clients", get(list).post(create))
        .route("/platform/api/clients/:code/activate", post(activate))
        .route("/platform/api/clients/:code/billing", post(billing))
        .route("/platform/api/clients/:code/invite", post(invite))
        .route("/platform/api/clients/:code/deactivate", post(deactivate))
        .route("/platform/api/clients/:code/admin-password", post(reset_admin))
}

#[derive(Deserialize)]
struct Login {
    username: String,
    password: String,
}

async fn login(
    State(p): State<Shared>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(l): Json<Login>,
) -> Result<Json<Value>> {
    let db = &p.control;
    let name = l.username.trim().to_lowercase();
    let name = name.as_str();
    if name.len() > 100 || l.password.len() > 512 {
        return Err(AppError::Unauthorized);
    }
    let ip = security::client_ip(&headers, peer);
    if let Some(s) = security::blocked(db, &ip, name).await? {
        return Err(AppError::TooMany(s));
    }
    let _attempt = crate::limits::Attempt::start(format!("owner|{ip}"), 2)?;
    let slot = crate::limits::hash_permit().await?;
    let row: Option<(i64, String)> = sqlx::query_as("SELECT id, password_hash FROM owners WHERE $1 ORDER BY id LIMIT 1")
        .bind(name == owner_email())
        .fetch_optional(db)
        .await?;
    let (id, hash) = row.map_or((None, String::new()), |(i, h)| (Some(i), h));
    let pw = l.password.clone();
    let (ok, _slot) = crate::limits::hashing(slot, move || auth::verify(&hash, &pw)).await?;
    let Some(id) = id.filter(|_| ok) else {
        security::record_failure(db, &ip, name).await?;
        return Err(AppError::Unauthorized);
    };
    security::record_success(db, &ip, name).await?;
    let token = auth::new_token();
    sqlx::query("INSERT INTO owner_sessions (token_hash, owner_id, expires_at) VALUES ($1,$2, now() + interval '2 hours')")
        .bind(auth::token_hash(&token))
        .bind(id)
        .execute(db)
        .await?;
    Ok(Json(json!({ "token": token })))
}

fn bearer(h: &HeaderMap) -> Result<String> {
    h.get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(auth::token_hash)
        .ok_or(AppError::Unauthorized)
}

/// Every owner action calls this first. Client staff tokens are never found here.
async fn owner(p: &Platform, h: &HeaderMap) -> Result<i64> {
    sqlx::query_scalar("SELECT owner_id FROM owner_sessions WHERE token_hash=$1 AND expires_at > now()")
        .bind(bearer(h)?)
        .fetch_optional(&p.control)
        .await?
        .ok_or(AppError::Unauthorized)
}

async fn logout(State(p): State<Shared>, h: HeaderMap) -> Result<Json<Value>> {
    sqlx::query("DELETE FROM owner_sessions WHERE token_hash=$1").bind(bearer(&h)?).execute(&p.control).await?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Deserialize)]
struct NewPassword {
    password: String,
}

async fn hashed(pw: &str, username: &str) -> Result<String> {
    auth::check_password(pw, username)?;
    let pw = pw.to_string();
    let slot = crate::limits::hash_permit().await?;
    let (hash, _) = crate::limits::hashing(slot, move || auth::hash_password(&pw)).await?;
    hash
}

#[derive(Deserialize)]
struct ChangePassword {
    current: String,
    password: String,
}

async fn change_password(State(p): State<Shared>, h: HeaderMap, Json(b): Json<ChangePassword>) -> Result<Json<Value>> {
    let id = owner(&p, &h).await?;
    // A stolen session alone must not be enough to take the account over.
    let old: String = sqlx::query_scalar("SELECT password_hash FROM owners WHERE id=$1").bind(id).fetch_one(&p.control).await?;
    let current = b.current.clone();
    let _attempt = crate::limits::Attempt::start(format!("owner-password|{id}"), 1)?;
    let slot = crate::limits::hash_permit().await?;
    let (ok, _slot) = crate::limits::hashing(slot, move || auth::verify(&old, &current)).await?;
    drop(_slot);
    if !ok {
        return Err(AppError::BadRequest("current password is wrong".into()));
    }
    let hash = hashed(&b.password, "owner").await?;
    sqlx::query("UPDATE owners SET password_hash=$1 WHERE id=$2").bind(hash).bind(id).execute(&p.control).await?;
    sqlx::query("DELETE FROM owner_sessions WHERE owner_id=$1").bind(id).execute(&p.control).await?;
    note(&p, "owner.password", "").await?;
    Ok(Json(json!({"ok": true})))
}

async fn list(State(p): State<Shared>, h: HeaderMap) -> Result<Json<Value>> {
    owner(&p, &h).await?;
    let rows: Vec<(String, String, bool, String, String, String, Option<String>, bool)> = sqlx::query_as(
        "SELECT code, name, active, to_char(created_at, 'YYYY-MM-DD'), schema_name, plan, to_char(paid_until, 'YYYY-MM-DD'), \
         COALESCE(paid_until < (now() AT TIME ZONE 'Africa/Nairobi')::date, FALSE) FROM clients ORDER BY created_at, code",
    )
    .fetch_all(&p.control)
    .await?;
    let mut out = Vec::new();
    for (code, name, active, created, schema, plan, paid_until, expired) in rows {
        // Counts and a date only: the owner does not see a client's sales or customers.
        let usage: Option<(i64, i64, Option<String>)> = sqlx::query_as(&format!(
            "SELECT (SELECT COUNT(*) FROM {schema}.users), (SELECT COUNT(*) FROM {schema}.sales WHERE created_at::timestamptz > now() - interval '30 days'), \
             (SELECT left(MAX(created_at)::text, 10) FROM {schema}.sales)"
        ))
        .fetch_one(&p.control)
        .await
        .map_err(|e| eprintln!("usage for {code}: {e}"))
        .ok();
        let (users, sales_30d, last_sale) = match usage {
            Some((u, s, l)) => (Some(u), Some(s), l),
            None => (None, None, None),
        };
        out.push(json!({"code": code, "name": name, "active": active, "created": created, "users": users, "sales_30d": sales_30d, "last_sale": last_sale, "plan": plan, "paid_until": paid_until, "expired": expired}));
    }
    Ok(Json(Value::Array(out)))
}

async fn activity(State(p): State<Shared>, h: HeaderMap) -> Result<Json<Value>> {
    owner(&p, &h).await?;
    let rows: Vec<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT to_char(at AT TIME ZONE 'Africa/Nairobi', 'YYYY-MM-DD HH24:MI'), action, client_code FROM audit ORDER BY id DESC LIMIT 50",
    )
    .fetch_all(&p.control)
    .await?;
    Ok(Json(rows.into_iter().map(|(at, action, code)| json!({"at": at, "action": action, "code": code})).collect()))
}

async fn note(p: &Platform, action: &str, code: &str) -> Result<()> {
    sqlx::query("INSERT INTO audit (action, client_code) VALUES ($1,$2)").bind(action).bind(code).execute(&p.control).await?;
    Ok(())
}

#[derive(Deserialize)]
struct NewClient {
    code: String,
    name: String,
    email: String,
}

async fn create(State(p): State<Shared>, h: HeaderMap, Json(b): Json<NewClient>) -> Result<Json<Value>> {
    owner(&p, &h).await?;
    let (code, name) = (b.code.trim().to_lowercase(), b.name.trim().to_string());
    if !valid_code(&code) {
        return Err(AppError::BadRequest("code: 2-30 lowercase letters, digits or _, starting with a letter".into()));
    }
    if name.is_empty() || name.chars().count() > 100 {
        return Err(AppError::BadRequest("enter a business name (up to 100 characters)".into()));
    }
    let email = crate::password_reset::normal_email(&b.email)?;
    let Some(url) = p.owner_url.as_deref() else {
        return Err(AppError::BadRequest("set MIGRATE_DATABASE_URL on the server to add clients".into()));
    };
    let hash = hashed(&crate::password_reset::new_reset_token(), "admin").await?;
    let taken: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM clients WHERE code=$1)")
        .bind(&code).fetch_one(&p.control).await?;
    if taken {
        return Err(AppError::Conflict("that business code is already used".into()));
    }
    let schema = format!("c_{code}");
    // The client row is written last, so a failed attempt leaves nothing usable and can simply be retried.
    // Run on a blocking thread: the migrator's future cannot move between threads, and setup
    // then finishes even if the browser disconnects.
    let (url, app_url, rt) = (url.to_string(), p.app_url.clone(), tokio::runtime::Handle::current());
    let token = crate::password_reset::new_reset_token();
    let (c2, n2, e2, t2) = (code.clone(), name.clone(), email.clone(), auth::token_hash(&token));
    let done = tokio::task::spawn_blocking(move || rt.block_on(async move {
        let (url, code, name) = (url.as_str(), c2, n2);
        crate::db::migrate_schema(url, &schema).await?;
        dbtools::grant_schema(url, &app_url, &schema).await?;
        let mut c = PgConnection::connect(url).await?;
        let mut tx = c.begin().await?;
        sqlx::query(&format!("INSERT INTO {schema}.users (username, password_hash, role, email) VALUES ('admin',$1,'admin',$2) \
                              ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, email = EXCLUDED.email"))
            .bind(&hash).bind(&e2).execute(&mut *tx).await?;
        sqlx::query(&format!("INSERT INTO {schema}.password_reset_tokens (user_id, token_hash, expires_at) \
                              SELECT id, $1, now() + interval '48 hours' FROM {schema}.users WHERE username='admin'"))
            .bind(&t2).execute(&mut *tx).await?;
        sqlx::query("INSERT INTO platform.clients (code, name, schema_name) VALUES ($1,$2,$3)")
            .bind(&code).bind(&name).bind(&schema).execute(&mut *tx).await?;
        tx.commit().await?;
        anyhow::Ok(())
    }))
    .await
    .map_err(|_| AppError::Busy)?;
    if let Err(e) = done {
        eprintln!("adding client {code} failed: {e}");
        return Err(AppError::BadRequest("could not set up the client; see the server log, then try again".into()));
    }
    note(&p, "client.create", &code).await?;
    Ok(Json(invited(&email, &name, &code, &token).await))
}

/// If the email cannot be sent, the owner gets the link to pass on.
async fn invited(email: &str, name: &str, code: &str, token: &str) -> Value {
    let sent = crate::password_reset::send_invite(email, name, code, token).await;
    let link = (!sent).then(|| format!("/?b={code}&reset={token}"));
    json!({"code": code, "email": email, "sent": sent, "link": link})
}

#[derive(Deserialize)]
struct Invite {
    email: String,
}

/// A fresh link for an existing client's admin: for a lost or expired invitation.
async fn invite(State(p): State<Shared>, h: HeaderMap, Path(code): Path<String>, Json(b): Json<Invite>) -> Result<Json<Value>> {
    owner(&p, &h).await?;
    if code == MAIN {
        return Err(AppError::BadRequest("invite clients only".into()));
    }
    let email = crate::password_reset::normal_email(&b.email)?;
    let schema = schema_of(&p, &code).await?;
    let name: String = sqlx::query_scalar("SELECT name FROM clients WHERE code=$1").bind(&code).fetch_one(&p.control).await?;
    let token = crate::password_reset::new_reset_token();
    let mut tx = p.control.begin().await?;
    let id: i64 = sqlx::query_scalar(&format!("UPDATE {schema}.users SET email=$1, active=TRUE WHERE username='admin' RETURNING id"))
        .bind(&email).fetch_one(&mut *tx).await?;
    sqlx::query(&format!("UPDATE {schema}.password_reset_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL"))
        .bind(id).execute(&mut *tx).await?;
    sqlx::query(&format!("INSERT INTO {schema}.password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '48 hours')"))
        .bind(id).bind(auth::token_hash(&token)).execute(&mut *tx).await?;
    tx.commit().await?;
    note(&p, "client.invite", &code).await?;
    Ok(Json(invited(&email, &name, &code, &token).await))
}

async fn schema_of(p: &Platform, code: &str) -> Result<String> {
    sqlx::query_scalar("SELECT schema_name FROM clients WHERE code=$1")
        .bind(code)
        .fetch_optional(&p.control)
        .await?
        .ok_or_else(|| AppError::NotFound("client not found".into()))
}

async fn set_active(p: &Platform, code: &str, on: bool) -> Result<Json<Value>> {
    let schema = schema_of(p, code).await?;
    sqlx::query("UPDATE clients SET active=$1 WHERE code=$2").bind(on).bind(code).execute(&p.control).await?;
    if !on {
        // Signed-in staff must sign in again if the client is reactivated. No business data is touched.
        sqlx::query(&format!("DELETE FROM {schema}.sessions")).execute(&p.control).await?;
    }
    note(p, if on { "client.activate" } else { "client.deactivate" }, code).await?;
    Ok(Json(json!({"code": code, "active": on})))
}

#[derive(Deserialize)]
struct Billing {
    plan: String,
    paid_until: Option<String>,
}

async fn billing(State(p): State<Shared>, h: HeaderMap, Path(code): Path<String>, Json(b): Json<Billing>) -> Result<Json<Value>> {
    owner(&p, &h).await?;
    // The owner's own business can never be locked out.
    if code == MAIN {
        return Err(AppError::BadRequest("the main business has no expiry".into()));
    }
    let plan = b.plan.trim();
    let date = b.paid_until.filter(|d| !d.is_empty());
    let valid = date.as_ref().is_none_or(|d| d.len() == 10 && d.starts_with("20"));
    if plan.len() > 60 || !valid {
        return Err(AppError::BadRequest("check the plan and date".into()));
    }
    let done = sqlx::query("UPDATE clients SET plan=$2, paid_until=$3::date WHERE code=$1")
        .bind(&code).bind(plan).bind(&date).execute(&p.control).await?;
    if done.rows_affected() == 0 {
        return Err(AppError::BadRequest("unknown client".into()));
    }
    note(&p, &format!("client.billing until {}", date.as_deref().unwrap_or("no expiry")), &code).await?;
    Ok(Json(json!({"ok": true})))
}

async fn activate(State(p): State<Shared>, h: HeaderMap, Path(code): Path<String>) -> Result<Json<Value>> {
    owner(&p, &h).await?;
    set_active(&p, &code, true).await
}

async fn deactivate(State(p): State<Shared>, h: HeaderMap, Path(code): Path<String>) -> Result<Json<Value>> {
    owner(&p, &h).await?;
    set_active(&p, &code, false).await
}

/// For a client that has lost its admin password.
async fn reset_admin(State(p): State<Shared>, h: HeaderMap, Path(code): Path<String>, Json(b): Json<NewPassword>) -> Result<Json<Value>> {
    owner(&p, &h).await?;
    let schema = schema_of(&p, &code).await?;
    let hash = hashed(&b.password, "admin").await?;
    let id: Option<i64> = sqlx::query_scalar(&format!(
        "UPDATE {schema}.users SET password_hash=$1, active=TRUE WHERE username='admin' RETURNING id"))
        .bind(hash).fetch_optional(&p.control).await?;
    let id = id.ok_or_else(|| AppError::NotFound("this client has no 'admin' user".into()))?;
    sqlx::query(&format!("DELETE FROM {schema}.sessions WHERE user_id=$1")).bind(id).execute(&p.control).await?;
    note(&p, "client.admin_password_reset", &code).await?;
    Ok(Json(json!({"ok": true})))
}

/// Hourly cleanup of expired sessions and counters in every client and on the platform.
pub async fn cleanup(control: &Db, idle: i64) {
    let schemas: Vec<String> = sqlx::query_scalar("SELECT schema_name FROM clients").fetch_all(control).await.unwrap_or_default();
    for s in schemas {
        let _ = sqlx::query(&format!("DELETE FROM {s}.sessions WHERE expires_at < now() OR last_seen < now() - make_interval(secs => $1)"))
            .bind(idle as f64).execute(control).await;
        let _ = sqlx::query(&format!("DELETE FROM {s}.idempotency_keys WHERE created_at < now() - interval '1 day'")).execute(control).await;
        let _ = sqlx::query(&format!("DELETE FROM {s}.login_throttle WHERE since <= now() - interval '15 minutes' AND (blocked_until IS NULL OR blocked_until <= now())"))
            .execute(control).await;
    }
    let _ = sqlx::query("DELETE FROM owner_sessions WHERE expires_at < now()").execute(control).await;
    let _ = security::prune(control).await;
}

#[cfg(test)]
mod tests {
    #[test]
    fn business_codes_cannot_carry_sql() {
        assert!(super::valid_code("acme_2"));
        for bad in ["", "a", "1shop", "Acme", "a-b", "x;drop", "a.b"] {
            assert!(!super::valid_code(bad), "{bad}");
        }
    }
}
