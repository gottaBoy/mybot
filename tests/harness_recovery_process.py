"""Owned plan-suggestion/native-Pi subprocess recovery fixture."""

from contextlib import contextmanager
import argparse
import json
import os
from pathlib import Path
import threading
import time

from fastapi.testclient import TestClient

from execution_recovery_process import (
    HEADERS, REQUEST, crash_after, entries, post, save, validate, wait,
)
from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError


PLAN = {"summary": "Owned source-based plan; publication still requires a human.", "definition": {"items": [
    {"key": key, "title": key.title(), "goal": "Inspect the explicitly selected source boundary",
     "acceptance": "A human-reviewed report", "files": ["alpha.md"], "depends_on": []}
    for key in ("first", "second")
]}}


class JournalHarnessProvider:
    def __init__(self, root, mode, point=None):
        self.root, self.mode, self.point = root, mode, point
        self.pi_tools = self

    def received(self, invocation, model, messages):
        index = len(entries(self.root))
        descriptor = os.open(self.root / "provider.jsonl", os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
        with os.fdopen(descriptor, "a") as handle:
            handle.write(json.dumps({
                "index": index, "invocation": invocation, "model": model["model"],
                "frozen_body_present": "EXPLICIT_FROZEN_alpha.md" in json.dumps(messages),
                "unselected_body_present": "UNSELECTED_beta.md" in json.dumps(messages),
            }) + "\n")
            handle.flush()
            os.fsync(handle.fileno())
        if self.point == "provider_received" or self.point == "second_provider_received" and index == 1:
            os._exit(71)
        if self.point == "error_ambiguous":
            raise ProviderError("provider_http_503")
        if self.point == "error_known":
            raise ProviderError("pi_tools_provider_rejected" if self.mode == "pi" else "provider_http_400")
        return index

    async def complete(self, model, messages, max_tokens):
        self.received("text", model, messages)
        return {
            "text": "invalid" if self.point == "invalid_output" else json.dumps(PLAN),
            "model": model["model"], "input_tokens": 17, "output_tokens": 9, "truncated": False,
        }

    async def step(self, model, messages, max_tokens):
        index = self.received("native_tools", model, messages)
        calls = [{"id": "read-1", "name": "read_selected_file", "arguments": {"path": "alpha.md"}}] if index == 0 else []
        text = "" if calls else "Owned final report from the selected frozen file."
        content = [{"type": "toolCall", **call} for call in calls] if calls else [{"type": "text", "text": text}]
        return {
            "message": {"role": "assistant", "content": content, "model": model["model"],
                        "stopReason": "toolUse" if calls else "stop", "timestamp": 0},
            "text": text, "tool_calls": calls, "truncated": False, "model": model["model"],
            "input_tokens": 17, "output_tokens": 9, "diagnostics": {},
        }


def install_exit(app, mode, point):
    store = app.state.store
    if point == "parent_claimed":
        crash_after(store, "claim")
    elif point == "agent_assigned":
        crash_after(store, "agent")
    elif point in {"call_started", "second_call_started"}:
        crash_after(store, "start_call", lambda *args, **kwargs:
                    point == "call_started" or len(store.list("calls")) == 2)
    elif point in {"call_metered", "second_call_metered"}:
        crash_after(store, "finish_call", lambda *args, **kwargs:
                    point == "call_metered" or len(store.list("calls")) == 2)
    elif point == "agent_output":
        crash_after(store, "agent_status", lambda identifier, status, *args, **kwargs: status == "succeeded")
    elif point == "tool_executed":
        from workbench.pi_harness import PiToolHarness
        crash_after(PiToolHarness, "execute")
    elif point in {"first_artifact_committed", "publication_before_commit", "tool_started", "tool_completed"}:
        transaction = store.transaction

        @contextmanager
        def boundary():
            with transaction() as db:
                yield db
                if point.startswith("tool_"):
                    matched = db.execute(
                        "SELECT 1 FROM events WHERE kind=? LIMIT 1",
                        ("pi_tool.started" if point == "tool_started" else "pi_tool.completed",),
                    ).fetchone() is not None
                else:
                    matched = db.execute("SELECT 1 FROM artifacts LIMIT 1").fetchone() is not None
                if matched and point == "publication_before_commit":
                    os._exit(71)
            if matched:
                os._exit(71)

        store.transaction = boundary
    elif point == "cancel_before_publication":
        checkpoint = app.state.engine.checkpoint

        def cancel(run_id):
            if store.list("calls", run_id) and store.list("calls", run_id)[-1]["status"] == "succeeded":
                store.control(run_id, "cancel")
            checkpoint(run_id)

        app.state.engine.checkpoint = cancel


def initial(root, mode, point):
    if any((root / name).exists() for name in ("data", "workspace", "state.json", "provider.jsonl")):
        raise ValueError("fresh_owned_harness_fixture_required")
    workspace = root / "workspace"
    workspace.mkdir(mode=0o700)
    for name, body in (("alpha.md", "EXPLICIT_FROZEN_alpha.md"), ("beta.md", "UNSELECTED_beta.md")):
        (workspace / name).write_text(body)
        (workspace / name).chmod(0o400)
    provider = JournalHarnessProvider(root, mode)
    app = create_app(Settings(root / "data", workspace, poll_interval=0.01), provider)
    claim = app.state.store.claim
    gate = threading.Event()
    app.state.store.claim = lambda: claim() if gate.is_set() else None
    with TestClient(app) as client:
        project = post(client, "/api/projects", {"name": "Owned harness recovery", "directory": "."})
        model = post(client, "/api/models", {
            "name": "Owned harness model", "kind": "pi_sdk" if mode == "pi" else "chat_completions",
            "endpoint": "http://127.0.0.1:9999/v1", "model": "owned-harness",
        })
        task = post(client, "/api/tasks", {
            "project_id": project["id"], "title": "Owned harness interruption",
            "goal": "Verify exact recovery without hidden execution", "files": ["alpha.md", "beta.md"],
        })
        context_hash = post(client, f"/api/tasks/{task['id']}/preview", {})["context_hash"]
        base = f"/api/tasks/{task['id']}/" + ("pi-tools" if mode == "pi" else "plan-suggestions")
        config = {
            "model_id": model["id"], "files": ["alpha.md"], "max_calls": 2 if mode == "pi" else 1,
            "max_output_tokens": 1200, "call_timeout_seconds": 30,
        }
        preview = post(client, base + "/preview", config)
        body = (
            {**preview["config"], "request_id": REQUEST, "preview_hash": preview["candidate_hash"]}
            if mode == "pi" else
            {"config": config, "request_id": REQUEST, "preview_hash": preview["preview_hash"],
             "candidate_hash": preview["candidate_hash"], "consent": True}
        )
        job = post(client, base + "/prepare", body)
        save(root / "state.json", {
            "mode": mode, "point": point, "task_id": task["id"], "model_id": model["id"],
            "context_hash": context_hash, "base": base, "config": config, "job": job,
        })
        if point == "prepared":
            os._exit(71)
        provider.point = point
        install_exit(app, mode, point)
        command = {"candidate_hash": job["candidate_hash"], "consent": True}
        if mode == "suggestion":
            command["request_id"] = REQUEST
        receipt = post(client, base + "/" + REQUEST + "/execute", command)
        if point == "authorized":
            os._exit(71)
        gate.set()
        wait(app.state.store, receipt["run_id"])
        if point in {"completed", "error_ambiguous", "error_known", "invalid_output", "cancel_before_publication"}:
            os._exit(71)
        raise AssertionError("owned_harness_boundary_not_reached")


def restart(root, recovery_exit=None):
    state = json.loads((root / "state.json").read_text())
    provider = JournalHarnessProvider(root, state["mode"])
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
        run = next((run for run in app.state.store.list("runs") if run["request_id"] == REQUEST), None)
        if run:
            wait(app.state.store, run["id"])
        job = client.get(state["base"] + "/" + REQUEST)
        detail = client.get("/api/runs/" + run["id"]) if run else None
        table = "pi_tool_jobs" if state["mode"] == "pi" else "plan_suggestion_jobs"
        with app.state.store.transaction() as db:
            unknown = bool(db.execute(
                f"SELECT outcome_unknown FROM {table} WHERE request_id=?", (REQUEST,),
            ).fetchone()[0])
        count = len(entries(root))
        time.sleep(0.04)
        assert len(entries(root)) == count
        output = {
            "job_status": job.status_code, "job": job.json(), "detail_status": detail.status_code if detail else None,
            "detail": detail.json() if detail else None, "unknown": unknown, "provider_entries": count,
        }
        if unknown:
            output["blocked"] = blocked_entries(client, state)
            assert len(entries(root)) == count
        save(root / f"restart-{len(list(root.glob('restart-*.json')))}.json", output)


def blocked_entries(client, state):
    base = f"/api/tasks/{state['task_id']}"
    results = {}
    model = state["model_id"]
    ordinary = client.post(base + "/runs", json={
        "coordinator_model": model, "researcher_model": model, "reviewer_model": model,
        "context_hash": state["context_hash"], "consent": True, "request_id": "owned-ordinary-no-bypass",
    }, headers=HEADERS)
    results["research"] = ordinary.status_code
    for kind in ("plan-suggestions", "pi-tools"):
        if kind == "pi-tools" and state["mode"] != "pi":
            continue
        config = {**state["config"], "max_calls": 2 if kind == "pi-tools" else 1}
        if kind == "plan-suggestions":
            config = {key: value for key, value in config.items() if key in {
                "model_id", "files", "max_calls", "max_output_tokens", "call_timeout_seconds",
            }}
        preview = client.post(base + "/" + kind + "/preview", json=config, headers=HEADERS)
        if preview.status_code == 200:
            value = preview.json()
            body = (
                {**value["config"], "request_id": "owned-new-" + kind, "preview_hash": value["candidate_hash"]}
                if kind == "pi-tools" else
                {"config": config, "request_id": "owned-new-" + kind, "preview_hash": value["preview_hash"],
                 "candidate_hash": value["candidate_hash"], "consent": True}
            )
            preview = client.post(base + "/" + kind + "/prepare", json=body, headers=HEADERS)
        results[kind] = preview.status_code
    command = {"candidate_hash": state["job"]["candidate_hash"], "consent": True}
    if state["mode"] == "suggestion":
        command["request_id"] = REQUEST
    for operation in ("execute", "discard"):
        response = client.post(state["base"] + "/" + REQUEST + "/" + operation, json=command, headers=HEADERS)
        results["same_" + operation] = response.status_code
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("initial", "restart"))
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--mode", choices=("suggestion", "pi"), default="suggestion")
    parser.add_argument("--point", default="first_artifact_committed")
    parser.add_argument("--recovery-exit", choices=("before_commit", "after_commit"))
    args = parser.parse_args()
    validate(args.root)
    if args.command == "initial":
        initial(args.root, args.mode, args.point)
    else:
        restart(args.root, args.recovery_exit)


if __name__ == "__main__":
    main()
