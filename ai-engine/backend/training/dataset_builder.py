import json
import random
from pathlib import Path
from typing import Any

from backend.ai.prompts import TASK_TEMPLATES, build_system_prompt
from backend.ai.schemas import (
    AiReviewOutput,
    BugRcaOutput,
    FrontendTestPlanGenerationSchema,
    MindMapOutput,
    RequirementAnalysisOutput,
    TestCaseListOutput,
    TestStrategyOutput,
)

DOMAIN_SPECS: list[dict[str, Any]] = [
    {
        "domain": "Authentication & Account Lockout",
        "platform": "playwright",
        "requirement": (
            "Login page: user enters email and password and clicks Login. "
            "Email must be valid format. Password must be 8-20 characters. "
            "After 5 failed attempts the account is locked for 15 minutes."
        ),
        "actors": ["Registered User", "Unregistered Visitor", "Auth Service"],
        "rules": [
            "Email must match valid email syntax before credential verification.",
            "Password length must be between 8 and 20 characters inclusive.",
            "Five consecutive failed login attempts trigger a 15-minute account lock.",
        ],
        "val_rules": ["Email format required", "Password min=8, max=20 characters", "Lockout threshold=5"],
        "ambiguities": ["Whether lockout counter resets on password reset is unspecified."],
        "risks": ["Brute-force bypass if IP/session resets counter", "Information disclosure via distinct error copy"],
        "cases": [
            ("Successful login with valid credentials", "positive", "Equivalence Partitioning", "high", "critical", ["Open login page", "Enter valid email", "Enter valid password", "Click Login"], {"email": "user@example.com", "password": "<VAULT_VALID_PASSWORD>"}, "Login accepted and session established", "success", "login accepted"),
            ("Reject login when password is 7 chars (min-1)", "boundary", "Boundary Value Analysis", "high", "high", ["Enter valid email", "Enter 7-char password", "Click Login"], {"email": "user@example.com", "password": "Aa1!Aa1"}, "Error: password too short", "failure", "password too short"),
            ("Reject login when password is 21 chars (max+1)", "boundary", "Boundary Value Analysis", "high", "high", ["Enter valid email", "Enter 21-char password", "Click Login"], {"email": "user@example.com", "password": "Aa1!Aa1!Aa1!Aa1!Aa1!A"}, "Error: password too long", "failure", "password too long"),
            ("Lock account after 5 consecutive wrong passwords", "security", "State Transition", "high", "critical", ["Submit wrong password 5 times", "Submit valid password"], {"email": "user@example.com", "password": "Wrong!Pass99"}, "Error: account locked for 15 minutes", "lockout", "account locked"),
        ],
    },
    {
        "domain": "E-Commerce Checkout & Promo Codes",
        "platform": "playwright",
        "requirement": (
            "Checkout flow: authenticated buyer reviews cart subtotal, applies optional promo code "
            "(SAVE10 gives 10% off orders >= $50), enters shipping address, and submits payment. "
            "Expired or below-minimum promo codes must be rejected; double-clicking Pay must not double-charge."
        ),
        "actors": ["Buyer", "Payment Gateway", "Inventory Service"],
        "rules": [
            "Promo code SAVE10 applies 10% discount only when cart subtotal >= $50.",
            "Payment submission must be idempotent across duplicate clicks.",
            "Shipping address fields are mandatory before payment submission.",
        ],
        "val_rules": ["Subtotal >= 50.00 for SAVE10", "Required shipping street, city, postal code"],
        "ambiguities": ["Whether tax is computed before or after promo discount is unspecified."],
        "risks": ["Duplicate payment capture on double-click", "Negative total if multiple discounts stack"],
        "cases": [
            ("Apply SAVE10 on $50.00 boundary subtotal", "boundary", "Boundary Value Analysis", "high", "high", ["Add $50 item to cart", "Enter SAVE10", "Click Apply"], {"subtotal": 50.0, "promo": "SAVE10"}, "10% discount ($5.00) applied accurately", "success", None),
            ("Reject SAVE10 on $49.99 subtotal (below minimum)", "boundary", "Boundary Value Analysis", "high", "medium", ["Add $49.99 item to cart", "Enter SAVE10", "Click Apply"], {"subtotal": 49.99, "promo": "SAVE10"}, "Error: minimum order $50 required for promo", "failure", None),
            ("Prevent duplicate charge on rapid double-click Pay", "negative", "Error Guessing", "high", "critical", ["Reach payment step", "Double-click Pay button rapidly"], {"idempotency_key": "idem_001"}, "Single order created; second click ignored or debounced", "success", None),
        ],
    },
    {
        "domain": "Role-Based Access Control & Team Invites",
        "platform": "playwright",
        "requirement": (
            "Organization settings: Owner and Admin can invite team members with roles "
            "(QA Lead, QA Engineer, Developer, Viewer) and revoke access. Viewer and Developer "
            "must receive 403 Forbidden if attempting to invite members or manage billing."
        ),
        "actors": ["Owner", "Admin", "QA Lead", "Developer", "Viewer"],
        "rules": [
            "Only Owner and Admin can invite or remove members.",
            "Viewer and Developer cannot mutate team membership or billing.",
            "Every permission change must be written to the audit log.",
        ],
        "val_rules": ["Role must be one of allowed enum values", "Valid corporate email format"],
        "ambiguities": ["Whether Admin can demote Owner is unspecified."],
        "risks": ["Privilege escalation via direct API POST /invite", "Missing audit trail on revocation"],
        "cases": [
            ("Admin invites QA Engineer with valid email", "positive", "Decision Table", "high", "high", ["Sign in as Admin", "Open Team Settings", "Invite QA Engineer"], {"role": "QA Engineer", "email": "qa@acme.test"}, "Invitation created and audit log recorded", "success", None),
            ("Viewer blocked from inviting new member (403)", "security", "Decision Table", "high", "critical", ["Sign in as Viewer", "POST /api/auth/invite"], {"role": "Admin", "email": "x@acme.test"}, "HTTP 403 Forbidden returned", "failure", None),
        ],
    },
    {
        "domain": "File Upload & Requirement Document Parser",
        "platform": "api",
        "requirement": (
            "Document intake: user uploads PDF, DOCX, or CSV up to 10 MB. "
            "Files larger than 10 MB or executable extensions (.exe, .sh) must be rejected. "
            "Corrupted archives must return a user-friendly 400 validation error without 500 crash."
        ),
        "actors": ["QA Engineer", "Document Parser Service"],
        "rules": [
            "Accepted formats: .pdf, .docx, .csv only.",
            "Maximum file size is 10 MB (10,485,760 bytes).",
            "Executable files and corrupted payloads must fail gracefully with 400.",
        ],
        "val_rules": ["size_bytes <= 10485760", "extension in {pdf, docx, csv}"],
        "ambiguities": ["Encrypted/password-protected PDF handling is unspecified."],
        "risks": ["Zip-bomb or XML entity expansion (XXE) in DOCX parsing", "Unhandled 500 on malformed CSV"],
        "cases": [
            ("Accept 10 MB boundary DOCX file", "boundary", "Boundary Value Analysis", "high", "medium", ["Select valid 10 MB DOCX", "Upload file"], {"filename": "spec.docx", "size_mb": 10}, "Document parsed and saved", "success", None),
            ("Reject 10.1 MB file exceeding limit", "boundary", "Boundary Value Analysis", "high", "medium", ["Select 10.1 MB PDF", "Upload file"], {"filename": "big.pdf", "size_mb": 10.1}, "Error: file exceeds 10 MB limit", "failure", None),
            ("Reject disguised .exe uploaded with content-type spoofing", "security", "Error Guessing", "high", "critical", ["Upload payload.exe renamed or binary header"], {"filename": "malware.exe"}, "Error: unsupported file type", "failure", None),
        ],
    },
    {
        "domain": "Password Reset & Token Expiry",
        "platform": "playwright",
        "requirement": (
            "Forgot password: user submits registered email to receive a single-use reset token valid for 15 minutes. "
            "Expired or already-used tokens must be rejected. Response must not reveal whether an email is registered."
        ),
        "actors": ["User", "Email Service", "Token Store"],
        "rules": [
            "Reset request always returns generic confirmation regardless of email existence.",
            "Reset token expires after 15 minutes and is invalidated after first use.",
        ],
        "val_rules": ["Token TTL = 900s", "New password must meet strength policy"],
        "ambiguities": ["Rate limit per IP/email for repeated reset requests is unspecified."],
        "risks": ["Account enumeration via timing or response text", "Token replay after successful reset"],
        "cases": [
            ("Generic confirmation returned for unregistered email", "security", "Equivalence Partitioning", "high", "high", ["Open Forgot Password", "Submit unknown email"], {"email": "nobody@example.com"}, "Generic message sent without confirming account existence", "success", None),
            ("Reject token reuse after password already reset", "security", "State Transition", "high", "critical", ["Reset password with token", "Replay same token"], {"token": "used_token_123"}, "Error: reset token invalid or expired", "failure", None),
        ],
    },
    {
        "domain": "API Rate Limiting & Pagination",
        "platform": "api",
        "requirement": (
            "GET /api/v1/projects supports page (min 1) and limit (1..100, default 20). "
            "Requests exceeding 60 calls/minute per client must return HTTP 429 with Retry-After header."
        ),
        "actors": ["API Client", "Rate Limiter Middleware"],
        "rules": [
            "limit parameter clamped or rejected outside [1, 100].",
            "Exceeding 60 req/min returns 429 Too Many Requests with Retry-After.",
        ],
        "val_rules": ["page >= 1", "1 <= limit <= 100", "rate <= 60/min"],
        "ambiguities": ["Behavior when page exceeds total pages (empty list vs 404) is unspecified."],
        "risks": ["DoS via limit=1000000 if unvalidated", "Missing Retry-After header on 429"],
        "cases": [
            ("Accept limit=100 upper boundary", "boundary", "Boundary Value Analysis", "medium", "medium", ["Send GET /api/v1/projects?page=1&limit=100"], {"page": 1, "limit": 100}, "HTTP 200 with at most 100 items", "status", None),
            ("Reject limit=101 above maximum", "boundary", "Boundary Value Analysis", "high", "medium", ["Send GET /api/v1/projects?page=1&limit=101"], {"page": 1, "limit": 101}, "HTTP 400 validation error", "failure", None),
            ("Enforce HTTP 429 on 61st request within 60s", "security", "State Transition", "high", "high", ["Send 60 valid requests", "Send 61st request"], {"burst": 61}, "HTTP 429 with Retry-After header", "failure", None),
        ],
    },
]

