import asyncio
import copy
import json
import os
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from test_workbench import fixture, post, run_body, seed
from workbench.pi_tool_runs import (
    PiToolConfig, PiToolExecute, PiToolPrepare, PiToolRunError, PiToolRunService,
)
from workbench.provider import ProviderError
from workbench.store import Store
from workbench.task_plan_revisions import task_blockers
from workbench.task_turns import TaskTurnCreate, TaskTurnError, TaskTurnService
from test_task_plans import plan_case
from test_nested_execution_scope import scoped_case, changed


class StepProvider:
    """Deterministic native steps, never an HTTP or paid provider."""

    def __init__(self, steps=None):
        self.steps = list(steps or [{"text": "Evidence based final report."}])
        self.requests = []
        self.before = None

    async def step(self, model, messages, max_tokens):
        self.requests.append((copy.deepcopy(model), copy.deepcopy(messages), max_tokens))
        if self.before:
            await self.before()
        step = self.steps.pop(0)
        if isinstance(step, BaseException):
            raise step
        calls = step.get("calls", [])
        content = ([{"type": "text", "text": step["text"]}] if step.get("text") else []) + [
            {"type": "toolCall", **call} for call in calls
        ]
        return {
            "message": {"role": "assistant", "content": content, "model": model["model"],
                        "stopReason": "length" if step.get("truncated") else "toolUse" if calls else "stop",
                        "timestamp": 0},
            "text": step.get("text", "").strip(), "tool_calls": calls,
            "input_tokens": step.get("input_tokens", 12), "output_tokens": step.get("output_tokens", 9),
            "truncated": step.get("truncated", False), "model": model["model"],
            "diagnostics": step.get("diagnostics", {}),
        }


@pytest.fixture
def case(fixture):
    app, ordinary, settings = fixture
    client = TestClient(app)
    project, _, task = seed(client)
    model = post(client, "/api/models", {
        "name": "Explicit Pi model", "kind": "pi_sdk", "endpoint": "http://127.0.0.1:9999/v1",
        "model": "pi-fixture",
    }).json()
    provider = StepProvider()
    app.state.engine.pi_tools.provider = provider
    yield client, app, ordinary, settings, project, model, task, provider
    client.close()


def root(case):
    return f"/api/tasks/{case[6]['id']}/pi-tools"


def config(case, **changes):
    return {"model_id": case[5]["id"], "files": ["README.md"], **changes}


def prepare(case, request_id="pi-tools-request-original", **changes):
    client = case[0]
    preview = post(client, root(case) + "/preview", config(case, **changes))
    assert preview.status_code == 200, preview.text
    response = post(client, root(case) + "/prepare", {
        **preview.json()["config"], "request_id": request_id, "preview_hash": preview.json()["candidate_hash"],
    })
    assert response.status_code == 200, response.text
    return response.json()


def execute(case, job):
    response = post(case[0], root(case) + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })
    assert response.status_code == 200, response.text
    return response.json()


def run(case, job):
    receipt = execute(case, job)
    claimed = case[1].state.store.claim()
    assert claimed["id"] == receipt["run_id"]
    asyncio.run(case[1].state.engine.execute(claimed))
    response = case[0].get("/api/runs/" + claimed["id"])
    assert response.status_code == 200, response.text
    return response.json()


def call(identifier="read-1", name="read_selected_file", **arguments):
    return {"id": identifier, "name": name, "arguments": arguments or {"path": "README.md"}}


def test_exact_public_candidate_and_prepare_receipt_are_metadata_only(case, monkeypatch):
    client, app, ordinary, _, project, model, task, provider = case
    response = post(client, root(case) + "/preview", config(case))
    value = response.json()
    assert set(value) == {"schema_version", "unit", "task_id", "config", "snapshot", "candidate_hash"}
    assert value["unit"] == "pi_tool_candidate" and value["task_id"] == task["id"]
    assert set(value["snapshot"]) == {"task", "project", "model", "files", "toolset"}
    assert value["snapshot"]["task"] == task
    assert value["snapshot"]["project"] == {key: project[key] for key in ("id", "name", "goal", "notes")}
    assert value["snapshot"]["model"] == {key: model[key] for key in ("id", "name", "kind", "endpoint", "model")}
    assert set(value["snapshot"]["files"][0]) == {"path", "bytes", "sha256"}
    job = prepare(case)
    assert set(job) == {
        "schema_version", "unit", "request_id", "task_id", "candidate_hash", "state",
        "run_id", "candidate", "created_at", "run",
    }
    assert job["unit"] == "pi_tool_job" and job["state"] == "prepared" and job["run"] is None
    assert app.state.store.list("runs") == [] and app.state.store.list("calls") == []
    assert provider.requests == ordinary.requests == []
    assert "Source context." not in json.dumps(job)
    assert client.get(root(case)).json() == {"prepared": job}
    assert client.get(root(case) + "/" + job["request_id"]).json() == job
    monkeypatch.setattr("workbench.app.step_available", lambda: False)
    assert client.get("/api/bootstrap").json()["capabilities"]["pi_tools_v1"] is False
    monkeypatch.setattr("workbench.app.step_available", lambda: True)
    assert client.get("/api/bootstrap").json()["capabilities"]["pi_tools_v1"] is True


