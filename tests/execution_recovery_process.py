"""Owned subprocess fixture for abrupt worker execution and restart checks."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import threading
import time
from contextlib import contextmanager

from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings


MARKER = "mybot-owned-execution-recovery-v1\n"
REQUEST = "owned-crash-request"
HEADERS = {"X-Workbench-Request": "1"}
MODES = {
    "single": "question-runs",
    "workers": "worker-dispatches",
    "group": "question-dispatches",
}


def validate(root):
    if (
        not root.is_absolute() or root.parent != Path("/tmp")
        or not re.fullmatch(r"mybot-execution-recovery\.[A-Za-z0-9_-]+", root.name)
        or root.is_symlink() or root.resolve(strict=True) != root
        or root.stat().st_uid != os.getuid() or (root / "marker").is_symlink()
    ):
        raise ValueError("owned_execution_fixture_required")
    for path in root.rglob("*"):
        if path.is_symlink():
            raise ValueError("owned_execution_fixture_symlink")
    if (root / "marker").read_text() != MARKER:
        raise ValueError("owned_execution_fixture_required")


def save(path, value):
    descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=True)
        handle.flush()
        os.fsync(handle.fileno())


def entries(root):
    path = root / "provider.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


class JournalProvider:
    def __init__(self, root, mode, result, point=None):
        self.root, self.mode, self.result, self.point = root, mode, result, point

    async def complete(self, model, messages, max_tokens):
        index = len(entries(self.root))
        key = "beta" if "WORKER_BETA" in messages[-1]["content"] else "alpha"
        descriptor = os.open(self.root / "provider.jsonl", os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, "a") as handle:
            handle.write(json.dumps({"index": index, "key": key, "model": model["model"]}) + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        if self.point == "provider_received":
            os._exit(71)
        question = {
            "type": "question", "question": "Which explicit requirement has priority?",
            "reason": "The selected source admits two choices.",
        }
        report = {"type": "report", "report": f"Owned {key} result; human review remains required."}
        value = question if self.result == "question" and index == 0 else report
        return {
            "text": report["report"] if self.mode == "workers" else json.dumps(value),
            "model": model["model"], "input_tokens": 17, "output_tokens": 9, "truncated": False,
        }


def post(client, path, body):
    response = client.post(path, json=body, headers=HEADERS)
    assert response.status_code in {200, 201}, (path, response.status_code, response.text)
    return response.json()


def wait(store, run_id):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        run = store.get("runs", run_id)
        if run["status"] in {"succeeded", "failed", "canceled", "interrupted"}:
            return run
        time.sleep(0.01)
    raise AssertionError("owned_execution_did_not_settle")


def prepare(client, path, config, request_id):
    preview = post(client, path + "/preview", config)
    return post(client, path + "/prepare", {
        **config, "request_id": request_id, "preview_hash": preview["candidate_hash"],
    })


def execute(client, path, job):
    return post(client, path + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })


def crash_after(owner, name, predicate=lambda *args, **kwargs: True):
    original = getattr(owner, name)

    def wrapped(*args, **kwargs):
        result = original(*args, **kwargs)
        if (name != "claim" or result is not None) and predicate(*args, **kwargs):
            os._exit(71)
        return result

    setattr(owner, name, wrapped)


def install_exit(app, mode, point):
    store = app.state.store
    if point == "parent_claimed":
        crash_after(store, "claim")
    elif point == "worker_claimed":
        owner = app.state.engine.worker_dispatch if mode == "workers" else app.state.question_dispatch
        crash_after(owner, "claim_attempt")
    elif point == "agent_assigned":
        crash_after(store, "agent")
    elif point == "call_started":
        crash_after(store, "start_call")
    elif point == "call_metered":
        crash_after(store, "finish_call")
    elif point == "agent_output":
        crash_after(store, "agent_status", lambda identifier, status, *args, **kwargs: status == "succeeded")
    elif point == "result_published":
        if mode == "single":
            crash_after(app.state.engine.questions, "publish_result")
        elif mode == "workers":
            crash_after(app.state.engine.worker_dispatch, "publish_report")
        else:
            crash_after(app.state.question_dispatch, "publish_result")
    elif point == "run_finished":
        crash_after(store, "finish_run")
    elif point == "run_success_before_commit":
        crash_after(store, "_finish_run")
    elif point == "publication_before_commit":
        event = store.event

        def publish_event(db, kind, *args, **kwargs):
            event(db, kind, *args, **kwargs)
            if kind == {
                "single": "worker_question.result",
                "workers": "worker_dispatch.worker_succeeded",
                "group": "question_dispatch.result",
            }[mode]:
                os._exit(71)

        store.event = publish_event
    elif point == "cancel_before_publish":
        original = app.state.engine.questions.publish_result

        def cancel_before_publish(request_id, parsed):
            with store.transaction() as db:
                run_id = db.execute("SELECT run_id FROM question_run_jobs WHERE request_id=?", (request_id,)).fetchone()[0]
            store.control(run_id, "cancel")
            return original(request_id, parsed)

        app.state.engine.questions.publish_result = cancel_before_publish


def initial(root, mode, point, result, stage):
    if any((root / name).exists() for name in ("data", "workspace", "state.json", "provider.jsonl")):
        raise ValueError("fresh_owned_execution_fixture_required")
    workspace = root / "workspace"
    workspace.mkdir(mode=0o700)
    for name in ("alpha.md", "beta.md"):
        (workspace / name).write_text(f"EXPLICIT_FROZEN_{name}\n")
        (workspace / name).chmod(0o400)
    provider = JournalProvider(root, mode, result)
    settings = Settings(root / "data", workspace, poll_interval=0.01)
    app = create_app(settings, provider)
    original_claim = app.state.store.claim
    allowed = threading.Event()
    app.state.store.claim = lambda: original_claim() if allowed.is_set() else None
    with TestClient(app) as client:
        project = post(client, "/api/projects", {"name": "Owned recovery", "directory": "."})
        model = post(client, "/api/models", {
            "name": "Owned model", "endpoint": "http://127.0.0.1:9999/v1", "model": "owned-recovery",
        })
        task = post(client, "/api/tasks", {
            "project_id": project["id"], "title": "Owned interruption",
            "goal": "Verify exact recovery without replay", "files": ["alpha.md", "beta.md"],
        })
        context_hash = post(client, f"/api/tasks/{task['id']}/preview", {})["context_hash"]
        base = f"/api/tasks/{task['id']}/{MODES[mode]}"
        worker = lambda key: {
            "key": key, "title": key.title(), "objective": f"WORKER_{key.upper()}",
            "model_id": model["id"], "files": [f"{key}.md"],
        }
        limits = {"max_output_tokens": 512, "call_timeout_seconds": 30, "minutes": 2}
        config = {
            **limits, **(
                {key: value for key, value in worker("alpha").items() if key != "key"}
                if mode == "single" else
                {"workers": [worker("alpha"), worker("beta")], "parallel": 1}
            ),
        }
        source_id = None
        if stage == "answer":
            source = execute(client, base, prepare(client, base, config, "owned-source-request"))
            allowed.set()
            assert wait(app.state.store, source["run_id"])["status"] == "succeeded"
            allowed.clear()
            source_id = source["run_id"]
            question = client.get(f"/api/tasks/{task['id']}/question-runs").json()["question"]
            answer_base = f"/api/tasks/{task['id']}/questions/{question['id']}"
            body = {**limits, "answer": "Use only the verified evidence."}
            preview = post(client, answer_base + "/preview-answer", body)
            job = post(client, answer_base + "/prepare-answer", {
                **body, "request_id": REQUEST, "preview_hash": preview["candidate_hash"],
            })
        else:
            job = prepare(client, base, config, REQUEST)
        save(root / "state.json", {
            "mode": mode, "point": point, "result": result, "stage": stage,
            "base": base, "task_id": task["id"], "model_id": model["id"],
            "config": config, "job": job, "source_run_id": source_id, "context_hash": context_hash,
        })
        if point == "prepared":
            os._exit(71)
        provider.point = point
        install_exit(app, mode, point)
        applied = execute(client, base, job)
        if point == "authorized":
            os._exit(71)
        allowed.set()
        wait(app.state.store, applied["run_id"])
        if point in {"completed", "cancel_before_publish"}:
            os._exit(71)
        raise AssertionError("execution_exit_boundary_not_reached")


def unknown_probes(client, state):
    base = f"/api/tasks/{state['task_id']}"
    command = {"candidate_hash": state["job"]["candidate_hash"], "consent": True}
    model = state["model_id"]
    limits = {"max_output_tokens": 512, "call_timeout_seconds": 30, "minutes": 2}
    worker = lambda key: {
        "key": key, "title": key.title(), "objective": f"WORKER_{key.upper()}",
        "model_id": model, "files": [f"{key}.md"],
    }
    single = {**limits, **{key: value for key, value in worker("alpha").items() if key != "key"}}
    dual = {**limits, "workers": [worker("alpha"), worker("beta")], "parallel": 1}
    requests = [
        ("same_execute", state["base"] + "/" + REQUEST + "/execute", command),
        ("discard", state["base"] + "/" + REQUEST + "/discard", command),
        ("single", base + "/question-runs/preview", single),
        ("workers", base + "/worker-dispatches/preview", dual),
        ("group", base + "/question-dispatches/preview", dual),
        ("research", base + "/runs", {
            "coordinator_model": model, "researcher_model": model, "reviewer_model": model,
            "request_id": "owned-no-bypass", "consent": True, "context_hash": state["context_hash"],
        }),
    ]
    results = {}
    for key, path, body in requests:
        response = client.post(path, json=body, headers=HEADERS)
        if key in {"single", "workers", "group"} and response.status_code == 200:
            response = client.post(path.removesuffix("/preview") + "/prepare", json={
                **body, "request_id": "owned-no-" + key + "-bypass",
                "preview_hash": response.json()["candidate_hash"],
            }, headers=HEADERS)
        results[key] = {"status": response.status_code, "body": response.json()}
    plan = {"items": [
        {"key": key, "title": key.title(), "goal": "Inspect the explicitly selected source",
         "acceptance": "A reviewed report", "files": [], "depends_on": []}
        for key in ("left", "right")
    ]}
    response = client.post(base + "/plan/preview", json=plan, headers=HEADERS)
    if response.status_code == 200:
        response = client.post(base + "/plan", json={
            **plan, "request_id": "owned-no-plan-bypass", "consent": True,
            "preview_hash": response.json()["preview_hash"],
        }, headers=HEADERS)
    results["plan"] = {"status": response.status_code, "body": response.json()}
    return results


def restart(root, recovery_exit=None):
    state = json.loads((root / "state.json").read_text())
    provider = JournalProvider(root, state["mode"], state["result"])
    app = create_app(Settings(root / "data", root / "workspace", poll_interval=0.01), provider)
    if recovery_exit:
        transaction = app.state.store.transaction

        @contextmanager
        def recovery_transaction():
            with transaction() as db:
                yield db
                if recovery_exit == "before_commit":
                    os._exit(72)
            os._exit(72)

        app.state.store.transaction = recovery_transaction
    with TestClient(app) as client:
        run_id = next((run for run in app.state.store.list("runs") if run["request_id"] == REQUEST), None)
        if run_id:
            wait(app.state.store, run_id["id"])
        job = client.get(state["base"] + "/" + REQUEST)
        listing = client.get(state["base"])
        detail = client.get("/api/runs/" + run_id["id"]) if run_id else None
        requests = len(entries(root))
        time.sleep(0.04)
        assert len(entries(root)) == requests
        output = {
            "job_status": job.status_code, "job": job.json(),
            "listing_status": listing.status_code, "listing": listing.json(),
            "detail_status": detail.status_code if detail else None,
            "detail": detail.json() if detail else None,
            "provider_entries": requests,
        }
        if (
            job.status_code == 200 and job.json()["run"] is not None
            and job.json()["run"]["outcome_unknown"]
        ):
            output["unknown_probes"] = unknown_probes(client, state)
            assert len(entries(root)) == requests
        save(root / f"restart-{len(list(root.glob('restart-*.json')))}.json", output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("initial", "restart"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--mode", choices=MODES, default="single")
    parser.add_argument("--point", default="provider_received")
    parser.add_argument("--result", choices=("question", "report"), default="question")
    parser.add_argument("--stage", choices=("initial", "answer"), default="initial")
    parser.add_argument("--recovery-exit", choices=("before_commit", "after_commit"))
    args = parser.parse_args()
    validate(args.root)
    if args.command == "initial":
        initial(args.root, args.mode, args.point, args.result, args.stage)
    else:
        restart(args.root, args.recovery_exit)


if __name__ == "__main__":
    main()
