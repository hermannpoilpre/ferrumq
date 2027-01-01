//! Clean-as-You-Code intersection logic and Quality Gate evaluation.
//!
//! This module combines parsed diffs, SARIF issues and coverage reports into a
//! single [`AnalysisReport`] and freezes the evaluated gate rules as a
//! serializable snapshot.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::coverage_parser::FileCoverage;
use super::glob_matcher::GlobMatcher;
use super::is_path_suffix;
use super::normalize_path;
use super::sarif_parser::{SarifIssue, Severity};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct IssueCounts {
    pub error: u32,
    pub warning: u32,
    pub note: u32,
}

impl IssueCounts {
    pub fn increment(&mut self, severity: Severity) {
        match severity {
            Severity::Error => self.error = self.error.saturating_add(1),
            Severity::Warning => self.warning = self.warning.saturating_add(1),
            Severity::Note => self.note = self.note.saturating_add(1),
        }
    }

    pub fn total(&self) -> u32 {
        self.error
            .saturating_add(self.warning)
            .saturating_add(self.note)
    }
}

/// Quality Gate configuration. `None` thresholds are not enforced.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QualityGate {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default)]
    pub min_new_coverage: Option<f64>,
    #[serde(default)]
    pub max_new_errors: Option<u32>,
    #[serde(default)]
    pub max_new_warnings: Option<u32>,
    #[serde(default)]
    pub min_coverage: Option<f64>,
    #[serde(default)]
    pub max_errors: Option<u32>,
    #[serde(default)]
    pub max_warnings: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum GateStatus {
    Pass,
    Fail,
}

impl GateStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            GateStatus::Pass => "PASS",
            GateStatus::Fail => "FAIL",
        }
    }
}

/// Metrics required to evaluate a Quality Gate.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct GateMetrics {
    /// True when the diff contains at least one added or modified line.
    pub has_diff: bool,
    /// True when at least one coverage report was supplied to the analysis.
    pub coverage_reported: bool,
    pub coverage_percent: Option<f64>,
    pub new_coverage_percent: Option<f64>,
    pub issue_counts: IssueCounts,
    pub new_issue_counts: IssueCounts,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConditionEvaluation {
    pub metric: String,
    pub comparator: String,
    pub threshold: f64,
    pub actual: Option<f64>,
    pub passed: bool,
    pub skipped: bool,
}

/// Result of evaluating a gate, including the frozen rule snapshot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GateEvaluation {
    pub status: GateStatus,
    pub conditions: Vec<ConditionEvaluation>,
    pub snapshot: QualityGate,
}

impl GateEvaluation {
    pub fn passed(&self) -> bool {
        self.status == GateStatus::Pass
    }

    pub fn failed_conditions(&self) -> Vec<&ConditionEvaluation> {
        self.conditions
            .iter()
            .filter(|condition| !condition.passed && !condition.skipped)
            .collect()
    }

    /// Serializes the frozen gate snapshot for storage in the scan row.
    pub fn snapshot_json(&self) -> Value {
        serde_json::to_value(&self.snapshot).unwrap_or(Value::Null)
    }
}

/// Evaluates the configured gate thresholds against the computed metrics.
///
/// Semantics:
/// - `min_coverage` / `min_new_coverage` pass when the actual percentage is
///   greater than or equal to the threshold.
/// - `max_errors`, `max_warnings`, `max_new_errors` and `max_new_warnings`
///   pass when the count is lower than or equal to the threshold.
/// - New-code conditions (coverage, errors, warnings) are skipped when there
///   is no diff to evaluate.
/// - When a coverage threshold is configured but no coverage report was
///   supplied, coverage is treated as 0%. When a report was supplied but
///   contains no executable lines, the coverage condition passes vacuously.
/// - Notes never fail a gate.
pub fn evaluate_quality_gate(gate: &QualityGate, metrics: &GateMetrics) -> GateEvaluation {
    let mut conditions = Vec::new();
    let mut all_passed = true;

    if let Some(threshold) = gate.min_new_coverage {
        evaluate_min_coverage(
            &mut conditions,
            &mut all_passed,
            "new_coverage",
            threshold,
            metrics.new_coverage_percent,
            metrics.coverage_reported,
            !metrics.has_diff,
        );
    }
    if let Some(maximum) = gate.max_new_errors {
        evaluate_max_count(
            &mut conditions,
            &mut all_passed,
            "new_errors",
            maximum,
            metrics.new_issue_counts.error,
            !metrics.has_diff,
        );
    }
    if let Some(maximum) = gate.max_new_warnings {
        evaluate_max_count(
            &mut conditions,
            &mut all_passed,
            "new_warnings",
            maximum,
            metrics.new_issue_counts.warning,
            !metrics.has_diff,
        );
    }
    if let Some(threshold) = gate.min_coverage {
        evaluate_min_coverage(
            &mut conditions,
            &mut all_passed,
            "coverage",
            threshold,
            metrics.coverage_percent,
            metrics.coverage_reported,
            false,
        );
    }
    if let Some(maximum) = gate.max_errors {
        evaluate_max_count(
            &mut conditions,
            &mut all_passed,
            "errors",
            maximum,
            metrics.issue_counts.error,
            false,
        );
    }
    if let Some(maximum) = gate.max_warnings {
        evaluate_max_count(
            &mut conditions,
            &mut all_passed,
            "warnings",
            maximum,
            metrics.issue_counts.warning,
            false,
        );
    }

    GateEvaluation {
        status: if all_passed {
            GateStatus::Pass
        } else {
            GateStatus::Fail
        },
        conditions,
        snapshot: gate.clone(),
    }
}

