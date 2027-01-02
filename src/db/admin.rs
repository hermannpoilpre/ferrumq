//! Persistence queries for the admin API (quality gates and projects).

use std::collections::HashMap;

use anyhow::Context;
use sqlx::types::Json;
use sqlx::FromRow;
use uuid::Uuid;

use super::{Database, DbPool};
use crate::models::issue::IssueRecord;
use crate::models::project::ProjectRecord;
use crate::models::quality_gate::QualityGateRecord;
use crate::models::scan::{FileCoverageRecord, ScanSummaryRecord};

const SQLITE_GATE_LIST: &str = "SELECT id, name, is_default, min_new_coverage, \
    max_new_errors, max_new_warnings, min_coverage, max_errors, max_warnings \
    FROM quality_gates ORDER BY is_default DESC, name ASC";

const POSTGRES_GATE_LIST: &str = "SELECT id, name, is_default, \
    CAST(min_new_coverage AS DOUBLE PRECISION) AS min_new_coverage, \
    max_new_errors, max_new_warnings, \
    CAST(min_coverage AS DOUBLE PRECISION) AS min_coverage, \
    max_errors, max_warnings \
    FROM quality_gates ORDER BY is_default DESC, name ASC";

const SQLITE_GATE_BY_ID: &str = "SELECT id, name, is_default, min_new_coverage, \
    max_new_errors, max_new_warnings, min_coverage, max_errors, max_warnings \
    FROM quality_gates WHERE id = ?";

const POSTGRES_GATE_BY_ID: &str = "SELECT id, name, is_default, \
    CAST(min_new_coverage AS DOUBLE PRECISION) AS min_new_coverage, \
    max_new_errors, max_new_warnings, \
    CAST(min_coverage AS DOUBLE PRECISION) AS min_coverage, \
    max_errors, max_warnings \
    FROM quality_gates WHERE id = $1";

const PROJECT_LIST_SQL: &str = "SELECT id, slug, name, default_branch, scm_project_path, \
    quality_gate_id, analysis_exclusions, coverage_exclusions, scm_mr_decoration_enabled \
    FROM projects ORDER BY name ASC, slug ASC";

const SQLITE_PROJECT_BY_SLUG: &str = "SELECT id, slug, name, default_branch, scm_project_path, \
    quality_gate_id, analysis_exclusions, coverage_exclusions, scm_mr_decoration_enabled \
    FROM projects WHERE slug = ?";

const POSTGRES_PROJECT_BY_SLUG: &str = "SELECT id, slug, name, default_branch, scm_project_path, \
    quality_gate_id, analysis_exclusions, coverage_exclusions, scm_mr_decoration_enabled \
    FROM projects WHERE slug = $1";

const SQLITE_LATEST_SCAN: &str = "SELECT id, branch, commit_sha, pull_request_id, status, \
    CAST(coverage_percent AS REAL) AS coverage_percent, total_lines, covered_lines, \
    issue_counts, has_diff, CAST(new_coverage_percent AS REAL) AS new_coverage_percent, \
    new_lines_total, new_lines_covered, new_issue_counts, quality_gate_id, \
    quality_gate_snapshot, CAST(created_at AS TEXT) AS created_at \
    FROM scans WHERE project_id = ? AND branch = ? \
    ORDER BY created_at DESC, rowid DESC LIMIT 1";

const POSTGRES_LATEST_SCAN: &str = "SELECT id, branch, commit_sha, pull_request_id, status, \
    CAST(coverage_percent AS DOUBLE PRECISION) AS coverage_percent, total_lines, \
    covered_lines, issue_counts, has_diff, \
    CAST(new_coverage_percent AS DOUBLE PRECISION) AS new_coverage_percent, \
    new_lines_total, new_lines_covered, new_issue_counts, quality_gate_id, \
    quality_gate_snapshot, CAST(created_at AS TEXT) AS created_at \
    FROM scans WHERE project_id = $1 AND branch = $2 \
    ORDER BY created_at DESC, id DESC LIMIT 1";

