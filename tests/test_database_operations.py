import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

from database_fixtures import legacy_database, logical_snapshot
from workbench import database, migrations
from workbench.database import main, preservation, read_only, rehearse, status
from workbench.store import Store


def test_read_only_status_does_not_construct_store_or_mutate_legacy(tmp_path, monkeypatch):
    path = legacy_database(tmp_path / "data")
    before = logical_snapshot(path)

    def forbidden(*args):
        raise AssertionError("read-only command constructed Store")

    monkeypatch.setattr(database, "Store", forbidden)
    result = status(path)
    assert result["state"] == "legacy" and result["database_version"] == 0
    assert result["migrations"] == []
    assert result["integrity"] == {"quick_check_ok": True, "foreign_key_violations": 0}
    assert logical_snapshot(path) == before
    with read_only(path) as db:
        with pytest.raises(sqlite3.OperationalError, match="readonly"):
            db.execute("CREATE TABLE forbidden(id TEXT)")


def test_read_only_status_missing_path_does_not_create_database(tmp_path, capsys):
    path = tmp_path / "missing.sqlite3"
    assert main(["status", "--database", str(path)]) == 2
    assert json.loads(capsys.readouterr().out) == {"ok": False, "error": "database_path_missing"}
    assert not path.exists()


@pytest.mark.parametrize("current", [False, True])
def test_consistent_backup_private_rehearsal_and_original_rows(tmp_path, current):
    path = Store(tmp_path / "data").path if current else legacy_database(tmp_path / "data")
    before = logical_snapshot(path)
    output = tmp_path / "rehearsal"
    result = rehearse(path, output)
    assert result["ok"] is True
    assert result["target"]["database_version"] == 1
    assert result["target"]["state"] == "current"
    assert result["preservation"]["original_rows_preserved"] is True
    assert logical_snapshot(path) == before
    assert logical_snapshot(output / "baseline.sqlite3") == before
    assert json.loads((output / "report.json").read_text()) == result
    for item in (output, *output.rglob("*")):
        assert item.stat().st_mode & 0o777 == (0o700 if item.is_dir() else 0o600)
    if not current:
        with sqlite3.connect(output / "migrated" / "workbench.sqlite3") as db:
            assert db.execute("SELECT status,error FROM calls").fetchone() == (
                "interrupted", "outcome_unknown",
            )


def test_rehearsal_requires_new_output_and_never_overwrites_baseline(tmp_path, capsys):
    path = legacy_database(tmp_path / "data")
    output = tmp_path / "rehearsal"
    assert rehearse(path, output)["ok"] is True
    baseline = (output / "baseline.sqlite3").read_bytes()
    report = (output / "report.json").read_bytes()
    assert main(["rehearse", "--database", str(path), "--output", str(output)]) == 2
    assert json.loads(capsys.readouterr().out)["error"] == "database_output_exists"
    assert (output / "baseline.sqlite3").read_bytes() == baseline
    assert (output / "report.json").read_bytes() == report


def test_future_version_refusal_creates_no_output_and_never_changes_source(tmp_path, capsys):
    path = legacy_database(tmp_path / "data")
    with sqlite3.connect(path) as db:
        db.execute("PRAGMA user_version=99")
    before = logical_snapshot(path)
    output = tmp_path / "rehearsal"
    assert main(["rehearse", "--database", str(path), "--output", str(output)]) == 2
    assert json.loads(capsys.readouterr().out)["error"] == "schema_version_future"
    assert logical_snapshot(path) == before
    assert not output.exists()


def test_failed_copy_migration_retains_baseline_and_rolls_back_target(tmp_path, monkeypatch):
    path = legacy_database(tmp_path / "data")
    before = logical_snapshot(path)
    status(path)
    output = tmp_path / "rehearsal"
    apply = migrations._apply_v1

    def fail(db, schema):
        apply(db, schema)
        raise migrations.MigrationError("test_interruption")

    monkeypatch.setattr(migrations, "_apply_v1", fail)
    report = rehearse(path, output)
    assert report["ok"] is False and report["error"] == "test_interruption"
    assert json.loads((output / "report.json").read_text()) == report
    assert logical_snapshot(path) == before
    assert logical_snapshot(output / "baseline.sqlite3") == before
    assert logical_snapshot(output / "migrated" / "workbench.sqlite3") == before


def test_integrity_failures_are_separate_from_preservation(tmp_path):
    path = legacy_database(tmp_path / "data")
    with sqlite3.connect(path) as db:
        db.execute("UPDATE tasks SET project_id='missing-project'")
    before = logical_snapshot(path)
    result = rehearse(path, tmp_path / "rehearsal")
    assert result["ok"] is False
    assert result["preservation"]["original_rows_preserved"] is True
    assert result["target"]["integrity"] == {"quick_check_ok": True, "foreign_key_violations": 1}
    assert logical_snapshot(path) == before


@pytest.mark.parametrize("mutation", ["UPDATE runs SET context='changed'", "DELETE FROM extra WHERE rowid=1"])
def test_preservation_detects_changed_rows_and_duplicate_counts(tmp_path, mutation):
    before = legacy_database(tmp_path / "before")
    with sqlite3.connect(before) as db:
        db.execute("CREATE TABLE extra(value TEXT)")
        db.executemany("INSERT INTO extra VALUES(?)", [("duplicate",), ("duplicate",)])
    result = rehearse(before, tmp_path / "rehearsal")
    assert result["ok"] is True
    after = tmp_path / "rehearsal" / "migrated" / "workbench.sqlite3"
    with sqlite3.connect(after) as db:
        db.execute(mutation)
    assert preservation(before, after)["original_rows_preserved"] is False


def test_cli_actual_process_outputs_metadata_only_and_does_not_start_engine(tmp_path):
    path = legacy_database(tmp_path / "data")
    before = logical_snapshot(path)
    result = subprocess.run(
        [sys.executable, "-m", "workbench.database", "status", "--database", str(path)],
        env={**os.environ, "PYTHONPATH": "."}, capture_output=True, text=True, timeout=20,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["state"] == "legacy"
    assert "original notes" not in result.stdout and "original-request" not in result.stdout
    assert logical_snapshot(path) == before
    output = tmp_path / "rehearsal"
    result = subprocess.run(
        [sys.executable, "-m", "workbench.database", "rehearse", "--database", str(path),
         "--output", str(output)],
        env={**os.environ, "PYTHONPATH": "."}, capture_output=True, text=True, timeout=20,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["ok"] is True
    assert logical_snapshot(path) == before


@pytest.mark.parametrize("kind", ["detail", "references"])
def test_disposable_browser_seed_requires_exact_migration_identity(kind):
    from seed_project_references_fixture import seed as references
    from seed_task_detail_fixture import MARKER, seed as detail

    with tempfile.TemporaryDirectory(prefix="mybot-astryx-workbench.migration_", dir="/tmp") as directory:
        root = Path(directory)
        (root / "workspace").mkdir()
        (root / "workspace" / "README.md").write_text(MARKER)
        path = Store(root / "data").path
        with sqlite3.connect(path) as db:
            db.execute("UPDATE schema_migrations SET checksum='substituted'")
        before = logical_snapshot(path)
        with pytest.raises(ValueError, match="migration identity"):
            (detail if kind == "detail" else references)(directory)
        assert logical_snapshot(path) == before
