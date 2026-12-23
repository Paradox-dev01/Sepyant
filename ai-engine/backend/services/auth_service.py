import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.utils.crypto import hash_password, verify_password

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "Owner": {"*"},
    "Admin": {"project:*", "artifact:*", "execute:*", "defect:*", "member:manage", "byok:manage", "audit:read"},
    "QA Lead": {"project:write", "artifact:write", "artifact:approve", "execute:run", "defect:write", "audit:read"},
    "QA Engineer": {"project:read", "artifact:write", "execute:run", "defect:write"},
    "Developer": {"project:read", "artifact:read", "defect:read", "defect:update", "execute:read"},
    "Viewer": {"project:read", "artifact:read", "defect:read", "execute:read"},
}


def log_audit(org_id: str, user_id: str, action: str, entity_type: str, entity_id: str, details: dict[str, Any] | None = None) -> None:
    init_db()
    with get_conn() as conn:
        conn.execute(
            "INSERT INTO audit_logs (org_id, user_id, action, entity_type, entity_id, details_json) VALUES (?,?,?,?,?,?)",
            (org_id, user_id, action, entity_type, entity_id, json.dumps(details or {}, ensure_ascii=False)),
        )


def list_audit_logs(org_id: str = "org_001", limit: int = 100) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM audit_logs WHERE org_id=? ORDER BY id DESC LIMIT ?",
            (org_id, limit),
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["details"] = json.loads(d.pop("details_json") or "{}")
        out.append(d)
    return out


def ensure_default_workspace() -> dict[str, Any]:
    """Ensure a default local user/org/subscription exists for immediate single-user IDE use."""
    init_db()
    with get_conn() as conn:
        user = conn.execute("SELECT id, email, name FROM users LIMIT 1").fetchone()
        if not user:
            uid = "user_001"
            conn.execute(
                "INSERT INTO users (id, email, name, password_hash, auth_provider) VALUES (?,?,?,?,?)",
                (uid, "qa@sepyant.local", "Sepyant QA Lead", hash_password("sepyant-local"), "email"),
            )
        else:
            uid = user["id"]

        org = conn.execute("SELECT id, name, owner_id FROM organizations LIMIT 1").fetchone()
        if not org:
            oid = "org_001"
            conn.execute(
                "INSERT INTO organizations (id, name, owner_id) VALUES (?,?,?)",
                (oid, "Sepyant Workspace", uid),
            )
            conn.execute(
                "INSERT INTO teams (id, org_id, name) VALUES (?,?,?)",
                ("team_001", oid, "Core QA"),
            )
            conn.execute(
                "INSERT OR IGNORE INTO team_members (id, team_id, org_id, user_id, role) VALUES (?,?,?,?,?)",
                ("mem_001", "team_001", oid, uid, "Owner"),
            )
            conn.execute(
                "INSERT OR IGNORE INTO subscriptions (id, org_id, plan, credits_remaining) VALUES (?,?,?,?)",
                ("sub_001", oid, "Pro", 25000),
            )
        else:
            oid = org["id"]
    return {"user_id": uid, "org_id": oid}


def register_user(email: str, name: str, password: str, org_name: str | None = None, auth_provider: str = "email") -> dict[str, Any]:
    init_db()
    email = email.strip().lower()
    if not email or "@" not in email:
        raise ValueError("Valid email is required")
    if len(password) < 6:
        raise ValueError("Password must be at least 6 characters")

    with get_conn() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
        if existing:
            raise ValueError("Email already registered")
        uid = next_prefixed_id(conn, "users", "user")
        conn.execute(
            "INSERT INTO users (id, email, name, password_hash, auth_provider) VALUES (?,?,?,?,?)",
            (uid, email, name.strip() or email.split("@")[0], hash_password(password), auth_provider),
        )
        oid = next_prefixed_id(conn, "organizations", "org")
        conn.execute(
            "INSERT INTO organizations (id, name, owner_id) VALUES (?,?,?)",
            (oid, (org_name or f"{name}'s Org").strip(), uid),
        )
        tid = next_prefixed_id(conn, "teams", "team")
        conn.execute("INSERT INTO teams (id, org_id, name) VALUES (?,?,?)", (tid, oid, "Default Team"))
        mid = next_prefixed_id(conn, "team_members", "mem")
        conn.execute(
            "INSERT INTO team_members (id, team_id, org_id, user_id, role) VALUES (?,?,?,?,?)",
            (mid, tid, oid, uid, "Owner"),
        )
        sid = next_prefixed_id(conn, "subscriptions", "sub")
        conn.execute(
            "INSERT INTO subscriptions (id, org_id, plan, credits_remaining) VALUES (?,?,?,?)",
            (sid, oid, "Free", 5000),
        )
    log_audit(oid, uid, "user.register", "user", uid, {"email": email})
    return {"id": uid, "email": email, "name": name, "org_id": oid, "role": "Owner"}


