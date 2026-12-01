"""The four new tables remain inside both disposable seed emptiness guards."""

import importlib
from pathlib import Path
import sqlite3
import tempfile

import pytest

from seed_task_detail_fixture import MARKER
from workbench.store import Store


@pytest.mark.parametrize("module", ["seed_task_detail_fixture", "seed_project_references_fixture"])
@pytest.mark.parametrize("table", [
    "question_dispatch_jobs", "question_dispatch_attempts", "dispatch_questions", "dispatch_question_dismissals",
])
def test_new_question_dispatch_rows_prevent_disposable_seed_without_mutation(module, table):
    with tempfile.TemporaryDirectory(prefix="mybot-astryx-workbench.question_guard_", dir="/tmp") as directory:
        root = Path(directory)
        (root / "workspace").mkdir()
        (root / "workspace/README.md").write_text(MARKER, encoding="utf-8")
        store = Store(root / "data")
        records = {
            "question_dispatch_jobs": {
                "request_id": "guard-job", "group_request_id": "guard-job", "task_id": "missing-task",
                "stage": "initial", "candidate_hash": "hash", "input_hash": "input",
                "candidate": "{}", "projection": "{}", "projection_hash": "hash",
                "state": "prepared", "created_at": "fixture",
            },
            "question_dispatch_attempts": {
                "id": "guard-attempt", "request_id": "missing-job", "group_request_id": "missing-group",
                "task_id": "missing-task", "run_id": "missing-run", "worker_key": "alpha",
                "attempt": 1, "input_hash": "input", "model_id": "model", "status": "queued", "created_at": "fixture",
            },
            "dispatch_questions": {
                "id": "guard-question", "task_id": "missing-task", "group_request_id": "missing-group",
                "question_hash": "hash", "worker_key": "alpha", "source_run_id": "missing-run",
                "source_attempt_id": "missing-attempt", "source_agent_id": "missing-agent",
                "source_call_id": "missing-call", "input_hash": "input", "model_id": "model",
                "question": "Question", "reason": "Reason", "state": "pending", "created_at": "fixture",
            },
            "dispatch_question_dismissals": {
                "request_id": "guard-dismissal", "task_id": "missing-task", "group_request_id": "missing-group",
                "question_id": "missing-question", "question_hash": "hash", "state": "applied", "created_at": "fixture",
            },
        }
        record = records[table]
        with sqlite3.connect(store.path) as db:
            assert db.execute("PRAGMA foreign_keys").fetchone()[0] == 0
            db.execute(
                f"INSERT INTO {table}({','.join(record)}) VALUES({','.join('?' for _ in record)})",
                tuple(record.values()),
            )
            before = db.execute(f"SELECT * FROM {table}").fetchall()
        with pytest.raises(ValueError, match="no business records"):
            importlib.import_module(module).seed(directory)
        with sqlite3.connect(store.path) as db:
            assert db.execute(f"SELECT * FROM {table}").fetchall() == before
            assert db.execute("SELECT COUNT(*) FROM projects").fetchone()[0] == 0
            assert db.execute("SELECT COUNT(*) FROM tasks").fetchone()[0] == 0
            assert db.execute("SELECT COUNT(*) FROM runs").fetchone()[0] == 0
