//! `POST /api/v1/ingest`: multipart CI scan ingestion.

use axum::extract::multipart::{Multipart, MultipartError};
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::Serialize;

use crate::api::auth::verify_ingest_auth;
use crate::api::AppState;
use crate::db::{IngestInput, IngestOutcome};
use crate::engine::coverage_parser::parse_coverage;
use crate::engine::diff_parser::parse_unified_diff;
use crate::engine::gate_evaluator::{GateStatus, IssueCounts};
use crate::engine::glob_matcher::GlobMatcher;
use crate::engine::sarif_parser::parse_sarif;
use crate::error::AppError;

#[derive(Default)]
struct RawFields {
    project_slug: Option<String>,
    project_name: Option<String>,
    branch: Option<String>,
    commit_sha: Option<String>,
    default_branch: Option<String>,
    pull_request_id: Option<String>,
    diff: Option<String>,
    sarif: Vec<String>,
    coverage: Vec<String>,
    analysis_exclusions: Option<String>,
    coverage_exclusions: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestResponse {
    success: bool,
    scan_id: String,
    status: GateStatus,
    coverage_percent: Option<f64>,
    issue_counts: IssueCounts,
    has_diff: bool,
    new_coverage_percent: Option<f64>,
    new_issue_counts: IssueCounts,
    quality_gate: QualityGateResponse,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QualityGateResponse {
    name: String,
    min_new_coverage: Option<f64>,
    max_new_errors: Option<u32>,
    min_coverage: Option<f64>,
    max_errors: Option<u32>,
}

impl IngestResponse {
    fn from_outcome(outcome: IngestOutcome) -> Self {
        let IngestOutcome {
            scan_id,
            quality_gate,
            report,
        } = outcome;
        Self {
            success: true,
            scan_id,
            status: report.status,
            coverage_percent: report.coverage_percent,
            issue_counts: report.issue_counts,
            has_diff: report.has_diff,
            new_coverage_percent: report.new_coverage_percent,
            new_issue_counts: report.new_issue_counts,
            quality_gate: QualityGateResponse {
                name: quality_gate.name,
                min_new_coverage: quality_gate.min_new_coverage,
                max_new_errors: quality_gate.max_new_errors,
                min_coverage: quality_gate.min_coverage,
                max_errors: quality_gate.max_errors,
            },
        }
    }
}

/// Handles one CI scan submission.
pub async fn ingest_scan(
    State(state): State<AppState>,
    headers: HeaderMap,
    multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>,
) -> Result<(StatusCode, Json<IngestResponse>), AppError> {
    verify_ingest_auth(&headers, state.ingest_token.as_deref())?;

    let mut multipart = multipart
        .map_err(|_| AppError::BadRequest("invalid multipart/form-data request".to_string()))?;
    let fields = read_fields(&mut multipart).await?;
    let input = build_ingest_input(fields)?;
    let outcome = state.db.ingest_scan(input).await?;

    Ok((
        StatusCode::CREATED,
        Json(IngestResponse::from_outcome(outcome)),
    ))
}

async fn read_fields(multipart: &mut Multipart) -> Result<RawFields, AppError> {
    let mut fields = RawFields::default();

    while let Some(field) = multipart.next_field().await.map_err(multipart_error)? {
        let Some(name) = field.name().map(str::to_owned) else {
            let _ = field.bytes().await.map_err(multipart_error)?;
            continue;
        };

        let is_scalar = matches!(
            name.as_str(),
            "projectSlug"
                | "projectName"
                | "branch"
                | "commitSha"
                | "defaultBranch"
                | "pullRequestId"
                | "analysisExclusions"
                | "coverageExclusions"
        );
        if is_scalar {
            let value = field.text().await.map_err(multipart_error)?;
            match name.as_str() {
                "projectSlug" => set_once(&mut fields.project_slug, &name, value)?,
                "projectName" => set_once(&mut fields.project_name, &name, value)?,
                "branch" => set_once(&mut fields.branch, &name, value)?,
                "commitSha" => set_once(&mut fields.commit_sha, &name, value)?,
                "defaultBranch" => set_once(&mut fields.default_branch, &name, value)?,
                "pullRequestId" => set_once(&mut fields.pull_request_id, &name, value)?,
                "analysisExclusions" => set_once(&mut fields.analysis_exclusions, &name, value)?,
                "coverageExclusions" => set_once(&mut fields.coverage_exclusions, &name, value)?,
                _ => unreachable!("scalar field match is exhaustive"),
            }
            continue;
        }

        match name.as_str() {
            "diff" => {
                let value = field.text().await.map_err(multipart_error)?;
                set_once(&mut fields.diff, &name, value)?;
            }
            "sarif" => {
                fields
                    .sarif
                    .push(field.text().await.map_err(multipart_error)?);
            }
            "coverage" => {
                fields
                    .coverage
                    .push(field.text().await.map_err(multipart_error)?);
            }
            _ => {
                // Unknown fields are ignored but must be drained to reach the next part.
                let _ = field.bytes().await.map_err(multipart_error)?;
            }
        }
    }

    Ok(fields)
}

fn set_once(slot: &mut Option<String>, field: &str, value: String) -> Result<(), AppError> {
    if slot.is_some() {
        return Err(AppError::BadRequest(format!("duplicate field `{field}`")));
    }
    *slot = Some(value);
    Ok(())
}

fn multipart_error(error: MultipartError) -> AppError {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        AppError::PayloadTooLarge("multipart payload exceeds the allowed limit".to_string())
    } else {
        AppError::BadRequest(format!("invalid multipart payload: {}", error.body_text()))
    }
}

fn build_ingest_input(fields: RawFields) -> Result<IngestInput, AppError> {
    let project_slug = required_text(fields.project_slug, "projectSlug", 255)?;
    let project_name = optional_text(fields.project_name, "projectName", 255)?
        .unwrap_or_else(|| project_slug.clone());
    let branch = required_text(fields.branch, "branch", 255)?;
    let commit_sha = parse_commit_sha(fields.commit_sha)?;
    let default_branch = optional_text(fields.default_branch, "defaultBranch", 255)?
        .unwrap_or_else(|| "main".to_string());
    let pull_request_id = optional_text(fields.pull_request_id, "pullRequestId", 255)?;

    let diff = parse_unified_diff(fields.diff.as_deref().unwrap_or_default());

    let mut issues = Vec::new();
    for (index, document) in fields.sarif.iter().enumerate() {
        let parsed = parse_sarif(document).map_err(|error| {
            AppError::BadRequest(format!("invalid SARIF document #{}: {error}", index + 1))
        })?;
        issues.extend(parsed);
    }

    let mut coverages = Vec::new();
    for (index, document) in fields.coverage.iter().enumerate() {
        let parsed = parse_coverage(document).map_err(|error| {
            AppError::BadRequest(format!("invalid coverage document #{}: {error}", index + 1))
        })?;
        coverages.extend(parsed);
    }

    let analysis_exclusions_override = fields
        .analysis_exclusions
        .map(|raw| parse_exclusion_patterns("analysisExclusions", &raw))
        .transpose()?;
    if let Some(patterns) = &analysis_exclusions_override {
        validate_patterns("analysisExclusions", patterns)?;
    }

    let coverage_exclusions_override = fields
        .coverage_exclusions
        .map(|raw| parse_exclusion_patterns("coverageExclusions", &raw))
        .transpose()?;
    if let Some(patterns) = &coverage_exclusions_override {
        validate_patterns("coverageExclusions", patterns)?;
    }

    Ok(IngestInput {
        project_slug,
        project_name,
        default_branch,
        branch,
        commit_sha,
        pull_request_id,
        diff,
        issues,
        coverages,
        analysis_exclusions_override,
        coverage_exclusions_override,
    })
}

fn required_text(value: Option<String>, field: &str, max_chars: usize) -> Result<String, AppError> {
    let Some(raw) = value else {
        return Err(AppError::BadRequest(format!(
            "missing required field `{field}`"
        )));
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::BadRequest(format!(
            "missing required field `{field}`"
        )));
    }
    check_text(field, trimmed, max_chars)?;
    Ok(trimmed.to_string())
}

