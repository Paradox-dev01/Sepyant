import json
import os
import re
import time
import urllib.parse
import urllib.request
import uuid
from typing import Any

PASS, FAIL, BLOCKED, INCONCLUSIVE, NOT_RUN = "PASS", "FAIL", "BLOCKED", "INCONCLUSIVE", "NOT RUN"
WRONG_PASSWORD = "Wrong!Pass99"
LOCKOUT_ATTEMPTS = 5


def validate_config(config: dict[str, Any]) -> bool:
    if not config.get("base_url"):
        raise ValueError("config['base_url'] is required")
    return True


def expected_message(expected: str) -> tuple[str | None, str | None]:
    e = (expected or "").lower()
    failure_words = (
        "fail", "error", "invalid", "incorrect", "wrong", "denied",
        "not logged", "unsuccess", "rejected", "locked", "too short", "too long",
    )
    success_words = (
        "logged in", "login accepted", "login success", "successfully log",
        "login is successful", "accepted", "operation succeeds", "confirmation",
    )
    if any(w in e for w in success_words) and not any(w in e for w in failure_words):
        return "success", "login accepted"
    if "lock" in e:
        return "lockout", "account locked"
    if "too short" in e:
        return "failure", "password too short"
    if "too long" in e:
        return "failure", "password too long"
    if "email" in e and any(w in e for w in ("required", "empty", "blank")):
        return "failure", "email is required"
    if "password" in e and any(w in e for w in ("required", "empty", "blank")):
        return "failure", "password is required"
    if "email" in e and any(w in e for w in ("format", "invalid")):
        return "failure", "invalid email format"
    if any(w in e for w in (
        "incorrect password", "wrong password", "invalid credentials",
        "incorrect credentials", "unregistered", "not registered",
        "not found", "email or password",
    )):
        return "failure", "invalid credentials"
    if any(w in e for w in ("fails", "failed", "error", "denied", "rejected", "not logged")):
        return "failure", None
    return None, None


def _reset(base_url: str) -> None:
    try:
        urllib.request.urlopen(urllib.request.Request(base_url.rstrip("/") + "/reset", method="POST"), timeout=5)
    except Exception:
        pass


def _compute_confidence(
    outcome: str | None,
    needle: str | None,
    has_evidence: bool,
    console_errors: list[str],
    network_errors: list[str],
) -> float:
    score = 0.95 if needle else 0.72
    if not has_evidence:
        score -= 0.35
    if console_errors:
        score -= min(0.25, 0.1 * len(console_errors))
    if network_errors:
        score -= min(0.25, 0.1 * len(network_errors))
    return round(max(0.1, min(1.0, score)), 2)


def _http_form_submit(base_url: str, email: str, password: str) -> tuple[int, str]:
    data = urllib.parse.urlencode({"email": email, "password": password}).encode("utf-8")
    req = urllib.request.Request(base_url.rstrip("/") + "/login", data=data, method="POST")
    with urllib.request.urlopen(req, timeout=10) as resp:
        html = resp.read().decode("utf-8", errors="replace")
        status_code = resp.status
    m = re.search(r'<div[^>]*id=["\']msg["\'][^>]*>(.*?)</div>', html, re.IGNORECASE | re.DOTALL)
    msg = re.sub(r"<[^>]+>", "", m.group(1)).strip() if m else html[:200]
    return status_code, msg


