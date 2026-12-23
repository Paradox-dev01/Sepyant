import difflib
import json
from typing import Any

from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.services.auth_service import ensure_default_workspace, log_audit
from backend.utils.json_utils import safe_json_loads

ALLOWED_PLATFORMS = {"manual", "playwright", "selenium", "appium", "cypress", "jmeter", "api"}
APPROVAL_STATES = {"draft", "review", "approved", "locked"}


def create_project(
    name: str,
    platform: str = "playwright",
    description: str = "",
    org_id: str = "org_001",
    folder: str = "default",
) -> dict[str, Any]:
    platform = (platform or "").strip().lower()
    if platform not in ALLOWED_PLATFORMS:
        raise ValueError(f"Unsupported platform '{platform}'. Allowed: {sorted(ALLOWED_PLATFORMS)}")
    if not (name or "").strip():
        raise ValueError("Project name is required")

    ensure_default_workspace()
    with get_conn() as conn:
        pid = next_prefixed_id(conn, "projects", "project")
        cid = next_prefixed_id(conn, "conversations", "chat")
        conn.execute(
            "INSERT INTO projects (id, org_id, name, description, platform, folder) VALUES (?,?,?,?,?,?)",
            (pid, org_id, name.strip(), description.strip(), platform, folder.strip() or "default"),
        )
        conn.execute("INSERT INTO conversations (id, project_id) VALUES (?,?)", (cid, pid))
    log_audit(org_id, "system", "project.create", "project", pid, {"name": name, "platform": platform})
    return get_project(pid)  # type: ignore[return-value]


def get_project(project_id: str) -> dict[str, Any] | None:
    init_db()
    with get_conn() as conn:
        row = conn.execute(
            """SELECT p.*, c.id AS conversation_id
               FROM projects p LEFT JOIN conversations c ON c.project_id = p.id
               WHERE p.id = ?""",
            (project_id,),
        ).fetchone()
    return dict(row) if row else None


def list_projects(include_archived: bool = False) -> list[dict[str, Any]]:
    init_db()
    q = """SELECT p.*, c.id AS conversation_id
           FROM projects p LEFT JOIN conversations c ON c.project_id = p.id"""
    if not include_archived:
        q += " WHERE p.status = 'active'"
    q += " ORDER BY p.created_at, p.id"
    with get_conn() as conn:
        return [dict(r) for r in conn.execute(q).fetchall()]


def archive_project(project_id: str) -> None:
    with get_conn() as conn:
        conn.execute("UPDATE projects SET status='archived' WHERE id=?", (project_id,))


def update_platform(project_id: str, new_platform: str) -> None:
    raise PermissionError("Platform cannot be changed. Create a new project instead.")


def create_release(project_id: str, version: str, notes: str = "") -> dict[str, Any]:
    if not get_project(project_id):
        raise ValueError(f"Unknown project {project_id}")
    with get_conn() as conn:
        rid = next_prefixed_id(conn, "releases", "rel")
        conn.execute(
            "INSERT INTO releases (id, project_id, version, notes) VALUES (?,?,?,?)",
            (rid, project_id, version.strip(), notes.strip()),
        )
        row = conn.execute("SELECT * FROM releases WHERE id=?", (rid,)).fetchone()
    return dict(row)


def list_releases(project_id: str) -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM releases WHERE project_id=? ORDER BY created_at DESC", (project_id,)).fetchall()
    return [dict(r) for r in rows]


# ---------- Conversation ----------

def add_message(project_id: str, role: str, content: str) -> None:
    project = get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    with get_conn() as conn:
        cid = project.get("conversation_id")
        if not cid:
            cid = next_prefixed_id(conn, "conversations", "chat")
            conn.execute("INSERT INTO conversations (id, project_id) VALUES (?,?)", (cid, project_id))
        conn.execute("INSERT INTO messages (conversation_id, role, content) VALUES (?,?,?)", (cid, role, content))


def get_messages(project_id: str) -> list[dict[str, Any]]:
    project = get_project(project_id)
    if not project or not project.get("conversation_id"):
        return []
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT role, content, created_at FROM messages WHERE conversation_id=? ORDER BY id",
            (project["conversation_id"],),
        ).fetchall()
    return [dict(r) for r in rows]


# ---------- Versioned Test Cases & Approval Workflow ----------

def _snapshot_version(conn: Any, project_id: str, entity_type: str, entity_id: str, payload: Any, changed_by: str = "system", note: str = "") -> int:
    row = conn.execute(
        "SELECT COALESCE(MAX(version), 0) FROM artifact_versions WHERE project_id=? AND entity_type=? AND entity_id=?",
        (project_id, entity_type, entity_id),
    ).fetchone()
    ver = (row[0] or 0) + 1
    conn.execute(
        """INSERT INTO artifact_versions
           (project_id, entity_type, entity_id, version, snapshot_json, changed_by, change_note)
           VALUES (?,?,?,?,?,?,?)""",
        (project_id, entity_type, entity_id, ver, json.dumps(payload, ensure_ascii=False), changed_by, note),
    )
    return ver


