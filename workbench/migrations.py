from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path


CURRENT_VERSION = 1
MIGRATION_NAME = "adopt-workbench-baseline"
# Frozen together with Store.SCHEMA. Future changes need another migration.
V1_CHECKSUM = "d07ec0222d9247b412cc1b8c1cbbbef9844ca19952b6ed1aeaad2eadc069873a"
ADDITIVE_COLUMNS = (
    ("models", "kind", "TEXT NOT NULL DEFAULT 'chat_completions'"),
    ("calls", "error_detail", "TEXT NOT NULL DEFAULT '{}'"),
    ("runs", "source_run_id", "TEXT REFERENCES runs(id)"),
    ("agents", "source_agent_id", "TEXT REFERENCES agents(id)"),
    ("artifacts", "source_artifact_id", "TEXT REFERENCES artifacts(id)"),
    ("runs", "run_kind", "TEXT NOT NULL DEFAULT 'execution'"),
    ("backend_connections", "tested_at", "TEXT"),
    ("backend_connections", "test_status", "TEXT"),
    ("conversation_refs", "messages_checked_at", "TEXT"),
    ("conversation_refs", "messages_has_more", "INTEGER"),
    ("task_turns", "discarded_at", "TEXT"),
    ("task_turns", "discarded_candidate", "TEXT"),
    ("plan_suggestion_jobs", "outcome_unknown", "INTEGER NOT NULL DEFAULT 0"),
)
EXTRA_SQL = (
    "CREATE INDEX IF NOT EXISTS runs_task_kind_created "
    "ON runs(task_id,run_kind,created_at DESC)"
)
LEDGER_SQL = """
CREATE TABLE schema_migrations (
 version INTEGER PRIMARY KEY CHECK(version>=1),
 name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL
)
"""
LEGACY_COLUMNS = {
    "projects": {"id", "name", "goal", "directory", "notes", "created_at"},
    "models": {"id", "name", "endpoint", "model", "key_env", "tested_at", "test_status", "created_at"},
    "tasks": {"id", "project_id", "title", "goal", "acceptance", "files", "created_at"},
    "runs": {"id", "task_id", "request_id", "status", "config", "context", "plan",
             "error", "started_at", "ended_at", "created_at"},
    "agents": {"id", "run_id", "parent_id", "step_key", "role", "title", "objective",
               "model_id", "status", "output", "started_at", "ended_at"},
    "calls": {"id", "run_id", "agent_id", "model_id", "attempt", "status", "requested_model",
              "returned_model", "input_tokens", "output_tokens", "duration_ms", "error",
              "started_at", "ended_at"},
    "artifacts": {"id", "run_id", "agent_id", "title", "kind", "content", "decision", "created_at"},
    "events": {"seq", "id", "run_id", "entity_id", "kind", "actor", "payload", "created_at"},
}


class MigrationError(RuntimeError):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def quote_identifier(name):
    return '"' + name.replace('"', '""') + '"'


def checksum(schema):
    definition = json.dumps(
        [schema, ADDITIVE_COLUMNS, EXTRA_SQL, LEDGER_SQL],
        ensure_ascii=True, separators=(",", ":"),
    )
    return hashlib.sha256(definition.encode("utf-8")).hexdigest()


def statements(script):
    # SQLite recognizes complete triggers and semicolons inside string literals.
    pending = ""
    for character in script:
        pending += character
        if character == ";" and sqlite3.complete_statement(pending):
            yield pending
            pending = ""
    if pending.strip():
        raise MigrationError("schema_script_incomplete")


def _apply_v1(db, schema):
    for statement in statements(schema):
        db.execute(statement)
    for table, column, definition in ADDITIVE_COLUMNS:
        names = {row[1] for row in db.execute(f"PRAGMA table_info({quote_identifier(table)})")}
        if column not in names:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")
    db.execute(EXTRA_SQL)


def _objects(db):
    return {
        row[0]: row[1] for row in db.execute(
            "SELECT name,type FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'"
        )
    }


def _columns(db, table):
    return {row[1] for row in db.execute(f"PRAGMA table_info({quote_identifier(table)})")}


@lru_cache(maxsize=1)
def _expected_schema(schema):
    if checksum(schema) != V1_CHECKSUM:
        raise MigrationError("schema_migration_definition_changed")
    with sqlite3.connect(":memory:") as db:
        _apply_v1(db, schema)
        objects = _objects(db)
        columns = {name: _columns(db, name) for name, kind in objects.items() if kind == "table"}
    db.close()
    return objects, columns


def inspect_schema(db, schema):
    expected_objects, expected_columns = _expected_schema(schema)
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version > CURRENT_VERSION:
        raise MigrationError("schema_version_future")
    if version < 0:
        raise MigrationError("schema_version_invalid")
    objects = _objects(db)
    has_ledger = "schema_migrations" in objects
    if version == 0:
        if has_ledger:
            raise MigrationError("schema_ledger_inconsistent")
        if not objects:
            state = "empty"
        elif any(
            objects.get(table) != "table" or not columns <= _columns(db, table)
            for table, columns in LEGACY_COLUMNS.items()
        ):
            raise MigrationError("schema_legacy_unrecognized")
        else:
            state = "legacy"
        migrations = []
    else:
        if (
            objects.get("schema_migrations") != "table"
            or _columns(db, "schema_migrations") != {"version", "name", "checksum", "applied_at"}
        ):
            raise MigrationError("schema_ledger_inconsistent")
        rows = db.execute(
            "SELECT version,name,checksum,applied_at FROM schema_migrations ORDER BY version"
        ).fetchall()
        if len(rows) != version or [row[0] for row in rows] != list(range(1, version + 1)):
            raise MigrationError("schema_ledger_inconsistent")
        if rows[0][1] != MIGRATION_NAME or rows[0][2] != V1_CHECKSUM:
            raise MigrationError("schema_migration_identity_changed")
        try:
            applied_at = datetime.fromisoformat(rows[0][3])
            if applied_at.utcoffset() is None:
                raise ValueError
        except (TypeError, ValueError):
            raise MigrationError("schema_ledger_inconsistent") from None
        if any(objects.get(name) != kind for name, kind in expected_objects.items()) or any(
            not columns <= _columns(db, table) for table, columns in expected_columns.items()
        ):
            raise MigrationError("schema_recorded_structure_incomplete")
        migrations = [
            dict(zip(("version", "name", "checksum", "applied_at"), row)) for row in rows
        ]
        state = "current"
    return {
        "unit": "database_status", "supported_version": CURRENT_VERSION,
        "database_version": version, "state": state, "migrations": migrations,
    }


def migrate(db, schema):
    if not db.in_transaction:
        raise MigrationError("schema_transaction_required")
    status = inspect_schema(db, schema)
    if status["state"] == "current":
        return
    _apply_v1(db, schema)
    db.execute(LEDGER_SQL)
    db.execute(
        "INSERT INTO schema_migrations(version,name,checksum,applied_at) VALUES(?,?,?,?)",
        (1, MIGRATION_NAME, V1_CHECKSUM, datetime.now(timezone.utc).isoformat()),
    )
    db.execute("PRAGMA user_version=1")
    inspect_schema(db, schema)


def initialize_database(path: Path, schema: str):
    from .workflows import initialize_workflow

    try:
        descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError:
        pass
    else:
        os.close(descriptor)
    db = sqlite3.connect(path, timeout=10)
    try:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE")
        migrate(db, schema)
        initialize_workflow(db)
        db.commit()
        db.execute("PRAGMA journal_mode=WAL")
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()
