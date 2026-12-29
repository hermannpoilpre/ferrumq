//! Admin API for quality gates.

use axum::extract::rejection::JsonRejection;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::Json;
use serde::{Deserialize, Serialize};

use crate::api::{parse_json_body, require_admin, AppState};
use crate::db::admin::{QualityGateValues, QualityGateWithProjectCount};
use crate::error::AppError;
use crate::models::quality_gate::QualityGateRecord;

/// Request payload shared by creation and full replacement of a quality gate.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QualityGatePayload {
    pub name: String,
    #[serde(default)]
    pub is_default: bool,
    #[serde(default)]
    pub min_new_coverage: Option<f64>,
    #[serde(default)]
    pub max_new_errors: Option<i32>,
    #[serde(default)]
    pub max_new_warnings: Option<i32>,
    #[serde(default)]
    pub min_coverage: Option<f64>,
    #[serde(default)]
    pub max_errors: Option<i32>,
    #[serde(default)]
    pub max_warnings: Option<i32>,
}

impl QualityGatePayload {
    fn validate(self) -> Result<QualityGateValues, AppError> {
        let name = self.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::BadRequest(
                "quality gate name must not be empty".to_string(),
            ));
        }
        if name.chars().count() > 255 {
            return Err(AppError::BadRequest(
                "quality gate name must be at most 255 characters".to_string(),
            ));
        }

        Ok(QualityGateValues {
            name,
            is_default: self.is_default,
            min_new_coverage: validate_coverage("minNewCoverage", self.min_new_coverage)?,
            max_new_errors: validate_count("maxNewErrors", self.max_new_errors)?,
            max_new_warnings: validate_count("maxNewWarnings", self.max_new_warnings)?,
            min_coverage: validate_coverage("minCoverage", self.min_coverage)?,
            max_errors: validate_count("maxErrors", self.max_errors)?,
            max_warnings: validate_count("maxWarnings", self.max_warnings)?,
        })
    }
}

fn validate_coverage(field: &str, value: Option<f64>) -> Result<Option<f64>, AppError> {
    match value {
        Some(value) if !value.is_finite() || !(0.0..=100.0).contains(&value) => Err(
            AppError::BadRequest(format!("{field} must be a percentage between 0 and 100")),
        ),
        other => Ok(other),
    }
}

fn validate_count(field: &str, value: Option<i32>) -> Result<Option<i32>, AppError> {
    match value {
        Some(value) if value < 0 => Err(AppError::BadRequest(format!(
            "{field} must be greater than or equal to 0"
        ))),
        other => Ok(other),
    }
}

/// Quality gate representation returned by the admin API.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QualityGateResponse {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub min_new_coverage: Option<f64>,
    pub max_new_errors: Option<i32>,
    pub max_new_warnings: Option<i32>,
    pub min_coverage: Option<f64>,
    pub max_errors: Option<i32>,
    pub max_warnings: Option<i32>,
    pub project_count: i64,
}

impl QualityGateResponse {
    fn from_parts(gate: QualityGateRecord, project_count: i64) -> Self {
        Self {
            id: gate.id,
            name: gate.name,
            is_default: gate.is_default,
            min_new_coverage: gate.min_new_coverage,
            max_new_errors: gate.max_new_errors,
            max_new_warnings: gate.max_new_warnings,
            min_coverage: gate.min_coverage,
            max_errors: gate.max_errors,
            max_warnings: gate.max_warnings,
            project_count,
        }
    }

    fn from_with_count(value: QualityGateWithProjectCount) -> Self {
        Self::from_parts(value.gate, value.project_count)
    }
}

