//! GitLab REST API v4 connector.

use reqwest::header::ACCEPT;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};

use super::client::{apply_header, response_text, url_with_segments};
use super::{BlameRange, MergeRequestInfo, ScmError, SourceFile};

#[derive(Debug, Deserialize)]
struct CompareResponse {
    #[serde(default)]
    diffs: Vec<GitLabFileDiff>,
    #[serde(default)]
    compare_timeout: bool,
}

#[derive(Debug, Deserialize)]
struct GitLabFileDiff {
    #[serde(default)]
    old_path: String,
    #[serde(default)]
    new_path: String,
    #[serde(default)]
    diff: String,
    #[serde(default)]
    new_file: bool,
    #[serde(default)]
    deleted_file: bool,
    #[serde(default)]
    too_large: bool,
    #[serde(default)]
    collapsed: bool,
}

#[derive(Debug, Deserialize)]
struct BlameEntry {
    commit: BlameCommit,
    #[serde(default)]
    lines: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct BlameCommit {
    id: String,
    #[serde(default)]
    author_name: Option<String>,
    #[serde(default)]
    committed_date: Option<String>,
}

#[derive(Debug, Serialize)]
pub(crate) struct CommitStatusPayload<'a> {
    pub state: &'a str,
    pub name: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_url: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub coverage: Option<f64>,
    #[serde(rename = "ref", skip_serializing_if = "Option::is_none")]
    pub ref_name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pipeline_id: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct MergeRequestResponse {
    state: String,
    sha: String,
}

pub(crate) async fn compare(
    http: &Client,
    base_url: &Url,
    token: Option<&str>,
    project_path: &str,
    base_ref: &str,
    head_ref: &str,
) -> Result<String, ScmError> {
    let mut url = url_with_segments(
        base_url,
        &[
            "api",
            "v4",
            "projects",
            project_path,
            "repository",
            "compare",
        ],
    )?;
    url.query_pairs_mut()
        .append_pair("from", base_ref)
        .append_pair("to", head_ref)
        .append_pair("straight", "false");

    let request = http.get(url).header(ACCEPT, "application/json");
    let request = apply_header(request, "PRIVATE-TOKEN", token.map(str::to_string))?;
    let response = request.send().await?;
    let body = response_text(response, &format!("GitLab comparison for `{project_path}`")).await?;
    let payload: CompareResponse = serde_json::from_str(&body)
        .map_err(|error| ScmError::Decode(format!("invalid GitLab compare response: {error}")))?;
    render_compare(payload)
}

pub(crate) async fn fetch_merge_request(
    http: &Client,
    base_url: &Url,
    token: Option<&str>,
    project_path: &str,
    iid: i64,
) -> Result<MergeRequestInfo, ScmError> {
    let iid = iid.to_string();
    let url = url_with_segments(
        base_url,
        &[
            "api",
            "v4",
            "projects",
            project_path,
            "merge_requests",
            &iid,
        ],
    )?;
    let request = http.get(url).header(ACCEPT, "application/json");
    let request = apply_header(request, "PRIVATE-TOKEN", token.map(str::to_string))?;
    let response = request.send().await?;
    let body = response_text(
        response,
        &format!("GitLab merge request !{iid} for `{project_path}`"),
    )
    .await?;
    let payload: MergeRequestResponse = serde_json::from_str(&body)
        .map_err(|error| ScmError::Decode(format!("invalid GitLab merge request: {error}")))?;
    Ok(MergeRequestInfo {
        state: payload.state,
        sha: payload.sha,
    })
}

pub(crate) async fn create_commit_status(
    http: &Client,
    base_url: &Url,
    token: Option<&str>,
    project_path: &str,
    commit_sha: &str,
    payload: &CommitStatusPayload<'_>,
) -> Result<(), ScmError> {
    let url = url_with_segments(
        base_url,
        &[
            "api",
            "v4",
            "projects",
            project_path,
            "statuses",
            commit_sha,
        ],
    )?;
    let request = http
        .post(url)
        .header(ACCEPT, "application/json")
        .json(payload);
    let request = apply_header(request, "PRIVATE-TOKEN", token.map(str::to_string))?;
    let response = request.send().await?;
    response_text(
        response,
        &format!("GitLab statuses for `{commit_sha}` in `{project_path}`"),
    )
    .await?;
    Ok(())
}

fn render_compare(payload: CompareResponse) -> Result<String, ScmError> {
    if payload.compare_timeout {
        return Err(ScmError::Incomplete(
            "GitLab comparison timed out or exceeded diff limits".to_string(),
        ));
    }

    let mut unified = String::new();
    for diff in payload.diffs {
        if diff.too_large || diff.collapsed {
            return Err(ScmError::Incomplete(format!(
                "GitLab omitted diff content for `{}`",
                diff.new_path
            )));
        }
        append_file_diff(&mut unified, &diff);
    }
    Ok(unified)
}

fn append_file_diff(output: &mut String, file: &GitLabFileDiff) {
    if file.diff.trim().is_empty() {
        return;
    }

    output.push_str("diff --git a/");
    output.push_str(&file.old_path);
    output.push_str(" b/");
    output.push_str(&file.new_path);
    output.push('\n');
    if file.new_file {
        output.push_str("--- /dev/null\n");
    } else {
        output.push_str("--- a/");
        output.push_str(&file.old_path);
        output.push('\n');
    }
    if file.deleted_file {
        output.push_str("+++ /dev/null\n");
    } else {
        output.push_str("+++ b/");
        output.push_str(&file.new_path);
        output.push('\n');
    }
    output.push_str(&file.diff);
    if !file.diff.ends_with('\n') {
        output.push('\n');
    }
}

pub(crate) async fn fetch_source(
    http: &Client,
    base_url: &Url,
    token: Option<&str>,
    project_path: &str,
    file_path: &str,
    commit_sha: &str,
) -> Result<SourceFile, ScmError> {
    let content = fetch_raw(http, base_url, token, project_path, file_path, commit_sha).await?;
    let (blame, blame_available) =
        match fetch_blame(http, base_url, token, project_path, file_path, commit_sha).await {
            Ok(blame) => (blame, true),
            Err(error) => {
                tracing::warn!(
                    provider = "gitlab",
                    %project_path,
                    %file_path,
                    %error,
                    "GitLab blame unavailable; returning source without annotations"
                );
                (Vec::new(), false)
            }
        };
    Ok(SourceFile {
        content,
        blame,
        blame_available,
    })
}

async fn fetch_raw(
    http: &Client,
    base_url: &Url,
    token: Option<&str>,
    project_path: &str,
    file_path: &str,
    commit_sha: &str,
) -> Result<String, ScmError> {
    let mut url = url_with_segments(
        base_url,
        &[
            "api",
            "v4",
            "projects",
            project_path,
            "repository",
            "files",
            file_path,
            "raw",
        ],
    )?;
    url.query_pairs_mut().append_pair("ref", commit_sha);

    let request = http.get(url).header(ACCEPT, "text/plain");
    let request = apply_header(request, "PRIVATE-TOKEN", token.map(str::to_string))?;
    let response = request.send().await?;
    response_text(
        response,
        &format!("GitLab file `{file_path}` at `{commit_sha}`"),
    )
    .await
}

async fn fetch_blame(
    http: &Client,
    base_url: &Url,
    token: Option<&str>,
    project_path: &str,
    file_path: &str,
    commit_sha: &str,
) -> Result<Vec<BlameRange>, ScmError> {
    let mut url = url_with_segments(
        base_url,
        &[
            "api",
            "v4",
            "projects",
            project_path,
            "repository",
            "files",
            file_path,
            "blame",
        ],
    )?;
    url.query_pairs_mut().append_pair("ref", commit_sha);

    let request = http.get(url).header(ACCEPT, "application/json");
    let request = apply_header(request, "PRIVATE-TOKEN", token.map(str::to_string))?;
    let response = request.send().await?;
    let body = response_text(
        response,
        &format!("GitLab blame for `{file_path}` at `{commit_sha}`"),
    )
    .await?;
    let entries: Vec<BlameEntry> = serde_json::from_str(&body)
        .map_err(|error| ScmError::Decode(format!("invalid GitLab blame response: {error}")))?;
    Ok(parse_blame(entries))
}

fn parse_blame(entries: Vec<BlameEntry>) -> Vec<BlameRange> {
    let mut next_line = 1_u32;
    let mut ranges = Vec::with_capacity(entries.len());

    for entry in entries {
        let Ok(count) = u32::try_from(entry.lines.len()) else {
            continue;
        };
        if count == 0 {
            continue;
        }
        let ending_line = next_line.saturating_add(count - 1);
        ranges.push(BlameRange {
            starting_line: next_line,
            ending_line,
            commit_sha: entry.commit.id,
            author_name: entry.commit.author_name,
            committed_at: entry.commit.committed_date,
        });
        next_line = ending_line.saturating_add(1);
    }

    ranges
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::diff_parser::parse_unified_diff;

    #[test]
    fn synthesizes_unified_diff_usable_by_the_clean_as_you_code_parser() {
        let payload: CompareResponse = serde_json::from_str(
            r#"{
                "compare_timeout": false,
                "diffs": [
                    {
                        "old_path": "src/lib.rs",
                        "new_path": "src/lib.rs",
                        "diff": "@@ -1,2 +1,3 @@\n fn main() {\n+    let answer = 42;\n     println!(\"x\");",
                        "new_file": false,
                        "deleted_file": false,
                        "too_large": false,
                        "collapsed": false
                    },
                    {
                        "old_path": "old.rs",
                        "new_path": "old.rs",
                        "diff": "@@ -1,1 +0,0 @@\n-gone",
                        "deleted_file": true
                    },
                    {
                        "old_path": "new.rs",
                        "new_path": "new.rs",
                        "diff": "@@ -0,0 +1,2 @@\n+one\n+two",
                        "new_file": true
                    }
                ]
            }"#,
        )
        .expect("fixture should decode");

        let unified = render_compare(payload).expect("diff should render");
        let parsed = parse_unified_diff(&unified);
        assert_eq!(parsed.len(), 2);
        assert!(parsed["src/lib.rs"].contains(&2));
        assert!(parsed["new.rs"].contains(&1));
        assert!(parsed["new.rs"].contains(&2));
        assert!(!parsed.contains_key("old.rs"));
    }

