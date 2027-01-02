use std::fs;
use std::path::PathBuf;

use axum::body::{to_bytes, Body};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{Request, StatusCode};
use axum::Router;
use ferrumq::build_router;
use ferrumq::db::Database;
use ferrumq::AppState;
use serde_json::{json, Value};
use sqlx::sqlite::SqlitePool;
use sqlx::FromRow;
use tower::ServiceExt;
use uuid::Uuid;

const TOKEN: &str = "ci-secret-token";
const BOUNDARY: &str = "----ferrumqTestBoundary7MA4YWxkTrZu0gW";
const DEFAULT_GATE_ID: &str = "00000000-0000-0000-0000-000000000001";
const SHA_ONE: &str = "0123456789abcdef0123456789abcdef01234567";
const SHA_TWO: &str = "fedcba9876543210fedcba9876543210fedcba98";

const PASS_DIFF: &str = r#"diff --git a/src/lib.rs b/src/lib.rs
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -1,2 +1,3 @@
 fn main() {
+    let answer = 42;
     println!("{answer}");
"#;

const FULL_LCOV: &str = "SF:src/lib.rs\nDA:1,1\nDA:2,2\nDA:3,1\nend_of_record\n";
const FAILING_LCOV: &str = "SF:src/lib.rs\nDA:1,1\nDA:2,0\nend_of_record\n";
const SQL_LCOV: &str = "SF:src/ignored.sql\nDA:1,0\nend_of_record\n";
const EMPTY_SARIF: &str = r#"{
    "version": "2.1.0",
    "runs": [{
        "tool": { "driver": { "name": "clippy", "rules": [] } },
        "results": []
    }]
}"#;

struct TestApp {
    router: Router,
    db_url: String,
    dir: PathBuf,
}

impl TestApp {
    async fn setup(token: Option<&str>) -> Self {
        let dir = std::env::temp_dir().join(format!("ferrumq-ingest-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("temporary directory should be created");
        let db_path = dir.join("ferrumq.db");
        let db_url = format!("sqlite://{}", db_path.to_string_lossy());

        let database = Database::connect(&db_url)
            .await
            .expect("SQLite database should connect");
        database.migrate().await.expect("migrations should run");

        let router = build_router(AppState {
            db: database,
            ingest_token: token.map(str::to_owned),
            admin_auth: None,
            scm: None,
            public_url: None,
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

impl Drop for TestApp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

struct Part<'a> {
    name: &'a str,
    content: &'a str,
    filename: Option<&'a str>,
    content_type: Option<&'a str>,
}

impl<'a> Part<'a> {
    fn text(name: &'a str, content: &'a str) -> Self {
        Self {
            name,
            content,
            filename: None,
            content_type: None,
        }
    }

    fn file(name: &'a str, filename: &'a str, content_type: &'a str, content: &'a str) -> Self {
        Self {
            name,
            content,
            filename: Some(filename),
            content_type: Some(content_type),
        }
    }
}

fn multipart_body(parts: &[Part<'_>]) -> String {
    let mut body = String::new();
    for part in parts {
        body.push_str(&format!("--{BOUNDARY}\r\n"));
        match part.filename {
            Some(filename) => body.push_str(&format!(
                "Content-Disposition: form-data; name=\"{}\"; filename=\"{filename}\"\r\n",
                part.name
            )),
            None => body.push_str(&format!(
                "Content-Disposition: form-data; name=\"{}\"\r\n",
                part.name
            )),
        }
        if let Some(content_type) = part.content_type {
            body.push_str(&format!("Content-Type: {content_type}\r\n"));
        }
        body.push_str("\r\n");
        body.push_str(part.content);
        body.push_str("\r\n");
    }
    body.push_str(&format!("--{BOUNDARY}--\r\n"));
    body
}

fn ingest_request(parts: &[Part<'_>], token: Option<&str>) -> Request<Body> {
    let mut builder = Request::builder()
        .method("POST")
        .uri("/api/v1/ingest")
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={BOUNDARY}"),
        );
    if let Some(token) = token {
        builder = builder.header(AUTHORIZATION, format!("Bearer {token}"));
    }
    builder
        .body(Body::from(multipart_body(parts)))
        .expect("request should build")
}

async fn send(app: &TestApp, request: Request<Body>) -> (StatusCode, Value) {
    let response = app
        .router
        .clone()
        .oneshot(request)
        .await
        .expect("router should respond");
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 8 * 1024 * 1024)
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

async fn ingest(app: &TestApp, parts: &[Part<'_>]) -> (StatusCode, Value) {
    send(app, ingest_request(parts, Some(TOKEN))).await
}

fn base_parts<'a>(slug: &'a str, branch: &'a str, sha: &'a str) -> Vec<Part<'a>> {
    vec![
        Part::text("projectSlug", slug),
        Part::text("branch", branch),
        Part::text("commitSha", sha),
    ]
}

fn sarif_with_issue(level: &str, uri: &str, line: u32, message: &str) -> String {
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
                "level": level,
                "message": { "text": message },
                "locations": [{
                    "physicalLocation": {
                        "artifactLocation": { "uri": uri },
                        "region": { "startLine": line }
                    }
                }]
            }]
        }]
    })
    .to_string()
}

