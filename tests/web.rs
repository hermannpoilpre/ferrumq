use std::path::Path;

use axum::body::{to_bytes, Body};
use axum::http::header::{ALLOW, CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{Method, Request, StatusCode};
use ferrumq::build_router;
use ferrumq::db::Database;
use ferrumq::AppState;
use tower::ServiceExt;

async fn test_app() -> axum::Router {
    let database = Database::connect("sqlite::memory:")
        .await
        .expect("in-memory database");
    database.migrate().await.expect("migrations");
    build_router(AppState {
        db: database,
        ingest_token: None,
        admin_auth: None,
        scm: None,
        public_url: None,
    })
}

fn request(method: Method, uri: &str) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .body(Body::empty())
        .expect("request should build")
}

fn built_frontend_exists() -> bool {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("web-ui/dist/index.html")
        .is_file()
}

#[tokio::test]
async fn root_and_spa_routes_serve_built_index_or_report_missing_frontend() {
    let app = test_app().await;
    let frontend_available = built_frontend_exists();

    for path in ["/", "/projects/core-api", "/quality-gates"] {
        let response = app
            .clone()
            .oneshot(request(Method::GET, path))
            .await
            .expect("router should respond");

        if frontend_available {
            assert_eq!(response.status(), StatusCode::OK, "path: {path}");
            assert_eq!(response.headers()[CONTENT_TYPE], "text/html; charset=utf-8");
            assert_eq!(response.headers()[CACHE_CONTROL], "no-cache");
            let body = to_bytes(response.into_body(), 4 * 1024 * 1024)
                .await
                .expect("body should be readable");
            let html = String::from_utf8(body.to_vec()).expect("index should be UTF-8");
            assert!(html.contains("<div id=\"root\"></div>"), "path: {path}");
        } else {
            assert_eq!(
                response.status(),
                StatusCode::SERVICE_UNAVAILABLE,
                "path: {path}"
            );
            assert_eq!(response.headers()[CONTENT_TYPE], "application/json");
            let body = to_bytes(response.into_body(), 64 * 1024)
                .await
                .expect("body should be readable");
            let json: serde_json::Value =
                serde_json::from_slice(&body).expect("error body should be JSON");
            assert_eq!(json["error"]["code"], "service_unavailable");
        }
    }
}

#[tokio::test]
async fn unknown_api_prefix_returns_json_404() {
    let response = test_app()
        .await
        .oneshot(request(Method::GET, "/api/unknown"))
        .await
        .expect("router should respond");

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(response.headers()[CONTENT_TYPE], "application/json");

    let body = to_bytes(response.into_body(), 64 * 1024)
        .await
        .expect("body should be readable");
    let json: serde_json::Value = serde_json::from_slice(&body).expect("JSON body");
    assert_eq!(json["error"]["code"], "not_found");
}

#[tokio::test]
async fn missing_asset_returns_404_without_falling_back_to_index() {
    let response = test_app()
        .await
        .oneshot(request(Method::GET, "/assets/does-not-exist.js"))
        .await
        .expect("router should respond");

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert_eq!(response.headers()[CONTENT_TYPE], "application/json");
}

#[tokio::test]
async fn spa_fallback_rejects_non_get_methods() {
    let response = test_app()
        .await
        .oneshot(request(Method::POST, "/projects/core-api"))
        .await
        .expect("router should respond");

    assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(response.headers()[ALLOW], "GET, HEAD");
}
