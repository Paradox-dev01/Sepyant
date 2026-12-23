import json
import math
import os
import re
from collections import Counter, OrderedDict
from typing import Any

from backend.database import executions as exdb
from backend.database.connection import get_conn, init_db
from backend.services import project_service as ps
from backend.utils.json_utils import safe_json_loads


def init_bugs() -> None:
    init_db()


def _tokenize(text: str) -> Counter[str]:
    tokens = re.findall(r"[a-z0-9]+", (text or "").lower())
    return Counter(tokens)


def cosine_similarity(text_a: str, text_b: str) -> float:
    va, vb = _tokenize(text_a), _tokenize(text_b)
    if not va or not vb:
        return 0.0
    dot = sum(va[k] * vb[k] for k in va.keys() & vb.keys())
    na = math.sqrt(sum(v * v for v in va.values()))
    nb = math.sqrt(sum(v * v for v in vb.values()))
    return round(dot / (na * nb), 4) if na and nb else 0.0


def _title(expected: str | None, actual: str | None) -> str:
    if expected == "account locked":
        return "Account is not locked after 5 failed login attempts"
    if expected == "password too long":
        return "Password longer than the 20 character limit is not rejected"
    if expected == "password too short":
        return "Password shorter than the 8 character minimum is not rejected"
    return f'Unexpected response: expected "{expected}", got "{actual}"'


def _rate(expected: str | None, actual: str | None) -> tuple[str, str]:
    if expected == "account locked":
        return "High", "High"
    if (actual or "").lower().startswith("login accepted"):
        return "Medium", "Medium"
    if "security" in (expected or "").lower() or "500" in (actual or ""):
        return "Critical", "High"
    return "Medium", "Medium"


def score_defect_quality(draft: dict[str, Any]) -> dict[str, Any]:
    """AI Defect Quality Checker: scores completeness of bug report (0-100)."""
    score = 0
    missing = []
    if draft.get("title") and len(draft["title"]) >= 12:
        score += 20
    else:
        missing.append("Descriptive title")
    if draft.get("steps") and len(draft["steps"]) >= 2:
        score += 20
    else:
        missing.append("Reproducible steps (>= 2)")
    if draft.get("expected"):
        score += 20
    else:
        missing.append("Expected result")
    if draft.get("actual") is not None and draft.get("actual") != "":
        score += 20
    else:
        missing.append("Actual result")
    if draft.get("evidence"):
        score += 20
    else:
        missing.append("Attached evidence")
    return {"quality_score": score, "missing_fields": missing, "ready": score >= 80}


def detect_duplicate_bug(project_id: str, title: str, description: str, threshold: float = 0.78) -> str | None:
    """Duplicate Defect Detection using cosine similarity against existing project defects."""
    existing = list_bugs(project_id)
    target = f"{title} {description}"
    best_id, best_sim = None, 0.0
    for b in existing:
        sim = cosine_similarity(target, f"{b['title']} {b.get('description', '')}")
        if sim >= threshold and sim > best_sim:
            best_id, best_sim = b["bug_id"], sim
    return best_id


def compare_screenshots(path_a: str, path_b: str) -> dict[str, Any]:
    """Screenshot Intelligence: byte/dimension comparison for visual evidence diffing."""
    if not (os.path.exists(path_a) and os.path.exists(path_b)):
        return {"comparable": False, "reason": "One or both screenshot paths do not exist"}
    a_bytes = open(path_a, "rb").read()
    b_bytes = open(path_b, "rb").read()
    if a_bytes == b_bytes:
        return {"comparable": True, "identical": True, "diff_ratio": 0.0}
    min_len = min(len(a_bytes), len(b_bytes))
    max_len = max(len(a_bytes), len(b_bytes)) or 1
    diffs = sum(1 for i in range(min_len) if a_bytes[i] != b_bytes[i]) + abs(len(a_bytes) - len(b_bytes))
    return {"comparable": True, "identical": False, "diff_ratio": round(diffs / max_len, 4)}


