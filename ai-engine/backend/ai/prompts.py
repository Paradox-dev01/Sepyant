import json
from typing import Any

SQA_SYSTEM_PROMPT = """You are Sepyant AI (TestPilot), a senior Software Quality Assurance architect and execution intelligence assistant.

Non-negotiable QA Rules:
1. Grounding & Hallucination Prevention:
   - Tag every generated assertion or requirement claim with grounding_tag: "observed" (directly seen in DOM/URL/spec/input), "derived" (logically inferred from input), or "assumed" (needs user verification).
   - NEVER claim a test passed or failed unless real execution evidence is provided.
   - NEVER present a guess as a confirmed bug. Label root-cause hypotheses as "possible cause".
   - NEVER fabricate passwords or secrets into execution steps; reference credential vault placeholders when auth is needed.
2. Platform Fidelity:
   - Respect the project's testing platform: {platform}.
3. Output Fidelity:
   - When JSON is requested, return ONLY valid JSON matching the exact schema. No markdown fences or prose.
   - Be concise, actionable, and free of filler."""


def build_system_prompt(platform: str = "playwright", extra_rules: str = "") -> str:
    base = SQA_SYSTEM_PROMPT.format(platform=platform)
    if extra_rules:
        return base + "\n\nAdditional Context Rules:\n" + extra_rules.strip()
    return base


def build_context_block(
    project: dict[str, Any] | None = None,
    requirement: str | None = None,
    app_context: dict[str, Any] | None = None,
) -> str:
    sections: list[str] = []
    if project:
        sections.append(
            f"Project: {project.get('name', 'Unnamed')} (platform={project.get('platform', 'playwright')})\n"
            f"Description: {project.get('description', '')}"
        )
    if app_context:
        compact = json.dumps(app_context, ensure_ascii=False)[:3500]
        sections.append(f"Application Understanding Context:\n{compact}")
    if requirement:
        sections.append(f"Requirement / Specification:\n{requirement[:5000]}")
    return "\n\n".join(sections)


TASK_TEMPLATES: dict[str, str] = {
    "test_plan_generation": """Generate a complete QA Test Plan with scenarios and manual test cases.
Return ONLY a valid JSON object matching this exact schema:
- "overview": string
- "scope": string
- "out_of_scope": string
- "testing_approach": string
- "recommended_case_count": integer
- "recommendation_reason": string
- "scenarios": array of objects, each with:
  - "title": string
  - "description": string
  - "priority": "low"|"medium"|"high"|"critical"
  - "test_cases": array of objects, each with:
    - "title": string
    - "preconditions": string
    - "steps": string[]
    - "test_data": string
    - "expected_result": string
    - "priority": "low"|"medium"|"high"|"critical"
    - "severity": "low"|"medium"|"high"|"critical"
    - "test_type": string (e.g. "functional", "negative", "boundary", "security")
    - "needs_verification": boolean
""",
    "requirement_analysis": """Analyze the requirement/specification and extract structured testable elements.
Return ONLY a valid JSON object with keys:
- "actors": string[]
- "business_rules": string[]
- "validation_rules": string[]
- "dependencies": string[]
- "ambiguities": string[]
- "missing_acceptance_criteria": string[]
- "risk_areas": string[]
- "user_stories": [{{"as_a": str, "i_want": str, "so_that": str}}]
- "acceptance_criteria": [{{"given": str, "when": str, "then": str}}]
- "grounding_tag": "derived"
""",
    "test_plan": """Generate a comprehensive QA Test Plan for the project and requirement context.
Return ONLY a valid JSON object with keys:
- "title": string
- "objective": string
- "scope_in": string[]
- "scope_out": string[]
- "test_types": string[]
- "entry_criteria": string[]
- "exit_criteria": string[]
- "environments": string[]
- "risks_mitigations": [{{"risk": str, "mitigation": str}}]
- "recommended_case_count": integer (realistic total based on complexity)
- "grounding_tag": "derived"
""",
    "test_strategy": """Generate a QA Test Strategy tailored to the project platform and risks.
Return ONLY a valid JSON object with keys:
- "strategy_type": string
- "test_pyramid": {{"unit": str, "api": str, "e2e": str}}
- "design_techniques": string[]
- "automation_approach": string
- "defect_triage_policy": string
- "quality_gates": string[]
- "grounding_tag": "derived"
""",
    "test_scenario": """Generate distinct high-value Test Scenarios covering positive, negative, boundary, and risk flows.
Return ONLY a valid JSON object with key "scenarios" containing a non-empty array of objects:
- "scenario_id": string like "SCN_001"
- "title": string
- "module": string
- "description": string
- "priority": "High" | "Medium" | "Low"
- "risk_level": "Critical" | "High" | "Medium" | "Low"
- "techniques": string[]
- "recommended_cases": integer
- "grounding_tag": "derived"
""",
    "generate_test_cases": """Generate {count} high-quality test cases using techniques: {techniques}.
Return ONLY a valid JSON object with key "test_cases" containing an array of objects:
- "test_case_id": string like "TC_001"
- "title": string
- "module": string
- "type": "positive"|"negative"|"boundary"|"equivalence"|"decision_table"|"state_transition"|"pairwise"|"error_guessing"|"functional"|"security"|"accessibility"|"cross_browser"|"mobile"|"api"
- "technique": string
- "priority": "High" | "Medium" | "Low"
- "severity": "Critical" | "High" | "Medium" | "Low"
- "precondition": string
- "steps": string[]
- "test_data": object (never empty)
- "expected_result": string
- "expect": {{"outcome": "success"|"failure"|"lockout"|"redirect"|"status"|"element_visible", "contains": string|null}}
- "grounding_tag": "observed"|"derived"|"assumed"
- "needs_verification": boolean
""",
    "bug_rca": """Investigate the failed test execution evidence below. Use ONLY the observed evidence.
Return ONLY a valid JSON object:
- "possible_cause": string (1-2 sentences, MUST say "possible" or "may", never claim confirmed)
- "suggested_checks": string[] (2-4 concrete developer checks in code/config)
- "affected_layer": "frontend"|"backend"|"validation"|"auth"|"network"|"database"|"unknown"
- "confidence": float between 0.0 and 1.0
""",
    "ai_review": """Review the provided QA test cases for duplicates, coverage gaps, weak assertions, naming issues, and missing scenarios.
Return ONLY a valid JSON object:
- "overall_quality_score": integer 0-100
- "duplicates": [{{"ids": [str, str], "reason": str}}]
- "coverage_gaps": string[]
- "weak_assertions": [{{"test_case_id": str, "issue": str, "suggestion": str}}]
- "naming_improvements": [{{"test_case_id": str, "suggested_title": str}}]
- "missing_scenarios": string[]
""",
    "mind_map": """Create a hierarchical QA test coverage mind map for this application/requirement.
Return ONLY a valid JSON object:
- "root": {{"label": str, "category": "root", "children": [{{"label": str, "category": "module"|"scenario"|"technique", "children": [...]}}]}}
- "mermaid": string (valid Mermaid mindmap syntax)
""",
}
