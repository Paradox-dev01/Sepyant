import json
from typing import Any

from backend.ai.orchestrator import orchestrator
from backend.ai.schemas import RequirementAnalysisOutput
from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.services import intake_service, project_service as ps
from backend.utils.json_utils import safe_json_loads


def analyze_requirement(
    project_id: str,
    requirement_text: str,
    *,
    title: str = "Requirement",
    source_type: str = "text",
    requirement_id: str | None = None,
) -> dict[str, Any]:
    """Module 5: Extract actors, business rules, validation rules, dependencies, ambiguities, missing AC & risks."""
    init_db()
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")

    if requirement_id:
        with get_conn() as conn:
            req_row = conn.execute("SELECT * FROM requirements WHERE id=?", (requirement_id,)).fetchone()
        if not req_row:
            raise ValueError(f"Unknown requirement {requirement_id}")
        req_dict = dict(req_row)
    else:
        req_dict = intake_service.ingest_requirement(project_id, requirement_text, source_type=source_type, title=title)
        requirement_id = req_dict["id"]

    app_ctx = intake_service.get_latest_app_context(project_id)
    res = orchestrator.run_structured(
        "requirement_analysis",
        RequirementAnalysisOutput,
        req_dict["parsed_content"] or requirement_text,
        project=project,
        app_context=app_ctx["context_model"] if app_ctx else None,
        requirement_text=req_dict["parsed_content"] or requirement_text,
    )
    analysis: RequirementAnalysisOutput = res.data
    analysis_dict = analysis.model_dump()

    with get_conn() as conn:
        conn.execute(
            "UPDATE requirements SET analysis_json=? WHERE id=?",
            (json.dumps(analysis_dict, ensure_ascii=False), requirement_id),
        )
        conn.execute("DELETE FROM user_stories WHERE requirement_id=?", (requirement_id,))
        conn.execute("DELETE FROM acceptance_criteria WHERE requirement_id=?", (requirement_id,))
        for us in analysis.user_stories:
            uid = next_prefixed_id(conn, "user_stories", "us")
            conn.execute(
                "INSERT INTO user_stories (id, requirement_id, as_a, i_want, so_that) VALUES (?,?,?,?,?)",
                (uid, requirement_id, us.as_a, us.i_want, us.so_that),
            )
        for ac in analysis.acceptance_criteria:
            acid = next_prefixed_id(conn, "acceptance_criteria", "ac")
            conn.execute(
                "INSERT INTO acceptance_criteria (id, requirement_id, given_clause, when_clause, then_clause) VALUES (?,?,?,?,?)",
                (acid, requirement_id, ac.given, ac.when, ac.then),
            )

    return {
        "requirement_id": requirement_id,
        "title": req_dict["title"],
        "analysis": analysis_dict,
        "ai_meta": {
            "provider": res.provider,
            "model": res.model,
            "tokens": res.total_tokens,
            "fallback_used": res.fallback_used,
        },
    }


def list_requirements(project_id: str) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM requirements WHERE project_id=? ORDER BY created_at DESC, id DESC",
            (project_id,),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["analysis"] = safe_json_loads(d.pop("analysis_json", "{}"), {})
        out.append(d)
    return out
