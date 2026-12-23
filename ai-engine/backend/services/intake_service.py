import csv
import io
import json
import re
import zipfile
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from typing import Any

import httpx

from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.utils.json_utils import safe_json_loads


class _AppDOMParser(HTMLParser):
    """Lightweight HTML scanner for Application Understanding Engine."""

    def __init__(self) -> None:
        super().__init__()
        self.title = ""
        self._in_title = False
        self.forms: list[dict[str, Any]] = []
        self._current_form: dict[str, Any] | None = None
        self.inputs: list[dict[str, Any]] = []
        self.buttons: list[dict[str, Any]] = []
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        t = tag.lower()
        if t == "title":
            self._in_title = True
        elif t == "form":
            self._current_form = {
                "action": attr_map.get("action", ""),
                "method": attr_map.get("method", "GET").upper(),
                "fields": [],
            }
            self.forms.append(self._current_form)
        elif t in ("input", "textarea", "select"):
            info = {
                "tag": t,
                "id": attr_map.get("id", ""),
                "name": attr_map.get("name", ""),
                "type": attr_map.get("type", "text" if t == "input" else t),
                "placeholder": attr_map.get("placeholder", ""),
                "required": "required" in attr_map,
            }
            self.inputs.append(info)
            if self._current_form is not None:
                self._current_form["fields"].append(info)
        elif t == "button":
            self.buttons.append({
                "id": attr_map.get("id", ""),
                "type": attr_map.get("type", "button"),
                "name": attr_map.get("name", ""),
            })
        elif t == "a" and attr_map.get("href"):
            self.links.append(attr_map["href"])

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "title":
            self._in_title = False
        elif t == "form":
            self._current_form = None

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title += data.strip()


def parse_docx_bytes(raw_bytes: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        xml_bytes = zf.read("word/document.xml")
    root = ET.fromstring(xml_bytes)
    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    lines = []
    for p in root.findall(".//w:p", ns):
        txt = "".join(t.text for t in p.findall(".//w:t", ns) if t.text)
        if txt.strip():
            lines.append(txt.strip())
    return "\n".join(lines)


def parse_csv_text(text: str) -> str:
    reader = csv.DictReader(io.StringIO(text))
    rows = [dict(r) for r in reader]
    return json.dumps(rows, indent=2, ensure_ascii=False)


def parse_openapi_text(text: str) -> dict[str, Any]:
    try:
        spec = json.loads(text)
    except json.JSONDecodeError:
        import yaml  # type: ignore
        spec = yaml.safe_load(text)
    if not isinstance(spec, dict):
        raise ValueError("Invalid OpenAPI/Swagger specification")
    endpoints = []
    for path, methods in (spec.get("paths") or {}).items():
        if not isinstance(methods, dict):
            continue
        for method, meta in methods.items():
            if method.lower() not in {"get", "post", "put", "patch", "delete", "head", "options"}:
                continue
            endpoints.append({
                "method": method.upper(),
                "path": path,
                "summary": (meta or {}).get("summary", ""),
                "parameters": (meta or {}).get("parameters", []),
                "requestBody": (meta or {}).get("requestBody", {}),
                "responses": list(((meta or {}).get("responses") or {}).keys()),
                "security": (meta or {}).get("security", spec.get("security", [])),
            })
    return {
        "title": (spec.get("info") or {}).get("title", "API Specification"),
        "version": (spec.get("info") or {}).get("version", "1.0"),
        "servers": spec.get("servers", []),
        "endpoints": endpoints,
    }


def scan_html_or_url(url: str = "", html_content: str = "") -> dict[str, Any]:
    """Application Understanding Engine: extract page/form/element model from HTML or live URL."""
    fetched = False
    if not html_content and url:
        with httpx.Client(timeout=15.0, follow_redirects=True) as client:
            resp = client.get(url)
            resp.raise_for_status()
            html_content = resp.text
            fetched = True

    parser = _AppDOMParser()
    parser.feed(html_content or "")

    auth_detected = any(
        f.get("type") == "password" or "login" in (f.get("name", "") + f.get("id", "")).lower()
        for f in parser.inputs
    )
    api_hints = sorted(set(re.findall(r"""["'](/api/[^"'\s]+)["']""", html_content or "")))

    return {
        "url": url or "inline://html",
        "fetched_live": fetched,
        "title": parser.title or "Web Application",
        "forms": parser.forms,
        "inputs": parser.inputs,
        "buttons": parser.buttons,
        "links": parser.links[:50],
        "api_hints": api_hints,
        "auth_flow_detected": auth_detected,
        "grounding_tag": "observed",
    }


def save_application_context(project_id: str, url: str = "", html_content: str = "", app_type: str = "web") -> dict[str, Any]:
    init_db()
    ctx = scan_html_or_url(url=url, html_content=html_content)
    with get_conn() as conn:
        aid = next_prefixed_id(conn, "applications", "app")
        conn.execute(
            "INSERT INTO applications (id, project_id, url, app_type, context_model_json) VALUES (?,?,?,?,?)",
            (aid, project_id, url or ctx["url"], app_type, json.dumps(ctx, ensure_ascii=False)),
        )
    return {"id": aid, "project_id": project_id, "url": url or ctx["url"], "app_type": app_type, "context_model": ctx}


def get_latest_app_context(project_id: str) -> dict[str, Any] | None:
    init_db()
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM applications WHERE project_id=? ORDER BY id DESC LIMIT 1",
            (project_id,),
        ).fetchone()
    if not row:
        return None
    d = dict(row)
    d["context_model"] = safe_json_loads(d.pop("context_model_json", "{}"), {})
    return d


def ingest_requirement(
    project_id: str,
    raw_content: str,
    source_type: str = "text",
    title: str = "Requirement",
) -> dict[str, Any]:
    """Module 4: Convert text/OpenAPI/CSV/Figma/URL into normalized requirement record."""
    init_db()
    parsed = raw_content.strip()
    if source_type == "openapi":
        spec = parse_openapi_text(raw_content)
        parsed = json.dumps(spec, indent=2, ensure_ascii=False)
    elif source_type == "csv":
        parsed = parse_csv_text(raw_content)
    elif source_type == "url":
        ctx = scan_html_or_url(url=raw_content.strip())
        parsed = json.dumps(ctx, indent=2, ensure_ascii=False)

    with get_conn() as conn:
        rid = next_prefixed_id(conn, "requirements", "req")
        conn.execute(
            """INSERT INTO requirements (id, project_id, title, source_type, raw_content, parsed_content)
               VALUES (?,?,?,?,?,?)""",
            (rid, project_id, title.strip() or "Requirement", source_type, raw_content, parsed),
        )
        row = conn.execute("SELECT * FROM requirements WHERE id=?", (rid,)).fetchone()
    return dict(row)
