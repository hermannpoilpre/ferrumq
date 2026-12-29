//! SARIF 2.1.0 parser.
//!
//! Extracts normalized issues (tool, rule, severity, location, message) and a
//! stable SHA-256 fingerprint from every run of a SARIF log.

use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use thiserror::Error;

use super::uri_to_path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
    Note,
}

impl Severity {
    pub fn as_str(self) -> &'static str {
        match self {
            Severity::Error => "error",
            Severity::Warning => "warning",
            Severity::Note => "note",
        }
    }
}

impl fmt::Display for Severity {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// One static-analysis issue extracted from a SARIF result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SarifIssue {
    pub tool: String,
    pub rule_id: String,
    pub severity: Severity,
    pub message: String,
    pub file_path: String,
    pub start_line: Option<u32>,
    pub end_line: Option<u32>,
    pub fingerprint: String,
    pub raw_sarif: Value,
}

#[derive(Debug, Error)]
pub enum SarifError {
    #[error("invalid SARIF JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("unsupported SARIF version `{0}`: expected 2.1.0")]
    UnsupportedVersion(String),
    #[error("invalid SARIF document: {0}")]
    Invalid(String),
}

/// Parses a SARIF 2.1.0 document into normalized issues.
///
/// Results without a usable physical file location are skipped because an
/// issue must be attached to a source file.
pub fn parse_sarif(input: &str) -> Result<Vec<SarifIssue>, SarifError> {
    let root: Value = serde_json::from_str(input)?;
    if !root.is_object() {
        return Err(SarifError::Invalid(
            "root must be a JSON object".to_string(),
        ));
    }

    if let Some(version) = root.get("version").and_then(Value::as_str) {
        if version != "2.1.0" && !version.starts_with("2.1.") {
            return Err(SarifError::UnsupportedVersion(version.to_string()));
        }
    }

    let runs = root
        .get("runs")
        .ok_or_else(|| SarifError::Invalid("missing `runs` array".to_string()))?
        .as_array()
        .ok_or_else(|| SarifError::Invalid("`runs` must be an array".to_string()))?;

    let mut issues = Vec::new();
    for (run_index, run_value) in runs.iter().enumerate() {
        let run = SarifRun::deserialize(run_value)
            .map_err(|error| SarifError::Invalid(format!("run {run_index}: {error}")))?;
        let raw_results = run_value.get("results").and_then(Value::as_array);

        for (result_index, result) in run.results.iter().enumerate() {
            let raw_sarif = raw_results
                .and_then(|results| results.get(result_index))
                .cloned()
                .unwrap_or(Value::Null);
            if let Some(issue) = build_issue(&run, result, raw_sarif) {
                issues.push(issue);
            }
        }
    }

    Ok(issues)
}

fn build_issue(run: &SarifRun, result: &SarifResult, raw_sarif: Value) -> Option<SarifIssue> {
    let (file_path, region) = result.locations.iter().find_map(|location| {
        let physical = location.physical_location.as_ref()?;
        let artifact = physical.artifact_location.as_ref()?;
        let uri = resolve_artifact_uri(run, artifact)?;
        let path = uri_to_path(uri);
        if path.is_empty() {
            None
        } else {
            Some((path, physical.region.as_ref()))
        }
    })?;

    let tool = if run.tool.driver.name.trim().is_empty() {
        "unknown".to_string()
    } else {
        run.tool.driver.name.clone()
    };

    let rule_id = resolve_rule_id(run, result);
    let rule = resolve_rule(run, result, &rule_id);

    let level = result.level.as_deref().or_else(|| {
        rule.and_then(|rule| rule.default_configuration.as_ref())
            .and_then(|configuration| configuration.level.as_deref())
    });
    let severity = severity_from_level(level);

    let message = result
        .message
        .as_ref()
        .map(|message| match message.text.as_deref() {
            Some(text) if !text.trim().is_empty() => text,
            _ => message.markdown.as_deref().unwrap_or(""),
        })
        .unwrap_or("")
        .to_string();

    let (start_line, end_line) = normalize_line_range(region);
    let fingerprint = compute_fingerprint(&tool, &rule_id, &file_path, start_line, &message);

    Some(SarifIssue {
        tool,
        rule_id,
        severity,
        message,
        file_path,
        start_line,
        end_line,
        fingerprint,
        raw_sarif,
    })
}