#[allow(clippy::too_many_arguments)]
fn evaluate_min_coverage(
    conditions: &mut Vec<ConditionEvaluation>,
    all_passed: &mut bool,
    metric: &str,
    threshold: f64,
    percent: Option<f64>,
    coverage_reported: bool,
    skipped: bool,
) {
    if skipped {
        push_condition(
            conditions, all_passed, metric, ">=", threshold, percent, true, true,
        );
        return;
    }

    let (passed, actual) = match percent {
        Some(value) => (value >= threshold, Some(value)),
        None if coverage_reported => (true, None),
        None => (0.0 >= threshold, Some(0.0)),
    };
    push_condition(
        conditions, all_passed, metric, ">=", threshold, actual, false, passed,
    );
}

fn evaluate_max_count(
    conditions: &mut Vec<ConditionEvaluation>,
    all_passed: &mut bool,
    metric: &str,
    threshold: u32,
    count: u32,
    skipped: bool,
) {
    let actual = f64::from(count);
    let passed = !skipped && count <= threshold;
    push_condition(
        conditions,
        all_passed,
        metric,
        "<=",
        f64::from(threshold),
        Some(actual),
        skipped,
        passed,
    );
}

#[allow(clippy::too_many_arguments)]
fn push_condition(
    conditions: &mut Vec<ConditionEvaluation>,
    all_passed: &mut bool,
    metric: &str,
    comparator: &str,
    threshold: f64,
    actual: Option<f64>,
    skipped: bool,
    passed: bool,
) {
    let effective_passed = skipped || passed;
    if !effective_passed {
        *all_passed = false;
    }
    conditions.push(ConditionEvaluation {
        metric: metric.to_string(),
        comparator: comparator.to_string(),
        threshold,
        actual,
        passed: effective_passed,
        skipped,
    });
}

/// A SARIF issue annotated with its Clean-as-You-Code status and canonical path.
#[derive(Debug, Clone, PartialEq)]
pub struct AnalyzedIssue {
    pub issue: SarifIssue,
    pub is_on_new_code: bool,
}

/// Per-file coverage metrics after exclusions and diff intersection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AnalyzedFileCoverage {
    pub file_path: String,
    pub lines_found: u32,
    pub lines_hit: u32,
    pub uncovered_lines: Vec<u32>,
    pub new_uncovered_lines: Vec<u32>,
    pub new_lines_found: u32,
    pub new_lines_hit: u32,
}

/// Complete, persistence-ready result of one scan analysis.
#[derive(Debug, Clone, PartialEq)]
pub struct AnalysisReport {
    pub status: GateStatus,
    pub issues: Vec<AnalyzedIssue>,
    pub issue_counts: IssueCounts,
    pub new_issue_counts: IssueCounts,
    pub file_coverages: Vec<AnalyzedFileCoverage>,
    pub coverage_reported: bool,
    pub coverage_percent: Option<f64>,
    pub total_lines: u32,
    pub covered_lines: u32,
    pub has_diff: bool,
    pub new_coverage_percent: Option<f64>,
    pub new_lines_total: u32,
    pub new_lines_covered: u32,
    pub gate_evaluation: GateEvaluation,
}

