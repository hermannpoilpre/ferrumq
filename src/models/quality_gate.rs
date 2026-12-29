use sqlx::FromRow;

use crate::engine::gate_evaluator::QualityGate;

/// A quality gate row as stored in the `quality_gates` table.
#[derive(Debug, Clone, FromRow)]
pub struct QualityGateRecord {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub min_new_coverage: Option<f64>,
    pub max_new_errors: Option<i32>,
    pub max_new_warnings: Option<i32>,
    pub min_coverage: Option<f64>,
    pub max_errors: Option<i32>,
    pub max_warnings: Option<i32>,
}

impl QualityGateRecord {
    /// Converts the persisted row into the engine's gate definition.
    pub fn to_engine(&self) -> QualityGate {
        QualityGate {
            id: Some(self.id.clone()),
            name: self.name.clone(),
            is_default: self.is_default,
            min_new_coverage: self.min_new_coverage,
            max_new_errors: self
                .max_new_errors
                .and_then(|value| u32::try_from(value).ok()),
            max_new_warnings: self
                .max_new_warnings
                .and_then(|value| u32::try_from(value).ok()),
            min_coverage: self.min_coverage,
            max_errors: self.max_errors.and_then(|value| u32::try_from(value).ok()),
            max_warnings: self
                .max_warnings
                .and_then(|value| u32::try_from(value).ok()),
        }
    }
}
