//! CI ingestion and local admin authentication.

use axum::http::header::AUTHORIZATION;
use axum::http::HeaderMap;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use argon2::password_hash::{PasswordHasher, PasswordVerifier};
use argon2::Argon2;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;

use crate::error::AppError;

/// Local admin credentials verified with HTTP Basic and Argon2id.
///
/// The plaintext password is never stored: it is hashed once at startup with a
/// random salt and only the resulting PHC string is kept in memory.
#[derive(Clone)]
pub struct AdminAuth {
    username: String,
    password_hash: String,
}

impl AdminAuth {
    /// Builds the admin authenticator from the configured credentials.
    ///
    /// Both values must be provided together; an incomplete pair is a startup
    /// configuration error rather than a silently disabled admin API.
    pub fn from_parts(
        username: Option<&str>,
        password: Option<&str>,
    ) -> anyhow::Result<Option<Self>> {
        match (username, password) {
            (None, None) => Ok(None),
            (Some(username), Some(password)) => {
                let username = username.trim();
                if username.is_empty() {
                    anyhow::bail!("FERRUMQ_ADMIN_USER must not be blank");
                }
                if password.is_empty() {
                    anyhow::bail!("FERRUMQ_ADMIN_PASSWORD must not be empty");
                }

                let password_hash = Argon2::default()
                    .hash_password(password.as_bytes())
                    .map_err(|error| anyhow::anyhow!("failed to hash admin password: {error}"))?
                    .to_string();

                Ok(Some(Self {
                    username: username.to_string(),
                    password_hash,
                }))
            }
            _ => anyhow::bail!(
                "FERRUMQ_ADMIN_USER and FERRUMQ_ADMIN_PASSWORD must be configured together"
            ),
        }
    }

    /// Verifies `Authorization: Basic <base64(user:password)>`.
    ///
    /// Both the username comparison and the Argon2id password verification are
    /// always executed so a wrong username does not skip the costly hash check.
    pub fn verify(&self, headers: &HeaderMap) -> Result<(), AppError> {
        let header = headers
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| AppError::Unauthorized("missing admin credentials".to_string()))?;

        let (scheme, encoded) = header
            .split_once(' ')
            .ok_or_else(|| AppError::Unauthorized("invalid Authorization header".to_string()))?;

        if !scheme.eq_ignore_ascii_case("basic")
            || encoded.is_empty()
            || encoded.bytes().any(|byte| byte.is_ascii_whitespace())
        {
            return Err(AppError::Unauthorized(
                "invalid Authorization header".to_string(),
            ));
        }

        let decoded = BASE64_STANDARD
            .decode(encoded)
            .map_err(|_| AppError::Unauthorized("invalid Authorization header".to_string()))?;
        let decoded = String::from_utf8(decoded)
            .map_err(|_| AppError::Unauthorized("invalid Authorization header".to_string()))?;
        let (username, password) = decoded
            .split_once(':')
            .ok_or_else(|| AppError::Unauthorized("invalid Authorization header".to_string()))?;

        let username_matches =
            constant_time_token_eq(username.as_bytes(), self.username.as_bytes());
        let password_matches = Argon2::default()
            .verify_password(password.as_bytes(), self.password_hash.as_str())
            .is_ok();

        if username_matches && password_matches {
            Ok(())
        } else {
            Err(AppError::Unauthorized(
                "invalid admin credentials".to_string(),
            ))
        }
    }
}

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

    fn basic_headers(username: &str, password: &str) -> HeaderMap {
        let encoded = BASE64_STANDARD.encode(format!("{username}:{password}"));
        bearer_headers(&format!("Basic {encoded}"))
    }

    #[test]
    fn admin_auth_hashes_password_with_argon2id_and_accepts_valid_basic() {
        let auth = AdminAuth::from_parts(Some("admin"), Some("p4ss:word"))
            .expect("valid credentials")
            .expect("admin auth configured");
        assert!(
            auth.password_hash.starts_with("$argon2id$"),
            "unexpected PHC string: {}",
            auth.password_hash
        );
        assert!(
            auth.verify(&basic_headers("admin", "p4ss:word")).is_ok(),
            "valid credentials should be accepted"
        );
        // Scheme is case-insensitive and password may contain colons.
        let encoded = BASE64_STANDARD.encode("admin:p4ss:word");
        assert!(auth
            .verify(&bearer_headers(&format!("basic {encoded}")))
            .is_ok());
    }

    #[test]
    fn admin_auth_rejects_wrong_or_malformed_credentials() {
        let auth = AdminAuth::from_parts(Some("admin"), Some("correct-password"))
            .expect("valid credentials")
            .expect("admin auth configured");

        assert!(matches!(
            auth.verify(&HeaderMap::new()),
            Err(AppError::Unauthorized(_))
        ));
        assert!(matches!(
            auth.verify(&basic_headers("admin", "wrong-password")),
            Err(AppError::Unauthorized(_))
        ));
        assert!(matches!(
            auth.verify(&basic_headers("other", "correct-password")),
            Err(AppError::Unauthorized(_))
        ));
        for value in [
            "Basic ***not-base64***",
            "Basic ",
            "Bearer abc",
            "Basic invalid",
        ] {
            assert!(
                matches!(
                    auth.verify(&bearer_headers(value)),
                    Err(AppError::Unauthorized(_))
                ),
                "value `{value}` should be rejected"
            );
        }
        let no_colon = BASE64_STANDARD.encode("admin-only");
        assert!(matches!(
            auth.verify(&bearer_headers(&format!("Basic {no_colon}"))),
            Err(AppError::Unauthorized(_))
        ));
    }

    #[test]
    fn admin_auth_requires_both_credentials_together() {
        assert!(AdminAuth::from_parts(None, None)
            .expect("disabled auth is valid")
            .is_none());
        assert!(AdminAuth::from_parts(Some("admin"), None).is_err());
        assert!(AdminAuth::from_parts(None, Some("password")).is_err());
    }
}
