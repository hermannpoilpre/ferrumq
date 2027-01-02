//! Environment-based configuration.

use std::fmt;
use std::net::{Ipv4Addr, SocketAddr};

use thiserror::Error;

pub const DEFAULT_DATABASE_URL: &str = "sqlite://ferrumq.db";
pub const DEFAULT_PORT: u16 = 8080;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ConfigError {
    #[error("invalid FERRUMQ_PORT value `{0}`: expected an integer between 0 and 65535")]
    InvalidPort(String),
    #[error("invalid FERRUMQ_SCM_TYPE value `{0}`: expected one of gitlab, github, gitea")]
    InvalidScmType(String),
    #[error("FERRUMQ_SCM_URL is required when FERRUMQ_SCM_TYPE is set")]
    MissingScmUrl,
    #[error("invalid FERRUMQ_SCM_URL value `{0}`: expected an absolute http(s) URL without credentials, query or fragment")]
    InvalidScmUrl(String),
    #[error("invalid FERRUMQ_PUBLIC_URL value `{0}`: expected an absolute http(s) URL without credentials, query or fragment")]
    InvalidPublicUrl(String),
}

/// Runtime configuration loaded from `FERRUMQ_*` environment variables.
#[derive(Clone, PartialEq, Eq)]
pub struct Config {
    pub database_url: String,
    /// Bearer token required by the CI ingestion endpoint. `None` disables it.
    pub ingest_token: Option<String>,
    pub port: u16,
    pub scm_type: Option<String>,
    pub scm_url: Option<String>,
    pub scm_token: Option<String>,
    /// Base URL used to link GitLab commit statuses to FerrumQ pages.
    pub public_url: Option<String>,
    pub admin_user: Option<String>,
    pub admin_password: Option<String>,
}

impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redacted = |value: &Option<String>| value.as_ref().map(|_| "<redacted>");
        f.debug_struct("Config")
            .field("database_url", &self.database_url)
            .field("ingest_token", &redacted(&self.ingest_token))
            .field("port", &self.port)
            .field("scm_type", &self.scm_type)
            .field("scm_url", &self.scm_url)
            .field("scm_token", &redacted(&self.scm_token))
            .field("public_url", &self.public_url)
            .field("admin_user", &self.admin_user)
            .field("admin_password", &redacted(&self.admin_password))
            .finish()
    }
}

impl Config {
    /// Reads configuration from the process environment.
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_vars(|key| std::env::var(key).ok())
    }

    /// Reads configuration from an arbitrary key/value source (testable).
    pub fn from_vars<F>(get: F) -> Result<Self, ConfigError>
    where
        F: Fn(&str) -> Option<String>,
    {
        let database_url =
            read(get("FERRUMQ_DATABASE_URL")).unwrap_or_else(|| DEFAULT_DATABASE_URL.to_string());
        let ingest_token = read(get("FERRUMQ_INGEST_TOKEN"));

        let port = match read(get("FERRUMQ_PORT")) {
            Some(raw) => raw
                .parse::<u16>()
                .map_err(|_| ConfigError::InvalidPort(raw.clone()))?,
            None => DEFAULT_PORT,
        };

        let scm_type = match read(get("FERRUMQ_SCM_TYPE")) {
            Some(raw) => {
                let normalized = raw.to_ascii_lowercase();
                if !matches!(normalized.as_str(), "gitlab" | "github" | "gitea") {
                    return Err(ConfigError::InvalidScmType(raw));
                }
                Some(normalized)
            }
            None => None,
        };
        let scm_url = read(get("FERRUMQ_SCM_URL"));
        if let Some(url) = scm_url.as_deref() {
            validate_scm_url(url)?;
        }
        if scm_type.is_some() && scm_url.is_none() {
            return Err(ConfigError::MissingScmUrl);
        }
        let public_url = read(get("FERRUMQ_PUBLIC_URL"))
            .map(|raw| validate_public_url(&raw))
            .transpose()?;

        Ok(Self {
            database_url,
            ingest_token,
            port,
            scm_type,
            scm_url,
            scm_token: read(get("FERRUMQ_SCM_TOKEN")),
            public_url,
            admin_user: read(get("FERRUMQ_ADMIN_USER")),
            // Passwords may legitimately contain leading or trailing spaces.
            admin_password: get("FERRUMQ_ADMIN_PASSWORD").filter(|value| !value.is_empty()),
        })
    }

    /// Address the HTTP server binds to.
    pub fn bind_addr(&self) -> SocketAddr {
        SocketAddr::from((Ipv4Addr::UNSPECIFIED, self.port))
    }
}

