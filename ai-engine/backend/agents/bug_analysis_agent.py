from typing import Any

from backend.ai.orchestrator import orchestrator
from backend.ai.schemas import BugRcaOutput
from backend.services import bug_service as bs, project_service as ps


def analyze_bug(bug: dict[str, Any], project: dict[str, Any] | None = None) -> tuple[str | None, list[str], dict[str, Any]]:
    evidence_summary = (
        f'Title: {bug["title"]}\n'
        f'Steps: {"; ".join(bug.get("steps", []))}\n'
        f'Expected: "{bug.get("expected")}"\n'
        f'Actual: "{bug.get("actual")}"\n'
        f'Failed test cases: {", ".join(bug.get("test_cases", []))}'
    )
    res = orchestrator.run_structured("bug_rca", BugRcaOutput, evidence_summary, project=project)
    rca: BugRcaOutput = res.data
    return rca.possible_cause, rca.suggested_checks[:3], {
        "affected_layer": rca.affected_layer,
        "confidence": rca.confidence,
        "provider": res.provider,
        "model": res.model,
    }


def analyze_project_bugs(project_id: str) -> int:
    project = ps.get_project(project_id)
    done = 0
    for bug in bs.list_bugs(project_id):
        cause, checks, _meta = analyze_bug(bug, project=project)
        if cause:
            bs.set_analysis(bug["bug_id"], cause, checks)
            done += 1
    return done