def login_user(email: str, password: str) -> dict[str, Any]:
    init_db()
    with get_conn() as conn:
        user = conn.execute("SELECT * FROM users WHERE email=?", (email.strip().lower(),)).fetchone()
        if not user or not verify_password(password, user["password_hash"]):
            raise PermissionError("Invalid email or password")
        token = secrets.token_urlsafe(32)
        expires = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
        conn.execute("INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)", (token, user["id"], expires))
        mem = conn.execute("SELECT org_id, role FROM team_members WHERE user_id=? LIMIT 1", (user["id"],)).fetchone()
    return {
        "token": token,
        "user": {"id": user["id"], "email": user["email"], "name": user["name"]},
        "org_id": mem["org_id"] if mem else "org_001",
        "role": mem["role"] if mem else "Owner",
    }


def invite_member(org_id: str, actor_user_id: str, email: str, role: str = "QA Engineer") -> dict[str, Any]:
    if role not in ROLE_PERMISSIONS:
        raise ValueError(f"Unsupported role '{role}'")
    if not has_permission(actor_user_id, org_id, "member:manage"):
        raise PermissionError("Actor lacks member:manage permission")
    init_db()
    email = email.strip().lower()
    with get_conn() as conn:
        user = conn.execute("SELECT id, email, name FROM users WHERE email=?", (email,)).fetchone()
        if not user:
            uid = next_prefixed_id(conn, "users", "user")
            conn.execute(
                "INSERT INTO users (id, email, name, password_hash) VALUES (?,?,?,?)",
                (uid, email, email.split("@")[0], hash_password(secrets.token_hex(12))),
            )
        else:
            uid = user["id"]
        team = conn.execute("SELECT id FROM teams WHERE org_id=? LIMIT 1", (org_id,)).fetchone()
        tid = team["id"] if team else "team_001"
        mid = next_prefixed_id(conn, "team_members", "mem")
        conn.execute(
            """INSERT INTO team_members (id, team_id, org_id, user_id, role, status)
               VALUES (?,?,?,?,?,?)
               ON CONFLICT(org_id, user_id) DO UPDATE SET role=excluded.role""",
            (mid, tid, org_id, uid, role, "invited"),
        )
    log_audit(org_id, actor_user_id, "member.invite", "user", uid, {"email": email, "role": role})
    return {"user_id": uid, "email": email, "org_id": org_id, "role": role, "status": "invited"}


def has_permission(user_id: str, org_id: str, permission: str) -> bool:
    init_db()
    with get_conn() as conn:
        row = conn.execute(
            "SELECT role FROM team_members WHERE user_id=? AND org_id=?",
            (user_id, org_id),
        ).fetchone()
    if not row:
        return False
    perms = ROLE_PERMISSIONS.get(row["role"], set())
    if "*" in perms or permission in perms:
        return True
    prefix = permission.split(":", 1)[0] + ":*"
    return prefix in perms


def get_subscription(org_id: str = "org_001") -> dict[str, Any]:
    ensure_default_workspace()
    with get_conn() as conn:
        sub = conn.execute("SELECT * FROM subscriptions WHERE org_id=?", (org_id,)).fetchone()
        usage = conn.execute(
            "SELECT COUNT(*) AS calls, COALESCE(SUM(tokens_used),0) AS tokens, COALESCE(SUM(cost_estimate),0) AS cost FROM ai_usage_log"
        ).fetchone()
    return {
        "subscription": dict(sub) if sub else {"org_id": org_id, "plan": "Pro", "credits_remaining": 25000},
        "ai_usage": dict(usage) if usage else {"calls": 0, "tokens": 0, "cost": 0.0},
    }