def _run_http_fallback_one(config: dict[str, Any], tc: dict[str, Any], evidence_dir: str) -> tuple[Any, ...]:
    """HTTP form-probe execution fallback when Chromium/Playwright binary is unavailable."""
    base_url = config["base_url"]
    creds = config.get("valid_credentials") or {}
    td = tc.get("test_data") or {}
    e = tc.get("expect")
    if e:
        outcome, needle = e["outcome"], e.get("contains")
    else:
        outcome, needle = expected_message(tc.get("expected_result", ""))
    label = needle or ("any error" if outcome == "failure" else None)

    if outcome is None:
        return NOT_RUN, None, "", "Expected outcome too vague to verify automatically", None, None, {}, []

    ev_path = os.path.join(evidence_dir, f'{tc["test_case_id"]}_http_trace.json')
    note = "executed via HTTP form probe (Playwright browser unavailable)"
    steps_trace = []
    console_errors: list[str] = []
    network_errors: list[str] = []

    if outcome == "lockout":
        email = td.get("email") or creds.get("email", "")
        final_pw = creds.get("password", WRONG_PASSWORD)
        early = []
        for i in range(LOCKOUT_ATTEMPTS):
            code, msg = _http_form_submit(base_url, email, WRONG_PASSWORD)
            if i < LOCKOUT_ATTEMPTS - 1:
                early.append(msg)
            if code >= 500:
                network_errors.append(f"HTTP {code}")
        code, actual = _http_form_submit(base_url, email, final_pw)
        too_early = [m for m in early if "locked" in m.lower()]
        ok = (not too_early) and ("account locked" in actual.lower())
        error = "Account locked too early" if too_early else (None if ok else f'Expected {outcome} ({label}), actual: "{actual}"')
        steps_trace.append({"action": "lockout_sequence", "target_element": "#login", "observed_state": actual})
    else:
        email, pw = td.get("email", ""), td.get("password", "")
        if outcome == "success" and (tc.get("source") == "ai" or pw == "<VAULT_VALID_PASSWORD>") and creds:
            email, pw = creds["email"], creds["password"]
            note += "; credentials resolved from vault"
        code, actual = _http_form_submit(base_url, email, pw)
        if code >= 500:
            network_errors.append(f"HTTP {code}")
        a = actual.lower()
        if outcome == "success":
            ok = a.startswith("login accepted")
        elif needle:
            ok = needle in a
        else:
            ok = a.startswith("error")
        error = None if ok else f'Expected {outcome} ({label}), actual: "{actual}"'
        steps_trace.append({"action": "POST /login", "target_element": "#msg", "observed_state": actual})

    with open(ev_path, "w", encoding="utf-8") as f:
        json.dump({"test_case_id": tc["test_case_id"], "actual": actual, "steps_trace": steps_trace, "network_errors": network_errors}, f, indent=2)

    signals = {"dom_message": actual, "console_errors": console_errors, "network_errors": network_errors, "transport": "http_probe"}
    status = PASS if ok else FAIL
    return status, label, actual, error, note, ev_path, signals, steps_trace


def _playwright_submit(page: Any, base_url: str, email: str, password: str) -> str:
    page.goto(base_url)
    page.fill("#email", email)
    page.fill("#password", password)
    page.click("#login")
    page.wait_for_load_state("load")
    page.wait_for_selector("#msg")
    return page.inner_text("#msg").strip()


def _run_playwright_one(page: Any, config: dict[str, Any], tc: dict[str, Any], evidence_dir: str) -> tuple[Any, ...]:
    base_url = config["base_url"]
    creds = config.get("valid_credentials") or {}
    td = tc.get("test_data") or {}
    e = tc.get("expect")
    if e:
        outcome, needle = e["outcome"], e.get("contains")
    else:
        outcome, needle = expected_message(tc.get("expected_result", ""))
    shot = os.path.join(evidence_dir, f'{tc["test_case_id"]}.png')
    label = needle or ("any error" if outcome == "failure" else None)

    if outcome is None:
        return NOT_RUN, None, "", "Expected outcome too vague to verify automatically", None, None, {}, []

    console_errors: list[str] = []
    network_errors: list[str] = []
    page.on("pageerror", lambda err: console_errors.append(str(err)))
    page.on("response", lambda resp: network_errors.append(f"{resp.status} {resp.url}") if resp.status >= 500 else None)

    note = None
    steps_trace = []
    if outcome == "lockout":
        email = td.get("email") or creds.get("email", "")
        final_pw = creds.get("password", WRONG_PASSWORD)
        early = [_playwright_submit(page, base_url, email, WRONG_PASSWORD) for _ in range(LOCKOUT_ATTEMPTS)][:4]
        actual = _playwright_submit(page, base_url, email, final_pw)
        page.screenshot(path=shot)
        note = f"lockout flow: {LOCKOUT_ATTEMPTS} wrong attempts, then final attempt"
        too_early = [m for m in early if "locked" in m.lower()]
        if too_early:
            return FAIL, label, actual, "Account locked too early (before 5 failed attempts)", note, shot, {"console_errors": console_errors, "network_errors": network_errors}, steps_trace
        ok = "account locked" in actual.lower()
    else:
        email, pw = td.get("email", ""), td.get("password", "")
        if outcome == "success" and (tc.get("source") == "ai" or pw == "<VAULT_VALID_PASSWORD>") and creds:
            email, pw = creds["email"], creds["password"]
            note = "credentials resolved from vault"
        actual = _playwright_submit(page, base_url, email, pw)
        page.screenshot(path=shot)
        a = actual.lower()
        if outcome == "success":
            ok = a.startswith("login accepted")
        elif needle:
            ok = needle in a
        else:
            ok = a.startswith("error")
            note = (note + "; " if note else "") + "generic check: any error message accepted"

    steps_trace.append({"action": "submit_login_form", "target_element": "#msg", "observed_state": actual, "screenshot_url": os.path.basename(shot)})
    signals = {"dom_message": actual, "console_errors": console_errors, "network_errors": network_errors, "transport": "playwright"}
    error = None if ok else f'Expected {outcome} ({label}), actual: "{actual}"'
    return (PASS if ok else FAIL), label, actual, error, note, shot, signals, steps_trace


