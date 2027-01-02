use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use axum::body::{to_bytes, Body};
use axum::extract::State;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{HeaderMap, Method, Request, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use ferrumq::api::auth::AdminAuth;
use ferrumq::build_router;
use ferrumq::db::Database;
use ferrumq::scm::{ScmClient, ScmError, ScmProvider};
use ferrumq::AppState;
use serde_json::{json, Value};
use sqlx::sqlite::SqlitePool;
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tower::ServiceExt;
use uuid::Uuid;

const ADMIN_USER: &str = "admin";
const ADMIN_PASSWORD: &str = "admin-password";
const INGEST_TOKEN: &str = "ci-secret-token";
const BOUNDARY: &str = "----ferrumqScmBoundary";

const SHA_ONE: &str = "1111111111111111111111111111111111111111";
const SHA_TWO: &str = "2222222222222222222222222222222222222222";
const SHA_THREE: &str = "3333333333333333333333333333333333333333";
const SHA_FOUR: &str = "4444444444444444444444444444444444444444";
const COMMIT_ONE: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const COMMIT_TWO: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const SOURCE_CONTENT: &str = "fn main() {\n    let answer = 42;\n    println!(\"{answer}\");\n}\n";
const SCM_DIFF: &str = r#"diff --git a/src/lib.rs b/src/lib.rs
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -1,2 +1,3 @@
 fn main() {
+    let answer = 42;
     println!("{answer}");
"#;
const GITLAB_HUNK: &str =
    "@@ -1,2 +1,3 @@\n fn main() {\n+    let answer = 42;\n     println!(\"{answer}\");\n";
const LCOV: &str = "SF:src/lib.rs\nDA:1,1\nDA:2,0\nend_of_record\n";

#[derive(Debug, Clone)]
struct CapturedRequest {
    method: String,
    path: String,
    query: Option<String>,
    authorization: Option<String>,
    private_token: Option<String>,
    accept: Option<String>,
    content_type: Option<String>,
    api_version: Option<String>,
    body: String,
}

#[derive(Clone)]
struct MockState {
    requests: Arc<Mutex<Vec<CapturedRequest>>>,
    merge_request_sha: Arc<Mutex<String>>,
    fail_statuses: Arc<AtomicBool>,
}

struct MockForge {
    base_url: String,
    requests: Arc<Mutex<Vec<CapturedRequest>>>,
    merge_request_sha: Arc<Mutex<String>>,
    fail_statuses: Arc<AtomicBool>,
    handle: JoinHandle<()>,
}

impl MockForge {
    async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("mock listener should bind");
        let addr = listener.local_addr().expect("mock address should resolve");
        let requests = Arc::new(Mutex::new(Vec::new()));
        let merge_request_sha = Arc::new(Mutex::new(SHA_TWO.to_string()));
        let fail_statuses = Arc::new(AtomicBool::new(false));
        let state = MockState {
            requests: Arc::clone(&requests),
            merge_request_sha: Arc::clone(&merge_request_sha),
            fail_statuses: Arc::clone(&fail_statuses),
        };
        let router = Router::new().fallback(mock_handler).with_state(state);
        let handle = tokio::spawn(async move {
            axum::serve(listener, router)
                .await
                .expect("mock forge should serve");
        });
        Self {
            base_url: format!("http://{addr}"),
            requests,
            merge_request_sha,
            fail_statuses,
            handle,
        }
    }

    fn set_merge_request_sha(&self, sha: &str) {
        *self
            .merge_request_sha
            .lock()
            .expect("mock MR SHA lock should not be poisoned") = sha.to_string();
    }

    fn fail_statuses(&self, fail: bool) {
        self.fail_statuses.store(fail, Ordering::SeqCst);
    }

    fn captured(&self) -> Vec<CapturedRequest> {
        self.requests
            .lock()
            .expect("mock request lock should not be poisoned")
            .clone()
    }
}

impl Drop for MockForge {
    fn drop(&mut self) {
        self.handle.abort();
    }
}

fn header_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
}

fn text_response(
    status: StatusCode,
    content_type: &'static str,
    body: impl Into<String>,
) -> Response {
    (
        status,
        [(CONTENT_TYPE, content_type)],
        Body::from(body.into()),
    )
        .into_response()
}

fn json_response(status: StatusCode, body: String) -> Response {
    text_response(status, "application/json", body)
}