pub async fn list_quality_gates(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<QualityGateResponse>>, AppError> {
    require_admin(&state, &headers)?;
    let gates = state
        .db
        .list_quality_gates_with_counts()
        .await
        .map_err(AppError::Internal)?;
    Ok(Json(
        gates
            .into_iter()
            .map(QualityGateResponse::from_with_count)
            .collect(),
    ))
}

pub async fn create_quality_gate(
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<QualityGatePayload>, JsonRejection>,
) -> Result<(StatusCode, Json<QualityGateResponse>), AppError> {
    require_admin(&state, &headers)?;
    let values = parse_json_body(payload)?.validate()?;

    if state
        .db
        .quality_gate_name_taken(&values.name, None)
        .await
        .map_err(AppError::Internal)?
    {
        return Err(AppError::Conflict(format!(
            "a quality gate named `{}` already exists",
            values.name
        )));
    }

    let gate = state
        .db
        .create_quality_gate(&values)
        .await
        .map_err(map_quality_gate_write_error)?;
    Ok((
        StatusCode::CREATED,
        Json(QualityGateResponse::from_parts(gate, 0)),
    ))
}

pub async fn update_quality_gate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    payload: Result<Json<QualityGatePayload>, JsonRejection>,
) -> Result<Json<QualityGateResponse>, AppError> {
    require_admin(&state, &headers)?;
    let values = parse_json_body(payload)?.validate()?;

    let existing = state
        .db
        .get_quality_gate(&id)
        .await
        .map_err(AppError::Internal)?
        .ok_or_else(|| AppError::NotFound(format!("quality gate {id}")))?;

    if existing.is_default && !values.is_default {
        return Err(AppError::Conflict(
            "cannot unset the default quality gate; mark another gate as default instead"
                .to_string(),
        ));
    }

    if state
        .db
        .quality_gate_name_taken(&values.name, Some(&id))
        .await
        .map_err(AppError::Internal)?
    {
        return Err(AppError::Conflict(format!(
            "a quality gate named `{}` already exists",
            values.name
        )));
    }

    let gate = state
        .db
        .update_quality_gate(&id, &values)
        .await
        .map_err(map_quality_gate_write_error)?
        .ok_or_else(|| AppError::NotFound(format!("quality gate {id}")))?;
    let project_count = state
        .db
        .count_projects_for_quality_gate(&id)
        .await
        .map_err(AppError::Internal)?;

    Ok(Json(QualityGateResponse::from_parts(gate, project_count)))
}

pub async fn delete_quality_gate(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    require_admin(&state, &headers)?;

    let existing = state
        .db
        .get_quality_gate(&id)
        .await
        .map_err(AppError::Internal)?
        .ok_or_else(|| AppError::NotFound(format!("quality gate {id}")))?;

    if existing.is_default {
        return Err(AppError::Conflict(
            "cannot delete the default quality gate".to_string(),
        ));
    }

    let project_count = state
        .db
        .count_projects_for_quality_gate(&id)
        .await
        .map_err(AppError::Internal)?;
    if project_count > 0 {
        return Err(AppError::Conflict(format!(
            "quality gate is attached to {project_count} project(s)"
        )));
    }

    if !state
        .db
        .delete_quality_gate(&id)
        .await
        .map_err(AppError::Internal)?
    {
        return Err(AppError::NotFound(format!("quality gate {id}")));
    }
    Ok(StatusCode::NO_CONTENT)
}

fn map_quality_gate_write_error(error: anyhow::Error) -> AppError {
    let unique_violation = error.chain().any(|cause| {
        cause
            .downcast_ref::<sqlx::Error>()
            .and_then(sqlx::Error::as_database_error)
            .is_some_and(|database_error| database_error.is_unique_violation())
    });
    if unique_violation {
        AppError::Conflict("a quality gate with this name already exists".to_string())
    } else {
        AppError::Internal(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn payload() -> QualityGatePayload {
        QualityGatePayload {
            name: "  Strict  ".to_string(),
            is_default: false,
            min_new_coverage: Some(80.0),
            max_new_errors: Some(0),
            max_new_warnings: None,
            min_coverage: Some(100.0),
            max_errors: Some(2),
            max_warnings: Some(10),
        }
    }

    #[test]
    fn trims_name_and_accepts_boundary_thresholds() {
        let values = payload().validate().expect("valid payload");
        assert_eq!(values.name, "Strict");
        assert_eq!(values.min_new_coverage, Some(80.0));
        assert_eq!(values.min_coverage, Some(100.0));
    }

    #[test]
    fn rejects_blank_or_too_long_names() {
        for name in ["", "   ", &"a".repeat(256)] {
            let mut payload = payload();
            payload.name = name.to_string();
            assert!(matches!(payload.validate(), Err(AppError::BadRequest(_))));
        }
    }

    #[test]
    fn rejects_out_of_range_thresholds() {
        for value in [-0.1, 100.1, f64::INFINITY, f64::NAN] {
            let mut coverage = payload();
            coverage.min_coverage = Some(value);
            assert!(matches!(coverage.validate(), Err(AppError::BadRequest(_))));
        }
        for count in [-1, -100] {
            let mut counts = payload();
            counts.max_errors = Some(count);
            assert!(matches!(counts.validate(), Err(AppError::BadRequest(_))));
        }
    }
}