fn default_gate_json() -> Value {
    json!({
        "name": "FerrumQ Way (Défaut)",
        "minNewCoverage": 80.0,
        "maxNewErrors": 0,
        "minCoverage": 75.0,
        "maxErrors": 0
    })
}

async fn assert_bad_request(app: &TestApp, parts: &[Part<'_>], expected_fragment: &str) {
    let (status, body) = ingest(app, parts).await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "expected 400, got body: {body}"
    );
    assert_eq!(body["error"]["code"], "bad_request");
    let message = body["error"]["message"].as_str().unwrap_or_default();
    assert!(
        message.contains(expected_fragment),
        "message `{message}` should contain `{expected_fragment}`"
    );
}

fn parse_json_column(value: Option<&str>) -> Value {
    let raw = value.expect("JSON column should not be null");
    serde_json::from_str(raw).unwrap_or_else(|error| panic!("invalid JSON `{raw}`: {error}"))
}

#[derive(Debug, FromRow)]
struct ProjectRow {
    id: String,
    slug: String,
    name: String,
    default_branch: String,
    quality_gate_id: Option<String>,
    analysis_exclusions: Option<String>,
    coverage_exclusions: Option<String>,
}

#[derive(Debug, FromRow)]
struct ScanRow {
    id: String,
    project_id: String,
    branch: String,
    commit_sha: String,
    pull_request_id: Option<String>,
    status: String,
    coverage_percent: Option<f64>,
    total_lines: Option<i32>,
    covered_lines: Option<i32>,
    issue_counts: String,
    has_diff: bool,
    new_coverage_percent: Option<f64>,
    new_lines_total: Option<i32>,
    new_lines_covered: Option<i32>,
    new_issue_counts: Option<String>,
    quality_gate_id: Option<String>,
    quality_gate_snapshot: Option<String>,
}

#[derive(Debug, FromRow)]
struct IssueRow {
    id: String,
    scan_id: String,
    fingerprint: String,
    tool: String,
    rule_id: String,
    severity: String,
    message: String,
    file_path: String,
    start_line: Option<i32>,
    end_line: Option<i32>,
    raw_sarif: Option<String>,
    is_on_new_code: bool,
}

#[derive(Debug, FromRow)]
struct CoverageRow {
    id: String,
    scan_id: String,
    file_path: String,
    lines_found: i32,
    lines_hit: i32,
    uncovered_lines: Option<String>,
    new_lines_found: Option<i32>,
    new_lines_hit: Option<i32>,
}