async fn mock_handler(State(state): State<MockState>, request: Request<Body>) -> Response {
    let method = request.method().as_str().to_string();
    let path = request.uri().path().to_string();
    let query = request.uri().query().map(str::to_string);
    let headers = request.headers().clone();
    let body_bytes = to_bytes(request.into_body(), 2 * 1024 * 1024)
        .await
        .expect("mock request body should be readable");
    let body = String::from_utf8_lossy(&body_bytes).into_owned();

    state
        .requests
        .lock()
        .expect("mock request lock should not be poisoned")
        .push(CapturedRequest {
            method: method.clone(),
            path: path.clone(),
            query,
            authorization: header_value(&headers, "authorization"),
            private_token: header_value(&headers, "private-token"),
            accept: header_value(&headers, "accept"),
            content_type: header_value(&headers, "content-type"),
            api_version: header_value(&headers, "x-github-api-version"),
            body,
        });

    if path.contains("broken") {
        return text_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "text/plain",
            "upstream exploded: secret details",
        );
    }
    if path.contains("missing") {
        return text_response(StatusCode::NOT_FOUND, "text/plain", "not found");
    }

    if method == "GET" && path.contains("/merge_requests/") {
        let sha = state
            .merge_request_sha
            .lock()
            .expect("mock MR SHA lock should not be poisoned")
            .clone();
        return json_response(
            StatusCode::OK,
            json!({
                "state": "opened",
                "sha": sha,
                "iid": 42
            })
            .to_string(),
        );
    }
    if method == "POST" && path.contains("/statuses/") {
        if state.fail_statuses.load(Ordering::SeqCst) {
            return text_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "text/plain",
                "status upstream exploded: secret details",
            );
        }
        return json_response(
            StatusCode::CREATED,
            json!({
                "id": 1,
                "name": "ferrumq/quality-gate",
                "state": "pending"
            })
            .to_string(),
        );
    }

    if method == "POST" && path.ends_with("/api/graphql") {
        return json_response(
            StatusCode::OK,
            json!({
                "data": {
                    "repository": {
                        "object": {
                            "blame": {
                                "ranges": [
                                    {
                                        "startingLine": 1,
                                        "endingLine": 1,
                                        "commit": {
                                            "oid": COMMIT_ONE,
                                            "author": { "name": "Alice" },
                                            "committedDate": "2026-01-01T00:00:00Z"
                                        }
                                    },
                                    {
                                        "startingLine": 2,
                                        "endingLine": 4,
                                        "commit": {
                                            "oid": COMMIT_TWO,
                                            "author": { "name": "Bob" },
                                            "committedDate": "2026-01-02T00:00:00Z"
                                        }
                                    }
                                ]
                            }
                        }
                    }
                }
            })
            .to_string(),
        );
    }

    if path.ends_with("/repository/compare") {
        return json_response(
            StatusCode::OK,
            json!({
                "compare_timeout": false,
                "diffs": [{
                    "old_path": "src/lib.rs",
                    "new_path": "src/lib.rs",
                    "diff": GITLAB_HUNK,
                    "new_file": false,
                    "deleted_file": false,
                    "too_large": false,
                    "collapsed": false
                }]
            })
            .to_string(),
        );
    }

    if path.contains("/repository/files/") {
        if path.ends_with("/raw") {
            return text_response(StatusCode::OK, "text/plain", SOURCE_CONTENT);
        }
        if path.ends_with("/blame") {
            return json_response(
                StatusCode::OK,
                json!([
                    {
                        "commit": {
                            "id": COMMIT_ONE,
                            "author_name": "Alice",
                            "committed_date": "2026-01-01T00:00:00Z"
                        },
                        "lines": ["fn main() {"]
                    },
                    {
                        "commit": {
                            "id": COMMIT_TWO,
                            "author_name": "Bob",
                            "committed_date": "2026-01-02T00:00:00Z"
                        },
                        "lines": [
                            "    let answer = 42;",
                            "    println!(\"{answer}\");",
                            "}"
                        ]
                    }
                ])
                .to_string(),
            );
        }
    }

    if path.contains("/repos/") && path.contains("/compare/") {
        return text_response(StatusCode::OK, "text/plain", SCM_DIFF);
    }
    if path.contains("/repos/") && (path.contains("/contents/") || path.contains("/raw/")) {
        return text_response(StatusCode::OK, "text/plain", SOURCE_CONTENT);
    }

    text_response(
        StatusCode::NOT_FOUND,
        "text/plain",
        format!("unhandled mock path: {path}"),
    )
}

struct ScmTestApp {
    router: Router,
    db_url: String,
    dir: PathBuf,
}

