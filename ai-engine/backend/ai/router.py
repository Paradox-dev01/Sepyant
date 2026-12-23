import os
from dataclasses import dataclass
from pathlib import Path

from backend.config import get_lora_path


@dataclass(frozen=True)
class RouteSpec:
    task_type: str
    tier: str
    temperature: float
    max_tokens: int


TASK_ROUTES: dict[str, RouteSpec] = {
    "requirement_analysis": RouteSpec("requirement_analysis", "reasoning", 0.15, 2500),
    "test_plan": RouteSpec("test_plan", "reasoning", 0.2, 2500),
    "test_plan_generation": RouteSpec("test_plan_generation", "reasoning", 0.2, 3500),
    "test_strategy": RouteSpec("test_strategy", "reasoning", 0.2, 2200),
    "test_scenario": RouteSpec("test_scenario", "structured", 0.2, 2500),
    "generate_test_cases": RouteSpec("generate_test_cases", "structured", 0.2, 3200),
    "bug_rca": RouteSpec("bug_rca", "reasoning", 0.15, 1200),
    "ai_review": RouteSpec("ai_review", "reasoning", 0.15, 2000),
    "mind_map": RouteSpec("mind_map", "fast", 0.2, 1800),
    "chat": RouteSpec("chat", "fast", 0.3, 1200),
    "copilot_chat": RouteSpec("copilot_chat", "fast", 0.3, 1000),
}

DEFAULT_ROUTE = RouteSpec("default", "structured", 0.2, 2000)


def _has_cuda_local_hf() -> bool:
    flag = os.getenv("SEPYANT_ENABLE_LOCAL_HF", "").strip().lower()
    if flag in ("0", "false", "no"):
        return False
    try:
        import torch
        if not torch.cuda.is_available():
            return False
        # Auto-enable on GPU runtimes unless explicitly disabled
        return flag in ("1", "true", "yes", "")
    except Exception:
        return False


def _active_local_model_name() -> str:
    base = os.getenv("LOCAL_HF_MODEL", "Qwen/Qwen2.5-7B-Instruct")
    lora_dir = Path(get_lora_path())
    if lora_dir.exists() and (lora_dir / "adapter_config.json").exists():
        return f"{base}+sepyant-sqa-lora"
    return base


def resolve_route(
    task_type: str,
    org_id: str | None = None,
    preferred_provider: str | None = None,
    preferred_model: str | None = None,
) -> tuple[str, str, str | None, RouteSpec]:
    """Route purely to own local QLoRA GPU model, own remote Colab GPU server, or offline rule engine (NO external API keys)."""
    spec = TASK_ROUTES.get(task_type, DEFAULT_ROUTE)
    model_name = preferred_model or _active_local_model_name()

    if preferred_provider and preferred_provider != "auto":
        if preferred_provider == "offline_rule":
            return "offline_rule", "sepyant-rule-engine-v1", None, spec
        if preferred_provider == "local_hf":
            return "local_hf", model_name, None, spec
        if preferred_provider == "remote_gpu":
            return "remote_gpu", model_name, os.getenv("SEPYANT_MODEL_URL", "").strip() or None, spec
        raise ValueError(f"External API provider '{preferred_provider}' is disabled. Use 'local_hf', 'remote_gpu', or 'offline_rule'.")

    default_prov = os.getenv("SEPYANT_DEFAULT_PROVIDER", "auto").strip().lower()
    if default_prov == "offline_rule":
        return "offline_rule", "sepyant-rule-engine-v1", None, spec
    if default_prov == "local_hf":
        return "local_hf", model_name, None, spec
    if default_prov == "remote_gpu":
        url = os.getenv("SEPYANT_MODEL_URL", "").strip()
        if url:
            return "remote_gpu", model_name, url, spec

    # Auto selection: 1) Local GPU QLoRA/Qwen, 2) Own Colab GPU server URL, 3) Offline rule engine
    if _has_cuda_local_hf():
        return "local_hf", model_name, None, spec

    remote_url = os.getenv("SEPYANT_MODEL_URL", "").strip()
    if remote_url:
        return "remote_gpu", model_name, remote_url, spec

    return "offline_rule", "sepyant-rule-engine-v1", None, spec
