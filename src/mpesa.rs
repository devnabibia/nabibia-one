//! M-Pesa Express (STK push). The result is always read back from Safaricom with the query API;
//! the callback is acknowledged but never trusted. Enabled for the main business only, because
//! the settings name a single till or paybill.
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::{
    extract::{Path, Query, State},
    Extension, Json,
};
use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{auth::AuthUser, db::Db, error::AppError, platform, Business};

struct Config {
    base: String,
    key: String,
    secret: String,
    shortcode: String,
    passkey: String,
    party_b: String,
    kind: String,
    callback: String,
}

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

fn config(business: &str) -> Option<Config> {
    if business != platform::MAIN {
        return None;
    }
    let shortcode = var("MPESA_SHORTCODE")?;
    Some(Config {
        base: var("MPESA_BASE_URL").unwrap_or_else(|| "https://sandbox.safaricom.co.ke".into()),
        key: var("MPESA_CONSUMER_KEY")?,
        secret: var("MPESA_CONSUMER_SECRET")?,
        passkey: var("MPESA_PASSKEY")?,
        party_b: var("MPESA_TILL").unwrap_or_else(|| shortcode.clone()),
        kind: if var("MPESA_TILL").is_some() {
            "CustomerBuyGoodsOnline"
        } else {
            "CustomerPayBillOnline"
        }
        .into(),
        callback: var("MPESA_CALLBACK_URL")?,
        shortcode,
    })
}

/// Put in the callback URL so that only Safaricom, which is told it, can post a receipt code.
fn callback_token(c: &Config) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(format!("callback:{}:{}", c.secret, c.passkey))
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn unavailable() -> AppError {
    AppError::BadRequest("M-Pesa did not answer. Try again.".into())
}

fn client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| unavailable())
}

async fn token(c: &Config) -> Result<String, AppError> {
    static CACHE: Mutex<Option<(String, Instant)>> = Mutex::new(None);
    if let Some((t, at)) = CACHE.lock().unwrap().as_ref() {
        if at.elapsed() < Duration::from_secs(3000) {
            return Ok(t.clone());
        }
    }
    let v: Value = client()?
        .get(format!(
            "{}/oauth/v1/generate?grant_type=client_credentials",
            c.base
        ))
        .basic_auth(&c.key, Some(&c.secret))
        .send()
        .await
        .map_err(|_| unavailable())?
        .json()
        .await
        .map_err(|_| unavailable())?;
    let t = v["access_token"]
        .as_str()
        .ok_or_else(unavailable)?
        .to_string();
    *CACHE.lock().unwrap() = Some((t.clone(), Instant::now()));
    Ok(t)
}

async fn call(db: &Db, c: &Config, path: &str, mut body: Value) -> Result<Value, AppError> {
    let ts: String = sqlx::query_scalar(
        "SELECT to_char(now() AT TIME ZONE 'Africa/Nairobi','YYYYMMDDHH24MISS')",
    )
    .fetch_one(db)
    .await?;
    body["BusinessShortCode"] = json!(c.shortcode);
    body["Password"] = json!(base64::engine::general_purpose::STANDARD
        .encode(format!("{}{}{ts}", c.shortcode, c.passkey)));
    body["Timestamp"] = json!(ts);
    client()?
        .post(format!("{}{path}", c.base))
        .bearer_auth(token(c).await?)
        .json(&body)
        .send()
        .await
        .map_err(|_| unavailable())?
        .json()
        .await
        .map_err(|_| unavailable())
}

/// 07XXXXXXXX, 01XXXXXXXX or +2547XXXXXXXX -> 2547XXXXXXXX
fn msisdn(input: &str) -> Option<String> {
    let d: String = input
        .chars()
        .filter(|c| !matches!(c, ' ' | '+' | '-'))
        .collect();
    if !d.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let local = d.strip_prefix("254").or_else(|| d.strip_prefix('0'))?;
    (local.len() == 9 && (local.starts_with('7') || local.starts_with('1')))
        .then(|| format!("254{local}"))
}

pub fn is_enabled(business: &str) -> bool { config(business).is_some() }

pub async fn enabled(Extension(Business(b)): Extension<Business>) -> Json<Value> {
    Json(json!({ "enabled": config(&b).is_some() }))
}

#[derive(Deserialize)]
pub struct Prompt {
    phone: String,
    #[serde(deserialize_with = "crate::amount::cents")] amount_cents: i64,
}