impl ScmTestApp {
    async fn setup(scm: Option<ScmClient>) -> Self {
        let dir = std::env::temp_dir().join(format!("ferrumq-scm-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("temporary directory should be created");
        let db_path = dir.join("ferrumq.db");
        let db_url = format!("sqlite://{}", db_path.to_string_lossy());

        let database = Database::connect(&db_url)
            .await
            .expect("SQLite database should connect");
        database.migrate().await.expect("migrations should run");

        let admin_auth = AdminAuth::from_parts(Some(ADMIN_USER), Some(ADMIN_PASSWORD))
            .expect("valid admin credentials");
        let router = build_router(AppState {
            db: database,
            ingest_token: Some(INGEST_TOKEN.to_string()),
            admin_auth,
            scm,
            public_url: Some("https://ferrumq.example.com".to_string()),
        });
        Self {
            router,
            db_url,
            dir,
        }
    }

    async fn inspect(&self) -> SqlitePool {
        SqlitePool::connect(&self.db_url)
            .await
            .expect("inspection pool should connect")
    }
}

impl Drop for ScmTestApp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

struct Part<'a> {
    name: &'a str,
    content: &'a str,
}

impl<'a> Part<'a> {
    fn text(name: &'a str, content: &'a str) -> Self {
        Self { name, content }
    }
}

fn multipart_body(parts: &[Part<'_>]) -> String {
    let mut body = String::new();
    for part in parts {
        body.push_str(&format!("--{BOUNDARY}\r\n"));
        body.push_str(&format!(
            "Content-Disposition: form-data; name=\"{}\"\r\n\r\n",
            part.name
        ));
        body.push_str(part.content);
        body.push_str("\r\n");
    }
    body.push_str(&format!("--{BOUNDARY}--\r\n"));
    body
}

fn ingest_request(parts: &[Part<'_>]) -> Request<Body> {
    Request::builder()
        .method(Method::POST)
        .uri("/api/v1/ingest")
        .header(AUTHORIZATION, format!("Bearer {INGEST_TOKEN}"))
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={BOUNDARY}"),
        )
        .body(Body::from(multipart_body(parts)))
        .expect("ingest request should build")
}

fn basic_header() -> String {
    format!(
        "Basic {}",
        BASE64_STANDARD.encode(format!("{ADMIN_USER}:{ADMIN_PASSWORD}"))
    )
}

fn source_request(scan_id: &str, file_path: &str, authorized: bool) -> Request<Body> {
    let builder = Request::builder().method(Method::GET).uri(format!(
        "/api/v1/source?scanId={scan_id}&filePath={file_path}"
    ));
    let builder = if authorized {
        builder.header(AUTHORIZATION, basic_header())
    } else {
        builder
    };
    builder
        .body(Body::empty())
        .expect("source request should build")
}

fn patch_project_request(slug: &str, body: Value) -> Request<Body> {
    Request::builder()
        .method(Method::PATCH)
        .uri(format!("/api/v1/admin/projects/{slug}"))
        .header(AUTHORIZATION, basic_header())
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from(body.to_string()))
        .expect("project request should build")
}

async fn send(app: &ScmTestApp, request: Request<Body>) -> (StatusCode, Value) {
    let response = app
        .router
        .clone()
        .oneshot(request)
        .await
        .expect("router should respond");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 4 * 1024 * 1024)
        .await
        .expect("response body should be readable");
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap_or_else(|error| {
            panic!(
                "response is not JSON ({error}): {}",
                String::from_utf8_lossy(&bytes)
            )
        })
    };
    (status, body)
}

fn sarif_issue(line: u32) -> String {
    json!({
        "version": "2.1.0",
        "runs": [{
            "tool": {
                "driver": {
                    "name": "semgrep",
                    "rules": [{ "id": "test.rule" }]
                }
            },
            "results": [{
                "ruleId": "test.rule",
                "level": "error",
                "message": { "text": "unsafe code" },
                "locations": [{
                    "physicalLocation": {
                        "artifactLocation": { "uri": "src/lib.rs" },
                        "region": { "startLine": line }
                    }
                }]
            }]
        }]
    })
    .to_string()
}

fn scan_parts<'a>(slug: &'a str, branch: &'a str, sha: &'a str, sarif: &'a str) -> Vec<Part<'a>> {
    vec![
        Part::text("projectSlug", slug),
        Part::text("branch", branch),
        Part::text("commitSha", sha),
        Part::text("sarif", sarif),
        Part::text("coverage", LCOV),
    ]
}

fn scan_id(body: &Value) -> String {
    body["scanId"]
        .as_str()
        .expect("scanId should be a string")
        .to_string()
}

