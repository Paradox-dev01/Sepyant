from typing import Any

from backend.database.connection import get_conn, init_db, next_prefixed_id
from backend.utils.crypto import decrypt_secret, encrypt_secret, mask_secret


def store_test_credential(project_id: str, label: str, username: str, password: str, role: str = "standard_user") -> dict[str, Any]:
    """Store isolated test credentials encrypted at rest; never pass raw secrets into LLM prompts."""
    init_db()
    enc = encrypt_secret(password)
    with get_conn() as conn:
        cid = next_prefixed_id(conn, "credential_vault", "cred")
        conn.execute(
            """INSERT INTO credential_vault (id, project_id, label, username, encrypted_secret, role)
               VALUES (?,?,?,?,?,?)
               ON CONFLICT(project_id, label) DO UPDATE SET
                 username=excluded.username, encrypted_secret=excluded.encrypted_secret, role=excluded.role""",
            (cid, project_id, label.strip(), username.strip(), enc, role.strip()),
        )
    return {"project_id": project_id, "label": label, "username": username, "role": role, "masked_secret": mask_secret(password)}


def resolve_test_credential(project_id: str, label: str = "default") -> dict[str, str] | None:
    """Resolve decrypted credentials strictly for execution adapters (never for AI prompts)."""
    init_db()
    with get_conn() as conn:
        row = conn.execute(
            "SELECT username, encrypted_secret, role FROM credential_vault WHERE project_id=? AND label=?",
            (project_id, label),
        ).fetchone()
        if not row and label == "default":
            row = conn.execute(
                "SELECT username, encrypted_secret, role FROM credential_vault WHERE project_id=? ORDER BY id LIMIT 1",
                (project_id,),
            ).fetchone()
    if not row:
        return None
    return {"email": row["username"], "username": row["username"], "password": decrypt_secret(row["encrypted_secret"]), "role": row["role"]}


def list_test_credentials(project_id: str) -> list[dict[str, Any]]:
    init_db()
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT id, project_id, label, username, role, created_at FROM credential_vault WHERE project_id=? ORDER BY id",
            (project_id,),
        ).fetchall()
    return [dict(r) for r in rows]
