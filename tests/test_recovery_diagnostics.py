import json
import os
import sqlite3
import subprocess
import sys
from contextlib import contextmanager

import pytest
from fastapi.testclient import TestClient

from test_workbench import fixture, post, seed, run_body
from workbench.recovery_diagnostics import DiagnosticError, read_diagnostic, LIMIT
from workbench.execution_contracts import DEFAULT_MODE
from workbench.devices import DEVICE_COOKIE
from test_execution_recovery_process import owned_root


def selected(fixture):
    app, provider, settings = fixture
    client = TestClient(app)
    _, model, task = seed(client)
    run = post(client, f"/api/tasks/{task['id']}/runs", run_body(model)).json()
    return client, app, provider, settings, model, task, run


def rows(store):
    with store.transaction() as db:
        tables = [row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")]
        return {name: [tuple(row) for row in db.execute(f'SELECT * FROM "{name}" ORDER BY rowid')] for name in tables}


def test_metadata_read_is_exact_readonly_and_does_not_execute(fixture, monkeypatch):
    client, app, provider, settings, model, task, run = selected(fixture)
    store = app.state.store
    agent = store.agent(run["id"], "plan", "coordinator", "PRIVATE TITLE", "PRIVATE OBJECTIVE", model["id"])
    call = store.start_call(run["id"], agent, store.get("models", model["id"]))
    store.finish_call(call, "succeeded", result={"model": model["model"], "input_tokens": 0, "output_tokens": 9})
    store.artifact(run["id"], agent["id"], "PRIVATE ARTIFACT TITLE", "research", "PRIVATE REPORT BODY")
    before = rows(store)
    original = sqlite3.connect
    traced = []

    def connection(*args, **kwargs):
        assert args[0].endswith("?mode=ro") and kwargs.get("uri") is True
        db = original(*args, **kwargs)
        db.set_trace_callback(traced.append)
        return db

    monkeypatch.setattr("workbench.database.sqlite3.connect", connection)
    value = read_diagnostic(store.path, task["id"], run_id=run["id"])
    assert value["mode"] == DEFAULT_MODE and value["persisted_phase"] == "queued"
    assert value["calls"]["items"][0]["input_tokens"] == 0
    assert value["calls"]["items"][0]["usage"] == "known"
    assert value["evidence"]["total"] == 1
    serialized = json.dumps(value)
    for private in ("PRIVATE TITLE", "PRIVATE OBJECTIVE", "PRIVATE REPORT BODY", "PRIVATE ARTIFACT TITLE",
                    "Source context.", model["endpoint"]):
        assert private not in serialized
    assert all("SELECT *" not in query.upper() for query in traced)
    assert "PRAGMA query_only=ON" in traced and "BEGIN" in traced
    monkeypatch.setattr("workbench.database.sqlite3.connect", original)
    assert rows(store) == before and provider.requests == []
    response = client.get(f"/api/tasks/{task['id']}/recovery-diagnostic?run_id={run['id']}")
    assert response.status_code == 200 and response.json() == value
    client.close()


@pytest.mark.parametrize("query", [
    "", "?run_id=x&request_id=y", "?run_id=x&run_id=y", "?request_id=x&extra=y",
    "?run_id=", "?run_id=bad%2Fid", "?run_id=" + "a" * 101,
])
def test_diagnostic_rejects_ambiguous_or_malformed_selectors(fixture, query):
    client, app, provider, _, _, task, _ = selected(fixture)
    response = client.get(f"/api/tasks/{task['id']}/recovery-diagnostic" + query)
    assert response.status_code == 422
    assert provider.requests == []
    client.close()


def test_wrong_task_missing_and_device_cookie_cannot_read(fixture):
    client, app, provider, _, _, task, run = selected(fixture)
    assert client.get(f"/api/tasks/missing/recovery-diagnostic?run_id={run['id']}").status_code == 404
    assert client.get(f"/api/tasks/{task['id']}/recovery-diagnostic?run_id=missing").status_code == 404
    client.cookies.set(DEVICE_COOKIE, "invalid-device-cookie")
    assert client.get(f"/api/tasks/{task['id']}/recovery-diagnostic?run_id={run['id']}").status_code == 403
    assert provider.requests == []
    client.close()


def test_diagnostic_obeys_authentication_and_cross_site_boundary(fixture):
    client, app, _, settings, _, task, run = selected(fixture)
    settings.access_token = "owned-diagnostic-token"
    endpoint = f"/api/tasks/{task['id']}/recovery-diagnostic?run_id={run['id']}"
    assert client.get(endpoint).status_code == 401
    assert client.get(endpoint, headers={"sec-fetch-site": "cross-site"}).status_code == 403
    client.close()


@pytest.mark.parametrize("mutation", [
    "UPDATE runs SET context='{}'",
    "UPDATE runs SET context=json_set(context,'$.mode',NULL)",
    "UPDATE runs SET context=json_set(context,'$.mode','invalid')",
    "UPDATE calls SET agent_id='other-agent'",
    "UPDATE calls SET model_id='other-model'",
    "UPDATE calls SET input_tokens=-1",
])
def test_corrupt_records_fail_closed_without_repair(fixture, mutation):
    client, app, provider, _, model, task, run = selected(fixture)
    store = app.state.store
    agent = store.agent(run["id"], "plan", "coordinator", "Plan", "goal", model["id"])
    store.start_call(run["id"], agent, store.get("models", model["id"]))
    with sqlite3.connect(store.path) as db:
        db.execute(mutation)
    if mutation == "UPDATE runs SET context='{}'":
        # Absent legacy mode is valid, but missing context hash must not confer authority.
        assert read_diagnostic(store.path, task["id"], run_id=run["id"])["execution_authorized_by_read"] is False
    else:
        with pytest.raises(DiagnosticError):
            read_diagnostic(store.path, task["id"], run_id=run["id"])
    assert provider.requests == []
    client.close()


def test_bounded_calls_evidence_and_missing_usage_remain_unknown(fixture):
    client, app, _, _, model, task, run = selected(fixture)
    store = app.state.store
    agent = store.agent(run["id"], "plan", "coordinator", "Plan", "goal", model["id"])
    with store.transaction() as db:
        for index in range(LIMIT + 2):
            db.execute(
                "INSERT INTO calls(id,run_id,agent_id,model_id,attempt,status,requested_model,started_at)"
                " VALUES(?,?,?,?,?,'succeeded','owned','time')",
                (f"call-{index}", run["id"], agent["id"], model["id"], index + 1),
            )
            db.execute(
                "INSERT INTO artifacts(id,run_id,agent_id,title,kind,content,created_at)"
                " VALUES(?,?,?,'private','research','private body','time')",
                (f"artifact-{index}", run["id"], agent["id"]),
            )
    value = read_diagnostic(store.path, task["id"], request_id=run["request_id"])
    assert value["calls"]["total"] == value["evidence"]["total"] == LIMIT + 2
    assert len(value["calls"]["items"]) == len(value["evidence"]["items"]) == LIMIT
    assert value["calls"]["has_more"] is value["evidence"]["has_more"] is True
    assert value["processing_unknown"] is None
    assert all(row["usage"] == "unknown" and row["input_tokens"] is None for row in value["calls"]["items"])
    client.close()


def test_cli_diagnose_is_metadata_only_and_preserves_database(fixture):
    client, app, provider, settings, _, task, run = selected(fixture)
    before = rows(app.state.store)
    command = [sys.executable, "-m", "workbench.database", "diagnose", "--database", str(app.state.store.path),
               "--task-id", task["id"], "--request-id", run["request_id"]]
    result = subprocess.run(command, env={**os.environ, "PYTHONPATH": "."}, capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["run"]["id"] == run["id"]
    assert "Source context." not in result.stdout
    assert rows(app.state.store) == before and provider.requests == []
    client.close()


@pytest.mark.parametrize("mode,creator", [
    ("single", "worker"), ("workers", "worker"), ("group", "worker"),
    ("suggestion", "harness"), ("pi", "harness"),
])
def test_prepared_diagnostic_matches_existing_five_mode_receipts(owned_root, mode, creator):
    from test_execution_recovery_process import process as worker_process
    from test_harness_recovery_process import process as harness_process
    helper = worker_process if creator == "worker" else harness_process
    helper(owned_root, "initial", mode=mode, point="prepared")
    state = json.loads((owned_root / "state.json").read_text())
    value = read_diagnostic(owned_root / "data" / "workbench.sqlite3", state["task_id"], request_id="owned-crash-request")
    assert value["persisted_phase"] == "prepared" and value["run"] is None
    assert value["request"]["candidate_hash"] == state["job"]["candidate_hash"]
    assert value["calls"]["total"] == value["evidence"]["total"] == 0
    assert value["unresolved_requests"]["items"][0]["request_id"] == "owned-crash-request"


def test_unknown_without_run_is_observed_without_being_unlocked(owned_root):
    from test_harness_recovery_process import process
    process(owned_root, "initial", point="prepared")
    state = json.loads((owned_root / "state.json").read_text())
    path = owned_root / "data" / "workbench.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("UPDATE plan_suggestion_jobs SET state='unknown'")
    value = read_diagnostic(path, state["task_id"], request_id="owned-crash-request")
    assert value["persisted_phase"] == "unknown" and value["processing_unknown"] is True
    assert value["run"] is None and value["request"]["state"] == "unknown"
    assert value["unresolved_requests"]["items"][0]["state"] == "unknown"
    assert value["execution_authorized_by_read"] is False


def test_future_database_version_is_not_interpreted(fixture):
    client, app, _, _, _, task, run = selected(fixture)
    with app.state.store.transaction() as db:
        db.execute("PRAGMA user_version=2")
    with pytest.raises(DiagnosticError, match="recovery_diagnostic_schema_unavailable"):
        read_diagnostic(app.state.store.path, task["id"], run_id=run["id"])
    client.close()


def test_transient_read_failure_is_not_reported_as_record_corruption(fixture, monkeypatch):
    client, app, _, _, _, task, run = selected(fixture)
    before = rows(app.state.store)

    @contextmanager
    def unavailable(*args):
        raise sqlite3.OperationalError("private database read details")
        yield

    monkeypatch.setattr("workbench.recovery_diagnostics.read_only", unavailable)
    response = client.get(f"/api/tasks/{task['id']}/recovery-diagnostic?run_id={run['id']}")
    assert response.status_code == 503
    assert response.json() == {"detail": {"code": "recovery_diagnostic_read_failed"}}
    assert rows(app.state.store) == before
    client.close()


def test_prior_unknown_call_remains_visible_when_selected_run_is_successful(fixture):
    client, app, _, _, model, task, source = selected(fixture)
    store = app.state.store
    agent = store.agent(source["id"], "plan", "coordinator", "Plan", "goal", model["id"])
    call = store.start_call(source["id"], agent, store.get("models", model["id"]))
    store.finish_call(call, "interrupted", error="server_interrupted")
    store.finish_run(source["id"], "failed", "interrupted")
    preview = post(client, f"/api/tasks/{task['id']}/preview", {}).json()
    latest = post(client, f"/api/tasks/{task['id']}/runs",
                  run_body(model, context_hash=preview["context_hash"], request_id="new-known-run")).json()
    store.finish_run(latest["id"], "succeeded")
    value = read_diagnostic(store.path, task["id"], run_id=latest["id"])
    assert value["processing_unknown"] is False
    assert {"kind": "calls", "request_id": source["request_id"], "call_id": call,
            "state": "processing_unknown"} in value["unresolved_requests"]["items"]
    client.close()
