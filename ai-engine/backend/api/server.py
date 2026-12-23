import os
import time
import uuid
from pathlib import Path
from typing import Any

from flask import Flask, Response, jsonify, request, send_file

from backend.agents import browser_agent, bug_analysis_agent
from backend.ai.orchestrator import orchestrator
from backend.ai.router import resolve_route
from backend.ai.schemas import FrontendTestPlanGenerationSchema
from backend.config import get_artifacts_root, get_lora_path
from backend.database import executions as exdb
from backend.database.connection import init_db
from backend.services import (
    api_test_service,
    auth_service,
    bug_service,
    code_service,
    credential_service,
    execution_service,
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
from backend.utils import demo_app


def create_app() -> Flask:
    init_db()
    auth_service.ensure_default_workspace()
    app = Flask(__name__)

    @app.after_request
    def _cors(resp):
        resp.headers["Access-Control-Allow-Origin"] = "*"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
        return resp

    @app.errorhandler(ValueError)
    def _bad_req(err: ValueError):
        return jsonify({"error": str(err)}), 400

    @app.errorhandler(PermissionError)
    def _forbidden(err: PermissionError):
        return jsonify({"error": str(err)}), 403

    @app.get("/")
    def root_info():
        prov, model, _, _ = resolve_route("chat")
        return jsonify({
            "service": "Sepyant AI — Own SQA LLM & QA Engine (No External API Keys)",
            "active_provider": prov,
            "active_model": model,
            "endpoints": [
                "/api/health",
                "/api/model/status",
                "/v1/chat/completions",
                "/api/ai/generate-test-plan",
                "/api/ai/copilot-chat",
                "/api/projects",
            ],
        })

    @app.get("/api/health")
    def health():
        prov, model, _, _ = resolve_route("chat")
        lora_dir = Path(get_lora_path())
        return jsonify({
            "status": "ok",
            "service": "Sepyant Own-Model AI Engine",
            "active_provider": prov,
            "active_model": model,
            "lora_trained": (lora_dir / "adapter_config.json").exists(),
            "projects_count": len(ps.list_projects()),
        })

    @app.get("/api/model/status")
    def model_status():
        prov, model, url, _ = resolve_route("test_plan_generation")
        lora_dir = Path(get_lora_path())
        return jsonify({
            "provider": prov,
            "model": model,
            "remote_gpu_url": url,
            "lora_path": str(lora_dir),
            "lora_ready": (lora_dir / "adapter_config.json").exists(),
            "external_api_keys_enabled": False,
        })

    # ---------- OpenAI-Compatible Own-Model Endpoint (No API Key Needed) ----------
    @app.post("/v1/chat/completions")
    def openai_compat_completions():
        b = request.get_json(force=True) or {}
        messages = b.get("messages") or []
        if not messages:
            return jsonify({"error": "messages array is required"}), 400
        task_type = b.get("task_type", "chat")
        res = orchestrator.run_text(
            task_type,
            messages,
            max_tokens=int(b.get("max_tokens", 2000)),
            temperature=float(b.get("temperature", 0.2)),
        )
        return jsonify({
            "id": f"chatcmpl-{uuid.uuid4().hex[:12]}",
            "object": "chat.completion",
            "created": int(time.time()),
            "model": res.model,
            "provider": res.provider,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": res.raw_content},
                    "finish_reason": "stop",
                }
            ],
            "usage": {
                "prompt_tokens": res.prompt_tokens,
                "completion_tokens": res.completion_tokens,
                "total_tokens": res.total_tokens,
            },
        })

    # ---------- Next.js Frontend (Paradox-dev01/Sepyant) Native AI Endpoints ----------
    @app.post("/api/ai/generate-test-plan")
    def api_ai_generate_test_plan():
        b = request.get_json(force=True) or {}
        req_text = (b.get("requirementText") or b.get("requirement") or "").strip()
        project_id = b.get("projectId") or b.get("project_id")
        if not req_text:
            return jsonify({"error": "requirementText is required"}), 400
        project = ps.get_project(project_id) if project_id else None
        res = orchestrator.run_structured(
            "test_plan_generation",
            FrontendTestPlanGenerationSchema,
            req_text,
            project=project,
            requirement_text=req_text,
        )
        payload = res.data.model_dump()
        payload["provider"] = res.provider
        payload["modelUsed"] = res.model
        payload["tokensUsed"] = res.total_tokens
        return jsonify(payload)

    @app.post("/api/ai/copilot-chat")
    def api_ai_copilot_chat():
        b = request.get_json(force=True) or {}
        messages = b.get("messages") or []
        single_msg = (b.get("message") or "").strip()
        if not messages and single_msg:
            messages = [{"role": "user", "content": single_msg}]
        if not messages:
            return jsonify({"error": "messages or message is required"}), 400
        project_id = b.get("projectId") or b.get("project_id")
        sys_msg = {
            "role": "system",
            "content": "You are Sepyant AI QA Copilot. Be concise, practical, and never fabricate execution results.",
        }
        res = orchestrator.run_text(
            "copilot_chat",
            [sys_msg] + messages,
            project_id=project_id,
            max_tokens=int(b.get("max_tokens", 1000)),
        )
        return jsonify({
            "reply": res.raw_content,
            "provider": res.provider,
            "modelUsed": res.model,
            "tokensUsed": res.total_tokens,
        })

    # ---------- Training Dataset Endpoint ----------
    @app.post("/api/training/build-dataset")
    def api_build_dataset():
        b = request.get_json(silent=True) or {}
        out_dir = b.get("out_dir") or str(get_artifacts_root() / "datasets")
        return jsonify(export_dataset(out_dir))

    # ---------- Auth, RBAC, Billing & Audit ----------
    @app.post("/api/auth/register")
    def api_register():
        b = request.get_json(force=True) or {}
        return jsonify(auth_service.register_user(
            b.get("email", ""), b.get("name", ""), b.get("password", ""), b.get("org_name")
        )), 201

    @app.post("/api/auth/login")
    def api_login():
        b = request.get_json(force=True) or {}
        return jsonify(auth_service.login_user(b.get("email", ""), b.get("password", "")))

    @app.get("/api/audit")
    def api_audit():
        return jsonify({"logs": auth_service.list_audit_logs(request.args.get("org_id", "org_001"))})

    @app.get("/api/billing")
    def api_billing():
        return jsonify(auth_service.get_subscription(request.args.get("org_id", "org_001")))

    # ---------- Projects & Releases ----------
    @app.get("/api/projects")
    def api_list_projects():
        inc = request.args.get("include_archived", "false").lower() == "true"
        return jsonify({"projects": ps.list_projects(include_archived=inc)})

    @app.post("/api/projects")
    def api_create_project():
        b = request.get_json(force=True) or {}
        p = ps.create_project(
            name=b.get("name", ""),
            platform=b.get("platform", "playwright"),
            description=b.get("description", ""),
            org_id=b.get("org_id", "org_001"),
            folder=b.get("folder", "default"),
        )
        return jsonify(p), 201

    @app.get("/api/projects/<project_id>")
    def api_get_project(project_id: str):
        p = ps.get_project(project_id)
        if not p:
            return jsonify({"error": "Project not found"}), 404
        return jsonify(p)

    @app.post("/api/projects/<project_id>/archive")
    def api_archive_project(project_id: str):
        ps.archive_project(project_id)
        return jsonify({"archived": True, "project_id": project_id})

    @app.route("/api/projects/<project_id>/releases", methods=["GET", "POST"])
    def api_releases(project_id: str):
        if request.method == "POST":
            b = request.get_json(force=True) or {}
            return jsonify(ps.create_release(project_id, b.get("version", "v1.0.0"), b.get("notes", ""))), 201
        return jsonify({"releases": ps.list_releases(project_id)})

    # ---------- App Understanding & Exploratory Agent ----------
    @app.post("/api/projects/<project_id>/app-scan")
    def api_app_scan(project_id: str):
        b = request.get_json(force=True) or {}
        return jsonify(browser_agent.explore_application(
            project_id, target_url=b.get("url", ""), html_content=b.get("html", "")
        ))

    # ---------- Requirements & Analysis ----------
    @app.get("/api/projects/<project_id>/requirements")
    def api_list_reqs(project_id: str):
        return jsonify({"requirements": requirement_service.list_requirements(project_id)})

    @app.post("/api/projects/<project_id>/requirements/analyze")
    def api_analyze_req(project_id: str):
        b = request.get_json(force=True) or {}
        out = requirement_service.analyze_requirement(
            project_id,
            b.get("requirement", ""),
            title=b.get("title", "Requirement"),
            source_type=b.get("source_type", "text"),
            requirement_id=b.get("requirement_id"),
        )
        search_service.index_project_knowledge(project_id)
        return jsonify(out)

    # ---------- QA Generation ----------
    @app.post("/api/projects/<project_id>/qa/generate")
    def api_qa_generate(project_id: str):
        b = request.get_json(force=True) or {}
        req_text = b.get("requirement", "")
        kind = b.get("kind", "all")
        result: dict[str, Any] = {}
        project = ps.get_project(project_id)
        if not project:
            return jsonify({"error": "Project not found"}), 404

        if kind in ("all", "plan"):
            result["plan"] = qa_generation_service.generate_test_plan(project_id, req_text)
        if kind in ("all", "strategy"):
            result["strategy"] = qa_generation_service.generate_test_strategy(project_id, req_text)
        if kind in ("all", "scenarios"):
            result["scenarios"] = qa_generation_service.generate_test_scenarios(project_id, req_text)
        if kind in ("all", "mind_map"):
            result["mind_map"] = qa_generation_service.generate_mind_map(project_id, req_text)
        if kind in ("all", "test_cases"):
            cases = test_case_service.generate_all_cases(
                req_text,
                platform=project["platform"],
                ai_count=int(b.get("ai_count", 8)),
                project_id=project_id,
                techniques=b.get("techniques"),
            )
            ps.save_test_cases(project_id, cases, replace=bool(b.get("replace", True)))
            result["test_cases"] = cases
            result["recommended_count"] = test_case_service.recommend_test_case_count(req_text)
        search_service.index_project_knowledge(project_id)
        return jsonify(result)

    @app.get("/api/projects/<project_id>/qa/artifacts")
    def api_qa_artifacts(project_id: str):
        return jsonify(qa_generation_service.list_qa_artifacts(project_id))

    @app.get("/api/projects/<project_id>/test-cases")
    def api_list_cases(project_id: str):
        return jsonify({"test_cases": ps.get_test_cases(project_id)})

    @app.post("/api/projects/<project_id>/test-cases/<test_case_id>/status")
    def api_case_status(project_id: str, test_case_id: str):
        b = request.get_json(force=True) or {}
        return jsonify(ps.update_test_case_status(project_id, test_case_id, b.get("status", "approved"), notes=b.get("notes", "")))

    @app.post("/api/projects/<project_id>/test-cases/<test_case_id>/mutate")
    def api_case_mutate(project_id: str, test_case_id: str):
        cases = ps.get_test_cases(project_id)
        target = next((c for c in cases if c["test_case_id"] == test_case_id), None)
        if not target:
            return jsonify({"error": "Test case not found"}), 404
        muts = bug_service.mutate_test_case(target)
        ps.save_test_cases(project_id, muts, replace=False)
        return jsonify({"mutations": muts})

    @app.get("/api/projects/<project_id>/versions")
    def api_versions(project_id: str):
        return jsonify({"versions": ps.get_version_history(project_id, entity_id=request.args.get("entity_id"))})

    # ---------- Test Data & API Testing ----------
    @app.route("/api/projects/<project_id>/test-data", methods=["GET", "POST"])
    def api_test_data(project_id: str):
        if request.method == "POST":
            b = request.get_json(force=True) or {}
            return jsonify(test_data_service.generate_test_data(
                project_id,
                name=b.get("name", "Standard QA Dataset"),
                count=int(b.get("count", 10)),
                include_edge_cases=bool(b.get("include_edge_cases", True)),
            ))
        return jsonify({"datasets": test_data_service.list_test_data_sets(project_id)})

    @app.get("/api/projects/<project_id>/test-data/<dataset_id>/csv")
    def api_test_data_csv(project_id: str, dataset_id: str):
        ds = next((d for d in test_data_service.list_test_data_sets(project_id) if d["id"] == dataset_id), None)
        if not ds:
            return jsonify({"error": "Dataset not found"}), 404
        return Response(test_data_service.export_test_data_csv(ds["records"]), mimetype="text/csv")

    @app.route("/api/projects/<project_id>/api-tests", methods=["GET", "POST"])
    def api_api_tests(project_id: str):
        if request.method == "POST":
            b = request.get_json(force=True) or {}
            return jsonify(api_test_service.generate_api_tests(project_id, b.get("spec", ""), base_url=b.get("base_url", "")))
        return jsonify({"suites": api_test_service.list_api_suites(project_id)})

    @app.post("/api/projects/<project_id>/api-tests/run")
    def api_run_api_tests(project_id: str):
        b = request.get_json(force=True) or {}
        return jsonify({"results": api_test_service.run_api_suite(b.get("base_url", ""), b.get("cases", []))})

    # ---------- Automation Code Generator ----------
    @app.post("/api/projects/<project_id>/automation/generate")
    def api_automation_generate(project_id: str):
        b = request.get_json(force=True) or {}
        project = ps.get_project(project_id)
        if not project:
            return jsonify({"error": "Project not found"}), 404
        cases = ps.get_test_cases(project_id)
        out_root = str(get_artifacts_root() / "generated_code")
        root, zip_path = code_service.generate_project(
            project, cases, out_root, framework=b.get("framework", "playwright"), language=b.get("language", "python")
        )
        return jsonify({"output_dir": root, "zip_path": zip_path, "framework": b.get("framework", "playwright"), "language": b.get("language", "python")})

    @app.get("/api/projects/<project_id>/automation/download")
    def api_automation_download(project_id: str):
        path = request.args.get("zip_path", "")
        if not path or not os.path.exists(path):
            return jsonify({"error": "Archive not found"}), 404
        return send_file(path, as_attachment=True)

    # ---------- Execution & Demo Target ----------
    @app.post("/api/demo-app/start")
    def api_demo_start():
        b = request.get_json(silent=True) or {}
        url = demo_app.start(port=int(b.get("port", 5055)), defects=b.get("defects"))
        return jsonify({"url": url})

    @app.post("/api/projects/<project_id>/execute")
    def api_execute(project_id: str):
        b = request.get_json(force=True) or {}
        base_url = b.get("base_url") or demo_app.start(port=5055)
        cfg = {
            "base_url": base_url,
            "valid_credentials": b.get("valid_credentials"),
            "allow_http_fallback": bool(b.get("allow_http_fallback", True)),
        }
        exec_id, results = execution_service.run_project_tests(project_id, cfg, mode=b.get("mode", "ai_execute"))
        return jsonify({"execution_id": exec_id, "results": results})

    @app.get("/api/projects/<project_id>/executions")
    def api_list_executions(project_id: str):
        return jsonify({"executions": exdb.list_executions(project_id)})

    @app.get("/api/executions/<execution_id>")
    def api_get_execution(execution_id: str):
        return jsonify({"execution_id": execution_id, "rows": exdb.get_execution(execution_id)})

    # ---------- Bugs & AI RCA ----------
    @app.get("/api/projects/<project_id>/bugs")
    def api_list_bugs(project_id: str):
        return jsonify({"bugs": bug_service.list_bugs(project_id)})

    @app.post("/api/projects/<project_id>/bugs/from-execution/<execution_id>")
    def api_bugs_from_exec(project_id: str, execution_id: str):
        drafts = bug_service.build_bug_drafts(project_id, execution_id)
        ids = bug_service.save_bugs(drafts)
        search_service.index_project_knowledge(project_id)
        return jsonify({"saved_bug_ids": ids, "bugs": bug_service.list_bugs(project_id)})

    @app.post("/api/projects/<project_id>/bugs/analyze")
    def api_analyze_bugs(project_id: str):
        done = bug_analysis_agent.analyze_project_bugs(project_id)
        return jsonify({"analyzed": done, "bugs": bug_service.list_bugs(project_id)})

    # ---------- AI Review, Intelligence, Traceability, Search & Export ----------
    @app.post("/api/projects/<project_id>/review")
    def api_review(project_id: str):
        return jsonify(review_service.review_project_cases(project_id))

    @app.get("/api/projects/<project_id>/intelligence")
    def api_intelligence(project_id: str):
        changed = [m.strip() for m in request.args.get("changed", "").split(",") if m.strip()]
        return jsonify({
            "traceability": intelligence_service.build_traceability_matrix(project_id),
            "risk_regression": intelligence_service.compute_risk_and_regression(project_id, changed_modules=changed),
            "readiness": intelligence_service.evaluate_release_readiness(project_id),
            "knowledge_graph": intelligence_service.get_knowledge_graph(project_id),
        })

    @app.get("/api/projects/<project_id>/search")
    def api_search(project_id: str):
        q = request.args.get("q", "")
        return jsonify({"query": q, "results": search_service.search_qa_knowledge(project_id, q)})

    @app.get("/api/projects/<project_id>/export/csv")
    def api_export_csv(project_id: str):
        return Response(export_service.export_test_cases_csv(project_id), mimetype="text/csv")

    @app.get("/api/projects/<project_id>/export/markdown")
    def api_export_md(project_id: str):
        return Response(export_service.export_project_markdown_report(project_id), mimetype="text/markdown")

    # ---------- Isolated Test Execution Vault & Integrations ----------
    @app.route("/api/projects/<project_id>/credentials/vault", methods=["GET", "POST"])
    def api_vault(project_id: str):
        if request.method == "POST":
            b = request.get_json(force=True) or {}
            return jsonify(credential_service.store_test_credential(
                project_id, b.get("label", "default"), b.get("username", ""), b.get("password", ""), b.get("role", "standard_user")
            ))
        return jsonify({"credentials": credential_service.list_test_credentials(project_id)})

    @app.route("/api/integrations", methods=["GET", "POST"])
    def api_integrations():
        org_id = request.args.get("org_id", "org_001")
        if request.method == "POST":
            b = request.get_json(force=True) or {}
            return jsonify(integration_service.configure_integration(
                b.get("org_id", org_id), b.get("provider", ""), b.get("config", {})
            ))
        return jsonify({"integrations": integration_service.list_integrations(org_id)})

    # ---------- AI QA Copilot Chat ----------
    @app.route("/api/projects/<project_id>/copilot", methods=["GET", "POST"])
    def api_copilot(project_id: str):
        if request.method == "POST":
            b = request.get_json(force=True) or {}
            return jsonify(chat_orchestrator.handle(project_id, b.get("message", "")))
        return jsonify({"messages": ps.get_messages(project_id)})

    return app


if __name__ == "__main__":
    host = os.getenv("SEPYANT_HOST", "127.0.0.1")
    port = int(os.getenv("SEPYANT_PORT", "5050"))
    app = create_app()
    print(f"Sepyant Own-Model AI Engine running at http://{host}:{port}")
    app.run(host=host, port=port, debug=False)
