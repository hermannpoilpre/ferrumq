//! Project listing, history and admin settings endpoints.

use axum::extract::rejection::{JsonRejection, QueryRejection};
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::types::Json as SqlxJson;

use crate::api::{parse_json_body, require_admin, AppState};
use crate::db::admin::{ProjectSettingsValues, ProjectWithLatestScan, ScanHistoryFilter};
use crate::engine::gate_evaluator::IssueCounts;
use crate::engine::glob_matcher::GlobMatcher;
use crate::error::AppError;
use crate::models::project::ProjectRecord;
use crate::models::scan::ScanSummaryRecord;
use crate::scm::{normalize_project_path, ScmProvider};

const DEFAULT_SCAN_HISTORY_LIMIT: i64 = 50;
const MAX_SCAN_HISTORY_LIMIT: i64 = 200;
const MAX_EXCLUSION_PATTERNS: usize = 256;
const MAX_PATTERN_CHARS: usize = 1024;

/// Project settings exposed by the API.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectResponse {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub default_branch: String,
    pub scm_project_path: Option<String>,
    pub quality_gate_id: Option<String>,
    pub analysis_exclusions: Vec<String>,
    pub coverage_exclusions: Vec<String>,
    pub scm_mr_decoration_enabled: bool,
}

impl ProjectResponse {
    fn from_record(project: &ProjectRecord) -> Self {
        Self {
            id: project.id.clone(),
            slug: project.slug.clone(),
            name: project.name.clone(),
            default_branch: project.default_branch.clone(),
            scm_project_path: project.scm_project_path.clone(),
            quality_gate_id: project.quality_gate_id.clone(),
            analysis_exclusions: project.analysis_patterns(),
            coverage_exclusions: project.coverage_patterns(),
            scm_mr_decoration_enabled: project.scm_mr_decoration_enabled,
        }
    }
}

/// Latest scan summary attached to a project list entry.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanSummaryResponse {
    pub id: String,
    pub branch: String,
    pub commit_sha: String,
    pub pull_request_id: Option<String>,
    pub status: String,
    pub coverage_percent: Option<f64>,
    pub total_lines: Option<i32>,
    pub covered_lines: Option<i32>,
    pub issue_counts: IssueCounts,
    pub has_diff: bool,
    pub new_coverage_percent: Option<f64>,
    pub new_lines_total: Option<i32>,
    pub new_lines_covered: Option<i32>,
    pub new_issue_counts: Option<IssueCounts>,
    pub quality_gate_id: Option<String>,
    pub quality_gate_snapshot: Option<Value>,
    pub created_at: String,
}