const SQLITE_SCAN_HISTORY: &str = "SELECT id, branch, commit_sha, pull_request_id, status, \
    CAST(coverage_percent AS REAL) AS coverage_percent, total_lines, covered_lines, \
    issue_counts, has_diff, CAST(new_coverage_percent AS REAL) AS new_coverage_percent, \
    new_lines_total, new_lines_covered, new_issue_counts, quality_gate_id, \
    quality_gate_snapshot, CAST(created_at AS TEXT) AS created_at \
    FROM scans WHERE project_id = ? \
    AND (? IS NULL OR branch = ?) \
    AND (? IS NULL OR pull_request_id = ?) \
    ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?";

const POSTGRES_SCAN_HISTORY: &str = "SELECT id, branch, commit_sha, pull_request_id, status, \
    CAST(coverage_percent AS DOUBLE PRECISION) AS coverage_percent, total_lines, \
    covered_lines, issue_counts, has_diff, \
    CAST(new_coverage_percent AS DOUBLE PRECISION) AS new_coverage_percent, \
    new_lines_total, new_lines_covered, new_issue_counts, quality_gate_id, \
    quality_gate_snapshot, CAST(created_at AS TEXT) AS created_at \
    FROM scans WHERE project_id = $1 \
    AND ($2 IS NULL OR branch = $2) \
    AND ($3 IS NULL OR pull_request_id = $3) \
    ORDER BY created_at DESC, id DESC LIMIT $4 OFFSET $5";

const SQLITE_SCAN_BY_ID: &str = "SELECT id, branch, commit_sha, pull_request_id, status, \
    CAST(coverage_percent AS REAL) AS coverage_percent, total_lines, covered_lines, \
    issue_counts, has_diff, CAST(new_coverage_percent AS REAL) AS new_coverage_percent, \
    new_lines_total, new_lines_covered, new_issue_counts, quality_gate_id, \
    quality_gate_snapshot, CAST(created_at AS TEXT) AS created_at \
    FROM scans WHERE id = ?";

const POSTGRES_SCAN_BY_ID: &str = "SELECT id, branch, commit_sha, pull_request_id, status, \
    CAST(coverage_percent AS DOUBLE PRECISION) AS coverage_percent, total_lines, \
    covered_lines, issue_counts, has_diff, \
    CAST(new_coverage_percent AS DOUBLE PRECISION) AS new_coverage_percent, \
    new_lines_total, new_lines_covered, new_issue_counts, quality_gate_id, \
    quality_gate_snapshot, CAST(created_at AS TEXT) AS created_at \
    FROM scans WHERE id = $1";

const SQLITE_SCAN_ISSUES: &str = "SELECT id, fingerprint, tool, rule_id, severity, message, \
    file_path, start_line, end_line, is_on_new_code FROM issues WHERE scan_id = ? \
    ORDER BY file_path ASC, start_line ASC, id ASC";

const POSTGRES_SCAN_ISSUES: &str = "SELECT id, fingerprint, tool, rule_id, severity, message, \
    file_path, start_line, end_line, is_on_new_code FROM issues WHERE scan_id = $1 \
    ORDER BY file_path ASC, start_line ASC, id ASC";

const SQLITE_SCAN_FILE_COVERAGES: &str = "SELECT id, file_path, lines_found, lines_hit, \
    uncovered_lines, new_uncovered_lines, new_lines_found, new_lines_hit FROM file_coverages WHERE scan_id = ? \
    ORDER BY file_path ASC, id ASC";

const POSTGRES_SCAN_FILE_COVERAGES: &str = "SELECT id, file_path, lines_found, lines_hit, \
    uncovered_lines, new_uncovered_lines, new_lines_found, new_lines_hit FROM file_coverages WHERE scan_id = $1 \
    ORDER BY file_path ASC, id ASC";