@pytest.mark.parametrize("change", [
    {"max_calls": 1}, {"max_calls": 9}, {"max_tool_calls": 17}, {"max_tool_result_bytes": 255},
    {"max_output_tokens": 8193}, {"call_timeout_seconds": 9}, {"minutes": 11},
    {"files": ["README.md", "README.md"]}, {"files": ["outside.py"]}, {"extra": True},
    {"model_id": ""}, {"max_calls": True},
])
def test_strict_api_config_rejects_unknown_or_unbounded_values(case, change):
    response = post(case[0], root(case) + "/preview", config(case, **change))
    assert response.status_code == 422, response.text
    assert case[1].state.store.list("runs") == [] and case[-1].requests == []


def test_query_parameters_and_unknown_execute_fields_are_rejected(case):
    assert post(case[0], root(case) + "/preview?unexpected=1", config(case)).status_code == 422
    job = prepare(case)
    assert post(case[0], root(case) + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True, "retry": True,
    }).status_code == 422
    assert case[0].get(root(case) + "?page=1").status_code == 422


def test_snapshot_selection_uses_context_sensitive_path_policy(case):
    client, app, _, settings, _, _, task, _ = case
    (settings.workspace / "secrets.py").write_text("not model data")
    with app.state.store.transaction() as db:
        db.execute("UPDATE tasks SET files=? WHERE id=?", (json.dumps(["secrets.py"]), task["id"]))
    response = post(client, root(case) + "/preview", config(case, files=["secrets.py"]))
    assert response.status_code == 422
    assert app.state.store.list("runs") == []


def test_empty_selection_never_implicitly_reads_task_source(case, monkeypatch):
    def denied(*_):
        raise AssertionError("implicit source read")
    monkeypatch.setattr("workbench.pi_tool_runs.snapshot_files", denied)
    job = prepare(case, files=[])
    result = run(case, job)
    assert result["run"]["status"] == "succeeded"
    assert result["run"]["context"]["evidence"] == []
    assert "Source context." not in json.dumps(case[-1].requests)
    assert len(result["calls"]) == 1 and len(result["artifacts"]) == 1


def test_native_read_search_then_report_uses_only_frozen_selected_bytes(case, monkeypatch):
    case[-1].steps = [
        {"text": "Intermediate text is not a report.", "calls": [
            call(), call("search-1", "search_selected_text", query="Source", max_matches=5),
        ]},
        {"text": "Final report cites the selected frozen README."},
    ]
    job = prepare(case)
    (case[3].workspace / "README.md").write_text("CHANGED HOST CONTENT")
    monkeypatch.setattr("workbench.pi_tool_runs.snapshot_files", lambda *_: pytest.fail("execution reread host"))
    result = run(case, job)
    assert result["run"]["status"] == "succeeded", result
    assert len(result["calls"]) == 2 and len(result["agents"]) == len(result["artifacts"]) == 1
    assert result["artifacts"][0]["kind"] == "report" and result["artifacts"][0]["decision"] == "pending"
    assert result["artifacts"][0]["content"] == "Final report cites the selected frozen README."
    first, second = case[-1].requests
    assert "Source context." not in json.dumps(first[1])
    assert "Source context." in json.dumps(second[1])
    assert "CHANGED HOST CONTENT" not in json.dumps(case[-1].requests)
    assert [message["role"] for message in second[1]] == ["system", "user", "assistant", "toolResult", "toolResult"]
    context = result["run"]["context"]
    assert set(context["pi_tools"]) == {"candidate_hash", "config", "snapshot"}
    assert "source_files" not in context and "Source context." not in json.dumps(context)
    assert set(context["evidence"][0]) == {"path", "bytes"}
    audit = [event for event in result["events"] if event["kind"].startswith("pi_tool.")]
    assert [event["kind"] for event in audit] == [
        "pi_tool.started", "pi_tool.completed", "pi_tool.started", "pi_tool.completed",
    ]
    for event in audit:
        assert set(event["payload"]) == {
            "call_id", "toolset_id", "sequence", "tool_call_id", "tool_name", "candidate_hash",
            "snapshot_hash", "arguments_sha256", "status", "output_bytes", "error_code",
        }
        assert event["payload"]["call_id"] == next(item["id"] for item in result["calls"] if item["attempt"] == 1)
        assert "Source context." not in json.dumps(event)
        assert "arguments" not in event["payload"]
    assert result["harness"]["id"] == "pi-tools-v1" and result["harness"]["supports_resume"] is False
    assert [tool["name"] for tool in result["harness"]["tools"]] == ["read_selected_file", "search_selected_text"]
    receipt = case[0].get(root(case) + "/" + job["request_id"]).json()
    assert receipt["state"] == "applied" and receipt["run"] == {
        "id": result["run"]["id"], "status": "succeeded", "error": None, "outcome_unknown": False,
    }
    assert case[0].get(root(case)).json() == {"prepared": None}
    assert (case[3].workspace / "README.md").read_text() == "CHANGED HOST CONTENT"
    accepted = post(case[0], "/api/artifacts/" + result["artifacts"][0]["id"] + "/decision", {"decision": "accepted"})
    assert accepted.status_code == 200 and accepted.json()["decision"] == "accepted"


