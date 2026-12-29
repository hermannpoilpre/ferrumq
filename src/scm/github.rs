//! GitHub REST and GraphQL connector.

use reqwest::header::{ACCEPT, AUTHORIZATION};
use reqwest::{Client, Url};
use serde::Deserialize;

use super::client::{apply_header, response_text, url_with_segments};
use super::{BlameRange, ScmError, SourceFile};

const GITHUB_API_VERSION: &str = "2022-11-28";
const GITHUB_JSON_ACCEPT: &str = "application/vnd.github+json";
const GITHUB_DIFF_ACCEPT: &str = "application/vnd.github.diff";
const GITHUB_RAW_ACCEPT: &str = "application/vnd.github.raw+json";

const BLAME_QUERY: &str = r#"query FerrumQBlame($owner: String!, $repo: String!, $expression: String!, $path: String!) {
  repository(owner: $owner, name: $repo) {
    object(expression: $expression) {
      ... on Commit {
        blame(path: $path) {
          ranges {
            startingLine
            endingLine
            commit {
              oid
              author { name }
              committedDate
            }
          }
        }
      }
    }
  }
}"#;

#[derive(Debug, Deserialize)]
struct GraphQlResponse {
    #[serde(default)]
    data: Option<GraphQlData>,
    #[serde(default)]
    errors: Option<Vec<GraphQlError>>,
}

#[derive(Debug, Deserialize)]
struct GraphQlError {
    #[serde(default)]
    message: String,
}

#[derive(Debug, Deserialize)]
struct GraphQlData {
    #[serde(default)]
    repository: Option<GraphQlRepository>,
}

#[derive(Debug, Deserialize)]
struct GraphQlRepository {
    #[serde(default)]
    object: Option<GraphQlObject>,
}

#[derive(Debug, Deserialize)]
struct GraphQlObject {
    #[serde(default)]
    blame: Option<GraphQlBlame>,
}