fn read(value: Option<String>) -> Option<String> {
    value
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn validate_scm_url(raw: &str) -> Result<(), ConfigError> {
    let url = reqwest::Url::parse(raw).map_err(|_| ConfigError::InvalidScmUrl(raw.to_string()))?;
    let invalid = !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some();
    if invalid {
        return Err(ConfigError::InvalidScmUrl(raw.to_string()));
    }
    Ok(())
}

fn validate_public_url(raw: &str) -> Result<String, ConfigError> {
    let mut url =
        reqwest::Url::parse(raw).map_err(|_| ConfigError::InvalidPublicUrl(raw.to_string()))?;
    let invalid = !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some();
    if invalid {
        return Err(ConfigError::InvalidPublicUrl(raw.to_string()));
    }
    if url.path().len() > 1 && url.path().ends_with('/') {
        let trimmed = url.path().trim_end_matches('/').to_string();
        url.set_path(&trimmed);
    }
    Ok(url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn config_from(pairs: &[(&str, &str)]) -> Result<Config, ConfigError> {
        let vars: HashMap<String, String> = pairs
            .iter()
            .map(|(key, value)| (key.to_string(), value.to_string()))
            .collect();
        Config::from_vars(|key| vars.get(key).cloned())
    }

    #[test]
    fn uses_defaults_when_environment_is_empty() {
        let config = config_from(&[]).expect("defaults are valid");
        assert_eq!(config.database_url, "sqlite://ferrumq.db");
        assert_eq!(config.port, 8080);
        assert_eq!(config.ingest_token, None);
        assert_eq!(config.scm_type, None);
        assert_eq!(config.scm_url, None);
        assert_eq!(config.scm_token, None);
        assert_eq!(config.public_url, None);
        assert_eq!(config.admin_user, None);
        assert_eq!(config.admin_password, None);
    }

    #[test]
    fn reads_all_documented_variables() {
        let config = config_from(&[
            (
                "FERRUMQ_DATABASE_URL",
                "postgres://user:pass@localhost:5432/ferrumq",
            ),
            ("FERRUMQ_INGEST_TOKEN", "secret-token"),
            ("FERRUMQ_PORT", "9090"),
            ("FERRUMQ_SCM_TYPE", "GitLab"),
            ("FERRUMQ_SCM_URL", "https://gitlab.example.com"),
            ("FERRUMQ_SCM_TOKEN", "glpat-123"),
            ("FERRUMQ_PUBLIC_URL", "https://ferrumq.example.com/base/"),
            ("FERRUMQ_ADMIN_USER", "admin"),
            ("FERRUMQ_ADMIN_PASSWORD", "hunter2"),
        ])
        .expect("valid configuration");

        assert_eq!(
            config.database_url,
            "postgres://user:pass@localhost:5432/ferrumq"
        );
        assert_eq!(config.ingest_token.as_deref(), Some("secret-token"));
        assert_eq!(config.port, 9090);
        assert_eq!(config.scm_type.as_deref(), Some("gitlab"));
        assert_eq!(
            config.scm_url.as_deref(),
            Some("https://gitlab.example.com")
        );
        assert_eq!(config.scm_token.as_deref(), Some("glpat-123"));
        assert_eq!(
            config.public_url.as_deref(),
            Some("https://ferrumq.example.com/base")
        );
        assert_eq!(config.admin_user.as_deref(), Some("admin"));
        assert_eq!(config.admin_password.as_deref(), Some("hunter2"));
    }

    #[test]
    fn accepts_every_supported_scm_type_case_insensitively() {
        for (raw, expected) in [
            ("github", "github"),
            ("GITHUB", "github"),
            ("gitea", "gitea"),
            ("gitlab", "gitlab"),
        ] {
            let config = config_from(&[
                ("FERRUMQ_SCM_TYPE", raw),
                ("FERRUMQ_SCM_URL", "https://git.example.com"),
            ])
            .expect("supported SCM type");
            assert_eq!(config.scm_type.as_deref(), Some(expected));
        }
    }

    #[test]
    fn rejects_invalid_port_values() {
        for raw in ["abc", "70000", "-1", "80.5"] {
            let error = config_from(&[("FERRUMQ_PORT", raw)]).unwrap_err();
            assert_eq!(error, ConfigError::InvalidPort(raw.to_string()));
        }
    }

    #[test]
    fn rejects_unknown_scm_type() {
        let error = config_from(&[("FERRUMQ_SCM_TYPE", "bitbucket")]).unwrap_err();
        assert_eq!(error, ConfigError::InvalidScmType("bitbucket".to_string()));
    }

    #[test]
    fn requires_scm_url_when_scm_type_is_set() {
        let error = config_from(&[("FERRUMQ_SCM_TYPE", "gitlab")]).unwrap_err();
        assert_eq!(error, ConfigError::MissingScmUrl);
    }

    #[test]
    fn rejects_invalid_scm_urls() {
        for raw in [
            "not-a-url",
            "ftp://gitlab.example.com",
            "https://user:pass@gitlab.example.com",
            "https://gitlab.example.com?token=secret",
            "https://gitlab.example.com#fragment",
        ] {
            let error = config_from(&[("FERRUMQ_SCM_URL", raw)]).unwrap_err();
            assert_eq!(error, ConfigError::InvalidScmUrl(raw.to_string()));
        }
    }

    #[test]
    fn rejects_invalid_public_urls() {
        for raw in [
            "not-a-url",
            "ftp://ferrumq.example.com",
            "https://user:pass@ferrumq.example.com",
            "https://ferrumq.example.com?token=secret",
            "https://ferrumq.example.com#fragment",
        ] {
            let error = config_from(&[("FERRUMQ_PUBLIC_URL", raw)]).unwrap_err();
            assert_eq!(error, ConfigError::InvalidPublicUrl(raw.to_string()));
        }
    }

    #[test]
    fn trims_values_and_treats_blank_as_absent() {
        let config = config_from(&[
            ("FERRUMQ_DATABASE_URL", "   "),
            ("FERRUMQ_INGEST_TOKEN", "  token  "),
            ("FERRUMQ_PORT", " 8081 "),
            ("FERRUMQ_ADMIN_USER", "  admin "),
            ("FERRUMQ_ADMIN_PASSWORD", "  spaced password  "),
        ])
        .expect("valid configuration");

        assert_eq!(config.database_url, DEFAULT_DATABASE_URL);
        assert_eq!(config.ingest_token.as_deref(), Some("token"));
        assert_eq!(config.port, 8081);
        assert_eq!(config.admin_user.as_deref(), Some("admin"));
        assert_eq!(
            config.admin_password.as_deref(),
            Some("  spaced password  ")
        );
    }

    #[test]
    fn port_zero_is_allowed_for_ephemeral_binding() {
        let config = config_from(&[("FERRUMQ_PORT", "0")]).expect("valid configuration");
        assert_eq!(config.port, 0);
        assert_eq!(config.bind_addr().port(), 0);
        assert!(config.bind_addr().ip().is_unspecified());
    }

    #[test]
    fn debug_output_redacts_secrets() {
        let config = config_from(&[
            ("FERRUMQ_INGEST_TOKEN", "super-secret-ingest"),
            ("FERRUMQ_SCM_TOKEN", "super-secret-scm"),
            ("FERRUMQ_ADMIN_PASSWORD", "super-secret-password"),
        ])
        .expect("valid configuration");
        let debug = format!("{config:?}");
        assert!(debug.contains("<redacted>"));
        assert!(!debug.contains("super-secret"));
    }
}