def test_prepare_replay_is_exact_without_source_reads_and_execute_is_one_run(case, monkeypatch):
    job = prepare(case)
    body = {**job["candidate"]["config"], "request_id": job["request_id"], "preview_hash": job["candidate_hash"]}
    monkeypatch.setattr("workbench.pi_tool_runs.snapshot_files", lambda *_: pytest.fail("replay reread source"))
    assert post(case[0], root(case) + "/prepare", body).json() == job
    assert post(case[0], root(case) + "/prepare", {**body, "max_calls": 3}).status_code == 409
    assert post(case[0], root(case) + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": False,
    }).status_code == 422
    receipt = execute(case, job)
    assert execute(case, job) == receipt
    assert len(case[1].state.store.list("runs")) == 1 and case[-1].requests == []


def test_prepare_detects_source_change_after_preview_and_discards_known_candidate(case):
    value = post(case[0], root(case) + "/preview", config(case)).json()
    (case[3].workspace / "README.md").write_text("Changed before prepare")
    response = post(case[0], root(case) + "/prepare", {
        **value["config"], "request_id": "pi-tools-stale-preview", "preview_hash": value["candidate_hash"],
    })
    assert response.status_code == 409
    job = prepare(case)
    discarded = post(case[0], root(case) + f"/{job['request_id']}/discard", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })
    assert discarded.status_code == 200 and discarded.json()["state"] == "discarded"
    assert case[0].get(root(case)).json() == {"prepared": None}
    assert case[1].state.store.list("runs") == []


@pytest.mark.parametrize("table,field,value", [
    ("models", "model", "changed-model"), ("models", "endpoint", "http://127.0.0.1:9998/v1"),
    ("models", "key_env", "UNAVAILABLE_TEST_KEY"),
    ("tasks", "goal", "Changed requirements"), ("projects", "notes", "Changed project metadata"),
])
def test_frozen_execution_identity_changes_block_queue(case, table, field, value):
    job = prepare(case)
    entity = case[5] if table == "models" else case[6] if table == "tasks" else case[4]
    with case[1].state.store.transaction() as db:
        db.execute(f"UPDATE {table} SET {field}=? WHERE id=?", (value, entity["id"]))
    response = post(case[0], root(case) + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })
    assert response.status_code == 409
    assert case[1].state.store.list("runs") == [] and case[-1].requests == []


def test_worker_claim_rechecks_model_before_starting_any_call(case):
    job = prepare(case)
    receipt = execute(case, job)
    with case[1].state.store.transaction() as db:
        db.execute("UPDATE models SET model='changed-at-claim' WHERE id=?", (case[5]["id"],))
    assert case[1].state.store.claim() is None
    assert case[1].state.store.get("runs", receipt["run_id"])["status"] == "failed"
    assert case[1].state.store.list("calls") == []


def test_scope_is_rechecked_at_execute_and_claim_even_if_still_ready(case, monkeypatch):
    job = prepare(case)
    from workbench.task_plans import TaskPlanError
    def reject(*_):
        raise TaskPlanError("task_plan_scope_changed")
    monkeypatch.setattr("workbench.pi_tool_runs.require_scope", reject)
    response = post(case[0], root(case) + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })
    assert response.status_code == 409 and case[-1].requests == []


@pytest.mark.parametrize("calls,changes,expected", [
    ([call(name="shell", command="id")], {}, "pi_tool_not_allowed"),
    ([call(path="outside.py")], {}, "pi_tool_file_not_selected"),
    ([call(path="../README.md")], {}, "pi_tool_path_invalid"),
    ([call(), call("read-2")], {"max_tool_calls": 1}, "pi_tool_budget_exhausted"),
    ([call(), call("read-2")], {"max_tool_result_bytes": 256}, None),
])
def test_denied_tool_or_budget_never_produces_report(case, calls, changes, expected):
    if expected is None:
        # Each read fits alone; their combined JSON results exceed the limit.
        (case[3].workspace / "README.md").write_text("x" * 150)
        expected = "pi_tool_result_too_large"
    case[-1].steps = [{"calls": calls}, {"text": "Must never be reached."}]
    result = run(case, prepare(case, **changes))
    assert result["run"]["status"] == "failed" and result["run"]["error"] == expected
    assert result["artifacts"] == [] and len(case[-1].requests) == 1
    assert result["calls"][0]["status"] == "succeeded"
    assert case[0].get(root(case)).json() == {"prepared": None}