async fn fetch_project(pool: &SqlitePool, slug: &str) -> ProjectRow {
    sqlx::query_as::<_, ProjectRow>(
        "SELECT id, slug, name, default_branch, quality_gate_id, analysis_exclusions, \
         coverage_exclusions FROM projects WHERE slug = ?",
    )
    .bind(slug)
    .fetch_one(pool)
    .await
    .expect("project should exist")
}

async fn fetch_scan(pool: &SqlitePool, scan_id: &str) -> ScanRow {
    sqlx::query_as::<_, ScanRow>(
        "SELECT id, project_id, branch, commit_sha, pull_request_id, status, \
         coverage_percent, total_lines, covered_lines, issue_counts, has_diff, \
         new_coverage_percent, new_lines_total, new_lines_covered, new_issue_counts, \
         quality_gate_id, quality_gate_snapshot FROM scans WHERE id = ?",
    )
    .bind(scan_id)
    .fetch_one(pool)
    .await
    .expect("scan should exist")
}

async fn fetch_issues(pool: &SqlitePool, scan_id: &str) -> Vec<IssueRow> {
    sqlx::query_as::<_, IssueRow>(
        "SELECT id, scan_id, fingerprint, tool, rule_id, severity, message, file_path, \
         start_line, end_line, raw_sarif, is_on_new_code FROM issues WHERE scan_id = ? \
         ORDER BY file_path, start_line, id",
    )
    .bind(scan_id)
    .fetch_all(pool)
    .await
    .expect("issues should be readable")
}

async fn fetch_coverages(pool: &SqlitePool, scan_id: &str) -> Vec<CoverageRow> {
    sqlx::query_as::<_, CoverageRow>(
        "SELECT id, scan_id, file_path, lines_found, lines_hit, uncovered_lines, \
         new_lines_found, new_lines_hit FROM file_coverages WHERE scan_id = ? \
         ORDER BY file_path",
    )
    .bind(scan_id)
    .fetch_all(pool)
    .await
    .expect("file coverages should be readable")
}

#[tokio::test]
async fn rejects_missing_wrong_or_disabled_ingest_tokens() {
    let app = TestApp::setup(Some(TOKEN)).await;
    let parts = base_parts("core-api", "main", SHA_ONE);

    let (status, body) = send(&app, ingest_request(&parts, None)).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");

    let (status, body) = send(&app, ingest_request(&parts, Some("wrong-token"))).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");

    let request = Request::builder()
        .method("POST")
        .uri("/api/v1/ingest")
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={BOUNDARY}"),
        )
        .header(AUTHORIZATION, "Basic dXNlcjpwYXNz")
        .body(Body::from(multipart_body(&parts)))
        .expect("request should build");
    let (status, body) = send(&app, request).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");

    let disabled = TestApp::setup(None).await;
    let (status, body) = send(&disabled, ingest_request(&parts, Some(TOKEN))).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "service_unavailable");
    assert_eq!(body["error"]["message"], "service unavailable");
}

