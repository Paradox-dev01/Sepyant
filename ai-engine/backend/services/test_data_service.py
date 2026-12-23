import csv
import io
import json
import random
from datetime import date, timedelta
from typing import Any

from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.utils.json_utils import safe_json_loads
from backend.utils.test_data_builder import make_password


def generate_test_data(
    project_id: str,
    name: str = "Standard QA Dataset",
    count: int = 10,
    include_edge_cases: bool = True,
    seed: int = 42,
) -> dict[str, Any]:
    """Module 7: Generate realistic and edge-case test data (emails, passwords, phones, dates, payloads)."""
    init_db()
    rng = random.Random(seed)
    first_names = ["Amina", "Tariq", "Nadia", "Rohan", "Elena", "Marcus", "Sadia", "Liam"]
    last_names = ["Rahman", "Islam", "Patel", "Chen", "Smith", "Hossain", "Garcia", "Kim"]
    domains = ["example.com", "qa-staging.org", "mail-test.net"]

    records: list[dict[str, Any]] = []
    base_date = date(2026, 1, 1)

    for i in range(1, count + 1):
        fn = rng.choice(first_names)
        ln = rng.choice(last_names)
        dom = rng.choice(domains)
        dt = base_date + timedelta(days=rng.randint(0, 365))
        records.append({
            "id": i,
            "category": "valid",
            "full_name": f"{fn} {ln}",
            "email": f"{fn.lower()}.{ln.lower()}{i}@{dom}",
            "password": make_password(rng.randint(8, 16)),
            "phone": f"+1-555-{rng.randint(100,999)}-{rng.randint(1000,9999)}",
            "date_iso": dt.isoformat(),
            "notes": "Valid synthetic user record",
        })

    if include_edge_cases:
        edge_specs = [
            ("boundary_min_pw", "Min User", "min@example.com", make_password(8), "+1-000-000-0000", "2026-02-28", "Min 8-char password boundary"),
            ("boundary_max_pw", "Max User", "max@example.com", make_password(20), "+44-7911-123456", "2024-02-29", "Leap year date + 20-char max password"),
            ("edge_invalid_email", "Bad Email", "plainaddress", make_password(12), "12345", "9999-12-31", "Missing @ email + short phone + far future date"),
            ("edge_empty", "", "", "", "", "", "All empty required fields"),
            ("edge_unicode", "আরিফ রহমান", "unicode+tag@sub.example.com", "Aa1!éñ中文99", "+880-1711-000000", "1970-01-01", "Unicode + plus-addressing + epoch date"),
            ("security_sqli", "Admin'--", "' OR '1'='1'--@example.com", "' OR 1=1 --", "'; DROP TABLE users;--", "2026-01-01", "SQL injection probe payload"),
            ("security_xss", "<script>alert(1)</script>", "xss@example.com", "Aa1!<script>x</script>", "+1-555-0199", "2026-06-15", "XSS probe payload"),
        ]
        for idx, (cat, fname, em, pw, ph, dt_s, note) in enumerate(edge_specs, start=len(records) + 1):
            records.append({
                "id": idx,
                "category": cat,
                "full_name": fname,
                "email": em,
                "password": pw,
                "phone": ph,
                "date_iso": dt_s,
                "notes": note,
            })

    with get_conn() as conn:
        did = next_prefixed_id(conn, "test_data_sets", "data")
        conn.execute(
            "INSERT INTO test_data_sets (id, project_id, name, schema_json, records_json) VALUES (?,?,?,?,?)",
            (did, project_id, name, json.dumps({"fields": list(records[0].keys())}), json.dumps(records, ensure_ascii=False)),
        )

    return {"id": did, "project_id": project_id, "name": name, "count": len(records), "records": records}


def export_test_data_csv(records: list[dict[str, Any]]) -> str:
    if not records:
        return ""
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=list(records[0].keys()))
    writer.writeheader()
    writer.writerows(records)
    return buf.getvalue()


def list_test_data_sets(project_id: str) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM test_data_sets WHERE project_id=? ORDER BY id DESC", (project_id,)).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["records"] = safe_json_loads(d.pop("records_json", "[]"), [])
        d["schema"] = safe_json_loads(d.pop("schema_json", "{}"), {})
        out.append(d)
    return out
