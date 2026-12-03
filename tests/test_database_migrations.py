import concurrent.futures
import os
import sqlite3
import subprocess
import sys
import textwrap

import pytest

from database_fixtures import legacy_database, logical_snapshot, unversion
from workbench.database import preservation, status
from workbench.migrations import (
    MigrationError, V1_CHECKSUM, checksum, inspect_schema, migrate, statements,
)
from workbench.store import SCHEMA, Store


def test_frozen_v1_identity_and_sqlite_complete_trigger_statements():
    assert checksum(SCHEMA) == V1_CHECKSUM
    parsed = list(statements("CREATE TABLE x(a); INSERT INTO x VALUES('a;b');"))
    assert len(parsed) == 2
    with sqlite3.connect(":memory:") as db:
        for statement in parsed:
            db.execute(statement)
        assert db.execute("SELECT a FROM x").fetchone()[0] == "a;b"
    with pytest.raises(MigrationError, match="schema_script_incomplete"):
        list(statements("CREATE TABLE incomplete"))


def test_empty_database_adoption_and_idempotent_reopen(tmp_path):
    store = Store(tmp_path / "data")
    before = logical_snapshot(store.path)
    assert status(store.path)["state"] == "current"
    assert status(store.path)["migrations"][0]["checksum"] == V1_CHECKSUM
    assert status(store.path)["integrity"] == {"quick_check_ok": True, "foreign_key_violations": 0}
    Store(tmp_path / "data")
    assert logical_snapshot(store.path) == before
    assert (store.path.stat().st_mode & 0o777) == 0o600
    assert (store.path.parent.stat().st_mode & 0o777) == 0o700


def test_oldest_legacy_columns_and_rows_are_not_rewritten(tmp_path):
    path = legacy_database(tmp_path / "data")
    baseline = tmp_path / "baseline.sqlite3"
    with sqlite3.connect(path) as source, sqlite3.connect(baseline) as target:
        source.backup(target)
    assert status(path)["state"] == "legacy"
    Store(path.parent)
    assert preservation(baseline, path)["original_rows_preserved"] is True
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT kind FROM models").fetchone()[0] == "chat_completions"
        assert db.execute("SELECT run_kind,source_run_id FROM runs").fetchone() == ("execution", None)
        assert db.execute("SELECT error_detail FROM calls").fetchone()[0] == "{}"
        assert db.execute("SELECT status,error,input_tokens FROM calls").fetchone() == (
            "interrupted", "outcome_unknown", None,
        )
        assert db.execute("SELECT COUNT(*) FROM workflow_drafts").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0] == 1
    before = logical_snapshot(path)
    Store(path.parent)
    assert logical_snapshot(path) == before


def test_latest_unversioned_baseline_preserves_candidate_and_unknown_lock(tmp_path):
    store = Store(tmp_path / "data")
    with store.transaction() as db:
        db.execute("INSERT INTO projects VALUES('p','name','goal','.','','time')")
        db.execute("INSERT INTO tasks VALUES('t','p','task','goal','','[]','time')")
        db.execute(
            "INSERT INTO coding_jobs VALUES('same-request','t','hash','input',"
            "'{ \"legacy_optional_field_is_absent\":true }','prepared',NULL,'time')"
        )
        unversion(db)
    before = logical_snapshot(store.path)[1]
    Store(store.path.parent)
    after = logical_snapshot(store.path)[1]
    assert {name: after[name] for name in before} == before


@pytest.mark.parametrize("mutation,code", [
    ("PRAGMA user_version=2", "schema_version_future"),
    ("PRAGMA user_version=-1", "schema_version_invalid"),
    ("PRAGMA user_version=0", "schema_ledger_inconsistent"),
    ("DROP TABLE schema_migrations", "schema_ledger_inconsistent"),
    ("DELETE FROM schema_migrations", "schema_ledger_inconsistent"),
    ("UPDATE schema_migrations SET version=2", "schema_ledger_inconsistent"),
    ("UPDATE schema_migrations SET name='changed'", "schema_migration_identity_changed"),
    ("UPDATE schema_migrations SET checksum='changed'", "schema_migration_identity_changed"),
    ("UPDATE schema_migrations SET applied_at='unknown'", "schema_ledger_inconsistent"),
    ("ALTER TABLE schema_migrations RENAME COLUMN checksum TO other", "schema_ledger_inconsistent"),
    ("DROP TABLE task_plan_nested_roots", "schema_recorded_structure_incomplete"),
    ("ALTER TABLE task_turns DROP COLUMN discarded_at", "schema_recorded_structure_incomplete"),
    ("DROP INDEX events_run_seq", "schema_recorded_structure_incomplete"),
    ("DROP TRIGGER question_dispatch_job_integrity", "schema_recorded_structure_incomplete"),
])
def test_version_or_structure_damage_is_rejected_without_repair(tmp_path, mutation, code):
    path = Store(tmp_path / "data").path
    with sqlite3.connect(path) as db:
        db.execute(mutation)
    before = logical_snapshot(path)
    with pytest.raises(MigrationError, match=code):
        Store(path.parent)
    assert logical_snapshot(path) == before
    with pytest.raises(MigrationError, match=code):
        status(path)
    assert logical_snapshot(path) == before


