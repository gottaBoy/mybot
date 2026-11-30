"""Disposable HTTP fixture for the C01 browser contract pass."""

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

import uvicorn
from fastapi import HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from execution_contract_fixture import ExecutionContractProvider
from workbench.app import create_app
from workbench.config import Settings


TOKEN = "c01-browser-fixture-token"


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_root(root: Path, port: int, token: str):
    if (
        root.parent != Path("/tmp")
        or not re.fullmatch(r"mybot-execution-contract\.[A-Za-z0-9_-]+", root.name)
        or root.is_symlink()
        or root.resolve() != root
        or not secrets.compare_digest(token, TOKEN)
        or not 1024 <= port <= 65535
        or port in {4180, 5173}
    ):
        raise ValueError("Only a fresh disposable C01 fixture is admitted")
    if root.exists() and (not root.is_dir() or root.stat().st_uid != os.getuid() or any(root.iterdir())):
        raise ValueError("The C01 fixture root must be newly empty")


root = Path(sys.argv[1])
port = int(sys.argv[2])
token = sys.argv[3]
production = len(sys.argv) > 4 and sys.argv[4] == "production"
validate_root(root, port, token)
root.mkdir(mode=0o700, exist_ok=True)
workspace = root / "workspace"
workspace.mkdir(mode=0o700)
(workspace / "README.md").write_text(
    "# C01 browser fixture\nSelected source for execution contract checks.\n",
    encoding="utf-8",
)
(workspace / "calculator.py").write_text(
    "def add(a, b):\n    return a - b\n",
    encoding="utf-8",
)
(workspace / "test_calculator.py").write_text(
    "import unittest\n"
    "from calculator import add\n"
    "class Addition(unittest.TestCase):\n"
    "    def test_add(self): self.assertEqual(add(2, 3), 5)\n",
    encoding="utf-8",
)
INITIAL_HASHES = {
    name: digest(workspace / name)
    for name in ("README.md", "calculator.py", "test_calculator.py")
}

settings = Settings(root / "data", workspace, poll_interval=0.01, access_token=TOKEN)
provider = ExecutionContractProvider()
app = create_app(settings, provider)
app.state.engine.pi_tools.provider = provider

if production:
    dist = Path(__file__).resolve().parents[1] / "frontend/dist"
    if not (dist / "index.html").is_file():
        raise RuntimeError("Build frontend before requesting the production C01 fixture")
    app.router.routes = [
        route for route in app.router.routes
        if getattr(route, "path", None) not in {"/", "/assets"}
    ]
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="fixture-built-assets")

    @app.get("/")
    def built_frontend():
        return FileResponse(dist / "index.html")


@app.get("/fixture/execution-contract-status")
def status():
    tables = ("projects", "tasks", "models", "runs", "calls", "artifacts", "events")
    with closing(sqlite3.connect(
        app.state.store.path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10,
    )) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        counts = {table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] for table in tables}
    return {
        "fixture": True,
        "provider": "deterministic model fixture; no paid provider",
        "complete_requests": len(provider.complete_requests),
        "native_step_requests": len(provider.step_requests),
        "counts": counts,
        "initial_hashes": INITIAL_HASHES,
        "source_hashes": {
            name: digest(workspace / name)
            for name in ("README.md", "calculator.py", "test_calculator.py")
        },
    }


@app.post("/fixture/execution-contract-delay")
def set_delay(payload: dict):
    if set(payload) != {"seconds"} or type(payload["seconds"]) not in {int, float}:
        raise HTTPException(422, "seconds required")
    if not 0 <= payload["seconds"] <= 3:
        raise HTTPException(422, "seconds out of range")
    provider.delay = float(payload["seconds"])
    return {"seconds": provider.delay}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
