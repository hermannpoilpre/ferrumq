use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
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

#[tokio::test]
async fn health_endpoint_returns_ok_json() {
    let response = test_app()
        .await
        .oneshot(
            Request::builder()
                .uri("/health")
                .method("GET")
                .body(Body::empty())
                .expect("request should build"),
        )
        .await
        .expect("router should respond");

    assert_eq!(response.status(), StatusCode::OK);

    let body = to_bytes(response.into_body(), 64 * 1024)
        .await
        .expect("body should be readable");
    let json: serde_json::Value = serde_json::from_slice(&body).expect("JSON body");

    assert_eq!(json["status"], "ok");
    assert_eq!(json["service"], "ferrumq");
    assert_eq!(json["version"], env!("CARGO_PKG_VERSION"));
}

#[tokio::test]
async fn unknown_api_routes_return_json_404() {
    let response = test_app()
        .await
        .oneshot(
            Request::builder()
                .uri("/api/v1/does-not-exist")
                .method("GET")
                .body(Body::empty())
                .expect("request should build"),
        )
        .await
        .expect("router should respond");

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let content_type = response
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .expect("content type header");
    assert_eq!(content_type, "application/json");

    let body = to_bytes(response.into_body(), 64 * 1024)
        .await
        .expect("body should be readable");
    let json: serde_json::Value = serde_json::from_slice(&body).expect("JSON body");
    assert_eq!(json["error"]["code"], "not_found");
}
