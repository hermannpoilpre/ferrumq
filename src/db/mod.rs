//! SQLx connection management, migrations and scan persistence.

use std::collections::{HashMap, HashSet};
use std::str::FromStr;
use std::time::Duration;

use anyhow::{anyhow, Context};
use sqlx::postgres::{PgPool, PgPoolOptions};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::types::Json;
use sqlx::{Postgres, Sqlite, SqlitePool};
use uuid::Uuid;

use crate::engine::coverage_parser::FileCoverage;
use crate::engine::gate_evaluator::{
    analyze_scan, AnalysisReport, AnalyzedFileCoverage, AnalyzedIssue, QualityGate,
};
use crate::engine::glob_matcher::GlobMatcher;
use crate::engine::sarif_parser::SarifIssue;
use crate::models::issue::NewIssue;
use crate::models::project::ProjectRecord;
use crate::models::quality_gate::QualityGateRecord;
use crate::models::scan::{count_to_i32, NewFileCoverage, NewScan};

pub mod admin;
pub mod scm;

#[derive(Clone)]
pub struct Database {
    pool: DbPool,
}

#[derive(Clone)]
enum DbPool {
    Sqlite(SqlitePool),
    Postgres(PgPool),
}

/// Parsed and validated data required to record one CI scan.
#[derive(Debug, Clone)]
pub struct IngestInput {
    pub project_slug: String,
    pub project_name: String,
    pub default_branch: String,
    pub branch: String,
    pub commit_sha: String,
    pub pull_request_id: Option<String>,
    pub scm_project_path: Option<String>,
    pub diff: HashMap<String, HashSet<u32>>,
    pub issues: Vec<SarifIssue>,
    pub coverages: Vec<FileCoverage>,
    /// When `Some`, replaces the project's stored analysis exclusions for this scan.
    pub analysis_exclusions_override: Option<Vec<String>>,
    /// When `Some`, replaces the project's stored coverage exclusions for this scan.
    pub coverage_exclusions_override: Option<Vec<String>>,
}

/// Result of a successfully recorded scan.
#[derive(Debug)]
pub struct IngestOutcome {
    pub scan_id: String,
    pub quality_gate: QualityGate,
    pub report: AnalysisReport,
}

impl Database {
    /// Connects to SQLite or PostgreSQL depending on the URL scheme.
    pub async fn connect(database_url: &str) -> anyhow::Result<Self> {
        let url = database_url.trim();
        if url.starts_with("postgres://") || url.starts_with("postgresql://") {
            let pool = PgPoolOptions::new()
                .max_connections(10)
                .connect(url)
                .await
                .context("failed to connect to PostgreSQL")?;
            return Ok(Self {
                pool: DbPool::Postgres(pool),
            });
        }

        if !url.starts_with("sqlite:") {
            return Err(anyhow!(
                "unsupported database URL: expected sqlite://, postgres:// or postgresql://"
            ));
        }

        let is_memory = url.contains(":memory:") || url.contains("mode=memory");
        let mut options = SqliteConnectOptions::from_str(url)
            .context("invalid SQLite database URL")?
            .create_if_missing(true)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(5));

        if !is_memory {
            if let Some(parent) = options.get_filename().parent() {
                if !parent.as_os_str().is_empty() {
                    tokio::fs::create_dir_all(parent).await.with_context(|| {
                        format!(
                            "failed to create SQLite database directory {}",
                            parent.display()
                        )
                    })?;
                }
            }
            options = options.journal_mode(SqliteJournalMode::Wal);
        }

        // A single connection keeps `sqlite::memory:` databases isolated per pool.
        let max_connections = if is_memory { 1 } else { 5 };
        let pool = SqlitePoolOptions::new()
            .max_connections(max_connections)
            .connect_with(options)
            .await
            .context("failed to connect to SQLite")?;

