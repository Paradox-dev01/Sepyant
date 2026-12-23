import csv
import io
import json
from typing import Any

from backend.services import bug_service, project_service as ps


def export_test_cases_csv(project_id: str) -> str:
    cases = ps.get_test_cases(project_id)
    buf = io.StringIO()
    fields = ["test_case_id", "title", "module", "type", "technique", "priority", "severity", "precondition", "steps", "test_data", "expected_result", "status", "grounding_tag"]
    writer = csv.DictWriter(buf, fieldnames=fields)
    writer.writeheader()
    for tc in cases:
        writer.writerow({
            "test_case_id": tc["test_case_id"],
            "title": tc["title"],
            "module": tc.get("module", "General"),
            "type": tc["type"],
            "technique": tc.get("technique", "functional"),
            "priority": tc["priority"],
            "severity": tc.get("severity", "Medium"),
            "precondition": tc.get("precondition", ""),
            "steps": " | ".join(tc.get("steps", [])),
            "test_data": json.dumps(tc.get("test_data", {}), ensure_ascii=False),
            "expected_result": tc["expected_result"],
            "status": tc.get("status", "draft"),
            "grounding_tag": tc.get("grounding_tag", "derived"),
        })
    return buf.getvalue()


def export_project_markdown_report(project_id: str) -> str:
    project = ps.get_project(project_id) or {"name": project_id, "platform": "unknown"}
    cases = ps.get_test_cases(project_id)
    bugs = bug_service.list_bugs(project_id)
    lines = [
        f"# Sepyant QA Report — {project['name']}",
        f"- **Project ID**: `{project_id}`",
        f"- **Platform**: `{project['platform']}`",
        f"- **Total Test Cases**: {len(cases)}",
        f"- **Open Defects**: {len(bugs)}",
        "",
        "## Test Cases",
    ]
    for c in cases:
        lines.append(f"- **{c['test_case_id']}** [{c['type']}/{c['priority']}] ({c.get('status','draft')}): {c['title']} -> *{c['expected_result']}*")
    if bugs:
        lines.append("\n## Defects")
        for b in bugs:
            lines.append(f"- **{b['bug_id']}** [{b['severity']}/{b['priority']}]: {b['title']} (Cause: {b.get('possible_cause') or 'Pending RCA'})")
    return "\n".join(lines)
