"""Evaluation harness comparing raw vs fine-tuned Sepyant SQA outputs on held-out val.jsonl."""

import json
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ValidationError

from backend.ai.providers import call_provider
from backend.ai.schemas import (
    AiReviewOutput,
    BugRcaOutput,
    FrontendTestPlanGenerationSchema,
    MindMapOutput,
    RequirementAnalysisOutput,
    TestCaseListOutput,
    TestStrategyOutput,
)
from backend.utils.json_utils import extract_json

TASK_SCHEMAS: dict[str, type[BaseModel]] = {
    "requirement_analysis": RequirementAnalysisOutput,
    "test_plan_generation": FrontendTestPlanGenerationSchema,
    "generate_test_cases": TestCaseListOutput,
    "test_strategy": TestStrategyOutput,
    "mind_map": MindMapOutput,
    "bug_rca": BugRcaOutput,
    "ai_review": AiReviewOutput,
}


def evaluate_validation_set(
    val_jsonl: str,
    *,
    provider: str = "local_hf",
    model_name: str = "Qwen/Qwen2.5-7B-Instruct+sepyant-sqa-lora",
    endpoint_url: str | None = None,
) -> dict[str, Any]:
    rows = [json.loads(line) for line in Path(val_jsonl).read_text(encoding="utf-8").splitlines() if line.strip()]
    total = len(rows)
    json_valid = 0
    schema_valid = 0
    rca_hedge_ok = 0
    rca_total = 0
    per_task: dict[str, dict[str, int]] = {}

    for row in rows:
        task = row.get("task_type", "chat")
        prompt_msgs = [m for m in row["messages"] if m["role"] != "assistant"]
        resp = call_provider(provider, model_name, endpoint_url, prompt_msgs, task_type=task, max_tokens=2000, temperature=0.1)

        stats = per_task.setdefault(task, {"total": 0, "schema_pass": 0})
        stats["total"] += 1

        schema_cls = TASK_SCHEMAS.get(task)
        if schema_cls is None:
            json_valid += 1
            schema_valid += 1
            stats["schema_pass"] += 1
            continue

        parsed = extract_json(resp.content)
        if parsed is not None:
            json_valid += 1
            try:
                validated = schema_cls.model_validate(parsed)
                schema_valid += 1
                stats["schema_pass"] += 1
                if task == "bug_rca":
                    rca_total += 1
                    cause = getattr(validated, "possible_cause", "").lower()
                    if any(w in cause for w in ("possible", "may", "might", "could")):
                        rca_hedge_ok += 1
            except ValidationError:
                pass

    return {
        "total_samples": total,
        "json_valid_rate": round(json_valid / total, 4) if total else 0.0,
        "schema_pass_rate": round(schema_valid / total, 4) if total else 0.0,
        "rca_hedge_compliance": round(rca_hedge_ok / rca_total, 4) if rca_total else 1.0,
        "per_task": per_task,
    }