def test_model_call_budget_stops_without_synthesized_report(case):
    case[-1].steps = [{"calls": [call()]}, {"calls": [call("read-2")]}]
    result = run(case, prepare(case, max_calls=2))
    assert result["run"]["error"] == "pi_tools_model_call_budget_exhausted"
    assert len(result["calls"]) == 2 and result["artifacts"] == []


def test_truncated_final_answer_has_call_evidence_but_no_report(case):
    case[-1].steps = [{"text": "Partial answer", "truncated": True, "input_tokens": None, "output_tokens": None}]
    result = run(case, prepare(case))
    assert result["run"]["status"] == "failed" and result["run"]["error"] == "output_truncated"
    assert result["calls"][0]["input_tokens"] is None and result["artifacts"] == []


def test_oversized_final_report_is_rejected(case):
    case[-1].steps = [{"text": "x" * 32769}]
    result = run(case, prepare(case))
    assert result["run"]["status"] == "failed" and result["artifacts"] == []


def test_unknown_timeout_is_durable_get_only_and_blocks_all_execution_paths(case):
    case[-1].steps = [ProviderError("pi_tools_timeout_outcome_unknown", detail={"outcome_unknown": True})]
    job = prepare(case)
    result = run(case, job)
    assert result["run"]["status"] == "failed" and result["artifacts"] == []
    assert_unknown_locks(case, job)
    case[1].state.store.recover()
    restarted = Store(case[3].data_dir)
    restarted.recover()
    service = PiToolRunService(restarted, case[3].workspace)
    assert service.read(case[6]["id"], job["request_id"])["run"]["outcome_unknown"] is True
    assert service.read(case[6]["id"])["prepared"]["request_id"] == job["request_id"]
    assert restarted.claim() is None and len(case[-1].requests) == 1


def assert_unknown_locks(case, job):
    client, app, _, _, _, model, task, _ = case
    assert client.get(root(case) + "/missing-original-request").status_code == 404
    assert client.get(root(case)).json()["prepared"]["run"]["outcome_unknown"] is True
    for action in ("execute", "discard"):
        assert post(client, root(case) + f"/{job['request_id']}/{action}", {
            "candidate_hash": job["candidate_hash"], "consent": True,
        }).status_code == 409
    assert post(client, root(case) + "/prepare", {
        **job["candidate"]["config"], "request_id": "pi-tools-replacement",
        "preview_hash": job["candidate_hash"],
    }).status_code == 409
    assert post(client, root(case) + "/prepare", {
        **job["candidate"]["config"], "request_id": job["request_id"], "preview_hash": job["candidate_hash"],
    }).status_code == 409
    for action in ("pause", "resume", "cancel"):
        assert post(client, f"/api/runs/{client.get(root(case)).json()['prepared']['run_id']}/{action}", {
            "acknowledge_replay": True,
        }).status_code == 409
    with app.state.store.transaction() as db:
        assert "prepared_or_unknown_pi_tools" in task_blockers(db, task["id"])
        with pytest.raises(PiToolRunError):
            TaskTurnService.require_ready(db, task["id"])
    preview = post(client, f"/api/tasks/{task['id']}/preview", {}).json()
    assert post(client, f"/api/tasks/{task['id']}/runs", run_body({
        **model, "context_hash": preview["context_hash"],
    })).status_code == 409


def test_cancel_before_call_is_known_and_never_executes_provider(case):
    job = prepare(case)
    receipt = execute(case, job)
    response = post(case[0], f"/api/runs/{receipt['run_id']}/cancel", {})
    assert response.status_code == 200 and response.json()["status"] == "canceled"
    assert case[1].state.store.claim() is None and case[-1].requests == []
    assert case[0].get(root(case) + "/" + job["request_id"]).json()["run"]["outcome_unknown"] is False
    assert case[0].get(root(case)).json() == {"prepared": None}


def test_cancel_during_call_retains_unknown_evidence_and_lock(case):
    async def canceled():
        raise asyncio.CancelledError()
    case[-1].before = canceled
    job = prepare(case)
    result = run(case, job)
    assert result["run"]["status"] == "canceled"
    assert result["calls"][0]["status"] == "canceled" and result["artifacts"] == []
    assert_unknown_locks(case, job)


def test_cancel_after_response_prevents_tools_and_report_without_claiming_unknown(case):
    async def cancel_after_receipt():
        case[1].state.store.control(case[1].state.engine.store.list("runs")[0]["id"], "cancel")
    case[-1].before = cancel_after_receipt
    case[-1].steps = [{"calls": [call()]}]
    job = prepare(case)
    result = run(case, job)
    assert result["run"]["status"] == "canceled" and result["artifacts"] == []
    assert not any(event["kind"].startswith("pi_tool.") for event in result["events"])
    assert result["calls"][0]["status"] == "succeeded"
    assert case[0].get(root(case)).json() == {"prepared": None}