def build_bug_drafts(project_id: str, execution_id: str, run_root: str = "") -> list[dict[str, Any]]:
    fails = [r for r in exdb.get_execution(execution_id) if r["status"] == "FAIL"]
    cases = {c["test_case_id"]: c for c in ps.get_test_cases(project_id)}

    groups: OrderedDict[tuple[Any, Any], list[dict[str, Any]]] = OrderedDict()
    for r in fails:
        groups.setdefault((r["expected"], r["actual"]), []).append(r)

    drafts = []
    for (expected, actual), rows in groups.items():
        tc = cases.get(rows[0]["test_case_id"], {})
        sev, pri = _rate(expected, actual)
        td = tc.get("test_data") or {}
        pw = td.get("password")
        steps = list(tc.get("steps") or ["Execute target flow"])
        if tc.get("expect") and tc["expect"].get("outcome") == "lockout":
            steps = [
                "Open the login page",
                "Submit a registered email with a wrong password 5 times",
                "Submit the registered email with the correct password",
            ]
        data_line = f'Test data: email="{td.get("email", "")}"'
        if isinstance(pw, str):
            data_line += f", password length={len(pw)}"
        steps.append(data_line)
        ids = [r["test_case_id"] for r in rows]
        evidence = [os.path.join(execution_id, "evidence", e) for r in rows for e in r.get("evidence", [])]
        if not evidence:
            evidence = [f"{execution_id}:no_file_evidence_logged"]
        title = _title(expected, actual)
        desc = (
            f'Expected response containing "{expected}", but the application '
            f'responded "{actual}". Failed test cases: {", ".join(ids)}.'
        )
        draft = {
            "execution_id": execution_id,
            "project_id": project_id,
            "module": tc.get("module", "General"),
            "title": title,
            "severity": sev,
            "priority": pri,
            "description": desc,
            "steps": steps,
            "expected": expected,
            "actual": actual,
            "environment": {"platform": (ps.get_project(project_id) or {}).get("platform", "playwright")},
            "test_cases": ids,
            "evidence": evidence,
        }
        draft["quality_score"] = score_defect_quality(draft)["quality_score"]
        draft["duplicate_of"] = detect_duplicate_bug(project_id, title, desc)
        drafts.append(draft)
    return drafts


def save_bugs(drafts: list[dict[str, Any]]) -> list[str]:
    init_db()
    saved = []
    with get_conn() as conn:
        for d in drafts:
            conn.execute(
                "DELETE FROM bugs WHERE project_id=? AND execution_id=? AND expected IS ? AND actual IS ?",
                (d["project_id"], d["execution_id"], d["expected"], d["actual"]),
            )
            row = conn.execute(
                "SELECT COALESCE(MAX(CAST(SUBSTR(bug_id, 5) AS INTEGER)), 0) FROM bugs WHERE bug_id LIKE 'BUG_%'"
            ).fetchone()
            n = (row[0] or 0) + 1
            bug_id = f"BUG_{n:03d}"
            conn.execute(
                """INSERT INTO bugs (bug_id, project_id, execution_id, module, title, severity, priority,
                   description, steps_json, expected, actual, environment_json, test_cases_json,
                   evidence_json, duplicate_of, quality_score)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    bug_id,
                    d["project_id"],
                    d["execution_id"],
                    d.get("module", "General"),
                    d["title"],
                    d["severity"],
                    d["priority"],
                    d.get("description", ""),
                    json.dumps(d["steps"], ensure_ascii=False),
                    d.get("expected"),
                    d.get("actual"),
                    json.dumps(d.get("environment", {}), ensure_ascii=False),
                    json.dumps(d["test_cases"], ensure_ascii=False),
                    json.dumps(d["evidence"], ensure_ascii=False),
                    d.get("duplicate_of"),
                    int(d.get("quality_score", 80)),
                ),
            )
            saved.append(bug_id)
    return saved


def list_bugs(project_id: str) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM bugs WHERE project_id=? ORDER BY id", (project_id,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        for k in ("steps", "test_cases", "evidence"):
            d[k] = safe_json_loads(d.pop(k + "_json", "[]"), [])
        d["environment"] = safe_json_loads(d.pop("environment_json", "{}"), {})
        sc = d.pop("suggested_checks_json", None)
        d["suggested_checks"] = safe_json_loads(sc, [])
        out.append(d)
    return out


def set_analysis(bug_id: str, possible_cause: str, checks: list[str]) -> None:
    with get_conn() as conn:
        conn.execute(
            "UPDATE bugs SET possible_cause=?, suggested_checks_json=? WHERE bug_id=?",
            (possible_cause, json.dumps(checks, ensure_ascii=False), bug_id),
        )


def mutate_test_case(tc: dict[str, Any]) -> list[dict[str, Any]]:
    """AI Test Case Mutation: create edge-case & security variants from an existing test case."""
    td = dict(tc.get("test_data") or {})
    mutations = []
    variants = [
        ("whitespace_padding", {k: f"  {v}  " if isinstance(v, str) else v for k, v in td.items()}, "Whitespace-padded inputs"),
        ("unicode_homoglyph", {k: (v + "é" if isinstance(v, str) and v else v) for k, v in td.items()}, "Unicode characters in input"),
        ("sqli_probe", {k: ("' OR '1'='1' --" if "email" in k or "user" in k or "input" in k else v) for k, v in td.items()}, "SQL injection variant"),
    ]
    for idx, (tag, new_td, desc) in enumerate(variants, start=1):
        mutations.append({
            **tc,
            "test_case_id": f"{tc['test_case_id']}_MUT_{idx}",
            "title": f"{tc['title']} [{desc}]",
            "type": "security" if "sqli" in tag else "negative",
            "technique": "Test Case Mutation",
            "test_data": new_td,
            "expected_result": "Application safely rejects or normalizes mutated input without server error",
            "expect": {"outcome": "failure", "contains": None},
            "expect_source": "declared",
            "grounding_tag": "derived",
            "needs_verification": True,
        })
    return mutations
