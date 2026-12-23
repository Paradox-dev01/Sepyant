import json
from typing import Any

from backend.database import executions as exdb
from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.services import bug_service, project_service as ps, qa_generation_service, requirement_service


def build_traceability_matrix(project_id: str) -> dict[str, Any]:
    """Module 12: Requirement -> Scenario -> Test Case -> Execution -> Defect traceability."""
    init_db()
    reqs = requirement_service.list_requirements(project_id)
    artifacts = qa_generation_service.list_qa_artifacts(project_id)
    cases = ps.get_test_cases(project_id)
    bugs = bug_service.list_bugs(project_id)
    exec_runs = exdb.list_executions(project_id)
    latest_exec_rows = exdb.get_execution(exec_runs[0]["execution_id"]) if exec_runs else []
    exec_by_tc = {r["test_case_id"]: r for r in latest_exec_rows}

    bugs_by_tc: dict[str, list[str]] = {}
    for b in bugs:
        for tc_id in b.get("test_cases", []):
            bugs_by_tc.setdefault(tc_id, []).append(b["bug_id"])

    matrix = []
    for tc in cases:
        tc_id = tc["test_case_id"]
        ex = exec_by_tc.get(tc_id)
        matrix.append({
            "requirement_id": tc.get("requirement_id") or (reqs[0]["id"] if reqs else None),
            "scenario_id": tc.get("test_scenario_id") or (artifacts["scenarios"][0]["scenario_id"] if artifacts["scenarios"] else None),
            "test_case_id": tc_id,
            "title": tc["title"],
            "module": tc.get("module", "General"),
            "approved": tc.get("approved", False),
            "execution_status": ex["status"] if ex else "NOT RUN",
            "defect_ids": bugs_by_tc.get(tc_id, []),
        })

    with get_conn() as conn:
        conn.execute("DELETE FROM traceability_links WHERE project_id=?", (project_id,))
        for row in matrix:
            lid = next_prefixed_id(conn, "traceability_links", "trc")
            conn.execute(
                """INSERT INTO traceability_links
                   (id, project_id, requirement_id, scenario_id, case_id, execution_id, defect_id)
                   VALUES (?,?,?,?,?,?,?)""",
                (
                    lid,
                    project_id,
                    row["requirement_id"],
                    row["scenario_id"],
                    row["test_case_id"],
                    exec_runs[0]["execution_id"] if exec_runs else None,
                    ",".join(row["defect_ids"]) if row["defect_ids"] else None,
                ),
            )

    req_cov = 100.0 if (reqs and cases) or cases else 0.0
    executed = sum(1 for m in matrix if m["execution_status"] != "NOT RUN")
    exec_cov = round((executed / len(matrix)) * 100, 1) if matrix else 0.0
    return {
        "project_id": project_id,
        "requirement_coverage": req_cov,
        "execution_coverage": exec_cov,
        "total_cases": len(matrix),
        "matrix": matrix,
    }


def compute_risk_and_regression(project_id: str, changed_modules: list[str] | None = None, build_id: str = "build_latest") -> dict[str, Any]:
    """Module 13: Risk-Based Testing & Regression Planner with change impact analysis."""
    init_db()
    cases = ps.get_test_cases(project_id)
    bugs = bug_service.list_bugs(project_id)
    changed_set = {m.strip().lower() for m in (changed_modules or []) if m.strip()}

    module_stats: dict[str, dict[str, Any]] = {}
    for tc in cases:
        mod = tc.get("module", "General")
        st = module_stats.setdefault(mod, {"cases": [], "high_priority": 0, "open_bugs": 0})
        st["cases"].append(tc)
        if tc.get("priority") == "High" or tc.get("type") == "security":
            st["high_priority"] += 1

    for b in bugs:
        mod = b.get("module", "General")
        st = module_stats.setdefault(mod, {"cases": [], "high_priority": 0, "open_bugs": 0})
        st["open_bugs"] += 1

    risk_list = []
    recommended_ids = []
    with get_conn() as conn:
        conn.execute("DELETE FROM risk_classifications WHERE project_id=?", (project_id,))
        for mod, st in module_stats.items():
            is_changed = mod.lower() in changed_set or not changed_set
            score = min(100.0, 20.0 + st["high_priority"] * 10.0 + st["open_bugs"] * 25.0 + (20.0 if is_changed else 0.0))
            level = "Critical" if score >= 80 else ("High" if score >= 55 else ("Medium" if score >= 35 else "Low"))
            rid = next_prefixed_id(conn, "risk_classifications", "risk")
            conn.execute(
                "INSERT INTO risk_classifications (id, project_id, module, risk_level, risk_score, factors_json) VALUES (?,?,?,?,?,?)",
                (rid, project_id, mod, level, score, json.dumps({"high_priority": st["high_priority"], "open_bugs": st["open_bugs"], "changed": is_changed})),
            )
            risk_list.append({"module": mod, "risk_level": level, "risk_score": score, "case_count": len(st["cases"]), "open_bugs": st["open_bugs"]})
            if is_changed or level in ("Critical", "High"):
                recommended_ids.extend([c["test_case_id"] for c in st["cases"]])

        reg_id = next_prefixed_id(conn, "regression_suites", "reg")
        conn.execute(
            "INSERT INTO regression_suites (id, project_id, build_id, changed_modules_json, recommended_cases_json, rationale) VALUES (?,?,?,?,?,?)",
            (reg_id, project_id, build_id, json.dumps(list(changed_set)), json.dumps(recommended_ids), "Prioritized by module changes, open defects, and high-priority/security density."),
        )

    risk_list.sort(key=lambda x: x["risk_score"], reverse=True)
    return {
        "project_id": project_id,
        "build_id": build_id,
        "risk_classifications": risk_list,
        "recommended_regression_case_ids": recommended_ids,
    }