def test_restart_queued_without_call_runs_once_and_started_call_never_replays(case):
    job = prepare(case)
    receipt = execute(case, job)
    store = case[1].state.store
    store.recover()
    claimed = store.claim()
    assert claimed["id"] == receipt["run_id"]
    agent = store.agent(claimed["id"], "pi-tools", "researcher", "Pi research", case[6]["goal"], case[5]["id"])
    store.start_call(claimed["id"], agent, claimed["context"]["models"][case[5]["id"]])
    store.recover()
    assert store.get("runs", claimed["id"])["status"] == "interrupted"
    assert store.list("calls", claimed["id"])[0]["status"] == "interrupted"
    assert store.claim() is None
    assert_unknown_locks(case, job)
    assert case[-1].requests == []


def test_known_prepared_and_unknown_pi_jobs_block_turn_coding_suggestion_and_structure(case):
    client, app, _, _, _, model, task, _ = case
    job = prepare(case)
    message = app.state.task_turns.save(task["id"], TaskTurnCreate(
        request_id="supplement-with-pi-lock", content="Saved message is still allowed.",
    ))
    assert message["state"] == "saved"
    with app.state.store.transaction() as db:
        with pytest.raises(PiToolRunError):
            TaskTurnService.require_ready(db, task["id"])
        assert task_blockers(db, task["id"]) == ["prepared_or_unknown_pi_tools"]
    response = post(client, f"/api/tasks/{task['id']}/plan-suggestions/prepare", {})
    assert response.status_code == 422
    from workbench.plan_suggestions import PlanSuggestionConfig, PlanSuggestionPrepare
    suggestion = app.state.plan_suggestions.preview(task["id"], PlanSuggestionConfig(model_id=model["id"]))
    with pytest.raises(Exception, match="pi_tools_prepared_or_unknown_pending"):
        app.state.plan_suggestions.prepare(task["id"], PlanSuggestionPrepare(
            config=suggestion["config"], request_id="suggestion-pi-lock",
            preview_hash=suggestion["preview_hash"], candidate_hash=suggestion["candidate_hash"], consent=True,
        ))
    assert app.state.store.list("runs") == [] and job["state"] == "prepared"


def other_command(case, kind, request_id):
    client, app, _, settings, _, model, task, _ = case
    base = f"/api/tasks/{task['id']}"
    if kind == "turn":
        return base + "/turns", {"request_id": request_id, "content": "Explicit saved supplement."}
    if kind == "ordinary":
        preview = post(client, base + "/preview", {}).json()
        return base + "/runs", run_body({**model, "context_hash": preview["context_hash"]}, request_id=request_id)
    if kind == "suggestion":
        selected = {"model_id": model["id"], "files": []}
        preview = post(client, base + "/plan-suggestions/preview", selected).json()
        return base + "/plan-suggestions/prepare", {
            "request_id": request_id, "preview_hash": preview["preview_hash"],
            "candidate_hash": preview["candidate_hash"], "config": preview["config"], "consent": True,
        }
    if kind == "coding":
        selected = {"model_id": model["id"], "writable": ["calc.py"], "tests": ["test_calc.py"]}
        preview = post(client, base + "/coding/preview", selected)
        assert preview.status_code == 200, preview.text
        return base + "/coding/prepare", {
            **selected, "request_id": request_id, "preview_hash": preview.json()["candidate_hash"],
        }
    if kind == "recovery":
        source = next(item for item in app.state.store.list("runs") if item["request_id"] == "source-before-pi-lock")
        preview = client.get(f"/api/runs/{source['id']}/retry-preview").json()
        return f"/api/runs/{source['id']}/recovery-intents", {
            "request_id": request_id, "mode": "retry", "snapshot_hash": preview["snapshot_hash"],
            "config": preview["defaults"],
        }
    raise AssertionError(kind)


def setup_other_scope(case, kind):
    if kind == "coding":
        (case[3].workspace / "calc.py").write_text("def value(): return 1\n")
        (case[3].workspace / "test_calc.py").write_text("import unittest\n")
        with case[1].state.store.transaction() as db:
            db.execute("UPDATE tasks SET files=? WHERE id=?", (
                json.dumps(["README.md", "calc.py", "test_calc.py"]), case[6]["id"],
            ))
    elif kind == "recovery":
        endpoint, body = other_command(case, "ordinary", "source-before-pi-lock")
        response = post(case[0], endpoint, body)
        assert response.status_code == 201, response.text
        case[1].state.store.finish_run(response.json()["id"], "failed", "explicit-fixture-failure")


@pytest.mark.parametrize("kind", ["ordinary", "turn", "coding", "recovery", "suggestion"])
@pytest.mark.parametrize("pi_first", [False, True])
def test_real_request_collision_is_checked_in_both_directions(case, kind, pi_first):
    setup_other_scope(case, kind)
    request_id = "cross-path-exact-original"
    if pi_first:
        prepare(case, request_id=request_id)
        endpoint, body = other_command(case, kind, request_id)
        response = post(case[0], endpoint, body)
    else:
        endpoint, body = other_command(case, kind, request_id)
        response = post(case[0], endpoint, body)
        assert response.status_code in {200, 201}, response.text
        selected = post(case[0], root(case) + "/preview", config(case)).json()
        response = post(case[0], root(case) + "/prepare", {
            **selected["config"], "request_id": request_id, "preview_hash": selected["candidate_hash"],
        })
    assert response.status_code == 409, response.text
    assert case[-1].requests == []


