import re
import socket
import threading
import time
from flask import Flask, request

PAGE = """<!doctype html><html><body>
<h2>Demo Login</h2>
<form method="post" action="/login">
  <input id="email" name="email" placeholder="email">
  <input id="password" name="password" type="password" placeholder="password">
  <button id="login" type="submit">Login</button>
</form>
<div id="msg">{msg}</div>
</body></html>"""

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
USER = {"email": "user@example.com"}
STATE = {"fails": 0, "locked_until": 0.0}
DEFECTS = {"lockout_after": 5, "skip_max_len": False}
_LOCK = threading.Lock()


def create_app(valid_password_fn):
    app = Flask(__name__)

    @app.get("/")
    def index():
        return PAGE.format(msg="")

    @app.post("/reset")
    def reset():
        with _LOCK:
            STATE["fails"], STATE["locked_until"] = 0, 0.0
        return "ok"

    @app.post("/login")
    def login():
        email = request.form.get("email", "")
        pw = request.form.get("password", "")
        with _LOCK:
            if time.time() < STATE["locked_until"]:
                return PAGE.format(msg="Error: account locked for 15 minutes")
            if not email:
                return PAGE.format(msg="Error: email is required")
            if not EMAIL_RE.match(email):
                return PAGE.format(msg="Error: invalid email format")
            if len(pw) < 8:
                return PAGE.format(msg="Error: password too short")
            if len(pw) > 20 and not DEFECTS["skip_max_len"]:
                return PAGE.format(msg="Error: password too long")
            if email == USER["email"] and valid_password_fn(pw):
                STATE["fails"] = 0
                return PAGE.format(msg="Login accepted")
            STATE["fails"] += 1
            if STATE["fails"] >= DEFECTS["lockout_after"]:
                STATE["locked_until"] = time.time() + 900
                return PAGE.format(msg="Error: account locked for 15 minutes")
            return PAGE.format(msg="Error: invalid credentials")

    return app


def _port_open(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", port)) == 0


def start(port: int = 5000, defects: dict | None = None) -> str:
    DEFECTS.update(defects or {})
    if _port_open(port):
        return f"http://127.0.0.1:{port}"
    app = create_app(lambda pw: re.fullmatch(r"(Aa1!)*(A|Aa|Aa1)?", pw) is not None)
    t = threading.Thread(target=lambda: app.run(port=port, use_reloader=False), daemon=True)
    t.start()
    for _ in range(25):
        if _port_open(port):
            break
        time.sleep(0.2)
    return f"http://127.0.0.1:{port}"
