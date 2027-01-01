use serde_json::Value;
use sqlx::types::Json;
use sqlx::FromRow;

use crate::engine::gate_evaluator::{AnalyzedFileCoverage, IssueCounts};

/// A row ready to be inserted into the `scans` table.
#[derive(Debug, Clone)]
pub struct NewScan {
    pub id: String,
    pub project_id: String,
    pub branch: String,
    pub commit_sha: String,
    pub pull_request_id: Option<String>,
    pub status: String,
    pub coverage_percent: Option<f64>,
    pub total_lines: i32,
    pub covered_lines: i32,
    pub issue_counts: IssueCounts,
    pub has_diff: bool,
    pub new_coverage_percent: Option<f64>,
    pub new_lines_total: i32,
    pub new_lines_covered: i32,
    pub new_issue_counts: IssueCounts,
    pub quality_gate_id: Option<String>,
    pub quality_gate_snapshot: Value,
}

/// A row ready to be inserted into the `file_coverages` table.
#[derive(Debug, Clone)]
pub struct NewFileCoverage {
    pub id: String,
    pub scan_id: String,
    pub file_path: String,
    pub lines_found: i32,
    pub lines_hit: i32,
    pub uncovered_lines: Vec<u32>,
    pub new_uncovered_lines: Vec<u32>,
    pub new_lines_found: i32,
    pub new_lines_hit: i32,
}

impl NewFileCoverage {
    pub fn from_analyzed(scan_id: &str, coverage: &AnalyzedFileCoverage) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            scan_id: scan_id.to_string(),
            file_path: coverage.file_path.clone(),
            lines_found: count_to_i32(coverage.lines_found),
            lines_hit: count_to_i32(coverage.lines_hit),
            uncovered_lines: coverage.uncovered_lines.clone(),
            new_uncovered_lines: coverage.new_uncovered_lines.clone(),
            new_lines_found: count_to_i32(coverage.new_lines_found),
            new_lines_hit: count_to_i32(coverage.new_lines_hit),
        }
    }
}

pub(crate) fn count_to_i32(value: u32) -> i32 {
    i32::try_from(value).unwrap_or(i32::MAX)
}

/// A persisted per-file coverage row returned by the scan detail endpoint.
#[derive(Debug, Clone, FromRow)]
pub struct FileCoverageRecord {
    pub id: String,
    pub file_path: String,
    pub lines_found: i32,
    pub lines_hit: i32,
    pub uncovered_lines: Option<Json<Vec<u32>>>,
    pub new_uncovered_lines: Option<Json<Vec<u32>>>,
    pub new_lines_found: Option<i32>,
    pub new_lines_hit: Option<i32>,
}

/// A scan row returned by project list and history endpoints.
#[derive(Debug, Clone, FromRow)]
pub struct ScanSummaryRecord {
    pub id: String,
    pub branch: String,
    pub commit_sha: String,
    pub pull_request_id: Option<String>,
    pub status: String,
    pub coverage_percent: Option<f64>,
    pub total_lines: Option<i32>,
    pub covered_lines: Option<i32>,
    pub issue_counts: Json<IssueCounts>,
    pub has_diff: bool,
    pub new_coverage_percent: Option<f64>,
    pub new_lines_total: Option<i32>,
    pub new_lines_covered: Option<i32>,
    pub new_issue_counts: Option<Json<IssueCounts>>,
    pub quality_gate_id: Option<String>,
    pub quality_gate_snapshot: Option<Json<Value>>,
    pub created_at: String,
}
