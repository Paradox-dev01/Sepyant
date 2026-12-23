from typing import Any

from backend.utils.test_data_builder import make_password


def boundary_cases_password(min_len: int, max_len: int, prefix: str = "TC_LOGIN_PW") -> list[dict[str, Any]]:
    specs = [
        ("Password length min-1", min_len - 1, "negative", "Error: password too short"),
        ("Password length min", min_len, "boundary", "Login accepted"),
        ("Password length min+1", min_len + 1, "boundary", "Login accepted"),
        ("Password length max-1", max_len - 1, "boundary", "Login accepted"),
        ("Password length max", max_len, "boundary", "Login accepted"),
        ("Password length max+1", max_len + 1, "negative", "Error: password too long"),
    ]
    cases = []
    for i, (title, length, typ, expected) in enumerate(specs, start=1):
        cases.append({
            "test_case_id": f"{prefix}_{i:03d}",
            "title": f"{title} ({length} chars)",
            "module": "Authentication",
            "type": typ,
            "technique": "Boundary Value Analysis",
            "priority": "High",
            "severity": "High",
            "precondition": "User has a registered account and is on the login page",
            "steps": ["Enter the email", "Enter the password", "Click Login"],
            "test_data": {"email": "user@example.com", "password": make_password(length)},
            "expected_result": expected,
            "source": "template",
            "expect": (
                {"outcome": "success", "contains": "login accepted"}
                if expected == "Login accepted"
                else {
                    "outcome": "failure",
                    "contains": "password too short" if "short" in expected else "password too long",
                }
            ),
            "expect_source": "declared",
            "grounding_tag": "derived",
            "needs_verification": False,
        })
    return cases


def email_cases(prefix: str = "TC_LOGIN_EM") -> list[dict[str, Any]]:
    specs = [
        ("Email missing @ symbol", "userexample.com", "Error: invalid email format"),
        ("Email missing domain", "user@", "Error: invalid email format"),
        ("Email with spaces", "us er@example.com", "Error: invalid email format"),
        ("Email empty", "", "Error: email is required"),
    ]
    cases = []
    for i, (title, email, expected) in enumerate(specs, start=1):
        cases.append({
            "test_case_id": f"{prefix}_{i:03d}",
            "title": title,
            "module": "Authentication",
            "type": "negative",
            "technique": "Equivalence Partitioning",
            "priority": "High",
            "severity": "Medium",
            "precondition": "User is on the login page",
            "steps": ["Enter the email", "Enter a valid password", "Click Login"],
            "test_data": {"email": email, "password": make_password(12)},
            "expected_result": expected,
            "source": "template",
            "expect": {
                "outcome": "failure",
                "contains": "email is required" if "required" in expected else "invalid email format",
            },
            "expect_source": "declared",
            "grounding_tag": "derived",
            "needs_verification": False,
        })
    return cases
