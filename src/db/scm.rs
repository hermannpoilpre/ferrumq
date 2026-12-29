//! Persistence helpers used by SCM diff resolution and source inspection.

use anyhow::Context;
use sqlx::FromRow;

use super::{Database, DbPool};

const SQLITE_LATEST_COMMIT: &str = "SELECT commit_sha FROM scans \
    WHERE project_id = ? AND branch = ? \
    ORDER BY created_at DESC, rowid DESC LIMIT 1";

const POSTGRES_LATEST_COMMIT: &str = "SELECT commit_sha FROM scans \
    WHERE project_id = $1 AND branch = $2 \
    ORDER BY created_at DESC, id DESC LIMIT 1";

const SQLITE_SCAN_SOURCE_CONTEXT: &str = "SELECT s.id AS scan_id, s.commit_sha, \
    p.slug AS project_slug, p.scm_project_path \
    FROM scans s JOIN projects p ON p.id = s.project_id WHERE s.id = ?";

const POSTGRES_SCAN_SOURCE_CONTEXT: &str = "SELECT s.id AS scan_id, s.commit_sha, \
    p.slug AS project_slug, p.scm_project_path \
    FROM scans s JOIN projects p ON p.id = s.project_id WHERE s.id = $1";

/// Project and commit information required to fetch a scanned source file.
#[derive(Debug, Clone, FromRow)]
pub struct ScanSourceContext {
    pub scan_id: String,
    pub commit_sha: String,
    pub project_slug: String,
    pub scm_project_path: Option<String>,
}

impl Database {
    /// Returns the commit SHA of the latest recorded scan for a project branch.
    pub async fn latest_scan_commit_for_branch(
        &self,
        project_id: &str,
        branch: &str,
    ) -> anyhow::Result<Option<String>> {
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_scalar(SQLITE_LATEST_COMMIT)
                .bind(project_id)
                .bind(branch)
                .fetch_optional(pool)
                .await
                .context("failed to load latest scan commit"),
            DbPool::Postgres(pool) => sqlx::query_scalar(POSTGRES_LATEST_COMMIT)
                .bind(project_id)
                .bind(branch)
                .fetch_optional(pool)
                .await
                .context("failed to load latest scan commit"),
        }
    }

    /// Loads the context needed to resolve source code for a scan.
    pub async fn get_scan_source_context(
        &self,
        scan_id: &str,
    ) -> anyhow::Result<Option<ScanSourceContext>> {
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_SCAN_SOURCE_CONTEXT)
                .bind(scan_id)
                .fetch_optional(pool)
                .await
                .context("failed to load scan source context"),
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_SCAN_SOURCE_CONTEXT)
                .bind(scan_id)
                .fetch_optional(pool)
                .await
                .context("failed to load scan source context"),
        }
    }
}
