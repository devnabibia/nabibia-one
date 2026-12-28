//! Upper bounds for money and quantities taken from requests, so that stored values cannot
//! push later totals past what a 64-bit integer holds. Sign checks stay in the handlers.
use serde::{de::Error, Deserialize, Deserializer};

/// 100 billion in whole currency units.
pub const MAX_CENTS: i64 = 10_000_000_000_000;
pub const MAX_QTY: i64 = 1_000_000_000;

fn within<E: Error>(v: i64, max: i64) -> Result<i64, E> {
    if v.unsigned_abs() > max as u64 {
        return Err(E::custom(format!("value must not exceed {max}")));
    }
    Ok(v)
}

pub fn cents<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
    within(i64::deserialize(d)?, MAX_CENTS)
}

pub fn opt_cents<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
    Option::<i64>::deserialize(d)?.map(|v| within(v, MAX_CENTS)).transpose()
}

pub fn qty<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
    within(i64::deserialize(d)?, MAX_QTY)
}

pub fn opt_qty<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
    Option::<i64>::deserialize(d)?.map(|v| within(v, MAX_QTY)).transpose()
}

#[cfg(test)]
mod tests {
    #[derive(serde::Deserialize)]
    struct T {
        #[serde(deserialize_with = "super::cents")]
        _v: i64,
    }

    #[test]
    fn rejects_amounts_past_the_limit() {
        assert!(serde_json::from_str::<T>(r#"{"_v":10000000000000}"#).is_ok());
        assert!(serde_json::from_str::<T>(r#"{"_v":10000000000001}"#).is_err());
        assert!(serde_json::from_str::<T>(r#"{"_v":-9223372036854775808}"#).is_err());
    }
}
