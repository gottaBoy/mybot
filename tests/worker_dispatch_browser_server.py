"""Disposable C02 worker-dispatch browser fixture.

The HTTP application, SQLite store, engine and worker harness are real. Model
responses are deterministic local fixtures and never contact a paid endpoint.
"""

from __future__ import annotations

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


TOKEN = "c02-worker-dispatch-browser-fixture"
ROOT_PATTERN = r"mybot-worker-dispatch\.[A-Za-z0-9_-]+"
TABLES = (
    "projects",
    "tasks",
    "models",
    "runs",
    "agents",
    "calls",
    "artifacts",
    "events",
    "worker_dispatch_jobs",
    "worker_dispatch_attempts",
)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_root(root: Path, port: int, token: str) -> None:
    if (
        root.parent != Path("/tmp")
        or not re.fullmatch(ROOT_PATTERN, root.name)
        or root.is_symlink()
        or root.resolve() != root
        or not secrets.compare_digest(token, TOKEN)
        or not 1024 <= port <= 65535
        or port in {4180, 5173}
    ):
        raise ValueError("Only a fresh disposable C02 fixture is admitted")
    if root.exists() and (
        not root.is_dir()
        or root.stat().st_uid != os.getuid()
        or any(root.iterdir())
    ):
        raise ValueError("The C02 fixture root must be newly empty")


class BrowserWorkerProvider:
    """Deterministic provider seam with overlap and unknown controls."""

    def __init__(self):
        self.mode = "success"
        self.delay = 0.18
        self.requests: list[dict] = []
        self._active = 0
        self.peak_active = 0

    async def complete(self, model, messages, max_tokens):
        prompt = messages[-1].get("content", "")
        key = "alpha" if "OBJECTIVE_ALPHA" in prompt else "beta"
        started = time.time()
        self._active += 1
        self.peak_active = max(self.peak_active, self._active)
        selected_markers = (
            {"ALPHA_SELECTED_SOURCE", "中文选中资料"}
            if key == "alpha"
            else {"BETA_SELECTED_SOURCE"}
        )
        item = {
            "key": key,
            "model_id": model.get("id"),
            "model": model.get("model"),
            "kind": model.get("kind"),
            "max_tokens": max_tokens,
            "input_hash": None,
            "selected_files": [
                path for path in ("alpha.md", "beta.md", "中文资料.md")
                if f"FILE {path}" in prompt
            ],
            "selected_source_bodies": [
                marker for marker in ("ALPHA_SELECTED_SOURCE", "BETA_SELECTED_SOURCE", "中文选中资料")
                if marker in prompt
            ],
            "other_source_bodies": [
                marker for marker in ("ALPHA_SELECTED_SOURCE", "BETA_SELECTED_SOURCE", "中文选中资料")
                if marker in prompt and marker not in selected_markers
            ],
            "started_at": started,
        }
        self.requests.append(item)
        try:
            import asyncio

            await asyncio.sleep(self.delay)
            if self.mode == "partial_unknown" and key == "alpha":
                raise ProviderError("provider_http_503")
            return {
                "text": (
                    f"Fixture {key} report: selected evidence only; "
                    "no tests were executed and human review remains pending."
                ),
                "model": model["model"],
                "input_tokens": 21,
                "output_tokens": 17,
                "truncated": False,
            }
        finally:
            item["ended_at"] = time.time()
            self._active -= 1


