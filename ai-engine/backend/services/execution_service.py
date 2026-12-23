from concurrent.futures import ThreadPoolExecutor
from typing import Any

from backend.config import get_artifacts_root
from backend.database import executions as db
from backend.services import credential_service, project_service as ps
from backend.testing_engines.playwright import adapter as pw_adapter
from backend.utils.expect_utils import check_strength


def run_project_tests(
    project_id: str,
    config: dict[str, Any],
    run_root: str | None = None,
    mode: str = "ai_execute",
) -> tuple[str, list[dict[str, Any]]]:
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    if project["platform"] not in {"playwright", "manual"}:
        raise ValueError(f"Execution is implemented for Playwright/Manual web flows, not '{project['platform']}'")
    cases = ps.get_test_cases(project_id)
    if not cases:
        raise ValueError("No test cases saved for this project")

    eff_config = dict(config)
    if not eff_config.get("valid_credentials"):
        vault_creds = credential_service.resolve_test_credential(project_id)
        if vault_creds:
            eff_config["valid_credentials"] = vault_creds

    eff_run_root = run_root or str(get_artifacts_root() / "execution_logs")
    with ThreadPoolExecutor(max_workers=1) as ex:
        execution_id, results = ex.submit(
            pw_adapter.execute_tests, eff_config, cases, eff_run_root
        ).result()

    by_id = {c["test_case_id"]: c for c in cases}
    for r in results:
        r["mode"] = mode
        tc = by_id.get(r["test_case_id"], {})
        r["check_strength"] = check_strength(tc)

    db.save_execution(project_id, execution_id, results, mode=mode)
    return execution_id, results