/// Validated values used to create or replace a quality gate.
#[derive(Debug, Clone)]
pub struct QualityGateValues {
    pub name: String,
    pub is_default: bool,
    pub min_new_coverage: Option<f64>,
    pub max_new_errors: Option<i32>,
    pub max_new_warnings: Option<i32>,
    pub min_coverage: Option<f64>,
    pub max_errors: Option<i32>,
    pub max_warnings: Option<i32>,
}

#[derive(Debug, Clone)]
pub struct QualityGateWithProjectCount {
    pub gate: QualityGateRecord,
    pub project_count: i64,
}

#[derive(Debug, Clone)]
pub struct ProjectWithLatestScan {
    pub project: ProjectRecord,
    pub last_scan: Option<ScanSummaryRecord>,
}

/// Filters accepted by the project scan history endpoint.
#[derive(Debug, Clone)]
pub struct ScanHistoryFilter {
    pub branch: Option<String>,
    pub pull_request_id: Option<String>,
    pub limit: i64,
    pub offset: i64,
}

/// Target values for a project settings update.
#[derive(Debug, Clone)]
pub struct ProjectSettingsValues {
    pub scm_project_path: Option<String>,
    pub quality_gate_id: Option<String>,
    pub analysis_exclusions: Option<Json<Vec<String>>>,
    pub coverage_exclusions: Option<Json<Vec<String>>>,
    pub scm_mr_decoration_enabled: bool,
}

#[derive(Debug, FromRow)]
struct GateProjectCount {
    quality_gate_id: String,
    project_count: i64,
}

