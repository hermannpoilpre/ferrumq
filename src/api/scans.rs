//! Scan detail endpoint used by the embedded web interface.

use axum::extract::{Path, State};
use axum::http::HeaderMap;
use axum::Json;
use serde::Serialize;

use crate::api::projects::ScanSummaryResponse;
use crate::api::{require_admin, AppState};
use crate::error::AppError;
use crate::models::issue::IssueRecord;
use crate::models::scan::FileCoverageRecord;

/// Issue representation returned inside a scan detail response.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueResponse {
    pub id: String,
    pub fingerprint: String,
    pub tool: String,
    pub rule_id: String,
    pub severity: String,
    pub message: String,
    pub file_path: String,
    pub start_line: Option<i32>,
    pub end_line: Option<i32>,
    pub is_on_new_code: bool,
}

impl IssueResponse {
    fn from_record(record: IssueRecord) -> Self {
        Self {
            id: record.id,
            fingerprint: record.fingerprint,
            tool: record.tool,
            rule_id: record.rule_id,
            severity: record.severity,
            message: record.message,
            file_path: record.file_path,
            start_line: record.start_line,
            end_line: record.end_line,
            is_on_new_code: record.is_on_new_code,
        }
    }
}

/// Per-file coverage representation returned inside a scan detail response.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileCoverageResponse {
    pub id: String,
    pub file_path: String,
    pub lines_found: i32,
    pub lines_hit: i32,
    pub uncovered_lines: Vec<u32>,
    pub new_uncovered_lines: Vec<u32>,
    pub new_lines_found: Option<i32>,
    pub new_lines_hit: Option<i32>,
}

impl FileCoverageResponse {
    fn from_record(record: FileCoverageRecord) -> Self {
        Self {
            id: record.id,
            file_path: record.file_path,
            lines_found: record.lines_found,
            lines_hit: record.lines_hit,
            uncovered_lines: record
                .uncovered_lines
                .map(|lines| lines.0)
                .unwrap_or_default(),
            new_uncovered_lines: record
                .new_uncovered_lines
                .map(|lines| lines.0)
                .unwrap_or_default(),
            new_lines_found: record.new_lines_found,
            new_lines_hit: record.new_lines_hit,
        }
    }
}

/// Full scan report: summary metrics, issues and file coverages.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanDetailResponse {
    #[serde(flatten)]
    pub scan: ScanSummaryResponse,
    pub issues: Vec<IssueResponse>,
    pub file_coverages: Vec<FileCoverageResponse>,
}

pub async fn get_scan(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(scan_id): Path<String>,
) -> Result<Json<ScanDetailResponse>, AppError> {
    require_admin(&state, &headers)?;

    let scan = state
        .db
        .get_scan_by_id(&scan_id)
        .await
        .map_err(AppError::Internal)?
        .ok_or_else(|| AppError::NotFound(format!("scan {scan_id}")))?;
    let issues = state
        .db
        .list_scan_issues(&scan_id)
        .await
        .map_err(AppError::Internal)?;
    let file_coverages = state
        .db
        .list_scan_file_coverages(&scan_id)
        .await
        .map_err(AppError::Internal)?;

    Ok(Json(ScanDetailResponse {
        scan: ScanSummaryResponse::from_record(scan),
        issues: issues.into_iter().map(IssueResponse::from_record).collect(),
        file_coverages: file_coverages
            .into_iter()
            .map(FileCoverageResponse::from_record)
            .collect(),
    }))
}

#[cfg(test)]
mod tests {
    use sqlx::types::Json;

    use super::*;

    #[test]
    fn serializes_new_uncovered_lines_in_camel_case() {
        let response = FileCoverageResponse::from_record(FileCoverageRecord {
            id: "coverage-1".to_string(),
            file_path: "src/lib.rs".to_string(),
            lines_found: 4,
            lines_hit: 2,
            uncovered_lines: Some(Json(vec![4, 10])),
            new_uncovered_lines: Some(Json(vec![4])),
            new_lines_found: Some(2),
            new_lines_hit: Some(1),
        });
        let payload = serde_json::to_value(response).expect("response should serialize");
        assert_eq!(payload["newUncoveredLines"], serde_json::json!([4]));
    }
}
