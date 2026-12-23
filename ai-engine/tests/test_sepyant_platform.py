import json
import os
import sqlite3
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from backend.agents import browser_agent, bug_analysis_agent
from backend.ai.classifier import classify_task
from backend.ai.orchestrator import AIOrchestrator
from backend.ai.providers import LLMResponse
from backend.ai.router import resolve_route
from backend.ai.schemas import BugRcaOutput, FrontendTestPlanGenerationSchema, TestPlanOutput
from backend.api.server import create_app
from backend.database import connection as db_conn, executions as exdb
from backend.services import (
    api_test_service,
    auth_service,
    bug_service,
    code_service,
    credential_service,
    export_service,
    integration_service,
    intelligence_service,
    orchestrator as chat_orchestrator,
    project_service as ps,
    qa_generation_service,
    requirement_service,
    review_service,
    search_service,
    test_case_service,
    test_data_service,
)
from backend.training.dataset_builder import export_dataset
from backend.training.qlora_trainer import build_qlora_config
from backend.utils import demo_app
from backend.utils.test_data_builder import make_password


@pytest.fixture(autouse=True)
def isolated_env(tmp_path, monkeypatch):
    monkeypatch.setenv("SEPYANT_DB_PATH", str(tmp_path / "test_sepyant.db"))
    monkeypatch.setenv("SEPYANT_ARTIFACTS_DIR", str(tmp_path / "artifacts"))
    monkeypatch.setenv("SEPYANT_MODELS_DIR", str(tmp_path / "models"))
    monkeypatch.setenv("SEPYANT_LORA_PATH", str(tmp_path / "models" / "sepyant-sqa-lora"))
    monkeypatch.setenv("SEPYANT_DEFAULT_PROVIDER", "offline_rule")
    monkeypatch.setenv("SEPYANT_ENABLE_LOCAL_HF", "false")
    monkeypatch.delenv("SEPYANT_MODEL_URL", raising=False)
    db_conn.init_db()
    auth_service.ensure_default_workspace()
    yield


def test_project_isolation_platform_immutability_and_approvals():
    p1 = ps.create_project("Shop Web", "playwright", "E-commerce QA")
    p2 = ps.create_project("Shop Load", "jmeter", "Load QA")
    assert p1["id"] != p2["id"]

    with pytest.raises(PermissionError):
        ps.update_platform(p1["id"], "selenium")
    with pytest.raises(sqlite3.DatabaseError):
        with db_conn.get_conn() as conn:
            conn.execute("UPDATE projects SET platform='selenium' WHERE id=?", (p1["id"],))

    ps.add_message(p1["id"], "user", "Checkout URL is /checkout")
    assert len(ps.get_messages(p1["id"])) == 1
    assert len(ps.get_messages(p2["id"])) == 0

    cases = test_case_service.generate_all_cases(
        "Login page: email must be valid format, password 8-20 characters, lockout after 5 failed attempts.",
        project_id=p1["id"],
    )
    assert len(cases) >= 12
    ps.save_test_cases(p1["id"], cases)
    loaded = ps.get_test_cases(p1["id"])
    assert len(loaded) == len(cases)

    upd = ps.update_test_case_status(p1["id"], loaded[0]["test_case_id"], "approved")
    assert upd["approved"] is True
    hist = ps.get_version_history(p1["id"], entity_id=loaded[0]["test_case_id"])
    assert len(hist) >= 1


def test_auth_rbac_and_test_credential_vault():
    u = auth_service.register_user("lead@sepyant.io", "QA Lead", "StrongPass!9", org_name="Acme QA")
    login = auth_service.login_user("lead@sepyant.io", "StrongPass!9")
    assert login["user"]["email"] == "lead@sepyant.io"
    assert auth_service.has_permission(u["id"], u["org_id"], "artifact:approve") is True

    inv = auth_service.invite_member(u["org_id"], u["id"], "viewer@sepyant.io", role="Viewer")
    assert auth_service.has_permission(inv["user_id"], u["org_id"], "artifact:write") is False
    assert auth_service.has_permission(inv["user_id"], u["org_id"], "artifact:read") is True

    p = ps.create_project("Vault Project", "playwright")
    credential_service.store_test_credential(p["id"], "default", "user@example.com", "Aa1!Aa1!Aa1!")
    resolved = credential_service.resolve_test_credential(p["id"])
    assert resolved is not None and resolved["password"] == "Aa1!Aa1!Aa1!"
    # External paid API providers must remain disabled
    with pytest.raises(ValueError):
        resolve_route("chat", preferred_provider="openrouter")


