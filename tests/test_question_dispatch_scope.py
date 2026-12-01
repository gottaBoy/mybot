"""Question groups retain current nested execution and dependency identities."""

import asyncio
import json

import pytest

from test_nested_execution_scope import scoped_case, changed
from test_task_plans import plan_case
from test_workbench import fixture, post
from test_bounded_worker_scope import config


@pytest.mark.parametrize("stage", ["preview", "prepared", "queued", "before_call"])
def test_changed_ready_nested_scope_rejects_frozen_group(scoped_case, stage):
    value, case = scoped_case, scoped_case["case"]
    client, app, task = case[0], case[1], value["container"]
    base = f"/api/tasks/{task['id']}/question-dispatches"
    preview = post(client, base + "/preview", config(case))
    assert preview.status_code == 200, preview.text
    candidate = preview.json()
    assert candidate["snapshot"]["task_plan_scope"]["scope_hash"]
    body = {**config(case), "request_id": "nested-question-dispatch", "preview_hash": candidate["candidate_hash"]}
    applied = None
    if stage != "preview":
        prepared = post(client, base + "/prepare", body)
        assert prepared.status_code == 200, prepared.text
    if stage in {"queued", "before_call"}:
        applied = post(client, base + "/nested-question-dispatch/execute", {
            "candidate_hash": candidate["candidate_hash"], "consent": True,
        })
        assert applied.status_code == 200, applied.text
    if stage == "before_call":
        run = app.state.store.claim()
        assert run["id"] == applied.json()["run_id"]
        agent = app.state.question_dispatch.claim_attempt(run["id"], "first", "nested-owned-instance")
    changed(value, stage)
    if stage == "preview":
        response = post(client, base + "/prepare", body)
        assert response.status_code == 409 and response.json()["detail"]["code"] == "question_dispatch_preview_changed"
    elif stage == "prepared":
        response = post(client, base + "/nested-question-dispatch/execute", {
            "candidate_hash": candidate["candidate_hash"], "consent": True,
        })
        assert response.status_code == 409 and response.json()["detail"]["code"] == "task_plan_scope_changed"
    elif stage == "queued":
        assert app.state.store.claim() is None
        rejected = app.state.store.get("runs", applied.json()["run_id"])
        assert rejected["status"] == "failed" and rejected["error"] == "task_plan_scope_changed"
    else:
        with pytest.raises(ValueError, match="task_plan_scope_changed"):
            app.state.store.start_call(
                run["id"], agent, run["context"]["models"][case[5]["id"]],
                candidate["snapshot"]["workers"][0]["input_hash"],
            )
    assert case[2].requests == []


def test_group_report_identity_changes_invalidate_ready_nested_dependent(scoped_case):
    value, case = scoped_case, scoped_case["case"]
    client, app, provider = case[0], case[1], case[2]
    container, dependent = value["container"], value["dependent"]
    store = app.state.store

    async def report(model, messages, max_tokens):
        provider.requests.append(messages)
        return {"text": json.dumps({"type": "report", "report": "Private group research evidence"}),
                "model": model["model"], "input_tokens": 4, "output_tokens": 3, "truncated": False}

    provider.complete = report

    def execute_group(task, request_id):
        base = f"/api/tasks/{task['id']}/question-dispatches"
        candidate = post(client, base + "/preview", config(case))
        assert candidate.status_code == 200, candidate.text
        prepared = post(client, base + "/prepare", {
            **config(case), "request_id": request_id, "preview_hash": candidate.json()["candidate_hash"],
        })
        assert prepared.status_code == 200, prepared.text
        applied = post(client, base + "/" + request_id + "/execute", {
            "candidate_hash": prepared.json()["candidate_hash"], "consent": True,
        })
        assert applied.status_code == 200, applied.text
        run = store.claim()
        assert run["id"] == applied.json()["run_id"]
        asyncio.run(app.state.engine.execute(run))
        assert store.get("runs", run["id"])["status"] == "succeeded"
        for artifact in store.list("artifacts", run["id"]):
            store.decide(artifact["id"], "accepted")
        return prepared.json()

    execute_group(container, "nested-group-source-one")
    before = client.get(f"/api/tasks/{dependent['id']}/plan").json()["gate"]
    assert before["ready"]
    base = f"/api/tasks/{dependent['id']}/question-dispatches"
    preview = post(client, base + "/preview", config(case))
    assert preview.status_code == 200, preview.text
    frozen = post(client, base + "/prepare", {
        **config(case), "request_id": "nested-group-dependent", "preview_hash": preview.json()["candidate_hash"],
    })
    assert frozen.status_code == 200, frozen.text
    assert "Private group research evidence" not in frozen.text
    execute_group(container, "nested-group-source-two")
    after = client.get(f"/api/tasks/{dependent['id']}/plan").json()["gate"]
    assert after["ready"] and after["scope_hash"] != before["scope_hash"]
    rejected = post(client, base + "/nested-group-dependent/execute", {
        "candidate_hash": frozen.json()["candidate_hash"], "consent": True,
    })
    assert rejected.status_code == 409 and rejected.json()["detail"]["code"] == "task_plan_scope_changed"
    assert len(provider.requests) == 4
