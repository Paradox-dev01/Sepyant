import sqlite3
from pathlib import Path

from backend.config import get_db_path

SCHEMA_SQL = """
-- ===== Identity & Org =====
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    auth_provider TEXT NOT NULL DEFAULT 'email',
    mfa_enabled   INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
    token       TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at  TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS organizations (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    owner_id    TEXT NOT NULL REFERENCES users(id),
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS teams (
    id          TEXT PRIMARY KEY,
    org_id      TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS team_members (
    id          TEXT PRIMARY KEY,
    team_id     TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    org_id      TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role        TEXT NOT NULL CHECK (role IN ('Owner','Admin','QA Lead','QA Engineer','Developer','Viewer')),
    status      TEXT NOT NULL DEFAULT 'active',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (org_id, user_id)
);

-- ===== Projects & Applications =====
CREATE TABLE IF NOT EXISTS projects (
    id          TEXT PRIMARY KEY,
    org_id      TEXT DEFAULT 'org_001',
    name        TEXT NOT NULL,
    description TEXT DEFAULT '',
    platform    TEXT NOT NULL,
    folder      TEXT DEFAULT 'default',
    status      TEXT NOT NULL DEFAULT 'active',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TRIGGER IF NOT EXISTS projects_platform_immutable
BEFORE UPDATE OF platform ON projects
BEGIN
    SELECT RAISE(ABORT, 'platform is immutable after project creation');
END;

CREATE TABLE IF NOT EXISTS releases (
    id          TEXT PRIMARY KEY,
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    version     TEXT NOT NULL,
    notes       TEXT DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'planned',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS applications (
    id                 TEXT PRIMARY KEY,
    project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    url                TEXT NOT NULL,
    app_type           TEXT NOT NULL DEFAULT 'web',
    context_model_json TEXT NOT NULL,
    created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== Requirements =====
CREATE TABLE IF NOT EXISTS requirements (
    id             TEXT PRIMARY KEY,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title          TEXT DEFAULT 'Requirement',
    source_type    TEXT NOT NULL DEFAULT 'text',
    raw_content    TEXT NOT NULL,
    parsed_content TEXT DEFAULT '',
    analysis_json  TEXT DEFAULT '{}',
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_stories (
    id             TEXT PRIMARY KEY,
    requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
    as_a           TEXT NOT NULL,
    i_want         TEXT NOT NULL,
    so_that        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS acceptance_criteria (
    id             TEXT PRIMARY KEY,
    requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
    given_clause   TEXT NOT NULL,
    when_clause    TEXT NOT NULL,
    then_clause    TEXT NOT NULL
);

-- ===== QA Artifacts =====
CREATE TABLE IF NOT EXISTS test_plans (
    id             TEXT PRIMARY KEY,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    requirement_id TEXT,
    content_json   TEXT NOT NULL,
    version        INTEGER NOT NULL DEFAULT 1,
    status         TEXT NOT NULL DEFAULT 'draft',
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS test_strategies (
    id            TEXT PRIMARY KEY,
    project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    test_plan_id  TEXT,
    strategy_type TEXT NOT NULL DEFAULT 'risk_based',
    content_json  TEXT NOT NULL,
    version       INTEGER NOT NULL DEFAULT 1,
    status        TEXT NOT NULL DEFAULT 'draft',
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS test_scenarios (
    id             TEXT PRIMARY KEY,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    test_plan_id   TEXT,
    requirement_id TEXT,
    scenario_id    TEXT NOT NULL,
    title          TEXT NOT NULL,
    module         TEXT DEFAULT 'Core',
    description    TEXT DEFAULT '',
    priority       TEXT NOT NULL DEFAULT 'Medium',
    risk_level     TEXT NOT NULL DEFAULT 'Medium',
    techniques_json TEXT DEFAULT '[]',
    recommended_cases INTEGER DEFAULT 3,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS test_cases (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id         TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    requirement_id     TEXT,
    test_scenario_id   TEXT,
    test_case_id       TEXT NOT NULL,
    title              TEXT NOT NULL,
    module             TEXT DEFAULT 'General',
    type               TEXT NOT NULL,
    technique          TEXT DEFAULT 'functional',
    priority           TEXT NOT NULL,
    severity           TEXT DEFAULT 'Medium',
    precondition       TEXT DEFAULT '',
    steps_json         TEXT NOT NULL,
    test_data_json     TEXT NOT NULL,
    expected_result    TEXT NOT NULL,
    source             TEXT DEFAULT 'ai',
    expect_json        TEXT,
    expect_source      TEXT,
    grounding_tag      TEXT DEFAULT 'derived',
    status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','review','approved','locked')),
    ai_generated       INTEGER NOT NULL DEFAULT 1,
    approved           INTEGER NOT NULL DEFAULT 0,
    needs_verification INTEGER NOT NULL DEFAULT 0,
    version            INTEGER NOT NULL DEFAULT 1,
    created_at         TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (project_id, test_case_id)
);

CREATE TABLE IF NOT EXISTS artifact_versions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    entity_type   TEXT NOT NULL,
    entity_id     TEXT NOT NULL,
    version       INTEGER NOT NULL,
    snapshot_json TEXT NOT NULL,
    changed_by    TEXT DEFAULT 'system',
    change_note   TEXT DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mind_maps (
    id             TEXT PRIMARY KEY,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    structure_json TEXT NOT NULL,
    mermaid_text   TEXT DEFAULT '',
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS test_data_sets (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    schema_json  TEXT DEFAULT '{}',
    records_json TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS generated_automations (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    framework    TEXT NOT NULL,
    language     TEXT NOT NULL,
    output_dir   TEXT NOT NULL,
    zip_path     TEXT NOT NULL,
    files_json   TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS api_test_suites (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    spec_title   TEXT NOT NULL,
    cases_json   TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== Execution & Evidence =====
CREATE TABLE IF NOT EXISTS test_executions (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    execution_id     TEXT NOT NULL,
    project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    test_case_id     TEXT NOT NULL,
    title            TEXT,
    mode             TEXT NOT NULL DEFAULT 'ai_execute',
    status           TEXT NOT NULL CHECK (status IN ('PASS','FAIL','BLOCKED','INCONCLUSIVE','NOT RUN')),
    confidence_score REAL DEFAULT 1.0,
    duration         REAL,
    expected         TEXT,
    actual           TEXT,
    error            TEXT,
    note             TEXT,
    check_strength   TEXT,
    signals_json     TEXT DEFAULT '{}',
    evidence_json    TEXT NOT NULL DEFAULT '[]',
    started_at       TEXT DEFAULT (datetime('now')),
    finished_at      TEXT DEFAULT (datetime('now')),
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (status != 'PASS' OR evidence_json != '[]')
);
CREATE INDEX IF NOT EXISTS idx_exec_id ON test_executions(execution_id);

CREATE TABLE IF NOT EXISTS execution_steps (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    execution_id   TEXT NOT NULL,
    test_case_id   TEXT NOT NULL,
    step_number    INTEGER NOT NULL,
    action         TEXT NOT NULL,
    target_element TEXT DEFAULT '',
    observed_state TEXT DEFAULT '',
    screenshot_url TEXT DEFAULT '',
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS evidence (
    id           TEXT PRIMARY KEY,
    execution_id TEXT NOT NULL,
    test_case_id TEXT NOT NULL,
    type         TEXT NOT NULL,
    url_or_data  TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== Defects =====
CREATE TABLE IF NOT EXISTS bugs (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    bug_id                TEXT NOT NULL UNIQUE,
    project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    execution_id          TEXT NOT NULL,
    module                TEXT DEFAULT 'General',
    title                 TEXT NOT NULL,
    severity              TEXT NOT NULL,
    priority              TEXT NOT NULL,
    description           TEXT,
    steps_json            TEXT NOT NULL,
    expected              TEXT,
    actual                TEXT,
    environment_json      TEXT DEFAULT '{}',
    test_cases_json       TEXT NOT NULL,
    evidence_json         TEXT NOT NULL,
    possible_cause        TEXT,
    suggested_checks_json TEXT,
    duplicate_of          TEXT,
    quality_score         INTEGER DEFAULT 0,
    status                TEXT NOT NULL DEFAULT 'unconfirmed',
    created_at            TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (evidence_json != '[]')
);

-- ===== Traceability / Intelligence =====
CREATE TABLE IF NOT EXISTS traceability_links (
    id             TEXT PRIMARY KEY,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    requirement_id TEXT,
    scenario_id    TEXT,
    case_id        TEXT,
    execution_id   TEXT,
    defect_id      TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS coverage_snapshots (
    id                    TEXT PRIMARY KEY,
    project_id            TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    requirement_coverage  REAL NOT NULL,
    execution_coverage    REAL NOT NULL,
    automation_coverage   REAL NOT NULL DEFAULT 0.0,
    details_json          TEXT DEFAULT '{}',
    computed_at           TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS risk_classifications (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    module       TEXT NOT NULL,
    risk_level   TEXT NOT NULL,
    risk_score   REAL NOT NULL,
    factors_json TEXT NOT NULL,
    computed_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS regression_suites (
    id                     TEXT PRIMARY KEY,
    project_id             TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    build_id               TEXT NOT NULL,
    changed_modules_json   TEXT NOT NULL,
    recommended_cases_json TEXT NOT NULL,
    rationale              TEXT DEFAULT '',
    created_at             TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS release_readiness (
    id             TEXT PRIMARY KEY,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    status         TEXT NOT NULL CHECK (status IN ('GO','CONDITIONAL_GO','NO_GO')),
    score          REAL NOT NULL,
    reasoning_json TEXT NOT NULL,
    computed_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS test_summaries (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    content_json TEXT NOT NULL,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS knowledge_embeddings (
    id           TEXT PRIMARY KEY,
    project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    entity_type  TEXT NOT NULL,
    entity_id    TEXT NOT NULL,
    text_content TEXT NOT NULL,
    tokens_json  TEXT NOT NULL,
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== AI System =====
CREATE TABLE IF NOT EXISTS conversations (
    id         TEXT PRIMARY KEY,
    project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role            TEXT NOT NULL CHECK (role IN ('system','user','assistant')),
    content         TEXT NOT NULL,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ai_usage_log (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id        TEXT,
    task_type         TEXT NOT NULL,
    provider          TEXT NOT NULL,
    model_used        TEXT NOT NULL,
    prompt_tokens     INTEGER DEFAULT 0,
    completion_tokens INTEGER DEFAULT 0,
    tokens_used       INTEGER DEFAULT 0,
    cost_estimate     REAL DEFAULT 0.0,
    latency_ms        INTEGER DEFAULT 0,
    status            TEXT DEFAULT 'success',
    created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ai_credentials (
    id            TEXT PRIMARY KEY,
    org_id        TEXT NOT NULL,
    provider      TEXT NOT NULL,
    encrypted_key TEXT NOT NULL,
    label         TEXT DEFAULT '',
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (org_id, provider)
);

CREATE TABLE IF NOT EXISTS credential_vault (
    id             TEXT PRIMARY KEY,
    project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label          TEXT NOT NULL,
    username       TEXT NOT NULL,
    encrypted_secret TEXT NOT NULL,
    role           TEXT DEFAULT 'standard_user',
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (project_id, label)
);

-- ===== Collaboration, Billing & Integrations =====
CREATE TABLE IF NOT EXISTS comments (
    id          TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    content     TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS approvals (
    id          TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    status      TEXT NOT NULL,
    approved_by TEXT NOT NULL,
    notes       TEXT DEFAULT '',
    approved_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id      TEXT DEFAULT 'org_001',
    user_id     TEXT DEFAULT 'system',
    action      TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    details_json TEXT DEFAULT '{}',
    timestamp   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscriptions (
    id                TEXT PRIMARY KEY,
    org_id            TEXT NOT NULL UNIQUE,
    plan              TEXT NOT NULL DEFAULT 'Pro',
    credits_remaining INTEGER NOT NULL DEFAULT 10000,
    renews_at         TEXT NOT NULL DEFAULT (datetime('now', '+30 days'))
);

CREATE TABLE IF NOT EXISTS integrations (
    id               TEXT PRIMARY KEY,
    org_id           TEXT NOT NULL,
    provider         TEXT NOT NULL,
    encrypted_config TEXT NOT NULL,
    connected_at     TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (org_id, provider)
);
"""