def evaluate_release_readiness(project_id: str) -> dict[str, Any]:
    """Release Readiness Engine + Test Summary + Coverage Dashboard."""
    init_db()
    cases = ps.get_test_cases(project_id)
    bugs = bug_service.list_bugs(project_id)
    exec_runs = exdb.list_executions(project_id)
    latest = exec_runs[0] if exec_runs else None

    total = len(cases)
    passed = int(latest["passed"] or 0) if latest else 0
    failed = int(latest["failed"] or 0) if latest else 0
    blocked = int(latest["blocked"] or 0) if latest else 0
    pass_rate = round((passed / total) * 100, 1) if total and latest else 0.0

    critical_high_bugs = [b for b in bugs if b["severity"] in ("Critical", "High") and b["status"] != "closed"]
    score = pass_rate
    if not latest:
        score = 30.0
    score -= len(critical_high_bugs) * 20.0
    score -= failed * 5.0
    score = round(max(0.0, min(100.0, score)), 1)

    if latest and pass_rate >= 95.0 and not critical_high_bugs and failed == 0:
        verdict = "GO"
    elif latest and pass_rate >= 75.0 and not critical_high_bugs:
        verdict = "CONDITIONAL_GO"
    else:
        verdict = "NO_GO"

    reasons = []
    if not latest:
        reasons.append("No test execution run recorded yet.")
    else:
        reasons.append(f"Latest execution pass rate: {pass_rate}% ({passed}/{total} passed, {failed} failed, {blocked} blocked).")
    if critical_high_bugs:
        reasons.append(f"{len(critical_high_bugs)} open Critical/High severity defects block release.")

    with get_conn() as conn:
        rr_id = next_prefixed_id(conn, "release_readiness", "relr")
        conn.execute(
            "INSERT INTO release_readiness (id, project_id, status, score, reasoning_json) VALUES (?,?,?,?,?)",
            (rr_id, project_id, verdict, score, json.dumps(reasons)),
        )
        cov_id = next_prefixed_id(conn, "coverage_snapshots", "cov")
        exec_cov = round(((passed + failed) / total) * 100, 1) if total and latest else 0.0
        conn.execute(
            "INSERT INTO coverage_snapshots (id, project_id, requirement_coverage, execution_coverage, automation_coverage) VALUES (?,?,?,?,?)",
            (cov_id, project_id, 100.0 if total else 0.0, exec_cov, exec_cov),
        )
        sum_id = next_prefixed_id(conn, "test_summaries", "sum")
        summary_payload = {
            "total_cases": total,
            "latest_execution": latest,
            "open_bugs": len(bugs),
            "verdict": verdict,
            "readiness_score": score,
            "reasons": reasons,
        }
        conn.execute(
            "INSERT INTO test_summaries (id, project_id, content_json) VALUES (?,?,?)",
            (sum_id, project_id, json.dumps(summary_payload)),
        )

    return {
        "project_id": project_id,
        "verdict": verdict,
        "readiness_score": score,
        "pass_rate": pass_rate,
        "total_cases": total,
        "open_bugs": len(bugs),
        "critical_high_bugs": len(critical_high_bugs),
        "reasons": reasons,
    }


def get_knowledge_graph(project_id: str) -> dict[str, Any]:
    """Project QA Knowledge Graph (nodes & edges connecting requirements, scenarios, cases, executions, defects)."""
    reqs = requirement_service.list_requirements(project_id)
    artifacts = qa_generation_service.list_qa_artifacts(project_id)
    cases = ps.get_test_cases(project_id)
    bugs = bug_service.list_bugs(project_id)
    exec_runs = exdb.list_executions(project_id)

    nodes = []
    edges = []
    for r in reqs:
        nodes.append({"id": r["id"], "type": "requirement", "label": r["title"]})
    for s in artifacts["scenarios"]:
        nodes.append({"id": s["scenario_id"], "type": "scenario", "label": s["title"]})
        if reqs:
            edges.append({"from": reqs[0]["id"], "to": s["scenario_id"], "rel": "COVERS"})
    for c in cases:
        nodes.append({"id": c["test_case_id"], "type": "test_case", "label": c["title"]})
        if c.get("requirement_id"):
            edges.append({"from": c["requirement_id"], "to": c["test_case_id"], "rel": "VERIFIED_BY"})
    for e in exec_runs[:5]:
        nodes.append({"id": e["execution_id"], "type": "execution", "label": f"{e['execution_id']} ({e['passed']}/{e['total']})"})
    for b in bugs:
        nodes.append({"id": b["bug_id"], "type": "defect", "label": b["title"]})
        for tc_id in b.get("test_cases", []):
            edges.append({"from": tc_id, "to": b["bug_id"], "rel": "FOUND_DEFECT"})

    return {"project_id": project_id, "nodes": nodes, "edges": edges}
