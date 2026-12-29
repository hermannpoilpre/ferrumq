use serde_json::Value;
use sqlx::FromRow;

use crate::engine::gate_evaluator::AnalyzedIssue;

/// A row ready to be inserted into the `issues` table.
#[derive(Debug, Clone)]
pub struct NewIssue {
    pub id: String,
    pub scan_id: String,
    pub fingerprint: String,
    pub tool: String,
    pub rule_id: String,
    pub severity: String,
    pub message: String,
    pub file_path: String,
    pub start_line: Option<i32>,
    pub end_line: Option<i32>,
    pub raw_sarif: Value,
    pub is_on_new_code: bool,
}

impl NewIssue {
    pub fn from_analyzed(scan_id: &str, analyzed: &AnalyzedIssue) -> Self {
        let issue = &analyzed.issue;
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            scan_id: scan_id.to_string(),
            fingerprint: issue.fingerprint.clone(),
            tool: issue.tool.clone(),
            rule_id: issue.rule_id.clone(),
            severity: issue.severity.as_str().to_string(),
            message: issue.message.clone(),
            file_path: issue.file_path.clone(),
            start_line: line_to_i32(issue.start_line),
            end_line: line_to_i32(issue.end_line),
            raw_sarif: issue.raw_sarif.clone(),
            is_on_new_code: analyzed.is_on_new_code,
        }
    }
}

/// A persisted issue returned by the scan detail endpoint.
#[derive(Debug, Clone, FromRow)]
pub struct IssueRecord {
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

fn line_to_i32(line: Option<u32>) -> Option<i32> {
    line.map(|value| i32::try_from(value).unwrap_or(i32::MAX))
}
