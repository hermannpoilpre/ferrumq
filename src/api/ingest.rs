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
use crate::scm::{normalize_project_path, CommitStatusState, CommitStatusUpdate, ScmProvider};

#[derive(Default)]
struct RawFields {
    project_slug: Option<String>,
    project_name: Option<String>,
    branch: Option<String>,
    commit_sha: Option<String>,
    pipeline_id: Option<String>,
    default_branch: Option<String>,
    pull_request_id: Option<String>,
    scm_project_path: Option<String>,
    diff: Option<String>,
    sarif: Vec<String>,
    coverage: Vec<String>,
    analysis_exclusions: Option<String>,
    coverage_exclusions: Option<String>,
}

/// Validated ingest fields before the unified diff is parsed.
struct PreparedIngest {
    project_slug: String,
    project_name: String,
    branch: String,
    commit_sha: String,
    default_branch: String,
    default_branch_explicit: bool,
    pull_request_id: Option<String>,
    pipeline_id: Option<i64>,
    scm_project_path: Option<String>,
    diff_patch: Option<String>,
    issues: Vec<crate::engine::sarif_parser::SarifIssue>,
    coverages: Vec<crate::engine::coverage_parser::FileCoverage>,
    analysis_exclusions_override: Option<Vec<String>>,
    coverage_exclusions_override: Option<Vec<String>>,
}

impl PreparedIngest {
    fn into_input(self, diff_patch: Option<&str>) -> IngestInput {
        IngestInput {
            project_slug: self.project_slug,
            project_name: self.project_name,
            default_branch: self.default_branch,
            branch: self.branch,
            commit_sha: self.commit_sha,
            pull_request_id: self.pull_request_id,
            scm_project_path: self.scm_project_path,
            diff: parse_unified_diff(diff_patch.unwrap_or_default()),
            issues: self.issues,
            coverages: self.coverages,
            analysis_exclusions_override: self.analysis_exclusions_override,
            coverage_exclusions_override: self.coverage_exclusions_override,
        }
    }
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
    let mut prepared =
        validate_ingest_fields(fields, state.scm.as_ref().map(|client| client.provider()))?;

