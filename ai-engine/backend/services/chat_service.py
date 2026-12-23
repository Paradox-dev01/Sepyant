from backend.ai.orchestrator import orchestrator
from backend.ai.prompts import build_system_prompt
from backend.services import project_service as ps

MAX_HISTORY = 10


def chat(project_id: str, user_message: str, max_new_tokens: int = 700, temperature: float = 0.3) -> str:
    project = ps.get_project(project_id)
    if not project:
        raise ValueError(f"Unknown project {project_id}")
    if project["status"] != "active":
        raise PermissionError("Project is archived. Chat is disabled.")

    history = ps.get_messages(project_id)[-MAX_HISTORY:]
    cases = ps.get_test_cases(project_id)
    sys_prompt = build_system_prompt(project["platform"]) + (
        f"\nProject '{project['name']}' currently has {len(cases)} saved test cases."
    )
    messages = [{"role": "system", "content": sys_prompt}]
    messages += [{"role": m["role"], "content": m["content"]} for m in history]
    messages.append({"role": "user", "content": user_message})

    res = orchestrator.run_text(
        "chat",
        messages,
        project_id=project_id,
        org_id=project.get("org_id"),
        max_tokens=max_new_tokens,
        temperature=temperature,
    )
    reply = res.raw_content
    ps.add_message(project_id, "user", user_message)
    ps.add_message(project_id, "assistant", reply)
    return reply
