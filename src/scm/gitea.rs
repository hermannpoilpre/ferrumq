//! Gitea REST API v1 connector.

use reqwest::header::{ACCEPT, AUTHORIZATION};
use reqwest::{Client, Url};

use super::client::{apply_header, response_text, url_with_segments};
use super::{ScmError, SourceFile};

pub(crate) fn api_base(base_url: &Url) -> Result<Url, ScmError> {
    let trimmed = base_url.path().trim_end_matches('/');
    if trimmed.ends_with("/api/v1") {
        let mut api = base_url.clone();
        api.set_path(trimmed);
        Ok(api)
    } else {
        url_with_segments(base_url, &["api", "v1"])
    }
}

fn repo_parts(project_path: &str) -> Result<(&str, &str), ScmError> {
    let mut parts = project_path.split('/');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(owner), Some(repo), None) if !owner.is_empty() && !repo.is_empty() => {
            Ok((owner, repo))
        }
        _ => Err(ScmError::Config(format!(
            "Gitea project path must have the form `owner/repo`, got `{project_path}`"
        ))),
    }
}

fn authorization(token: Option<&str>) -> Option<String> {
    token.map(|value| format!("token {value}"))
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
    let mut url = url_with_segments(&api, &["repos", owner, repo, "compare", &basehead])?;
    url.query_pairs_mut().append_pair("output", "diff");

    let request = http.get(url).header(ACCEPT, "text/plain");
    let request = apply_header(request, AUTHORIZATION.as_str(), authorization(token))?;
    let response = request.send().await?;
    response_text(response, &format!("Gitea comparison for `{project_path}`")).await
}

pub(crate) async fn fetch_source(
    http: &Client,
    base_url: &Url,
    token: Option<&str>,
    project_path: &str,
    file_path: &str,
    commit_sha: &str,
) -> Result<SourceFile, ScmError> {
    let api = api_base(base_url)?;
    let (owner, repo) = repo_parts(project_path)?;
    let mut segments = vec!["repos", owner, repo, "raw"];
    segments.extend(file_path.split('/'));
    let mut url = url_with_segments(&api, &segments)?;
    url.query_pairs_mut().append_pair("ref", commit_sha);

    let request = http.get(url).header(ACCEPT, "text/plain");
    let request = apply_header(request, AUTHORIZATION.as_str(), authorization(token))?;
    let response = request.send().await?;
    let content = response_text(
        response,
        &format!("Gitea file `{file_path}` at `{commit_sha}`"),
    )
    .await?;

    // Gitea stable does not expose a blame endpoint yet, so source retrieval
    // succeeds with an explicit `blameAvailable = false`.
    Ok(SourceFile {
        content,
        blame: Vec::new(),
        blame_available: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_api_base_with_or_without_version_suffix() {
        let root = Url::parse("https://gitea.example.com").unwrap();
        assert_eq!(
            api_base(&root).unwrap().as_str(),
            "https://gitea.example.com/api/v1"
        );

        let versioned = Url::parse("https://gitea.example.com/api/v1").unwrap();
        assert_eq!(
            api_base(&versioned).unwrap().as_str(),
            "https://gitea.example.com/api/v1"
        );
    }
}
