//! `GET /api/v1/source`: raw source and git-blame annotations for a scan file.

use axum::extract::rejection::QueryRejection;
use axum::extract::{Query, State};
use axum::http::HeaderMap;
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::api::{require_admin, AppState};
use crate::error::AppError;
use crate::scm::{normalize_source_path, BlameRange, ScmError};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceQuery {
    pub scan_id: Option<String>,
    pub file_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceResponse {
    pub scan_id: String,
    pub file_path: String,
    pub commit_sha: String,
    pub provider: String,
    pub project_path: String,
    pub content: String,
    pub blame: Vec<BlameRange>,
    pub blame_available: bool,
}

pub async fn get_source(
    State(state): State<AppState>,
    headers: HeaderMap,
    query: Result<Query<SourceQuery>, QueryRejection>,
) -> Result<Json<SourceResponse>, AppError> {
    require_admin(&state, &headers)?;

    let Query(query) = query.map_err(|rejection| {
        AppError::BadRequest(format!(
            "invalid query parameters: {}",
            rejection.body_text()
        ))
    })?;
    let scan_id = required_query(query.scan_id, "scanId", 128)?;
    let raw_file_path = required_query(query.file_path, "filePath", 1024)?;
    let file_path = normalize_source_path(&raw_file_path)
        .map_err(|error| AppError::BadRequest(format!("field `filePath` is invalid: {error}")))?;

    let context = state
        .db
        .get_scan_source_context(&scan_id)
        .await
        .map_err(AppError::Internal)?
        .ok_or_else(|| AppError::NotFound(format!("scan {scan_id}")))?;

    let scm = state.scm.as_ref().ok_or_else(|| {
        AppError::ServiceUnavailable("SCM source provider is not configured".to_string())
    })?;
    let project_path = context.scm_project_path.ok_or_else(|| {
        AppError::Conflict(format!(
            "project `{}` has no SCM project path configured",
            context.project_slug
        ))
    })?;

    let source = scm
        .fetch_source(&project_path, &file_path, &context.commit_sha)
        .await
        .map_err(|error| match error {
            ScmError::NotFound(_) => AppError::NotFound(format!(
                "source file `{file_path}` at commit {}",
                context.commit_sha
            )),
            other => AppError::BadGateway(other.to_string()),
        })?;

    Ok(Json(SourceResponse {
        scan_id: context.scan_id,
        file_path,
        commit_sha: context.commit_sha,
        provider: scm.provider().as_str().to_string(),
        project_path,
        content: source.content,
        blame: source.blame,
        blame_available: source.blame_available,
    }))
}

fn required_query(value: Option<String>, name: &str, max_chars: usize) -> Result<String, AppError> {
    let Some(raw) = value else {
        return Err(AppError::BadRequest(format!(
            "missing required query parameter `{name}`"
        )));
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::BadRequest(format!(
            "missing required query parameter `{name}`"
        )));
    }
    if trimmed.chars().count() > max_chars {
        return Err(AppError::BadRequest(format!(
            "query parameter `{name}` exceeds {max_chars} characters"
        )));
    }
    if trimmed
        .chars()
        .any(|character| character.is_control() || character == '\0')
    {
        return Err(AppError::BadRequest(format!(
            "query parameter `{name}` must not contain control characters"
        )));
    }
    Ok(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_validation_trims_and_rejects_invalid_values() {
        assert_eq!(
            required_query(Some("  scan-1  ".to_string()), "scanId", 128).unwrap(),
            "scan-1"
        );
        assert!(required_query(None, "scanId", 128).is_err());
        assert!(required_query(Some("   ".to_string()), "scanId", 128).is_err());
        assert!(required_query(Some("a\0b".to_string()), "scanId", 128).is_err());
        assert!(required_query(Some("a".repeat(129)), "scanId", 128).is_err());
    }
}
