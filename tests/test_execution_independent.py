"""Independent black-box checks for ADR-0040 C01.

These tests use the disposable fixture in ``execution_contract_fixture``.
HTTP, SQLite, the worker and the coding test runner are real; provider text
and native-step responses are deterministic model fixtures.
"""

from __future__ import annotations

import copy
import json
import time

import pytest

from execution_contract_fixture import (
    ExecutionContractCase,
    close_case,
    make_case,
    post,
    research_run_body,
    seed_case,
    wait_status,
)


@pytest.fixture
def case(tmp_path):
    value = make_case(tmp_path)
    try:
        yield value
    finally:
        close_case(value)


def run_detail(case: ExecutionContractCase, run_id: str):
    response = case.client.get(f"/api/runs/{run_id}")
    assert response.status_code == 200, response.text
    return response.json()


def assert_projection(detail: dict, harness: str, scope: str, model_ids: list[str]):
    execution = detail["execution"]
    assert set(execution) == {"schema_version", "harness", "actions", "tool_scope", "models"}
    assert execution["schema_version"] == 1
    assert execution["harness"] == {"id": harness, "version": 1}
    assert execution["actions"] == {
        "pause": "boundary" if harness == "local-superagent" else "unsupported",
        "cancel": "local_request",
        "resume": "explicit_replay" if harness == "local-superagent" else "unsupported",
        "close": "unsupported",
    }
    assert execution["tool_scope"] == scope
    assert [item["model_id"] for item in execution["models"]] == sorted(model_ids)
    assert all(set(item) == {"model_id", "provider", "invocation"} for item in execution["models"])


def start_research(case: ExecutionContractCase, request_id="c01-research-run"):
    preview = post(case.client, f"/api/tasks/{case.task['id']}/preview", {}).json()
    response = post(
        case.client,
        f"/api/tasks/{case.task['id']}/runs",
        research_run_body(case.model, preview["context_hash"], request_id),
    )
    assert response.status_code == 201, response.text
    return response.json()


def prepare_coding(case: ExecutionContractCase, request_id="c01-coding-run"):
    config = {
        "model_id": case.model["id"],
        "writable": ["calculator.py"],
        "tests": ["test_calculator.py"],
        "profile": "python-unittest",
        "max_rounds": 1,
        "test_timeout": 5,
        "max_output_tokens": 2048,
    }
    preview = post(case.client, f"/api/tasks/{case.task['id']}/coding/preview", config)
    assert preview.status_code == 200, preview.text
    prepared = post(case.client, f"/api/tasks/{case.task['id']}/coding/prepare", {
        **config,
        "request_id": request_id,
        "preview_hash": preview.json()["candidate_hash"],
    })
    assert prepared.status_code == 200, prepared.text
    return config, prepared.json()


def start_coding(case: ExecutionContractCase, request_id="c01-coding-run"):
    config, job = prepare_coding(case, request_id)
    executed = post(case.client, f"/api/tasks/{case.task['id']}/coding/{request_id}/execute", {
        "candidate_hash": job["candidate_hash"],
        "consent": True,
    })
    assert executed.status_code == 200, executed.text
    return executed.json(), config


def prepare_suggestion(case: ExecutionContractCase, request_id="c01-suggestion-run"):
    config = {
        "model_id": case.model["id"],
        "files": ["README.md"],
        "max_calls": 1,
        "max_output_tokens": 1200,
        "call_timeout_seconds": 30,
    }
    preview = post(case.client, f"/api/tasks/{case.task['id']}/plan-suggestions/preview", config)
    assert preview.status_code == 200, preview.text
    prepared = post(case.client, f"/api/tasks/{case.task['id']}/plan-suggestions/prepare", {
        "request_id": request_id,
        "preview_hash": preview.json()["preview_hash"],
        "candidate_hash": preview.json()["candidate_hash"],
        "config": preview.json()["config"],
        "consent": True,
    })
    assert prepared.status_code == 200, prepared.text
    return prepared.json()


def start_suggestion(case: ExecutionContractCase, request_id="c01-suggestion-run"):
    job = prepare_suggestion(case, request_id)
    executed = post(
        case.client,
        f"/api/tasks/{case.task['id']}/plan-suggestions/{request_id}/execute",
        {"request_id": request_id, "candidate_hash": job["candidate_hash"], "consent": True},
    )
    assert executed.status_code == 200, executed.text
    return executed.json()


def prepare_pi(case: ExecutionContractCase, request_id="c01-pi-run"):
    pi_model = post(case.client, "/api/models", {
        "name": "C01 Pi fixture",
        "kind": "pi_sdk",
        "endpoint": "http://127.0.0.1:9999/v1",
        "model": "c01-pi-fixture",
    })
    assert pi_model.status_code == 201, pi_model.text
    pi_model = pi_model.json()
    case.app.state.engine.pi_tools.provider = case.provider
    config = {
        "model_id": pi_model["id"],
        "files": ["README.md"],
        "max_calls": 2,
        "max_tool_calls": 2,
        "max_tool_result_bytes": 2048,
        "max_output_tokens": 1200,
        "call_timeout_seconds": 30,
        "minutes": 2,
    }
    preview = post(case.client, f"/api/tasks/{case.task['id']}/pi-tools/preview", config)
    assert preview.status_code == 200, preview.text
    prepared = post(case.client, f"/api/tasks/{case.task['id']}/pi-tools/prepare", {
        **config,
        "request_id": request_id,
        "preview_hash": preview.json()["candidate_hash"],
    })
    assert prepared.status_code == 200, prepared.text
    return pi_model, prepared.json()