    let diff_patch = match prepared.diff_patch.take() {
        Some(patch) => Some(patch),
        None => resolve_automatic_diff(&state, &prepared).await?,
    };
    publish_pending_merge_request_status(&state, &prepared).await?;
    let input = prepared.into_input(diff_patch.as_deref());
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
                | "pipelineId"
                | "defaultBranch"
                | "pullRequestId"
                | "scmProjectPath"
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
                "pipelineId" => set_once(&mut fields.pipeline_id, &name, value)?,
                "defaultBranch" => set_once(&mut fields.default_branch, &name, value)?,
                "pullRequestId" => set_once(&mut fields.pull_request_id, &name, value)?,
                "scmProjectPath" => set_once(&mut fields.scm_project_path, &name, value)?,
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

fn validate_ingest_fields(
    fields: RawFields,
    provider: Option<ScmProvider>,
) -> Result<PreparedIngest, AppError> {
    let project_slug = required_text(fields.project_slug, "projectSlug", 255)?;
    let project_name = optional_text(fields.project_name, "projectName", 255)?
        .unwrap_or_else(|| project_slug.clone());
    let branch = required_text(fields.branch, "branch", 255)?;
    let commit_sha = parse_commit_sha(fields.commit_sha)?;
    let pipeline_id = parse_pipeline_id(fields.pipeline_id)?;
    let explicit_default_branch = optional_text(fields.default_branch, "defaultBranch", 255)?;
    let default_branch_explicit = explicit_default_branch.is_some();
    let default_branch = explicit_default_branch.unwrap_or_else(|| "main".to_string());
    let pull_request_id = optional_text(fields.pull_request_id, "pullRequestId", 255)?;
    let scm_project_path = optional_text(fields.scm_project_path, "scmProjectPath", 255)?
        .map(|path| {
            normalize_project_path(provider, &path).map_err(|error| {
                AppError::BadRequest(format!("field `scmProjectPath` is invalid: {error}"))
            })
        })
        .transpose()?;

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

    Ok(PreparedIngest {
        project_slug,
        project_name,
        branch,
        commit_sha,
        default_branch,
        default_branch_explicit,
        pull_request_id,
        pipeline_id,
        scm_project_path,
        diff_patch: fields.diff,
        issues,
        coverages,
        analysis_exclusions_override,
        coverage_exclusions_override,
    })
}

/// Resolves a missing diff from the configured forge.
///
/// Pull requests compare the default branch merge-base with the scanned
/// commit. Other branches compare the commit of the previous scan on the same
/// branch with the current commit.
async fn resolve_automatic_diff(
    state: &AppState,
    prepared: &PreparedIngest,
) -> Result<Option<String>, AppError> {
    let Some(scm) = state.scm.as_ref() else {
        return Ok(None);
    };

    let project = state
        .db
        .get_project_by_slug(&prepared.project_slug)
        .await
        .map_err(AppError::Internal)?;
    let project_path = project
        .as_ref()
        .and_then(|project| project.scm_project_path.clone())
        .or_else(|| prepared.scm_project_path.clone());
    let Some(project_path) = project_path else {
        tracing::debug!(
            project = %prepared.project_slug,
            "project has no SCM path; skipping automatic diff resolution"
        );
        return Ok(None);
    };

    let (base_ref, head_ref) = if prepared.pull_request_id.is_some() {
        let base = if let Some(project) = project.as_ref() {
            project.default_branch.clone()
        } else if prepared.default_branch_explicit {
            prepared.default_branch.clone()
        } else {
            return Err(AppError::BadRequest(
                "pull request target branch is unknown: provide `defaultBranch` when creating the project or include an explicit `diff`"
                    .to_string(),
            ));
        };
        if base == prepared.commit_sha {
            return Ok(None);
        }
        (base, prepared.commit_sha.clone())
    } else {
        let Some(project) = project.as_ref() else {
            return Ok(None);
        };
        let Some(previous_commit) = state
            .db
            .latest_scan_commit_for_branch(&project.id, &prepared.branch)
            .await
            .map_err(AppError::Internal)?
        else {
            return Ok(None);
        };
        if previous_commit == prepared.commit_sha {
            return Ok(None);
        }
        (previous_commit, prepared.commit_sha.clone())
    };

    let diff = scm
        .compare(&project_path, &base_ref, &head_ref)
        .await
        .map_err(|error| {
            tracing::warn!(
                project = %prepared.project_slug,
                %project_path,
                %base_ref,
                %head_ref,
                %error,
                "automatic SCM diff resolution failed"
            );
            AppError::BadGateway(error.to_string())
        })?;

    tracing::info!(
        project = %prepared.project_slug,
        %base_ref,
        %head_ref,
        "resolved unified diff from SCM"
    );
    Ok(Some(diff))
}

async fn publish_pending_merge_request_status(
    state: &AppState,
    prepared: &PreparedIngest,
) -> Result<(), AppError> {
    let Some(project) = state
        .db
        .get_project_by_slug(&prepared.project_slug)
        .await
        .map_err(AppError::Internal)?
    else {
        return Ok(());
    };
    if !project.scm_mr_decoration_enabled {
        return Ok(());
    }
    let Some(pull_request_id) = prepared.pull_request_id.as_deref() else {
        return Ok(());
    };
    let Some(scm) = state.scm.as_ref() else {
        return Err(AppError::Conflict(
            "project merge request decoration is enabled but no SCM is configured".to_string(),
        ));
    };
    if scm.provider() != ScmProvider::GitLab {
        return Err(AppError::Conflict(
            "project merge request decoration requires a configured GitLab SCM".to_string(),
        ));
    }
    let Some(project_path) = project
        .scm_project_path
        .as_deref()
        .or(prepared.scm_project_path.as_deref())
    else {
        return Err(AppError::Conflict(
            "project merge request decoration is enabled but no SCM project path is configured"
                .to_string(),
        ));
    };
    let iid = parse_merge_request_iid(pull_request_id)?;

    let merge_request = scm
        .fetch_merge_request(project_path, iid)
        .await
        .map_err(|error| {
            tracing::warn!(
                project = %prepared.project_slug,
                %project_path,
                iid,
                %error,
                "failed to verify GitLab merge request before publishing pending status"
            );
            AppError::BadGateway(error.to_string())
        })?;
    if !merge_request.state.eq_ignore_ascii_case("opened") {
        tracing::info!(
            project = %prepared.project_slug,
            %project_path,
            iid,
            merge_request_state = %merge_request.state,
            "skipping GitLab pending status for a closed merge request"
        );
        return Ok(());
    }
    if !merge_request.sha.eq_ignore_ascii_case(&prepared.commit_sha) {
        tracing::warn!(
            project = %prepared.project_slug,
            %project_path,
            iid,
            expected_sha = %prepared.commit_sha,
            actual_sha = %merge_request.sha,
            "GitLab merge request head is stale"
        );
        return Err(AppError::Conflict(format!(
            "GitLab merge request !{iid} head does not match the scanned commit"
        )));
    }

    let target_url = project_page_url(state.public_url.as_deref(), &prepared.project_slug);
    scm.publish_commit_status(CommitStatusUpdate {
        state: CommitStatusState::Pending,
        project_path,
        commit_sha: &prepared.commit_sha,
        ref_name: Some(&prepared.branch),
        description: Some("FerrumQ analysis is running"),
        target_url: target_url.as_deref(),
        coverage: None,
        pipeline_id: prepared.pipeline_id,
    })
    .await
    .map_err(|error| {
        tracing::warn!(
            project = %prepared.project_slug,
            %project_path,
            iid,
            commit_sha = %prepared.commit_sha,
            %error,
            "failed to publish GitLab pending status"
        );
        AppError::BadGateway(error.to_string())
    })?;

    tracing::info!(
        project = %prepared.project_slug,
        %project_path,
        iid,
        commit_sha = %prepared.commit_sha,
        "published GitLab pending status"
    );
    Ok(())
}

fn project_page_url(public_url: Option<&str>, project_slug: &str) -> Option<String> {
    let mut url = reqwest::Url::parse(public_url?).ok()?;
    {
        let mut segments = url.path_segments_mut().ok()?;
        segments.pop_if_empty();
        segments.push("projects");
        segments.push(project_slug);
    }
    Some(url.to_string())
}

fn parse_merge_request_iid(raw: &str) -> Result<i64, AppError> {
    let trimmed = raw.trim();
    let digits = trimmed.strip_prefix('!').unwrap_or(trimmed);
    if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(AppError::BadRequest(
            "field `pullRequestId` must be a positive integer GitLab merge request IID".to_string(),
        ));
    }
    let iid = digits.parse::<i64>().map_err(|_| {
        AppError::BadRequest(
            "field `pullRequestId` must be a positive integer GitLab merge request IID".to_string(),
        )
    })?;
    if iid <= 0 {
        return Err(AppError::BadRequest(
            "field `pullRequestId` must be a positive integer GitLab merge request IID".to_string(),
        ));
    }
    Ok(iid)
}