pub async fn prompt(
    State(db): State<Db>,
    Extension(Business(b)): Extension<Business>,
    Extension(me): Extension<AuthUser>,
    Json(req): Json<Prompt>,
) -> Result<Json<Value>, AppError> {
    let c = config(&b).ok_or_else(|| AppError::BadRequest("M-Pesa is not set up".into()))?;
    let phone = msisdn(&req.phone).ok_or_else(|| {
        AppError::BadRequest("Enter a Safaricom number, e.g. 0712 345 678".into())
    })?;
    if req.amount_cents < 100 || req.amount_cents % 100 != 0 {
        return Err(AppError::BadRequest(
            "M-Pesa takes whole shillings only".into(),
        ));
    }
    // Never send a prompt that could not be recorded (e.g. `erp migrate` not run yet).
    sqlx::query("SELECT 1 FROM mpesa_payments LIMIT 1")
        .execute(&db)
        .await?;
    let v = call(&db, &c, "/mpesa/stkpush/v1/processrequest", json!({
        "TransactionType": c.kind, "Amount": req.amount_cents / 100, "PartyA": phone, "PartyB": c.party_b,
        "PhoneNumber": phone, "CallBackURL": format!("{}?t={}", c.callback, callback_token(&c)), "AccountReference": "Nabibia", "TransactionDesc": "Sale"
    })).await?;
    match v["CheckoutRequestID"].as_str() {
        Some(id) if v["ResponseCode"] == "0" => {
            eprintln!(
                "mpesa prompt sent id={id} amount_cents={}",
                req.amount_cents
            );
            // The prompt is already on the phone, so hand back the id even if saving fails.
            if let Err(e) = sqlx::query("INSERT INTO mpesa_payments (checkout_request_id,user_id,phone,amount_cents) VALUES ($1,$2,$3,$4)")
                .bind(id).bind(me.id).bind(&phone).bind(req.amount_cents).execute(&db).await {
                eprintln!("mpesa prompt NOT RECORDED id={id}: {e}");
            }
            Ok(Json(json!({ "id": id })))
        }
        _ => Err(AppError::BadRequest(
            v["errorMessage"]
                .as_str()
                .unwrap_or("M-Pesa refused the request")
                .to_string(),
        )),
    }
}

pub async fn status(
    State(db): State<Db>,
    Extension(Business(b)): Extension<Business>,
    Path(id): Path<String>,
) -> Result<Json<Value>, AppError> {
    let c = config(&b).ok_or_else(|| AppError::BadRequest("M-Pesa is not set up".into()))?;
    let v = call(
        &db,
        &c,
        "/mpesa/stkpushquery/v1/query",
        json!({ "CheckoutRequestID": id }),
    )
    .await?;
    // No ResultCode (or 4999) means the customer has not finished yet.
    let code = v["ResultCode"]
        .as_str()
        .map(str::to_string)
        .or_else(|| v["ResultCode"].as_i64().map(|n| n.to_string()));
    let state = match code.as_deref() {
        Some("0") => "paid",
        None | Some("4999") => "pending",
        _ => "failed",
    };
    if state != "pending" {
        eprintln!("mpesa result id={id} state={state}");
    }
    sqlx::query(
        "UPDATE mpesa_payments SET status=$2 WHERE checkout_request_id=$1 AND status<>'paid'",
    )
    .bind(&id)
    .bind(state)
    .execute(&db)
    .await?;
    Ok(Json(
        json!({ "status": state, "message": v["ResultDesc"].as_str() }),
    ))
}

#[derive(Deserialize)]
pub struct Link {
    sale_id: i64,
}

/// Ties a confirmed payment to a mobile-money sale of the same amount. A payment covers one sale.
pub async fn link(
    State(db): State<Db>,
    Path(id): Path<String>,
    Json(req): Json<Link>,
) -> Result<Json<Value>, AppError> {
    let done = sqlx::query("UPDATE mpesa_payments m SET sale_id=s.id FROM sales s WHERE m.checkout_request_id=$1 AND s.id=$2 \
        AND m.status='paid' AND m.sale_id IS NULL AND s.payment_method='mobile' AND s.total_cents=m.amount_cents")
        .bind(&id).bind(req.sale_id).execute(&db).await?;
    if done.rows_affected() == 0 {
        return Err(AppError::BadRequest(
            "that payment does not match this sale".into(),
        ));
    }
    Ok(Json(json!({ "linked": true })))
}

#[derive(serde::Serialize, sqlx::FromRow)]
pub struct Payment {
    id: String,
    phone: String,
    amount_cents: i64,
    status: String,
    sale_id: Option<i64>,
    receipt: Option<String>,
    created_at: String,
}

pub async fn list(State(db): State<Db>) -> Result<Json<Vec<Payment>>, AppError> {
    Ok(Json(
        sqlx::query_as(
            "SELECT checkout_request_id AS id, phone, amount_cents, status, sale_id, receipt, \
        to_char(created_at AT TIME ZONE 'Africa/Nairobi','YYYY-MM-DD HH24:MI') AS created_at \
        FROM mpesa_payments ORDER BY mpesa_payments.created_at DESC LIMIT 100",
        )
        .fetch_all(&db)
        .await?,
    ))
}

#[derive(Deserialize)]
pub struct Token {
    #[serde(default)]
    t: String,
}

/// Only records the receipt code. Whether a payment succeeded is still decided by the status query.
pub async fn callback(
    State(db): State<Db>,
    Extension(Business(b)): Extension<Business>,
    Query(q): Query<Token>,
    Json(body): Json<Value>,
) -> Result<Json<Value>, AppError> {
    let ok = Json(json!({ "ResultCode": 0, "ResultDesc": "Accepted" }));
    if config(&b).is_none_or(|c| callback_token(&c) != q.t) {
        return Ok(ok);
    }
    let cb = &body["Body"]["stkCallback"];
    let code = cb["CallbackMetadata"]["Item"]
        .as_array()
        .and_then(|items| items.iter().find(|i| i["Name"] == "MpesaReceiptNumber"))
        .and_then(|i| i["Value"].as_str());
    if let (Some(id), Some(code)) = (cb["CheckoutRequestID"].as_str(), code) {
        sqlx::query(
            "UPDATE mpesa_payments SET receipt=$2 WHERE checkout_request_id=$1 AND receipt IS NULL",
        )
        .bind(id)
        .bind(code)
        .execute(&db)
        .await?;
    }
    Ok(ok)
}
