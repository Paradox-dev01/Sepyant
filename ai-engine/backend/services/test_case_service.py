import json
import os
from typing import Any

from backend.ai.orchestrator import orchestrator
from backend.ai.schemas import TestCaseListOutput
from backend.services import intake_service, project_service as ps
from backend.services.template_cases import boundary_cases_password, email_cases
from backend.testing_engines.playwright.adapter import expected_message
from backend.utils.expect_utils import attach_expect, check_strength
from backend.utils.json_utils import slugify
from backend.utils.test_data_builder import parse_range

DEFAULT_TECHNIQUES = [
    "Functional",
    "Negative",
    "Boundary Value Analysis",
    "Equivalence Partitioning",
    "Decision Table",
    "State Transition",
    "Pairwise",
    "Error Guessing",
    "Security",
    "Accessibility",
]


def recommend_test_case_count(requirement: str, app_context: dict[str, Any] | None = None) -> dict[str, Any]:
    """AI Recommended Test Case Count based on requirement rules and discovered UI surface."""
    clauses = [c.strip() for c in requirement.replace("\n", ".").split(".") if len(c.strip()) > 8]
    form_fields = len((app_context or {}).get("inputs", []))
    base = max(6, len(clauses) * 2 + form_fields * 2)
    return {
        "recommended_count": min(40, base),
        "rationale": f"Based on {len(clauses)} requirement clauses and {form_fields} observed input controls.",
    }


def validate_test_case_quality(cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Test Case Quality Validator + Hallucination Prevention tags."""
    validated = []
    for tc in cases:
        item = dict(tc)
        if not item.get("steps"):
            item["steps"] = ["Open application", "Execute action", "Verify expected result"]
            item["needs_verification"] = True
        if not item.get("test_data"):
            item["test_data"] = {"note": "provide environment test fixture"}
            item["needs_verification"] = True
        if item.get("grounding_tag") not in {"observed", "derived", "assumed"}:
            item["grounding_tag"] = "derived"
        if item.get("grounding_tag") == "assumed":
            item["needs_verification"] = True
        item["quality_strength"] = check_strength(item)
        validated.append(item)
    return validated


def _dedupe(cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen, out = set(), []
    for tc in cases:
        key = str(tc.get("title", "")).strip().lower()
        if key and key not in seen:
            seen.add(key)
            out.append(tc)
    return out


def _renumber(cases: list[dict[str, Any]], prefix: str = "TC") -> list[dict[str, Any]]:
    for i, tc in enumerate(cases, start=1):
        tc["test_case_id"] = f"{prefix}_{i:03d}"
    return cases


def generate_ai_cases(
    requirement: str,
    platform: str = "playwright",
    count: int = 8,
    techniques: list[str] | None = None,
    project: dict[str, Any] | None = None,
    app_context: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    tech_str = ", ".join(techniques or DEFAULT_TECHNIQUES[:6])
    res = orchestrator.run_structured(
        "generate_test_cases",
        TestCaseListOutput,
        requirement,
        project=project,
        app_context=app_context,
        requirement_text=requirement,
        extra_vars={"count": count, "techniques": tech_str},
    )
    out = []
    for item in res.data.test_cases:
        d = item.model_dump()
        d["source"] = "ai"
        out.append(d)
    return _dedupe(out)


def generate_all_cases(
    requirement: str,
    platform: str = "playwright",
    ai_count: int = 8,
    save_to: str | None = None,
    project_id: str | None = None,
    techniques: list[str] | None = None,
    prefix: str | None = None,
) -> list[dict[str, Any]]:
    """Template (when login/password bounds detected) + AI test cases with expect + quality validation."""
    project = ps.get_project(project_id) if project_id else None
    app_ctx_rec = intake_service.get_latest_app_context(project_id) if project_id else None
    app_ctx = app_ctx_rec["context_model"] if app_ctx_rec else None

    lower = requirement.lower()
    is_login = "email" in lower and "password" in lower
    template: list[dict[str, Any]] = []
    if is_login:
        min_len, max_len = parse_range(requirement)
        template = boundary_cases_password(min_len, max_len) + email_cases()

    ai_cases = generate_ai_cases(
        requirement,
        platform=project["platform"] if project else platform,
        count=ai_count,
        techniques=techniques,
        project=project,
        app_context=app_ctx,
    )

    eff_prefix = prefix or ("TC_LOGIN" if is_login else f"TC_{slugify(requirement[:24], 10)}")
    combined = _dedupe(template + ai_cases)
    combined = _renumber(combined, prefix=eff_prefix)
    combined = attach_expect(combined, expected_message)
    combined = validate_test_case_quality(combined)

    if save_to:
        os.makedirs(os.path.dirname(save_to), exist_ok=True)
        with open(save_to, "w", encoding="utf-8") as f:
            json.dump(combined, f, indent=2, ensure_ascii=False)
    return combined
