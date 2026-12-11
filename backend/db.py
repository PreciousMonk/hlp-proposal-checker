from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator, Optional

from backend.config import (
    DB_PATH,
    DEFAULT_AI_BASE_URL,
    DEFAULT_AI_MODEL,
    DEFAULT_AI_PROVIDER,
    DEFAULT_GEMINI_API_KEY,
    DEFAULT_OPENAI_API_KEY,
    ensure_storage_dirs,
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    ensure_storage_dirs()
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS templates (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                description TEXT NOT NULL,
                filename TEXT NOT NULL,
                file_path TEXT NOT NULL,
                file_type TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0,
                rules_json TEXT NOT NULL,
                sample_summary_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS admin_users (
                username TEXT PRIMARY KEY,
                password_hash TEXT NOT NULL,
                is_default_password INTEGER NOT NULL DEFAULT 1,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS admin_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )


def get_admin_user(username: str) -> Optional[dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT username, password_hash, is_default_password, updated_at FROM admin_users WHERE username = ?",
            (username,),
        ).fetchone()
        return dict(row) if row else None


def upsert_admin_user(username: str, password_hash: str, is_default_password: bool) -> None:
    now = utc_now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO admin_users (username, password_hash, is_default_password, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(username) DO UPDATE SET
                password_hash = excluded.password_hash,
                is_default_password = excluded.is_default_password,
                updated_at = excluded.updated_at
            """,
            (username, password_hash, 1 if is_default_password else 0, now),
        )


def list_templates() -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT id, name, category, description, filename, file_path, file_type,
                   is_default, rules_json, sample_summary_json, created_at, updated_at
            FROM templates
            ORDER BY is_default DESC, created_at ASC
            """
        ).fetchall()
        return [_deserialize_template(dict(r)) for r in rows]


def get_template(template_id: str) -> Optional[dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT id, name, category, description, filename, file_path, file_type,
                   is_default, rules_json, sample_summary_json, created_at, updated_at
            FROM templates
            WHERE id = ?
            """,
            (template_id,),
        ).fetchone()
        return _deserialize_template(dict(row)) if row else None


def insert_template(
    template_id: str,
    name: str,
    category: str,
    description: str,
    filename: str,
    file_path: str,
    file_type: str,
    is_default: bool,
    rules: dict[str, Any],
    sample_summary: dict[str, Any],
) -> dict[str, Any]:
    now = utc_now_iso()
    with get_conn() as conn:
        if is_default:
            conn.execute("UPDATE templates SET is_default = 0")
        conn.execute(
            """
            INSERT INTO templates (
                id, name, category, description, filename, file_path, file_type,
                is_default, rules_json, sample_summary_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                template_id,
                name,
                category,
                description,
                filename,
                file_path,
                file_type,
                1 if is_default else 0,
                json.dumps(rules),
                json.dumps(sample_summary),
                now,
                now,
            ),
        )
    created = get_template(template_id)
    assert created is not None
    return created


def update_template(
    template_id: str,
    *,
    name: Optional[str] = None,
    category: Optional[str] = None,
    description: Optional[str] = None,
    is_default: Optional[bool] = None,
    rules: Optional[dict[str, Any]] = None,
    sample_summary: Optional[dict[str, Any]] = None,
) -> Optional[dict[str, Any]]:
    existing = get_template(template_id)
    if not existing:
        return None
    now = utc_now_iso()
    with get_conn() as conn:
        if is_default is True:
            conn.execute("UPDATE templates SET is_default = 0")
        new_name = name if name is not None else existing["name"]
        new_cat = category if category is not None else existing["category"]
        new_desc = description if description is not None else existing["description"]
        new_default = (1 if is_default else 0) if is_default is not None else (1 if existing["is_default"] else 0)
        new_rules = json.dumps(rules if rules is not None else existing["rules"])
        new_summary = json.dumps(sample_summary if sample_summary is not None else existing["sample_summary"])
        conn.execute(
            """
            UPDATE templates
            SET name = ?, category = ?, description = ?, is_default = ?,
                rules_json = ?, sample_summary_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_name, new_cat, new_desc, new_default, new_rules, new_summary, now, template_id),
        )
    return get_template(template_id)


def delete_template(template_id: str) -> Optional[dict[str, Any]]:
    existing = get_template(template_id)
    if not existing:
        return None
    with get_conn() as conn:
        conn.execute("DELETE FROM templates WHERE id = ?", (template_id,))
        if existing["is_default"]:
            row = conn.execute("SELECT id FROM templates ORDER BY created_at ASC LIMIT 1").fetchone()
            if row:
                conn.execute("UPDATE templates SET is_default = 1 WHERE id = ?", (row["id"],))
    return existing


def _deserialize_template(row: dict[str, Any]) -> dict[str, Any]:
    row["is_default"] = bool(row["is_default"])
    row["rules"] = json.loads(row.pop("rules_json"))
    row["sample_summary"] = json.loads(row.pop("sample_summary_json"))
    return row


def get_all_settings() -> dict[str, str]:
    with get_conn() as conn:
        rows = conn.execute("SELECT key, value FROM admin_settings").fetchall()
        return {r["key"]: r["value"] for r in rows}


def set_settings(pairs: dict[str, str]) -> None:
    with get_conn() as conn:
        for key, value in pairs.items():
            conn.execute(
                """
                INSERT INTO admin_settings (key, value) VALUES (?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """,
                (key, value),
            )


def get_effective_ai_config() -> dict[str, Any]:
    raw = get_all_settings()
    ai_enabled = raw.get("ai_enabled", "true").lower() == "true"
    provider = raw.get("ai_provider", DEFAULT_AI_PROVIDER or "gemini")
    if provider not in ("gemini", "openai_compatible", "disabled"):
        provider = "gemini"

    default_model = DEFAULT_AI_MODEL or ("gemini-2.5-flash" if provider == "gemini" else "gpt-4o-mini")
    model = raw.get("ai_model") or default_model
    base_url = raw.get("ai_base_url") or DEFAULT_AI_BASE_URL or "https://api.openai.com/v1"

    admin_key = raw.get("ai_api_key", "").strip()
    env_key = ""
    if provider == "gemini":
        env_key = DEFAULT_GEMINI_API_KEY.strip()
    elif provider == "openai_compatible":
        env_key = DEFAULT_OPENAI_API_KEY.strip()

    if admin_key:
        effective_key = admin_key
        key_source = "admin_settings"
    elif env_key:
        effective_key = env_key
        key_source = "environment"
    else:
        effective_key = ""
        key_source = "none"

    if effective_key:
        tail = effective_key[-4:] if len(effective_key) > 4 else effective_key
        masked = f"••••{tail}"
    else:
        masked = ""

    return {
        "ai_enabled": ai_enabled and provider != "disabled",
        "ai_provider": provider,
        "ai_model": model,
        "ai_base_url": base_url,
        "api_key": effective_key,
        "has_api_key": bool(effective_key),
        "masked_api_key": masked,
        "key_source": key_source,
    }