#[tokio::test]
async fn gitlab_connector_fetches_diff_source_and_blame() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");

    let diff = client
        .compare("group/repo", "base-ref", "head-ref")
        .await
        .expect("GitLab compare should succeed");
    assert!(diff.contains("+    let answer = 42;"));

    let source = client
        .fetch_source("group/repo", "src/lib.rs", SHA_TWO)
        .await
        .expect("GitLab source should be fetched");
    assert_eq!(source.content, SOURCE_CONTENT);
    assert!(source.blame_available);
    assert_eq!(source.blame.len(), 2);
    assert_eq!(source.blame[0].starting_line, 1);
    assert_eq!(source.blame[0].ending_line, 1);
    assert_eq!(source.blame[0].commit_sha, COMMIT_ONE);
    assert_eq!(source.blame[0].author_name.as_deref(), Some("Alice"));
    assert_eq!(source.blame[1].starting_line, 2);
    assert_eq!(source.blame[1].ending_line, 4);
    assert_eq!(source.blame[1].commit_sha, COMMIT_TWO);
    assert_eq!(source.blame[1].author_name.as_deref(), Some("Bob"));

    let requests = mock.captured();
    assert_eq!(requests.len(), 3);

    let compare = &requests[0];
    assert_eq!(compare.method, "GET");
    assert_eq!(
        compare.path,
        "/api/v4/projects/group%2Frepo/repository/compare"
    );
    let compare_query = compare.query.as_deref().unwrap_or_default();
    assert!(compare_query.contains("from=base-ref"));
    assert!(compare_query.contains("to=head-ref"));
    assert!(compare_query.contains("straight=false"));
    assert_eq!(compare.private_token.as_deref(), Some("gl-secret"));
    assert!(compare.authorization.is_none());

    let raw = &requests[1];
    assert_eq!(
        raw.path,
        "/api/v4/projects/group%2Frepo/repository/files/src%2Flib.rs/raw"
    );
    assert!(raw
        .query
        .as_deref()
        .unwrap_or_default()
        .contains(&format!("ref={SHA_TWO}")));
    assert_eq!(raw.private_token.as_deref(), Some("gl-secret"));

    let blame = &requests[2];
    assert_eq!(
        blame.path,
        "/api/v4/projects/group%2Frepo/repository/files/src%2Flib.rs/blame"
    );
    assert!(blame
        .query
        .as_deref()
        .unwrap_or_default()
        .contains(&format!("ref={SHA_TWO}")));

    let error = client
        .fetch_source("group/repo", "src/missing.rs", SHA_TWO)
        .await
        .expect_err("missing GitLab file should fail");
    assert!(matches!(error, ScmError::NotFound(_)), "got {error}");
}

#[tokio::test]
async fn github_connector_fetches_diff_source_and_blame() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitHub,
        &mock.base_url,
        Some("gh-secret".to_string()),
    )
    .expect("GitHub client should build");

    let diff = client
        .compare("owner/repo", "main", SHA_TWO)
        .await
        .expect("GitHub compare should succeed");
    assert!(diff.contains("+    let answer = 42;"));

    let source = client
        .fetch_source("owner/repo", "src/lib.rs", SHA_TWO)
        .await
        .expect("GitHub source should be fetched");
    assert_eq!(source.content, SOURCE_CONTENT);
    assert!(source.blame_available);
    assert_eq!(source.blame.len(), 2);
    assert_eq!(source.blame[0].starting_line, 1);
    assert_eq!(source.blame[1].starting_line, 2);
    assert_eq!(source.blame[1].ending_line, 4);
    assert_eq!(source.blame[1].commit_sha, COMMIT_TWO);
    assert_eq!(source.blame[1].author_name.as_deref(), Some("Bob"));

    let requests = mock.captured();
    assert_eq!(requests.len(), 3);

    let compare = &requests[0];
    assert_eq!(compare.method, "GET");
    assert_eq!(
        compare.path,
        format!("/api/v3/repos/owner/repo/compare/main...{SHA_TWO}")
    );
    assert_eq!(compare.authorization.as_deref(), Some("Bearer gh-secret"));
    assert_eq!(
        compare.accept.as_deref(),
        Some("application/vnd.github.diff")
    );
    assert_eq!(compare.api_version.as_deref(), Some("2022-11-28"));

    let raw = &requests[1];
    assert_eq!(raw.path, "/api/v3/repos/owner/repo/contents/src/lib.rs");
    assert!(raw
        .query
        .as_deref()
        .unwrap_or_default()
        .contains(&format!("ref={SHA_TWO}")));
    assert_eq!(
        raw.accept.as_deref(),
        Some("application/vnd.github.raw+json")
    );
    assert_eq!(raw.authorization.as_deref(), Some("Bearer gh-secret"));

    let blame = &requests[2];
    assert_eq!(blame.method, "POST");
    assert_eq!(blame.path, "/api/graphql");
    assert_eq!(blame.authorization.as_deref(), Some("Bearer gh-secret"));
    assert_eq!(blame.accept.as_deref(), Some("application/vnd.github+json"));
}

