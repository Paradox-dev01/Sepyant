import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent


def load_dotenv(env_path: Path | None = None) -> None:
    """Load simple KEY=VALUE lines from .env without overriding existing process env vars."""
    path = env_path or (ROOT_DIR / ".env")
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


load_dotenv()


def get_db_path() -> str:
    default_db = str(ROOT_DIR / "data" / "sepyant.db")
    path = os.getenv("SEPYANT_DB_PATH", default_db)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    return path


def get_artifacts_root() -> Path:
    root = Path(os.getenv("SEPYANT_ARTIFACTS_DIR", str(ROOT_DIR / "data" / "artifacts")))
    root.mkdir(parents=True, exist_ok=True)
    return root


def get_models_root() -> Path:
    root = Path(os.getenv("SEPYANT_MODELS_DIR", str(ROOT_DIR / "models")))
    root.mkdir(parents=True, exist_ok=True)
    return root


def get_lora_path() -> str:
    return os.getenv("SEPYANT_LORA_PATH", str(get_models_root() / "sepyant-sqa-lora"))


def get_master_key() -> str:
    return os.getenv("SEPYANT_MASTER_KEY", "sepyant-local-dev-master-key-32b!")