fn resolve_artifact_uri<'a>(
    run: &'a SarifRun,
    artifact: &'a SarifArtifactLocation,
) -> Option<&'a str> {
    if let Some(uri) = artifact.uri.as_deref() {
        if !uri.trim().is_empty() {
            return Some(uri);
        }
    }
    let index = artifact.index?;
    run.artifacts
        .get(index)?
        .location
        .as_ref()?
        .uri
        .as_deref()
        .filter(|uri| !uri.trim().is_empty())
}

fn resolve_rule_id(run: &SarifRun, result: &SarifResult) -> String {
    if let Some(rule_id) = result.rule_id.as_deref() {
        if !rule_id.trim().is_empty() {
            return rule_id.to_string();
        }
    }
    if let Some(rule) = result
        .rule
        .as_ref()
        .and_then(|reference| reference.index)
        .and_then(|index| run.tool.driver.rules.get(index))
    {
        if !rule.id.trim().is_empty() {
            return rule.id.clone();
        }
    }
    "unknown".to_string()
}

fn resolve_rule<'a>(
    run: &'a SarifRun,
    result: &SarifResult,
    rule_id: &str,
) -> Option<&'a SarifRule> {
    result
        .rule
        .as_ref()
        .and_then(|reference| reference.index)
        .and_then(|index| run.tool.driver.rules.get(index))
        .or_else(|| {
            run.tool
                .driver
                .rules
                .iter()
                .find(|rule| !rule.id.is_empty() && rule.id == rule_id)
        })
}

fn severity_from_level(level: Option<&str>) -> Severity {
    match level
        .map(|value| value.trim().to_ascii_lowercase())
        .as_deref()
    {
        Some("error") => Severity::Error,
        Some("note") | Some("none") => Severity::Note,
        _ => Severity::Warning,
    }
}

fn normalize_line_range(region: Option<&SarifRegion>) -> (Option<u32>, Option<u32>) {
    let start = region.and_then(|region| region.start_line);
    let end = region.and_then(|region| region.end_line);
    match (start, end) {
        (Some(start), Some(end)) => (Some(start), Some(end.max(start))),
        (Some(start), None) => (Some(start), Some(start)),
        (None, Some(end)) => (Some(end), Some(end)),
        (None, None) => (None, None),
    }
}