fn optional_text(
    value: Option<String>,
    field: &str,
    max_chars: usize,
) -> Result<Option<String>, AppError> {
    let Some(raw) = value else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    check_text(field, trimmed, max_chars)?;
    Ok(Some(trimmed.to_string()))
}

fn check_text(field: &str, value: &str, max_chars: usize) -> Result<(), AppError> {
    if value.contains('\0') {
        return Err(AppError::BadRequest(format!(
            "field `{field}` must not contain NUL characters"
        )));
    }
    if value.chars().count() > max_chars {
        return Err(AppError::BadRequest(format!(
            "field `{field}` exceeds {max_chars} characters"
        )));
    }
    Ok(())
}

fn parse_commit_sha(value: Option<String>) -> Result<String, AppError> {
    let Some(raw) = value else {
        return Err(AppError::BadRequest(
            "missing required field `commitSha`".to_string(),
        ));
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::BadRequest(
            "missing required field `commitSha`".to_string(),
        ));
    }
    if trimmed.len() != 40 || !trimmed.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::BadRequest(
            "field `commitSha` must be a 40-character hexadecimal commit SHA".to_string(),
        ));
    }
    Ok(trimmed.to_ascii_lowercase())
}

/// Parses exclusion overrides given either as a JSON string array or as
/// comma/newline-separated text.
fn parse_exclusion_patterns(field: &str, raw: &str) -> Result<Vec<String>, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    if trimmed.starts_with('[') {
        let patterns: Vec<String> = serde_json::from_str(trimmed).map_err(|error| {
            AppError::BadRequest(format!(
                "field `{field}` must be a JSON array of strings: {error}"
            ))
        })?;
        return Ok(clean_patterns(patterns));
    }

    if trimmed.starts_with('"') {
        let pattern: String = serde_json::from_str(trimmed).map_err(|error| {
            AppError::BadRequest(format!("field `{field}` contains invalid JSON: {error}"))
        })?;
        return Ok(clean_patterns(vec![pattern]));
    }

    let patterns = trimmed
        .split([',', '\n'])
        .map(str::to_string)
        .collect::<Vec<_>>();
    Ok(clean_patterns(patterns))
}

