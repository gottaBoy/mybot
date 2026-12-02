"""Both additive acceptance tables participate in exact disposable seed guards."""

import importlib
from pathlib import Path
import sqlite3
import tempfile

import pytest

from seed_task_detail_fixture import MARKER
from workbench.store import Store


@pytest.mark.parametrize("module", ["seed_task_detail_fixture", "seed_project_references_fixture"])
@pytest.mark.parametrize("table", ["task_acceptance_operations", "task_acceptance_decisions"])
def test_acceptance_rows_block_disposable_seed_without_mutation(module, table):
    with tempfile.TemporaryDirectory(prefix="mybot-astryx-workbench.acceptance_guard_", dir="/tmp") as directory:
        root = Path(directory)
        (root / "workspace").mkdir()
        (root / "workspace/README.md").write_text(MARKER, encoding="utf-8")
        store = Store(root / "data")
        with sqlite3.connect(store.path) as db:
            if table == "task_acceptance_operations":
                db.execute("INSERT INTO task_acceptance_operations VALUES(?,?,?,?,?,?,?)",
                           ("guard-request", "missing-task", "{}", "hash", "{}", "hash", "fixture"))
            else:
                db.execute("INSERT INTO task_acceptance_decisions VALUES(?,?,?,?,?,?,?)",
                           ("guard-decision", "missing-request", "missing-task", 1, "{}", "hash", "fixture"))
            before = db.execute(f"SELECT * FROM {table}").fetchall()
        with pytest.raises(ValueError, match="no business records"):
            importlib.import_module(module).seed(directory)
        with sqlite3.connect(store.path) as db:
            assert db.execute(f"SELECT * FROM {table}").fetchall() == before
            assert db.execute("SELECT count(*) FROM projects").fetchone()[0] == 0
