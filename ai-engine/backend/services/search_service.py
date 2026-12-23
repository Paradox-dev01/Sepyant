import json
import math
import re
from collections import Counter
from typing import Any

from backend.database.connection import get_conn, init_db
from backend.services import bug_service, project_service as ps, requirement_service
from backend.utils.json_utils import safe_json_loads


def _terms(text: str) -> dict[str, float]:
    words = re.findall(r"[a-z0-9]+", (text or "").lower())
    counts = Counter(words)
    total = sum(counts.values()) or 1
    return {w: round(c / total, 6) for w, c in counts.items()}


def _cos(v1: dict[str, float], v2: dict[str, float]) -> float:
    dot = sum(v1[k] * v2[k] for k in v1.keys() & v2.keys())
    n1 = math.sqrt(sum(v * v for v in v1.values()))
    n2 = math.sqrt(sum(v * v for v in v2.values()))
    return round(dot / (n1 * n2), 4) if n1 and n2 else 0.0


def index_project_knowledge(project_id: str) -> int:
    """Index requirements, test cases, and defects into knowledge_embeddings for Intelligent QA Search."""
    init_db()
    items: list[tuple[str, str, str]] = []
    for r in requirement_service.list_requirements(project_id):
        items.append(("requirement", r["id"], f"{r['title']} {r['raw_content']}"))
    for tc in ps.get_test_cases(project_id):
        items.append(("test_case", tc["test_case_id"], f"{tc['title']} {tc['module']} {tc['expected_result']} {' '.join(tc['steps'])}"))
    for b in bug_service.list_bugs(project_id):
        items.append(("defect", b["bug_id"], f"{b['title']} {b['description']} {b.get('possible_cause', '')}"))

    with get_conn() as conn:
        conn.execute("DELETE FROM knowledge_embeddings WHERE project_id=?", (project_id,))
        for etype, eid, text in items:
            vec = _terms(text)
            conn.execute(
                "INSERT INTO knowledge_embeddings (id, project_id, entity_type, entity_id, text_content, tokens_json) VALUES (?,?,?,?,?,?)",
                (f"emb_{project_id}_{etype}_{eid}", project_id, etype, eid, text[:2000], json.dumps(vec)),
            )
    return len(items)


def search_qa_knowledge(project_id: str, query: str, top_k: int = 10) -> list[dict[str, Any]]:
    """Natural-language Intelligent QA Search across project artifacts."""
    init_db()
    with get_conn() as conn:
        rows = conn.execute("SELECT * FROM knowledge_embeddings WHERE project_id=?", (project_id,)).fetchall()
    if not rows:
        index_project_knowledge(project_id)
        with get_conn() as conn:
            rows = conn.execute("SELECT * FROM knowledge_embeddings WHERE project_id=?", (project_id,)).fetchall()

    q_vec = _terms(query)
    scored = []
    for r in rows:
        vec = safe_json_loads(r["tokens_json"], {})
        sim = _cos(q_vec, vec)
        if sim > 0 or query.lower() in r["text_content"].lower():
            scored.append({
                "entity_type": r["entity_type"],
                "entity_id": r["entity_id"],
                "score": max(sim, 0.25 if query.lower() in r["text_content"].lower() else 0.0),
                "snippet": r["text_content"][:220],
            })
    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:top_k]
