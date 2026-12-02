"""Guarded disposable ADR-0044 browser fixture.

The server serves the root-provided production build and a real FastAPI/
SQLite/Engine/Worker application.  ``/fixture/*`` routes are setup and
inspection helpers only; they are never product APIs and are marker-guarded
to an owned temporary directory.
"""

from __future__ import annotations

import asyncio
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import time

import uvicorn
from fastapi import HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError
from workbench.recovery import fingerprint


TOKEN = "adr0044-task-acceptance-owned-browser"
MARKER = ".adr0044-task-acceptance-owned"
PORT = 4197
FILES = {
    "README.md": "# Acceptance fixture\nADR0044_SELECTED_SOURCE\n",
    "alpha.md": "ADR0044_ALPHA_SOURCE\n",
    "beta.md": "ADR0044_BETA_SOURCE\n",
    "calculator.py": "def add(a, b):\n    return a - b\n",
    "test_calculator.py": (
        "import unittest\n"
        "from calculator import add\n"
        "class Addition(unittest.TestCase):\n"
        "    def test_add(self): self.assertEqual(add(2, 3), 5)\n"
    ),
}


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_root(root: Path, port: int, mode: str) -> None:
    if (
        root.parent != Path("/tmp")
        or not re.fullmatch(r"mybot-task-acceptance\.[A-Za-z0-9_-]+", root.name)
        or root.is_symlink()
        or root.resolve() != root
        or port != PORT
        or mode not in {"fresh", "restart"}
        or not root.is_dir()
        or root.stat().st_uid != os.getuid()
    ):
        raise ValueError("Only the owned ADR-0044 temporary fixture on port 4197 is admitted")
    if mode == "fresh" and any(root.iterdir()):
        raise ValueError("Fresh fixture requires a newly empty owned directory")
    if mode == "restart" and (
        not (root / MARKER).is_file()
        or not secrets.compare_digest((root / MARKER).read_text(), TOKEN)
        or not (root / "data" / "workbench.sqlite3").is_file()
    ):
        raise ValueError("Restart requires this fixture's original marker and SQLite data")
    if mode == "restart" and any((root / path).is_symlink() for path in (
        MARKER, "workspace", "data", "data/workbench.sqlite3", "requests.json", "source-hashes.json",
    )):
        raise ValueError("Owned fixture paths must not be symbolic links")


class AcceptanceBrowserProvider:
    def __init__(self, root: Path):
        self.root = root
        journal = root / "requests.json"
        self.requests = json.loads(journal.read_text()) if journal.exists() else []
        self.delay = 0.01
        self.fail = False

    def save(self):
        (self.root / "requests.json").write_text(
            json.dumps(self.requests, ensure_ascii=False), encoding="utf-8",
        )

    async def complete(self, model, messages, max_tokens):
        prompt = str(messages[-1].get("content", ""))
        item = {
            "index": len(self.requests) + 1,
            "model_id": model["id"],
            "model": model["model"],
            "max_tokens": max_tokens,
            "input_hash": fingerprint(messages),
            "coding": '"previous_test"' in prompt and '"writable"' in prompt,
            "selected_source": "ADR0044_SELECTED_SOURCE" in prompt,
            "alpha_source": "ADR0044_ALPHA_SOURCE" in prompt,
            "beta_source": "ADR0044_BETA_SOURCE" in prompt,
            "started_at": time.time(),
        }
        self.requests.append(item)
        self.save()
        try:
            await asyncio.sleep(self.delay)
            if self.fail:
                raise ProviderError("task_acceptance_fixture_provider_failure")
            if "仅返回 JSON" in prompt and '"tasks"' in prompt:
                text = json.dumps({"tasks": [{
                    "title": "Review fixture",
                    "objective": "Inspect only the explicitly selected fixture evidence.",
                }]})
            elif item["coding"]:
                value = {
                    "summary": "Apply the bounded fixture correction.",
                    "changes": [{
                        "path": "calculator.py",
                        "content": "def add(a, b):\n    return a + b\n",
                    }],
                }
                text = json.dumps(value)
            elif item["alpha_source"]:
                text = "ADR0044_ALPHA_FINAL_REPORT: selected alpha evidence."
            elif item["beta_source"]:
                text = "ADR0044_BETA_FINAL_REPORT: selected beta evidence."
            else:
                text = "ADR0044_FINAL_REPORT: current evidence is reviewable."
            return {
                "text": text,
                "model": model["model"],
                "input_tokens": 17,
                "output_tokens": 13,
                "truncated": False,
            }
        finally:
            item["ended_at"] = time.time()
            self.save()