BUG_RCA_EXAMPLES = [
    {
        "title": "Account is not locked after 5 failed login attempts",
        "steps": ["Open login page", "Submit wrong password 5 times", "Submit valid password"],
        "expected": "account locked",
        "actual": "Login accepted",
        "cases": ["TC_LOGIN_016", "TC_LOGIN_018"],
        "target": {
            "possible_cause": "Possible cause: the failed-attempt lockout counter or threshold configuration may be set higher than 5 attempts, or failed attempts are not persisting across requests.",
            "suggested_checks": [
                "Inspect the lockout threshold constant or config (expected 5 failed attempts).",
                "Verify failed-attempt counter increments and persists across requests before credential check returns.",
                "Verify lockout expiry timestamp comparison uses consistent time units.",
            ],
            "affected_layer": "auth",
            "confidence": 0.82,
        },
    },
    {
        "title": "Password longer than the 20 character limit is not rejected",
        "steps": ["Open login page", "Enter valid email and 21-char password", "Click Login"],
        "expected": "password too long",
        "actual": "Login accepted",
        "cases": ["TC_LOGIN_006"],
        "target": {
            "possible_cause": "Possible cause: the server-side maximum password length validation (> 20 characters) may be skipped, disabled by a flag, or only enforced on the client.",
            "suggested_checks": [
                "Check server-side length validation guard for len(password) > 20.",
                "Verify no feature flag or defect toggle bypasses upper-bound validation.",
                "Add unit test for 20-char and 21-char boundary inputs.",
            ],
            "affected_layer": "validation",
            "confidence": 0.85,
        },
    },
    {
        "title": "Checkout promo code SAVE10 accepted below $50 minimum",
        "steps": ["Add $49.99 item", "Apply SAVE10", "Check discount"],
        "expected": "minimum order $50 error",
        "actual": "Discount $5.00 applied",
        "cases": ["TC_CHK_002"],
        "target": {
            "possible_cause": "Possible cause: the promo threshold comparison may be rounding subtotal up before checking >= 50, or comparing against pre-discount list price rather than cart subtotal.",
            "suggested_checks": [
                "Inspect promo eligibility comparison operator and rounding logic.",
                "Verify subtotal is passed in cents or Decimal without premature rounding.",
            ],
            "affected_layer": "backend",
            "confidence": 0.78,
        },
    },
    {
        "title": "Viewer role able to invoke team invite endpoint",
        "steps": ["Authenticate as Viewer", "POST /api/auth/invite"],
        "expected": "403 Forbidden",
        "actual": "201 Created",
        "cases": ["TC_RBAC_002"],
        "target": {
            "possible_cause": "Possible cause: the invite endpoint may be checking authentication only without verifying the caller's RBAC permission ('member:manage').",
            "suggested_checks": [
                "Check RBAC middleware or permission guard on POST /api/auth/invite.",
                "Review RLS policy or role whitelist for Viewer/Developer roles.",
            ],
            "affected_layer": "auth",
            "confidence": 0.88,
        },
    },
]


