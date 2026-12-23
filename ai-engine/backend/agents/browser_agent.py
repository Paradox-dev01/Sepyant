"""AI Browser Agent & Exploratory Testing Engine."""

from typing import Any

from backend.services import intake_service


def explore_application(project_id: str, target_url: str = "", html_content: str = "") -> dict[str, Any]:
    """Explore a web page / HTML surface, discover forms/links/inputs, and propose exploratory charters."""
    ctx_rec = intake_service.save_application_context(project_id, url=target_url, html_content=html_content)
    ctx = ctx_rec["context_model"]
    charters = []
    if ctx.get("auth_flow_detected"):
        charters.append({
            "charter": "Authentication & Session Boundary Exploration",
            "focus": "Test empty submit, malformed email, min/max password bounds, and repeated failed attempts.",
            "risk": "High",
        })
    for idx, form in enumerate(ctx.get("forms", []), start=1):
        fields = [f.get("name") or f.get("id") or f.get("type") for f in form.get("fields", [])]
        charters.append({
            "charter": f"Form #{idx} ({form.get('method', 'GET')} {form.get('action', '/')}) Stress & Validation",
            "focus": f"Probe fields {fields} with boundary strings, unicode, and XSS/SQLi inputs.",
            "risk": "Medium",
        })
    if not charters:
        charters.append({
            "charter": "General Navigation & Broken Link Exploration",
            "focus": f"Inspect {len(ctx.get('links', []))} discovered links and interactive controls.",
            "risk": "Medium",
        })
    return {
        "application_id": ctx_rec["id"],
        "url": ctx_rec["url"],
        "observed_elements": {
            "forms": len(ctx.get("forms", [])),
            "inputs": len(ctx.get("inputs", [])),
            "buttons": len(ctx.get("buttons", [])),
            "links": len(ctx.get("links", [])),
        },
        "charters": charters,
        "context_model": ctx,
    }
