import json
from typing import Any

from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.utils.crypto import decrypt_secret, encrypt_secret

SUPPORTED_INTEGRATIONS = {"jira", "github", "gitlab", "azure_devops", "slack", "teams", "jenkins", "github_actions"}


def configure_integration(org_id: str, provider: str, config: dict[str, Any]) -> dict[str, Any]:
    init_db()
    provider = provider.strip().lower()
    if provider not in SUPPORTED_INTEGRATIONS:
        raise ValueError(f"Unsupported integration '{provider}'. Allowed: {sorted(SUPPORTED_INTEGRATIONS)}")
    enc = encrypt_secret(json.dumps(config))
    with get_conn() as conn:
        iid = next_prefixed_id(conn, "integrations", "intg")
        conn.execute(
            """INSERT INTO integrations (id, org_id, provider, encrypted_config)
               VALUES (?,?,?,?)
               ON CONFLICT(org_id, provider) DO UPDATE SET encrypted_config=excluded.encrypted_config""",
            (iid, org_id, provider, enc),
        )
    return {"org_id": org_id, "provider": provider, "connected": True}


def list_integrations(org_id: str = "org_001") -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute("SELECT id, org_id, provider, connected_at FROM integrations WHERE org_id=?", (org_id,)).fetchall()
    return [dict(r) for r in rows]


def build_jira_bug_payload(bug: dict[str, Any], project_key: str = "QA") -> dict[str, Any]:
    return {
        "fields": {
            "project": {"key": project_key},
            "summary": bug["title"],
            "description": (
                f"{bug.get('description', '')}\n\n"
                f"Steps:\n" + "\n".join(f"- {s}" for s in bug.get("steps", [])) + "\n\n"
                f"Expected: {bug.get('expected')}\nActual: {bug.get('actual')}\n"
                f"Possible Cause: {bug.get('possible_cause') or 'Pending RCA'}"
            ),
            "issuetype": {"name": "Bug"},
            "priority": {"name": bug.get("priority", "Medium")},
        }
    }


def build_slack_summary_payload(summary: dict[str, Any]) -> dict[str, Any]:
    return {
        "text": (
            f"*Sepyant QA Readiness: {summary.get('verdict')}* (Score: {summary.get('readiness_score')}/100)\n"
            f"Pass Rate: {summary.get('pass_rate')}% | Total Cases: {summary.get('total_cases')} | Open Bugs: {summary.get('open_bugs')}"
        )
    }


def build_github_actions_workflow(framework: str = "playwright") -> str:
    return f"""name: Sepyant Automated QA ({framework})
on: [push, pull_request]
jobs:
  qa:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: '3.11'
      - run: pip install -r requirements.txt
      - run: playwright install --with-deps chromium
      - run: pytest
"""
