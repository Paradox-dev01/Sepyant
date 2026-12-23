import json
import re
from typing import Any

_MD_LINK = re.compile(r"\[([^\]]*)\]\((?:mailto:)?[^)]*\)")


def extract_json(text: str) -> Any:
    """Extract the first valid JSON object or array from raw LLM text."""
    if not text:
        return None
    text = text.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.DOTALL)
    if fence:
        text = fence.group(1).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    for open_ch, close_ch in (("{", "}"), ("[", "]")):
        s, e = text.find(open_ch), text.rfind(close_ch)
        if s != -1 and e > s:
            try:
                return json.loads(text[s : e + 1])
            except json.JSONDecodeError:
                continue
    return None


def strip_markdown_links(value: Any) -> Any:
    if isinstance(value, str):
        return _MD_LINK.sub(r"\1", value)
    if isinstance(value, list):
        return [strip_markdown_links(v) for v in value]
    if isinstance(value, dict):
        return {k: strip_markdown_links(v) for k, v in value.items()}
    return value


def safe_json_loads(raw: str | None, default: Any = None) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return default


def slugify(text: str, max_len: int = 24) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9]+", "_", text).strip("_").upper()
    return (cleaned[:max_len] or "MODULE").strip("_")