impl Database {
    /// Lists all quality gates with their number of attached projects.
    pub async fn list_quality_gates_with_counts(
        &self,
    ) -> anyhow::Result<Vec<QualityGateWithProjectCount>> {
        let gates: Vec<QualityGateRecord> = match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_GATE_LIST)
                .fetch_all(pool)
                .await
                .context("failed to list quality gates")?,
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_GATE_LIST)
                .fetch_all(pool)
                .await
                .context("failed to list quality gates")?,
        };

        let counts_query = "SELECT quality_gate_id, COUNT(*) AS project_count FROM projects \
            WHERE quality_gate_id IS NOT NULL GROUP BY quality_gate_id";
        let counts: Vec<GateProjectCount> = match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(counts_query)
                .fetch_all(pool)
                .await
                .context("failed to count projects per quality gate")?,
            DbPool::Postgres(pool) => sqlx::query_as(counts_query)
                .fetch_all(pool)
                .await
                .context("failed to count projects per quality gate")?,
        };
        let mut counts_by_gate: HashMap<String, i64> = counts
            .into_iter()
            .map(|row| (row.quality_gate_id, row.project_count))
            .collect();

        Ok(gates
            .into_iter()
            .map(|gate| {
                let project_count = counts_by_gate.remove(&gate.id).unwrap_or(0);
                QualityGateWithProjectCount {
                    gate,
                    project_count,
                }
            })
            .collect())
    }

    /// Returns the id of the current default quality gate, if any.
    pub async fn default_quality_gate_id(&self) -> anyhow::Result<Option<String>> {
        let query = "SELECT id FROM quality_gates WHERE is_default = TRUE \
            ORDER BY created_at ASC, id ASC LIMIT 1";
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_scalar(query)
                .fetch_optional(pool)
                .await
                .context("failed to load default quality gate id"),
            DbPool::Postgres(pool) => sqlx::query_scalar(query)
                .fetch_optional(pool)
                .await
                .context("failed to load default quality gate id"),
        }
    }

    /// Loads a quality gate by id.
    pub async fn get_quality_gate(&self, id: &str) -> anyhow::Result<Option<QualityGateRecord>> {
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_GATE_BY_ID)
                .bind(id)
                .fetch_optional(pool)
                .await
                .context("failed to load quality gate"),
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_GATE_BY_ID)
                .bind(id)
                .fetch_optional(pool)
                .await
                .context("failed to load quality gate"),
        }
    }

    /// Returns whether another quality gate already uses this name.
    pub async fn quality_gate_name_taken(
        &self,
        name: &str,
        exclude_id: Option<&str>,
    ) -> anyhow::Result<bool> {
        let count: i64 = match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_scalar(
                "SELECT COUNT(*) FROM quality_gates \
                 WHERE name = ? AND (? IS NULL OR id <> ?)",
            )
            .bind(name)
            .bind(exclude_id)
            .bind(exclude_id)
            .fetch_one(pool)
            .await
            .context("failed to check quality gate name")?,
            DbPool::Postgres(pool) => sqlx::query_scalar(
                "SELECT COUNT(*) FROM quality_gates \
                 WHERE name = $1 AND ($2 IS NULL OR id <> $2)",
            )
            .bind(name)
            .bind(exclude_id)
            .fetch_one(pool)
            .await
            .context("failed to check quality gate name")?,
        };
        Ok(count > 0)
    }

    /// Inserts a quality gate, atomically moving the default flag if requested.
    pub async fn create_quality_gate(
        &self,
        values: &QualityGateValues,
    ) -> anyhow::Result<QualityGateRecord> {
        let id = Uuid::new_v4().to_string();

        match &self.pool {
            DbPool::Sqlite(pool) => {
                let mut tx = pool
                    .begin()
                    .await
                    .context("failed to begin SQLite transaction")?;
                if values.is_default {
                    sqlx::query(
                        "UPDATE quality_gates SET is_default = FALSE, \
                         updated_at = CURRENT_TIMESTAMP WHERE is_default = TRUE",
                    )
                    .execute(&mut *tx)
                    .await
                    .context("failed to clear previous default quality gate")?;
                }
                sqlx::query(
                    "INSERT INTO quality_gates (id, name, is_default, min_new_coverage, \
                     max_new_errors, max_new_warnings, min_coverage, max_errors, max_warnings) \
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(&id)
                .bind(&values.name)
                .bind(values.is_default)
                .bind(values.min_new_coverage)
                .bind(values.max_new_errors)
                .bind(values.max_new_warnings)
                .bind(values.min_coverage)
                .bind(values.max_errors)
                .bind(values.max_warnings)
                .execute(&mut *tx)
                .await
                .context("failed to create quality gate")?;
                tx.commit()
                    .await
                    .context("failed to commit SQLite transaction")?;
            }
            DbPool::Postgres(pool) => {
                let mut tx = pool
                    .begin()
                    .await
                    .context("failed to begin PostgreSQL transaction")?;
                if values.is_default {
                    sqlx::query(
                        "UPDATE quality_gates SET is_default = FALSE, \
                         updated_at = CURRENT_TIMESTAMP WHERE is_default = TRUE",
                    )
                    .execute(&mut *tx)
                    .await
                    .context("failed to clear previous default quality gate")?;
                }
                sqlx::query(
                    "INSERT INTO quality_gates (id, name, is_default, min_new_coverage, \
                     max_new_errors, max_new_warnings, min_coverage, max_errors, max_warnings) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                )
                .bind(&id)
                .bind(&values.name)
                .bind(values.is_default)
                // PostgreSQL REAL maps to f32 in SQLx; the schema stores f32 precision.
                .bind(values.min_new_coverage.map(|value| value as f32))
                .bind(values.max_new_errors)
                .bind(values.max_new_warnings)
                .bind(values.min_coverage.map(|value| value as f32))
                .bind(values.max_errors)
                .bind(values.max_warnings)
                .execute(&mut *tx)
                .await
                .context("failed to create quality gate")?;
                tx.commit()
                    .await
                    .context("failed to commit PostgreSQL transaction")?;
            }
        }

        self.get_quality_gate(&id)
            .await?
            .ok_or_else(|| anyhow::anyhow!("quality gate was not found after creation"))
    }

    /// Replaces a quality gate definition. Returns `None` when the id is unknown.
    pub async fn update_quality_gate(
        &self,
        id: &str,
        values: &QualityGateValues,
    ) -> anyhow::Result<Option<QualityGateRecord>> {
        let updated = match &self.pool {
            DbPool::Sqlite(pool) => {
                let mut tx = pool
                    .begin()
                    .await
                    .context("failed to begin SQLite transaction")?;
                if values.is_default {
                    sqlx::query(
                        "UPDATE quality_gates SET is_default = FALSE, \
                         updated_at = CURRENT_TIMESTAMP WHERE id <> ? AND is_default = TRUE",
                    )
                    .bind(id)
                    .execute(&mut *tx)
                    .await
                    .context("failed to clear previous default quality gate")?;
                }
                let result = sqlx::query(
                    "UPDATE quality_gates SET name = ?, is_default = ?, min_new_coverage = ?, \
                     max_new_errors = ?, max_new_warnings = ?, min_coverage = ?, max_errors = ?, \
                     max_warnings = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                )
                .bind(&values.name)
                .bind(values.is_default)
                .bind(values.min_new_coverage)
                .bind(values.max_new_errors)
                .bind(values.max_new_warnings)
                .bind(values.min_coverage)
                .bind(values.max_errors)
                .bind(values.max_warnings)
                .bind(id)
                .execute(&mut *tx)
                .await
                .context("failed to update quality gate")?;
                tx.commit()
                    .await
                    .context("failed to commit SQLite transaction")?;
                result.rows_affected() > 0
            }
            DbPool::Postgres(pool) => {
                let mut tx = pool
                    .begin()
                    .await
                    .context("failed to begin PostgreSQL transaction")?;
                if values.is_default {
                    sqlx::query(
                        "UPDATE quality_gates SET is_default = FALSE, \
                         updated_at = CURRENT_TIMESTAMP WHERE id <> $1 AND is_default = TRUE",
                    )
                    .bind(id)
                    .execute(&mut *tx)
                    .await
                    .context("failed to clear previous default quality gate")?;
                }
                let result = sqlx::query(
                    "UPDATE quality_gates SET name = $1, is_default = $2, \
                     min_new_coverage = $3, max_new_errors = $4, max_new_warnings = $5, \
                     min_coverage = $6, max_errors = $7, max_warnings = $8, \
                     updated_at = CURRENT_TIMESTAMP WHERE id = $9",
                )
                .bind(&values.name)
                .bind(values.is_default)
                .bind(values.min_new_coverage.map(|value| value as f32))
                .bind(values.max_new_errors)
                .bind(values.max_new_warnings)
                .bind(values.min_coverage.map(|value| value as f32))
                .bind(values.max_errors)
                .bind(values.max_warnings)
                .bind(id)
                .execute(&mut *tx)
                .await
                .context("failed to update quality gate")?;
                tx.commit()
                    .await
                    .context("failed to commit PostgreSQL transaction")?;
                result.rows_affected() > 0
            }
        };

        if !updated {
            return Ok(None);
        }
        self.get_quality_gate(id).await
    }

    /// Deletes a quality gate by id. Returns `false` when it does not exist.
    pub async fn delete_quality_gate(&self, id: &str) -> anyhow::Result<bool> {
        match &self.pool {
            DbPool::Sqlite(pool) => {
                let result = sqlx::query("DELETE FROM quality_gates WHERE id = ?")
                    .bind(id)
                    .execute(pool)
                    .await
                    .context("failed to delete quality gate")?;
                Ok(result.rows_affected() > 0)
            }
            DbPool::Postgres(pool) => {
                let result = sqlx::query("DELETE FROM quality_gates WHERE id = $1")
                    .bind(id)
                    .execute(pool)
                    .await
                    .context("failed to delete quality gate")?;
                Ok(result.rows_affected() > 0)
            }
        }
    }

    /// Counts projects explicitly attached to a quality gate.
    pub async fn count_projects_for_quality_gate(&self, id: &str) -> anyhow::Result<i64> {
        match &self.pool {
            DbPool::Sqlite(pool) => {
                sqlx::query_scalar("SELECT COUNT(*) FROM projects WHERE quality_gate_id = ?")
                    .bind(id)
                    .fetch_one(pool)
                    .await
                    .context("failed to count projects for quality gate")
            }
            DbPool::Postgres(pool) => {
                sqlx::query_scalar("SELECT COUNT(*) FROM projects WHERE quality_gate_id = $1")
                    .bind(id)
                    .fetch_one(pool)
                    .await
                    .context("failed to count projects for quality gate")
            }
        }
    }

    /// Lists projects with the latest scan on their default branch.
    pub async fn list_projects_with_latest_scan(
        &self,
    ) -> anyhow::Result<Vec<ProjectWithLatestScan>> {
        let projects: Vec<ProjectRecord> = match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(PROJECT_LIST_SQL)
                .fetch_all(pool)
                .await
                .context("failed to list projects")?,
            DbPool::Postgres(pool) => sqlx::query_as(PROJECT_LIST_SQL)
                .fetch_all(pool)
                .await
                .context("failed to list projects")?,
        };

        let mut results = Vec::with_capacity(projects.len());
        for project in projects {
            let last_scan = self
                .latest_scan_for_branch(&project.id, &project.default_branch)
                .await?;
            results.push(ProjectWithLatestScan { project, last_scan });
        }
        Ok(results)
    }

    /// Loads a project by slug.
    pub async fn get_project_by_slug(&self, slug: &str) -> anyhow::Result<Option<ProjectRecord>> {
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_PROJECT_BY_SLUG)
                .bind(slug)
                .fetch_optional(pool)
                .await
                .context("failed to load project"),
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_PROJECT_BY_SLUG)
                .bind(slug)
                .fetch_optional(pool)
                .await
                .context("failed to load project"),
        }
    }

    /// Returns the latest scan of a project on the given branch.
    pub async fn latest_scan_for_branch(
        &self,
        project_id: &str,
        branch: &str,
    ) -> anyhow::Result<Option<ScanSummaryRecord>> {
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_LATEST_SCAN)
                .bind(project_id)
                .bind(branch)
                .fetch_optional(pool)
                .await
                .context("failed to load latest scan"),
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_LATEST_SCAN)
                .bind(project_id)
                .bind(branch)
                .fetch_optional(pool)
                .await
                .context("failed to load latest scan"),
        }
    }

    /// Lists a project's scan history, newest first, with optional filters.
    pub async fn list_project_scans(
        &self,
        project_id: &str,
        filter: &ScanHistoryFilter,
    ) -> anyhow::Result<Vec<ScanSummaryRecord>> {
        let limit = filter.limit.clamp(1, 200);
        let offset = filter.offset.max(0);

        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_SCAN_HISTORY)
                .bind(project_id)
                .bind(filter.branch.as_deref())
                .bind(filter.branch.as_deref())
                .bind(filter.pull_request_id.as_deref())
                .bind(filter.pull_request_id.as_deref())
                .bind(limit)
                .bind(offset)
                .fetch_all(pool)
                .await
                .context("failed to list project scans"),
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_SCAN_HISTORY)
                .bind(project_id)
                .bind(filter.branch.as_deref())
                .bind(filter.pull_request_id.as_deref())
                .bind(limit)
                .bind(offset)
                .fetch_all(pool)
                .await
                .context("failed to list project scans"),
        }
    }

    /// Loads a scan summary by id.
    pub async fn get_scan_by_id(&self, id: &str) -> anyhow::Result<Option<ScanSummaryRecord>> {
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_SCAN_BY_ID)
                .bind(id)
                .fetch_optional(pool)
                .await
                .context("failed to load scan"),
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_SCAN_BY_ID)
                .bind(id)
                .fetch_optional(pool)
                .await
                .context("failed to load scan"),
        }
    }

    /// Lists the issues attached to a scan, ordered by file and line.
    pub async fn list_scan_issues(&self, scan_id: &str) -> anyhow::Result<Vec<IssueRecord>> {
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_SCAN_ISSUES)
                .bind(scan_id)
                .fetch_all(pool)
                .await
                .context("failed to list scan issues"),
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_SCAN_ISSUES)
                .bind(scan_id)
                .fetch_all(pool)
                .await
                .context("failed to list scan issues"),
        }
    }

    /// Lists the per-file coverage rows attached to a scan.
    pub async fn list_scan_file_coverages(
        &self,
        scan_id: &str,
    ) -> anyhow::Result<Vec<FileCoverageRecord>> {
        match &self.pool {
            DbPool::Sqlite(pool) => sqlx::query_as(SQLITE_SCAN_FILE_COVERAGES)
                .bind(scan_id)
                .fetch_all(pool)
                .await
                .context("failed to list scan file coverages"),
            DbPool::Postgres(pool) => sqlx::query_as(POSTGRES_SCAN_FILE_COVERAGES)
                .bind(scan_id)
                .fetch_all(pool)
                .await
                .context("failed to list scan file coverages"),
        }
    }

    /// Replaces a project's SCM, quality gate and exclusion settings.
    pub async fn update_project_settings(
        &self,
        slug: &str,
        values: &ProjectSettingsValues,
    ) -> anyhow::Result<Option<ProjectRecord>> {
        let updated = match &self.pool {
            DbPool::Sqlite(pool) => {
                sqlx::query(
                    "UPDATE projects SET scm_project_path = ?, quality_gate_id = ?, \
                 analysis_exclusions = ?, coverage_exclusions = ?, scm_mr_decoration_enabled = ? \
                 WHERE slug = ?",
                )
                .bind(values.scm_project_path.as_deref())
                .bind(values.quality_gate_id.as_deref())
                .bind(values.analysis_exclusions.as_ref())
                .bind(values.coverage_exclusions.as_ref())
                .bind(values.scm_mr_decoration_enabled)
                .bind(slug)
                .execute(pool)
                .await
                .context("failed to update project settings")?
                .rows_affected()
                    > 0
            }
            DbPool::Postgres(pool) => {
                sqlx::query(
                    "UPDATE projects SET scm_project_path = $1, quality_gate_id = $2, \
                 analysis_exclusions = $3, coverage_exclusions = $4, \
                 scm_mr_decoration_enabled = $5 WHERE slug = $6",
                )
                .bind(values.scm_project_path.as_deref())
                .bind(values.quality_gate_id.as_deref())
                .bind(values.analysis_exclusions.as_ref())
                .bind(values.coverage_exclusions.as_ref())
                .bind(values.scm_mr_decoration_enabled)
                .bind(slug)
                .execute(pool)
                .await
                .context("failed to update project settings")?
                .rows_affected()
                    > 0
            }
        };

        if !updated {
            return Ok(None);
        }
        self.get_project_by_slug(slug).await
    }

    /// Deletes a project and its scans/issues/coverages (via FK cascades).
    pub async fn delete_project_by_slug(&self, slug: &str) -> anyhow::Result<bool> {
        match &self.pool {
            DbPool::Sqlite(pool) => {
                let result = sqlx::query("DELETE FROM projects WHERE slug = ?")
                    .bind(slug)
                    .execute(pool)
                    .await
                    .context("failed to delete project")?;
                Ok(result.rows_affected() > 0)
            }
            DbPool::Postgres(pool) => {
                let result = sqlx::query("DELETE FROM projects WHERE slug = $1")
                    .bind(slug)
                    .execute(pool)
                    .await
                    .context("failed to delete project")?;
                Ok(result.rows_affected() > 0)
            }
        }
    }
}
