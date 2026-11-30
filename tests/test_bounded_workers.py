from __future__ import annotations

import asyncio
import json
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

from execution_contract_fixture import (
    ExecutionContractProvider,
    post,
    seed_case,
)
from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError
from workbench.bounded_workers import WorkerDispatchError, _unknown_call
from test_devices import insert_pending_question_lock


def wait_status(client, run_id, statuses):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        value = client.get(f"/api/runs/{run_id}").json()
        if value["run"]["status"] in statuses:
            return value
        time.sleep(0.01)
    raise AssertionError(value)


@pytest.fixture
def worker_case(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "README.md").write_text("readme", encoding="utf-8")
    (workspace / "calculator.py").write_text("def add(a, b):\n    return a + b\n", encoding="utf-8")
    settings = Settings(tmp_path / "data", workspace, poll_interval=0.01)
    provider = ExecutionContractProvider(delay=0.01)
    app = create_app(settings, provider)
    with TestClient(app) as client:
        project, model, task = seed_case(
            client, files=["README.md", "calculator.py"],
        )
        yield client, app, provider, project, model, task


def dispatch_config(model, *, parallel=2):
    return {
        "workers": [
            {
                "key": "alpha",
                "title": "Alpha",
                "objective": "Inspect README evidence",
                "model_id": model["id"],
                "files": ["README.md"],
            },
            {
                "key": "beta",
                "title": "Beta",
                "objective": "Inspect calculator evidence",
                "model_id": model["id"],
                "files": ["calculator.py"],
            },
        ],
        "parallel": parallel,
        "max_output_tokens": 1800,
        "call_timeout_seconds": 120,
        "minutes": 5,
    }


def prepare(client, task, model, request_id="worker-request-1", **changes):
    config = {**dispatch_config(model), **changes}
    preview = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/preview", config,
    )
    assert preview.status_code == 200, preview.text
    prepared = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/prepare",
        {**config, "request_id": request_id, "preview_hash": preview.json()["candidate_hash"]},
    )
    assert prepared.status_code == 200, prepared.text
    return prepared.json()