def test_qlora_dataset_builder_and_training_config(tmp_path):
    ds_info = export_dataset(tmp_path / "datasets")
    assert ds_info["train_count"] > 0
    assert ds_info["val_count"] > 0

    train_rows = [json.loads(l) for l in Path(ds_info["train_file"]).read_text(encoding="utf-8").splitlines() if l.strip()]
    val_rows = [json.loads(l) for l in Path(ds_info["val_file"]).read_text(encoding="utf-8").splitlines() if l.strip()]
    assert len(train_rows) == ds_info["train_count"]
    assert len(val_rows) == ds_info["val_count"]

    # Validate Paradox-dev01/Sepyant TestPlanGenerationSchema examples in dataset
    tp_rows = [r for r in train_rows + val_rows if r["task_type"] == "test_plan_generation"]
    assert len(tp_rows) >= 5
    for r in tp_rows:
        parsed = json.loads(r["messages"][-1]["content"])
        FrontendTestPlanGenerationSchema.model_validate(parsed)

    # Validate T4-safe QLoRA training hyperparameters
    cfg = build_qlora_config()
    assert cfg["fp16"] is True and cfg["bf16"] is False
    assert cfg["optim"] == "paged_adamw_8bit"


def test_orchestrator_retry_with_validation_error(monkeypatch):
    calls = {"n": 0}

    def fake_call_provider(provider, model, endpoint, messages, **kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            return LLMResponse(content="{not valid json", provider="local_hf", model="qwen2.5-7b")
        return LLMResponse(
            content=json.dumps({
                "title": "Recovered Plan",
                "objective": "Verify checkout",
                "recommended_case_count": 10,
            }),
            provider="local_hf",
            model="qwen2.5-7b",
            total_tokens=120,
        )

    monkeypatch.setattr("backend.ai.orchestrator.call_provider", fake_call_provider)
    orch = AIOrchestrator()
    res = orch.run_structured("test_plan", TestPlanOutput, "Checkout requirement", retries=2)
    assert res.attempts == 2
    assert res.data.title == "Recovered Plan"
    assert classify_task("Please generate a mind map for checkout") == "mind_map"

    rca = BugRcaOutput(possible_cause="Missing validation guard", suggested_checks=["Check validator"])
    assert "possible" in rca.possible_cause.lower()


def test_full_qa_pipeline_execution_bugs_rca_and_intelligence(tmp_path):
    p = ps.create_project("Login Full Pipeline", "playwright", "End-to-end SQA test")
    credential_service.store_test_credential(p["id"], "default", "user@example.com", make_password(12))

    scan = browser_agent.explore_application(
        p["id"],
        html_content='<form action="/login" method="post"><input id="email"><input id="password" type="password"><button id="login">Login</button></form>',
    )
    assert scan["observed_elements"]["forms"] == 1
    assert scan["context_model"]["auth_flow_detected"] is True

    req_text = (
        "Login page: user enters email and password and clicks Login. "
        "Email must be valid format. Password must be 8-20 characters. "
        "After 5 failed attempts the account is locked for 15 minutes."
    )
    req_res = requirement_service.analyze_requirement(p["id"], req_text, title="Login Policy")
    assert len(req_res["analysis"]["actors"]) >= 1

    plan = qa_generation_service.generate_test_plan(p["id"], req_text)
    strat = qa_generation_service.generate_test_strategy(p["id"], req_text)
    scns = qa_generation_service.generate_test_scenarios(p["id"], req_text)
    mmap = qa_generation_service.generate_mind_map(p["id"], req_text)
    assert plan["content"]["recommended_case_count"] >= 1
    assert strat["content"]["design_techniques"]
    assert len(scns["scenarios"]) >= 1
    assert "mindmap" in mmap["mermaid"]

    out = chat_orchestrator.handle(p["id"], f"Generate test cases. requirement: {req_text}")
    assert out["intent"] == "generate_test_cases"
    assert len(out["data"]) >= 12

    rev = review_service.review_project_cases(p["id"])
    assert 0 <= rev["overall_quality_score"] <= 100
    ds = test_data_service.generate_test_data(p["id"], count=5)
    assert "email,password" in test_data_service.export_test_data_csv(ds["records"])

    openapi_spec = json.dumps({
        "openapi": "3.0.0",
        "info": {"title": "Auth API", "version": "1.0"},
        "paths": {"/login": {"post": {"summary": "Login", "responses": {"200": {}, "401": {}}}}},
    })
    api_suite = api_test_service.generate_api_tests(p["id"], openapi_spec)
    assert len(api_suite["cases"]) >= 3

    demo_url = demo_app.start(port=5061, defects={"lockout_after": 7, "skip_max_len": True})
    from backend.services import execution_service
    exec_id, results = execution_service.run_project_tests(
        p["id"],
        {"base_url": demo_url, "allow_http_fallback": True},
        run_root=str(tmp_path / "exec_logs"),
    )
    assert len(results) == len(out["data"])
    statuses = {r["status"] for r in results}
    assert "FAIL" in statuses and "PASS" in statuses

    with pytest.raises(sqlite3.IntegrityError):
        exdb.save_execution(p["id"], "EXEC_FAKE", [{"test_case_id": "X", "title": "x", "status": "PASS", "duration": 0.0, "evidence": []}])

    drafts = bug_service.build_bug_drafts(p["id"], exec_id)
    saved_bugs = bug_service.save_bugs(drafts)
    assert len(saved_bugs) >= 2
    assert bug_analysis_agent.analyze_project_bugs(p["id"]) >= 2
    bugs = bug_service.list_bugs(p["id"])
    assert all("possible" in (b["possible_cause"] or "").lower() for b in bugs)

    tr = intelligence_service.build_traceability_matrix(p["id"])
    assert tr["execution_coverage"] == 100.0
    rr = intelligence_service.evaluate_release_readiness(p["id"])
    assert rr["verdict"] == "NO_GO"
    reg = intelligence_service.compute_risk_and_regression(p["id"], changed_modules=["Authentication"])
    assert len(reg["recommended_regression_case_ids"]) >= 1
    assert len(intelligence_service.get_knowledge_graph(p["id"])["nodes"]) > 0

    search_service.index_project_knowledge(p["id"])
    assert len(search_service.search_qa_knowledge(p["id"], "account locked")) >= 1
    assert "Sepyant QA Report" in export_service.export_project_markdown_report(p["id"])

    cases = ps.get_test_cases(p["id"])
    for fw, lang in [("playwright", "python"), ("playwright", "typescript"), ("selenium", "python"), ("cypress", "javascript"), ("rest_assured", "java")]:
        root, zip_p = code_service.generate_project(p, cases, str(tmp_path / "gen"), framework=fw, language=lang)
        assert os.path.exists(zip_p)
        assert len(zipfile.ZipFile(zip_p).namelist()) >= 2

    pw_root, _ = code_service.generate_project(p, cases, str(tmp_path / "gen2"), framework="playwright", language="python")
    collect_res = subprocess.run(
        [sys.executable, "-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider"],
        cwd=pw_root,
        capture_output=True,
        text=True,
    )
    assert collect_res.returncode == 0, collect_res.stderr


def test_own_model_and_nextjs_contract_endpoints():
    app = create_app()
    client = app.test_client()

    h = client.get("/api/health")
    assert h.status_code == 200
    assert h.get_json()["status"] == "ok"

    ms = client.get("/api/model/status")
    assert ms.status_code == 200
    assert ms.get_json()["external_api_keys_enabled"] is False

    # OpenAI-compatible own-model endpoint (no API key required)
    cmpl = client.post("/v1/chat/completions", json={"messages": [{"role": "user", "content": "What is BVA?"}]})
    assert cmpl.status_code == 200
    assert cmpl.get_json()["choices"][0]["message"]["content"]

    # Exact Paradox-dev01/Sepyant Next.js endpoints
    tp = client.post("/api/ai/generate-test-plan", json={"requirementText": "User logs in with email and 8-20 char password."})
    assert tp.status_code == 200
    tp_json = tp.get_json()
    FrontendTestPlanGenerationSchema.model_validate({
        k: tp_json[k] for k in ("overview", "scope", "out_of_scope", "testing_approach", "scenarios", "recommended_case_count", "recommendation_reason")
    })

    cc = client.post("/api/ai/copilot-chat", json={"messages": [{"role": "user", "content": "Suggest smoke tests"}]})
    assert cc.status_code == 200
    assert cc.get_json()["reply"]

    p_resp = client.post("/api/projects", json={"name": "API IDE Test", "platform": "playwright"})
    assert p_resp.status_code == 201
    pid = p_resp.get_json()["id"]

    req_resp = client.post(f"/api/projects/{pid}/requirements/analyze", json={"title": "Checkout", "requirement": "User adds items to cart and pays by card."})
    assert req_resp.status_code == 200

    intg_resp = client.post("/api/integrations", json={"provider": "jira", "config": {"url": "https://jira.example.com"}})
    assert intg_resp.status_code == 200
    assert integration_service.build_github_actions_workflow()
