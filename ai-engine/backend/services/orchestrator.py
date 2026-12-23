import re
from typing import Any

from backend.ai.classifier import classify_task
from backend.services import (
    chat_service,
    intelligence_service,
    project_service as ps,
    qa_generation_service,
    requirement_service,
    review_service,
    test_data_service,
)
from backend.services.test_case_service import generate_all_cases


def detect_intent(message: str) -> str:
    return classify_task(message)


def _extract_requirement(message: str) -> str:
    m = re.search(r"requirement\s*:\s*(.+)", message, re.IGNORECASE | re.DOTALL)
    return m.group(1).strip() if m else message.strip()


def _summary(cases: list[dict[str, Any]]) -> tuple[dict[str, int], dict[str, int]]:
    by_type: dict[str, int] = {}
    by_src: dict[str, int] = {}
    for c in cases:
        by_type[c["type"]] = by_type.get(c["type"], 0) + 1
        by_src[c.get("source", "ai")] = by_src.get(c.get("source", "ai"), 0) + 1
    return by_type, by_src


def handle(project_id: str, message: str) -> dict[str, Any]:
    """Unified Copilot & Module Orchestrator dispatching across all Sepyant modules."""
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    if project["status"] != "active":
        raise PermissionError("Project is archived.")

    intent = detect_intent(message)
    req_text = _extract_requirement(message)
    data: Any = None

    if intent == "generate_test_cases":
        cases = generate_all_cases(req_text, platform=project["platform"], project_id=project_id)
        ps.save_test_cases(project_id, cases)
        by_type, by_src = _summary(cases)
        reply = f"Generated and saved {len(cases)} test cases for '{project['platform']}'. By type: {by_type}. By source: {by_src}."
        data = cases
    elif intent == "list_test_cases":
        cases = ps.get_test_cases(project_id)
        if cases:
            lines = [f'{c["test_case_id"]} | {c["type"]:10} | {c["title"]}' for c in cases]
            reply = f"{len(cases)} test cases:\n" + "\n".join(lines)
        else:
            reply = "No test cases saved for this project yet."
        data = cases
    elif intent == "requirement_analysis":
        data = requirement_service.analyze_requirement(project_id, req_text)
        a = data["analysis"]
        reply = f"Analyzed requirement ({data['requirement_id']}): {len(a['actors'])} actors, {len(a['business_rules'])} business rules, {len(a['ambiguities'])} ambiguities, {len(a['risk_areas'])} risk areas."
    elif intent == "test_plan":
        data = qa_generation_service.generate_test_plan(project_id, req_text)
        reply = f"Generated Test Plan ({data['id']}): {data['content'].get('title')} (recommended cases: {data['content'].get('recommended_case_count')})."
    elif intent == "test_strategy":
        data = qa_generation_service.generate_test_strategy(project_id, req_text)
        reply = f"Generated Test Strategy ({data['id']}): {data['content'].get('strategy_type')}."
    elif intent == "test_scenario":
        data = qa_generation_service.generate_test_scenarios(project_id, req_text)
        reply = f"Generated {len(data['scenarios'])} test scenarios."
    elif intent == "mind_map":
        data = qa_generation_service.generate_mind_map(project_id, req_text)
        reply = f"Generated QA Mind Map ({data['id']})."
    elif intent == "test_data_generation":
        data = test_data_service.generate_test_data(project_id)
        reply = f"Generated {data['count']} synthetic + edge-case test data records ({data['id']})."
    elif intent == "ai_review":
        data = review_service.review_project_cases(project_id)
        reply = f"AI Review Quality Score: {data['overall_quality_score']}/100. Weak assertions: {len(data['weak_assertions'])}, Duplicates: {len(data['duplicates'])}."
    elif intent == "traceability":
        data = intelligence_service.build_traceability_matrix(project_id)
        reply = f"Traceability Matrix built: {data['total_cases']} cases, Execution Coverage {data['execution_coverage']}%."
    elif intent == "regression_planning":
        data = intelligence_service.compute_risk_and_regression(project_id)
        reply = f"Regression Planner: {len(data['recommended_regression_case_ids'])} recommended cases across {len(data['risk_classifications'])} modules."
    elif intent == "release_readiness":
        data = intelligence_service.evaluate_release_readiness(project_id)
        reply = f"Release Readiness: {data['verdict']} (Score: {data['readiness_score']}/100)."
    else:
        reply = chat_service.chat(project_id, message)
        return {"intent": "chat", "reply": reply, "data": None}

    ps.add_message(project_id, "user", message)
    ps.add_message(project_id, "assistant", reply)
    return {"intent": intent, "reply": reply, "data": data}