def _make_record(system_prompt: str, user_prompt: str, assistant_json_or_text: str, task_type: str) -> dict[str, Any]:
    return {
        "task_type": task_type,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
            {"role": "assistant", "content": assistant_json_or_text},
        ],
    }


def build_sqa_examples() -> list[dict[str, Any]]:
    """Build schema-validated multi-task SQA examples for QLoRA fine-tuning."""
    examples: list[dict[str, Any]] = []

    for spec in DOMAIN_SPECS:
        sys_p = build_system_prompt(spec["platform"])
        req = spec["requirement"]
        domain = spec["domain"]

        # 1. Requirement Analysis
        ra_obj = RequirementAnalysisOutput(
            actors=spec["actors"],
            business_rules=spec["rules"],
            validation_rules=spec["val_rules"],
            dependencies=["Auth/Session Store", "Validation Layer"],
            ambiguities=spec["ambiguities"],
            missing_acceptance_criteria=["Define localized error messages and retry timeouts."],
            risk_areas=spec["risks"],
            user_stories=[{"as_a": spec["actors"][0], "i_want": f"to use {domain}", "so_that": "outcomes match business rules"}],
            acceptance_criteria=[{"given": f"{spec['actors'][0]} submits valid inputs", "when": "action executes", "then": "system succeeds and persists state"}],
            grounding_tag="derived",
        )
        examples.append(_make_record(
            sys_p,
            f"Project: {domain} (platform={spec['platform']})\n\nRequirement / Specification:\n{req}\n\nTask Instructions:\n{TASK_TEMPLATES['requirement_analysis']}",
            ra_obj.model_dump_json(),
            "requirement_analysis",
        ))

        # 2. Frontend TestPlanGenerationSchema (exact Paradox-dev01/Sepyant schema)
        scn_cases = []
        for title, typ, _tech, pri, sev, steps, td, exp, _out, _needle in spec["cases"]:
            scn_cases.append({
                "title": title,
                "preconditions": "Application is running in staging environment",
                "steps": steps,
                "test_data": json.dumps(td, ensure_ascii=False),
                "expected_result": exp,
                "priority": pri,
                "severity": sev,
                "test_type": typ,
                "needs_verification": typ == "security",
            })
        fp_obj = FrontendTestPlanGenerationSchema(
            overview=f"Comprehensive QA test plan for {domain}.",
            scope=f"End-to-end validation of {domain} business rules, boundaries, and security guards.",
            out_of_scope="Third-party infrastructure SLA and stress benchmarking.",
            testing_approach="Risk-based testing with Boundary Value Analysis, Equivalence Partitioning, and State Transition.",
            scenarios=[
                {
                    "title": f"{domain} Core & Boundary Scenarios",
                    "description": f"Covers positive, boundary, and security paths for {domain}.",
                    "priority": "high",
                    "test_cases": scn_cases,
                }
            ],
            recommended_case_count=max(8, len(scn_cases) * 3),
            recommendation_reason=f"Sized to cover {len(spec['rules'])} core business rules and boundary checks.",
        )
        examples.append(_make_record(
            sys_p,
            f"Project: {domain} (platform={spec['platform']})\n\nRequirement / Specification:\n{req}\n\nTask Instructions:\n{TASK_TEMPLATES['test_plan_generation']}",
            fp_obj.model_dump_json(),
            "test_plan_generation",
        ))

        # 3. Test Case Generation (TestCaseListOutput)
        tc_items = []
        for i, (title, typ, tech, pri, sev, steps, td, exp, out, needle) in enumerate(spec["cases"], start=1):
            tc_items.append({
                "test_case_id": f"TC_{i:03d}",
                "title": title,
                "module": domain.split("&")[0].strip(),
                "type": typ,
                "technique": tech,
                "priority": pri.capitalize(),
                "severity": sev.capitalize(),
                "precondition": "System is accessible",
                "steps": steps,
                "test_data": td,
                "expected_result": exp,
                "expect": {"outcome": out, "contains": needle},
                "grounding_tag": "derived",
                "needs_verification": typ == "security",
            })
        tc_obj = TestCaseListOutput(test_cases=tc_items)
        tc_prompt = TASK_TEMPLATES["generate_test_cases"].format(count=len(tc_items), techniques="BVA, EP, State Transition, Security")
        examples.append(_make_record(
            sys_p,
            f"Project: {domain} (platform={spec['platform']})\n\nRequirement / Specification:\n{req}\n\nTask Instructions:\n{tc_prompt}",
            tc_obj.model_dump_json(),
            "generate_test_cases",
        ))

        # 4. Test Strategy & Mind Map
        ts_obj = TestStrategyOutput(
            strategy_type="Risk-Based & Technique-Driven QA Strategy",
            test_pyramid={"unit": "60%", "api": "25%", "e2e": "15%"},
            design_techniques=["Equivalence Partitioning", "Boundary Value Analysis", "State Transition", "Error Guessing"],
            automation_approach=f"Validate critical journeys via {spec['platform']} with strict evidence capture.",
            defect_triage_policy="Group failures by signature, verify evidence, and run AI RCA hypotheses.",
            quality_gates=["100% High-priority pass", "Zero unconfirmed Critical defects"],
            grounding_tag="derived",
        )
        examples.append(_make_record(
            sys_p,
            f"Project: {domain} (platform={spec['platform']})\n\nRequirement / Specification:\n{req}\n\nTask Instructions:\n{TASK_TEMPLATES['test_strategy']}",
            ts_obj.model_dump_json(),
            "test_strategy",
        ))

        mm_obj = MindMapOutput(
            root={
                "label": domain,
                "category": "root",
                "children": [
                    {"label": "Functional", "category": "module", "children": []},
                    {"label": "Boundary & Validation", "category": "module", "children": []},
                    {"label": "Security", "category": "module", "children": []},
                ],
            },
            mermaid=f"mindmap\n  root(({domain}))\n    Functional\n    Boundary & Validation\n    Security",
        )
        examples.append(_make_record(
            sys_p,
            f"Project: {domain} (platform={spec['platform']})\n\nRequirement / Specification:\n{req}\n\nTask Instructions:\n{TASK_TEMPLATES['mind_map']}",
            mm_obj.model_dump_json(),
            "mind_map",
        ))

        # 5. Copilot Chat concise guidance
        examples.append(_make_record(
            sys_p,
            f"Project: {domain}. User: What should we prioritize testing first for this feature?",
            f"Prioritize {spec['risks'][0]} first, then verify the core validation rules ({'; '.join(spec['val_rules'])}). Use Boundary Value Analysis for limits and State Transition tests for security thresholds.",
            "copilot_chat",
        ))

    # 6. Bug RCA examples (anti-hallucination validated)
    for ex in BUG_RCA_EXAMPLES:
        rca_obj = BugRcaOutput.model_validate(ex["target"])
        ev = (
            f"Title: {ex['title']}\n"
            f"Steps: {'; '.join(ex['steps'])}\n"
            f"Expected: \"{ex['expected']}\"\n"
            f"Actual: \"{ex['actual']}\"\n"
            f"Failed test cases: {', '.join(ex['cases'])}"
        )
        examples.append(_make_record(
            build_system_prompt("playwright"),
            f"Task Instructions:\n{TASK_TEMPLATES['bug_rca']}\n\nInput:\n{ev}",
            rca_obj.model_dump_json(),
            "bug_rca",
        ))

    # 7. AI Review examples
    rev_obj = AiReviewOutput(
        overall_quality_score=84,
        duplicates=[],
        coverage_gaps=["Add concurrency and session expiry verification."],
        weak_assertions=[{"test_case_id": "TC_002", "issue": "Generic error check", "suggestion": "Assert exact error copy in expect.contains"}],
        naming_improvements=[],
        missing_scenarios=["Accessibility keyboard-only form submission"],
    )
    examples.append(_make_record(
        build_system_prompt("playwright"),
        f"Task Instructions:\n{TASK_TEMPLATES['ai_review']}\n\nInput:\n" + json.dumps([{"test_case_id": "TC_001", "title": "Login ok", "expect": {"outcome": "success", "contains": "login accepted"}}, {"test_case_id": "TC_002", "title": "Login bad", "expect": {"outcome": "failure", "contains": None}}]),
        rev_obj.model_dump_json(),
        "ai_review",
    ))

    return examples


