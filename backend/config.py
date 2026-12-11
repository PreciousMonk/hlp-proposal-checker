from __future__ import annotations

import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
SEED_SAMPLES_DIR = Path(__file__).resolve().parent / "seed_samples"

STORAGE_DIR = Path(os.environ.get("HLP_STORAGE_DIR", str(BASE_DIR / "data")))
UPLOADS_DIR = STORAGE_DIR / "templates"
DB_PATH = STORAGE_DIR / "hlp_checker.db"
FRONTEND_DIST_DIR = BASE_DIR / "frontend" / "dist"

ADMIN_USERNAME = os.environ.get("HLP_ADMIN_USERNAME", "admin")
DEFAULT_ADMIN_PASSWORD = os.environ.get("HLP_ADMIN_PASSWORD", "hlp-admin-2026")

# AI defaults from environment (overridden/managed via Admin Settings in SQLite)
DEFAULT_AI_PROVIDER = os.environ.get("AI_PROVIDER", "gemini")
DEFAULT_GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
DEFAULT_OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
DEFAULT_AI_MODEL = os.environ.get("AI_MODEL", "gemini-2.5-flash")
DEFAULT_AI_BASE_URL = os.environ.get("AI_BASE_URL", "https://api.openai.com/v1")

SESSION_COOKIE_NAME = "hlp_admin_session"
SESSION_TTL_SECONDS = int(os.environ.get("HLP_SESSION_TTL_SECONDS", str(7 * 24 * 3600)))
MAX_UPLOAD_BYTES = int(os.environ.get("HLP_MAX_UPLOAD_BYTES", str(20 * 1024 * 1024)))  # 20 MB


def ensure_storage_dirs() -> None:
    STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)


def get_session_secret() -> str:
    env_secret = os.environ.get("HLP_SESSION_SECRET", "").strip()
    if env_secret:
        return env_secret
    ensure_storage_dirs()
    secret_file = STORAGE_DIR / ".secret"
    if secret_file.exists():
        val = secret_file.read_text(encoding="utf-8").strip()
        if val:
            return val
    val = secrets.token_hex(32)
    secret_file.write_text(val, encoding="utf-8")
    try:
        os.chmod(secret_file, 0o600)
    except OSError:
        pass
    return val
