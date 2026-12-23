import importlib.util
import json
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from backend.config import get_lora_path
from backend.utils.json_utils import extract_json

_LOCAL_CACHE: dict[str, Any] = {"tokenizer": None, "model": None, "model_key": None}


@dataclass
class LLMResponse:
    content: str
    provider: str
    model: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    cost_estimate: float = 0.0
    latency_ms: int = 0


def _call_remote_own_gpu(
    endpoint_url: str,
    model: str,
    messages: list[dict[str, str]],
    max_tokens: int,
    temperature: float,
) -> LLMResponse:
    """Call your own Colab T4 / self-hosted FastAPI model server (no API key required)."""
    t0 = time.perf_counter()
    url = endpoint_url.rstrip("/")
    if not url.endswith("/v1/chat/completions"):
        url = url + "/v1/chat/completions"
    payload = {
        "model": model,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
    }
    with httpx.Client(timeout=120.0) as client:
        resp = client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
    content = data["choices"][0]["message"]["content"].strip()
    usage = data.get("usage") or {}
    p_tok = int(usage.get("prompt_tokens") or 0)
    c_tok = int(usage.get("completion_tokens") or 0)
    return LLMResponse(
        content=content,
        provider="remote_gpu",
        model=data.get("model", model),
        prompt_tokens=p_tok,
        completion_tokens=c_tok,
        total_tokens=int(usage.get("total_tokens") or (p_tok + c_tok)),
        cost_estimate=0.0,
        latency_ms=int((time.perf_counter() - t0) * 1000),
    )


def _call_local_hf(
    model_name: str,
    messages: list[dict[str, str]],
    max_tokens: int,
    temperature: float,
) -> LLMResponse:
    """Run local 4-bit NF4 Qwen2.5-7B-Instruct (+ optional fine-tuned Sepyant QLoRA adapter) on GPU."""
    t0 = time.perf_counter()
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA GPU unavailable for local 4-bit inference. Run on Colab T4 GPU or set SEPYANT_MODEL_URL.")
    if importlib.util.find_spec("bitsandbytes") is None:
        raise RuntimeError("bitsandbytes missing for 4-bit local model loading.")

    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    base_model_id = os.getenv("LOCAL_HF_MODEL", "Qwen/Qwen2.5-7B-Instruct")
    lora_dir = Path(get_lora_path())
    use_lora = lora_dir.exists() and (lora_dir / "adapter_config.json").exists()
    cache_key = f"{base_model_id}|lora={lora_dir if use_lora else 'none'}"

    if _LOCAL_CACHE["model"] is None or _LOCAL_CACHE["model_key"] != cache_key:
        bnb = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_compute_dtype=torch.float16,
            bnb_4bit_use_double_quant=True,
        )
        tok = AutoTokenizer.from_pretrained(str(lora_dir) if use_lora else base_model_id)
        mdl = AutoModelForCausalLM.from_pretrained(
            base_model_id,
            quantization_config=bnb,
            device_map="auto",
        )
        if use_lora:
            from peft import PeftModel
            mdl = PeftModel.from_pretrained(mdl, str(lora_dir))
        mdl.eval()
        _LOCAL_CACHE["tokenizer"] = tok
        _LOCAL_CACHE["model"] = mdl
        _LOCAL_CACHE["model_key"] = cache_key

    tokenizer = _LOCAL_CACHE["tokenizer"]
    model = _LOCAL_CACHE["model"]
    text = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    inputs = tokenizer([text], return_tensors="pt").to(model.device)
    gen_kwargs: dict[str, Any] = {
        "max_new_tokens": max_tokens,
        "do_sample": temperature > 0,
        "pad_token_id": tokenizer.eos_token_id,
    }
    if temperature > 0:
        gen_kwargs["temperature"] = temperature
        gen_kwargs["top_p"] = 0.9
    with torch.no_grad():
        out = model.generate(**inputs, **gen_kwargs)
    prompt_len = inputs["input_ids"].shape[1]
    new_tokens = out[0][prompt_len:]
    content = tokenizer.decode(new_tokens, skip_special_tokens=True).strip()
    return LLMResponse(
        content=content,
        provider="local_hf",
        model=f"{base_model_id}+sepyant-sqa-lora" if use_lora else base_model_id,
        prompt_tokens=int(prompt_len),
        completion_tokens=int(len(new_tokens)),
        total_tokens=int(prompt_len + len(new_tokens)),
        cost_estimate=0.0,
        latency_ms=int((time.perf_counter() - t0) * 1000),
    )


