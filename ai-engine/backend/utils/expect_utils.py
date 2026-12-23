from typing import Any, Callable

OUTCOMES = {"success", "failure", "lockout", "redirect", "status", "element_visible"}
KNOWN_CONTAINS = {
    "login accepted",
    "invalid credentials",
    "account locked",
    "password too short",
    "password too long",
    "invalid email format",
    "email is required",
    "password is required",
}


def valid_expect(e: Any) -> bool:
    if not isinstance(e, dict) or e.get("outcome") not in OUTCOMES:
        return False
    c = e.get("contains")
    if c is not None and not isinstance(c, str):
        return False
    if e["outcome"] == "success" and c not in (None, "login accepted"):
        # Allow custom domain success text when non-login, reject obvious error needles
        if c and any(err in c.lower() for err in ("error", "invalid", "locked", "too short", "too long")):
            return False
    if e["outcome"] == "failure" and c == "login accepted":
        return False
    return True


def infer_expect(expected_result: str, expected_message_fn: Callable[[str], tuple[str | None, str | None]]) -> dict[str, Any] | None:
    outcome, needle = expected_message_fn(expected_result or "")
    if outcome is None:
        return None
    return {"outcome": outcome, "contains": needle}


def attach_expect(
    cases: list[dict[str, Any]],
    expected_message_fn: Callable[[str], tuple[str | None, str | None]],
) -> list[dict[str, Any]]:
    for tc in cases:
        e = tc.get("expect")
        if valid_expect(e):
            tc.setdefault("expect_source", "declared")
            continue
        inferred = infer_expect(tc.get("expected_result", ""), expected_message_fn)
        tc["expect"] = inferred
        tc["expect_source"] = "inferred" if inferred else "none"
    return cases


def check_strength(tc: dict[str, Any]) -> str:
    e = tc.get("expect")
    if not e:
        return "none"
    if e.get("outcome") == "failure" and e.get("contains") is None:
        return "weak"
    return "inferred" if tc.get("expect_source") == "inferred" else "strong"
