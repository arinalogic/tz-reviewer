import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


DB_PATH = os.getenv("DB_PATH", "data/tz_reviewer.db")
Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)


def get_connection():
    # Создает подключение к базе данных с включенными внешними ключами.
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def init_db():
    # Создает таблицы базы данных, если они еще не существуют.
    connection = get_connection()
    try:
        with connection:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS documents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    title TEXT NOT NULL,
                    text TEXT NOT NULL
                )
                """
            )
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS reviews (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    document_id INTEGER NOT NULL REFERENCES documents(id),
                    review_json TEXT NOT NULL,
                    needs_review INTEGER NOT NULL DEFAULT 0,
                    error TEXT
                )
                """
            )
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS audit_runs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    action TEXT NOT NULL,
                    input TEXT,
                    output TEXT,
                    status TEXT NOT NULL,
                    error TEXT,
                    duration_ms INTEGER
                )
                """
            )
    finally:
        connection.close()


def now_utc_iso():
    # Возвращает текущее время в UTC в формате ISO.
    return datetime.now(timezone.utc).isoformat()


def write_audit(action, input=None, output=None, status="ok", error=None, duration_ms=None):
    # Записывает действие в журнал аудита через отдельное подключение.
    connection = get_connection()
    try:
        with connection:
            connection.execute(
                """
                INSERT INTO audit_runs
                    (created_at, action, input, output, status, error, duration_ms)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (now_utc_iso(), action, input, output, status, error, duration_ms),
            )
    finally:
        connection.close()