def build_app(root: Path, port: int, production: bool):
    validate_root(root, port, TOKEN)
    root.mkdir(mode=0o700, exist_ok=True)
    root.chmod(0o700)
    workspace = root / "workspace"
    workspace.mkdir(mode=0o700)
    files = {
        "alpha.md": "# Alpha\nALPHA_SELECTED_SOURCE\n",
        "beta.md": "# Beta\nBETA_SELECTED_SOURCE\n",
        "中文资料.md": "# 中文\n中文选中资料\n",
    }
    for name, content in files.items():
        (workspace / name).write_text(content, encoding="utf-8")
        (workspace / name).chmod(0o400)
    initial_hashes = {name: digest(workspace / name) for name in files}

    provider = BrowserWorkerProvider()
    settings = Settings(
        root / "data",
        workspace,
        poll_interval=0.01,
        access_token=TOKEN,
    )
    app = create_app(settings, provider)
    app.state.worker_fixture = provider
    app.state.worker_fixture_initial_hashes = initial_hashes

    if production:
        dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
        if not (dist / "index.html").is_file():
            raise RuntimeError("Build frontend before requesting the C02 production fixture")
        app.router.routes = [
            route
            for route in app.router.routes
            if getattr(route, "path", None) not in {"/", "/assets"}
        ]
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="fixture-built-assets")

        @app.get("/")
        def built_frontend():
            return FileResponse(dist / "index.html")

    @app.post("/fixture/worker-mode")
    def worker_mode(payload: dict):
        if set(payload) != {"mode"} or payload["mode"] not in {"success", "partial_unknown"}:
            raise HTTPException(422, "mode must be success or partial_unknown")
        provider.mode = payload["mode"]
        return {"mode": provider.mode}

    @app.post("/fixture/worker-delay")
    def worker_delay(payload: dict):
        if set(payload) != {"seconds"} or type(payload["seconds"]) not in {int, float}:
            raise HTTPException(422, "seconds required")
        if not 0 <= payload["seconds"] <= 3:
            raise HTTPException(422, "seconds out of range")
        provider.delay = float(payload["seconds"])
        return {"seconds": provider.delay}

    @app.post("/fixture/model-drift")
    def model_drift(payload: dict):
        if set(payload) != {"model_id", "endpoint"} or not isinstance(
            payload["model_id"], str
        ) or not isinstance(payload["endpoint"], str):
            raise HTTPException(422, "model_id and endpoint required")
        with app.state.store.transaction() as db:
            changed = db.execute(
                "UPDATE models SET endpoint=? WHERE id=?",
                (payload["endpoint"], payload["model_id"]),
            ).rowcount
        if changed != 1:
            raise HTTPException(404, "model unavailable")
        return {"model_id": payload["model_id"], "endpoint": payload["endpoint"]}

    @app.get("/fixture/worker-dispatch-status")
    def worker_status():
        with closing(
            sqlite3.connect(
                app.state.store.path.resolve().as_uri() + "?mode=ro",
                uri=True,
                timeout=10,
            )
        ) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            counts = {
                table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                for table in TABLES
            }
            jobs = [
                dict(row)
                for row in db.execute(
                    "SELECT request_id,task_id,state,run_id,outcome_unknown "
                    "FROM worker_dispatch_jobs ORDER BY created_at,rowid"
                )
            ]
            attempts = [
                dict(row)
                for row in db.execute(
                    "SELECT request_id,worker_key,status,attempt,model_id,call_id,"
                    "artifact_id,outcome_unknown FROM worker_dispatch_attempts "
                    "ORDER BY request_id,worker_key"
                )
            ]
        requests = [
            {
                key: value
                for key, value in item.items()
                if key
                in {
                    "key",
                    "model_id",
                    "model",
                    "kind",
                    "max_tokens",
                    "selected_files",
                    "selected_source_bodies",
                    "other_source_bodies",
                    "started_at",
                    "ended_at",
                }
            }
            for item in list(provider.requests)
        ]
        return {
            "fixture": True,
            "runtime": "FastAPI + SQLite + Engine + Worker + deterministic provider fixture",
            "mode": provider.mode,
            "delay": provider.delay,
            "requests": requests,
            "request_count": len(requests),
            "peak_active": provider.peak_active,
            "counts": counts,
            "jobs": jobs,
            "attempts": attempts,
            "initial_hashes": initial_hashes,
            "current_hashes": {
                name: digest(workspace / name) for name in files
            },
        }

    return app


def main(arguments: list[str]) -> None:
    if len(arguments) != 3:
        raise ValueError(
            "Usage: worker_dispatch_browser_server.py FRESH_TMP_ROOT PORT production"
        )
    root, port, mode = Path(arguments[0]), int(arguments[1]), arguments[2]
    if mode != "production":
        raise ValueError("C02 browser evidence requires the production build")
    app = build_app(root, port, production=True)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main(sys.argv[1:])
