"""Backwards-compatible model facade delegating to Sepyant's multi-provider AIOrchestrator."""

from backend.ai.orchestrator import orchestrator


def generate(messages: list[dict[str, str]], max_new_tokens: int = 512, temperature: float = 0.2) -> str:
    res = orchestrator.run_text(
        "chat",
        messages,
        max_tokens=max_new_tokens,
        temperature=temperature,
    )
    return res.raw_content