def build_app(root: Path, port: int, mode: str):
    validate_root(root, port, mode)
    dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
    if (
        os.environ.get("TASK_ACCEPTANCE_FINAL_BUILD_READY") != "1"
        or not (dist / "index.html").is_file()
        or digest(dist / "index.html") != os.environ.get("TASK_ACCEPTANCE_BUILD_HASH")
    ):
        raise ValueError("Root final build/hash gate is required before serving the browser fixture")
    root.chmod(0o700)
    workspace = root / "workspace"
    if mode == "fresh":
        (root / MARKER).write_text(TOKEN, encoding="utf-8")
        (root / MARKER).chmod(0o600)
        workspace.mkdir(mode=0o700)
        for name, body in FILES.items():
            path = workspace / name
            path.write_text(body, encoding="utf-8")
            path.chmod(0o600)
        (root / "source-hashes.json").write_text(json.dumps({
            name: digest(workspace / name) for name in FILES
        }), encoding="utf-8")
    original_hashes = json.loads((root / "source-hashes.json").read_text())
    provider = AcceptanceBrowserProvider(root)
    settings = Settings(root / "data", workspace, access_token=TOKEN, poll_interval=0.01)
    app = create_app(settings, provider)
    app.router.routes = [
        route for route in app.router.routes
        if getattr(route, "path", None) not in {"/", "/assets"}
    ]
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="adr0044-built-assets")

    @app.get("/")
    def frontend():
        return FileResponse(dist / "index.html")

    @app.post("/fixture/failure")
    def failure(body: dict):
        if set(body) != {"enabled"} or type(body["enabled"]) is not bool:
            raise HTTPException(422, "Bounded fixture failure flag required")
        provider.fail = body["enabled"]
        return {"enabled": provider.fail}

    @app.post("/fixture/drift")
    def drift(body: dict):
        if (
            set(body) != {"kind", "id"}
            or body["kind"] not in {"task", "project", "report", "test"}
            or not isinstance(body["id"], str)
        ):
            raise HTTPException(422, "Exact owned drift target required")
        with app.state.store.transaction() as db:
            if body["kind"] == "task":
                changed = db.execute(
                    "UPDATE tasks SET goal=goal||'/owned-drift' WHERE id=?", (body["id"],),
                ).rowcount
            elif body["kind"] == "project":
                changed = db.execute(
                    "UPDATE projects SET notes=notes||'/owned-drift' WHERE id=?", (body["id"],),
                ).rowcount
            elif body["kind"] == "report":
                changed = db.execute(
                    "UPDATE artifacts SET content=content||'/owned-drift' WHERE id=?",
                    (body["id"],),
                ).rowcount
            else:
                changed = db.execute(
                    "UPDATE artifacts SET content=content||'/owned-test-drift' "
                    "WHERE id=? AND kind='test_result'", (body["id"],),
                ).rowcount
        if changed != 1:
            raise HTTPException(404, "Fixture object unavailable")
        return {"changed": True}

    @app.get("/fixture/status")
    def status():
        with closing(sqlite3.connect(
            app.state.store.path.resolve().as_uri() + "?mode=ro", uri=True,
        )) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            tables = {
                "projects", "tasks", "models", "runs", "agents", "calls",
                "artifacts", "events", "task_acceptance_operations",
                "task_acceptance_decisions",
            }
            counts = {}
            for table in tables:
                exists = db.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,),
                ).fetchone()
                counts[table] = db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] if exists else None
            tasks = [dict(row) for row in db.execute(
                "SELECT id,title,project_id FROM tasks ORDER BY created_at,rowid",
            )]
            runs = [dict(row) for row in db.execute(
                "SELECT id,task_id,status,request_id,run_kind,created_at "
                "FROM runs ORDER BY created_at,rowid",
            )]
            artifacts = [dict(row) for row in db.execute(
                "SELECT id,run_id,kind,decision FROM artifacts ORDER BY created_at,rowid",
            )]
        return {
            "fixture": True,
            "runtime": "real FastAPI/SQLite/Engine/Worker; deterministic local responses",
            "requests": provider.requests,
            "counts": counts,
            "tasks": tasks,
            "runs": runs,
            "artifacts": artifacts,
            "original_hashes": original_hashes,
            "current_hashes": {name: digest(workspace / name) for name in FILES},
        }

    return app


def main(arguments):
    if len(arguments) != 3:
        raise ValueError("Usage: task_acceptance_browser_server.py OWNED_EMPTY_TMP_ROOT 4197 fresh|restart")
    root, port, mode = Path(arguments[0]), int(arguments[1]), arguments[2]
    uvicorn.run(build_app(root, port, mode), host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main(sys.argv[1:])