#[tokio::test]
async fn gitea_connector_fetches_diff_source_without_blame() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::Gitea,
        &mock.base_url,
        Some("gt-secret".to_string()),
    )
    .expect("Gitea client should build");

    let diff = client
        .compare("owner/repo", "base", "head")
        .await
        .expect("Gitea compare should succeed");
    assert!(diff.contains("+    let answer = 42;"));

    let source = client
        .fetch_source("owner/repo", "src/lib.rs", SHA_TWO)
        .await
        .expect("Gitea source should be fetched");
    assert_eq!(source.content, SOURCE_CONTENT);
    assert!(!source.blame_available);
    assert!(source.blame.is_empty());

    let requests = mock.captured();
    assert_eq!(requests.len(), 2);

    let compare = &requests[0];
    assert_eq!(compare.path, "/api/v1/repos/owner/repo/compare/base...head");
    assert_eq!(compare.query.as_deref(), Some("output=diff"));
    assert_eq!(compare.accept.as_deref(), Some("text/plain"));
    assert_eq!(compare.authorization.as_deref(), Some("token gt-secret"));

    let raw = &requests[1];
    assert_eq!(raw.path, "/api/v1/repos/owner/repo/raw/src/lib.rs");
    assert!(raw
        .query
        .as_deref()
        .unwrap_or_default()
        .contains(&format!("ref={SHA_TWO}")));
    assert_eq!(raw.authorization.as_deref(), Some("token gt-secret"));
}