        Ok(Self {
            pool: DbPool::Sqlite(pool),
        })
    }

    /// Runs all embedded migrations against the configured database.
    pub async fn migrate(&self) -> anyhow::Result<()> {
        let migrator = sqlx::migrate!("./src/db/migrations");
        match &self.pool {
            DbPool::Sqlite(pool) => migrator
                .run(pool)
                .await
                .context("failed to run SQLite migrations")?,
            DbPool::Postgres(pool) => migrator
                .run(pool)
                .await
                .context("failed to run PostgreSQL migrations")?,
        }
        Ok(())
    }

    /// Resolves the project and its gate, runs the pure analysis engine and
    /// persists the scan, issues and file coverages in one transaction.
    pub async fn ingest_scan(&self, input: IngestInput) -> anyhow::Result<IngestOutcome> {
        let IngestInput {
            project_slug,
            project_name,
            default_branch,
            branch,
            commit_sha,
            pull_request_id,
            scm_project_path,
            diff,
            issues,
            coverages,
            analysis_exclusions_override,
            coverage_exclusions_override,
        } = input;

        let mut tx = self.begin().await?;
        let project = tx
            .ensure_and_get_project(
                &Uuid::new_v4().to_string(),
                &project_slug,
                &project_name,
                &default_branch,
                scm_project_path.as_deref(),
            )
            .await?;
        let gate_record = tx
            .resolve_quality_gate(project.quality_gate_id.as_deref())
            .await?;

        let analysis_patterns =
            analysis_exclusions_override.unwrap_or_else(|| project.analysis_patterns());
        let coverage_patterns =
            coverage_exclusions_override.unwrap_or_else(|| project.coverage_patterns());
        let analysis_exclusions =
            GlobMatcher::new(&analysis_patterns).context("invalid analysis exclusion patterns")?;
        let coverage_exclusions =
            GlobMatcher::new(&coverage_patterns).context("invalid coverage exclusion patterns")?;

        let quality_gate = gate_record.to_engine();
        let report = analyze_scan(
            &quality_gate,
            &diff,
            &issues,
            &coverages,
            &analysis_exclusions,
            &coverage_exclusions,
        );

        let scan_id = Uuid::new_v4().to_string();
        let new_scan = NewScan {
            id: scan_id.clone(),
            project_id: project.id,
            branch,
            commit_sha,
            pull_request_id,
            status: report.status.as_str().to_string(),
            coverage_percent: report.coverage_percent,
            total_lines: count_to_i32(report.total_lines),
            covered_lines: count_to_i32(report.covered_lines),
            issue_counts: report.issue_counts,
            has_diff: report.has_diff,
            new_coverage_percent: report.new_coverage_percent,
            new_lines_total: count_to_i32(report.new_lines_total),
            new_lines_covered: count_to_i32(report.new_lines_covered),
            new_issue_counts: report.new_issue_counts,
            quality_gate_id: Some(gate_record.id),
            quality_gate_snapshot: report.gate_evaluation.snapshot_json(),
        };

        tx.insert_scan(&new_scan).await?;
        tx.insert_issues(&scan_id, &report.issues).await?;
        tx.insert_file_coverages(&scan_id, &report.file_coverages)
            .await?;
        tx.commit().await?;

        Ok(IngestOutcome {
            scan_id,
            quality_gate,
            report,
        })
    }

    async fn begin(&self) -> anyhow::Result<DbTransaction> {
        match &self.pool {
            DbPool::Sqlite(pool) => Ok(DbTransaction::Sqlite(
                pool.begin()
                    .await
                    .context("failed to begin SQLite transaction")?,
            )),
            DbPool::Postgres(pool) => Ok(DbTransaction::Postgres(
                pool.begin()
                    .await
                    .context("failed to begin PostgreSQL transaction")?,
            )),
        }
    }
}

