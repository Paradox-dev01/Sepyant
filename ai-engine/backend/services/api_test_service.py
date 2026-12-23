import json
import time
from typing import Any

import httpx

from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.services.intake_service import parse_openapi_text
from backend.utils.json_utils import safe_json_loads


def generate_api_tests(project_id: str, spec_text: str, base_url: str = "") -> dict[str, Any]:
    """Module 9: Generate positive/negative, auth, schema, status, performance & security API tests from OpenAPI."""
    init_db()
    parsed = parse_openapi_text(spec_text)
    spec_title = parsed.get("title", "API Specification")
    endpoints = parsed.get("endpoints", [])
    if not base_url and parsed.get("servers"):
        base_url = parsed["servers"][0].get("url", "")

    cases: list[dict[str, Any]] = []
    idx = 1

    def _add(ep: dict[str, Any], category: str, title: str, expected_status: int, headers: dict[str, str] | None = None, payload: Any = None, checks: list[str] | None = None) -> None:
        nonlocal idx
        cases.append({
            "api_test_id": f"API_{idx:03d}",
            "method": ep["method"],
            "path": ep["path"],
            "category": category,
            "title": title,
            "headers": headers or {"Content-Type": "application/json"},
            "payload": payload,
            "expected_status": expected_status,
            "schema_checks": checks or ["Response JSON matches OpenAPI schema", "Content-Type header present"],
            "performance_hint": "Assert p95 latency < 500ms under nominal concurrency",
            "security_note": "Verify no stack trace or sensitive PII leaked in error payload",
        })
        idx += 1

    for ep in endpoints:
        path, method = ep["path"], ep["method"]
        ok_status = 201 if method == "POST" and "201" in ep.get("responses", []) else 200
        _add(ep, "positive", f"{method} {path} returns {ok_status} with valid request", ok_status, payload={"sample": "valid"} if method in ("POST", "PUT", "PATCH") else None)
        _add(ep, "negative", f"{method} {path} rejects malformed/invalid payload with 400/422", 400, payload={"invalid_field": None} if method in ("POST", "PUT", "PATCH") else None)
        if ep.get("security") or "auth" not in path.lower():
            _add(ep, "authentication", f"{method} {path} rejects missing/invalid auth token with 401", 401, headers={"Content-Type": "application/json", "Authorization": "Bearer invalid_token"})
        _add(ep, "security", f"{method} {path} resists injection payload in parameters/body", 400, payload={"query": "' OR 1=1 --"} if method in ("POST", "PUT", "PATCH") else None)

    with get_conn() as conn:
        sid = next_prefixed_id(conn, "api_test_suites", "apisuite")
        conn.execute(
            "INSERT INTO api_test_suites (id, project_id, spec_title, cases_json) VALUES (?,?,?,?)",
            (sid, project_id, spec_title, json.dumps(cases, ensure_ascii=False)),
        )

    return {"id": sid, "project_id": project_id, "spec_title": spec_title, "base_url": base_url, "cases": cases}


def run_api_suite(base_url: str, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Execute API test cases against a live HTTP base_url using httpx."""
    results = []
    with httpx.Client(timeout=15.0) as client:
        for tc in cases:
            url = base_url.rstrip("/") + "/" + tc["path"].lstrip("/")
            t0 = time.perf_counter()
            try:
                resp = client.request(tc["method"], url, headers=tc.get("headers"), json=tc.get("payload"))
                elapsed_ms = int((time.perf_counter() - t0) * 1000)
                ok = resp.status_code == tc["expected_status"]
                results.append({
                    "api_test_id": tc["api_test_id"],
                    "status": "PASS" if ok else "FAIL",
                    "actual_status": resp.status_code,
                    "expected_status": tc["expected_status"],
                    "latency_ms": elapsed_ms,
                    "snippet": resp.text[:300],
                })
            except Exception as exc:
                results.append({
                    "api_test_id": tc["api_test_id"],
                    "status": "BLOCKED",
                    "actual_status": None,
                    "expected_status": tc["expected_status"],
                    "error": f"{type(exc).__name__}: {exc}",
                })
    return results


def list_api_suites(project_id: str) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM api_test_suites WHERE project_id=? ORDER BY id DESC", (project_id,)).fetchall()
    return [{**dict(r), "cases": safe_json_loads(r["cases_json"], [])} for r in rows]