def get_conn(db_path: str | None = None) -> sqlite3.Connection:
    path = db_path or get_db_path()
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def _safe_add_column(conn: sqlite3.Connection, table: str, col: str, col_def: str) -> None:
    cols = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
    if col not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {col_def}")


def init_db(db_path: str | None = None) -> None:
    with get_conn(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        # Safe forward-compatibility migrations if connecting to an older sqa.db
        _safe_add_column(conn, "projects", "org_id", "TEXT DEFAULT 'org_001'")
        _safe_add_column(conn, "projects", "folder", "TEXT DEFAULT 'default'")
        _safe_add_column(conn, "test_cases", "expect_json", "TEXT")
        _safe_add_column(conn, "test_cases", "expect_source", "TEXT")
        _safe_add_column(conn, "test_cases", "module", "TEXT DEFAULT 'General'")
        _safe_add_column(conn, "test_cases", "technique", "TEXT DEFAULT 'functional'")
        _safe_add_column(conn, "test_cases", "severity", "TEXT DEFAULT 'Medium'")
        _safe_add_column(conn, "test_cases", "grounding_tag", "TEXT DEFAULT 'derived'")
        _safe_add_column(conn, "test_cases", "status", "TEXT NOT NULL DEFAULT 'draft'")
        _safe_add_column(conn, "test_cases", "approved", "INTEGER NOT NULL DEFAULT 0")
        _safe_add_column(conn, "test_cases", "needs_verification", "INTEGER NOT NULL DEFAULT 0")
        _safe_add_column(conn, "test_cases", "version", "INTEGER NOT NULL DEFAULT 1")
        _safe_add_column(conn, "test_executions", "check_strength", "TEXT")
        _safe_add_column(conn, "test_executions", "confidence_score", "REAL DEFAULT 1.0")
        _safe_add_column(conn, "test_executions", "mode", "TEXT NOT NULL DEFAULT 'ai_execute'")
        _safe_add_column(conn, "test_executions", "signals_json", "TEXT DEFAULT '{}'")


def next_prefixed_id(conn: sqlite3.Connection, table: str, prefix: str, col: str = "id") -> str:
    row = conn.execute(
        f"SELECT COALESCE(MAX(CAST(SUBSTR({col}, INSTR({col}, '_')+1) AS INTEGER)), 0) FROM {table} WHERE {col} LIKE ?",
        (f"{prefix}_%",),
    ).fetchone()
    n = (row[0] or 0) + 1
    return f"{prefix}_{n:03d}"