/// Applies exclusions, computes new-code intersections and evaluates the gate.
pub fn analyze_scan(
    gate: &QualityGate,
    diff: &HashMap<String, HashSet<u32>>,
    issues: &[SarifIssue],
    coverages: &[FileCoverage],
    analysis_exclusions: &GlobMatcher,
    coverage_exclusions: &GlobMatcher,
) -> AnalysisReport {
    let mut analyzed_issues = Vec::with_capacity(issues.len());
    let mut issue_counts = IssueCounts::default();
    let mut new_issue_counts = IssueCounts::default();

    for issue in issues {
        let reported_path = normalize_path(&issue.file_path);
        let resolved_key = resolve_diff_key(&reported_path, diff);
        let canonical_path = resolved_key
            .cloned()
            .unwrap_or_else(|| reported_path.clone());

        if analysis_exclusions.is_excluded(&reported_path)
            || (canonical_path != reported_path && analysis_exclusions.is_excluded(&canonical_path))
        {
            continue;
        }

        let diff_lines = resolved_key.and_then(|key| diff.get(key));
        let is_on_new_code = match (diff_lines, issue.start_line) {
            (Some(lines), Some(start)) => {
                let end = issue.end_line.unwrap_or(start).max(start);
                lines.iter().any(|line| *line >= start && *line <= end)
            }
            _ => false,
        };

        let mut analyzed = issue.clone();
        analyzed.file_path = canonical_path;
        issue_counts.increment(issue.severity);
        if is_on_new_code {
            new_issue_counts.increment(issue.severity);
        }
        analyzed_issues.push(AnalyzedIssue {
            issue: analyzed,
            is_on_new_code,
        });
    }

    let mut merged: BTreeMap<String, MergedLines> = BTreeMap::new();
    for coverage in coverages {
        let reported_path = normalize_path(&coverage.file_path);
        let resolved_key = resolve_diff_key(&reported_path, diff);
        let canonical_path = resolved_key
            .cloned()
            .unwrap_or_else(|| reported_path.clone());

        if coverage_exclusions.is_excluded(&reported_path)
            || (canonical_path != reported_path && coverage_exclusions.is_excluded(&canonical_path))
        {
            continue;
        }

        let entry = merged.entry(canonical_path).or_default();
        for line in &coverage.covered_lines {
            if *line > 0 {
                entry.covered.insert(*line);
                entry.uncovered.remove(line);
            }
        }
        for line in &coverage.uncovered_lines {
            if *line > 0 && !entry.covered.contains(line) {
                entry.uncovered.insert(*line);
            }
        }
    }

    let mut file_coverages = Vec::with_capacity(merged.len());
    let mut total_lines = 0u32;
    let mut covered_lines = 0u32;
    let mut new_lines_total = 0u32;
    let mut new_lines_covered = 0u32;

    for (path, entry) in merged {
        let lines_found = (entry.covered.len() + entry.uncovered.len()) as u32;
        let lines_hit = entry.covered.len() as u32;
        let mut new_lines_found = 0u32;
        let mut new_lines_hit = 0u32;
        let mut new_uncovered_lines = BTreeSet::new();

        if let Some(diff_lines) = diff.get(&path) {
            for line in diff_lines {
                if entry.covered.contains(line) {
                    new_lines_found += 1;
                    new_lines_hit += 1;
                } else if entry.uncovered.contains(line) {
                    new_lines_found += 1;
                    new_uncovered_lines.insert(*line);
                }
            }
        }

        total_lines += lines_found;
        covered_lines += lines_hit;
        new_lines_total += new_lines_found;
        new_lines_covered += new_lines_hit;

        file_coverages.push(AnalyzedFileCoverage {
            file_path: path,
            lines_found,
            lines_hit,
            uncovered_lines: entry.uncovered.into_iter().collect(),
            new_uncovered_lines: new_uncovered_lines.into_iter().collect(),
            new_lines_found,
            new_lines_hit,
        });
    }

    let has_diff = diff.values().any(|lines| !lines.is_empty());
    let coverage_reported = !coverages.is_empty();
    let coverage_percent = percentage(covered_lines, total_lines);
    let new_coverage_percent = if has_diff {
        percentage(new_lines_covered, new_lines_total)
    } else {
        None
    };

    let metrics = GateMetrics {
        has_diff,
        coverage_reported,
        coverage_percent,
        new_coverage_percent,
        issue_counts,
        new_issue_counts,
    };
    let gate_evaluation = evaluate_quality_gate(gate, &metrics);

    AnalysisReport {
        status: gate_evaluation.status,
        issues: analyzed_issues,
        issue_counts,
        new_issue_counts,
        file_coverages,
        coverage_reported,
        coverage_percent,
        total_lines,
        covered_lines,
        has_diff,
        new_coverage_percent,
        new_lines_total,
        new_lines_covered,
        gate_evaluation,
    }
}

#[derive(Default)]
struct MergedLines {
    covered: BTreeSet<u32>,
    uncovered: BTreeSet<u32>,
}

