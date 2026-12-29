-- FerrumQ initial relational schema (SQLite and PostgreSQL compatible).

CREATE TABLE quality_gates (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(255) NOT NULL UNIQUE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,

    -- New code (diff) conditions
    min_new_coverage REAL,
    max_new_errors INT,
    max_new_warnings INT,

    -- Global conditions
    min_coverage REAL,
    max_errors INT,
    max_warnings INT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE projects (
    id VARCHAR(36) PRIMARY KEY,
    slug VARCHAR(255) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    default_branch VARCHAR(255) NOT NULL DEFAULT 'main',
    scm_project_path VARCHAR(255),
    quality_gate_id VARCHAR(36) REFERENCES quality_gates(id) ON DELETE SET NULL,
    analysis_exclusions JSONB,
    coverage_exclusions JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE scans (
    id VARCHAR(36) PRIMARY KEY,
    project_id VARCHAR(36) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    branch VARCHAR(255) NOT NULL,
    commit_sha VARCHAR(40) NOT NULL,
    pull_request_id VARCHAR(255),
    status VARCHAR(10) NOT NULL,

    -- Global metrics
    coverage_percent REAL,
    total_lines INT,
    covered_lines INT,
    issue_counts JSONB NOT NULL,

    -- New code (diff) metrics
    has_diff BOOLEAN NOT NULL DEFAULT FALSE,
    new_coverage_percent REAL,
    new_lines_total INT,
    new_lines_covered INT,
    new_issue_counts JSONB,

    -- Quality Gate frozen snapshot
    quality_gate_id VARCHAR(36) REFERENCES quality_gates(id) ON DELETE SET NULL,
    quality_gate_snapshot JSONB,

    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE issues (
    id VARCHAR(36) PRIMARY KEY,
    scan_id VARCHAR(36) NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
    fingerprint VARCHAR(255) NOT NULL,
    tool VARCHAR(255) NOT NULL,
    rule_id VARCHAR(255) NOT NULL,
    severity VARCHAR(50) NOT NULL,
    message TEXT NOT NULL,
    file_path TEXT NOT NULL,
    start_line INT,
    end_line INT,
    raw_sarif JSONB,
    is_on_new_code BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE file_coverages (
    id VARCHAR(36) PRIMARY KEY,
    scan_id VARCHAR(36) NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL,
    lines_found INT NOT NULL,
    lines_hit INT NOT NULL,
    uncovered_lines JSONB,
    new_lines_found INT,
    new_lines_hit INT
);

CREATE TABLE system_settings (
    key VARCHAR(100) PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_scans_project_branch ON scans(project_id, branch, created_at DESC);
CREATE INDEX idx_issues_scan_severity ON issues(scan_id, severity);
CREATE INDEX idx_issues_scan_new_code ON issues(scan_id, is_on_new_code);
CREATE INDEX idx_coverages_scan ON file_coverages(scan_id);

-- Built-in default gate: thresholds match the API example from docs/SPEC.md.
INSERT INTO quality_gates (
    id,
    name,
    is_default,
    min_new_coverage,
    max_new_errors,
    max_new_warnings,
    min_coverage,
    max_errors,
    max_warnings
) VALUES (
    '00000000-0000-0000-0000-000000000001',
    'FerrumQ Way (Défaut)',
    TRUE,
    80.0,
    0,
    NULL,
    75.0,
    0,
    NULL
);
