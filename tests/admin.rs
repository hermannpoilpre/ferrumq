use std::fs;
use std::path::PathBuf;

use axum::body::{to_bytes, Body};
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::{Method, Request, StatusCode};
use axum::Router;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use ferrumq::api::auth::AdminAuth;
use ferrumq::build_router;
use ferrumq::db::Database;
use ferrumq::AppState;
use serde_json::{json, Value};
use sqlx::sqlite::SqlitePool;
use tower::ServiceExt;
use uuid::Uuid;

const ADMIN_USER: &str = "admin";
const ADMIN_PASSWORD: &str = "admin-password";
const INGEST_TOKEN: &str = "ci-secret-token";
const DEFAULT_GATE_ID: &str = "00000000-0000-0000-0000-000000000001";
const SHA_ONE: &str = "0123456789abcdef0123456789abcdef01234567";
const SHA_TWO: &str = "1111111111111111111111111111111111111111";
const SHA_THREE: &str = "2222222222222222222222222222222222222222";
const BOUNDARY: &str = "----ferrumqAdminBoundary";

struct TestApp {
    router: Router,
    db_url: String,
    dir: PathBuf,
}

impl TestApp {
    async fn setup(with_admin: bool) -> Self {
        let dir = std::env::temp_dir().join(format!("ferrumq-admin-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("temporary directory should be created");
        let db_path = dir.join("ferrumq.db");
        let db_url = format!("sqlite://{}", db_path.to_string_lossy());

        let database = Database::connect(&db_url)
            .await
            .expect("SQLite database should connect");
        database.migrate().await.expect("migrations should run");

        let admin_auth = if with_admin {
            AdminAuth::from_parts(Some(ADMIN_USER), Some(ADMIN_PASSWORD))
                .expect("valid admin credentials")
        } else {
            None
        };

        let router = build_router(AppState {
            db: database,
            ingest_token: Some(INGEST_TOKEN.to_string()),
            admin_auth,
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

fn basic_header() -> String {
    format!(
        "Basic {}",
        BASE64_STANDARD.encode(format!("{ADMIN_USER}:{ADMIN_PASSWORD}"))
    )
}

fn admin_request(method: Method, uri: &str, body: Option<Value>) -> Request<Body> {
    let builder = Request::builder()
        .method(method)
        .uri(uri)
        .header(AUTHORIZATION, basic_header());
    match body {
        Some(body) => builder
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .expect("request should build"),
        None => builder.body(Body::empty()).expect("request should build"),
    }
}

async fn send(app: &TestApp, request: Request<Body>) -> (StatusCode, Value) {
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

async fn admin(
    app: &TestApp,
    method: Method,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    send(app, admin_request(method, uri, body)).await
}

async fn ingest_fields(app: &TestApp, fields: &[(&str, &str)]) -> (StatusCode, Value) {
    let mut body = String::new();
    for (name, value) in fields {
        body.push_str(&format!("--{BOUNDARY}\r\n"));
        body.push_str(&format!(
            "Content-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n"
        ));
    }
    body.push_str(&format!("--{BOUNDARY}--\r\n"));

    let request = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/ingest")
        .header(AUTHORIZATION, format!("Bearer {INGEST_TOKEN}"))
        .header(
            CONTENT_TYPE,
            format!("multipart/form-data; boundary={BOUNDARY}"),
        )
        .body(Body::from(body))
        .expect("request should build");
    send(app, request).await
}

async fn ingest_scan(
    app: &TestApp,
    slug: &str,
    branch: &str,
    sha: &str,
    default_branch: Option<&str>,
    pull_request_id: Option<&str>,
) -> (StatusCode, Value) {
    let mut fields = vec![
        ("projectSlug", slug),
        ("branch", branch),
        ("commitSha", sha),
    ];
    if let Some(default_branch) = default_branch {
        fields.push(("defaultBranch", default_branch));
    }
    if let Some(pull_request_id) = pull_request_id {
        fields.push(("pullRequestId", pull_request_id));
    }
    ingest_fields(app, &fields).await
}

fn gate_payload(name: &str, is_default: bool) -> Value {
    json!({
        "name": name,
        "isDefault": is_default,
        "minNewCoverage": 85.0,
        "maxNewErrors": 0,
        "maxNewWarnings": 5,
        "minCoverage": 80.0,
        "maxErrors": 1,
        "maxWarnings": null
    })
}

#[tokio::test]
async fn scan_detail_exposes_summary_issues_and_file_coverages() {
    let app = TestApp::setup(true).await;
    let sarif = r#"{"version":"2.1.0","runs":[{"tool":{"driver":{"name":"semgrep","rules":[{"id":"test.rule"}]}},"results":[{"ruleId":"test.rule","level":"warning","message":{"text":"Deep nesting"},"locations":[{"physicalLocation":{"artifactLocation":{"uri":"src/lib.rs"},"region":{"startLine":2}}}]}]}]}"#;
    let diff = r#"diff --git a/src/lib.rs b/src/lib.rs
--- a/src/lib.rs
+++ b/src/lib.rs
@@ -1,2 +1,3 @@
 fn main() {
+    let answer = 42;
     println!("{answer}");
"#;
    let coverage = "SF:src/lib.rs\nDA:1,1\nDA:2,0\nend_of_record\n";

    let (status, ingested) = ingest_fields(
        &app,
        &[
            ("projectSlug", "core-api"),
            ("branch", "feature/scan-detail"),
            ("commitSha", SHA_ONE),
            ("defaultBranch", "main"),
            ("pullRequestId", "42"),
            ("diff", diff),
            ("sarif", sarif),
            ("coverage", coverage),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {ingested}");
    let scan_id = ingested["scanId"]
        .as_str()
        .expect("scanId should be a string")
        .to_string();

    let (status, body) = admin(&app, Method::GET, &format!("/api/v1/scans/{scan_id}"), None).await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {body}");
    assert_eq!(body["id"], scan_id);
    assert_eq!(body["branch"], "feature/scan-detail");
    assert_eq!(body["commitSha"], SHA_ONE);
    assert_eq!(body["pullRequestId"], "42");
    assert_eq!(body["status"], "FAIL");
    assert_eq!(body["coveragePercent"], 50.0);
    assert_eq!(body["totalLines"], 2);
    assert_eq!(body["coveredLines"], 1);
    assert_eq!(
        body["issueCounts"],
        json!({ "error": 0, "warning": 1, "note": 0 })
    );
    assert_eq!(body["hasDiff"], json!(true));
    assert_eq!(body["newCoveragePercent"], 0.0);
    assert_eq!(body["newLinesTotal"], 1);
    assert_eq!(body["newLinesCovered"], 0);
    assert_eq!(
        body["newIssueCounts"],
        json!({ "error": 0, "warning": 1, "note": 0 })
    );
    assert_eq!(body["qualityGateId"], DEFAULT_GATE_ID);
    assert!(body["qualityGateSnapshot"].is_object());
    assert!(body["createdAt"].is_string());

    let issues = body["issues"]
        .as_array()
        .expect("issues should be an array");
    assert_eq!(issues.len(), 1);
    let issue = &issues[0];
    assert_eq!(issue["tool"], "semgrep");
    assert_eq!(issue["ruleId"], "test.rule");
    assert_eq!(issue["severity"], "warning");
    assert_eq!(issue["message"], "Deep nesting");
    assert_eq!(issue["filePath"], "src/lib.rs");
    assert_eq!(issue["startLine"], 2);
    assert_eq!(issue["endLine"], 2);
    assert_eq!(issue["isOnNewCode"], json!(true));
    assert!(issue.get("rawSarif").is_none());

    let coverages = body["fileCoverages"]
        .as_array()
        .expect("fileCoverages should be an array");
    assert_eq!(coverages.len(), 1);
    let coverage = &coverages[0];
    assert_eq!(coverage["filePath"], "src/lib.rs");
    assert_eq!(coverage["linesFound"], 2);
    assert_eq!(coverage["linesHit"], 1);
    assert_eq!(coverage["uncoveredLines"], json!([2]));
    assert_eq!(coverage["newLinesFound"], 1);
    assert_eq!(coverage["newLinesHit"], 0);

    let request = Request::builder()
        .method(Method::GET)
        .uri(format!("/api/v1/scans/{scan_id}"))
        .body(Body::empty())
        .expect("request should build");
    let (status, body) = send(&app, request).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");

    let (status, body) = admin(&app, Method::GET, "/api/v1/scans/unknown-scan", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");
}

#[tokio::test]
async fn admin_routes_require_credentials_and_can_be_disabled() {
    let app = TestApp::setup(true).await;

    let request = Request::builder()
        .uri("/api/v1/projects")
        .method(Method::GET)
        .body(Body::empty())
        .expect("request should build");
    let (status, body) = send(&app, request).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");

    let wrong = format!(
        "Basic {}",
        BASE64_STANDARD.encode(format!("{ADMIN_USER}:wrong-password"))
    );
    let request = Request::builder()
        .uri("/api/v1/admin/quality-gates")
        .method(Method::GET)
        .header(AUTHORIZATION, wrong)
        .body(Body::empty())
        .expect("request should build");
    let (status, body) = send(&app, request).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");

    let (status, body) = admin(&app, Method::GET, "/api/v1/projects", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, json!([]));

    let disabled = TestApp::setup(false).await;
    let (status, body) = admin(&disabled, Method::GET, "/api/v1/projects", None).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "service_unavailable");
    assert_eq!(body["error"]["message"], "service unavailable");
}

#[tokio::test]
async fn quality_gates_crud_enforces_validation_and_default_invariants() {
    let app = TestApp::setup(true).await;

    let (status, body) = admin(&app, Method::GET, "/api/v1/admin/quality-gates", None).await;
    assert_eq!(status, StatusCode::OK);
    let gates = body.as_array().expect("gate list should be an array");
    assert_eq!(gates.len(), 1);
    assert_eq!(gates[0]["id"], DEFAULT_GATE_ID);
    assert_eq!(gates[0]["isDefault"], true);
    assert_eq!(gates[0]["projectCount"], 0);
    assert_eq!(gates[0]["minNewCoverage"], 80.0);
    assert_eq!(gates[0]["minCoverage"], 75.0);

    // Validation errors use the unified error envelope.
    for invalid in [
        json!({ "name": "   " }),
        json!({ "name": "Too high", "minCoverage": 100.1 }),
        json!({ "name": "Negative", "maxErrors": -1 }),
    ] {
        let (status, body) = admin(
            &app,
            Method::POST,
            "/api/v1/admin/quality-gates",
            Some(invalid),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "unexpected body: {body}");
        assert_eq!(body["error"]["code"], "bad_request");
    }

    let malformed = Request::builder()
        .method(Method::POST)
        .uri("/api/v1/admin/quality-gates")
        .header(AUTHORIZATION, basic_header())
        .header(CONTENT_TYPE, "application/json")
        .body(Body::from("{ not json"))
        .expect("request should build");
    let (status, body) = send(&app, malformed).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "bad_request");

    let (status, created) = admin(
        &app,
        Method::POST,
        "/api/v1/admin/quality-gates",
        Some(gate_payload("Strict", false)),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {created}");
    let strict_id = created["id"].as_str().expect("gate id").to_string();
    assert_eq!(created["name"], "Strict");
    assert_eq!(created["isDefault"], false);
    assert_eq!(created["minNewCoverage"], 85.0);
    assert_eq!(created["maxNewWarnings"], 5);
    assert_eq!(created["maxErrors"], 1);
    assert_eq!(created["maxWarnings"], Value::Null);
    assert_eq!(created["projectCount"], 0);

    let (status, body) = admin(
        &app,
        Method::POST,
        "/api/v1/admin/quality-gates",
        Some(gate_payload("Strict", false)),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "conflict");

    // The current default gate cannot be unset implicitly.
    let mut unset_default = gate_payload("FerrumQ Way (Défaut)", false);
    unset_default["minCoverage"] = json!(75.0);
    let (status, body) = admin(
        &app,
        Method::PUT,
        &format!("/api/v1/admin/quality-gates/{DEFAULT_GATE_ID}"),
        Some(unset_default),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "conflict");

    // Promoting another gate atomically moves the default flag.
    let (status, updated) = admin(
        &app,
        Method::PUT,
        &format!("/api/v1/admin/quality-gates/{strict_id}"),
        Some(gate_payload("Strict", true)),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {updated}");
    assert_eq!(updated["isDefault"], true);

    let (status, body) = admin(&app, Method::GET, "/api/v1/admin/quality-gates", None).await;
    assert_eq!(status, StatusCode::OK);
    let gates = body.as_array().expect("gate list should be an array");
    assert_eq!(gates.len(), 2);
    let default_gates: Vec<&Value> = gates
        .iter()
        .filter(|gate| gate["isDefault"] == true)
        .collect();
    assert_eq!(default_gates.len(), 1);
    assert_eq!(default_gates[0]["id"], strict_id);

    let (status, body) = admin(
        &app,
        Method::PUT,
        "/api/v1/admin/quality-gates/does-not-exist",
        Some(gate_payload("Ghost", false)),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");

    let (status, body) = admin(
        &app,
        Method::DELETE,
        &format!("/api/v1/admin/quality-gates/{strict_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "conflict");

    let (status, temp) = admin(
        &app,
        Method::POST,
        "/api/v1/admin/quality-gates",
        Some(gate_payload("Temporary", false)),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {temp}");
    let temp_id = temp["id"].as_str().expect("gate id");
    let (status, body) = admin(
        &app,
        Method::DELETE,
        &format!("/api/v1/admin/quality-gates/{temp_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(body, Value::Null);

    let (status, body) = admin(
        &app,
        Method::DELETE,
        &format!("/api/v1/admin/quality-gates/{temp_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");
}

#[tokio::test]
async fn projects_expose_latest_scan_history_and_settings_lifecycle() {
    let app = TestApp::setup(true).await;

    // Ingest three scans: main (old), feature, main (newest).
    let (status, body) = ingest_scan(&app, "core-api", "main", SHA_ONE, Some("main"), None).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    let (status, body) = ingest_scan(
        &app,
        "core-api",
        "feature/clean",
        SHA_TWO,
        Some("main"),
        Some("42"),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");
    let (status, body) = ingest_scan(&app, "core-api", "main", SHA_THREE, Some("main"), None).await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {body}");

    let (status, body) = admin(&app, Method::GET, "/api/v1/projects", None).await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {body}");
    let projects = body.as_array().expect("project list should be an array");
    assert_eq!(projects.len(), 1);
    let project = &projects[0];
    assert_eq!(project["slug"], "core-api");
    assert_eq!(project["name"], "core-api");
    assert_eq!(project["defaultBranch"], "main");
    assert_eq!(project["qualityGateId"], DEFAULT_GATE_ID);
    assert_eq!(project["analysisExclusions"], json!([]));
    assert_eq!(project["coverageExclusions"], json!([]));
    assert_eq!(project["scmMrDecorationEnabled"], false);
    assert_eq!(project["lastScan"]["branch"], "main");
    assert_eq!(project["lastScan"]["commitSha"], SHA_THREE);
    // No coverage report was supplied, so the default gate fails on minCoverage.
    assert_eq!(project["lastScan"]["status"], "FAIL");
    assert_eq!(
        project["lastScan"]["issueCounts"],
        json!({ "error": 0, "warning": 0, "note": 0 })
    );
    assert!(project["lastScan"]["createdAt"].is_string());
    assert!(project["lastScan"]["qualityGateSnapshot"].is_object());

    let (status, detail) = admin(&app, Method::GET, "/api/v1/projects/core-api", None).await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {detail}");
    let scans = detail["scans"]
        .as_array()
        .expect("scans should be an array");
    assert_eq!(scans.len(), 3);
    assert_eq!(scans[0]["commitSha"], SHA_THREE);
    assert_eq!(scans[1]["commitSha"], SHA_TWO);
    assert_eq!(scans[2]["commitSha"], SHA_ONE);

    let (status, filtered) = admin(
        &app,
        Method::GET,
        "/api/v1/projects/core-api?branch=feature%2Fclean",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {filtered}");
    let scans = filtered["scans"]
        .as_array()
        .expect("scans should be an array");
    assert_eq!(scans.len(), 1);
    assert_eq!(scans[0]["commitSha"], SHA_TWO);
    assert_eq!(scans[0]["pullRequestId"], "42");

    let (status, filtered) = admin(
        &app,
        Method::GET,
        "/api/v1/projects/core-api?pullRequestId=42&limit=1",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {filtered}");
    assert_eq!(filtered["scans"].as_array().expect("scans array").len(), 1);

    let (status, body) = admin(&app, Method::GET, "/api/v1/projects/core-api?limit=0", None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "bad_request");

    let (status, body) = admin(&app, Method::GET, "/api/v1/projects/unknown", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");

    // Create a custom gate and attach it with exclusions.
    let (status, created) = admin(
        &app,
        Method::POST,
        "/api/v1/admin/quality-gates",
        Some(gate_payload("Attached Gate", false)),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "unexpected body: {created}");
    let gate_id = created["id"].as_str().expect("gate id").to_string();

    let (status, updated) = admin(
        &app,
        Method::PATCH,
        "/api/v1/admin/projects/core-api",
        Some(json!({
            "qualityGateId": gate_id,
            "analysisExclusions": ["  **/*.sql  "],
            "coverageExclusions": ["src/generated/**"]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {updated}");
    assert_eq!(updated["qualityGateId"], gate_id);
    assert_eq!(updated["analysisExclusions"], json!(["**/*.sql"]));
    assert_eq!(updated["coverageExclusions"], json!(["src/generated/**"]));

    let (status, body) = admin(&app, Method::GET, "/api/v1/admin/quality-gates", None).await;
    assert_eq!(status, StatusCode::OK);
    let gates = body.as_array().expect("gate list should be an array");
    let gate = gates
        .iter()
        .find(|gate| gate["id"] == gate_id)
        .expect("custom gate should be listed");
    assert_eq!(gate["projectCount"], 1);

    // A gate attached to a project cannot be deleted.
    let (status, body) = admin(
        &app,
        Method::DELETE,
        &format!("/api/v1/admin/quality-gates/{gate_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "conflict");

    // Invalid settings are rejected without changing stored values.
    for invalid in [
        json!({ "qualityGateId": "missing-gate" }),
        json!({ "analysisExclusions": ["["] }),
        json!({ "coverageExclusions": [""] }),
    ] {
        let (status, body) = admin(
            &app,
            Method::PATCH,
            "/api/v1/admin/projects/core-api",
            Some(invalid),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "unexpected body: {body}");
        assert_eq!(body["error"]["code"], "bad_request");
    }

    // Empty qualityGateId resets to the default gate, and [] clears exclusions.
    let (status, reset) = admin(
        &app,
        Method::PATCH,
        "/api/v1/admin/projects/core-api",
        Some(json!({
            "qualityGateId": "",
            "analysisExclusions": []
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "unexpected body: {reset}");
    assert_eq!(reset["qualityGateId"], DEFAULT_GATE_ID);
    assert_eq!(reset["analysisExclusions"], json!([]));
    assert_eq!(reset["coverageExclusions"], json!(["src/generated/**"]));

    // The detached custom gate can now be deleted.
    let (status, body) = admin(
        &app,
        Method::DELETE,
        &format!("/api/v1/admin/quality-gates/{gate_id}"),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "unexpected body: {body}");

    // Deleting a project cascades to its scans.
    let pool = app.inspect().await;
    let scans_before: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM scans WHERE project_id = \
        (SELECT id FROM projects WHERE slug = 'core-api')",
    )
    .fetch_one(&pool)
    .await
    .expect("scan count");
    assert_eq!(scans_before, 3);

    let (status, body) = admin(
        &app,
        Method::DELETE,
        "/api/v1/admin/projects/core-api",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "unexpected body: {body}");
    let (status, body) = admin(&app, Method::GET, "/api/v1/projects/core-api", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");
    let (status, body) = admin(
        &app,
        Method::DELETE,
        "/api/v1/admin/projects/core-api",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");

    let projects: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM projects")
        .fetch_one(&pool)
        .await
        .expect("project count");
    let scans: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM scans")
        .fetch_one(&pool)
        .await
        .expect("scan count");
    assert_eq!(projects, 0);
    assert_eq!(scans, 0);
}