fn percentage(covered: u32, total: u32) -> Option<f64> {
    if total == 0 {
        None
    } else {
        Some(f64::from(covered) / f64::from(total) * 100.0)
    }
}

fn resolve_diff_key<'a>(path: &str, diff: &'a HashMap<String, HashSet<u32>>) -> Option<&'a String> {
    if let Some((key, _)) = diff.get_key_value(path) {
        return Some(key);
    }
    let mut matches = diff
        .keys()
        .filter(|candidate| is_path_suffix(candidate, path));
    let first = matches.next()?;
    if matches.next().is_some() {
        return None;
    }
    Some(first)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_gate() -> QualityGate {
        QualityGate {
            id: Some("gate-1".to_string()),
            name: "FerrumQ Way".to_string(),
            is_default: true,
            min_new_coverage: Some(80.0),
            max_new_errors: Some(0),
            max_new_warnings: Some(0),
            min_coverage: Some(75.0),
            max_errors: Some(0),
            max_warnings: Some(10),
        }
    }

    fn passing_metrics() -> GateMetrics {
        GateMetrics {
            has_diff: true,
            coverage_reported: true,
            coverage_percent: Some(85.0),
            new_coverage_percent: Some(90.0),
            issue_counts: IssueCounts::default(),
            new_issue_counts: IssueCounts::default(),
        }
    }

    fn find_condition<'a>(evaluation: &'a GateEvaluation, metric: &str) -> &'a ConditionEvaluation {
        evaluation
            .conditions
            .iter()
            .find(|condition| condition.metric == metric)
            .unwrap_or_else(|| panic!("missing condition {metric}"))
    }

    fn diff_map(entries: &[(&str, &[u32])]) -> HashMap<String, HashSet<u32>> {
        entries
            .iter()
            .map(|(path, lines)| (path.to_string(), lines.iter().copied().collect()))
            .collect()
    }

    fn coverage(path: &str, covered: &[u32], uncovered: &[u32]) -> FileCoverage {
        FileCoverage {
            file_path: path.to_string(),
            covered_lines: covered.iter().copied().collect(),
            uncovered_lines: uncovered.iter().copied().collect(),
        }
    }

    fn issue(path: &str, start: u32, end: u32, severity: Severity) -> SarifIssue {
        SarifIssue {
            tool: "test-tool".to_string(),
            rule_id: "R1".to_string(),
            severity,
            message: "msg".to_string(),
            file_path: path.to_string(),
            start_line: Some(start),
            end_line: Some(end),
            fingerprint: format!("fp-{path}-{start}-{end}"),
            raw_sarif: Value::Null,
        }
    }

    fn matcher(patterns: &[&str]) -> GlobMatcher {
        GlobMatcher::new(patterns).expect("patterns should compile")
    }

    #[test]
    fn passes_when_all_thresholds_are_met() {
        let evaluation = evaluate_quality_gate(&base_gate(), &passing_metrics());
        assert_eq!(evaluation.status, GateStatus::Pass);
        assert!(evaluation.passed());
        assert_eq!(evaluation.conditions.len(), 6);
        assert!(evaluation
            .conditions
            .iter()
            .all(|condition| condition.passed));
        assert!(evaluation
            .conditions
            .iter()
            .all(|condition| !condition.skipped));
        assert_eq!(evaluation.snapshot, base_gate());
    }

    #[test]
    fn boundary_values_pass() {
        let mut metrics = passing_metrics();
        metrics.coverage_percent = Some(75.0);
        metrics.new_coverage_percent = Some(80.0);
        metrics.issue_counts.warning = 10;
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Pass);
    }

    #[test]
    fn fails_when_new_coverage_is_below_threshold() {
        let mut metrics = passing_metrics();
        metrics.new_coverage_percent = Some(79.9);
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Fail);
        let condition = find_condition(&evaluation, "new_coverage");
        assert!(!condition.passed);
        assert_eq!(condition.actual, Some(79.9));
        assert_eq!(condition.threshold, 80.0);
    }

    #[test]
    fn fails_when_global_coverage_is_below_threshold() {
        let mut metrics = passing_metrics();
        metrics.coverage_percent = Some(74.9);
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Fail);
        let condition = find_condition(&evaluation, "coverage");
        assert!(!condition.passed);
        assert_eq!(condition.actual, Some(74.9));
    }

    #[test]
    fn fails_when_error_or_warning_counts_exceed_maximums() {
        let mut metrics = passing_metrics();
        metrics.new_issue_counts.error = 1;
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Fail);
        let condition = find_condition(&evaluation, "new_errors");
        assert!(!condition.passed);
        assert_eq!(condition.actual, Some(1.0));
        assert_eq!(condition.comparator, "<=");

        let mut metrics = passing_metrics();
        metrics.issue_counts.warning = 11;
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Fail);
        let condition = find_condition(&evaluation, "warnings");
        assert!(!condition.passed);
        assert_eq!(condition.actual, Some(11.0));
    }

    #[test]
    fn notes_never_fail_a_gate() {
        let mut metrics = passing_metrics();
        metrics.issue_counts.note = 10_000;
        metrics.new_issue_counts.note = 5_000;
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Pass);
    }

    #[test]
    fn new_code_conditions_are_skipped_without_diff() {
        let mut metrics = passing_metrics();
        metrics.has_diff = false;
        metrics.new_coverage_percent = None;
        metrics.new_issue_counts.error = 5;
        metrics.new_issue_counts.warning = 5;
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Pass);
        for metric in ["new_coverage", "new_errors", "new_warnings"] {
            let condition = find_condition(&evaluation, metric);
            assert!(condition.skipped);
            assert!(condition.passed);
        }
        assert!(!find_condition(&evaluation, "coverage").skipped);
        assert!(!find_condition(&evaluation, "errors").skipped);
    }

    #[test]
    fn missing_coverage_report_is_treated_as_zero_percent() {
        let mut metrics = passing_metrics();
        metrics.coverage_reported = false;
        metrics.coverage_percent = None;
        metrics.new_coverage_percent = None;
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Fail);
        for metric in ["new_coverage", "coverage"] {
            let condition = find_condition(&evaluation, metric);
            assert!(!condition.passed);
            assert_eq!(condition.actual, Some(0.0));
        }
    }

    #[test]
    fn reported_coverage_without_executable_lines_passes_vacuously() {
        let mut metrics = passing_metrics();
        metrics.coverage_reported = true;
        metrics.coverage_percent = None;
        metrics.new_coverage_percent = None;
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Pass);
        let condition = find_condition(&evaluation, "new_coverage");
        assert!(condition.passed);
        assert_eq!(condition.actual, None);
    }

    #[test]
    fn zero_coverage_threshold_accepts_missing_coverage() {
        let mut gate = base_gate();
        gate.min_coverage = Some(0.0);
        gate.min_new_coverage = Some(0.0);
        let mut metrics = passing_metrics();
        metrics.coverage_reported = false;
        metrics.coverage_percent = None;
        metrics.new_coverage_percent = None;
        let evaluation = evaluate_quality_gate(&gate, &metrics);
        assert_eq!(evaluation.status, GateStatus::Pass);
    }

    #[test]
    fn unconfigured_conditions_are_omitted() {
        let gate = QualityGate {
            id: None,
            name: "Permissive".to_string(),
            is_default: false,
            min_new_coverage: None,
            max_new_errors: None,
            max_new_warnings: None,
            min_coverage: None,
            max_errors: None,
            max_warnings: None,
        };
        let evaluation = evaluate_quality_gate(&gate, &GateMetrics::default());
        assert_eq!(evaluation.status, GateStatus::Pass);
        assert!(evaluation.conditions.is_empty());
    }

    #[test]
    fn snapshot_is_frozen_and_serialized_in_camel_case() {
        let gate = base_gate();
        let evaluation = evaluate_quality_gate(&gate, &passing_metrics());

        let mut mutated = gate.clone();
        mutated.name = "Changed later".to_string();
        mutated.min_coverage = Some(99.0);

        assert_eq!(evaluation.snapshot.name, "FerrumQ Way");
        assert_eq!(evaluation.snapshot.min_coverage, Some(75.0));

        let snapshot = evaluation.snapshot_json();
        assert_eq!(snapshot["name"], "FerrumQ Way");
        assert_eq!(snapshot["minNewCoverage"], 80.0);
        assert_eq!(snapshot["maxNewErrors"], 0);
        assert_eq!(snapshot["maxNewWarnings"], 0);
        assert_eq!(snapshot["minCoverage"], 75.0);
        assert_eq!(snapshot["maxErrors"], 0);
        assert_eq!(snapshot["maxWarnings"], 10);
        assert_eq!(snapshot["isDefault"], true);

        assert_eq!(
            serde_json::to_string(&GateStatus::Pass).expect("serializable"),
            "\"PASS\""
        );
        assert_eq!(
            serde_json::to_string(&GateStatus::Fail).expect("serializable"),
            "\"FAIL\""
        );
        let round_trip: GateEvaluation =
            serde_json::from_value(serde_json::to_value(&evaluation).expect("serializable"))
                .expect("deserializable");
        assert_eq!(round_trip, evaluation);
    }

    #[test]
    fn reports_every_failed_condition() {
        let mut metrics = passing_metrics();
        metrics.coverage_percent = Some(10.0);
        metrics.new_coverage_percent = Some(20.0);
        metrics.issue_counts.error = 2;
        metrics.issue_counts.warning = 20;
        metrics.new_issue_counts.error = 3;
        metrics.new_issue_counts.warning = 4;
        let evaluation = evaluate_quality_gate(&base_gate(), &metrics);
        assert_eq!(evaluation.status, GateStatus::Fail);
        let failed: Vec<&str> = evaluation
            .failed_conditions()
            .into_iter()
            .map(|condition| condition.metric.as_str())
            .collect();
        assert_eq!(
            failed,
            vec![
                "new_coverage",
                "new_errors",
                "new_warnings",
                "coverage",
                "errors",
                "warnings"
            ]
        );
    }

    #[test]
    fn analyzes_diff_sarif_and_coverage_together() {
        let gate = QualityGate {
            id: Some("gate-1".to_string()),
            name: "Custom".to_string(),
            is_default: true,
            min_new_coverage: Some(60.0),
            max_new_errors: Some(1),
            max_new_warnings: Some(1),
            min_coverage: Some(50.0),
            max_errors: Some(1),
            max_warnings: Some(5),
        };
        let diff = diff_map(&[("src/lib.rs", &[2, 4, 6]), ("src/other.rs", &[1])]);
        let issues = vec![
            issue("src/lib.rs", 5, 8, Severity::Error),
            issue("src/lib.rs", 1, 2, Severity::Warning),
            issue("src/lib.rs", 3, 3, Severity::Note),
            issue("src/lib.rs", 7, 9, Severity::Warning),
        ];
        let coverages = vec![
            coverage("src/lib.rs", &[2, 9], &[4, 10]),
            coverage("src/other.rs", &[1], &[]),
        ];

        let report = analyze_scan(
            &gate,
            &diff,
            &issues,
            &coverages,
            &matcher(&[]),
            &matcher(&[]),
        );

        assert_eq!(report.status, GateStatus::Pass);
        assert!(report.has_diff);
        assert!(report.coverage_reported);

        let flags: Vec<bool> = report
            .issues
            .iter()
            .map(|analyzed| analyzed.is_on_new_code)
            .collect();
        assert_eq!(flags, vec![true, true, false, false]);
        assert_eq!(
            report.issue_counts,
            IssueCounts {
                error: 1,
                warning: 2,
                note: 1
            }
        );
        assert_eq!(
            report.new_issue_counts,
            IssueCounts {
                error: 1,
                warning: 1,
                note: 0
            }
        );

        assert_eq!(report.total_lines, 5);
        assert_eq!(report.covered_lines, 3);
        assert_eq!(report.coverage_percent, Some(60.0));
        assert_eq!(report.new_lines_total, 3);
        assert_eq!(report.new_lines_covered, 2);
        let new_coverage = report.new_coverage_percent.expect("new coverage");
        assert!((new_coverage - 200.0 / 3.0).abs() < 1e-9);

        assert_eq!(report.file_coverages.len(), 2);
        let lib = &report.file_coverages[0];
        assert_eq!(lib.file_path, "src/lib.rs");
        assert_eq!(lib.lines_found, 4);
        assert_eq!(lib.lines_hit, 2);
        assert_eq!(lib.uncovered_lines, vec![4, 10]);
        assert_eq!(lib.new_uncovered_lines, vec![4]);
        assert_eq!(lib.new_lines_found, 2);
        assert_eq!(lib.new_lines_hit, 1);
        let other = &report.file_coverages[1];
        assert_eq!(other.file_path, "src/other.rs");
        assert_eq!(other.lines_found, 1);
        assert_eq!(other.lines_hit, 1);
        assert!(other.new_uncovered_lines.is_empty());
        assert_eq!(other.new_lines_found, 1);
        assert_eq!(other.new_lines_hit, 1);

        assert_eq!(report.gate_evaluation.snapshot, gate);
        assert!(report.gate_evaluation.passed());
    }

    #[test]
    fn applies_analysis_and_coverage_exclusions_before_scoring() {
        let diff = diff_map(&[
            ("tests/test.rs", &[1]),
            ("src/app.rs", &[1]),
            ("src/settings.config.ts", &[1]),
        ]);
        let issues = vec![
            issue("tests/test.rs", 1, 1, Severity::Error),
            issue("src/app.rs", 1, 1, Severity::Warning),
        ];
        let coverages = vec![
            coverage("tests/test.rs", &[1], &[]),
            coverage("src/app.rs", &[1], &[2]),
            coverage("src/settings.config.ts", &[1], &[]),
        ];
        let gate = QualityGate {
            id: None,
            name: "Loose".to_string(),
            is_default: false,
            min_new_coverage: Some(80.0),
            max_new_errors: Some(0),
            max_new_warnings: Some(5),
            min_coverage: Some(50.0),
            max_errors: Some(0),
            max_warnings: Some(5),
        };

        let report = analyze_scan(
            &gate,
            &diff,
            &issues,
            &coverages,
            &matcher(&["tests/**"]),
            &matcher(&["**/*.config.*"]),
        );

        assert_eq!(report.status, GateStatus::Pass);
        assert_eq!(report.issues.len(), 1);
        assert_eq!(report.issues[0].issue.file_path, "src/app.rs");
        assert!(report.issues[0].is_on_new_code);
        assert_eq!(
            report.issue_counts,
            IssueCounts {
                error: 0,
                warning: 1,
                note: 0
            }
        );
        assert_eq!(report.new_issue_counts.warning, 1);

        assert_eq!(report.file_coverages.len(), 2);
        assert_eq!(report.file_coverages[0].file_path, "src/app.rs");
        assert_eq!(report.file_coverages[1].file_path, "tests/test.rs");
        assert!(!report
            .file_coverages
            .iter()
            .any(|file| file.file_path.contains("settings.config")));
        assert_eq!(report.total_lines, 3);
        assert_eq!(report.covered_lines, 2);
        assert_eq!(report.new_lines_total, 2);
        assert_eq!(report.new_lines_covered, 2);
        assert_eq!(report.new_coverage_percent, Some(100.0));
    }

    #[test]
    fn resolves_package_relative_and_absolute_paths_against_the_diff() {
        let diff_files = "src/main/java/com/example/Foo.java";
        let diff = diff_map(&[(diff_files, &[10])]);
        let issues = vec![issue(
            "/home/ci/work/repo/src/main/java/com/example/Foo.java",
            10,
            10,
            Severity::Error,
        )];
        let coverages = vec![coverage("com/example/Foo.java", &[10], &[11])];

        let report = analyze_scan(
            &base_gate(),
            &diff,
            &issues,
            &coverages,
            &matcher(&[]),
            &matcher(&[]),
        );

        assert_eq!(report.issues[0].issue.file_path, diff_files);
        assert!(report.issues[0].is_on_new_code);
        assert_eq!(report.new_issue_counts.error, 1);
        assert_eq!(report.file_coverages.len(), 1);
        assert_eq!(report.file_coverages[0].file_path, diff_files);
        assert_eq!(report.file_coverages[0].new_lines_found, 1);
        assert_eq!(report.file_coverages[0].new_lines_hit, 1);
        assert_eq!(report.new_lines_total, 1);
        assert_eq!(report.new_lines_covered, 1);
        assert_eq!(report.new_coverage_percent, Some(100.0));
    }

    #[test]
    fn ambiguous_suffixes_are_not_attributed_to_a_file() {
        let diff = diff_map(&[("module-a/Foo.java", &[1]), ("module-b/Foo.java", &[2])]);
        let issues = vec![
            issue("Foo.java", 2, 2, Severity::Error),
            issue("module-b/Foo.java", 2, 2, Severity::Warning),
        ];
        let coverages = vec![coverage("Foo.java", &[1, 2], &[])];

        let report = analyze_scan(
            &base_gate(),
            &diff,
            &issues,
            &coverages,
            &matcher(&[]),
            &matcher(&[]),
        );

        assert_eq!(report.issues[0].issue.file_path, "Foo.java");
        assert!(!report.issues[0].is_on_new_code);
        assert_eq!(report.issues[1].issue.file_path, "module-b/Foo.java");
        assert!(report.issues[1].is_on_new_code);
        assert_eq!(report.new_issue_counts.warning, 1);
        assert_eq!(report.file_coverages[0].file_path, "Foo.java");
        assert_eq!(report.file_coverages[0].new_lines_found, 0);
        assert_eq!(report.new_lines_total, 0);
        assert_eq!(report.new_coverage_percent, None);
    }

    #[test]
    fn no_diff_marks_nothing_on_new_code_and_skips_new_conditions() {
        // A warning stays within the base gate's max_warnings (10), so only the
        // new-code conditions are relevant here.
        let issues = vec![issue("src/a.rs", 1, 1, Severity::Warning)];
        let coverages = vec![coverage("src/a.rs", &[1], &[])];
        let report = analyze_scan(
            &base_gate(),
            &HashMap::new(),
            &issues,
            &coverages,
            &matcher(&[]),
            &matcher(&[]),
        );

        assert!(!report.has_diff);
        assert!(!report.issues[0].is_on_new_code);
        assert_eq!(report.new_issue_counts, IssueCounts::default());
        assert_eq!(report.new_lines_total, 0);
        assert!(report.new_coverage_percent.is_none());
        assert_eq!(report.coverage_percent, Some(100.0));
        assert_eq!(report.status, GateStatus::Pass);
        for metric in ["new_coverage", "new_errors", "new_warnings"] {
            let condition = find_condition(&report.gate_evaluation, metric);
            assert!(condition.skipped);
            assert!(condition.passed);
        }
        assert!(find_condition(&report.gate_evaluation, "errors").passed);
        assert!(find_condition(&report.gate_evaluation, "warnings").passed);
    }

    #[test]
    fn new_errors_on_new_code_fail_the_scan() {
        let diff = diff_map(&[("src/a.rs", &[1])]);
        let issues = vec![issue("src/a.rs", 1, 1, Severity::Error)];
        let coverages = vec![coverage("src/a.rs", &[1], &[])];
        // Isolate the new-code error rule from the global error budget.
        let mut gate = base_gate();
        gate.max_errors = None;
        let report = analyze_scan(
            &gate,
            &diff,
            &issues,
            &coverages,
            &matcher(&[]),
            &matcher(&[]),
        );

        assert_eq!(report.status, GateStatus::Fail);
        let failed = report.gate_evaluation.failed_conditions();
        assert_eq!(failed.len(), 1);
        assert_eq!(failed[0].metric, "new_errors");
        assert_eq!(failed[0].actual, Some(1.0));
        assert_eq!(report.new_coverage_percent, Some(100.0));
    }

    #[test]
    fn missing_coverage_with_configured_thresholds_fails_the_scan() {
        let diff = diff_map(&[("src/a.rs", &[1, 2])]);
        let report = analyze_scan(&base_gate(), &diff, &[], &[], &matcher(&[]), &matcher(&[]));

        assert_eq!(report.status, GateStatus::Fail);
        assert!(!report.coverage_reported);
        assert_eq!(report.coverage_percent, None);
        assert_eq!(report.new_coverage_percent, None);
        let failed: Vec<&str> = report
            .gate_evaluation
            .failed_conditions()
            .into_iter()
            .map(|condition| condition.metric.as_str())
            .collect();
        assert_eq!(failed, vec!["new_coverage", "coverage"]);
    }

    #[test]
    fn merges_duplicate_coverage_records_with_covered_winning() {
        let diff = diff_map(&[("src/a.rs", &[1, 2, 3])]);
        let coverages = vec![
            coverage("src/a.rs", &[1], &[2]),
            coverage("src/a.rs", &[2], &[3]),
        ];
        // 2 of 3 lines covered: set thresholds low enough for the merge itself
        // to be the only thing under test.
        let mut gate = base_gate();
        gate.min_coverage = Some(50.0);
        gate.min_new_coverage = Some(50.0);
        let report = analyze_scan(&gate, &diff, &[], &coverages, &matcher(&[]), &matcher(&[]));

        assert_eq!(report.file_coverages.len(), 1);
        let file = &report.file_coverages[0];
        assert_eq!(file.lines_found, 3);
        assert_eq!(file.lines_hit, 2);
        assert_eq!(file.uncovered_lines, vec![3]);
        assert_eq!(file.new_uncovered_lines, vec![3]);
        assert_eq!(file.new_lines_found, 3);
        assert_eq!(file.new_lines_hit, 2);
        assert_eq!(report.status, GateStatus::Pass);
    }

    #[test]
    fn excludes_absolute_coverage_paths_by_relative_pattern() {
        let diff = diff_map(&[("src/config.ts", &[1])]);
        let coverages = vec![coverage("/abs/repo/src/config.ts", &[1], &[])];
        let gate = QualityGate {
            id: None,
            name: "No coverage rule".to_string(),
            is_default: false,
            min_new_coverage: None,
            max_new_errors: Some(0),
            max_new_warnings: Some(0),
            min_coverage: None,
            max_errors: Some(0),
            max_warnings: Some(5),
        };

        let report = analyze_scan(
            &gate,
            &diff,
            &[],
            &coverages,
            &matcher(&[]),
            &matcher(&["src/config.ts"]),
        );

        assert!(report.file_coverages.is_empty());
        assert_eq!(report.total_lines, 0);
        assert_eq!(report.covered_lines, 0);
        assert_eq!(report.coverage_percent, None);
        assert_eq!(report.new_lines_total, 0);
        assert!(report.coverage_reported);
        assert_eq!(report.status, GateStatus::Pass);
    }
}