#[derive(Debug, Deserialize)]
struct GraphQlBlame {
    #[serde(default)]
    ranges: Vec<GraphQlRange>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GraphQlRange {
    starting_line: u32,
    ending_line: u32,
    commit: GraphQlCommit,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GraphQlCommit {
    oid: String,
    #[serde(default)]
    author: Option<GraphQlAuthor>,
    #[serde(default)]
    committed_date: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GraphQlAuthor {
    #[serde(default)]
    name: Option<String>,
}

pub(crate) fn api_base(base_url: &Url) -> Result<Url, ScmError> {
    let host = base_url.host_str().unwrap_or_default().to_ascii_lowercase();

    if host == "github.com" || host == "www.github.com" {
        return Url::parse("https://api.github.com")
            .map_err(|error| ScmError::Config(format!("invalid GitHub API URL: {error}")));
    }
    if host == "api.github.com" {
        return Ok(base_url.clone());
    }

    let trimmed = base_url.path().trim_end_matches('/');
    if trimmed.ends_with("/api/v3") {
        let mut api = base_url.clone();
        api.set_path(trimmed);
        return Ok(api);
    }

    url_with_segments(base_url, &["api", "v3"])
}

fn graphql_url(base_url: &Url) -> Result<Url, ScmError> {
    let host = base_url.host_str().unwrap_or_default().to_ascii_lowercase();
    if host == "github.com" || host == "www.github.com" || host == "api.github.com" {
        return Url::parse("https://api.github.com/graphql")
            .map_err(|error| ScmError::Config(format!("invalid GitHub GraphQL URL: {error}")));
    }

    let mut url = base_url.clone();
    url.set_path("/api/graphql");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

fn repo_parts(project_path: &str) -> Result<(&str, &str), ScmError> {
    let mut parts = project_path.split('/');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(owner), Some(repo), None) if !owner.is_empty() && !repo.is_empty() => {
            Ok((owner, repo))
        }
        _ => Err(ScmError::Config(format!(
            "GitHub project path must have the form `owner/repo`, got `{project_path}`"
        ))),
    }
}

pub(crate) async fn compare(
    http: &Client,
    base_url: &Url,
    token: Option<&str>,
    project_path: &str,
    base_ref: &str,
    head_ref: &str,
) -> Result<String, ScmError> {
    let api = api_base(base_url)?;
    let (owner, repo) = repo_parts(project_path)?;
    let basehead = format!("{base_ref}...{head_ref}");
    let url = url_with_segments(&api, &["repos", owner, repo, "compare", &basehead])?;

    let request = http
        .get(url)
        .header(ACCEPT, GITHUB_DIFF_ACCEPT)
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION);
    let request = apply_header(
        request,
        AUTHORIZATION.as_str(),
        token.map(|value| format!("Bearer {value}")),
    )?;
    let response = request.send().await?;
    response_text(response, &format!("GitHub comparison for `{project_path}`")).await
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
                    provider = "github",
                    %project_path,
                    %file_path,
                    %error,
                    "GitHub blame unavailable; returning source without annotations"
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
    let api = api_base(base_url)?;
    let (owner, repo) = repo_parts(project_path)?;
    let mut segments = vec!["repos", owner, repo, "contents"];
    segments.extend(file_path.split('/'));
    let mut url = url_with_segments(&api, &segments)?;
    url.query_pairs_mut().append_pair("ref", commit_sha);

    let request = http
        .get(url)
        .header(ACCEPT, GITHUB_RAW_ACCEPT)
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION);
    let request = apply_header(
        request,
        AUTHORIZATION.as_str(),
        token.map(|value| format!("Bearer {value}")),
    )?;
    let response = request.send().await?;
    response_text(
        response,
        &format!("GitHub file `{file_path}` at `{commit_sha}`"),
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
    let (owner, repo) = repo_parts(project_path)?;
    let url = graphql_url(base_url)?;
    let payload = serde_json::json!({
        "query": BLAME_QUERY,
        "variables": {
            "owner": owner,
            "repo": repo,
            "expression": commit_sha,
            "path": file_path,
        }
    });

    let request = http
        .post(url)
        .header(ACCEPT, GITHUB_JSON_ACCEPT)
        .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
        .json(&payload);
    let request = apply_header(
        request,
        AUTHORIZATION.as_str(),
        token.map(|value| format!("Bearer {value}")),
    )?;
    let response = request.send().await?;
    let body = response_text(
        response,
        &format!("GitHub blame for `{file_path}` at `{commit_sha}`"),
    )
    .await?;
    parse_graphql_blame(&body)
}

fn parse_graphql_blame(body: &str) -> Result<Vec<BlameRange>, ScmError> {
    let response: GraphQlResponse = serde_json::from_str(body)
        .map_err(|error| ScmError::Decode(format!("invalid GitHub GraphQL response: {error}")))?;

    if let Some(errors) = response.errors.as_ref().filter(|errors| !errors.is_empty()) {
        let messages = errors
            .iter()
            .map(|error| error.message.as_str())
            .filter(|message| !message.is_empty())
            .collect::<Vec<_>>()
            .join("; ");
        return Err(ScmError::Decode(format!(
            "GitHub GraphQL error: {messages}"
        )));
    }

    let blame = response
        .data
        .and_then(|data| data.repository)
        .and_then(|repository| repository.object)
        .and_then(|object| object.blame)
        .ok_or_else(|| {
            ScmError::Decode("GitHub GraphQL response did not contain blame data".to_string())
        })?;

    Ok(blame
        .ranges
        .into_iter()
        .filter(|range| range.ending_line >= range.starting_line && range.starting_line > 0)
        .map(|range| BlameRange {
            starting_line: range.starting_line,
            ending_line: range.ending_line,
            commit_sha: range.commit.oid,
            author_name: range.commit.author.and_then(|author| author.name),
            committed_at: range.commit.committed_date,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_github_cloud_and_enterprise_api_bases() {
        let cloud = Url::parse("https://github.com").unwrap();
        assert_eq!(
            api_base(&cloud).unwrap().as_str(),
            "https://api.github.com/"
        );

        let api = Url::parse("https://api.github.com").unwrap();
        assert_eq!(api_base(&api).unwrap().as_str(), "https://api.github.com/");

        let enterprise = Url::parse("https://git.example.com").unwrap();
        assert_eq!(
            api_base(&enterprise).unwrap().as_str(),
            "https://git.example.com/api/v3"
        );

        let enterprise_api = Url::parse("https://git.example.com/api/v3").unwrap();
        assert_eq!(
            api_base(&enterprise_api).unwrap().as_str(),
            "https://git.example.com/api/v3"
        );
        assert_eq!(
            graphql_url(&enterprise).unwrap().as_str(),
            "https://git.example.com/api/graphql"
        );
    }

    #[test]
    fn parses_graphql_blame_ranges() {
        let body = r#"{
            "data": {
                "repository": {
                    "object": {
                        "blame": {
                            "ranges": [
                                {"startingLine": 1, "endingLine": 2, "commit": {"oid": "aaa", "author": {"name": "Alice"}, "committedDate": "2026-01-01T00:00:00Z"}},
                                {"startingLine": 3, "endingLine": 3, "commit": {"oid": "bbb", "author": null, "committedDate": "2026-02-01T00:00:00Z"}}
                            ]
                        }
                    }
                }
            }
        }"#;
        let ranges = parse_graphql_blame(body).expect("blame should parse");
        assert_eq!(ranges.len(), 2);
        assert_eq!((ranges[0].starting_line, ranges[0].ending_line), (1, 2));
        assert_eq!(ranges[0].author_name.as_deref(), Some("Alice"));
        assert_eq!(ranges[1].commit_sha, "bbb");
        assert_eq!(ranges[1].author_name, None);
    }

    #[test]
    fn surfaces_graphql_errors() {
        let body = r#"{"errors": [{"message": "Resource not accessible by integration"}]}"#;
        let error = parse_graphql_blame(body).unwrap_err();
        assert!(matches!(error, ScmError::Decode(message) if message.contains("not accessible")));
    }
}
