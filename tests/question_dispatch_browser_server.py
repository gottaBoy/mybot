"""Owned ADR-0043 production browser fixture.

The backend is a real FastAPI application backed by SQLite, Engine and Worker.
The deterministic provider returns local report/question JSON only.  A small
same-origin proxy on 5195 forwards to the backend on 4195 so the browser uses
both reserved fixture ports without touching the primary 4180/5173 services.
"""

from __future__ import annotations

from contextlib import closing
import asyncio
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import uvicorn
from fastapi import HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError
from workbench.recovery import fingerprint


TOKEN = "question-dispatch-v1-owned-browser"
ROOT_PATTERN = r"mybot-question-dispatch\.[A-Za-z0-9_-]+"
BACKEND_PORT = 4195
FRONTEND_PORT = 5195
FILES = {
    "alpha.md": "# Alpha\nADR0043_ALPHA_SELECTED_SOURCE\n",
    "beta.md": "# Beta\nADR0043_BETA_SELECTED_SOURCE\n",
    "excluded.md": "# Excluded\nADR0043_EXCLUDED_SIBLING_SOURCE\n",
}
TABLES = (
    "projects", "tasks", "models", "runs", "agents", "calls", "artifacts",
    "events", "question_dispatch_jobs", "question_dispatch_attempts",
    "dispatch_questions", "dispatch_question_dismissals",
)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_root(root: Path, port: int, mode: str) -> None:
    if (
        root.parent != Path("/tmp")
        or not re.fullmatch(ROOT_PATTERN, root.name)
        or root.is_symlink()
        or root.resolve() != root
        or port != BACKEND_PORT
        or mode not in {"fresh", "restart"}
        or not root.is_dir()
        or root.stat().st_uid != os.getuid()
    ):
        raise ValueError("Only the owned ADR-0043 fixture root on port 4195 is admitted")
    if mode == "fresh" and any(root.iterdir()):
        raise ValueError("Fresh fixture requires a newly empty owned directory")
    if mode == "restart" and (
        not (root / ".question-dispatch-owned").is_file()
        or not secrets.compare_digest((root / ".question-dispatch-owned").read_text(), TOKEN)
        or not (root / "data" / "workbench.sqlite3").is_file()
    ):
        raise ValueError("Restart requires this fixture's marker and SQLite data")


class QuestionProvider:
    def __init__(self, root: Path):
        self.root = root
        self.mode = "report-question"
        self.delay = 0.05
        journal = root / "requests.json"
        self.requests = json.loads(journal.read_text()) if journal.exists() else []

    def save(self) -> None:
        (self.root / "requests.json").write_text(json.dumps(self.requests), encoding="utf-8")

    async def complete(self, model, messages, max_tokens):
        prompt = messages[-1]["content"]
        key = "alpha" if "OBJECTIVE_ALPHA" in prompt else "beta"
        answer = "ADR0043_HUMAN_ANSWER" in prompt
        item = {
            "index": len(self.requests) + 1,
            "key": key,
            "model_id": model["id"],
            "model": model["model"],
            "kind": model["kind"],
            "max_tokens": max_tokens,
            "input_hash": fingerprint(messages),
            "stage": "answer" if answer else "initial",
            "alpha_selected": "ADR0043_ALPHA_SELECTED_SOURCE" in prompt,
            "beta_selected": "ADR0043_BETA_SELECTED_SOURCE" in prompt,
            "excluded_sibling": "ADR0043_EXCLUDED_SIBLING_SOURCE" in prompt,
            "other_objective": (
                "OBJECTIVE_BETA" in prompt if key == "alpha" else "OBJECTIVE_ALPHA" in prompt
            ),
            "unselected_history": "ADR0043_UNSELECTED_HISTORY" in prompt,
            "started_at": time.time(),
        }
        self.requests.append(item)
        self.save()
        try:
            import asyncio

            await asyncio.sleep(self.delay)
            if self.mode == "unknown" or self.mode == "unknown-beta" and key == "beta":
                raise ProviderError("provider_http_503")
            if answer or (self.mode == "report-report" and key in {"alpha", "beta"}):
                value = {
                    "type": "report",
                    "report": (
                        f"{key.upper()}_REPORT: ADR0043 selected evidence only; "
                        "human review is still required."
                    ),
                }
            elif self.mode == "question-question" or (self.mode == "report-question" and key == "beta"):
                value = {
                    "type": "question",
                    "question": f"{key.upper()}_QUESTION: which selected requirement controls this result?",
                    "reason": f"{key.upper()}_REASON: two bounded interpretations remain.",
                }
            else:
                value = {
                    "type": "report",
                    "report": f"{key.upper()}_REPORT: direct selected evidence report.",
                }
            return {
                "text": json.dumps(value),
                "model": model["model"],
                "input_tokens": 23,
                "output_tokens": 17,
                "truncated": False,
            }
        finally:
            item["ended_at"] = time.time()
            self.save()