def export_dataset(out_dir: str | Path, val_ratio: float = 0.18, seed: int = 42) -> dict[str, Any]:
    """Generate stratified train/val JSONL files for QLoRA fine-tuning."""
    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)
    examples = build_sqa_examples()

    # Group by task_type for stratified split (prevents missing task coverage in val)
    by_task: dict[str, list[dict[str, Any]]] = {}
    for ex in examples:
        by_task.setdefault(ex["task_type"], []).append(ex)

    rng = random.Random(seed)
    train_rows: list[dict[str, Any]] = []
    val_rows: list[dict[str, Any]] = []

    for task, rows in sorted(by_task.items()):
        shuffled = list(rows)
        rng.shuffle(shuffled)
        n_val = max(1, int(round(len(shuffled) * val_ratio))) if len(shuffled) >= 3 else 0
        val_rows.extend(shuffled[:n_val])
        train_rows.extend(shuffled[n_val:])

    # Ensure val is non-empty even for small curated datasets
    if not val_rows and len(train_rows) > 4:
        val_rows.append(train_rows.pop())

    train_file = out_path / "sepyant_sqa_train.jsonl"
    val_file = out_path / "sepyant_sqa_val.jsonl"
    train_file.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in train_rows) + "\n", encoding="utf-8")
    val_file.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in val_rows) + "\n", encoding="utf-8")

    return {
        "total": len(examples),
        "train_count": len(train_rows),
        "val_count": len(val_rows),
        "train_file": str(train_file),
        "val_file": str(val_file),
        "tasks": {k: len(v) for k, v in by_task.items()},
    }