def start_pi(case: ExecutionContractCase, request_id="c01-pi-run"):
    model, job = prepare_pi(case, request_id)
    executed = post(case.client, f"/api/tasks/{case.task['id']}/pi-tools/{request_id}/execute", {
        "candidate_hash": job["candidate_hash"],
        "consent": True,
    })
    assert executed.status_code == 200, executed.text
    value = wait_status(case.client, executed.json()["run_id"], {"succeeded", "failed"})
    return value, model


def test_bootstrap_advertises_frozen_execution_contract(case):
    response = case.client.get("/api/bootstrap")
    assert response.status_code == 200
    capabilities = response.json()["capabilities"]
    assert capabilities["execution_contract_v1"] is True


def test_all_four_modes_project_exact_recorded_model_and_scope(case, monkeypatch):
    research = start_research(case)
    research_detail = wait_status(case.client, research["id"], {"succeeded", "failed"})
    assert research_detail["run"]["status"] == "succeeded", research_detail
    assert_projection(research_detail, "local-superagent", "none", [case.model["id"]])

    # Coding uses the same Task only after the research Run has settled.
    coding, _ = start_coding(case)
    coding_detail = wait_status(case.client, coding["run_id"], {"succeeded", "failed"})
    assert coding_detail["run"]["status"] == "succeeded", coding_detail
    tests = [
        json.loads(item["content"])
        for item in coding_detail["artifacts"]
        if item["kind"] == "test_result"
    ]
    assert [item["passed"] for item in sorted(tests, key=lambda item: item["round"])] == [False, True]
    assert_projection(coding_detail, "isolated-coding", "isolated_tests", [case.model["id"]])

    suggestion = start_suggestion(case)
    suggestion_detail = wait_status(case.client, suggestion["run_id"], {"succeeded", "failed"})
    assert suggestion_detail["run"]["status"] == "succeeded", suggestion_detail
    assert_projection(suggestion_detail, "plan-suggestion-v1", "none", [case.model["id"]])

    # The Pi adapter is a native-step fixture, never a text fallback.
    monkeypatch.setattr("workbench.app.step_available", lambda: True)
    pi_detail, pi_model = start_pi(case)
    assert pi_detail["run"]["status"] == "succeeded", pi_detail
    assert_projection(pi_detail, "pi-tools-v1", "frozen_read_search", [pi_model["id"]])
    assert case.provider.step_requests
    assert not any(request[0]["kind"] == "pi_sdk" for request in case.provider.complete_requests)


@pytest.mark.parametrize(
    ("starter", "unsupported"),
    [
        ("coding", "pause"),
        ("suggestion", "pause"),
        ("pi", "pause"),
    ],
)
def test_non_research_controls_are_rejected_without_store_mutation(case, monkeypatch, starter, unsupported):
    monkeypatch.setattr("workbench.app.step_available", lambda: True)
    if starter == "coding":
        receipt, _ = start_coding(case, "c01-coding-control")
    elif starter == "suggestion":
        receipt = start_suggestion(case, "c01-suggestion-control")
    else:
        _, receipt = prepare_pi(case, "c01-pi-control")
        response = post(case.client, f"/api/tasks/{case.task['id']}/pi-tools/c01-pi-control/execute", {
            "candidate_hash": receipt["candidate_hash"],
            "consent": True,
        })
        assert response.status_code == 200, response.text
        receipt = response.json()
    run_id = receipt["run_id"] if "run_id" in receipt else receipt["id"]
    before = wait_status(case.client, run_id, {"succeeded", "failed"})
    assert before["run"]["status"] == "succeeded", before
    before_events = copy.deepcopy(before["events"])
    # A short delay ensures the test observes the real queued/running path.
    time.sleep(0.01)
    response = post(case.client, f"/api/runs/{run_id}/{unsupported}", {})
    assert response.status_code in {409, 422}
    after = run_detail(case, run_id)
    assert after["run"]["status"] == before["run"]["status"]
    assert after["events"] == before_events
    assert len(after["calls"]) == len(before["calls"])


def test_store_direct_control_does_not_bypass_suggestion_authority(case):
    receipt = start_suggestion(case, "c01-suggestion-store-control")
    run_id = receipt["run_id"]
    before = case.app.state.store.get("runs", run_id)
    before_events = case.app.state.store.events(run_id)
    with pytest.raises(ValueError):
        case.app.state.store.control(run_id, "resume")
    with pytest.raises(ValueError):
        case.app.state.store.control(run_id, "pause")
    assert case.app.state.store.get("runs", run_id) == before
    assert case.app.state.store.events(run_id) == before_events


@pytest.mark.parametrize("invalid_mode", ["unknown-execution-mode", [], {}])
def test_unknown_mode_fails_closed_on_detail_and_control(case, invalid_mode):
    run = start_research(case, "c01-unknown-mode")
    with case.app.state.store.transaction() as db:
        row = db.execute("SELECT context FROM runs WHERE id=?", (run["id"],)).fetchone()
        context = json.loads(row["context"])
        context["mode"] = invalid_mode
        db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), run["id"]))
    detail = case.client.get(f"/api/runs/{run['id']}")
    assert detail.status_code == 409
    control = post(case.client, f"/api/runs/{run['id']}/cancel", {})
    assert control.status_code == 409


def test_corrupt_recorded_binding_fails_before_any_new_model_call(case):
    run = start_research(case, "c01-corrupt-binding")
    with case.app.state.store.transaction() as db:
        row = db.execute("SELECT context FROM runs WHERE id=?", (run["id"],)).fetchone()
        context = json.loads(row["context"])
        model_id = next(iter(context["models"]))
        context["models"][model_id]["kind"] = "unknown_provider"
        db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), run["id"]))
    calls_before = len(case.provider.complete_requests)
    detail = case.client.get(f"/api/runs/{run['id']}")
    assert detail.status_code == 409
    assert len(case.provider.complete_requests) == calls_before
