//! Shared HTTP client and provider dispatch for SCM forges.

use std::fmt;
use std::time::Duration;

use reqwest::header::HeaderValue;
use reqwest::{Client, RequestBuilder, Response, Url};

use super::{
    gitea, github, gitlab, normalize_project_path, normalize_source_path, ScmError, ScmProvider,
    SourceFile,
};
use crate::config::Config;

#[derive(Clone)]
pub struct ScmClient {
    provider: ScmProvider,
    base_url: Url,
    token: Option<String>,
    http: Client,
}

impl fmt::Debug for ScmClient {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ScmClient")
            .field("provider", &self.provider)
            .field("base_url", &self.base_url.as_str())
            .field("token", &self.token.as_ref().map(|_| "<redacted>"))
            .finish()
    }
}

impl ScmClient {
    /// Builds a client from the process configuration, if SCM is enabled.
    pub fn from_config(config: &Config) -> anyhow::Result<Option<Self>> {
        let Some(raw_type) = config.scm_type.as_deref() else {
            return Ok(None);
        };
        let provider = ScmProvider::parse(raw_type)
            .ok_or_else(|| anyhow::anyhow!("unsupported SCM type `{raw_type}`"))?;
        let base_url = config
            .scm_url
            .as_deref()
            .ok_or_else(|| anyhow::anyhow!("FERRUMQ_SCM_URL is required when SCM is enabled"))?;
        let client = Self::new(provider, base_url, config.scm_token.clone())?;
        Ok(Some(client))
    }

    /// Builds a client for one forge provider.
    pub fn new(
        provider: ScmProvider,
        base_url: &str,
        token: Option<String>,
    ) -> Result<Self, ScmError> {
        let mut parsed = Url::parse(base_url.trim())
            .map_err(|error| ScmError::Config(format!("invalid SCM URL: {error}")))?;
        if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
            return Err(ScmError::Config(
                "SCM URL must be an absolute http(s) URL".to_string(),
            ));
        }
        if !parsed.username().is_empty() || parsed.password().is_some() {
            return Err(ScmError::Config(
                "SCM URL must not embed credentials; use FERRUMQ_SCM_TOKEN".to_string(),
            ));
        }
        if parsed.query().is_some() || parsed.fragment().is_some() {
            return Err(ScmError::Config(
                "SCM URL must not contain a query string or fragment".to_string(),
            ));
        }
        // Remove a trailing slash while preserving any base path.
        if parsed.path().len() > 1 && parsed.path().ends_with('/') {
            let trimmed = parsed.path().trim_end_matches('/').to_string();
            parsed.set_path(&trimmed);
        }

        let token = token.and_then(|value| {
            let trimmed = value.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        });
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(20))
            .user_agent(format!("ferrumq/{}", env!("CARGO_PKG_VERSION")))
            .build()?;

        Ok(Self {
            provider,
            base_url: parsed,
            token,
            http,
        })
    }

    pub fn provider(&self) -> ScmProvider {
        self.provider
    }

    pub fn base_url(&self) -> &Url {
        &self.base_url
    }

    /// Resolves a unified diff between `base` and `head` using the forge
    /// compare API (merge-base semantics).
    pub async fn compare(
        &self,
        project_path: &str,
        base: &str,
        head: &str,
    ) -> Result<String, ScmError> {
        let project_path =
            normalize_project_path(Some(self.provider), project_path).map_err(ScmError::Config)?;
        let base = normalize_ref("base", base)?;
        let head = normalize_ref("head", head)?;
        let token = self.token.as_deref();

        match self.provider {
            ScmProvider::GitLab => {
                gitlab::compare(
                    &self.http,
                    &self.base_url,
                    token,
                    &project_path,
                    &base,
                    &head,
                )
                .await
            }
            ScmProvider::GitHub => {
                github::compare(
                    &self.http,
                    &self.base_url,
                    token,
                    &project_path,
                    &base,
                    &head,
                )
                .await
            }
            ScmProvider::Gitea => {
                gitea::compare(
                    &self.http,
                    &self.base_url,
                    token,
                    &project_path,
                    &base,
                    &head,
                )
                .await
            }
        }
    }

    /// Fetches a raw source file and optional git-blame annotations for the
    /// given commit.
    pub async fn fetch_source(
        &self,
        project_path: &str,
        file_path: &str,
        commit_sha: &str,
    ) -> Result<SourceFile, ScmError> {
        let project_path =
            normalize_project_path(Some(self.provider), project_path).map_err(ScmError::Config)?;
        let file_path = normalize_source_path(file_path).map_err(ScmError::Config)?;
        let commit_sha = normalize_ref("commit", commit_sha)?;
        let token = self.token.as_deref();

        match self.provider {
            ScmProvider::GitLab => {
                gitlab::fetch_source(
                    &self.http,
                    &self.base_url,
                    token,
                    &project_path,
                    &file_path,
                    &commit_sha,
                )
                .await
            }
            ScmProvider::GitHub => {
                github::fetch_source(
                    &self.http,
                    &self.base_url,
                    token,
                    &project_path,
                    &file_path,
                    &commit_sha,
                )
                .await
            }
            ScmProvider::Gitea => {
                gitea::fetch_source(
                    &self.http,
                    &self.base_url,
                    token,
                    &project_path,
                    &file_path,
                    &commit_sha,
                )
                .await
            }
        }
    }
}

