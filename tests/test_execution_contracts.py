from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

import pytest

from execution_contract_fixture import close_case, make_case, post, research_run_body, wait_status
from workbench.execution_contracts import (
    ExecutionContractError,
    ModelBinding,
    execution_projection,
    resolve_execution,
)
from workbench.execution_ports import HarnessPort, ModelPortRegistry
from workbench.provider import ProviderError, ProviderRouter


def model(model_id="model-a", kind="chat_completions"):
    return {
        "id": model_id,
        "kind": kind,
        "endpoint": "codex://local" if kind == "codex_cli" else "http://127.0.0.1:9999/v1",
        "model": "fixture",
        "key_env": "",
    }


def research_run(kind="chat_completions"):
    recorded = model(kind=kind)
    return {
        "config": {
            "coordinator_model": recorded["id"],
            "researcher_model": recorded["id"],
            "reviewer_model": recorded["id"],
        },
        "context": {"models": {recorded["id"]: recorded}},
    }


def test_missing_mode_and_model_kind_use_only_legacy_defaults():
    run = research_run()
    del run["context"]["models"]["model-a"]["kind"]
    projection = execution_projection(run)
    assert projection["harness"] == {"id": "local-superagent", "version": 1}
    assert projection["models"] == [{
        "model_id": "model-a", "provider": "chat_completions", "invocation": "text",
    }]


@pytest.mark.parametrize("invalid", [None, "", [], {}, "future-v1", "x" * 101])
def test_present_malformed_or_unknown_mode_fails_closed(invalid):
    run = research_run()
    run["context"]["mode"] = invalid
    with pytest.raises(ExecutionContractError) as error:
        resolve_execution(run)
    assert error.value.code == "execution_mode_invalid"


def test_nonresearch_candidate_model_is_required_and_exact():
    run = research_run()
    run["context"]["mode"] = "coding-v1"
    run["context"]["coding"] = {"config": {"model_id": "model-a"}}
    with pytest.raises(ExecutionContractError) as error:
        resolve_execution(run)
    assert error.value.code == "execution_model_invalid"

    run["context"]["coding"]["model"] = {
        "id": "model-a", "endpoint": run["context"]["models"]["model-a"]["endpoint"],
        "model": "fixture", "key_env": "",
    }
    assert resolve_execution(run).projection()["harness"]["id"] == "isolated-coding"


def test_pi_snapshot_public_identity_is_required_without_persisted_key_env():
    pi = model(kind="pi_sdk")
    run = {
        "config": {
            "coordinator_model": "model-a",
            "researcher_model": "model-a",
            "reviewer_model": "model-a",
        },
        "context": {
            "mode": "pi-tools-v1",
            "models": {"model-a": pi},
            "pi_tools": {"config": {"model_id": "model-a"}, "snapshot": {
                "model": {key: pi[key] for key in ("id", "kind", "endpoint", "model")},
            }},
        },
    }
    assert resolve_execution(run).projection()["models"][0]["invocation"] == "native_tools"
    del run["context"]["pi_tools"]["snapshot"]["model"]["endpoint"]
    with pytest.raises(ExecutionContractError):
        resolve_execution(run)


def test_provider_kind_and_native_invocation_are_exactly_admitted():
    run = research_run("unknown-provider")
    with pytest.raises(ExecutionContractError) as error:
        resolve_execution(run)
    assert error.value.code == "execution_provider_invalid"

    native = ModelBinding("model-a", "chat_completions", "native_tools", model())
    with pytest.raises(ExecutionContractError) as error:
        ModelPortRegistry(object()).resolve(native)
    assert error.value.code == "execution_provider_mode_denied"

    with pytest.raises(ProviderError) as error:
        asyncio.run(ProviderRouter().complete({
            **model(), "kind": "unknown-provider",
        }, [{"role": "user", "content": "x"}], 8))
    assert error.value.code == "unsupported_provider_kind"


def test_harness_graph_flags_are_derived_from_the_same_contract():
    class Graph:
        @staticmethod
        def describe(*_):
            return {"id": "wrong", "supports_pause": False, "supports_resume": True}

    run = research_run()
    value = HarnessPort("local-superagent", Graph()).describe(run, [], [], [], [])
    assert value["id"] == "local-superagent"
    assert value["supports_pause"] is True
    assert value["supports_resume"] is True
    assert value["tool_scope"] == "none"


