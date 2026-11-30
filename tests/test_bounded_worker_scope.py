"""The dispatch snapshot retains the existing nested execution scope contract."""

import copy

import pytest

from test_nested_execution_scope import scoped_case, changed
from test_task_plans import plan_case
from test_workbench import fixture, post


def config(case):
    return {
        "workers": [{
            "key": key, "title": key.title(), "objective": "Inspect explicit scoped research evidence",
            "model_id": case[5]["id"], "files": ["README.md"],
        } for key in ("first", "second")],
        "parallel": 2, "max_output_tokens": 512, "call_timeout_seconds": 10, "minutes": 1,
    }


@pytest.mark.parametrize("stage", ["preview", "prepared", "queued"])
def test_changed_ready_nested_scope_cannot_authorize_frozen_workers(scoped_case, stage):
    value, case = scoped_case, scoped_case["case"]
    client, task = case[0], value["container"]
    base = f"/api/tasks/{task['id']}/worker-dispatches"
    candidate = post(client, base + "/preview", config(case))
    assert candidate.status_code == 200, candidate.text
    original = candidate.json()
    command = {
        **config(case), "request_id": "workers-scoped-original",
        "preview_hash": original["candidate_hash"],
    }
    prepared = applied = None
    if stage in {"prepared", "queued"}:
        response = post(client, base + "/prepare", command)
        assert response.status_code == 200, response.text
        prepared = response.json()
    if stage == "queued":
        response = post(client, base + "/workers-scoped-original/execute", {
            "candidate_hash": original["candidate_hash"], "consent": True,
        })
        assert response.status_code == 200, response.text
        applied = response.json()
    changed(value, stage)
    if stage == "preview":
        response = post(client, base + "/prepare", command)
        assert response.status_code == 409, response.text
        assert response.json()["detail"]["code"] == "worker_dispatch_preview_changed"
    elif stage == "prepared":
        frozen = copy.deepcopy(prepared["candidate"])
        response = post(client, base + "/workers-scoped-original/execute", {
            "candidate_hash": frozen["candidate_hash"], "consent": True,
        })
        assert response.status_code == 409, response.text
        assert response.json()["detail"]["code"] == "task_plan_scope_changed"
        assert client.get(base + "/workers-scoped-original").json()["candidate"] == frozen
    else:
        assert case[1].state.store.claim() is None
        run = case[1].state.store.get("runs", applied["run_id"])
        assert run["status"] == "failed"
        assert run["error"] == "task_plan_scope_changed"
        assert run["context"]["worker_dispatch"]["snapshot"] == original["snapshot"]
        assert case[1].state.store.list("calls", applied["run_id"]) == []
    assert case[2].requests == []
