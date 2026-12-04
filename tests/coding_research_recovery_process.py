"""Owned coding/ordinary-research crash and explicit retry fixture."""

import argparse
import asyncio
from contextlib import contextmanager
import json
import os
from pathlib import Path
import threading
import time

from fastapi.testclient import TestClient

from execution_recovery_process import HEADERS, REQUEST, entries, save, post, validate, wait, crash_after
from workbench.app import create_app
from workbench.config import Settings


class Provider:
    def __init__(self, root, mode, profile, point=None):
        self.root, self.mode, self.profile, self.point = root, mode, profile, point

    async def complete(self, model, messages, max_tokens):
        index = len(entries(self.root))
        descriptor = os.open(self.root / "provider.jsonl", os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, "a") as handle:
            handle.write(json.dumps({"index": index, "model": model["model"]}) + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        if self.point == "provider_received":
            os._exit(71)
        if self.mode == "coding":
            text = json.dumps({"summary": "Correct addition", "changes": [{
                "path": "calculator.mjs" if self.profile == "node-test" else "calculator.py",
                "content": "export const add = (a,b) => a+b\n" if self.profile == "node-test"
                else "def add(a,b):\n    return a+b\n",
            }]})
        elif "仅返回 JSON" in messages[-1]["content"]:
            text = json.dumps({"tasks": [
                {"title": key, "objective": f"Inspect the explicit {key} source boundary"} for key in ("alpha", "beta")
            ]})
        else:
            text = "Owned research report with explicit missing evidence."
        return {"text": text, "model": model["model"], "input_tokens": 17, "output_tokens": 9, "truncated": False}


def install(app, mode, point, root):
    store = app.state.store
    if point == "parent_claimed":
        crash_after(store, "claim")
    elif point == "agent_assigned":
        crash_after(store, "agent")
    elif point == "call_started":
        crash_after(store, "start_call")
    elif point == "call_metered":
        crash_after(store, "finish_call")
    elif point == "agent_output":
        crash_after(store, "agent_status", lambda identifier, status, *args, **kwargs: status == "succeeded")
    elif point == "synthesis_output":
        crash_after(store, "agent_status", lambda identifier, status, *args, **kwargs:
                    status == "succeeded" and store.get("agents", identifier)["step_key"] == "synthesis")
    elif point == "test_child_running":
        original = asyncio.create_subprocess_exec

        async def spawn(*args, **kwargs):
            child = await original(*args, **kwargs)
            selected = Path(kwargs["cwd"])
            if (selected / "test_calc.py").exists() or (selected / "test_calc.mjs").exists():
                async with asyncio.timeout(10):
                    while True:
                        line = await child.stdout.readline()
                        if b"MYBOT_HOLD" in line:
                            save(root / "test-child.json", {"pid": child.pid})
                            os._exit(71)
                        if not line:
                            raise AssertionError("confined_hold_did_not_start")
            return child

        asyncio.create_subprocess_exec = spawn
    elif point in {
        "test_result_committed", "diff_committed", "research_partial", "report_committed",
        "test_before_commit", "diff_before_commit", "report_before_commit",
    }:
        transaction = store.transaction

        @contextmanager
        def boundary():
            with transaction() as db:
                yield db
                kind = (
                    "test_result" if point.startswith("test_") else
                    "diff" if point.startswith("diff_") else
                    "research" if point == "research_partial" else "report"
                )
                matched = db.execute("SELECT 1 FROM artifacts WHERE kind=? LIMIT 1", (kind,)).fetchone() is not None
                if matched and point.endswith("before_commit"):
                    os._exit(71)
            if matched:
                os._exit(71)

        store.transaction = boundary


def initial(root, mode, profile, point):
    if (root / "data").exists():
        raise ValueError("fresh_owned_fixture_required")
    source = root / "workspace"
    source.mkdir(mode=0o700)
    if mode == "research":
        files = {"README.md": "Only explicitly selected source."}
    elif profile == "node-test":
        files = {"calculator.mjs": "export const add=(a,b)=>a-b\n",
                 "test_calc.mjs": "import test from 'node:test'\nimport assert from 'node:assert/strict'\n"
                 "import {add} from './calculator.mjs'\n"
                 + ("console.log('MYBOT_HOLD'); await new Promise(r=>setTimeout(r,30000));\n"
                    if point == "test_child_running" else "")
                 + "test('add',()=>assert.equal(add(2,3),5))\n"}
    else:
        files = {"calculator.py": "def add(a,b):\n    return a-b\n",
                 "test_calc.py": "import unittest,time,os\nfrom calculator import add\n"
                 + ("os.write(1,b'MYBOT_HOLD\\n')\ntime.sleep(30)\n" if point == "test_child_running" else "")
                 + "class Calc(unittest.TestCase):\n    def test_add(self): self.assertEqual(add(2,3),5)\n"}
    for name, body in files.items():
        (source / name).write_text(body)
        (source / name).chmod(0o400)
    provider = Provider(root, mode, profile)
    app = create_app(Settings(root / "data", source, poll_interval=0.01), provider)
    claim = app.state.store.claim
    gate = threading.Event()
    app.state.store.claim = lambda: claim() if gate.is_set() else None
    with TestClient(app) as client:
        project = post(client, "/api/projects", {"name": "Owned final recovery", "directory": "."})
        model = post(client, "/api/models", {
            "name": "Owned model", "endpoint": "http://127.0.0.1:9999/v1", "model": "owned-final",
        })
        task = post(client, "/api/tasks", {
            "project_id": project["id"], "title": "Owned final recovery", "goal": "Verify bounded recovery",
            "files": list(files),
        })
        base = f"/api/tasks/{task['id']}"
        if mode == "coding":
            names = list(files)
            config = {"model_id": model["id"], "writable": [names[0]], "tests": [names[1]],
                      "max_rounds": 1, "test_timeout": 15, "profile": profile}
            preview = post(client, base + "/coding/preview", config)
            job = post(client, base + "/coding/prepare", {
                **config, "request_id": REQUEST, "preview_hash": preview["candidate_hash"],
            })
        else:
            config = {"coordinator_model": model["id"], "researcher_model": model["id"],
                      "reviewer_model": model["id"], "max_calls": 4, "parallel": 1, "minutes": 2,
                      "max_output_tokens": 1800}
            preview = post(client, base + "/preview", {})
            job = None
        save(root / "state.json", {"mode": mode, "profile": profile, "point": point,
                                  "task_id": task["id"], "config": config, "job": job})
        if point == "prepared":
            os._exit(71)
        provider.point = point
        install(app, mode, point, root)
        if mode == "coding":
            post(client, base + "/coding/" + REQUEST + "/execute",
                 {"candidate_hash": job["candidate_hash"], "consent": True})
        else:
            post(client, base + "/runs", {
                **config, "request_id": REQUEST, "consent": True, "context_hash": preview["context_hash"],
            })
        if point == "authorized":
            os._exit(71)
        gate.set()
        run = next(run for run in app.state.store.list("runs") if run["request_id"] == REQUEST)
        wait(app.state.store, run["id"])
        if point == "completed":
            os._exit(71)
        raise AssertionError("exit_boundary_not_reached")


def restart(root, retry=False, recovery_exit=None):
    state = json.loads((root / "state.json").read_text())
    provider = Provider(root, state["mode"], state["profile"])
    app = create_app(Settings(root / "data", root / "workspace", poll_interval=0.01), provider)
    if recovery_exit:
        transaction = app.state.store.transaction

        @contextmanager
        def boundary():
            with transaction() as db:
                yield db
                if recovery_exit == "before_commit":
                    os._exit(72)
            os._exit(72)

        app.state.store.transaction = boundary
    with TestClient(app) as client:
        run = next((row for row in app.state.store.list("runs") if row["request_id"] == REQUEST), None)
        if run:
            wait(app.state.store, run["id"])
        detail = client.get("/api/runs/" + run["id"]) if run else None
        diagnostic = client.get(f"/api/tasks/{state['task_id']}/recovery-diagnostic?request_id={REQUEST}")
        output = {"detail_status": detail.status_code if detail else None, "detail": detail.json() if detail else None,
                  "provider_entries": len(entries(root)), "diagnostic_status": diagnostic.status_code,
                  "diagnostic": diagnostic.json()}
        if retry:
            path = "/api/runs/" + run["id"]
            preview = client.get(path + "/retry-preview").json()
            intent = post(client, path + "/recovery-intents", {
                "request_id": "owned-explicit-recovery", "mode": "retry", "snapshot_hash": preview["snapshot_hash"],
                "config": {**preview["defaults"], "max_calls": max(1, preview["minimum_calls"])},
            })
            count = len(entries(root))
            rejected = client.post(path + "/recovery-intents/" + intent["request_id"] + "/execute",
                                   json={"consent": False, "acknowledge_replay": True}, headers=HEADERS)
            assert rejected.status_code == 422 and len(entries(root)) == count
            if intent["requires_acknowledgement"]:
                rejected = client.post(path + "/recovery-intents/" + intent["request_id"] + "/execute",
                                       json={"consent": True, "acknowledge_replay": False}, headers=HEADERS)
                assert rejected.status_code == 422 and len(entries(root)) == count
            applied = post(client, path + "/recovery-intents/" + intent["request_id"] + "/execute",
                           {"consent": True, "acknowledge_replay": True})
            assert applied["state"] == "applied"
            wait(app.state.store, applied["target_run_id"])
            output["retry"] = {"preview": preview, "intent": applied,
                               "detail": client.get("/api/runs/" + applied["target_run_id"]).json(),
                               "provider_entries": len(entries(root))}
        time.sleep(0.04)
        save(root / f"restart-{len(list(root.glob('restart-*.json')))}.json", output)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=("initial", "restart"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--mode", choices=("coding", "research"), default="coding")
    parser.add_argument("--profile", default="python-unittest")
    parser.add_argument("--point", default="completed")
    parser.add_argument("--retry", action="store_true")
    parser.add_argument("--recovery-exit", choices=("before_commit", "after_commit"))
    args = parser.parse_args()
    validate(args.root)
    if args.command == "initial":
        initial(args.root, args.mode, args.profile, args.point)
    else:
        restart(args.root, args.retry, args.recovery_exit)


if __name__ == "__main__":
    main()
