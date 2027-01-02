use sqlx::types::Json;
use sqlx::FromRow;

/// A project row as stored in the `projects` table.
#[derive(Debug, Clone, FromRow)]
pub struct ProjectRecord {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub default_branch: String,
    pub scm_project_path: Option<String>,
    pub quality_gate_id: Option<String>,
    pub analysis_exclusions: Option<Json<Vec<String>>>,
    pub coverage_exclusions: Option<Json<Vec<String>>>,
    pub scm_mr_decoration_enabled: bool,
}

impl ProjectRecord {
    pub fn analysis_patterns(&self) -> Vec<String> {
        self.analysis_exclusions
            .as_ref()
            .map(|patterns| patterns.0.clone())
            .unwrap_or_default()
    }

    pub fn coverage_patterns(&self) -> Vec<String> {
        self.coverage_exclusions
            .as_ref()
            .map(|patterns| patterns.0.clone())
            .unwrap_or_default()
    }
}