impl ScanSummaryResponse {
    pub(crate) fn from_record(scan: ScanSummaryRecord) -> Self {
        Self {
            id: scan.id,
            branch: scan.branch,
            commit_sha: scan.commit_sha,
            pull_request_id: scan.pull_request_id,
            status: scan.status,
            coverage_percent: scan.coverage_percent,
            total_lines: scan.total_lines,
            covered_lines: scan.covered_lines,
            issue_counts: scan.issue_counts.0,
            has_diff: scan.has_diff,
            new_coverage_percent: scan.new_coverage_percent,
            new_lines_total: scan.new_lines_total,
            new_lines_covered: scan.new_lines_covered,
            new_issue_counts: scan.new_issue_counts.map(|counts| counts.0),
            quality_gate_id: scan.quality_gate_id,
            quality_gate_snapshot: scan.quality_gate_snapshot.map(|snapshot| snapshot.0),
            created_at: scan.created_at,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectListItemResponse {
    #[serde(flatten)]
    pub project: ProjectResponse,
    pub last_scan: Option<ScanSummaryResponse>,
}

impl ProjectListItemResponse {
    fn from_record(value: ProjectWithLatestScan) -> Self {
        Self {
            project: ProjectResponse::from_record(&value.project),
            last_scan: value.last_scan.map(ScanSummaryResponse::from_record),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetailResponse {
    #[serde(flatten)]
    pub project: ProjectResponse,
    pub scans: Vec<ScanSummaryResponse>,
}

/// Query parameters accepted by the project scan history endpoint.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectHistoryQuery {
    pub branch: Option<String>,
    pub pull_request_id: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

impl ProjectHistoryQuery {
    fn into_filter(self) -> Result<ScanHistoryFilter, AppError> {
        let limit = self.limit.unwrap_or(DEFAULT_SCAN_HISTORY_LIMIT);
        if !(1..=MAX_SCAN_HISTORY_LIMIT).contains(&limit) {
            return Err(AppError::BadRequest(format!(
                "limit must be between 1 and {MAX_SCAN_HISTORY_LIMIT}"
            )));
        }
        let offset = self.offset.unwrap_or(0);
        if offset < 0 {
            return Err(AppError::BadRequest(
                "offset must be greater than or equal to 0".to_string(),
            ));
        }

        Ok(ScanHistoryFilter {
            branch: non_blank(self.branch),
            pull_request_id: non_blank(self.pull_request_id),
            limit,
            offset,
        })
    }
}

fn non_blank(value: Option<String>) -> Option<String> {
    value.and_then(|value| {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

/// Partial update payload for project settings.
///
/// Omitted fields keep their current value. Sending an empty string as
/// `qualityGateId` resets the project to the default gate; sending `[]` clears
/// the corresponding exclusions.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProjectPayload {
    pub scm_project_path: Option<String>,
    pub quality_gate_id: Option<String>,
    pub analysis_exclusions: Option<Vec<String>>,
    pub coverage_exclusions: Option<Vec<String>>,
    pub scm_mr_decoration_enabled: Option<bool>,
}

fn validate_exclusions(
    field: &str,
    patterns: Option<Vec<String>>,
) -> Result<Option<SqlxJson<Vec<String>>>, AppError> {
    let Some(patterns) = patterns else {
        return Ok(None);
    };
    if patterns.len() > MAX_EXCLUSION_PATTERNS {
        return Err(AppError::BadRequest(format!(
            "{field} must contain at most {MAX_EXCLUSION_PATTERNS} patterns"
        )));
    }

    let mut normalized = Vec::with_capacity(patterns.len());
    for pattern in patterns {
        let pattern = pattern.trim().to_string();
        if pattern.is_empty() {
            return Err(AppError::BadRequest(format!(
                "{field} patterns must not be empty"
            )));
        }
        if pattern.chars().count() > MAX_PATTERN_CHARS {
            return Err(AppError::BadRequest(format!(
                "{field} patterns must be at most {MAX_PATTERN_CHARS} characters"
            )));
        }
        normalized.push(pattern);
    }

    GlobMatcher::new(&normalized).map_err(|error| {
        AppError::BadRequest(format!("{field} contains an invalid glob pattern: {error}"))
    })?;

    Ok(Some(SqlxJson(normalized)))
}

pub async fn list_projects(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<ProjectListItemResponse>>, AppError> {
    require_admin(&state, &headers)?;
    let projects = state
        .db
        .list_projects_with_latest_scan()
        .await
        .map_err(AppError::Internal)?;
    Ok(Json(
        projects
            .into_iter()
            .map(ProjectListItemResponse::from_record)
            .collect(),
    ))
}

pub async fn get_project(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    query: Result<Query<ProjectHistoryQuery>, QueryRejection>,
) -> Result<Json<ProjectDetailResponse>, AppError> {
    require_admin(&state, &headers)?;
    let Query(query) = query.map_err(|rejection| {
        AppError::BadRequest(format!("invalid query string: {}", rejection.body_text()))
    })?;
    let filter = query.into_filter()?;

    let project = state
        .db
        .get_project_by_slug(&slug)
        .await
        .map_err(AppError::Internal)?
        .ok_or_else(|| AppError::NotFound(format!("project {slug}")))?;
    let scans = state
        .db
        .list_project_scans(&project.id, &filter)
        .await
        .map_err(AppError::Internal)?;

    Ok(Json(ProjectDetailResponse {
        project: ProjectResponse::from_record(&project),
        scans: scans
            .into_iter()
            .map(ScanSummaryResponse::from_record)
            .collect(),
    }))
}

pub async fn update_project(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
    payload: Result<Json<UpdateProjectPayload>, JsonRejection>,
) -> Result<Json<ProjectResponse>, AppError> {
    require_admin(&state, &headers)?;
    let payload = parse_json_body(payload)?;

    let project = state
        .db
        .get_project_by_slug(&slug)
        .await
        .map_err(AppError::Internal)?
        .ok_or_else(|| AppError::NotFound(format!("project {slug}")))?;

    let scm_project_path = match payload.scm_project_path {
        Some(raw) => match non_blank(Some(raw)) {
            None => None,
            Some(path) => Some(
                normalize_project_path(state.scm.as_ref().map(|client| client.provider()), &path)
                    .map_err(|error| {
                    AppError::BadRequest(format!("field `scmProjectPath` is invalid: {error}"))
                })?,
            ),
        },
        None => project.scm_project_path.clone(),
    };

    let quality_gate_id = match payload.quality_gate_id {
        Some(raw) => match non_blank(Some(raw)) {
            None => Some(
                state
                    .db
                    .default_quality_gate_id()
                    .await
                    .map_err(AppError::Internal)?
                    .ok_or_else(|| {
                        AppError::Conflict("no default quality gate is configured".to_string())
                    })?,
            ),
            Some(gate_id) => {
                if state
                    .db
                    .get_quality_gate(&gate_id)
                    .await
                    .map_err(AppError::Internal)?
                    .is_none()
                {
                    return Err(AppError::BadRequest(format!(
                        "unknown quality gate `{gate_id}`"
                    )));
                }
                Some(gate_id)
            }
        },
        None => project.quality_gate_id.clone(),
    };

    let analysis_exclusions = match payload.analysis_exclusions {
        Some(patterns) => validate_exclusions("analysisExclusions", Some(patterns))?,
        None => project.analysis_exclusions.clone(),
    };
    let coverage_exclusions = match payload.coverage_exclusions {
        Some(patterns) => validate_exclusions("coverageExclusions", Some(patterns))?,
        None => project.coverage_exclusions.clone(),
    };
    let scm_mr_decoration_enabled = payload
        .scm_mr_decoration_enabled
        .unwrap_or(project.scm_mr_decoration_enabled);
    if scm_mr_decoration_enabled {
        if !project.scm_mr_decoration_enabled
            && state.scm.as_ref().map(|client| client.provider()) != Some(ScmProvider::GitLab)
        {
            return Err(AppError::BadRequest(
                "field `scmMrDecorationEnabled` requires a configured GitLab SCM".to_string(),
            ));
        }
        if scm_project_path.is_none() {
            return Err(AppError::BadRequest(
                "field `scmMrDecorationEnabled` requires `scmProjectPath`".to_string(),
            ));
        }
    }

    let updated = state
        .db
        .update_project_settings(
            &slug,
            &ProjectSettingsValues {
                scm_project_path,
                quality_gate_id,
                analysis_exclusions,
                coverage_exclusions,
                scm_mr_decoration_enabled,
            },
        )
        .await
        .map_err(AppError::Internal)?
        .ok_or_else(|| AppError::NotFound(format!("project {slug}")))?;

    Ok(Json(ProjectResponse::from_record(&updated)))
}

pub async fn delete_project(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(slug): Path<String>,
) -> Result<StatusCode, AppError> {
    require_admin(&state, &headers)?;
    if !state
        .db
        .delete_project_by_slug(&slug)
        .await
        .map_err(AppError::Internal)?
    {
        return Err(AppError::NotFound(format!("project {slug}")));
    }
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_query_uses_bounded_defaults_and_trims_filters() {
        let filter = ProjectHistoryQuery::default()
            .into_filter()
            .expect("default filter");
        assert_eq!(filter.limit, DEFAULT_SCAN_HISTORY_LIMIT);
        assert_eq!(filter.offset, 0);
        assert_eq!(filter.branch, None);

        let filter = ProjectHistoryQuery {
            branch: Some("  main  ".to_string()),
            pull_request_id: Some("  42 ".to_string()),
            limit: Some(10),
            offset: Some(5),
        }
        .into_filter()
        .expect("valid filter");
        assert_eq!(filter.branch.as_deref(), Some("main"));
        assert_eq!(filter.pull_request_id.as_deref(), Some("42"));
        assert_eq!(filter.limit, 10);
        assert_eq!(filter.offset, 5);

        let blank = ProjectHistoryQuery {
            branch: Some("   ".to_string()),
            ..Default::default()
        }
        .into_filter()
        .expect("blank filters are ignored");
        assert_eq!(blank.branch, None);
    }

    #[test]
    fn history_query_rejects_invalid_pagination() {
        for limit in [0, -1, MAX_SCAN_HISTORY_LIMIT + 1] {
            let query = ProjectHistoryQuery {
                limit: Some(limit),
                ..Default::default()
            };
            assert!(matches!(query.into_filter(), Err(AppError::BadRequest(_))));
        }
        let query = ProjectHistoryQuery {
            offset: Some(-1),
            ..Default::default()
        };
        assert!(matches!(query.into_filter(), Err(AppError::BadRequest(_))));
    }

    #[test]
    fn exclusion_validation_trims_and_rejects_invalid_or_empty_patterns() {
        let valid = validate_exclusions(
            "analysisExclusions",
            Some(vec![
                "  **/*.sql  ".to_string(),
                "src/generated/**".to_string(),
            ]),
        )
        .expect("valid patterns")
        .expect("patterns returned");
        assert_eq!(valid.0, vec!["**/*.sql", "src/generated/**"]);

        let empty = validate_exclusions("analysisExclusions", Some(Vec::new()))
            .expect("empty pattern list clears exclusions")
            .expect("patterns returned");
        assert!(empty.0.is_empty());

        for bad in [vec!["  ".to_string()], vec!["[".to_string()]] {
            assert!(matches!(
                validate_exclusions("analysisExclusions", Some(bad)),
                Err(AppError::BadRequest(_))
            ));
        }
    }
}