    #[test]
    fn rejects_incomplete_gitlab_comparisons() {
        let timeout: CompareResponse =
            serde_json::from_str(r#"{"compare_timeout": true, "diffs": []}"#).unwrap();
        assert!(matches!(
            render_compare(timeout),
            Err(ScmError::Incomplete(_))
        ));

        let too_large: CompareResponse = serde_json::from_str(
            r#"{"compare_timeout": false, "diffs": [{"old_path": "a", "new_path": "a", "too_large": true}]}"#,
        )
        .unwrap();
        assert!(matches!(
            render_compare(too_large),
            Err(ScmError::Incomplete(_))
        ));
    }

    #[test]
    fn converts_gitlab_blame_ranges_to_cumulative_line_numbers() {
        let entries: Vec<BlameEntry> = serde_json::from_str(
            r#"[
                {"commit": {"id": "aaa", "author_name": "Alice", "committed_date": "2026-01-01T00:00:00Z"}, "lines": ["one", "two"]},
                {"commit": {"id": "bbb", "author_name": "Bob", "committed_date": "2026-02-01T00:00:00Z"}, "lines": ["three"]}
            ]"#,
        )
        .unwrap();

        let ranges = parse_blame(entries);
        assert_eq!(ranges.len(), 2);
        assert_eq!((ranges[0].starting_line, ranges[0].ending_line), (1, 2));
        assert_eq!(ranges[0].commit_sha, "aaa");
        assert_eq!(ranges[0].author_name.as_deref(), Some("Alice"));
        assert_eq!((ranges[1].starting_line, ranges[1].ending_line), (3, 3));
        assert_eq!(ranges[1].commit_sha, "bbb");
    }
}