enum DbTransaction {
    Sqlite(sqlx::Transaction<'static, Sqlite>),
    Postgres(sqlx::Transaction<'static, Postgres>),
}

impl DbTransaction {
    async fn commit(self) -> anyhow::Result<()> {
        match self {
            DbTransaction::Sqlite(tx) => tx
                .commit()
                .await
                .context("failed to commit SQLite transaction"),
            DbTransaction::Postgres(tx) => tx
                .commit()
                .await
                .context("failed to commit PostgreSQL transaction"),
        }
    }

    async fn ensure_and_get_project(
        &mut self,
        new_project_id: &str,
        slug: &str,
        name: &str,
        default_branch: &str,
        scm_project_path: Option<&str>,
    ) -> anyhow::Result<ProjectRecord> {
        match self {
            DbTransaction::Sqlite(tx) => {
                if let Some(mut project) = sqlx::query_as::<_, ProjectRecord>(
                    "SELECT id, slug, name, default_branch, scm_project_path, quality_gate_id, \
                     analysis_exclusions, coverage_exclusions, scm_mr_decoration_enabled
                     FROM projects WHERE slug = ?",
                )
                .bind(slug)
                .fetch_optional(&mut **tx)
                .await
                .context("failed to look up project")?
                {
                    if project.scm_project_path.is_none() {
                        if let Some(path) = scm_project_path {
                            sqlx::query("UPDATE projects SET scm_project_path = ? WHERE id = ?")
                                .bind(path)
                                .bind(&project.id)
                                .execute(&mut **tx)
                                .await
                                .context("failed to store project SCM path")?;
                            project.scm_project_path = Some(path.to_string());
                        }
                    }
                    return Ok(project);
                }

                let default_gate_id: Option<String> = sqlx::query_scalar(
                    "SELECT id FROM quality_gates WHERE is_default = TRUE \
                     ORDER BY created_at ASC, id ASC LIMIT 1",
                )
                .fetch_optional(&mut **tx)
                .await
                .context("failed to load default quality gate")?;
                let default_gate_id =
                    default_gate_id.ok_or_else(|| anyhow!("no default quality gate configured"))?;

                sqlx::query(
                    "INSERT INTO projects (id, slug, name, default_branch, scm_project_path, \
                     quality_gate_id) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (slug) DO NOTHING",
                )
                .bind(new_project_id)
                .bind(slug)
                .bind(name)
                .bind(default_branch)
                .bind(scm_project_path)
                .bind(&default_gate_id)
                .execute(&mut **tx)
                .await
                .context("failed to create project")?;

                sqlx::query_as::<_, ProjectRecord>(
                    "SELECT id, slug, name, default_branch, scm_project_path, quality_gate_id, \
                     analysis_exclusions, coverage_exclusions, scm_mr_decoration_enabled
                     FROM projects WHERE slug = ?",
                )
                .bind(slug)
                .fetch_one(&mut **tx)
                .await
                .context("failed to load project after creation")
            }
            DbTransaction::Postgres(tx) => {
                if let Some(mut project) = sqlx::query_as::<_, ProjectRecord>(
                    "SELECT id, slug, name, default_branch, scm_project_path, quality_gate_id, \
                     analysis_exclusions, coverage_exclusions, scm_mr_decoration_enabled
                     FROM projects WHERE slug = $1",
                )
                .bind(slug)
                .fetch_optional(&mut **tx)
                .await
                .context("failed to look up project")?
                {
                    if project.scm_project_path.is_none() {
                        if let Some(path) = scm_project_path {
                            sqlx::query("UPDATE projects SET scm_project_path = $1 WHERE id = $2")
                                .bind(path)
                                .bind(&project.id)
                                .execute(&mut **tx)
                                .await
                                .context("failed to store project SCM path")?;
                            project.scm_project_path = Some(path.to_string());
                        }
                    }
                    return Ok(project);
                }

                let default_gate_id: Option<String> = sqlx::query_scalar(
                    "SELECT id FROM quality_gates WHERE is_default = TRUE \
                     ORDER BY created_at ASC, id ASC LIMIT 1",
                )
                .fetch_optional(&mut **tx)
                .await
                .context("failed to load default quality gate")?;
                let default_gate_id =
                    default_gate_id.ok_or_else(|| anyhow!("no default quality gate configured"))?;

                sqlx::query(
                    "INSERT INTO projects (id, slug, name, default_branch, scm_project_path, \
                     quality_gate_id) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (slug) DO NOTHING",
                )
                .bind(new_project_id)
                .bind(slug)
                .bind(name)
                .bind(default_branch)
                .bind(scm_project_path)
                .bind(&default_gate_id)
                .execute(&mut **tx)
                .await
                .context("failed to create project")?;

                sqlx::query_as::<_, ProjectRecord>(
                    "SELECT id, slug, name, default_branch, scm_project_path, quality_gate_id, \
                     analysis_exclusions, coverage_exclusions, scm_mr_decoration_enabled
                     FROM projects WHERE slug = $1",
                )
                .bind(slug)
                .fetch_one(&mut **tx)
                .await
                .context("failed to load project after creation")
            }
        }
    }

    async fn resolve_quality_gate(
        &mut self,
        preferred_id: Option<&str>,
    ) -> anyhow::Result<QualityGateRecord> {
        match self {
            DbTransaction::Sqlite(tx) => {
                if let Some(id) = preferred_id {
                    if let Some(gate) = sqlx::query_as::<_, QualityGateRecord>(
                        "SELECT id, name, is_default, min_new_coverage, max_new_errors, \
                         max_new_warnings, min_coverage, max_errors, max_warnings \
                         FROM quality_gates WHERE id = ?",
                    )
                    .bind(id)
                    .fetch_optional(&mut **tx)
                    .await
                    .context("failed to load project quality gate")?
                    {
                        return Ok(gate);
                    }
                }

                sqlx::query_as::<_, QualityGateRecord>(
                    "SELECT id, name, is_default, min_new_coverage, max_new_errors, \
                     max_new_warnings, min_coverage, max_errors, max_warnings \
                     FROM quality_gates WHERE is_default = TRUE \
                     ORDER BY created_at ASC, id ASC LIMIT 1",
                )
                .fetch_optional(&mut **tx)
                .await
                .context("failed to load default quality gate")?
                .ok_or_else(|| anyhow!("no default quality gate configured"))
            }
            DbTransaction::Postgres(tx) => {
                if let Some(id) = preferred_id {
                    if let Some(gate) = sqlx::query_as::<_, QualityGateRecord>(
                        "SELECT id, name, is_default, \
                         CAST(min_new_coverage AS DOUBLE PRECISION) AS min_new_coverage, \
                         max_new_errors, max_new_warnings, \
                         CAST(min_coverage AS DOUBLE PRECISION) AS min_coverage, \
                         max_errors, max_warnings \
                         FROM quality_gates WHERE id = $1",
                    )
                    .bind(id)
                    .fetch_optional(&mut **tx)
                    .await
                    .context("failed to load project quality gate")?
                    {
                        return Ok(gate);
                    }
                }

                sqlx::query_as::<_, QualityGateRecord>(
                    "SELECT id, name, is_default, \
                     CAST(min_new_coverage AS DOUBLE PRECISION) AS min_new_coverage, \
                     max_new_errors, max_new_warnings, \
                     CAST(min_coverage AS DOUBLE PRECISION) AS min_coverage, \
                     max_errors, max_warnings \
                     FROM quality_gates WHERE is_default = TRUE \
                     ORDER BY created_at ASC, id ASC LIMIT 1",
                )
                .fetch_optional(&mut **tx)
                .await
                .context("failed to load default quality gate")?
                .ok_or_else(|| anyhow!("no default quality gate configured"))
            }
        }
    }

    async fn insert_scan(&mut self, scan: &NewScan) -> anyhow::Result<()> {
        match self {
            DbTransaction::Sqlite(tx) => {
                sqlx::query(
                    "INSERT INTO scans (id, project_id, branch, commit_sha, pull_request_id, status, \
                     coverage_percent, total_lines, covered_lines, issue_counts, has_diff, \
                     new_coverage_percent, new_lines_total, new_lines_covered, new_issue_counts, \
                     quality_gate_id, quality_gate_snapshot) \
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(&scan.id)
                .bind(&scan.project_id)
                .bind(&scan.branch)
                .bind(&scan.commit_sha)
                .bind(scan.pull_request_id.as_deref())
                .bind(&scan.status)
                .bind(scan.coverage_percent)
                .bind(scan.total_lines)
                .bind(scan.covered_lines)
                .bind(Json(scan.issue_counts))
                .bind(scan.has_diff)
                .bind(scan.new_coverage_percent)
                .bind(scan.new_lines_total)
                .bind(scan.new_lines_covered)
                .bind(Json(scan.new_issue_counts))
                .bind(scan.quality_gate_id.as_deref())
                .bind(Json(&scan.quality_gate_snapshot))
                .execute(&mut **tx)
                .await
                .context("failed to insert scan")?;
            }
            DbTransaction::Postgres(tx) => {
                sqlx::query(
                    "INSERT INTO scans (id, project_id, branch, commit_sha, pull_request_id, status, \
                     coverage_percent, total_lines, covered_lines, issue_counts, has_diff, \
                     new_coverage_percent, new_lines_total, new_lines_covered, new_issue_counts, \
                     quality_gate_id, quality_gate_snapshot) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, \
                     $16, $17)",
                )
                .bind(&scan.id)
                .bind(&scan.project_id)
                .bind(&scan.branch)
                .bind(&scan.commit_sha)
                .bind(scan.pull_request_id.as_deref())
                .bind(&scan.status)
                // PostgreSQL REAL maps to f32 in SQLx; the schema stores f32 precision.
                .bind(scan.coverage_percent.map(|value| value as f32))
                .bind(scan.total_lines)
                .bind(scan.covered_lines)
                .bind(Json(scan.issue_counts))
                .bind(scan.has_diff)
                .bind(scan.new_coverage_percent.map(|value| value as f32))
                .bind(scan.new_lines_total)
                .bind(scan.new_lines_covered)
                .bind(Json(scan.new_issue_counts))
                .bind(scan.quality_gate_id.as_deref())
                .bind(Json(&scan.quality_gate_snapshot))
                .execute(&mut **tx)
                .await
                .context("failed to insert scan")?;
            }
        }
        Ok(())
    }

    async fn insert_issues(
        &mut self,
        scan_id: &str,
        issues: &[AnalyzedIssue],
    ) -> anyhow::Result<()> {
        let rows: Vec<NewIssue> = issues
            .iter()
            .map(|issue| NewIssue::from_analyzed(scan_id, issue))
            .collect();

        match self {
            DbTransaction::Sqlite(tx) => {
                for row in &rows {
                    sqlx::query(
                        "INSERT INTO issues (id, scan_id, fingerprint, tool, rule_id, severity, \
                         message, file_path, start_line, end_line, raw_sarif, is_on_new_code) \
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    )
                    .bind(&row.id)
                    .bind(&row.scan_id)
                    .bind(&row.fingerprint)
                    .bind(&row.tool)
                    .bind(&row.rule_id)
                    .bind(&row.severity)
                    .bind(&row.message)
                    .bind(&row.file_path)
                    .bind(row.start_line)
                    .bind(row.end_line)
                    .bind(Json(&row.raw_sarif))
                    .bind(row.is_on_new_code)
                    .execute(&mut **tx)
                    .await
                    .context("failed to insert issue")?;
                }
            }
            DbTransaction::Postgres(tx) => {
                for row in &rows {
                    sqlx::query(
                        "INSERT INTO issues (id, scan_id, fingerprint, tool, rule_id, severity, \
                         message, file_path, start_line, end_line, raw_sarif, is_on_new_code) \
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
                    )
                    .bind(&row.id)
                    .bind(&row.scan_id)
                    .bind(&row.fingerprint)
                    .bind(&row.tool)
                    .bind(&row.rule_id)
                    .bind(&row.severity)
                    .bind(&row.message)
                    .bind(&row.file_path)
                    .bind(row.start_line)
                    .bind(row.end_line)
                    .bind(Json(&row.raw_sarif))
                    .bind(row.is_on_new_code)
                    .execute(&mut **tx)
                    .await
                    .context("failed to insert issue")?;
                }
            }
        }
        Ok(())
    }

    async fn insert_file_coverages(
        &mut self,
        scan_id: &str,
        coverages: &[AnalyzedFileCoverage],
    ) -> anyhow::Result<()> {
        let rows: Vec<NewFileCoverage> = coverages
            .iter()
            .map(|coverage| NewFileCoverage::from_analyzed(scan_id, coverage))
            .collect();

        match self {
            DbTransaction::Sqlite(tx) => {
                for row in &rows {
                    sqlx::query(
                        "INSERT INTO file_coverages (id, scan_id, file_path, lines_found, \
                         lines_hit, uncovered_lines, new_uncovered_lines, new_lines_found, \
                         new_lines_hit) \
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    )
                    .bind(&row.id)
                    .bind(&row.scan_id)
                    .bind(&row.file_path)
                    .bind(row.lines_found)
                    .bind(row.lines_hit)
                    .bind(Json(&row.uncovered_lines))
                    .bind(Json(&row.new_uncovered_lines))
                    .bind(row.new_lines_found)
                    .bind(row.new_lines_hit)
                    .execute(&mut **tx)
                    .await
                    .context("failed to insert file coverage")?;
                }
            }
            DbTransaction::Postgres(tx) => {
                for row in &rows {
                    sqlx::query(
                        "INSERT INTO file_coverages (id, scan_id, file_path, lines_found, \
                         lines_hit, uncovered_lines, new_uncovered_lines, new_lines_found, \
                         new_lines_hit) \
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
                    )
                    .bind(&row.id)
                    .bind(&row.scan_id)
                    .bind(&row.file_path)
                    .bind(row.lines_found)
                    .bind(row.lines_hit)
                    .bind(Json(&row.uncovered_lines))
                    .bind(Json(&row.new_uncovered_lines))
                    .bind(row.new_lines_found)
                    .bind(row.new_lines_hit)
                    .execute(&mut **tx)
                    .await
                    .context("failed to insert file coverage")?;
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[tokio::test]
    async fn rejects_unsupported_database_urls() {
        let result = Database::connect("mysql://localhost/ferrumq").await;
        let error = result.err().expect("unsupported backend must fail");
        assert!(error.to_string().contains("unsupported database URL"));
    }

    #[tokio::test]
    async fn migrations_create_schema_indexes_and_default_gate() {
        let db = Database::connect("sqlite::memory:")
            .await
            .expect("in-memory SQLite should connect");
        db.migrate().await.expect("migrations should run");
        // Re-running migrations must be a no-op.
        db.migrate().await.expect("migrations should be idempotent");

        let DbPool::Sqlite(pool) = &db.pool else {
            panic!("expected SQLite pool");
        };

        let tables: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )
        .fetch_all(pool)
        .await
        .expect("table list should be readable");
        for expected in [
            "quality_gates",
            "projects",
            "scans",
            "issues",
            "file_coverages",
            "system_settings",
            "scm_merge_request_decorations",
            "_sqlx_migrations",
        ] {
            assert!(
                tables.iter().any(|table| table == expected),
                "missing table {expected}"
            );
        }

        let indexes: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%' ORDER BY name",
        )
        .fetch_all(pool)
        .await
        .expect("index list should be readable");
        assert_eq!(
            indexes,
            vec![
                "idx_coverages_scan",
                "idx_issues_scan_new_code",
                "idx_issues_scan_severity",
                "idx_scans_project_branch",
                "idx_scm_mr_decorations_latest_scan",
                "idx_scm_mr_decorations_next_attempt",
            ]
        );

        let gate = sqlx::query_as::<_, QualityGateRecord>(
            "SELECT id, name, is_default, min_new_coverage, max_new_errors, max_new_warnings, \
             min_coverage, max_errors, max_warnings FROM quality_gates WHERE is_default = TRUE",
        )
        .fetch_one(pool)
        .await
        .expect("default gate should be seeded");
        assert_eq!(gate.id, "00000000-0000-0000-0000-000000000001");
        assert_eq!(gate.name, "FerrumQ Way (Défaut)");
        assert!(gate.is_default);
        assert_eq!(gate.min_new_coverage, Some(80.0));
        assert_eq!(gate.max_new_errors, Some(0));
        assert_eq!(gate.max_new_warnings, None);
        assert_eq!(gate.min_coverage, Some(75.0));
        assert_eq!(gate.max_errors, Some(0));
        assert_eq!(gate.max_warnings, None);

        let foreign_keys: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
            .fetch_one(pool)
            .await
            .expect("foreign_keys pragma should be readable");
        assert_eq!(foreign_keys, 1);

        let coverage_columns: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('file_coverages')")
                .fetch_all(pool)
                .await
                .expect("file_coverages columns should be readable");
        assert!(coverage_columns
            .iter()
            .any(|column| column == "new_uncovered_lines"));

        let project_columns: Vec<String> =
            sqlx::query_scalar("SELECT name FROM pragma_table_info('projects')")
                .fetch_all(pool)
                .await
                .expect("projects columns should be readable");
        assert!(project_columns
            .iter()
            .any(|column| column == "scm_mr_decoration_enabled"));
    }

    #[tokio::test]
    async fn persists_new_uncovered_lines_with_scan_coverage() {
        let db = Database::connect("sqlite::memory:")
            .await
            .expect("in-memory SQLite should connect");
        db.migrate().await.expect("migrations should run");

        let mut diff = HashMap::new();
        diff.insert(
            "src/lib.rs".to_string(),
            HashSet::from([1_u32, 2_u32, 3_u32]),
        );
        let outcome = db
            .ingest_scan(IngestInput {
                project_slug: "demo".to_string(),
                project_name: "Demo".to_string(),
                default_branch: "main".to_string(),
                branch: "feature".to_string(),
                commit_sha: "a".repeat(40),
                pull_request_id: None,
                scm_project_path: None,
                diff,
                issues: Vec::new(),
                coverages: vec![FileCoverage {
                    file_path: "src/lib.rs".to_string(),
                    covered_lines: BTreeSet::from([1]),
                    uncovered_lines: BTreeSet::from([2, 3]),
                }],
                analysis_exclusions_override: None,
                coverage_exclusions_override: None,
            })
            .await
            .expect("scan should ingest");

        let rows = db
            .list_scan_file_coverages(&outcome.scan_id)
            .await
            .expect("file coverages should be readable");
        assert_eq!(rows.len(), 1);
        let new_uncovered = rows[0]
            .new_uncovered_lines
            .as_ref()
            .expect("new_uncovered_lines should be persisted");
        assert_eq!(new_uncovered.0.as_slice(), &[2, 3]);
    }
}
