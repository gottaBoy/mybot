"""Guarded disposable C03 HTTP/SQLite/Engine fixture with owned model text."""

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


TOKEN = "c03-worker-questions-owned-browser"
MARKER = ".c03-worker-questions-owned"
FILES = {
    "selected.md": "# Selected evidence\nC03_ORIGINAL_SELECTED_BODY\n",
    "excluded.md": "# Excluded evidence\nC03_EXCLUDED_SIBLING_BODY\n",
    "long-selected-evidence-name-for-responsive-file-manifest.md":
        "# Explicit second selection\nC03_SECOND_SELECTED_BODY\n",
}
QUESTION = {
    "type": "question",
    "question": "Which verified requirement should this research prioritize? 请明确本次研究的证据优先级。",
    "reason": "The explicitly selected evidence permits two interpretations; a human decision is required.",
}
REPORT = {
    "type": "report",
    "report": "C03 final fixture report: the explicit human answer prioritizes verified selected evidence.\n"
              "Only frozen selected source bodies were supplied; no other Task history was loaded.\n"
              "This report still requires human review and does not mark the Task complete.",
}
TABLES = (
    "projects", "tasks", "models", "runs", "agents", "calls", "artifacts", "events",
    "question_run_jobs", "worker_questions", "worker_question_dismissals",
)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_root(root, port, mode):
    if (
        root.parent != Path("/tmp") or not re.fullmatch(r"mybot-worker-questions\.[A-Za-z0-9_-]+", root.name)
        or root.is_symlink() or root.resolve() != root or port != 4195
        or mode not in {"fresh", "restart"} or not root.is_dir()
        or root.stat().st_uid != os.getuid()
    ):
        raise ValueError("Only the owned C03 temporary fixture on reserved port 4195 is admitted")
    if mode == "fresh" and any(root.iterdir()):
        raise ValueError("Fresh fixture requires a newly empty owned directory")
    if mode == "restart" and (
        not (root / MARKER).is_file()
        or not secrets.compare_digest((root / MARKER).read_text(), TOKEN)
        or not (root / "data" / "workbench.sqlite3").is_file()
    ):
        raise ValueError("Restart requires this fixture's original marker and SQLite data")


class QuestionBrowserProvider:
    def __init__(self, root):
        self.root = root
        self.mode = "question"
        self.delay = 0.05
        journal = root / "requests.json"
        self.requests = json.loads(journal.read_text()) if journal.exists() else []

    def save(self):
        (self.root / "requests.json").write_text(json.dumps(self.requests), encoding="utf-8")

    async def complete(self, model, messages, max_tokens):
        prompt = messages[-1]["content"]
        answer = "A human answered the worker's exact question." in prompt
        item = {
            "index": len(self.requests) + 1, "model_id": model["id"], "kind": model["kind"],
            "model": model["model"], "max_tokens": max_tokens, "input_hash": fingerprint(messages),
            "stage": "answer" if answer else "initial", "mode": self.mode,
            "selected_original": "C03_ORIGINAL_SELECTED_BODY" in prompt,
            "second_selected": "C03_SECOND_SELECTED_BODY" in prompt,
            "excluded_sibling": "C03_EXCLUDED_SIBLING_BODY" in prompt,
            "unselected_history": "C03_UNSELECTED_TASK_HISTORY" in prompt,
            "explicit_answer": "C03_EXPLICIT_HUMAN_ANSWER" in prompt,
            "explicit_question": QUESTION["question"] in prompt,
            "started_at": time.time(),
        }
        self.requests.append(item)
        self.save()
        try:
            await asyncio.sleep(self.delay)
            if self.mode == "unknown":
                raise ProviderError("provider_http_503")
            value = QUESTION if self.mode == "second_question" or not answer and self.mode == "question" else REPORT
            return {
                "text": json.dumps(value, ensure_ascii=False), "model": model["model"],
                "input_tokens": 31, "output_tokens": 23, "truncated": False,
            }
        finally:
            item["ended_at"] = time.time()
            self.save()