def test_unrecognized_database_and_future_delete_journal_are_unchanged(tmp_path):
    directory = tmp_path / "data"
    directory.mkdir()
    path = directory / "workbench.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE unrelated(private_value TEXT)")
        db.execute("INSERT INTO unrelated VALUES('must remain')")
    before = logical_snapshot(path)
    with pytest.raises(MigrationError, match="schema_legacy_unrecognized"):
        Store(directory)
    assert logical_snapshot(path) == before
    with sqlite3.connect(path) as db:
        db.execute("PRAGMA user_version=9")
    before = logical_snapshot(path)
    with pytest.raises(MigrationError, match="schema_version_future"):
        Store(directory)
    assert logical_snapshot(path) == before
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA journal_mode").fetchone()[0] == "delete"


def test_migration_needs_an_outer_transaction_and_fixed_definition():
    with sqlite3.connect(":memory:") as db:
        with pytest.raises(MigrationError, match="schema_transaction_required"):
            migrate(db, SCHEMA)
        with pytest.raises(MigrationError, match="schema_migration_definition_changed"):
            inspect_schema(db, SCHEMA + "\n")


def test_concurrent_store_open_has_one_migration_and_one_seed(tmp_path):
    directory = tmp_path / "data"
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        paths = list(pool.map(lambda _: Store(directory).path, range(8)))
    assert len(set(paths)) == 1
    with sqlite3.connect(paths[0]) as db:
        assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM workflow_drafts").fetchone()[0] == 1


def test_separate_processes_admit_one_baseline_migration(tmp_path):
    directory = tmp_path / "data"
    program = "from pathlib import Path; import sys; from workbench.store import Store; Store(Path(sys.argv[1]))"
    processes = [
        subprocess.Popen(
            [sys.executable, "-c", program, str(directory)],
            env={**os.environ, "PYTHONPATH": "."}, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        ) for _ in range(4)
    ]
    try:
        for process in processes:
            _, error = process.communicate(timeout=20)
            assert process.returncode == 0, error.decode()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.communicate(timeout=10)
    with sqlite3.connect(directory / "workbench.sqlite3") as db:
        assert db.execute("SELECT COUNT(*) FROM schema_migrations").fetchone()[0] == 1
        assert db.execute("SELECT COUNT(*) FROM workflow_drafts").fetchone()[0] == 1


CRASH_PROGRAM = textwrap.dedent("""
    import os, sqlite3, sys
    from pathlib import Path
    from workbench.store import SCHEMA, Store
    from workbench.migrations import _expected_schema
    _expected_schema(SCHEMA)
    connect = sqlite3.connect
    marker, action = sys.argv[2:]
    class FaultConnection(sqlite3.Connection):
        def execute(self, sql, *args, **kwargs):
            result = super().execute(sql, *args, **kwargs)
            if marker != "commit" and sql.lstrip().startswith(marker):
                if action == "exit":
                    os._exit(71)
                raise RuntimeError("injected interruption")
            return result
        def commit(self):
            if marker == "commit":
                if action == "after":
                    super().commit()
                os._exit(71)
            return super().commit()
    def fault_connect(*args, **kwargs):
        kwargs["factory"] = FaultConnection
        return connect(*args, **kwargs)
    sqlite3.connect = fault_connect
    Store(Path(sys.argv[1]))
""")


@pytest.mark.parametrize("legacy,marker,action", [
    (False, "CREATE TABLE IF NOT EXISTS projects", "exit"),
    (False, "CREATE TRIGGER IF NOT EXISTS question_dispatch_job_integrity", "exit"),
    (True, "ALTER TABLE models ADD COLUMN kind", "exit"),
    (True, "ALTER TABLE calls ADD COLUMN error_detail", "raise"),
    (True, "CREATE INDEX IF NOT EXISTS runs_task_kind_created", "exit"),
    (False, "CREATE TABLE schema_migrations", "exit"),
    (True, "INSERT INTO schema_migrations", "exit"),
    (False, "PRAGMA user_version=1", "exit"),
    (True, "INSERT OR IGNORE INTO workflow_drafts", "exit"),
    (False, "commit", "before"),
    (True, "commit", "after"),
])
@pytest.mark.parametrize("journal", ["delete", "wal"])
def test_real_process_interruption_is_old_or_complete(tmp_path, legacy, marker, action, journal):
    directory = tmp_path / "data"
    if legacy:
        path = legacy_database(directory)
    else:
        directory.mkdir()
        path = directory / "workbench.sqlite3"
        sqlite3.connect(path).close()
    with sqlite3.connect(path) as db:
        assert db.execute(f"PRAGMA journal_mode={journal}").fetchone()[0] == journal
    before = logical_snapshot(path)
    process = subprocess.run(
        [sys.executable, "-c", CRASH_PROGRAM, str(directory), marker, action],
        env={**os.environ, "PYTHONPATH": "."}, capture_output=True, text=True, timeout=20,
    )
    assert process.returncode == (1 if action == "raise" else 71), process.stderr
    if action == "after":
        assert status(path)["state"] == "current"
    else:
        assert logical_snapshot(path) == before
        assert status(path)["state"] == ("legacy" if legacy else "empty")
    Store(directory)
    assert status(path)["state"] == "current"
    current = logical_snapshot(path)
    Store(directory)
    assert logical_snapshot(path) == current
    assert len(current[1]["schema_migrations"]) == len(current[1]["workflow_drafts"]) == 1
