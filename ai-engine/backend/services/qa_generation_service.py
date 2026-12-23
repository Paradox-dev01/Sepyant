import json
from typing import Any

from backend.ai.orchestrator import orchestrator
from backend.ai.schemas import (
    MindMapOutput,
    TestPlanOutput,
    TestScenarioListOutput,
    TestStrategyOutput,
)
from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.services import intake_service, project_service as ps
from backend.utils.json_utils import safe_json_loads


def generate_test_plan(project_id: str, requirement_text: str, requirement_id: str | None = None) -> dict[str, Any]:
    init_db()
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    app_ctx = intake_service.get_latest_app_context(project_id)
    res = orchestrator.run_structured(
        "test_plan",
        TestPlanOutput,
        requirement_text,
        project=project,
        app_context=app_ctx["context_model"] if app_ctx else None,
        requirement_text=requirement_text,
    )
    content = res.data.model_dump()
    with get_conn() as conn:
        pid = next_prefixed_id(conn, "test_plans", "plan")
        conn.execute(
            "INSERT INTO test_plans (id, project_id, requirement_id, content_json) VALUES (?,?,?,?)",
            (pid, project_id, requirement_id, json.dumps(content, ensure_ascii=False)),
        )
    return {"id": pid, "project_id": project_id, "requirement_id": requirement_id, "content": content, "provider": res.provider}


def generate_test_strategy(project_id: str, requirement_text: str, test_plan_id: str | None = None) -> dict[str, Any]:
    init_db()
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    res = orchestrator.run_structured(
        "test_strategy",
        TestStrategyOutput,
        requirement_text,
        project=project,
        requirement_text=requirement_text,
    )
    content = res.data.model_dump()
    with get_conn() as conn:
        sid = next_prefixed_id(conn, "test_strategies", "strat")
        conn.execute(
            "INSERT INTO test_strategies (id, project_id, test_plan_id, strategy_type, content_json) VALUES (?,?,?,?,?)",
            (sid, project_id, test_plan_id, content.get("strategy_type", "risk_based"), json.dumps(content, ensure_ascii=False)),
        )
    return {"id": sid, "project_id": project_id, "content": content, "provider": res.provider}


def generate_test_scenarios(
    project_id: str,
    requirement_text: str,
    test_plan_id: str | None = None,
    requirement_id: str | None = None,
) -> dict[str, Any]:
    init_db()
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    app_ctx = intake_service.get_latest_app_context(project_id)
    res = orchestrator.run_structured(
        "test_scenario",
        TestScenarioListOutput,
        requirement_text,
        project=project,
        app_context=app_ctx["context_model"] if app_ctx else None,
        requirement_text=requirement_text,
    )
    saved = []
    with get_conn() as conn:
        for sc in res.data.scenarios:
            row_id = next_prefixed_id(conn, "test_scenarios", "scn")
            conn.execute(
                """INSERT INTO test_scenarios
                   (id, project_id, test_plan_id, requirement_id, scenario_id, title,
                    module, description, priority, risk_level, techniques_json, recommended_cases)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    row_id,
                    project_id,
                    test_plan_id,
                    requirement_id,
                    sc.scenario_id,
                    sc.title,
                    sc.module,
                    sc.description,
                    sc.priority,
                    sc.risk_level,
                    json.dumps(sc.techniques, ensure_ascii=False),
                    sc.recommended_cases,
                ),
            )
            saved.append({"id": row_id, **sc.model_dump()})
    return {"project_id": project_id, "scenarios": saved, "provider": res.provider}


def generate_mind_map(project_id: str, requirement_text: str) -> dict[str, Any]:
    init_db()
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    res = orchestrator.run_structured(
        "mind_map",
        MindMapOutput,
        requirement_text,
        project=project,
        requirement_text=requirement_text,
    )
    data = res.data.model_dump()
    with get_conn() as conn:
        mid = next_prefixed_id(conn, "mind_maps", "map")
        conn.execute(
            "INSERT INTO mind_maps (id, project_id, structure_json, mermaid_text) VALUES (?,?,?,?)",
            (mid, project_id, json.dumps(data["root"], ensure_ascii=False), data.get("mermaid", "")),
        )
    return {"id": mid, "project_id": project_id, "root": data["root"], "mermaid": data.get("mermaid", ""), "provider": res.provider}


def list_qa_artifacts(project_id: str) -> dict[str, Any]:
    init_db()
    with get_conn() as conn:
        plans = [
            {**dict(r), "content": safe_json_loads(r["content_json"], {})}
            for r in conn.execute("SELECT * FROM test_plans WHERE project_id=? ORDER BY id DESC", (project_id,)).fetchall()
        ]
        strategies = [
            {**dict(r), "content": safe_json_loads(r["content_json"], {})}
            for r in conn.execute("SELECT * FROM test_strategies WHERE project_id=? ORDER BY id DESC", (project_id,)).fetchall()
        ]
        scenarios = [
            {**dict(r), "techniques": safe_json_loads(r["techniques_json"], [])}
            for r in conn.execute("SELECT * FROM test_scenarios WHERE project_id=? ORDER BY id", (project_id,)).fetchall()
        ]
        mind_maps = [
            {**dict(r), "root": safe_json_loads(r["structure_json"], {})}
            for r in conn.execute("SELECT * FROM mind_maps WHERE project_id=? ORDER BY id DESC", (project_id,)).fetchall()
        ]
    return {"plans": plans, "strategies": strategies, "scenarios": scenarios, "mind_maps": mind_maps}