@pytest.fixture
def contract_case(tmp_path):
    value = make_case(tmp_path)
    try:
        yield value
    finally:
        close_case(value)


def test_worker_claim_rejects_malformed_mode_and_continues_with_next_valid_run(contract_case):
    store = contract_case.app.state.store
    original_claim = store.claim
    store.claim = lambda: None
    preview = post(contract_case.client, f"/api/tasks/{contract_case.task['id']}/preview", {}).json()
    first = post(
        contract_case.client,
        f"/api/tasks/{contract_case.task['id']}/runs",
        research_run_body(contract_case.model, preview["context_hash"], "c01-malformed-queued"),
    ).json()
    with contract_case.app.state.store.transaction() as db:
        row = db.execute("SELECT context FROM runs WHERE id=?", (first["id"],)).fetchone()
        context = json.loads(row["context"])
        context["mode"] = []
        db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), first["id"]))
    store.claim = original_claim
    assert store.claim() is None
    assert store.get("runs", first["id"])["error"] == "execution_mode_invalid"
    store.claim = lambda: None
    second = post(
        contract_case.client,
        f"/api/tasks/{contract_case.task['id']}/runs",
        research_run_body(contract_case.model, preview["context_hash"], "c01-valid-after-malformed"),
    ).json()
    store.claim = original_claim
    claimed = store.claim()
    assert claimed["id"] == second["id"]
    asyncio.run(contract_case.app.state.engine.execute(claimed))
    detail = contract_case.client.get(f"/api/runs/{second['id']}").json()
    assert detail["run"]["status"] == "succeeded", detail


def test_engine_forwards_recorded_call_timeout_to_model_adapter(contract_case):
    contract_case.app.state.engine.poll_interval = 0.01
    config = {
        "model_id": contract_case.model["id"],
        "writable": ["calculator.py"],
        "tests": ["test_calculator.py"],
        "profile": "python-unittest",
        "max_rounds": 1,
        "test_timeout": 5,
        "max_output_tokens": 2048,
    }
    preview = post(contract_case.client, f"/api/tasks/{contract_case.task['id']}/coding/preview", config)
    prepared = post(contract_case.client, f"/api/tasks/{contract_case.task['id']}/coding/prepare", {
        **config,
        "request_id": "c01-timeout-forward",
        "preview_hash": preview.json()["candidate_hash"],
    }).json()
    receipt = post(contract_case.client, f"/api/tasks/{contract_case.task['id']}/coding/c01-timeout-forward/execute", {
        "candidate_hash": prepared["candidate_hash"],
        "consent": True,
    }).json()
    detail = wait_status(contract_case.client, receipt["run_id"], {"succeeded", "failed"})
    assert detail["run"]["status"] == "succeeded", detail
    assert contract_case.provider.complete_requests
    assert all(request[0]["_timeout_seconds"] == 180 for request in contract_case.provider.complete_requests)


def test_store_consumes_action_contract_before_mutating(monkeypatch, contract_case):
    store = contract_case.app.state.store
    original_claim = store.claim
    store.claim = lambda: None
    preview = post(contract_case.client, f"/api/tasks/{contract_case.task['id']}/preview", {}).json()
    run = post(
        contract_case.client,
        f"/api/tasks/{contract_case.task['id']}/runs",
        research_run_body(contract_case.model, preview["context_hash"], "c01-action-contract"),
    ).json()
    before = store.events(run["id"])
    monkeypatch.setattr(
        "workbench.store.resolve_execution",
        lambda _: SimpleNamespace(
            mode="local-superagent",
            actions={"pause": "unsupported", "cancel": "local_request", "resume": "explicit_replay"},
        ),
    )
    with pytest.raises(ValueError, match="execution_control_unsupported"):
        store.control(run["id"], "pause")
    assert store.get("runs", run["id"])["status"] == "queued"
    assert store.events(run["id"]) == before
    store.claim = original_claim
