"""Launch Sepyant Own-Model AI Engine on Colab T4 GPU (no external API keys)."""

import os
import threading
import time

from backend.api.server import create_app


def start_colab_server(port: int = 8000, background: bool = False) -> str:
    os.environ.setdefault("SEPYANT_ENABLE_LOCAL_HF", "true")
    app = create_app()
    if background:
        t = threading.Thread(
            target=lambda: app.run(host="0.0.0.0", port=port, use_reloader=False),
            daemon=True,
        )
        t.start()
        time.sleep(1.5)
        return f"http://127.0.0.1:{port}"
    app.run(host="0.0.0.0", port=port, use_reloader=False)
    return f"http://127.0.0.1:{port}"


if __name__ == "__main__":
    start_colab_server(port=int(os.getenv("SEPYANT_PORT", "8000")), background=False)