def _offline_rule_generate(task_type: str, messages: list[dict[str, str]]) -> LLMResponse:
    """Deterministic local rule-engine fallback when no GPU or Colab server is connected."""
    t0 = time.perf_counter()
    user_text = "\n".join(m["content"] for m in messages if m["role"] == "user")
    req_match = re.search(r"Requirement / Specification:\s*(.+?)(?:\n\n[A-Z]|$)", user_text, re.DOTALL)
    req = (req_match.group(1).strip() if req_match else user_text).strip()
    lower = req.lower()

    if task_type == "test_plan_generation":
        # Exact Paradox-dev01/Sepyant TestPlanGenerationSchema
        is_login = "email" in lower and "password" in lower
        scenarios = [
            {
                "title": "Valid Authentication Flow" if is_login else "Primary Functional Happy Path",
                "description": "Verify standard successful execution with valid inputs.",
                "priority": "high",
                "test_cases": [
                    {
                        "title": "Successful login with registered credentials" if is_login else "Successful primary submission",
                        "preconditions": "User account exists and system is reachable",
                        "steps": ["Open target page", "Enter valid inputs", "Submit form"],
                        "test_data": '{"email": "user@example.com", "password": "<VAULT_VALID_PASSWORD>"}' if is_login else '{"input": "valid_payload"}',
                        "expected_result": "Login accepted and authenticated session starts" if is_login else "Action succeeds with confirmation",
                        "priority": "high",
                        "severity": "critical",
                        "test_type": "functional",
                        "needs_verification": False,
                    }
                ],
            },
            {
                "title": "Input Validation & Boundary Enforcement",
                "description": "Verify boundary lengths, missing required fields, and invalid formats.",
                "priority": "high",
                "test_cases": [
                    {
                        "title": "Reject empty required input",
                        "preconditions": "User is on the input page",
                        "steps": ["Leave required field empty", "Submit form"],
                        "test_data": '{"email": "", "password": ""}' if is_login else '{"input": ""}',
                        "expected_result": "Validation error is displayed and submission is blocked",
                        "priority": "high",
                        "severity": "high",
                        "test_type": "negative",
                        "needs_verification": False,
                    },
                    {
                        "title": "Enforce field length boundaries",
                        "preconditions": "User is on the input page",
                        "steps": ["Enter below-min input", "Submit form", "Repeat with above-max input"],
                        "test_data": '{"password_length": "7 and 21"}' if is_login else '{"length": "min-1 / max+1"}',
                        "expected_result": "Out-of-range lengths are rejected with clear validation error",
                        "priority": "high",
                        "severity": "high",
                        "test_type": "boundary",
                        "needs_verification": False,
                    },
                ],
            },
            {
                "title": "Security & Abuse Protection",
                "description": "Verify lockout/rate limiting and injection input resilience.",
                "priority": "critical",
                "test_cases": [
                    {
                        "title": "Account lockout after repeated failed attempts" if is_login else "Reject script/SQL injection payloads",
                        "preconditions": "Target endpoint is active",
                        "steps": ["Submit invalid attempts sequentially" if is_login else "Submit injection payload", "Observe response"],
                        "test_data": '{"attempts": 5}' if is_login else '{"payload": "<script>alert(1)</script>"}',
                        "expected_result": "Account locks after threshold without leaking stack trace",
                        "priority": "critical",
                        "severity": "critical",
                        "test_type": "security",
                        "needs_verification": True,
                    }
                ],
            },
        ]
        payload = {
            "overview": f"Structured QA Test Plan for: {req[:180]}",
            "scope": "Functional positive, negative, boundary value, and security checks.",
            "out_of_scope": "Third-party infrastructure uptime and high-volume load benchmarking.",
            "testing_approach": "Risk-based testing combining Equivalence Partitioning, Boundary Value Analysis, and Error Guessing.",
            "scenarios": scenarios,
            "recommended_case_count": 12,
            "recommendation_reason": "Covers happy path, field boundaries, negative validation, and security/lockout states.",
        }
        content = json.dumps(payload, ensure_ascii=False)
    elif task_type == "requirement_analysis":
        actors = [c.title() for c in ("user", "admin", "customer", "qa engineer", "developer", "guest") if c in lower] or ["End User", "System"]
        rules = [s.strip() for s in re.split(r"[.\n]+", req) if len(s.strip()) > 12][:6]
        val_rules = [r for r in rules if any(k in r.lower() for k in ("must", "valid", "length", "format", "required", "limit", "lock", "character"))]
        ambiguities = []
        if "timeout" not in lower and "session" not in lower:
            ambiguities.append("Session timeout and token expiration behavior is not explicitly specified.")
        if "error message" not in lower and "message" not in lower:
            ambiguities.append("Exact user-facing error copy is not specified.")
        payload = {
            "actors": actors,
            "business_rules": rules or ["Core workflow must process valid inputs and reject invalid states."],
            "validation_rules": val_rules or ["Input fields must validate type, format, and required constraints."],
            "dependencies": ["Session / Auth store", "Backend validation service"],
            "ambiguities": ambiguities,
            "missing_acceptance_criteria": ["Define exact UI/HTTP error messages for all invalid inputs."],
            "risk_areas": ["Authentication / boundary validation edge cases"],
            "user_stories": [{"as_a": actors[0], "i_want": f"to complete: {req[:90]}", "so_that": "the workflow succeeds reliably"}],
            "acceptance_criteria": [{"given": f"{actors[0]} provides valid input", "when": "action is submitted", "then": "system accepts and persists state"}],
            "grounding_tag": "derived",
        }
        content = json.dumps(payload, ensure_ascii=False)
    elif task_type == "test_plan":
        content = json.dumps({
            "title": "Master QA Test Plan",
            "objective": f"Verify functional correctness and edge cases for: {req[:160]}",
            "scope_in": ["Functional positive & negative flows", "Boundary & validation checks", "Security basics"],
            "scope_out": ["External third-party uptime"],
            "test_types": ["Functional", "Negative", "Boundary Value Analysis", "Security"],
            "entry_criteria": ["Requirements reviewed", "Staging build deployed"],
            "exit_criteria": ["All High priority tests executed", "Zero open Critical/High defects"],
            "environments": ["Staging Web (Chromium headless)"],
            "risks_mitigations": [{"risk": "Missed edge cases", "mitigation": "Apply BVA and Error Guessing"}],
            "recommended_case_count": 16,
            "grounding_tag": "derived",
        }, ensure_ascii=False)
    elif task_type == "test_strategy":
        content = json.dumps({
            "strategy_type": "Risk-Based & Technique-Driven QA Strategy",
            "test_pyramid": {"unit": "60%", "api": "25%", "e2e": "15%"},
            "design_techniques": ["Equivalence Partitioning", "Boundary Value Analysis", "Decision Table", "State Transition", "Error Guessing"],
            "automation_approach": "Generate manual cases, verify with evidence, then export POM automation code.",
            "defect_triage_policy": "Group failures by signature, check duplicates, run AI RCA.",
            "quality_gates": ["All PASS results require evidence", "Readiness >= 80"],
            "grounding_tag": "derived",
        }, ensure_ascii=False)
    elif task_type == "test_scenario":
        content = json.dumps({
            "scenarios": [
                {"scenario_id": "SCN_001", "title": "Primary Happy Path", "module": "Core", "description": "Valid end-to-end execution.", "priority": "High", "risk_level": "High", "techniques": ["Equivalence Partitioning"], "recommended_cases": 3, "grounding_tag": "derived"},
                {"scenario_id": "SCN_002", "title": "Validation & Boundary Checks", "module": "Validation", "description": "Min/max boundaries and invalid formats.", "priority": "High", "risk_level": "High", "techniques": ["Boundary Value Analysis"], "recommended_cases": 6, "grounding_tag": "derived"},
                {"scenario_id": "SCN_003", "title": "Security & Lockout Protection", "module": "Security", "description": "Repeated failed attempts and injection probes.", "priority": "High", "risk_level": "Critical", "techniques": ["State Transition", "Error Guessing"], "recommended_cases": 4, "grounding_tag": "derived"},
            ]
        }, ensure_ascii=False)
    elif task_type == "generate_test_cases":
        is_login = "email" in lower and "password" in lower
        cases = (
            [
                {"test_case_id": "TC_001", "title": "Successful login with valid registered credentials", "module": "Authentication", "type": "positive", "technique": "Equivalence Partitioning", "priority": "High", "severity": "Critical", "precondition": "Registered account exists", "steps": ["Open login page", "Enter valid email and password", "Click Login"], "test_data": {"email": "user@example.com", "password": "<VAULT_VALID_PASSWORD>"}, "expected_result": "Login accepted", "expect": {"outcome": "success", "contains": "login accepted"}, "grounding_tag": "derived", "needs_verification": False},
                {"test_case_id": "TC_002", "title": "Login fails with incorrect password", "module": "Authentication", "type": "negative", "technique": "Equivalence Partitioning", "priority": "High", "severity": "High", "precondition": "Registered account exists", "steps": ["Enter registered email", "Enter wrong password", "Click Login"], "test_data": {"email": "user@example.com", "password": "Wrong!Pass99"}, "expected_result": "Error: invalid credentials", "expect": {"outcome": "failure", "contains": "invalid credentials"}, "grounding_tag": "derived", "needs_verification": False},
                {"test_case_id": "TC_003", "title": "Account lockout after 5 failed attempts", "module": "Authentication", "type": "security", "technique": "State Transition", "priority": "High", "severity": "Critical", "precondition": "Account unlocked", "steps": ["Submit wrong password 5 times", "Submit valid password"], "test_data": {"email": "user@example.com", "password": "Wrong!Pass99"}, "expected_result": "Error: account locked for 15 minutes", "expect": {"outcome": "lockout", "contains": "account locked"}, "grounding_tag": "derived", "needs_verification": False},
            ]
            if is_login
            else [
                {"test_case_id": "TC_001", "title": "Verify primary workflow succeeds with valid input", "module": "Core", "type": "positive", "technique": "Equivalence Partitioning", "priority": "High", "severity": "High", "precondition": "System available", "steps": ["Open feature", "Enter valid data", "Submit"], "test_data": {"input": "valid_sample"}, "expected_result": "Operation succeeds", "expect": {"outcome": "success", "contains": None}, "grounding_tag": "derived", "needs_verification": False},
                {"test_case_id": "TC_002", "title": "Verify required fields reject empty submission", "module": "Validation", "type": "negative", "technique": "Boundary Value Analysis", "priority": "High", "severity": "High", "precondition": "Form open", "steps": ["Leave fields empty", "Submit"], "test_data": {"input": ""}, "expected_result": "Error: required field missing", "expect": {"outcome": "failure", "contains": None}, "grounding_tag": "derived", "needs_verification": False},
            ]
        )
        content = json.dumps({"test_cases": cases}, ensure_ascii=False)
    elif task_type == "bug_rca":
        exp = re.search(r'Expected[^:]*:\s*"?([^"\n]+)', user_text)
        expected_str = exp.group(1) if exp else "expected constraint"
        if "lock" in expected_str.lower():
            cause = "Possible cause: failed-attempt lockout threshold may exceed 5 attempts or fail to persist across requests."
            checks = ["Check lockout threshold constant (expected 5).", "Verify failed-attempt counter increments and persists."]
            layer = "auth"
        elif "too long" in expected_str.lower() or "too short" in expected_str.lower():
            cause = "Possible cause: password length validation guard may be bypassed or misconfigured."
            checks = ["Inspect server-side min/max length validation check.", "Confirm no defect/feature flag disables upper bound validation."]
            layer = "validation"
        else:
            cause = f"Possible cause: handler response did not satisfy '{expected_str}', which may indicate a validation ordering or state bug."
            checks = ["Inspect endpoint validation order.", "Check response contract against UI expectations."]
            layer = "backend"
        content = json.dumps({"possible_cause": cause, "suggested_checks": checks, "affected_layer": layer, "confidence": 0.72}, ensure_ascii=False)
    elif task_type == "ai_review":
        parsed = extract_json(user_text)
        cases = parsed if isinstance(parsed, list) else []
        weak = [
            {"test_case_id": c.get("test_case_id", "?"), "issue": "Weak or missing expect.contains assertion", "suggestion": "Add concrete expected text/status"}
            for c in cases
            if not c.get("expect") or (c["expect"].get("outcome") == "failure" and not c["expect"].get("contains"))
        ]
        content = json.dumps({
            "overall_quality_score": max(45, 95 - len(weak) * 5),
            "duplicates": [],
            "coverage_gaps": ["Verify concurrency and session expiry scenarios."],
            "weak_assertions": weak,
            "naming_improvements": [],
            "missing_scenarios": ["Accessibility & cross-browser checks"],
        }, ensure_ascii=False)
    elif task_type == "mind_map":
        content = json.dumps({
            "root": {
                "label": "QA Coverage",
                "category": "root",
                "children": [
                    {"label": "Functional", "category": "module", "children": []},
                    {"label": "BVA & Validation", "category": "module", "children": []},
                    {"label": "Security", "category": "module", "children": []},
                ],
            },
            "mermaid": "mindmap\n  root((QA Coverage))\n    Functional\n    BVA & Validation\n    Security",
        }, ensure_ascii=False)
    else:
        content = (
            "Sepyant Local QA Assistant (offline rule mode — connect your Colab T4 QLoRA model via "
            "SEPYANT_MODEL_URL or run on CUDA GPU for full Sepyant-Qwen2.5-7B-SQA reasoning).\n\n"
            f"Summary: {req[:220]}"
        )

    return LLMResponse(
        content=content,
        provider="offline_rule",
        model="sepyant-rule-engine-v1",
        prompt_tokens=max(1, len(user_text) // 4),
        completion_tokens=max(1, len(content) // 4),
        total_tokens=max(2, (len(user_text) + len(content)) // 4),
        cost_estimate=0.0,
        latency_ms=max(1, int((time.perf_counter() - t0) * 1000)),
    )


def call_provider(
    provider: str,
    model: str,
    endpoint_or_none: str | None,
    messages: list[dict[str, str]],
    task_type: str = "chat",
    max_tokens: int = 2000,
    temperature: float = 0.2,
) -> LLMResponse:
    if provider == "local_hf":
        return _call_local_hf(model, messages, max_tokens, temperature)
    if provider == "remote_gpu":
        if not endpoint_or_none:
            raise RuntimeError("SEPYANT_MODEL_URL is not set for remote_gpu provider.")
        return _call_remote_own_gpu(endpoint_or_none, model, messages, max_tokens, temperature)
    return _offline_rule_generate(task_type, messages)