#[tokio::test]
async fn validates_documented_fields_and_payload_formats() {
    let app = TestApp::setup(Some(TOKEN)).await;

    assert_bad_request(
        &app,
        &[
            Part::text("branch", "main"),
            Part::text("commitSha", SHA_ONE),
        ],
        "projectSlug",
    )
    .await;
    assert_bad_request(
        &app,
        &[
            Part::text("projectSlug", "core-api"),
            Part::text("commitSha", SHA_ONE),
        ],
        "branch",
    )
    .await;
    assert_bad_request(
        &app,
        &[
            Part::text("projectSlug", "core-api"),
            Part::text("branch", "main"),
        ],
        "commitSha",
    )
    .await;
    assert_bad_request(&app, &base_parts("   ", "main", SHA_ONE), "projectSlug").await;
    assert_bad_request(&app, &base_parts("core-api", "main", "1234"), "commitSha").await;
    let non_hex_sha = "z".repeat(40);
    assert_bad_request(
        &app,
        &base_parts("core-api", "main", &non_hex_sha),
        "commitSha",
    )
    .await;

    let mut duplicate = base_parts("core-api", "main", SHA_ONE);
    duplicate.push(Part::text("projectSlug", "other"));
    assert_bad_request(&app, &duplicate, "duplicate field").await;

    let mut with_sarif = base_parts("core-api", "main", SHA_ONE);
    with_sarif.push(Part::file(
        "sarif",
        "broken.sarif",
        "application/json",
        "{ not json",
    ));
    assert_bad_request(&app, &with_sarif, "SARIF document #1").await;

    let mut with_coverage = base_parts("core-api", "main", SHA_ONE);
    with_coverage.push(Part::file(
        "coverage",
        "broken.xml",
        "application/xml",
        "<report><sourcefile",
    ));
    assert_bad_request(&app, &with_coverage, "coverage document #1").await;

    let mut bad_exclusions = base_parts("core-api", "main", SHA_ONE);
    bad_exclusions.push(Part::text("analysisExclusions", r#"["src/**""#));
    assert_bad_request(&app, &bad_exclusions, "analysisExclusions").await;

    let mut bad_glob = base_parts("core-api", "main", SHA_ONE);
    bad_glob.push(Part::text("coverageExclusions", r#"["["]"#));
    assert_bad_request(&app, &bad_glob, "coverageExclusions").await;

    let long_slug = "a".repeat(256);
    let long_parts = base_parts(&long_slug, "main", SHA_ONE);
    assert_bad_request(&app, &long_parts, "projectSlug").await;

    let request = Request::builder()
        .method("POST")
        .uri("/api/v1/ingest")
        .header(AUTHORIZATION, format!("Bearer {TOKEN}"))
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from("{}"))
        .expect("request should build");
    let (status, body) = send(&app, request).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "bad_request");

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
async fn ingests_a_passing_scan_and_persists_all_records() {
    let app = TestApp::setup(Some(TOKEN)).await;
    let upper_sha = "ABCDEF0123456789ABCDEF0123456789ABCDEF01";
    let parts = vec![
        Part::text("projectSlug", "core-api"),
        Part::text("projectName", " Core API "),
        Part::text("branch", "feature/clean"),
        Part::text("commitSha", upper_sha),
        Part::text("defaultBranch", "develop"),
        Part::text("pullRequestId", "42"),
        Part::file("diff", "diff.patch", "text/x-diff", PASS_DIFF),
        Part::file("coverage", "lcov.info", "text/plain", FULL_LCOV),
        Part::file("sarif", "empty.sarif", "application/json", EMPTY_SARIF),
        Part::text("unknownField", "ignored"),
    ];

    let (status, body) = ingest(&app, &parts).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    assert_eq!(body["success"], json!(true));
    assert_eq!(body["status"], "PASS");
    assert_eq!(body["coveragePercent"], 100.0);
    assert_eq!(
        body["issueCounts"],
        json!({ "error": 0, "warning": 0, "note": 0 })
    );
    assert_eq!(body["hasDiff"], json!(true));
    assert_eq!(body["newCoveragePercent"], 100.0);
    assert_eq!(
        body["newIssueCounts"],
        json!({ "error": 0, "warning": 0, "note": 0 })
    );
    assert_eq!(body["qualityGate"], default_gate_json());

    let scan_id = body["scanId"].as_str().expect("scanId should be a string");
    Uuid::parse_str(scan_id).expect("scanId should be a UUID");

    let pool = app.inspect().await;
    let project = fetch_project(&pool, "core-api").await;
    assert_eq!(project.slug, "core-api");
    assert_eq!(project.name, "Core API");
    assert_eq!(project.default_branch, "develop");
    assert_eq!(project.quality_gate_id.as_deref(), Some(DEFAULT_GATE_ID));
    assert!(project.analysis_exclusions.is_none());
    assert!(project.coverage_exclusions.is_none());

    let scan = fetch_scan(&pool, scan_id).await;
    assert_eq!(scan.id, scan_id);
    assert_eq!(scan.project_id, project.id);
    assert_eq!(scan.branch, "feature/clean");
    assert_eq!(scan.commit_sha, upper_sha.to_ascii_lowercase());
    assert_eq!(scan.pull_request_id.as_deref(), Some("42"));
    assert_eq!(scan.status, "PASS");
    assert_eq!(scan.coverage_percent, Some(100.0));
    assert_eq!(scan.total_lines, Some(3));
    assert_eq!(scan.covered_lines, Some(3));
    assert_eq!(
        parse_json_column(Some(scan.issue_counts.as_str())),
        json!({ "error": 0, "warning": 0, "note": 0 })
    );
    assert!(scan.has_diff);
    assert_eq!(scan.new_coverage_percent, Some(100.0));
    assert_eq!(scan.new_lines_total, Some(1));
    assert_eq!(scan.new_lines_covered, Some(1));
    assert_eq!(
        parse_json_column(scan.new_issue_counts.as_deref()),
        json!({ "error": 0, "warning": 0, "note": 0 })
    );
    assert_eq!(scan.quality_gate_id.as_deref(), Some(DEFAULT_GATE_ID));

    let snapshot = parse_json_column(scan.quality_gate_snapshot.as_deref());
    assert_eq!(snapshot["id"], DEFAULT_GATE_ID);
    assert_eq!(snapshot["name"], "FerrumQ Way (Défaut)");
    assert_eq!(snapshot["isDefault"], json!(true));
    assert_eq!(snapshot["minNewCoverage"], 80.0);
    assert_eq!(snapshot["maxNewErrors"], 0);
    assert_eq!(snapshot["minCoverage"], 75.0);
    assert_eq!(snapshot["maxErrors"], 0);

    assert!(fetch_issues(&pool, scan_id).await.is_empty());

    let coverages = fetch_coverages(&pool, scan_id).await;
    assert_eq!(coverages.len(), 1);
    let coverage = &coverages[0];
    Uuid::parse_str(&coverage.id).expect("file coverage id should be a UUID");
    assert_eq!(coverage.scan_id, scan_id);
    assert_eq!(coverage.file_path, "src/lib.rs");
    assert_eq!(coverage.lines_found, 3);
    assert_eq!(coverage.lines_hit, 3);
    assert_eq!(
        parse_json_column(coverage.uncovered_lines.as_deref()),
        json!([])
    );
    assert_eq!(coverage.new_lines_found, Some(1));
    assert_eq!(coverage.new_lines_hit, Some(1));
}

#[tokio::test]
async fn failing_scan_persists_issue_on_new_code_and_uncovered_lines() {
    let app = TestApp::setup(Some(TOKEN)).await;
    let sarif = sarif_with_issue("error", "src/lib.rs", 2, "Avoid unwrap");
    let parts = vec![
        Part::text("projectSlug", "core-api"),
        Part::text("branch", "feature/broken"),
        Part::text("commitSha", SHA_ONE),
        Part::file("diff", "diff.patch", "text/x-diff", PASS_DIFF),
        Part::file("sarif", "report.sarif", "application/json", &sarif),
        Part::file("coverage", "lcov.info", "text/plain", FAILING_LCOV),
    ];

    let (status, body) = ingest(&app, &parts).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    assert_eq!(body["success"], json!(true));
    assert_eq!(body["status"], "FAIL");
    assert_eq!(body["coveragePercent"], 50.0);
    assert_eq!(
        body["issueCounts"],
        json!({ "error": 1, "warning": 0, "note": 0 })
    );
    assert_eq!(body["hasDiff"], json!(true));
    assert_eq!(body["newCoveragePercent"], 0.0);
    assert_eq!(
        body["newIssueCounts"],
        json!({ "error": 1, "warning": 0, "note": 0 })
    );
    assert_eq!(body["qualityGate"], default_gate_json());

    let scan_id = body["scanId"].as_str().expect("scanId should be a string");
    let pool = app.inspect().await;

    let project = fetch_project(&pool, "core-api").await;
    assert_eq!(project.name, "core-api");
    assert_eq!(project.default_branch, "main");
    assert_eq!(project.quality_gate_id.as_deref(), Some(DEFAULT_GATE_ID));

    let scan = fetch_scan(&pool, scan_id).await;
    assert_eq!(scan.status, "FAIL");
    assert_eq!(scan.coverage_percent, Some(50.0));
    assert_eq!(scan.total_lines, Some(2));
    assert_eq!(scan.covered_lines, Some(1));
    assert_eq!(
        parse_json_column(Some(scan.issue_counts.as_str())),
        json!({ "error": 1, "warning": 0, "note": 0 })
    );
    assert!(scan.has_diff);
    assert_eq!(scan.new_coverage_percent, Some(0.0));
    assert_eq!(scan.new_lines_total, Some(1));
    assert_eq!(scan.new_lines_covered, Some(0));
    assert_eq!(
        parse_json_column(scan.new_issue_counts.as_deref()),
        json!({ "error": 1, "warning": 0, "note": 0 })
    );

    let issues = fetch_issues(&pool, scan_id).await;
    assert_eq!(issues.len(), 1);
    let issue = &issues[0];
    Uuid::parse_str(&issue.id).expect("issue id should be a UUID");
    assert_eq!(issue.scan_id, scan_id);
    assert_eq!(issue.tool, "semgrep");
    assert_eq!(issue.rule_id, "test.rule");
    assert_eq!(issue.severity, "error");
    assert_eq!(issue.message, "Avoid unwrap");
    assert_eq!(issue.file_path, "src/lib.rs");
    assert_eq!(issue.start_line, Some(2));
    assert_eq!(issue.end_line, Some(2));
    assert!(issue.is_on_new_code);
    assert_eq!(issue.fingerprint.len(), 64);
    assert!(issue
        .fingerprint
        .bytes()
        .all(|byte| byte.is_ascii_hexdigit()));
    let raw_sarif = parse_json_column(issue.raw_sarif.as_deref());
    assert_eq!(raw_sarif["ruleId"], "test.rule");
    assert_eq!(raw_sarif["level"], "error");

    let coverages = fetch_coverages(&pool, scan_id).await;
    assert_eq!(coverages.len(), 1);
    let coverage = &coverages[0];
    assert_eq!(coverage.file_path, "src/lib.rs");
    assert_eq!(coverage.lines_found, 2);
    assert_eq!(coverage.lines_hit, 1);
    assert_eq!(
        parse_json_column(coverage.uncovered_lines.as_deref()),
        json!([2])
    );
    assert_eq!(coverage.new_lines_found, Some(1));
    assert_eq!(coverage.new_lines_hit, Some(0));
}

#[tokio::test]
async fn aggregates_multiple_reports_and_applies_ci_exclusion_overrides() {
    let app = TestApp::setup(Some(TOKEN)).await;
    let warning_sarif = sarif_with_issue("warning", "src/lib.rs", 2, "Deep nesting");
    let sql_sarif = sarif_with_issue("note", "src/ignored.sql", 1, "Noisy SQL note");
    let parts = vec![
        Part::text("projectSlug", "core-api"),
        Part::text("branch", "main"),
        Part::text("commitSha", SHA_ONE),
        Part::file("diff", "diff.patch", "text/x-diff", PASS_DIFF),
        Part::file("sarif", "first.sarif", "application/json", &warning_sarif),
        Part::file("sarif", "second.sarif", "application/json", &sql_sarif),
        Part::file("coverage", "first.lcov", "text/plain", FULL_LCOV),
        Part::file("coverage", "second.lcov", "text/plain", SQL_LCOV),
        Part::text("analysisExclusions", r#"["**/*.sql"]"#),
        Part::text("coverageExclusions", "**/*.sql"),
    ];

    let (status, body) = ingest(&app, &parts).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    assert_eq!(body["status"], "PASS");
    assert_eq!(body["coveragePercent"], 100.0);
    assert_eq!(
        body["issueCounts"],
        json!({ "error": 0, "warning": 1, "note": 0 })
    );
    assert_eq!(body["newCoveragePercent"], 100.0);
    assert_eq!(
        body["newIssueCounts"],
        json!({ "error": 0, "warning": 1, "note": 0 })
    );

    let scan_id = body["scanId"].as_str().expect("scanId should be a string");
    let pool = app.inspect().await;

    let project = fetch_project(&pool, "core-api").await;
    assert!(project.analysis_exclusions.is_none());
    assert!(project.coverage_exclusions.is_none());

    let issues = fetch_issues(&pool, scan_id).await;
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].file_path, "src/lib.rs");
    assert_eq!(issues[0].severity, "warning");
    assert!(issues[0].is_on_new_code);

    let coverages = fetch_coverages(&pool, scan_id).await;
    assert_eq!(coverages.len(), 1);
    assert_eq!(coverages[0].file_path, "src/lib.rs");
    assert_eq!(coverages[0].lines_found, 3);
    assert_eq!(coverages[0].lines_hit, 3);
}

#[tokio::test]
async fn reuses_projects_uses_stored_exclusions_and_lets_ci_override_them() {
    let app = TestApp::setup(Some(TOKEN)).await;

    let first_parts = vec![
        Part::text("projectSlug", "core-api"),
        Part::text("projectName", "Core API"),
        Part::text("defaultBranch", "develop"),
        Part::text("branch", "main"),
        Part::text("commitSha", SHA_ONE),
        Part::file("diff", "diff.patch", "text/x-diff", PASS_DIFF),
        Part::file("sarif", "empty.sarif", "application/json", EMPTY_SARIF),
        Part::file("coverage", "lcov.info", "text/plain", FULL_LCOV),
    ];
    let (status, first_body) = ingest(&app, &first_parts).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {first_body}");
    assert_eq!(first_body["status"], "PASS");
    let first_scan_id = first_body["scanId"]
        .as_str()
        .expect("scanId should be a string")
        .to_string();

    let pool = app.inspect().await;
    sqlx::query(
        "UPDATE projects SET analysis_exclusions = ?, coverage_exclusions = ? WHERE slug = ?",
    )
    .bind(r#"["**/*.sql"]"#)
    .bind(r#"["**/*.sql"]"#)
    .bind("core-api")
    .execute(&pool)
    .await
    .expect("stored exclusions should update");

    let sql_sarif = sarif_with_issue("warning", "src/ignored.sql", 1, "Noisy SQL rule");

    // Second scan: no CI override, so stored project exclusions apply.
    let second_parts = vec![
        Part::text("projectSlug", "core-api"),
        Part::text("projectName", "Renamed API"),
        Part::text("defaultBranch", "trunk"),
        Part::text("branch", "main"),
        Part::text("commitSha", SHA_TWO),
        Part::file("diff", "diff.patch", "text/x-diff", PASS_DIFF),
        Part::file("sarif", "sql.sarif", "application/json", &sql_sarif),
        Part::file("coverage", "lcov.info", "text/plain", FULL_LCOV),
        Part::file("coverage", "sql.lcov", "text/plain", SQL_LCOV),
    ];
    let (status, second_body) = ingest(&app, &second_parts).await;
    assert_eq!(
        status,
        StatusCode::CREATED,
        "unexpected body: {second_body}"
    );
    assert_eq!(second_body["status"], "PASS");
    assert_eq!(second_body["coveragePercent"], 100.0);
    assert_eq!(
        second_body["issueCounts"],
        json!({ "error": 0, "warning": 0, "note": 0 })
    );
    assert_eq!(
        second_body["newIssueCounts"],
        json!({ "error": 0, "warning": 0, "note": 0 })
    );
    let second_scan_id = second_body["scanId"]
        .as_str()
        .expect("scanId should be a string")
        .to_string();
    assert_ne!(first_scan_id, second_scan_id);

    let project = fetch_project(&pool, "core-api").await;
    assert_eq!(project.name, "Core API");
    assert_eq!(project.default_branch, "develop");
    assert_eq!(
        parse_json_column(project.analysis_exclusions.as_deref()),
        json!(["**/*.sql"])
    );
    assert_eq!(
        parse_json_column(project.coverage_exclusions.as_deref()),
        json!(["**/*.sql"])
    );

    let project_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM projects")
        .fetch_one(&pool)
        .await
        .expect("project count");
    assert_eq!(project_count, 1);
    let scan_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM scans WHERE project_id = ?")
        .bind(&project.id)
        .fetch_one(&pool)
        .await
        .expect("scan count");
    assert_eq!(scan_count, 2);

    assert!(fetch_issues(&pool, &second_scan_id).await.is_empty());
    let second_coverages = fetch_coverages(&pool, &second_scan_id).await;
    assert_eq!(second_coverages.len(), 1);
    assert_eq!(second_coverages[0].file_path, "src/lib.rs");

    // Third scan: CI overrides (even empty) replace stored exclusions for this scan only.
    let third_parts = vec![
        Part::text("projectSlug", "core-api"),
        Part::text("branch", "main"),
        Part::text("commitSha", SHA_ONE),
        Part::text("analysisExclusions", ""),
        Part::text("coverageExclusions", "[]"),
        Part::file("diff", "diff.patch", "text/x-diff", PASS_DIFF),
        Part::file("sarif", "sql.sarif", "application/json", &sql_sarif),
        Part::file("coverage", "lcov.info", "text/plain", FULL_LCOV),
        Part::file("coverage", "sql.lcov", "text/plain", SQL_LCOV),
    ];
    let (status, third_body) = ingest(&app, &third_parts).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {third_body}");
    assert_eq!(third_body["status"], "PASS");
    assert_eq!(third_body["coveragePercent"], 75.0);
    assert_eq!(
        third_body["issueCounts"],
        json!({ "error": 0, "warning": 1, "note": 0 })
    );
    assert_eq!(third_body["newCoveragePercent"], 100.0);
    assert_eq!(
        third_body["newIssueCounts"],
        json!({ "error": 0, "warning": 0, "note": 0 })
    );
    let third_scan_id = third_body["scanId"]
        .as_str()
        .expect("scanId should be a string");

    let third_issues = fetch_issues(&pool, third_scan_id).await;
    assert_eq!(third_issues.len(), 1);
    assert_eq!(third_issues[0].file_path, "src/ignored.sql");
    assert_eq!(third_issues[0].severity, "warning");
    assert!(!third_issues[0].is_on_new_code);

    let third_coverages = fetch_coverages(&pool, third_scan_id).await;
    assert_eq!(third_coverages.len(), 2);
    assert!(third_coverages
        .iter()
        .any(|coverage| coverage.file_path == "src/lib.rs"));
    assert!(third_coverages
        .iter()
        .any(|coverage| coverage.file_path == "src/ignored.sql"));

    let project = fetch_project(&pool, "core-api").await;
    assert_eq!(
        parse_json_column(project.analysis_exclusions.as_deref()),
        json!(["**/*.sql"])
    );
    assert_eq!(
        parse_json_column(project.coverage_exclusions.as_deref()),
        json!(["**/*.sql"])
    );
}
