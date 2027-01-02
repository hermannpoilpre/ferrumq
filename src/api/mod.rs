//! HTTP API routes and shared state.

pub mod auth;
pub mod ingest;
pub mod projects;
pub mod quality_gates;
pub mod scans;
pub mod source;

use axum::extract::rejection::JsonRejection;
use axum::extract::DefaultBodyLimit;
use axum::http::HeaderMap;
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};

use crate::api::auth::AdminAuth;
use crate::db::Database;
use crate::error::AppError;
use crate::scm::ScmClient;

/// Maximum accepted multipart body size for CI ingestion (64 MiB).
pub const MAX_INGEST_BODY_BYTES: usize = 64 * 1024 * 1024;

/// Shared application state injected into handlers.
#[derive(Clone)]
pub struct AppState {
    pub db: Database,
    pub ingest_token: Option<String>,
    pub admin_auth: Option<AdminAuth>,
    pub scm: Option<ScmClient>,
    pub public_url: Option<String>,
}

/// Builds the `/api/v1` router.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route(
            "/api/v1/ingest",
            post(ingest::ingest_scan).layer(DefaultBodyLimit::max(MAX_INGEST_BODY_BYTES)),
        )
        .route(
            "/api/v1/admin/quality-gates",
            get(quality_gates::list_quality_gates).post(quality_gates::create_quality_gate),
        )
        .route(
            "/api/v1/admin/quality-gates/{id}",
            put(quality_gates::update_quality_gate).delete(quality_gates::delete_quality_gate),
        )
        .route("/api/v1/projects", get(projects::list_projects))
        .route("/api/v1/projects/{slug}", get(projects::get_project))
        .route("/api/v1/scans/{scanId}", get(scans::get_scan))
        .route("/api/v1/source", get(source::get_source))
        .route(
            "/api/v1/admin/projects/{slug}",
            patch(projects::update_project).delete(projects::delete_project),
        )
}

/// Enforces the configured local admin credentials on an admin or read route.
pub(crate) fn require_admin(state: &AppState, headers: &HeaderMap) -> Result<(), AppError> {
    match &state.admin_auth {
        Some(admin_auth) => admin_auth.verify(headers),
        None => Err(AppError::ServiceUnavailable(
            "admin API is disabled".to_string(),
        )),
    }
}

/// Maps serde/axum JSON extractor failures to the unified error envelope.
pub(crate) fn parse_json_body<T>(payload: Result<Json<T>, JsonRejection>) -> Result<T, AppError> {
    payload.map(|Json(value)| value).map_err(|rejection| {
        AppError::BadRequest(format!("invalid JSON body: {}", rejection.body_text()))
    })
}
