-- GitLab merge request decoration state and per-project opt-in.

ALTER TABLE projects
    ADD COLUMN scm_mr_decoration_enabled BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE scm_merge_request_decorations (
    id VARCHAR(36) PRIMARY KEY,
    project_id VARCHAR(36) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    provider VARCHAR(32) NOT NULL,
    merge_request_iid BIGINT NOT NULL,
    latest_scan_id VARCHAR(36) NOT NULL REFERENCES scans(id) ON DELETE CASCADE,
    commit_sha VARCHAR(40) NOT NULL,
    branch VARCHAR(255) NOT NULL,
    pipeline_id BIGINT,
    gate_status VARCHAR(10) NOT NULL,
    note_id BIGINT,
    status_state VARCHAR(32) NOT NULL DEFAULT 'pending',
    decoration_state VARCHAR(32) NOT NULL DEFAULT 'pending',
    attempts INT NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT uq_scm_merge_request_decorations_mr
        UNIQUE (project_id, provider, merge_request_iid),
    CONSTRAINT chk_scm_merge_request_decorations_iid
        CHECK (merge_request_iid > 0),
    CONSTRAINT chk_scm_merge_request_decorations_pipeline
        CHECK (pipeline_id IS NULL OR pipeline_id > 0),
    CONSTRAINT chk_scm_merge_request_decorations_gate_status
        CHECK (gate_status IN ('PASS', 'FAIL')),
    CONSTRAINT chk_scm_merge_request_decorations_status_state
        CHECK (status_state IN ('pending', 'published', 'error', 'skipped')),
    CONSTRAINT chk_scm_merge_request_decorations_decoration_state
        CHECK (decoration_state IN ('pending', 'published', 'error', 'skipped')),
    CONSTRAINT chk_scm_merge_request_decorations_attempts
        CHECK (attempts >= 0)
);

CREATE INDEX idx_scm_mr_decorations_next_attempt
    ON scm_merge_request_decorations(next_attempt_at);
CREATE INDEX idx_scm_mr_decorations_latest_scan
    ON scm_merge_request_decorations(latest_scan_id);
