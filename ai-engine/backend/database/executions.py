import json
from typing import Any

from backend.database.connection import get_conn, init_db
from backend.utils.json_utils import safe_json_loads


def init_executions() -> None:
    init_db()


def save_execution(
    project_id: str,
    execution_id: str,
    results: list[dict[str, Any]],
    mode: str = "ai_execute",
) -> int:
    init_db()
    with get_conn() as conn:
        for r in results:
            conn.execute(
                """INSERT INTO test_executions
                   (execution_id, project_id, test_case_id, title, mode, status,
                    confidence_score, duration, expected, actual, error, note,
                    check_strength, signals_json, evidence_json)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    execution_id,
                    project_id,
                    r["test_case_id"],
                    r.get("title", ""),
                    r.get("mode", mode),
                    r["status"],
                    float(r.get("confidence_score", 1.0)),
                    r.get("duration", 0.0),
                    r.get("expected"),
                    r.get("actual"),
                    r.get("error"),
                    r.get("note"),
                    r.get("check_strength"),
                    json.dumps(r.get("signals", {}), ensure_ascii=False),
                    json.dumps(r.get("evidence", []), ensure_ascii=False),
                ),
            )
            for idx, step in enumerate(r.get("steps_trace", []), start=1):
                conn.execute(
                    """INSERT INTO execution_steps
                       (execution_id, test_case_id, step_number, action, target_element, observed_state, screenshot_url)
                       VALUES (?,?,?,?,?,?,?)""",
                    (
                        execution_id,
                        r["test_case_id"],
                        idx,
                        step.get("action", ""),
                        step.get("target_element", ""),
                        step.get("observed_state", ""),
                        step.get("screenshot_url", ""),
                    ),
                )
            for ev in r.get("evidence", []):
                ev_id = f"EV_{execution_id}_{r['test_case_id']}_{ev}"
                conn.execute(
                    "INSERT OR IGNORE INTO evidence (id, execution_id, test_case_id, type, url_or_data) VALUES (?,?,?,?,?)",
                    (ev_id, execution_id, r["test_case_id"], "screenshot", str(ev)),
                )
    return len(results)


def get_execution(execution_id: str) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM test_executions WHERE execution_id=? ORDER BY id",
            (execution_id,),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["evidence"] = safe_json_loads(d.pop("evidence_json", "[]"), [])
        d["signals"] = safe_json_loads(d.pop("signals_json", "{}"), {})
        out.append(d)
    return out


def list_executions(project_id: str) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute(
            """SELECT execution_id,
                      MIN(created_at) AS started,
                      MAX(mode) AS mode,
                      AVG(confidence_score) AS avg_confidence,
                      SUM(status='PASS') AS passed,
                      SUM(status='FAIL') AS failed,
                      SUM(status='BLOCKED') AS blocked,
                      SUM(status='INCONCLUSIVE') AS inconclusive,
                      SUM(status='NOT RUN') AS not_run,
                      COUNT(*) AS total
               FROM test_executions
               WHERE project_id=?
               GROUP BY execution_id
               ORDER BY MIN(id) DESC""",
            (project_id,),
        ).fetchall()
    return [dict(r) for r in rows]