fn compute_fingerprint(
    tool: &str,
    rule_id: &str,
    file_path: &str,
    start_line: Option<u32>,
    message: &str,
) -> String {
    let mut hasher = Sha256::new();
    let line = start_line.map(|line| line.to_string()).unwrap_or_default();
    for part in [tool, rule_id, file_path, line.as_str(), message] {
        hasher.update(part.as_bytes());
        hasher.update([0]);
    }
    hex::encode(hasher.finalize())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarifRun {
    tool: SarifTool,
    #[serde(default)]
    results: Vec<SarifResult>,
    #[serde(default)]
    artifacts: Vec<SarifArtifact>,
}

#[derive(Debug, Deserialize)]
struct SarifTool {
    driver: SarifDriver,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarifDriver {
    #[serde(default)]
    name: String,
    #[serde(default)]
    rules: Vec<SarifRule>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarifRule {
    #[serde(default)]
    id: String,
    default_configuration: Option<SarifRuleConfiguration>,
}

#[derive(Debug, Deserialize)]
struct SarifRuleConfiguration {
    level: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarifResult {
    rule_id: Option<String>,
    rule: Option<SarifRuleReference>,
    level: Option<String>,
    message: Option<SarifMessage>,
    #[serde(default)]
    locations: Vec<SarifLocation>,
}

#[derive(Debug, Deserialize)]
struct SarifRuleReference {
    index: Option<usize>,
}

#[derive(Debug, Deserialize)]
struct SarifMessage {
    text: Option<String>,
    markdown: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarifLocation {
    physical_location: Option<SarifPhysicalLocation>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarifPhysicalLocation {
    artifact_location: Option<SarifArtifactLocation>,
    region: Option<SarifRegion>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarifArtifactLocation {
    uri: Option<String>,
    index: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SarifRegion {
    start_line: Option<u32>,
    end_line: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct SarifArtifact {
    location: Option<SarifArtifactLocation>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sarif_with_results(results: Value) -> String {
        json!({
            "version": "2.1.0",
            "runs": [{
                "tool": {
                    "driver": {
                        "name": "clippy",
                        "rules": [
                            { "id": "R1", "defaultConfiguration": { "level": "error" } },
                            { "id": "R2" }
                        ]
                    }
                },
                "results": results
            }]
        })
        .to_string()
    }

    fn simple_result(rule_id: &str, level: &str, uri: &str, line: u32) -> Value {
        json!({
            "ruleId": rule_id,
            "level": level,
            "message": { "text": "problem" },
            "locations": [{
                "physicalLocation": {
                    "artifactLocation": { "uri": uri },
                    "region": { "startLine": line }
                }
            }]
        })
    }

    #[test]
    fn parses_minimal_sarif_document() {
        let sarif = r#"{
            "version": "2.1.0",
            "runs": [{
                "tool": {
                    "driver": {
                        "name": "semgrep",
                        "rules": [{ "id": "rust.lang.correctness", "defaultConfiguration": { "level": "error" } }]
                    }
                },
                "results": [{
                    "ruleId": "rust.lang.correctness",
                    "message": { "text": "Avoid foo" },
                    "locations": [{
                        "physicalLocation": {
                            "artifactLocation": { "uri": "src/main.rs" },
                            "region": { "startLine": 10, "endLine": 12 }
                        }
                    }]
                }]
            }]
        }"#;

        let issues = parse_sarif(sarif).expect("valid SARIF");
        assert_eq!(issues.len(), 1);
        let issue = &issues[0];
        assert_eq!(issue.tool, "semgrep");
        assert_eq!(issue.rule_id, "rust.lang.correctness");
        assert_eq!(issue.severity, Severity::Error);
        assert_eq!(issue.message, "Avoid foo");
        assert_eq!(issue.file_path, "src/main.rs");
        assert_eq!(issue.start_line, Some(10));
        assert_eq!(issue.end_line, Some(12));
        assert_eq!(issue.fingerprint.len(), 64);
        assert!(issue
            .fingerprint
            .chars()
            .all(|character| character.is_ascii_hexdigit()));
        assert_eq!(issue.raw_sarif["ruleId"], "rust.lang.correctness");
    }

    #[test]
    fn maps_levels_and_defaults_to_warning() {
        let sarif = sarif_with_results(json!([
            simple_result("R1", "error", "a.rs", 1),
            simple_result("R1", "warning", "a.rs", 2),
            simple_result("R1", "note", "a.rs", 3),
            simple_result("R1", "none", "a.rs", 4),
            simple_result("R1", "unexpected", "a.rs", 5)
        ]));
        let issues = parse_sarif(&sarif).expect("valid SARIF");
        let severities: Vec<Severity> = issues.iter().map(|issue| issue.severity).collect();
        assert_eq!(
            severities,
            vec![
                Severity::Error,
                Severity::Warning,
                Severity::Note,
                Severity::Note,
                Severity::Warning
            ]
        );

        let without_level = json!([{
            "ruleId": "R2",
            "message": { "text": "no level anywhere" },
            "locations": [{ "physicalLocation": {
                "artifactLocation": { "uri": "a.rs" },
                "region": { "startLine": 1 }
            }}]
        }]);
        let issues = parse_sarif(&sarif_with_results(without_level)).expect("valid SARIF");
        assert_eq!(issues[0].severity, Severity::Warning);
    }

    #[test]
    fn result_level_overrides_rule_default_level() {
        let result = json!([{
            "ruleId": "R1",
            "level": "note",
            "message": { "text": "overridden" },
            "locations": [{ "physicalLocation": {
                "artifactLocation": { "uri": "a.rs" },
                "region": { "startLine": 1 }
            }}]
        }]);
        let issues = parse_sarif(&sarif_with_results(result)).expect("valid SARIF");
        assert_eq!(issues[0].severity, Severity::Note);
    }

    #[test]
    fn resolves_rule_id_and_default_level_from_rule_index() {
        let result = json!([{
            "rule": { "index": 0 },
            "message": { "text": "indexed rule" },
            "locations": [{ "physicalLocation": {
                "artifactLocation": { "uri": "a.rs" },
                "region": { "startLine": 4 }
            }}]
        }]);
        let issues = parse_sarif(&sarif_with_results(result)).expect("valid SARIF");
        assert_eq!(issues[0].rule_id, "R1");
        assert_eq!(issues[0].severity, Severity::Error);
    }

    #[test]
    fn missing_rule_id_falls_back_to_unknown() {
        let result = json!([{
            "message": { "text": "orphan" },
            "locations": [{ "physicalLocation": {
                "artifactLocation": { "uri": "a.rs" },
                "region": { "startLine": 1 }
            }}]
        }]);
        let issues = parse_sarif(&sarif_with_results(result)).expect("valid SARIF");
        assert_eq!(issues[0].rule_id, "unknown");
    }

    #[test]
    fn resolves_artifact_uri_from_artifact_index() {
        let sarif = json!({
            "version": "2.1.0",
            "runs": [{
                "tool": { "driver": { "name": "tool" } },
                "artifacts": [{ "location": { "uri": "src/from-artifact.rs" } }],
                "results": [{
                    "ruleId": "R",
                    "message": { "text": "msg" },
                    "locations": [{ "physicalLocation": {
                        "artifactLocation": { "index": 0 },
                        "region": { "startLine": 3 }
                    }}]
                }]
            }]
        })
        .to_string();
        let issues = parse_sarif(&sarif).expect("valid SARIF");
        assert_eq!(issues[0].file_path, "src/from-artifact.rs");
    }

    #[test]
    fn skips_results_without_physical_file_location() {
        let result = json!([
            {
                "ruleId": "R1",
                "message": { "text": "no location" }
            },
            {
                "ruleId": "R1",
                "message": { "text": "logical only" },
                "locations": [{ "logicalLocations": [{ "name": "fn" }] }]
            },
            simple_result("R1", "warning", "kept.rs", 1)
        ]);
        let issues = parse_sarif(&sarif_with_results(result)).expect("valid SARIF");
        assert_eq!(issues.len(), 1);
        assert_eq!(issues[0].file_path, "kept.rs");
    }

    #[test]
    fn normalizes_file_uris_and_percent_encoding() {
        let uri = "file:///home/ci/project/src/my%20file.rs";
        let issues = parse_sarif(&sarif_with_results(json!([simple_result(
            "R1", "warning", uri, 2
        )])))
        .expect("valid SARIF");
        assert_eq!(issues[0].file_path, "/home/ci/project/src/my file.rs");
    }

    #[test]
    fn normalizes_missing_and_inverted_end_lines() {
        let results = json!([
            {
                "ruleId": "R1",
                "message": { "text": "no end line" },
                "locations": [{ "physicalLocation": {
                    "artifactLocation": { "uri": "a.rs" },
                    "region": { "startLine": 7 }
                }}]
            },
            {
                "ruleId": "R1",
                "message": { "text": "inverted" },
                "locations": [{ "physicalLocation": {
                    "artifactLocation": { "uri": "a.rs" },
                    "region": { "startLine": 9, "endLine": 4 }
                }}]
            },
            {
                "ruleId": "R1",
                "message": { "text": "only end" },
                "locations": [{ "physicalLocation": {
                    "artifactLocation": { "uri": "a.rs" },
                    "region": { "endLine": 5 }
                }}]
            },
            {
                "ruleId": "R1",
                "message": { "text": "no region" },
                "locations": [{ "physicalLocation": {
                    "artifactLocation": { "uri": "a.rs" }
                }}]
            }
        ]);
        let issues = parse_sarif(&sarif_with_results(results)).expect("valid SARIF");
        assert_eq!(
            (issues[0].start_line, issues[0].end_line),
            (Some(7), Some(7))
        );
        assert_eq!(
            (issues[1].start_line, issues[1].end_line),
            (Some(9), Some(9))
        );
        assert_eq!(
            (issues[2].start_line, issues[2].end_line),
            (Some(5), Some(5))
        );
        assert_eq!((issues[3].start_line, issues[3].end_line), (None, None));
    }

    #[test]
    fn falls_back_to_markdown_message() {
        let results = json!([
            {
                "ruleId": "R1",
                "message": { "text": "  ", "markdown": "**markdown**" },
                "locations": [{ "physicalLocation": {
                    "artifactLocation": { "uri": "a.rs" },
                    "region": { "startLine": 1 }
                }}]
            },
            {
                "ruleId": "R1",
                "message": { "markdown": "only markdown" },
                "locations": [{ "physicalLocation": {
                    "artifactLocation": { "uri": "a.rs" },
                    "region": { "startLine": 2 }
                }}]
            }
        ]);
        let issues = parse_sarif(&sarif_with_results(results)).expect("valid SARIF");
        assert_eq!(issues[0].message, "**markdown**");
        assert_eq!(issues[1].message, "only markdown");
    }

    #[test]
    fn parses_multiple_runs() {
        let sarif = json!({
            "version": "2.1.0",
            "runs": [
                {
                    "tool": { "driver": { "name": "first" } },
                    "results": [simple_result("A", "error", "a.rs", 1)]
                },
                {
                    "tool": { "driver": { "name": "second" } },
                    "results": []
                },
                {
                    "tool": { "driver": { "name": "third" } },
                    "results": [simple_result("B", "note", "b.rs", 2)]
                }
            ]
        })
        .to_string();
        let issues = parse_sarif(&sarif).expect("valid SARIF");
        assert_eq!(issues.len(), 2);
        assert_eq!(issues[0].tool, "first");
        assert_eq!(issues[1].tool, "third");
    }

    #[test]
    fn fingerprint_is_stable_and_content_sensitive() {
        let base = parse_sarif(&sarif_with_results(json!([simple_result(
            "R1", "error", "src/a.rs", 3
        )])))
        .expect("valid SARIF");
        let same = parse_sarif(&sarif_with_results(json!([simple_result(
            "R1", "error", "src/a.rs", 3
        )])))
        .expect("valid SARIF");
        assert_eq!(base[0].fingerprint, same[0].fingerprint);

        let other_line = parse_sarif(&sarif_with_results(json!([simple_result(
            "R1", "error", "src/a.rs", 4
        )])))
        .expect("valid SARIF");
        let other_rule = parse_sarif(&sarif_with_results(json!([simple_result(
            "R2", "error", "src/a.rs", 3
        )])))
        .expect("valid SARIF");
        let other_file = parse_sarif(&sarif_with_results(json!([simple_result(
            "R1", "error", "src/b.rs", 3
        )])))
        .expect("valid SARIF");
        assert_ne!(base[0].fingerprint, other_line[0].fingerprint);
        assert_ne!(base[0].fingerprint, other_rule[0].fingerprint);
        assert_ne!(base[0].fingerprint, other_file[0].fingerprint);
    }

    #[test]
    fn preserves_extra_sarif_properties_in_raw_payload() {
        let results = json!([{
            "ruleId": "R1",
            "level": "warning",
            "message": { "text": "msg" },
            "properties": { "precision": "very-high" },
            "locations": [{ "physicalLocation": {
                "artifactLocation": { "uri": "a.rs" },
                "region": { "startLine": 1 }
            }}]
        }]);
        let issues = parse_sarif(&sarif_with_results(results)).expect("valid SARIF");
        assert_eq!(issues[0].raw_sarif["properties"]["precision"], "very-high");
    }

    #[test]
    fn rejects_invalid_documents() {
        assert!(matches!(
            parse_sarif("{not json").unwrap_err(),
            SarifError::Json(_)
        ));
        assert!(matches!(
            parse_sarif(r#"{"version":"2.0.0","runs":[]}"#).unwrap_err(),
            SarifError::UnsupportedVersion(_)
        ));
        assert!(matches!(
            parse_sarif(r#"{"version":"2.1.0"}"#).unwrap_err(),
            SarifError::Invalid(_)
        ));
        assert!(matches!(
            parse_sarif(r#"{"version":"2.1.0","runs":{}}"#).unwrap_err(),
            SarifError::Invalid(_)
        ));
        assert!(matches!(
            parse_sarif(r#"[]"#).unwrap_err(),
            SarifError::Invalid(_)
        ));
        assert!(matches!(
            parse_sarif(r#"{"version":"2.1.0","runs":[{"results":[]}]}"#).unwrap_err(),
            SarifError::Invalid(_)
        ));
    }

    #[test]
    fn empty_runs_are_valid() {
        let issues = parse_sarif(r#"{"version":"2.1.0","runs":[]}"#).expect("valid SARIF");
        assert!(issues.is_empty());
    }
}