def build_app(root, port, mode):
    validate_root(root, port, mode)
    root.chmod(0o700)
    workspace = root / "workspace"
    if mode == "fresh":
        (root / MARKER).write_text(TOKEN)
        (root / MARKER).chmod(0o600)
        workspace.mkdir(mode=0o700)
        for name, body in FILES.items():
            (workspace / name).write_text(body, encoding="utf-8")
            (workspace / name).chmod(0o400)
        (root / "source-hashes.json").write_text(json.dumps({
            name: digest(workspace / name) for name in FILES
        }))
    original_hashes = json.loads((root / "source-hashes.json").read_text())
    provider = QuestionBrowserProvider(root)
    app = create_app(Settings(root / "data", workspace, access_token=TOKEN, poll_interval=0.01), provider)
    dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
    if not (dist / "index.html").is_file():
        raise ValueError("Root must provide the final production build before browser execution")
    app.router.routes = [route for route in app.router.routes if getattr(route, "path", None) not in {"/", "/assets"}]
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="c03-built-assets")

    @app.get("/")
    def frontend():
        return FileResponse(dist / "index.html")

    @app.post("/fixture/mode")
    def set_mode(body: dict):
        if set(body) != {"mode"} or body["mode"] not in {"question", "report", "unknown", "second_question"}:
            raise HTTPException(422, "Invalid fixture mode")
        provider.mode = body["mode"]
        return {"mode": provider.mode}

    @app.post("/fixture/drift")
    def drift(body: dict):
        if set(body) != {"kind", "id"} or body["kind"] not in {"model", "project", "task"} or not isinstance(body["id"], str):
            raise HTTPException(422, "Exact fixture object required")
        with app.state.store.transaction() as db:
            table, column = {
                "model": ("models", "endpoint"), "project": ("projects", "notes"),
                "task": ("tasks", "goal"),
            }[body["kind"]]
            changed = db.execute(f"UPDATE {table} SET {column}={column}||'/owned-drift' WHERE id=?", (body["id"],)).rowcount
        if changed != 1:
            raise HTTPException(404, "Fixture object unavailable")
        return {"changed": True}

    @app.post("/fixture/delay")
    def delay(body: dict):
        if set(body) != {"seconds"} or type(body["seconds"]) not in {int, float} or not 0 <= body["seconds"] <= 10:
            raise HTTPException(422, "Bounded fixture delay required")
        provider.delay = float(body["seconds"])
        return {"seconds": provider.delay}

    @app.get("/fixture/status")
    def status():
        with closing(sqlite3.connect(app.state.store.path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            counts = {table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] for table in TABLES}
            jobs = [dict(row) for row in db.execute(
                "SELECT request_id,task_id,stage,candidate_hash,input_hash,state,run_id,agent_id,call_id,"
                "result,outcome_unknown FROM question_run_jobs ORDER BY rowid"
            )]
            questions = [dict(row) for row in db.execute(
                "SELECT id,task_id,question_hash,source_request_id,source_run_id,source_agent_id,source_call_id,"
                "input_hash,state,answer_request_id,answer_run_id FROM worker_questions ORDER BY rowid"
            )]
            reports = [dict(row) for row in db.execute("SELECT id,run_id,agent_id,kind,decision FROM artifacts ORDER BY rowid")]
        return {
            "fixture": True, "runtime": "real FastAPI/SQLite/Engine/Worker; deterministic model text",
            "mode": provider.mode, "request_count": len(provider.requests), "requests": provider.requests,
            "counts": counts, "jobs": jobs, "questions": questions, "reports": reports,
            "original_hashes": original_hashes,
            "current_hashes": {name: digest(workspace / name) for name in FILES},
        }

    return app


def main(arguments):
    if len(arguments) != 3:
        raise ValueError("Usage: worker_questions_browser_server.py OWNED_EMPTY_TMP_ROOT 4195 fresh|restart")
    root, port, mode = Path(arguments[0]), int(arguments[1]), arguments[2]
    uvicorn.run(build_app(root, port, mode), host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main(sys.argv[1:])