def test_suggestion_restart_preserves_applied_receipt_without_illegal_state_check(case):
    from workbench.plan_suggestions import PlanSuggestionConfig, PlanSuggestionPrepare, PlanSuggestionExecute
    service, task_id = case[1].state.plan_suggestions, case[6]["id"]
    preview = service.preview(task_id, PlanSuggestionConfig(model_id=case[5]["id"]))
    prepared = service.prepare(task_id, PlanSuggestionPrepare(
        config=preview["config"], request_id="suggestion-restart-regression",
        preview_hash=preview["preview_hash"], candidate_hash=preview["candidate_hash"], consent=True,
    ))
    receipt = service.execute(task_id, PlanSuggestionExecute(
        request_id=prepared["request_id"], candidate_hash=prepared["candidate_hash"], consent=True,
    ))
    case[1].state.store.recover()
    assert service.read(task_id, prepared["request_id"])["state"] == "applied"
    assert service.read(task_id, prepared["request_id"])["run_id"] == receipt["run_id"]


def test_real_sdk_api_run_call_tool_events_and_report_with_owned_sse(case):
    from test_pi_tool_provider import tool_server
    from workbench.pi_tool_provider import PiToolStepProvider, pi_tools_available
    if not pi_tools_available():
        if os.environ.get("MYBOT_REQUIRE_PI_RUNTIME") == "1":
            pytest.fail("Pinned local Pi tool runtime is required")
        pytest.skip("Optional pinned local Pi tool runtime is absent")
    native_calls = [
        call("native-read"), call("native-search", "search_selected_text", query="Source", max_matches=3),
    ]
    original = (case[3].workspace / "README.md").read_bytes()
    with tool_server(lambda body, index: (
        {"calls": native_calls} if index == 0 else {"text": "Final native report from the frozen selected source."}
    )) as server:
        with case[1].state.store.transaction() as db:
            db.execute("UPDATE models SET endpoint=? WHERE id=?", (server.endpoint, case[5]["id"]))
        case[1].state.engine.pi_tools.provider = PiToolStepProvider()
        job = prepare(case)
        result = run(case, job)
        assert result["run"]["status"] == "succeeded", result
        assert len(server.calls) == len(result["calls"]) == 2
        assert len(result["artifacts"]) == 1 and result["artifacts"][0]["kind"] == "report"
        assert len([event for event in result["events"] if event["kind"] == "pi_tool.completed"]) == 2
        assert "Source context." not in json.dumps(server.calls[0]["body"])
        assert "Source context." in json.dumps(server.calls[1]["body"])
        for persisted in result["calls"]:
            assert persisted["status"] == "succeeded"
            assert persisted["input_tokens"] == 20 and persisted["output_tokens"] == 7
            assert persisted["error_detail"]["cache_tokens_are_input_subset"] is True
            assert persisted["error_detail"]["process_reaped"] is True
        assert "Source context." not in json.dumps(result["run"]["context"])
        assert "Source context." not in json.dumps(result["events"])
    assert (case[3].workspace / "README.md").read_bytes() == original


@pytest.mark.parametrize("stage", ["prepare", "execute", "claim"])
def test_real_nested_ready_scope_changes_invalidate_pi_candidate(scoped_case, stage):
    value = scoped_case
    base = value["case"]
    model = post(base[0], "/api/models", {
        "name": "Nested Pi fixture", "kind": "pi_sdk", "endpoint": "http://127.0.0.1:9999/v1",
        "model": "nested-pi-model",
    }).json()
    adapted = (*base[:5], model, value["container"], StepProvider())
    base[1].state.engine.pi_tools.provider = adapted[-1]
    before = post(base[0], root(adapted) + "/preview", config(adapted)).json()
    assert "task_plan_scope" in before["snapshot"]
    body = {
        **before["config"], "request_id": "pi-nested-scope-request", "preview_hash": before["candidate_hash"],
    }
    if stage != "prepare":
        response = post(base[0], root(adapted) + "/prepare", body)
        assert response.status_code == 200, response.text
        job = response.json()
    if stage == "claim":
        receipt = execute(adapted, job)
    gate = changed(value, "pi-scope")
    assert gate["ready"] is True
    if stage == "prepare":
        response = post(base[0], root(adapted) + "/prepare", body)
        assert response.status_code == 409 and response.json()["detail"]["code"] == "pi_tools_preview_changed"
    elif stage == "execute":
        response = post(base[0], root(adapted) + f"/{job['request_id']}/execute", {
            "candidate_hash": job["candidate_hash"], "consent": True,
        })
        assert response.status_code == 409 and response.json()["detail"]["code"] == "task_plan_scope_changed"
    else:
        assert base[1].state.store.claim() is None
        persisted = base[1].state.store.get("runs", receipt["run_id"])
        assert persisted["status"] == "failed" and persisted["error"] == "task_plan_scope_changed"
        assert persisted["context"]["pi_tools"]["snapshot"]["task_plan_scope"] == before["snapshot"]["task_plan_scope"]
    assert adapted[-1].requests == []


