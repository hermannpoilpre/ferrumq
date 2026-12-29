//! CI ingestion authentication.

use axum::http::header::AUTHORIZATION;
use axum::http::HeaderMap;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::error::AppError;

/// Verifies `Authorization: Bearer <token>` against the configured ingest token.
///
/// Tokens are hashed to a fixed-length SHA-256 digest before the constant-time
/// comparison so neither token content nor token length leaks through timing.
pub fn verify_ingest_auth(
    headers: &HeaderMap,
    expected_token: Option<&str>,
) -> Result<(), AppError> {
    let expected_token = expected_token
        .ok_or_else(|| AppError::ServiceUnavailable("CI ingestion is disabled".to_string()))?;

    let header = headers
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| AppError::Unauthorized("missing bearer token".to_string()))?;

    let (scheme, token) = header
        .split_once(' ')
        .ok_or_else(|| AppError::Unauthorized("invalid Authorization header".to_string()))?;

    if !scheme.eq_ignore_ascii_case("bearer")
        || token.is_empty()
        || token.bytes().any(|byte| byte.is_ascii_whitespace())
    {
        return Err(AppError::Unauthorized(
            "invalid Authorization header".to_string(),
        ));
    }

    if constant_time_token_eq(token.as_bytes(), expected_token.as_bytes()) {
        Ok(())
    } else {
        Err(AppError::Unauthorized("invalid ingest token".to_string()))
    }
}

fn constant_time_token_eq(provided: &[u8], expected: &[u8]) -> bool {
    let provided_digest = Sha256::digest(provided);
    let expected_digest = Sha256::digest(expected);
    bool::from(provided_digest[..].ct_eq(&expected_digest[..]))
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn bearer_headers(value: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            AUTHORIZATION,
            HeaderValue::from_str(value).expect("valid header value"),
        );
        headers
    }

    #[test]
    fn accepts_a_matching_bearer_token() {
        let headers = bearer_headers("Bearer s3cr3t-token");
        assert!(verify_ingest_auth(&headers, Some("s3cr3t-token")).is_ok());
    }

    #[test]
    fn scheme_is_case_insensitive() {
        let headers = bearer_headers("bearer s3cr3t-token");
        assert!(verify_ingest_auth(&headers, Some("s3cr3t-token")).is_ok());
    }

    #[test]
    fn rejects_missing_or_malformed_authorization_headers() {
        let empty = HeaderMap::new();
        assert!(matches!(
            verify_ingest_auth(&empty, Some("token")),
            Err(AppError::Unauthorized(_))
        ));

        for value in [
            "token-without-scheme",
            "Basic dXNlcjpwYXNz",
            "Bearer",
            "Bearer ",
            "Bearer two tokens",
        ] {
            let headers = bearer_headers(value);
            assert!(
                matches!(
                    verify_ingest_auth(&headers, Some("token")),
                    Err(AppError::Unauthorized(_))
                ),
                "value `{value}` should be rejected"
            );
        }
    }

    #[test]
    fn rejects_wrong_tokens_of_any_length() {
        for candidate in ["wrong", "s3cr3t-toke", "s3cr3t-token-extended"] {
            let headers = bearer_headers(&format!("Bearer {candidate}"));
            assert!(matches!(
                verify_ingest_auth(&headers, Some("s3cr3t-token")),
                Err(AppError::Unauthorized(_))
            ));
        }
    }

    #[test]
    fn disabled_when_no_token_is_configured() {
        let headers = bearer_headers("Bearer anything");
        assert!(matches!(
            verify_ingest_auth(&headers, None),
            Err(AppError::ServiceUnavailable(_))
        ));
    }

    #[test]
    fn constant_time_equality_compares_full_content() {
        assert!(constant_time_token_eq(b"abc", b"abc"));
        assert!(!constant_time_token_eq(b"abc", b"abd"));
        assert!(!constant_time_token_eq(b"abc", b"abcd"));
        assert!(!constant_time_token_eq(b"", b"a"));
        assert!(constant_time_token_eq(b"", b""));
    }
}