def build_app(root: Path, port: int, mode: str):
    validate_root(root, port, mode)
    root.chmod(0o700)
    workspace = root / "workspace"
    if mode == "fresh":
        (root / ".question-dispatch-owned").write_text(TOKEN)
        (root / ".question-dispatch-owned").chmod(0o600)
        workspace.mkdir(mode=0o700)
        for name, body in FILES.items():
            path = workspace / name
            path.write_text(body, encoding="utf-8")
            path.chmod(0o400)
        (root / "source-hashes.json").write_text(json.dumps({
            name: digest(workspace / name) for name in FILES
        }))
    original_hashes = json.loads((root / "source-hashes.json").read_text())
    provider = QuestionProvider(root)
    app = create_app(
        Settings(root / "data", workspace, access_token=TOKEN, poll_interval=0.01),
        provider,
    )
    action_gate = {"path": None, "started": False, "released": True}

    @app.middleware("http")
    async def hold_original_action(request, call_next):
        if request.method == "POST" and request.url.path == action_gate["path"]:
            action_gate["started"] = True
            while not action_gate["released"]:
                await asyncio.sleep(0.01)
        return await call_next(request)
    dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
    if not (dist / "index.html").is_file():
        raise ValueError("Build the final production frontend before browser execution")
    app.router.routes = [
        route for route in app.router.routes
        if getattr(route, "path", None) not in {"/", "/assets"}
    ]
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="question-dispatch-assets")

    @app.get("/")
    def frontend():
        return FileResponse(dist / "index.html")

    @app.post("/fixture/mode")
    def fixture_mode(body: dict):
        if set(body) != {"mode"} or body["mode"] not in {
            "report-question", "question-question", "report-report", "unknown", "unknown-beta",
        }:
            raise HTTPException(422, "Invalid owned fixture mode")
        provider.mode = body["mode"]
        return {"mode": provider.mode}

    @app.post("/fixture/delay")
    def fixture_delay(body: dict):
        if set(body) != {"seconds"} or type(body["seconds"]) not in {int, float} or not 0 <= body["seconds"] <= 10:
            raise HTTPException(422, "Bounded fixture delay required")
        provider.delay = float(body["seconds"])
        return {"seconds": provider.delay}

    @app.post("/fixture/drift")
    def drift(body: dict):
        if (
            set(body) != {"kind", "id"}
            or body["kind"] not in {"model", "project", "task"}
            or not isinstance(body["id"], str)
        ):
            raise HTTPException(422, "Exact fixture object required")
        table, column = {
            "model": ("models", "endpoint"),
            "project": ("projects", "notes"),
            "task": ("tasks", "goal"),
        }[body["kind"]]
        with app.state.store.transaction() as db:
            changed = db.execute(
                f"UPDATE {table} SET {column}={column}||'/owned-drift' WHERE id=?",
                (body["id"],),
            ).rowcount
        if changed != 1:
            raise HTTPException(404, "Fixture object unavailable")
        return {"changed": True}

    @app.post("/fixture/hold-action")
    def hold_action(body: dict):
        if (
            set(body) != {"path"}
            or not isinstance(body["path"], str)
            or not re.fullmatch(
                r"/api/tasks/[A-Za-z0-9_-]+/question-dispatches/[A-Za-z0-9_-]+/(execute|discard)",
                body["path"],
            )
            or action_gate["started"] and not action_gate["released"]
        ):
            raise HTTPException(422, "Exact owned action path required")
        action_gate.update(path=body["path"], started=False, released=False)
        return dict(action_gate)

    @app.post("/fixture/release-action")
    def release_action(body: dict):
        if set(body) != {"path"} or body["path"] != action_gate["path"] or not action_gate["started"]:
            raise HTTPException(422, "Only the original held action may be released")
        action_gate["released"] = True
        return dict(action_gate)

    @app.get("/fixture/status")
    def fixture_status():
        with closing(sqlite3.connect(
            app.state.store.path.resolve().as_uri() + "?mode=ro", uri=True,
        )) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            counts = {
                table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                for table in TABLES
            }
            jobs = [dict(row) for row in db.execute(
                "SELECT request_id,group_request_id,task_id,stage,candidate_hash,state,"
                "run_id,outcome_unknown FROM question_dispatch_jobs ORDER BY created_at,rowid"
            )]
            attempts = [dict(row) for row in db.execute(
                "SELECT id,request_id,group_request_id,task_id,run_id,worker_key,status,"
                "attempt,input_hash,model_id,agent_id,call_id,outcome_unknown "
                "FROM question_dispatch_attempts ORDER BY created_at,rowid"
            )]
            questions = [dict(row) for row in db.execute(
                "SELECT id,task_id,group_request_id,question_hash,worker_key,source_run_id,"
                "source_attempt_id,source_agent_id,source_call_id,input_hash,state,"
                "answer_request_id,answer_run_id FROM dispatch_questions ORDER BY created_at,rowid"
            )]
            dismissals = [dict(row) for row in db.execute(
                "SELECT request_id,task_id,group_request_id,question_id,question_hash,state "
                "FROM dispatch_question_dismissals ORDER BY created_at,rowid"
            )]
            artifacts = [dict(row) for row in db.execute(
                "SELECT id,run_id,agent_id,kind,decision FROM artifacts ORDER BY rowid"
            )]
        return {
            "fixture": True,
            "runtime": "real FastAPI/SQLite/Engine/Worker; deterministic local model text",
            "mode": provider.mode,
            "request_count": len(provider.requests),
            "requests": provider.requests,
            "counts": counts,
            "jobs": jobs,
            "attempts": attempts,
            "questions": questions,
            "dismissals": dismissals,
            "artifacts": artifacts,
            "action_gate": dict(action_gate),
            "original_hashes": original_hashes,
            "current_hashes": {
                name: digest(workspace / name) for name in FILES
            },
        }

    return app