def test_interrupted_host_between_known_model_step_and_report_is_unknown_after_restart(case):
    job = prepare(case)
    receipt = execute(case, job)
    store = case[1].state.store
    claimed = store.claim()
    agent = store.agent(claimed["id"], "pi-tools", "researcher", "Pi research", case[6]["goal"], case[5]["id"])
    call_id = store.start_call(claimed["id"], agent, claimed["context"]["models"][case[5]["id"]])
    store.finish_call(call_id, "succeeded", result={"model": case[5]["model"], "input_tokens": 2, "output_tokens": 1})
    store.recover()
    assert store.list("calls", receipt["run_id"])[0]["status"] == "succeeded"
    assert_unknown_locks(case, job)
    assert store.claim() is None


def test_interrupted_before_first_call_is_known_failure_and_releases_new_execution(case):
    job = prepare(case)
    receipt = execute(case, job)
    store = case[1].state.store
    store.claim()
    store.recover()
    assert store.get("runs", receipt["run_id"])["status"] == "failed"
    assert case[0].get(root(case)).json() == {"prepared": None}
    assert case[0].get(root(case) + "/" + job["request_id"]).json()["run"]["outcome_unknown"] is False
    assert prepare(case, request_id="pi-tools-after-known-interruption")["state"] == "prepared"


def test_actual_call_timeout_has_distinct_error_and_unknown_lock(case):
    case[-1].steps = [TimeoutError()]
    job = prepare(case)
    result = run(case, job)
    assert result["run"]["error"] == "pi_tools_call_timeout_outcome_unknown"
    assert result["calls"][0]["error"] == "pi_tools_call_timeout_outcome_unknown"
    assert_unknown_locks(case, job)


def test_total_budget_checkpoint_stops_before_tool_effect_and_report(case, monkeypatch):
    clock = [0]
    monkeypatch.setattr("workbench.pi_tool_runs.time", SimpleNamespace(monotonic=lambda: clock[0]))
    async def exhaust():
        clock[0] = 61
    case[-1].before = exhaust
    case[-1].steps = [{"calls": [call()]}]
    result = run(case, prepare(case, minutes=1))
    assert result["run"]["error"] == "run_time_budget_exhausted"
    assert result["calls"][0]["status"] == "succeeded" and result["artifacts"] == []
    assert not any(event["kind"].startswith("pi_tool.") for event in result["events"])
    assert case[0].get(root(case)).json() == {"prepared": None}


def test_total_timeout_while_call_in_flight_is_unknown(case, monkeypatch):
    monkeypatch.setattr("workbench.engine.asyncio", SimpleNamespace(
        timeout=lambda *_: asyncio.timeout(0.01), CancelledError=asyncio.CancelledError,
    ))
    async def wait_for_cancellation():
        await asyncio.sleep(10)
    case[-1].before = wait_for_cancellation
    job = prepare(case, minutes=1)
    result = run(case, job)
    assert result["run"]["error"] == "run_time_budget_exhausted" and result["artifacts"] == []
    assert result["calls"][0]["status"] == "canceled"
    assert_unknown_locks(case, job)


def flat_definition():
    return {"items": [
        {"key": "first", "title": "Read boundary", "goal": "Inspect the explicit selected scope",
         "acceptance": "The boundary is recorded for review", "files": ["README.md"], "depends_on": []},
        {"key": "second", "title": "Review outcome", "goal": "Review the explicit research outcome",
         "acceptance": "The outcome is reviewed with evidence", "files": [], "depends_on": ["first"]},
    ]}


@pytest.mark.parametrize("unknown", [False, True])
def test_flat_plan_create_is_blocked_by_prepared_or_unknown_pi_job(case, unknown):
    job = prepare(case)
    if unknown:
        case[-1].steps = [ProviderError("pi_tools_connection_outcome_unknown")]
        run(case, job)
    base = f"/api/tasks/{case[6]['id']}/plan"
    preview = post(case[0], base + "/preview", flat_definition())
    assert preview.status_code == 200, preview.text
    response = post(case[0], base, {
        **flat_definition(), "request_id": "new-flat-plan-during-pi-lock",
        "preview_hash": preview.json()["preview_hash"], "consent": True,
    })
    assert response.status_code == 409 and response.json()["detail"]["code"] == "pi_tools_prepared_or_unknown_pending"
    assert len(case[1].state.store.list("tasks")) == 1


