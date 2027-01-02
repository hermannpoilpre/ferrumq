//! Source control forge connectors (GitLab, GitHub, Gitea).
//!
//! The SCM layer resolves unified diffs for automatic diff detection and
//! retrieves source files with optional git-blame annotations.

pub mod client;
pub mod gitea;
pub mod github;
pub mod gitlab;

pub use client::ScmClient;

use std::fmt;

use serde::Serialize;
use thiserror::Error;

use crate::engine::normalize_path;

pub const MAX_PROJECT_PATH_CHARS: usize = 255;
pub const MAX_SOURCE_PATH_CHARS: usize = 1024;
pub const FERRUMQ_COMMIT_STATUS_NAME: &str = "ferrumq/quality-gate";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScmProvider {
    GitLab,
    GitHub,
    Gitea,
}

impl ScmProvider {
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "gitlab" => Some(Self::GitLab),
            "github" => Some(Self::GitHub),
            "gitea" => Some(Self::Gitea),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::GitLab => "gitlab",
            Self::GitHub => "github",
            Self::Gitea => "gitea",
        }
    }
}

impl fmt::Display for ScmProvider {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Error)]
pub enum ScmError {
    #[error("invalid SCM configuration: {0}")]
    Config(String),
    #[error("SCM request failed: {0}")]
    Request(#[from] reqwest::Error),
    #[error("SCM provider returned HTTP {status}: {message}")]
    Status { status: u16, message: String },
    #[error("SCM resource not found: {0}")]
    NotFound(String),
    #[error("invalid SCM response: {0}")]
    Decode(String),
    #[error("incomplete SCM comparison: {0}")]
    Incomplete(String),
}

/// A contiguous line range attributed to one commit by git blame.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameRange {
    pub starting_line: u32,
    pub ending_line: u32,
    pub commit_sha: String,
    pub author_name: Option<String>,
    pub committed_at: Option<String>,
}

/// Raw file content and blame information retrieved from a forge.
#[derive(Debug, Clone)]
pub struct SourceFile {
    pub content: String,
    pub blame: Vec<BlameRange>,
    pub blame_available: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommitStatusState {
    Pending,
    Success,
    Failed,
}

impl CommitStatusState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Success => "success",
            Self::Failed => "failed",
        }
    }
}

/// One commit status publication request.
#[derive(Debug, Clone)]
pub struct CommitStatusUpdate<'a> {
    pub state: CommitStatusState,
    pub project_path: &'a str,
    pub commit_sha: &'a str,
    pub ref_name: Option<&'a str>,
    pub description: Option<&'a str>,
    pub target_url: Option<&'a str>,
    pub coverage: Option<f64>,
    pub pipeline_id: Option<i64>,
}

/// Merge request metadata needed before decorating its commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeRequestInfo {
    pub state: String,
    pub sha: String,
}

/// Validates and normalizes a forge project path (`owner/repo`,
/// `group/subgroup/project`).
pub fn normalize_project_path(provider: Option<ScmProvider>, raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_matches('/');
    if trimmed.is_empty() {
        return Err("path must not be empty".to_string());
    }
    if trimmed.chars().count() > MAX_PROJECT_PATH_CHARS {
        return Err(format!(
            "path must be at most {MAX_PROJECT_PATH_CHARS} characters"
        ));
    }
    if trimmed
        .chars()
        .any(|character| character.is_control() || character == '\0')
    {
        return Err("path must not contain control characters".to_string());
    }

    let segments: Vec<&str> = trimmed.split('/').collect();
    if segments
        .iter()
        .any(|segment| segment.is_empty() || *segment == "." || *segment == "..")
    {
        return Err("path must contain non-empty path segments without `.` or `..`".to_string());
    }
    if segments
        .iter()
        .any(|segment| segment.chars().any(char::is_whitespace) || segment.contains('\\'))
    {
        return Err("path must not contain whitespace or backslashes".to_string());
    }

    if let Some(provider) = provider {
        match provider {
            ScmProvider::GitHub | ScmProvider::Gitea if segments.len() != 2 => {
                return Err(format!(
                    "path must have the form `owner/repo` for {provider}"
                ));
            }
            ScmProvider::GitLab if segments.len() < 2 => {
                return Err(format!(
                    "path must have the form `group/project` for {provider}"
                ));
            }
            _ => {}
        }
    } else if segments.len() < 2 {
        return Err(
            "path must contain at least two segments, for example `owner/repo`".to_string(),
        );
    }

    Ok(segments.join("/"))
}

/// Validates and normalizes a repository-relative source file path.
pub fn normalize_source_path(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("path must not be empty".to_string());
    }
    if trimmed.chars().count() > MAX_SOURCE_PATH_CHARS {
        return Err(format!(
            "path must be at most {MAX_SOURCE_PATH_CHARS} characters"
        ));
    }
    if trimmed
        .chars()
        .any(|character| character.is_control() || character == '\0')
    {
        return Err("path must not contain control characters".to_string());
    }

    let replaced = trimmed.replace('\\', "/");
    let mut relative = replaced.as_str();
    while let Some(rest) = relative.strip_prefix("./") {
        relative = rest;
    }
    if relative.split('/').any(|segment| segment.is_empty()) {
        return Err("path must not contain empty segments".to_string());
    }
    if relative
        .split('/')
        .any(|segment| segment == "." || segment == "..")
    {
        return Err("path must not contain `.` or `..` segments".to_string());
    }

    let normalized = normalize_path(relative);
    if normalized.is_empty() {
        return Err("path must not be empty".to_string());
    }
    if normalized.starts_with('/') {
        return Err("path must be relative to the repository root".to_string());
    }
    Ok(normalized)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_provider_names_case_insensitively() {
        assert_eq!(ScmProvider::parse(" GitLab "), Some(ScmProvider::GitLab));
        assert_eq!(ScmProvider::parse("GITHUB"), Some(ScmProvider::GitHub));
        assert_eq!(ScmProvider::parse("gitea"), Some(ScmProvider::Gitea));
        assert_eq!(ScmProvider::parse("bitbucket"), None);
    }

    #[test]
    fn normalizes_project_paths_per_provider() {
        assert_eq!(
            normalize_project_path(Some(ScmProvider::GitLab), "group/sub/project/").unwrap(),
            "group/sub/project"
        );
        assert_eq!(
            normalize_project_path(Some(ScmProvider::GitHub), "/owner/repo/").unwrap(),
            "owner/repo"
        );
        assert!(normalize_project_path(Some(ScmProvider::GitHub), "owner/repo/extra").is_err());
        assert!(normalize_project_path(Some(ScmProvider::Gitea), "owner").is_err());
        assert!(normalize_project_path(Some(ScmProvider::GitLab), "project").is_err());
        assert!(normalize_project_path(None, "owner/repo").is_ok());
        assert!(normalize_project_path(None, "single").is_err());
    }

    #[test]
    fn rejects_unsafe_project_paths() {
        for raw in [
            "",
            "owner//repo",
            "owner/../repo",
            "owner/./repo",
            "owner/re po",
        ] {
            assert!(normalize_project_path(None, raw).is_err(), "{raw:?}");
        }
    }

    #[test]
    fn normalizes_and_protects_source_paths() {
        assert_eq!(
            normalize_source_path("./src\\lib.rs").unwrap(),
            "src/lib.rs"
        );
        for raw in [
            "/etc/passwd",
            "../secret",
            "src/../secret",
            "src//lib.rs",
            "src/./lib.rs",
            "",
        ] {
            assert!(normalize_source_path(raw).is_err(), "{raw:?}");
        }
    }
}