def test_prepare_is_zero_call_and_applied_receipt_has_two_attempts(worker_case):
    client, app, provider, _, model, task = worker_case
    prepared = prepare(client, task, model)
    assert prepared["state"] == "prepared"
    assert prepared["workers"] == []
    assert set(prepared) == {
        "schema_version", "unit", "request_id", "task_id", "candidate_hash",
        "state", "run_id", "candidate", "created_at", "run", "workers",
    }
    assert provider.complete_requests == []
    replay = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/prepare",
        {
            **dispatch_config(model), "request_id": prepared["request_id"],
            "preview_hash": prepared["candidate_hash"],
        },
    )
    assert replay.json() == prepared
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    assert [worker["worker_key"] for worker in applied["workers"]] == ["alpha", "beta"]
    result = wait_status(client, applied["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded", result
    assert len(provider.complete_requests) == 2
    assert {call["agent_id"] for call in result["calls"]} == {
        worker["agent_id"] for worker in result["worker_dispatch"]["workers"]
    }
    assert [artifact["kind"] for artifact in result["artifacts"]] == ["report", "report"]
    assert all(artifact["decision"] == "pending" for artifact in result["artifacts"])
    assert result["execution"]["schema_version"] == 2
    assert result["execution"]["harness"]["id"] == "bounded-workers-v1"
    assert "worker_dispatch" in result["run"]["context"]
    assert "bounded_workers" not in result["run"]["context"]
    assert set(result["worker_dispatch"]) == {
        "schema_version", "unit", "request_id", "task_id", "run_id",
        "candidate_hash", "outcome_unknown", "workers",
    }
    prompts = [messages[-1]["content"] for _, messages, _ in provider.complete_requests]
    assert "Inspect calculator evidence" not in prompts[0]
    assert "Inspect README evidence" not in prompts[1]
    assert "calculator.py" not in prompts[0]
    assert "README.md" not in prompts[1]


def test_pending_c03_question_blocks_c02_preview(worker_case):
    client, app, _, _, model, task = worker_case
    insert_pending_question_lock(app.state.store, task["id"])
    response = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/preview",
        dispatch_config(model),
    )
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "worker_question_pending"


def test_one_worker_failure_retains_other_report(worker_case):
    client, _, provider, _, model, task = worker_case
    original = provider.complete

    async def fail_beta(model_value, messages, max_tokens):
        if "Inspect calculator evidence" in messages[-1]["content"]:
            raise ProviderError("fixture_beta_failure")
        return await original(model_value, messages, max_tokens)

    provider.complete = fail_beta
    prepared = prepare(client, task, model, request_id="worker-partial-1")
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    result = wait_status(client, applied["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "failed"
    workers = {item["worker_key"]: item for item in result["worker_dispatch"]["workers"]}
    assert workers["alpha"]["status"] == "succeeded"
    assert workers["beta"]["status"] == "failed"
    assert len(result["artifacts"]) == 1


def test_unknown_is_sticky_get_only(worker_case):
    client, _, provider, _, model, task = worker_case

    async def unknown(*_):
        raise ProviderError("provider_timeout_outcome_unknown")

    provider.complete = unknown
    prepared = prepare(client, task, model, request_id="worker-unknown-1")
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    result = wait_status(client, applied["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "failed"
    assert result["worker_dispatch"]["outcome_unknown"] is True
    retry = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    )
    assert retry.status_code == 409
    assert retry.json()["detail"]["code"] == "worker_dispatch_outcome_unknown_get_only"
    discard = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/discard",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    )
    assert discard.status_code == 409


@pytest.mark.parametrize(("code", "detail", "unknown"), [
    ("provider_http_400", {}, False),
    ("provider_http_401", {}, False),
    ("pi_sdk_provider_rejected", {"http_status": 400, "requests": 1}, False),
    ("pi_sdk_provider_rejected", {"http_status": 401, "requests": 1}, False),
    ("provider_http_502", {}, True),
    ("provider_http_503", {}, True),
    ("pi_sdk_provider_rejected", {"http_status": 502, "requests": 1}, True),
    ("provider_http_408", {}, True),
    ("provider_http_499", {}, True),
    ("pi_sdk_provider_rejected", {"http_status": 408, "requests": 1}, True),
    ("pi_sdk_provider_rejected", {"requests": 1}, True),
    ("pi_sdk_provider_rejected", {}, True),
    ("pi_sdk_provider_rejected", {"http_status": 200, "requests": 1}, True),
    ("pi_sdk_provider_rejected", {"http_status": 502, "requests": 0}, True),
    ("provider_http_401", {"http_status": 502, "requests": 1}, True),
])
def test_rejection_status_preserves_unknown_and_finishes_live_sibling(worker_case, code, detail, unknown):
    client, app, provider, _, model, task = worker_case
    requests = []
    original = provider.complete

    async def reject_alpha(model_value, messages, max_tokens):
        key = "alpha" if "Inspect README evidence" in messages[-1]["content"] else "beta"
        requests.append(key)
        if key == "alpha":
            raise ProviderError(code, detail=detail)
        return await original(model_value, messages, max_tokens)

    provider.complete = reject_alpha
    prepared = prepare(client, task, model, request_id="worker-http-rejection", parallel=1)
    endpoint = f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}"
    control = {"candidate_hash": prepared["candidate_hash"], "consent": True}
    applied = post(client, endpoint + "/execute", control).json()
    result = wait_status(client, applied["run_id"], {"failed"})
    assert requests == ["alpha", "beta"]
    assert result["worker_dispatch"]["outcome_unknown"] is unknown
    alpha, beta = result["worker_dispatch"]["workers"]
    assert alpha["status"] == "failed" and alpha["outcome_unknown"] is unknown
    assert beta["status"] == "succeeded" and beta["outcome_unknown"] is False
    assert beta["artifact_id"] in {artifact["id"] for artifact in result["artifacts"]}
    assert len(result["calls"]) == 2
    call = next(call for call in result["calls"] if call["agent_id"] == alpha["agent_id"])
    assert call["error"] == code
    assert call["input_tokens"] is None and call["output_tokens"] is None
    assert call["error_detail"] == detail
    replay = post(client, endpoint + "/execute", control)
    assert replay.status_code == (409 if unknown else 200), replay.text
    fresh = post(client, f"/api/tasks/{task['id']}/worker-dispatches/prepare", {
        **dispatch_config(model, parallel=1),
        "request_id": "worker-after-http-rejection", "preview_hash": prepared["candidate_hash"],
    })
    assert fresh.status_code == (409 if unknown else 200), fresh.text
    app.state.store.recover()
    reconciled = client.get(endpoint).json()
    assert reconciled["run"]["outcome_unknown"] is unknown
    assert reconciled["workers"][1]["artifact_id"] == beta["artifact_id"]
    assert all(worker["attempt"] == 1 for worker in reconciled["workers"])
    assert requests == ["alpha", "beta"]


@pytest.mark.parametrize(("code", "detail", "unknown"), [
    ("missing_api_key", {}, False),
    ("codex_cli_not_found", {}, False),
    ("pi_sdk_invalid_input", {"requests": 0}, False),
    ("pi_sdk_start_failed", {"requests": 0}, False),
    ("pi_sdk_start_failed", {"process_reaped": False}, False),
    ("pi_sdk_start_failed", {"process_reaped": True}, True),
    ("pi_sdk_invalid_input", {"requests": 1}, True),
    ("pi_sdk_start_failed", {"requests": 1}, True),
    ("pi_sdk_provider_rejected", {"requests": 0}, True),
    ("pi_sdk_provider_rejected", {"http_status": 401, "requests": 0}, True),
    ("pi_sdk_provider_rejected", {"http_status": 401, "requests": 2}, True),
    ("pi_sdk_provider_rejected", {"http_status": True, "requests": 1}, True),
    ("output_truncated", {"http_status": 200, "requests": 1}, False),
    ("output_truncated", {"http_status": 502, "requests": 1}, True),
    ("provider_http_401", {"outcome_unknown": True}, True),
])
def test_known_preflight_and_metered_response_require_consistent_diagnostics(code, detail, unknown):
    assert _unknown_call({
        "status": "failed", "error": code, "error_detail": json.dumps(detail),
    }) is unknown


def test_prepared_worker_blocks_other_execution(worker_case):
    client, _, _, _, model, task = worker_case
    prepared = prepare(client, task, model, request_id="worker-lock-1")
    preview = post(client, f"/api/tasks/{task['id']}/preview", {}).json()
    ordinary = post(client, f"/api/tasks/{task['id']}/runs", {
        "coordinator_model": model["id"], "researcher_model": model["id"],
        "reviewer_model": model["id"], "max_calls": 4, "parallel": 2,
        "minutes": 5, "max_output_tokens": 1800, "consent": True,
        "request_id": "ordinary-blocked-1", "context_hash": preview["context_hash"],
    })
    assert ordinary.status_code == 409
    assert "worker_dispatch" in ordinary.text
    assert prepared["state"] == "prepared"


def test_transactional_claim_and_single_call_admission(worker_case, monkeypatch):
    client, app, _, _, model, task = worker_case
    claim = app.state.store.claim
    monkeypatch.setattr(app.state.store, "claim", lambda: None)
    prepared = prepare(client, task, model, request_id="worker-claim-once")
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    run = claim()
    assert run["id"] == applied["run_id"]
    service = app.state.worker_dispatch
    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = list(pool.map(
            lambda owner: service.claim_attempt(prepared["request_id"], "alpha", owner),
            ["owner-a", "owner-b"],
        ))
    acquired = [row for row in attempts if row is not None]
    assert len(acquired) == 1
    attempt = acquired[0]
    with pytest.raises(WorkerDispatchError, match="worker_dispatch_attempt_claim_conflict"):
        service.settle_attempt(
            prepared["request_id"], "alpha", status="failed",
            instance_id="wrong-owner",
        )
    agent = {
        "id": attempt["agent_id"], "model_id": attempt["model_id"],
        "_worker_instance_id": attempt["owner_instance_id"],
    }
    frozen = run["context"]["models"][attempt["model_id"]]
    call_id = app.state.store.start_call(run["id"], agent, frozen, attempt["input_hash"])
    with pytest.raises(ValueError, match="worker_dispatch_attempt_call_exists"):
        app.state.store.start_call(run["id"], agent, frozen, attempt["input_hash"])
    with app.state.store.transaction() as db:
        row = db.execute(
            "SELECT * FROM worker_dispatch_attempts WHERE id=?", (attempt["id"],),
        ).fetchone()
        assert row["call_id"] == call_id
        assert row["started_at"] is not None
    assert len(app.state.store.list("calls", run["id"])) == 1
    app.state.store.finish_call(call_id, "succeeded", result={
        "text": "known", "input_tokens": 1, "output_tokens": 1, "model": frozen["model"],
    })
    settled = service.settle_attempt(
        prepared["request_id"], "alpha", status="failed", error="owned_fixture_failure",
        instance_id=attempt["owner_instance_id"],
    )
    assert settled["status"] == "failed"
    replay = service.settle_attempt(
        prepared["request_id"], "alpha", status="succeeded",
        instance_id=attempt["owner_instance_id"],
    )
    assert replay["status"] == "failed"
    app.state.store.finish_run(run["id"], "failed", "owned_fixture_cleanup")


def test_both_reports_require_human_acceptance(worker_case):
    client, app, _, _, model, task = worker_case
    from workbench.task_plans import reviewed_run
    prepared = prepare(client, task, model, request_id="worker-reviewed-two")
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    result = wait_status(client, applied["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded"
    artifacts = result["artifacts"]
    with app.state.store.transaction() as db:
        assert reviewed_run(db, task["id"])["state"] == "review_pending"
    post(client, f"/api/artifacts/{artifacts[0]['id']}/decision", {"decision": "accepted"})
    with app.state.store.transaction() as db:
        assert reviewed_run(db, task["id"])["state"] == "review_pending"
    post(client, f"/api/artifacts/{artifacts[1]['id']}/decision", {"decision": "accepted"})
    with app.state.store.transaction() as db:
        state = reviewed_run(db, task["id"])
        assert state["state"] == "accepted"
        assert len(state["reports"]) == 2


@pytest.mark.parametrize("provider_kind,effective", [("chat_completions", 2), ("codex_cli", 1)])
def test_actual_request_overlap_and_codex_narrowing(worker_case, provider_kind, effective):
    client, _, provider, _, model, task = worker_case
    if provider_kind == "codex_cli":
        model = post(client, "/api/models", {
            "name": "Owned Codex fixture", "kind": "codex_cli",
            "endpoint": "codex://local", "model": "owned-codex-fixture",
        }).json()
    active, peak = 0, 0
    original = provider.complete

    async def measured(model_value, messages, max_tokens):
        nonlocal active, peak
        active += 1
        peak = max(peak, active)
        try:
            await asyncio.sleep(0.04)
            return await original(model_value, messages, max_tokens)
        finally:
            active -= 1

    provider.complete = measured
    prepared = prepare(client, task, model, request_id="worker-overlap-check")
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    result = wait_status(client, applied["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded", result
    assert peak == effective
    assert result["harness"]["requested_parallel"] == 2
    assert result["harness"]["effective_parallel"] == effective


def test_restart_keeps_completed_report_and_never_replays_remaining_worker(worker_case, monkeypatch):
    client, app, provider, _, model, task = worker_case
    claim = app.state.store.claim
    monkeypatch.setattr(app.state.store, "claim", lambda: None)
    prepared = prepare(client, task, model, request_id="worker-restart-original")
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    run = claim()
    service = app.state.worker_dispatch
    attempt = service.claim_attempt(prepared["request_id"], "alpha", "owned-runtime")
    frozen = run["context"]["models"][attempt["model_id"]]
    call_id = app.state.store.start_call(run["id"], {
        "id": attempt["agent_id"], "model_id": attempt["model_id"],
        "_worker_instance_id": "owned-runtime",
    }, frozen, attempt["input_hash"])
    app.state.store.finish_call(call_id, "succeeded", result={
        "text": "Completed before restart", "input_tokens": 1, "output_tokens": 2,
        "model": frozen["model"],
    })
    service.publish_report(prepared["request_id"], "alpha", "Completed before restart", "owned-runtime")
    app.state.store.recover()
    job = service.read(task["id"], prepared["request_id"])
    assert job["run"]["status"] == "failed"
    assert job["run"]["outcome_unknown"] is False
    assert job["workers"][0]["artifact_id"] is not None
    assert job["workers"][1]["status"] == "failed"
    assert claim() is None
    assert provider.complete_requests == []
    assert len(app.state.store.list("calls", applied["run_id"])) == 1
    assert len(app.state.store.list("artifacts", applied["run_id"])) == 1
    assert client.get(f"/api/runs/{applied['run_id']}/retry-preview").status_code == 409


def test_started_request_restart_keeps_sticky_unknown(worker_case, monkeypatch):
    client, app, provider, _, model, task = worker_case
    claim = app.state.store.claim
    monkeypatch.setattr(app.state.store, "claim", lambda: None)
    prepared = prepare(client, task, model, request_id="worker-restart-unknown")
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    run = claim()
    attempt = app.state.worker_dispatch.claim_attempt(prepared["request_id"], "alpha", "owned-runtime")
    app.state.store.start_call(run["id"], {
        "id": attempt["agent_id"], "model_id": attempt["model_id"],
        "_worker_instance_id": "owned-runtime",
    }, run["context"]["models"][attempt["model_id"]], attempt["input_hash"])
    app.state.store.recover()
    job = app.state.worker_dispatch.read(task["id"], prepared["request_id"])
    assert job["run"]["status"] == "failed"
    assert job["run"]["outcome_unknown"] is True
    assert job["workers"][0]["outcome_unknown"] is True
    assert job["workers"][1]["call_id"] is None
    assert claim() is None
    assert provider.complete_requests == []
    assert len(app.state.store.list("calls", applied["run_id"])) == 1


def test_oversized_report_preserves_known_call_usage(worker_case):
    client, _, provider, _, model, task = worker_case
    original = provider.complete

    async def oversized(model_value, messages, max_tokens):
        result = await original(model_value, messages, max_tokens)
        return {**result, "text": "X" * 32769}

    provider.complete = oversized
    prepared = prepare(client, task, model, request_id="worker-report-too-large")
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    result = wait_status(client, applied["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "failed"
    assert result["worker_dispatch"]["outcome_unknown"] is False
    assert result["artifacts"] == []
    assert all(call["status"] == "succeeded" and call["input_tokens"] == 12 for call in result["calls"])


def test_prepared_sources_are_frozen_and_public_events_have_no_bodies(worker_case, monkeypatch):
    client, _, provider, _, model, task = worker_case
    prepared = prepare(client, task, model, request_id="worker-source-frozen")

    def deny_reopen(*_):
        raise AssertionError("Execution must use only the frozen source bank")

    monkeypatch.setattr("workbench.bounded_workers.snapshot_files", deny_reopen)
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    result = wait_status(client, applied["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded", result
    job = client.get(
        f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}",
    ).json()
    assert "def add(a, b)" not in json.dumps(job)
    assert "def add(a, b)" not in json.dumps(result["events"])
    assert len(provider.complete_requests) == 2


def test_cancel_serial_request_retains_unknown_and_known_unstarted_rows(worker_case):
    client, _, provider, _, model, task = worker_case

    async def slow(model_value, messages, max_tokens):
        provider.complete_requests.append((model_value, messages, max_tokens))
        await asyncio.sleep(30)
        raise AssertionError("Cancel must stop the local awaited request")

    provider.complete = slow
    prepared = prepare(client, task, model, request_id="worker-active-cancel", parallel=1)
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    deadline = time.monotonic() + 5
    while not provider.complete_requests and time.monotonic() < deadline:
        time.sleep(0.01)
    assert len(provider.complete_requests) == 1
    response = post(client, f"/api/runs/{applied['run_id']}/cancel", {})
    assert response.status_code == 200
    result = wait_status(client, applied["run_id"], {"canceled"})
    assert result["worker_dispatch"]["outcome_unknown"] is True
    alpha, beta = result["worker_dispatch"]["workers"]
    assert alpha["status"] == "canceled" and alpha["outcome_unknown"] is True
    assert alpha["call_id"] is not None
    assert beta["status"] == "canceled" and beta["outcome_unknown"] is False
    assert beta["call_id"] is None
    assert result["artifacts"] == []
    assert len(provider.complete_requests) == 1


def test_actual_per_call_timeout_does_not_replay(worker_case):
    client, _, provider, _, model, task = worker_case

    async def slow(model_value, messages, max_tokens):
        provider.complete_requests.append((model_value, messages, max_tokens))
        if "Inspect README evidence" in messages[-1]["content"]:
            await asyncio.sleep(30)
        return {
            "text": "Authorized sibling report", "model": model_value["model"],
            "input_tokens": 3, "output_tokens": 2, "truncated": False,
        }

    provider.complete = slow
    prepared = prepare(
        client, task, model, request_id="worker-actual-timeout",
        call_timeout_seconds=10,
    )
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    deadline = time.monotonic() + 15
    result = None
    while time.monotonic() < deadline:
        result = client.get(f"/api/runs/{applied['run_id']}").json()
        if result["run"]["status"] == "failed":
            break
        time.sleep(0.02)
    assert result["run"]["status"] == "failed", result
    assert result["worker_dispatch"]["outcome_unknown"] is True
    assert len(result["artifacts"]) == 1
    assert len(provider.complete_requests) == len(result["calls"]) == 2
    call = next(call for call in result["calls"] if call["error"] == "call_timeout_outcome_unknown")
    assert call["duration_ms"] >= 9900
    assert call["input_tokens"] is None
    replay = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    )
    assert replay.status_code == 409
    assert len(provider.complete_requests) == 2


@pytest.mark.parametrize("unknown", [False, True])
def test_shared_execution_and_structure_paths_respect_worker_lock(worker_case, monkeypatch, unknown):
    client, app, provider, _, model, task = worker_case
    claim = app.state.store.claim
    monkeypatch.setattr(app.state.store, "claim", lambda: None)
    ordinary_preview = post(client, f"/api/tasks/{task['id']}/preview", {}).json()
    ordinary_body = {
        "coordinator_model": model["id"], "researcher_model": model["id"],
        "reviewer_model": model["id"], "max_calls": 4, "parallel": 2,
        "minutes": 5, "max_output_tokens": 1800, "consent": True,
        "request_id": "ordinary-before-worker-lock", "context_hash": ordinary_preview["context_hash"],
    }
    source = post(client, f"/api/tasks/{task['id']}/runs", ordinary_body).json()
    app.state.store.finish_run(source["id"], "failed", "owned_fixture_failure")
    recovery_preview = client.get(f"/api/runs/{source['id']}/retry-preview").json()
    prepared = prepare(client, task, model, request_id="worker-cross-mode-lock")
    if unknown:
        async def uncertain(*_):
            raise ProviderError("provider_connection_error")
        provider.complete = uncertain
        applied = post(
            client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
            {"candidate_hash": prepared["candidate_hash"], "consent": True},
        ).json()
        run = claim()
        asyncio.run(app.state.engine.execute(run))
        result = client.get(f"/api/runs/{applied['run_id']}").json()
        assert result["worker_dispatch"]["outcome_unknown"] is True
    turn = post(client, f"/api/tasks/{task['id']}/turns", {
        "request_id": "saved-during-worker-lock", "content": "A saved message is not model memory",
    }).json()
    turn_preview = post(client, f"/api/tasks/{task['id']}/turns/{turn['id']}/preview", {}).json()
    turn_response = post(client, f"/api/tasks/{task['id']}/turns/{turn['id']}/prepare", {
        "coordinator_model": model["id"], "researcher_model": model["id"],
        "reviewer_model": model["id"], "context_hash": turn_preview["context_hash"],
    })
    assert turn_response.status_code == 409, turn_response.text
    ordinary_response = post(client, f"/api/tasks/{task['id']}/runs", {
        **ordinary_body, "request_id": "ordinary-during-worker-lock",
    })
    assert ordinary_response.status_code == 409, ordinary_response.text
    recovery_response = post(client, f"/api/runs/{source['id']}/recovery-intents", {
        "request_id": "recovery-during-worker-lock", "mode": "retry",
        "snapshot_hash": recovery_preview["snapshot_hash"], "config": recovery_preview["defaults"],
    })
    assert recovery_response.status_code == 409, recovery_response.text
    coding_response = post(client, f"/api/tasks/{task['id']}/coding/prepare", {
        "model_id": model["id"], "writable": ["calculator.py"], "tests": ["test_calculator.py"],
        "request_id": "coding-during-worker-lock", "preview_hash": "0" * 64,
    })
    assert coding_response.status_code == 409, coding_response.text
    pi_response = post(client, f"/api/tasks/{task['id']}/pi-tools/prepare", {
        "model_id": model["id"], "files": [],
        "request_id": "pi-during-worker-lock", "preview_hash": "0" * 64,
    })
    assert pi_response.status_code == 409, pi_response.text
    suggestion_response = post(client, f"/api/tasks/{task['id']}/plan-suggestions/prepare", {
        "config": {"model_id": model["id"]}, "request_id": "suggestion-during-worker-lock",
        "candidate_hash": "0" * 64, "preview_hash": "0" * 64, "consent": True,
    })
    assert suggestion_response.status_code == 409, suggestion_response.text
    definition = {"items": [{
        "key": key, "title": key.title(), "goal": "Inspect explicit bounded work",
        "acceptance": "Report is accepted by a human", "files": ["README.md"], "depends_on": [],
    } for key in ("first", "second")]}
    plan_preview = post(client, f"/api/tasks/{task['id']}/plan/preview", definition).json()
    plan_response = post(client, f"/api/tasks/{task['id']}/plan", {
        **definition, "request_id": "plan-during-worker-lock",
        "preview_hash": plan_preview["preview_hash"], "consent": True,
    })
    assert plan_response.status_code == 409, plan_response.text
    from workbench.task_plan_revisions import task_blockers
    with app.state.store.transaction() as db:
        assert "prepared_or_unknown_worker_dispatch" in task_blockers(db, task["id"])
        assert db.execute("SELECT COUNT(*) FROM recovery_intents").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM coding_jobs").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM plan_suggestion_jobs").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM pi_tool_jobs").fetchone()[0] == 0
    assert provider.complete_requests == []


@pytest.mark.parametrize("change", [
    {"workers": []}, {"workers": [{}]}, {"workers": [{}, {}, {}]},
    {"parallel": True}, {"parallel": 3}, {"parallel": 0},
    {"max_output_tokens": 255}, {"max_output_tokens": 8193},
    {"call_timeout_seconds": 9}, {"call_timeout_seconds": 181},
    {"minutes": 0}, {"minutes": 11}, {"max_calls": 3}, {"tools": ["shell"]},
])
def test_invalid_finite_config_has_no_execution_effect(worker_case, change):
    client, app, provider, _, model, task = worker_case
    response = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/preview",
        {**dispatch_config(model), **change},
    )
    assert response.status_code == 422
    assert app.state.store.list("runs") == []
    assert provider.complete_requests == []
    with app.state.store.transaction() as db:
        assert db.execute("SELECT COUNT(*) FROM worker_dispatch_jobs").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM worker_dispatch_attempts").fetchone()[0] == 0


@pytest.mark.parametrize("table,field,value", [
    ("tasks", "goal", "Changed exact Task goal"),
    ("projects", "directory", "changed-project-root"),
    ("models", "model", "changed-model-binding"),
    ("models", "key_env", "WORKBENCH_MODEL_DRIFT_KEY"),
])
def test_current_private_identity_drift_denies_execute_without_call(worker_case, table, field, value):
    client, app, provider, project, model, task = worker_case
    prepared = prepare(client, task, model, request_id="worker-private-drift")
    identifier = task["id"] if table == "tasks" else project["id"] if table == "projects" else model["id"]
    with app.state.store.transaction() as db:
        db.execute(f"UPDATE {table} SET {field}=? WHERE id=?", (value, identifier))
    response = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    )
    assert response.status_code == 409, response.text
    stored = client.get(f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}")
    assert stored.status_code == 200, stored.text
    assert stored.json()["candidate"] == prepared["candidate"]
    assert app.state.store.list("runs") == []
    assert app.state.store.list("calls") == []
    assert provider.complete_requests == []


def test_empty_explicit_file_subsets_never_expand_to_task_catalog(worker_case):
    client, _, provider, _, model, task = worker_case
    selected = dispatch_config(model)["workers"]
    selected = [{**worker, "files": []} for worker in selected]
    prepared = prepare(client, task, model, request_id="worker-empty-files", workers=selected)
    response = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": False},
    )
    assert response.status_code == 422
    assert provider.complete_requests == []
    applied = post(
        client, f"/api/tasks/{task['id']}/worker-dispatches/{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    ).json()
    result = wait_status(client, applied["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded"
    for _, messages, _ in provider.complete_requests:
        assert "README.md" not in messages[-1]["content"]
        assert "calculator.py" not in messages[-1]["content"]
        assert "def add" not in messages[-1]["content"]