class ProxyHandler(BaseHTTPRequestHandler):
    backend_port = BACKEND_PORT

    def log_message(self, *_args):
        return

    def _forward(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length else None
        connection = http.client.HTTPConnection("127.0.0.1", self.backend_port, timeout=60)
        headers = {
            key: value for key, value in self.headers.items()
            if key.lower() not in {"host", "content-length", "connection", "origin"}
        }
        # The browser speaks to the owned 5195 same-origin proxy while the
        # real FastAPI app enforces its own 4195 origin boundary.
        headers["Origin"] = f"http://127.0.0.1:{self.backend_port}"
        connection.request(self.command, self.path, body=body, headers=headers)
        response = connection.getresponse()
        payload = response.read()
        self.send_response(response.status)
        for key, value in response.getheaders():
            if key.lower() not in {"transfer-encoding", "connection", "content-length"}:
                self.send_header(key, value)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
        connection.close()

    do_GET = _forward
    do_POST = _forward


def main(arguments):
    if len(arguments) != 3:
        raise ValueError("Usage: question_dispatch_browser_server.py OWNED_TMP_ROOT 4195 fresh|restart")
    root, port, mode = Path(arguments[0]), int(arguments[1]), arguments[2]
    app = build_app(root, port, mode)
    proxy = ThreadingHTTPServer(("127.0.0.1", FRONTEND_PORT), ProxyHandler)
    proxy.daemon_threads = True
    thread = threading.Thread(target=proxy.serve_forever, daemon=True)
    thread.start()
    try:
        uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
    finally:
        proxy.shutdown()
        proxy.server_close()
        thread.join(timeout=2)


if __name__ == "__main__":
    main(sys.argv[1:])