def test_prior_flat_plan_receipt_replays_unchanged_while_pi_job_is_prepared(case):
    base = f"/api/tasks/{case[6]['id']}/plan"
    preview = post(case[0], base + "/preview", flat_definition()).json()
    body = {**flat_definition(), "request_id": "flat-plan-exact-original",
            "preview_hash": preview["preview_hash"], "consent": True}
    receipt = post(case[0], base, body)
    assert receipt.status_code == 200, receipt.text
    prepare(case)
    replay = post(case[0], base, body)
    assert replay.status_code == 200 and replay.json() == receipt.json()
    assert case[-1].requests == []


def test_pi_and_flat_plan_request_namespace_conflicts_are_bidirectional(case):
    base = f"/api/tasks/{case[6]['id']}/plan"
    preview = post(case[0], base + "/preview", flat_definition()).json()
    body = {**flat_definition(), "request_id": "flat-plan-request-namespace",
            "preview_hash": preview["preview_hash"], "consent": True}
    receipt = post(case[0], base, body)
    assert receipt.status_code == 200, receipt.text
    value = post(case[0], root(case) + "/preview", config(case)).json()
    response = post(case[0], root(case) + "/prepare", {
        **value["config"], "request_id": body["request_id"], "preview_hash": value["candidate_hash"],
    })
    assert response.status_code == 409
    job = prepare(case)
    post(case[0], root(case) + f"/{job['request_id']}/discard", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })
    response = post(case[0], base, {**body, "request_id": job["request_id"]})
    assert response.status_code == 409 and response.json()["detail"]["code"] == "pi_tools_request_conflict"


def test_tampered_frozen_private_content_cannot_be_queued_or_returned_as_valid(case):
    job = prepare(case)
    with case[1].state.store.transaction() as db:
        row = db.execute("SELECT candidate FROM pi_tool_jobs WHERE request_id=?", (job["request_id"],)).fetchone()
        frozen = json.loads(row["candidate"])
        frozen["source_files"][0]["content"] = "PRIVATE_TAMPERED_CONTENT"
        db.execute("UPDATE pi_tool_jobs SET candidate=? WHERE request_id=?", (json.dumps(frozen), job["request_id"]))
    response = post(case[0], root(case) + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })
    assert response.status_code == 409 and response.json()["detail"]["code"] == "pi_tools_candidate_inconsistent"
    response = case[0].get(root(case) + "/" + job["request_id"])
    assert response.status_code == 409 and "PRIVATE_TAMPERED_CONTENT" not in response.text
    assert case[1].state.store.list("runs") == [] and case[-1].requests == []


def test_engine_uses_explicit_injected_step_provider_and_missing_metrics_stay_unknown(case):
    from workbench.engine import Engine
    injected = StepProvider([{"text": "Known completed report with no usage metrics.",
                              "input_tokens": None, "output_tokens": None}])
    engine = Engine(case[1].state.store, SimpleNamespace(pi_tools=injected))
    case[1].state.engine = engine
    result = run(case, prepare(case))
    assert engine.pi_tools.provider is injected and len(injected.requests) == 1
    assert result["run"]["status"] == "succeeded"
    assert result["calls"][0]["input_tokens"] is result["calls"][0]["output_tokens"] is None


def test_active_call_is_running_without_falsely_claiming_an_unknown_outcome(case):
    async def observe():
        response = case[0].get(root(case) + "/pi-tools-request-original")
        assert response.status_code == 200, response.text
        assert response.json()["run"]["status"] == "running"
        assert response.json()["run"]["outcome_unknown"] is False
    case[-1].before = observe
    result = run(case, prepare(case))
    assert result["run"]["status"] == "succeeded"


@pytest.mark.parametrize("stage", ["claim", "after_claim", "next_call"])
def test_unapproved_run_model_projection_cannot_change_the_execution_model(case, stage):
    job = prepare(case)
    receipt = execute(case, job)
    store = case[1].state.store
    def tamper():
        with store.transaction() as db:
            row = db.execute("SELECT context FROM runs WHERE id=?", (receipt["run_id"],)).fetchone()
            context = json.loads(row["context"])
            context["models"][case[5]["id"]]["endpoint"] = "http://127.0.0.1:9987/unapproved"
            context["models"][case[5]["id"]]["model"] = "unapproved-model"
            db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), receipt["run_id"]))
    if stage == "claim":
        tamper()
        assert store.claim() is None
    else:
        claimed = store.claim()
        if stage == "after_claim":
            tamper()
        else:
            async def before_response():
                tamper()
            case[-1].before = before_response
            case[-1].steps = [{"calls": [call()]}, {"text": "Unapproved second response."}]
        asyncio.run(case[1].state.engine.execute(claimed))
    persisted = store.get("runs", receipt["run_id"])
    assert persisted["status"] == "failed" and persisted["error"] == "pi_tools_run_inconsistent"
    assert store.list("artifacts", receipt["run_id"]) == []
    assert len(case[-1].requests) == (1 if stage == "next_call" else 0)
    assert all(item[0]["model"] == "pi-fixture" for item in case[-1].requests)