fn parse_pipeline_id(value: Option<String>) -> Result<Option<i64>, AppError> {
    let Some(raw) = optional_text(value, "pipelineId", 32)? else {
        return Ok(None);
    };
    if !raw.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(AppError::BadRequest(
            "field `pipelineId` must be a positive integer".to_string(),
        ));
    }
    let id = raw.parse::<i64>().map_err(|_| {
        AppError::BadRequest("field `pipelineId` must be a positive integer".to_string())
    })?;
    if id <= 0 {
        return Err(AppError::BadRequest(
            "field `pipelineId` must be a positive integer".to_string(),
        ));
    }
    Ok(Some(id))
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
    fn pipeline_id_accepts_only_positive_integers() {
        assert_eq!(
            parse_pipeline_id(Some(" 9001 ".to_string())).unwrap(),
            Some(9001)
        );
        assert_eq!(parse_pipeline_id(None).unwrap(), None);
        assert_eq!(parse_pipeline_id(Some("  ".to_string())).unwrap(), None);
        for raw in ["0", "-1", "12x", "+12"] {
            assert!(
                matches!(
                    parse_pipeline_id(Some(raw.to_string())),
                    Err(AppError::BadRequest(_))
                ),
                "{raw:?}"
            );
        }
    }

    #[test]
    fn merge_request_iid_accepts_glab_prefix_and_rejects_non_positive_values() {
        assert_eq!(parse_merge_request_iid("42").unwrap(), 42);
        assert_eq!(parse_merge_request_iid(" !42 ").unwrap(), 42);
        for raw in ["0", "-1", "abc", "!", "4.2"] {
            assert!(
                matches!(parse_merge_request_iid(raw), Err(AppError::BadRequest(_))),
                "{raw:?}"
            );
        }
    }

    #[test]
    fn project_page_url_appends_slug_to_public_base_path() {
        assert_eq!(
            project_page_url(Some("https://ferrumq.example.com/base"), "core-api"),
            Some("https://ferrumq.example.com/base/projects/core-api".to_string())
        );
        assert_eq!(
            project_page_url(Some("https://ferrumq.example.com/"), "core-api"),
            Some("https://ferrumq.example.com/projects/core-api".to_string())
        );
        assert_eq!(project_page_url(None, "core-api"), None);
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