def execute_tests(config: dict[str, Any], test_cases: list[dict[str, Any]], run_root: str) -> tuple[str, list[dict[str, Any]]]:
    validate_config(config)
    base_url = config["base_url"]
    execution_id = f"EXEC_{uuid.uuid4().hex[:8].upper()}"
    run_dir = os.path.join(run_root, execution_id)
    evidence_dir = os.path.join(run_dir, "evidence")
    os.makedirs(evidence_dir, exist_ok=True)

    use_playwright = True
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        use_playwright = False

    results: list[dict[str, Any]] = []
    log_lines: list[str] = []

    if use_playwright:
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                for tc in test_cases:
                    _reset(base_url)
                    context = browser.new_context()
                    page = context.new_page()
                    start = time.time()
                    try:
                        status, needle, actual, error, note, shot, signals, steps_trace = _run_playwright_one(page, config, tc, evidence_dir)
                        if status == PASS and not (shot and os.path.exists(shot)):
                            status, error = BLOCKED, "No evidence captured, cannot mark PASS"
                    except Exception as exc:
                        status, needle, actual, error, note, shot, signals, steps_trace = (
                            BLOCKED, None, "", f"{type(exc).__name__}: {exc}", None, None, {}, []
                        )
                    duration = round(time.time() - start, 2)
                    context.close()
                    ev = [os.path.basename(shot)] if shot and os.path.exists(shot) else []
                    conf = _compute_confidence(None, needle, bool(ev), signals.get("console_errors", []), signals.get("network_errors", []))
                    results.append({
                        "execution_id": execution_id,
                        "test_case_id": tc["test_case_id"],
                        "title": tc["title"],
                        "status": status,
                        "confidence_score": conf,
                        "duration": duration,
                        "expected": needle,
                        "actual": actual,
                        "error": error,
                        "note": note,
                        "signals": signals,
                        "steps_trace": steps_trace,
                        "evidence": ev,
                    })
                    log_lines.append(f'{tc["test_case_id"]} {status} {duration}s conf={conf} actual="{actual}" error={error}')
                browser.close()
        except Exception as exc:
            if config.get("allow_http_fallback", True):
                use_playwright = False
                results.clear()
                log_lines.clear()
            else:
                raise RuntimeError(f"Playwright execution failed: {exc}") from exc

    if not use_playwright:
        if not config.get("allow_http_fallback", True):
            raise RuntimeError("Playwright is not installed. Run `pip install playwright && playwright install chromium`.")
        for tc in test_cases:
            _reset(base_url)
            start = time.time()
            try:
                status, needle, actual, error, note, ev_path, signals, steps_trace = _run_http_fallback_one(config, tc, evidence_dir)
            except Exception as exc:
                status, needle, actual, error, note, ev_path, signals, steps_trace = (
                    BLOCKED, None, "", f"{type(exc).__name__}: {exc}", None, None, {}, []
                )
            duration = round(time.time() - start, 2)
            ev = [os.path.basename(ev_path)] if ev_path and os.path.exists(ev_path) else []
            conf = _compute_confidence(None, needle, bool(ev), signals.get("console_errors", []), signals.get("network_errors", []))
            results.append({
                "execution_id": execution_id,
                "test_case_id": tc["test_case_id"],
                "title": tc["title"],
                "status": status,
                "confidence_score": conf,
                "duration": duration,
                "expected": needle,
                "actual": actual,
                "error": error,
                "note": note,
                "signals": signals,
                "steps_trace": steps_trace,
                "evidence": ev,
            })
            log_lines.append(f'{tc["test_case_id"]} {status} {duration}s conf={conf} actual="{actual}" error={error}')

    with open(os.path.join(run_dir, "execution.log"), "w", encoding="utf-8") as f:
        f.write("\n".join(log_lines))
    with open(os.path.join(run_dir, "results.json"), "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    return execution_id, results


def collect_results(run_dir: str) -> list[dict[str, Any]]:
    with open(os.path.join(run_dir, "results.json"), encoding="utf-8") as f:
        return json.load(f)
