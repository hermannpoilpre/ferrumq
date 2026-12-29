//! HTTP API routes and shared state.

pub mod auth;
pub mod ingest;

use axum::extract::DefaultBodyLimit;
use axum::routing::post;
use axum::Router;

use crate::db::Database;

/// Maximum accepted multipart body size for CI ingestion (64 MiB).
pub const MAX_INGEST_BODY_BYTES: usize = 64 * 1024 * 1024;

/// Shared application state injected into handlers.
#[derive(Clone)]
pub struct AppState {
    pub db: Database,
    pub ingest_token: Option<String>,
}

/// Builds the `/api/v1` router.
pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/api/v1/ingest", post(ingest::ingest_scan))
        .layer(DefaultBodyLimit::max(MAX_INGEST_BODY_BYTES))
}