fn normalize_ref(name: &str, raw: &str) -> Result<String, ScmError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ScmError::Config(format!(
            "SCM reference `{name}` must not be empty"
        )));
    }
    if trimmed.chars().count() > 255
        || trimmed
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(ScmError::Config(format!(
            "SCM reference `{name}` is invalid"
        )));
    }
    Ok(trimmed.to_string())
}

/// Builds a URL by appending percent-encoded path segments to a base URL.
pub(crate) fn url_with_segments(base: &Url, segments: &[&str]) -> Result<Url, ScmError> {
    let mut url = base.clone();
    let mut path = url
        .path_segments_mut()
        .map_err(|_| ScmError::Config("SCM URL cannot be used as a base URL".to_string()))?;
    path.pop_if_empty();
    for segment in segments {
        path.push(segment);
    }
    drop(path);
    Ok(url)
}

/// Adds an authorization-style header when a token value is present.
pub(crate) fn apply_header(
    builder: RequestBuilder,
    header: &'static str,
    value: Option<String>,
) -> Result<RequestBuilder, ScmError> {
    match value {
        Some(value) => {
            let header_value = HeaderValue::from_str(&value).map_err(|_| {
                ScmError::Config(format!("SCM token cannot be used in the `{header}` header"))
            })?;
            Ok(builder.header(header, header_value))
        }
        None => Ok(builder),
    }
}

/// Converts an HTTP response to text, mapping non-success statuses cleanly.
pub(crate) async fn response_text(
    response: Response,
    not_found_resource: &str,
) -> Result<String, ScmError> {
    let status = response.status();
    if status.is_success() {
        return Ok(response.text().await?);
    }

    let body = response.text().await.unwrap_or_default();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err(ScmError::NotFound(not_found_resource.to_string()));
    }

    let mut message = body.split_whitespace().collect::<Vec<_>>().join(" ");
    if message.chars().count() > 300 {
        message = message.chars().take(300).collect::<String>() + "...";
    }
    if message.is_empty() {
        message = status
            .canonical_reason()
            .unwrap_or("unexpected response")
            .to_string();
    }
    Err(ScmError::Status {
        status: status.as_u16(),
        message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_builder_percent_encodes_segments() {
        let base = Url::parse("https://gitlab.example.com/").expect("valid URL");
        let url = url_with_segments(&base, &["api", "v4", "projects", "group/repo", "file"])
            .expect("URL should build");
        assert_eq!(
            url.as_str(),
            "https://gitlab.example.com/api/v4/projects/group%2Frepo/file"
        );
    }

    #[test]
    fn url_builder_preserves_base_path_without_trailing_slash() {
        let base = Url::parse("https://host.example.com/gitlab").expect("valid URL");
        let url = url_with_segments(&base, &["api", "v4"]).expect("URL should build");
        assert_eq!(url.as_str(), "https://host.example.com/gitlab/api/v4");
    }

    #[test]
    fn rejects_unsafe_base_urls() {
        for raw in [
            "not-a-url",
            "ftp://example.com",
            "https://user:pass@example.com",
            "https://example.com?token=x",
            "https://example.com#fragment",
        ] {
            assert!(
                ScmClient::new(ScmProvider::GitLab, raw, None).is_err(),
                "{raw:?}"
            );
        }
    }

    #[test]
    fn debug_output_redacts_token() {
        let client = ScmClient::new(
            ScmProvider::GitHub,
            "https://github.com",
            Some("super-secret".to_string()),
        )
        .expect("valid client");
        let debug = format!("{client:?}");
        assert!(debug.contains("<redacted>"));
        assert!(!debug.contains("super-secret"));
    }
}
