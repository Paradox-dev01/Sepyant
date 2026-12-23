from dataclasses import dataclass
from typing import Any, Type, TypeVar

from pydantic import BaseModel, ValidationError

from backend.ai.classifier import classify_task
from backend.ai.prompts import TASK_TEMPLATES, build_context_block, build_system_prompt
from backend.ai.providers import LLMResponse, call_provider
from backend.ai.router import resolve_route
from backend.database.connection import get_conn
from backend.utils.json_utils import extract_json, strip_markdown_links

T = TypeVar("T", bound=BaseModel)


@dataclass
class OrchestratorResult:
    data: Any
    raw_content: str
    task_type: str
    provider: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    cost_estimate: float
    latency_ms: int
    attempts: int
    fallback_used: bool = False


def log_ai_usage(
    project_id: str | None,
    task_type: str,
    resp: LLMResponse,
    status: str = "success",
) -> None:
    try:
        with get_conn() as conn:
            conn.execute(
                """INSERT INTO ai_usage_log
                   (project_id, task_type, provider, model_used, prompt_tokens,
                    completion_tokens, tokens_used, cost_estimate, latency_ms, status)
                   VALUES (?,?,?,?,?,?,?,?,?,?)""",
                (
                    project_id,
                    task_type,
                    resp.provider,
                    resp.model,
                    resp.prompt_tokens,
                    resp.completion_tokens,
                    resp.total_tokens,
                    resp.cost_estimate,
                    resp.latency_ms,
                    status,
                ),
            )
    except Exception:
        pass


class AIOrchestrator:
    """Single shared AI Orchestrator used by every Sepyant module (ARCHITECTURE_FULL §5)."""

    def run_structured(
        self,
        task_type: str,
        schema_cls: Type[T],
        user_input: str,
        *,
        project: dict[str, Any] | None = None,
        app_context: dict[str, Any] | None = None,
        requirement_text: str | None = None,
        extra_vars: dict[str, Any] | None = None,
        org_id: str | None = None,
        preferred_provider: str | None = None,
        preferred_model: str | None = None,
        retries: int = 2,
    ) -> OrchestratorResult:
        project_id = project.get("id") if project else None
        platform = project.get("platform", "playwright") if project else "playwright"
        eff_org_id = org_id or (project.get("org_id") if project else None)

        provider, model, api_key, route_spec = resolve_route(
            task_type,
            org_id=eff_org_id,
            preferred_provider=preferred_provider,
            preferred_model=preferred_model,
        )

        template = TASK_TEMPLATES.get(task_type, "")
        if extra_vars and template:
            template = template.format(**extra_vars)
        context_block = build_context_block(
            project=project,
            requirement=requirement_text or user_input,
            app_context=app_context,
        )

        user_prompt = f"{context_block}\n\nTask Instructions:\n{template}\n\nInput:\n{user_input}".strip()
        messages = [
            {"role": "system", "content": build_system_prompt(platform=platform)},
            {"role": "user", "content": user_prompt},
        ]

        last_err = ""
        fallback_used = provider == "offline_rule"
        for attempt in range(1, retries + 2):
            try:
                resp = call_provider(
                    provider,
                    model,
                    api_key,
                    messages,
                    task_type=task_type,
                    max_tokens=route_spec.max_tokens,
                    temperature=route_spec.temperature,
                )
            except Exception as exc:
                last_err = f"Provider {provider} call failed: {exc}"
                if provider != "offline_rule":
                    # Safe fallback to offline rule engine on transient network/auth error if auto-routing
                    if not preferred_provider or preferred_provider == "auto":
                        fallback_used = True
                        resp = call_provider("offline_rule", "sepyant-rule-engine-v1", None, messages, task_type=task_type)
                    else:
                        raise RuntimeError(last_err) from exc
                else:
                    raise

            parsed = extract_json(resp.content)
            if parsed is not None:
                parsed = strip_markdown_links(parsed)
                # Normalize array responses wrapped directly vs object wrapper
                if isinstance(parsed, list) and hasattr(schema_cls, "model_fields"):
                    if "test_cases" in schema_cls.model_fields:
                        parsed = {"test_cases": parsed}
                    elif "scenarios" in schema_cls.model_fields:
                        parsed = {"scenarios": parsed}
                try:
                    validated = schema_cls.model_validate(parsed)
                    log_ai_usage(project_id, task_type, resp, status="success")
                    return OrchestratorResult(
                        data=validated,
                        raw_content=resp.content,
                        task_type=task_type,
                        provider=resp.provider,
                        model=resp.model,
                        prompt_tokens=resp.prompt_tokens,
                        completion_tokens=resp.completion_tokens,
                        total_tokens=resp.total_tokens,
                        cost_estimate=resp.cost_estimate,
                        latency_ms=resp.latency_ms,
                        attempts=attempt,
                        fallback_used=fallback_used,
                    )
                except ValidationError as ve:
                    last_err = str(ve)
            else:
                last_err = "Output did not contain valid JSON."

            log_ai_usage(project_id, task_type, resp, status="validation_retry")
            messages.append({"role": "assistant", "content": resp.content})
            messages.append({
                "role": "user",
                "content": (
                    f"Your previous output failed schema validation with error:\n{last_err}\n"
                    "Return ONLY corrected valid JSON matching the exact schema."
                ),
            })

        raise ValueError(f"AI Orchestrator failed schema validation after {retries + 1} attempts: {last_err}")

    def run_text(
        self,
        task_type: str,
        messages: list[dict[str, str]],
        *,
        project_id: str | None = None,
        org_id: str | None = None,
        preferred_provider: str | None = None,
        preferred_model: str | None = None,
        max_tokens: int | None = None,
        temperature: float | None = None,
    ) -> OrchestratorResult:
        provider, model, api_key, route_spec = resolve_route(
            task_type,
            org_id=org_id,
            preferred_provider=preferred_provider,
            preferred_model=preferred_model,
        )
        fallback_used = provider == "offline_rule"
        try:
            resp = call_provider(
                provider,
                model,
                api_key,
                messages,
                task_type=task_type,
                max_tokens=max_tokens or route_spec.max_tokens,
                temperature=temperature if temperature is not None else route_spec.temperature,
            )
        except Exception:
            if not preferred_provider or preferred_provider == "auto":
                fallback_used = True
                resp = call_provider("offline_rule", "sepyant-rule-engine-v1", None, messages, task_type=task_type)
            else:
                raise
        log_ai_usage(project_id, task_type, resp, status="success")
        return OrchestratorResult(
            data=resp.content,
            raw_content=resp.content,
            task_type=task_type,
            provider=resp.provider,
            model=resp.model,
            prompt_tokens=resp.prompt_tokens,
            completion_tokens=resp.completion_tokens,
            total_tokens=resp.total_tokens,
            cost_estimate=resp.cost_estimate,
            latency_ms=resp.latency_ms,
            attempts=1,
            fallback_used=fallback_used,
        )

    def classify(self, message: str, explicit_task: str | None = None) -> str:
        return classify_task(message, explicit_task=explicit_task)


orchestrator = AIOrchestrator()