def save_test_cases(
    project_id: str,
    cases: list[dict[str, Any]],
    *,
    replace: bool = True,
    requirement_id: str | None = None,
    changed_by: str = "system",
) -> int:
    project = get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    with get_conn() as conn:
        if replace:
            # Snapshot existing locked/approved cases before replacing drafts
            conn.execute("DELETE FROM test_cases WHERE project_id=? AND status != 'locked'", (project_id,))
        for tc in cases:
            ver = _snapshot_version(conn, project_id, "test_case", tc["test_case_id"], tc, changed_by=changed_by, note="save")
            conn.execute(
                """INSERT INTO test_cases
                   (project_id, requirement_id, test_scenario_id, test_case_id, title, module,
                    type, technique, priority, severity, precondition, steps_json, test_data_json,
                    expected_result, source, expect_json, expect_source, grounding_tag,
                    status, ai_generated, approved, needs_verification, version)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(project_id, test_case_id) DO UPDATE SET
                     title=excluded.title, module=excluded.module, type=excluded.type,
                     technique=excluded.technique, priority=excluded.priority, severity=excluded.severity,
                     precondition=excluded.precondition, steps_json=excluded.steps_json,
                     test_data_json=excluded.test_data_json, expected_result=excluded.expected_result,
                     source=excluded.source, expect_json=excluded.expect_json,
                     expect_source=excluded.expect_source, grounding_tag=excluded.grounding_tag,
                     needs_verification=excluded.needs_verification, version=excluded.version
                   WHERE test_cases.status != 'locked'""",
                (
                    project_id,
                    requirement_id or tc.get("requirement_id"),
                    tc.get("test_scenario_id"),
                    tc["test_case_id"],
                    tc["title"],
                    tc.get("module", "General"),
                    tc["type"],
                    tc.get("technique", "functional"),
                    tc["priority"],
                    tc.get("severity", "Medium"),
                    tc.get("precondition", ""),
                    json.dumps(tc["steps"], ensure_ascii=False),
                    json.dumps(tc["test_data"], ensure_ascii=False),
                    tc["expected_result"],
                    tc.get("source", "ai"),
                    json.dumps(tc.get("expect"), ensure_ascii=False) if tc.get("expect") else None,
                    tc.get("expect_source"),
                    tc.get("grounding_tag", "derived"),
                    tc.get("status", "draft"),
                    1 if tc.get("source", "ai") == "ai" else 0,
                    1 if tc.get("approved") else 0,
                    1 if tc.get("needs_verification") else 0,
                    ver,
                ),
            )
    return len(cases)


def get_test_cases(project_id: str) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM test_cases WHERE project_id=? ORDER BY id", (project_id,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["steps"] = safe_json_loads(d.pop("steps_json", "[]"), [])
        d["test_data"] = safe_json_loads(d.pop("test_data_json", "{}"), {})
        ej = d.pop("expect_json", None)
        d["expect"] = safe_json_loads(ej, None)
        d["approved"] = bool(d.get("approved"))
        d["needs_verification"] = bool(d.get("needs_verification"))
        out.append(d)
    return out


def update_test_case_status(project_id: str, test_case_id: str, status: str, actor: str = "user_001", notes: str = "") -> dict[str, Any]:
    if status not in APPROVAL_STATES:
        raise ValueError(f"Invalid status '{status}'. Allowed: {sorted(APPROVAL_STATES)}")
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM test_cases WHERE project_id=? AND test_case_id=?",
            (project_id, test_case_id),
        ).fetchone()
        if not row:
            raise ValueError(f"Test case {test_case_id} not found")
        approved_flag = 1 if status in ("approved", "locked") else 0
        conn.execute(
            "UPDATE test_cases SET status=?, approved=? WHERE project_id=? AND test_case_id=?",
            (status, approved_flag, project_id, test_case_id),
        )
        aid = next_prefixed_id(conn, "approvals", "apr")
        conn.execute(
            "INSERT INTO approvals (id, entity_type, entity_id, status, approved_by, notes) VALUES (?,?,?,?,?,?)",
            (aid, "test_case", f"{project_id}:{test_case_id}", status, actor, notes),
        )
    return {"project_id": project_id, "test_case_id": test_case_id, "status": status, "approved": bool(approved_flag)}


def get_version_history(project_id: str, entity_type: str = "test_case", entity_id: str | None = None) -> list[dict[str, Any]]:
    with get_conn() as conn:
        if entity_id:
            rows = conn.execute(
                "SELECT * FROM artifact_versions WHERE project_id=? AND entity_type=? AND entity_id=? ORDER BY version DESC",
                (project_id, entity_type, entity_id),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM artifact_versions WHERE project_id=? AND entity_type=? ORDER BY id DESC LIMIT 100",
                (project_id, entity_type),
            ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["snapshot"] = safe_json_loads(d.pop("snapshot_json", "{}"), {})
        out.append(d)
    return out


def diff_versions(old_obj: dict[str, Any], new_obj: dict[str, Any]) -> str:
    """AI Change Transparency: unified diff between two artifact snapshots."""
    a = json.dumps(old_obj, indent=2, ensure_ascii=False, sort_keys=True).splitlines()
    b = json.dumps(new_obj, indent=2, ensure_ascii=False, sort_keys=True).splitlines()
    return "\n".join(difflib.unified_diff(a, b, fromfile="previous", tofile="current", lineterm=""))


def add_comment(entity_type: str, entity_id: str, user_id: str, content: str) -> dict[str, Any]:
    with get_conn() as conn:
        cid = next_prefixed_id(conn, "comments", "cmt")
        conn.execute(
            "INSERT INTO comments (id, entity_type, entity_id, user_id, content) VALUES (?,?,?,?,?)",
            (cid, entity_type, entity_id, user_id, content.strip()),
        )
        row = conn.execute("SELECT * FROM comments WHERE id=?", (cid,)).fetchone()
    return dict(row)


def list_comments(entity_type: str, entity_id: str) -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM comments WHERE entity_type=? AND entity_id=? ORDER BY id",
            (entity_type, entity_id),
        ).fetchall()
    return [dict(r) for r in rows]
