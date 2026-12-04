"""Offline database inspection and private-copy migration rehearsal."""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from contextlib import contextmanager
from pathlib import Path

from .migrations import MigrationError, inspect_schema, quote_identifier
from .store import SCHEMA, Store


@contextmanager
def read_only(path: Path):
    path = path.resolve(strict=True)
    if not path.is_file():
        raise MigrationError("database_file_required")
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=10)
    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        yield db
    finally:
        db.close()


def integrity(db):
    quick_check = all(row[0] == "ok" for row in db.execute("PRAGMA quick_check"))
    violations = sum(1 for _ in db.execute("PRAGMA foreign_key_check"))
    return {"quick_check_ok": quick_check, "foreign_key_violations": violations}


def status(path: Path):
    with read_only(path) as db:
        return {**inspect_schema(db, SCHEMA), "integrity": integrity(db)}


def _private_file(path):
    descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    os.close(descriptor)


def _backup(source, path):
    _private_file(path)
    target = sqlite3.connect(path)
    try:
        source.backup(target)
    finally:
        target.close()


def preservation(before: Path, after: Path):
    with read_only(before) as old, read_only(after) as new:
        tables = [row[0] for row in old.execute(
            "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name"
        )]
        for table in tables:
            name = quote_identifier(table)
            columns = [row[1] for row in old.execute(f"PRAGMA table_info({name})")]
            selected = ",".join(quote_identifier(column) for column in columns)
            query = f"SELECT {selected} FROM {name} ORDER BY {selected}"
            left, right = old.execute(query), new.execute(query)
            while True:
                old_rows, new_rows = left.fetchmany(128), right.fetchmany(128)
                if old_rows != new_rows:
                    return {"original_tables": len(tables), "original_rows_preserved": False}
                if not old_rows:
                    break
    return {"original_tables": len(tables), "original_rows_preserved": True}


def _write_report(path, report):
    descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=True, indent=2)
        handle.write("\n")


def rehearse(source: Path, output: Path):
    with read_only(source) as db:
        source_status = inspect_schema(db, SCHEMA)
        output.mkdir(mode=0o700)
        baseline = output / "baseline.sqlite3"
        try:
            _backup(db, baseline)
        except BaseException:
            _write_report(output / "report.json", {"ok": False, "error": "database_backup_failed"})
            raise
    report = {"unit": "database_rehearsal", "ok": False, "source": source_status}
    try:
        migrated = output / "migrated"
        migrated.mkdir(mode=0o700)
        target = migrated / "workbench.sqlite3"
        with read_only(baseline) as db:
            _backup(db, target)
        Store(migrated)
        report["target"] = status(target)
        report["preservation"] = preservation(baseline, target)
        checks = report["target"]["integrity"]
        report["ok"] = (
            checks["quick_check_ok"] and checks["foreign_key_violations"] == 0
            and report["preservation"]["original_rows_preserved"]
        )
    except (MigrationError, sqlite3.Error, OSError) as exc:
        report["error"] = exc.code if isinstance(exc, MigrationError) else "database_rehearsal_failed"
    _write_report(output / "report.json", report)
    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("status", "rehearse"):
        command = commands.add_parser(name)
        command.add_argument("--database", required=True, type=Path)
        if name == "rehearse":
            command.add_argument("--output", required=True, type=Path)
    diagnostic = commands.add_parser("diagnose")
    diagnostic.add_argument("--database", required=True, type=Path)
    diagnostic.add_argument("--task-id", required=True)
    selector = diagnostic.add_mutually_exclusive_group(required=True)
    selector.add_argument("--run-id")
    selector.add_argument("--request-id")
    args = parser.parse_args(argv)
    if args.command == "diagnose":
        from .recovery_diagnostics import DiagnosticError, read_diagnostic
        try:
            result = read_diagnostic(args.database, args.task_id, args.run_id, args.request_id)
        except (DiagnosticError, OSError) as exc:
            print(json.dumps({"ok": False, "error": exc.code if isinstance(exc, DiagnosticError)
                              else "database_path_unavailable"}))
            return 2
        print(json.dumps(result, ensure_ascii=True))
        return 0
    try:
        result = status(args.database) if args.command == "status" else rehearse(args.database, args.output)
    except (MigrationError, sqlite3.Error, OSError) as exc:
        code = exc.code if isinstance(exc, MigrationError) else (
            "database_path_missing" if isinstance(exc, FileNotFoundError) else
            "database_output_exists" if isinstance(exc, FileExistsError) else "database_operation_failed"
        )
        print(json.dumps({"ok": False, "error": code}))
        return 2
    print(json.dumps(result, ensure_ascii=True))
    if args.command == "rehearse":
        return 0 if result["ok"] else 2
    checks = result["integrity"]
    return 0 if checks["quick_check_ok"] and checks["foreign_key_violations"] == 0 else 2


if __name__ == "__main__":
    sys.exit(main())
