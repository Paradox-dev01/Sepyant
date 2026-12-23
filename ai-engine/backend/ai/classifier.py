import re

INTENT_PATTERNS: list[tuple[str, tuple[str, ...]]] = [
    ("list_test_cases", (
        "show test case", "list test case", "view test case",
        "test case দেখাও", "test case গুলো দেখাও", "টেস্ট কেস দেখাও",
    )),
    ("generate_test_cases", (
        "generate test case", "create test case", "write test case",
        "test case তৈরি", "test case বানাও", "টেস্ট কেস তৈরি", "টেস্ট কেস বানাও",
    )),
    ("test_plan", ("test plan", "create plan", "qa plan")),
    ("test_strategy", ("test strategy", "qa strategy", "testing strategy")),
    ("test_scenario", ("test scenario", "scenarios for", "generate scenarios")),
    ("requirement_analysis", ("analyze requirement", "analyse requirement", "ambiguities", "business rules", "extract requirements")),
    ("app_understanding", ("scan url", "understand app", "inspect page", "crawl")),
    ("test_data_generation", ("test data", "generate data", "edge case data", "synthetic data")),
    ("automation_conversion", ("generate automation", "playwright code", "selenium code", "cypress code", "rest assured", "convert to code")),
    ("api_testing", ("api test", "openapi", "swagger", "endpoint test")),
    ("bug_rca", ("root cause", "analyze bug", "analyse bug", "investigate failure", "why did it fail")),
    ("bug_report", ("bug report", "file defect", "create bug")),
    ("ai_review", ("review test", "coverage gap", "duplicate test", "weak assertion")),
    ("traceability", ("traceability", "rtm", "requirement link")),
    ("regression_planning", ("regression", "impact analysis", "changed module")),
    ("mind_map", ("mind map", "mindmap")),
    ("release_readiness", ("release readiness", "go/no-go", "ready for release", "ship ready")),
    ("test_summary", ("test summary", "qa report", "execution summary")),
    ("exploratory", ("exploratory", "explore app")),
]


def classify_task(message: str, explicit_task: str | None = None) -> str:
    """Classify a user request or API call into a Sepyant QA task type."""
    if explicit_task:
        return explicit_task.strip().lower()
    m = re.sub(r"\s+", " ", (message or "").lower()).strip()
    for task_type, keywords in INTENT_PATTERNS:
        if any(k in m for k in keywords):
            return task_type
    return "chat"
