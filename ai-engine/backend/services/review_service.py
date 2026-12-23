import json
from typing import Any

from backend.ai.orchestrator import orchestrator
from backend.ai.schemas import AiReviewOutput
from backend.services import project_service as ps


def review_project_cases(project_id: str) -> dict[str, Any]:
    """Module 11: Review test cases for duplicates, coverage gaps, weak assertions & naming."""
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    cases = ps.get_test_cases(project_id)
    if not cases:
        return {
            "overall_quality_score": 0,
            "duplicates": [],
            "coverage_gaps": ["No test cases exist in this project yet."],
            "weak_assertions": [],
            "naming_improvements": [],
            "missing_scenarios": [],
        }

    compact = [
        {
            "test_case_id": c["test_case_id"],
            "title": c["title"],
            "type": c["type"],
            "expected_result": c["expected_result"],
            "expect": c.get("expect"),
        }
        for c in cases
    ]
    res = orchestrator.run_structured(
        "ai_review",
        AiReviewOutput,
        json.dumps(compact, ensure_ascii=False),
        project=project,
    )
    return {**res.data.model_dump(), "provider": res.provider}