fn clean_patterns(patterns: Vec<String>) -> Vec<String> {
    patterns
        .into_iter()
        .map(|pattern| pattern.trim().to_string())
        .filter(|pattern| !pattern.is_empty())
        .collect()
}

fn validate_patterns(field: &str, patterns: &[String]) -> Result<(), AppError> {
    GlobMatcher::new(patterns).map_err(|error| {
        AppError::BadRequest(format!("invalid `{field}` glob pattern: {error}"))
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exclusion_patterns_accept_json_and_text_forms() {
        assert_eq!(
            parse_exclusion_patterns("x", r#"["**/*.sql", " tests/** "]"#).unwrap(),
            vec!["**/*.sql", "tests/**"]
        );
        assert_eq!(
            parse_exclusion_patterns("x", "**/*.sql,\n tests/**\n").unwrap(),
            vec!["**/*.sql", "tests/**"]
        );
        assert_eq!(
            parse_exclusion_patterns("x", r#""src/generated/**""#).unwrap(),
            vec!["src/generated/**"]
        );
        assert!(parse_exclusion_patterns("x", "  ").unwrap().is_empty());
    }

    #[test]
    fn exclusion_patterns_reject_malformed_json_arrays() {
        assert!(matches!(
            parse_exclusion_patterns("analysisExclusions", r#"["src/**""#),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            parse_exclusion_patterns("analysisExclusions", "[1, 2]"),
            Err(AppError::BadRequest(_))
        ));
    }

    #[test]
    fn commit_sha_must_be_40_hex_characters() {
        let sha = "ABCDEF0123456789ABCDEF0123456789ABCDEF01";
        assert_eq!(
            parse_commit_sha(Some(sha.to_string())).unwrap(),
            sha.to_ascii_lowercase()
        );
        assert!(matches!(
            parse_commit_sha(Some("abc123".to_string())),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            parse_commit_sha(Some("z".repeat(40))),
            Err(AppError::BadRequest(_))
        ));
        assert!(matches!(
            parse_commit_sha(None),
            Err(AppError::BadRequest(_))
        ));
    }

    #[test]
    fn required_and_optional_text_fields_are_trimmed_and_bounded() {
        assert_eq!(
            required_text(Some(" core-api ".to_string()), "projectSlug", 255).unwrap(),
            "core-api"
        );
        assert!(matches!(
            required_text(Some("   ".to_string()), "projectSlug", 255),
            Err(AppError::BadRequest(_))
        ));
        assert_eq!(
            optional_text(Some("  ".to_string()), "projectName", 255).unwrap(),
            None
        );
        assert!(matches!(
            required_text(Some("a".repeat(256)), "projectSlug", 255),
            Err(AppError::BadRequest(_))
        ));
    }
}