#[tokio::test]
async fn ingest_resolves_diffs_and_source_endpoint_returns_blame() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app = ScmTestApp::setup(Some(client)).await;
    let sarif = sarif_issue(2);

    let mut first_parts = scan_parts("core-api", "main", SHA_ONE, &sarif);
    first_parts.push(Part::text("defaultBranch", "main"));
    first_parts.push(Part::text("scmProjectPath", "group/repo"));
    let (status, first_body) = send(&app, ingest_request(&first_parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {first_body}");
    assert_eq!(first_body["hasDiff"], json!(false));
    assert!(mock.captured().is_empty(), "first scan needs no forge call");

    let pool = app.inspect().await;
    let stored_path: Option<String> =
        sqlx::query_scalar("SELECT scm_project_path FROM projects WHERE slug = ?")
            .bind("core-api")
            .fetch_one(&pool)
            .await
            .expect("project should exist");
    assert_eq!(stored_path.as_deref(), Some("group/repo"));

    let second_parts = scan_parts("core-api", "main", SHA_TWO, &sarif);
    let (status, second_body) = send(&app, ingest_request(&second_parts)).await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "unexpected body: {second_body}"
    );
    assert_eq!(second_body["hasDiff"], json!(true));
    assert_eq!(second_body["newIssueCounts"]["error"], json!(1));
    assert_eq!(second_body["newCoveragePercent"], json!(0.0));
    let second_scan_id = scan_id(&second_body);

    let on_new_code: bool =
        sqlx::query_scalar("SELECT is_on_new_code FROM issues WHERE scan_id = ?")
            .bind(&second_scan_id)
            .fetch_one(&pool)
            .await
            .expect("issue should exist");
    assert!(on_new_code);

    let requests = mock.captured();
    assert_eq!(requests.len(), 1);
    let compare = &requests[0];
    assert_eq!(
        compare.path,
        "/api/v4/projects/group%2Frepo/repository/compare"
    );
    let query = compare.query.as_deref().unwrap_or_default();
    assert!(query.contains(&format!("from={SHA_ONE}")));
    assert!(query.contains(&format!("to={SHA_TWO}")));
    assert!(query.contains("straight=false"));

    let mut pr_parts = scan_parts("core-api", "feature/clean", SHA_THREE, &sarif);
    pr_parts.push(Part::text("pullRequestId", "42"));
    let (status, pr_body) = send(&app, ingest_request(&pr_parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {pr_body}");
    assert_eq!(pr_body["hasDiff"], json!(true));

    let requests = mock.captured();
    assert_eq!(requests.len(), 2);
    let pr_compare = &requests[1];
    let query = pr_compare.query.as_deref().unwrap_or_default();
    assert!(query.contains("from=main"));
    assert!(query.contains(&format!("to={SHA_THREE}")));

    let mut explicit_parts = scan_parts("core-api", "main", SHA_FOUR, &sarif);
    explicit_parts.push(Part::text("diff", SCM_DIFF));
    let (status, explicit_body) = send(&app, ingest_request(&explicit_parts)).await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "unexpected body: {explicit_body}"
    );
    assert_eq!(explicit_body["hasDiff"], json!(true));
    assert_eq!(
        mock.captured().len(),
        2,
        "an explicit diff must bypass the forge"
    );

    let (status, source_body) =
        send(&app, source_request(&second_scan_id, "src/lib.rs", true)).await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {source_body}");
    assert_eq!(source_body["scanId"], json!(second_scan_id));
    assert_eq!(source_body["filePath"], json!("src/lib.rs"));
    assert_eq!(source_body["commitSha"], json!(SHA_TWO));
    assert_eq!(source_body["provider"], json!("gitlab"));
    assert_eq!(source_body["projectPath"], json!("group/repo"));
    assert_eq!(source_body["content"], json!(SOURCE_CONTENT));
    assert_eq!(source_body["blameAvailable"], json!(true));
    assert_eq!(
        source_body["blame"],
        json!([
            {
                "startingLine": 1,
                "endingLine": 1,
                "commitSha": COMMIT_ONE,
                "authorName": "Alice",
                "committedAt": "2026-01-01T00:00:00Z"
            },
            {
                "startingLine": 2,
                "endingLine": 4,
                "commitSha": COMMIT_TWO,
                "authorName": "Bob",
                "committedAt": "2026-01-02T00:00:00Z"
            }
        ])
    );

    let requests = mock.captured();
    assert_eq!(requests.len(), 4);
    assert_eq!(
        requests[2].path,
        "/api/v4/projects/group%2Frepo/repository/files/src%2Flib.rs/raw"
    );
    assert_eq!(
        requests[3].path,
        "/api/v4/projects/group%2Frepo/repository/files/src%2Flib.rs/blame"
    );

    let (status, body) = send(&app, source_request(&second_scan_id, "src/lib.rs", false)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");

    let (status, body) = send(&app, source_request("unknown-scan", "src/lib.rs", true)).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");

    let (status, body) = send(&app, source_request(&second_scan_id, "../secret", true)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "bad_request");

    let (status, body) = send(
        &app,
        source_request(&second_scan_id, "src/missing.rs", true),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");
}

#[tokio::test]
async fn admin_patch_manages_scm_project_path_and_source_conflicts() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app = ScmTestApp::setup(Some(client)).await;
    let sarif = sarif_issue(2);

    let mut parts = scan_parts("core-api", "main", SHA_ONE, &sarif);
    parts.push(Part::text("scmProjectPath", "group/repo"));
    let (status, body) = send(&app, ingest_request(&parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    let first_scan_id = scan_id(&body);

    let (status, body) = send(
        &app,
        patch_project_request("core-api", json!({ "scmProjectPath": " group/renamed " })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {body}");
    assert_eq!(body["scmProjectPath"], json!("group/renamed"));

    let (status, body) = send(
        &app,
        patch_project_request("core-api", json!({ "scmProjectPath": "single" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "bad_request");
    assert!(body["error"]["message"]
        .as_str()
        .unwrap_or_default()
        .contains("scmProjectPath"));

    let (status, _body) = send(
        &app,
        patch_project_request("core-api", json!({ "scmProjectPath": "../bad" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, body) = send(
        &app,
        patch_project_request("core-api", json!({ "scmProjectPath": "" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {body}");
    assert!(body["scmProjectPath"].is_null());

    let (status, body) = send(&app, source_request(&first_scan_id, "src/lib.rs", true)).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "conflict");
}

#[tokio::test]
async fn source_endpoint_requires_a_configured_scm() {
    let app = ScmTestApp::setup(None).await;
    let sarif = sarif_issue(2);
    let parts = scan_parts("core-api", "main", SHA_ONE, &sarif);
    let (status, body) = send(&app, ingest_request(&parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    assert_eq!(body["hasDiff"], json!(false));
    let scan_id = scan_id(&body);

    let (status, body) = send(&app, source_request(&scan_id, "src/lib.rs", true)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "service_unavailable");
    assert_eq!(body["error"]["message"], "service unavailable");
}

#[tokio::test]
async fn pull_request_uses_explicit_default_branch_as_target() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app = ScmTestApp::setup(Some(client)).await;
    let sarif = sarif_issue(2);

    let mut parts = scan_parts("pr-with-target", "feature/clean", SHA_ONE, &sarif);
    parts.push(Part::text("pullRequestId", "7"));
    parts.push(Part::text("scmProjectPath", "group/repo"));
    parts.push(Part::text("defaultBranch", "develop"));

    let (status, body) = send(&app, ingest_request(&parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    assert_eq!(body["hasDiff"], json!(true));

    let requests = mock.captured();
    assert_eq!(requests.len(), 1);
    let compare = &requests[0];
    assert_eq!(
        compare.path,
        "/api/v4/projects/group%2Frepo/repository/compare"
    );
    let query = compare.query.as_deref().unwrap_or_default();
    assert!(query.contains("from=develop"));
    assert!(query.contains(&format!("to={SHA_ONE}")));
    assert!(query.contains("straight=false"));

    let pool = app.inspect().await;
    let stored_branch: Option<String> =
        sqlx::query_scalar("SELECT default_branch FROM projects WHERE slug = ?")
            .bind("pr-with-target")
            .fetch_one(&pool)
            .await
            .expect("project should exist");
    assert_eq!(stored_branch.as_deref(), Some("develop"));
    let scans: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM scans")
        .fetch_one(&pool)
        .await
        .expect("scan count");
    assert_eq!(scans, 1);
}

#[tokio::test]
async fn pull_request_without_known_target_branch_fails_ingest() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app = ScmTestApp::setup(Some(client)).await;
    let sarif = sarif_issue(2);

    let mut parts = scan_parts("pr-without-target", "feature/clean", SHA_ONE, &sarif);
    parts.push(Part::text("pullRequestId", "7"));
    parts.push(Part::text("scmProjectPath", "group/repo"));

    let (status, body) = send(&app, ingest_request(&parts)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "unexpected body: {body}");
    assert_eq!(body["error"]["code"], "bad_request");
    let message = body["error"]["message"].as_str().unwrap_or_default();
    assert!(
        message.contains("target branch"),
        "unexpected error message: {message}"
    );
    assert!(
        mock.captured().is_empty(),
        "the forge must not be queried without a known target branch"
    );

    let pool = app.inspect().await;
    let scans: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM scans")
        .fetch_one(&pool)
        .await
        .expect("scan count");
    let projects: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM projects")
        .fetch_one(&pool)
        .await
        .expect("project count");
    assert_eq!(scans, 0);
    assert_eq!(projects, 0);
}

#[tokio::test]
async fn automatic_diff_upstream_failure_returns_generic_bad_gateway() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app = ScmTestApp::setup(Some(client)).await;
    let sarif = sarif_issue(2);

    let mut first_parts = scan_parts("broken-project", "main", SHA_ONE, &sarif);
    first_parts.push(Part::text("scmProjectPath", "group/broken"));
    let (status, first_body) = send(&app, ingest_request(&first_parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {first_body}");
    assert!(mock.captured().is_empty());

    let second_parts = scan_parts("broken-project", "main", SHA_TWO, &sarif);
    let (status, second_body) = send(&app, ingest_request(&second_parts)).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(second_body["error"]["code"], "bad_gateway");
    assert_eq!(second_body["error"]["message"], "bad gateway");
    let serialized = second_body.to_string();
    assert!(!serialized.contains("secret details"));
    assert_eq!(mock.captured().len(), 1);
}

#[tokio::test]
async fn gitlab_merge_request_decoration_publishes_pending_before_ingest() {
    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app = ScmTestApp::setup(Some(client)).await;
    let sarif = sarif_issue(2);

    let mut initial_parts = scan_parts("core-api", "main", SHA_ONE, &sarif);
    initial_parts.push(Part::text("scmProjectPath", "group/repo"));
    let (status, body) = send(&app, ingest_request(&initial_parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    assert!(mock.captured().is_empty());

    let (status, body) = send(
        &app,
        patch_project_request("core-api", json!({ "scmMrDecorationEnabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {body}");
    assert_eq!(body["scmMrDecorationEnabled"], json!(true));

    let mut mr_parts = scan_parts("core-api", "feature/pending", SHA_TWO, &sarif);
    mr_parts.push(Part::text("pullRequestId", "42"));
    mr_parts.push(Part::text("pipelineId", "9001"));
    mr_parts.push(Part::text("diff", SCM_DIFF));
    let (status, body) = send(&app, ingest_request(&mr_parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    assert_eq!(body["hasDiff"], json!(true));

    let requests = mock.captured();
    assert_eq!(requests.len(), 2);

    let merge_request = &requests[0];
    assert_eq!(merge_request.method, "GET");
    assert_eq!(
        merge_request.path,
        "/api/v4/projects/group%2Frepo/merge_requests/42"
    );
    assert_eq!(merge_request.private_token.as_deref(), Some("gl-secret"));
    assert_eq!(merge_request.body, "");

    let commit_status = &requests[1];
    assert_eq!(commit_status.method, "POST");
    assert_eq!(
        commit_status.path,
        format!("/api/v4/projects/group%2Frepo/statuses/{SHA_TWO}")
    );
    assert_eq!(commit_status.private_token.as_deref(), Some("gl-secret"));
    assert!(commit_status
        .content_type
        .as_deref()
        .unwrap_or_default()
        .starts_with("application/json"));
    let payload: Value = serde_json::from_str(&commit_status.body).expect("valid JSON body");
    assert_eq!(
        payload,
        json!({
            "state": "pending",
            "name": "ferrumq/quality-gate",
            "description": "FerrumQ analysis is running",
            "target_url": "https://ferrumq.example.com/projects/core-api",
            "ref": "feature/pending",
            "pipeline_id": 9001
        })
    );

    let pool = app.inspect().await;
    let scans: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM scans")
        .fetch_one(&pool)
        .await
        .expect("scan count");
    assert_eq!(scans, 2);
}

#[tokio::test]
async fn gitlab_pending_status_failure_prevents_scan_persistence() {
    let mock = MockForge::start().await;
    mock.fail_statuses(true);
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app = ScmTestApp::setup(Some(client)).await;
    let sarif = sarif_issue(2);

    let mut initial_parts = scan_parts("core-api", "main", SHA_ONE, &sarif);
    initial_parts.push(Part::text("scmProjectPath", "group/repo"));
    let (status, body) = send(&app, ingest_request(&initial_parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    let (status, body) = send(
        &app,
        patch_project_request("core-api", json!({ "scmMrDecorationEnabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {body}");

    let mut mr_parts = scan_parts("core-api", "feature/pending", SHA_TWO, &sarif);
    mr_parts.push(Part::text("pullRequestId", "42"));
    mr_parts.push(Part::text("diff", SCM_DIFF));
    let (status, body) = send(&app, ingest_request(&mr_parts)).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(body["error"]["code"], "bad_gateway");
    assert_eq!(body["error"]["message"], "bad gateway");
    assert!(!body.to_string().contains("secret details"));

    let requests = mock.captured();
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[0].method, "GET");
    assert_eq!(requests[1].method, "POST");

    let pool = app.inspect().await;
    let scans: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM scans")
        .fetch_one(&pool)
        .await
        .expect("scan count");
    assert_eq!(scans, 1, "the scan must not be stored when pending fails");
}

#[tokio::test]
async fn gitlab_pending_status_rejects_stale_merge_request_head() {
    let mock = MockForge::start().await;
    mock.set_merge_request_sha(SHA_ONE);
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app = ScmTestApp::setup(Some(client)).await;
    let sarif = sarif_issue(2);

    let mut initial_parts = scan_parts("core-api", "main", SHA_ONE, &sarif);
    initial_parts.push(Part::text("scmProjectPath", "group/repo"));
    let (status, body) = send(&app, ingest_request(&initial_parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    let (status, body) = send(
        &app,
        patch_project_request("core-api", json!({ "scmMrDecorationEnabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {body}");

    let mut mr_parts = scan_parts("core-api", "feature/stale", SHA_TWO, &sarif);
    mr_parts.push(Part::text("pullRequestId", "42"));
    mr_parts.push(Part::text("diff", SCM_DIFF));
    let (status, body) = send(&app, ingest_request(&mr_parts)).await;
    assert_eq!(status, StatusCode::CONFLICT, "unexpected body: {body}");
    assert_eq!(body["error"]["code"], "conflict");
    assert!(body["error"]["message"]
        .as_str()
        .unwrap_or_default()
        .contains("head does not match the scanned commit"));

    let requests = mock.captured();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0].method, "GET");
    assert_eq!(
        requests[0].path,
        "/api/v4/projects/group%2Frepo/merge_requests/42"
    );

    let pool = app.inspect().await;
    let scans: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM scans")
        .fetch_one(&pool)
        .await
        .expect("scan count");
    assert_eq!(scans, 1, "the scan must not be stored for a stale MR head");
}

#[tokio::test]
async fn admin_requires_gitlab_and_project_path_to_enable_decoration() {
    let sarif = sarif_issue(2);

    let app_without_scm = ScmTestApp::setup(None).await;
    let parts = scan_parts("core-api", "main", SHA_ONE, &sarif);
    let (status, body) = send(&app_without_scm, ingest_request(&parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    let (status, body) = send(
        &app_without_scm,
        patch_project_request("core-api", json!({ "scmMrDecorationEnabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["error"]["message"]
        .as_str()
        .unwrap_or_default()
        .contains("GitLab"));

    let mock = MockForge::start().await;
    let client = ScmClient::new(
        ScmProvider::GitLab,
        &mock.base_url,
        Some("gl-secret".to_string()),
    )
    .expect("GitLab client should build");
    let app_with_gitlab = ScmTestApp::setup(Some(client)).await;
    let (status, body) = send(&app_with_gitlab, ingest_request(&parts)).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    let (status, body) = send(
        &app_with_gitlab,
        patch_project_request("core-api", json!({ "scmMrDecorationEnabled": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(body["error"]["message"]
        .as_str()
        .unwrap_or_default()
        .contains("scmProjectPath"));
    assert!(mock.captured().is_empty());
}
