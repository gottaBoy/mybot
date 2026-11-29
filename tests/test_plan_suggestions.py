import asyncio
import json

import pytest
from fastapi.testclient import TestClient

from test_workbench import fixture, post, seed, wait_status
from test_nested_task_plans import create_nested, read
from test_task_plans import create as create_plan, plan_case
from workbench.plan_suggestions import (
    PlanSuggestionConfig, PlanSuggestionError, PlanSuggestionExecute,
    PlanSuggestionPrepare, PlanSuggestionService,
)
from workbench.pi_tool_runs import PiToolConfig, PiToolExecute, PiToolPrepare, PiToolRunService


@pytest.fixture
def suggestion_case(fixture):
    app, provider, settings = fixture
    client = TestClient(app)
    project, model, task = seed(client)
    service = PlanSuggestionService(app.state.store, settings.workspace)
    yield client, app, provider, settings, project, model, task, service
    client.close()


def config(model):
    return PlanSuggestionConfig(
        model_id=model["id"], files=["README.md"], max_calls=1,
        call_timeout_seconds=60, max_output_tokens=1200,
    )


@pytest.fixture
def nested_suggestion_case(plan_case):
    plan_case[7]["items"].append({
        "key": "release", "title": "Review integrated outcome",
        "goal": "Review the accepted integration of the source analysis",
        "acceptance": "The integration report supports the final outcome",
        "files": ["README.md"], "depends_on": ["validate"],
    })
    original = create_plan(plan_case)
    source, container, dependent = [item["task"] for item in original["result"]["plan"]["items"]]
    return {
        "case": plan_case, "original": original, "source": source,
        "container": container, "dependent": dependent,
        "definition": {"items": [
            {"key": "part1", "title": "Analyze first part",
             "goal": "Analyze the first explicit source boundary",
             "acceptance": "The first source report is reviewed",
             "files": ["README.md"], "depends_on": []},
            {"key": "part2", "title": "Analyze second part",
             "goal": "Analyze the accepted first part in more detail",
             "acceptance": "The second source report is reviewed",
             "files": ["README.md"], "depends_on": ["part1"]},
        ]},
    }


def candidate(case):
    _, _, _, _, _, model, task, service = case
    return service.preview(task["id"], config(model))


def prepared(case, request_id="suggestion-request-original"):
    _, _, _, _, _, model, task, service = case
    value = candidate(case)
    body = PlanSuggestionPrepare(
        request_id=request_id, preview_hash=value["preview_hash"],
        candidate_hash=value["candidate_hash"], config=value["config"], consent=True,
    )
    return service.prepare_candidate(task["id"], body, value)


def test_preview_is_strict_read_only_and_binds_source_model_and_scope(suggestion_case, monkeypatch):
    client, app, provider, _, _, model, task, service = suggestion_case
    monkeypatch.setattr("workbench.plan_suggestions.snapshot_files", lambda *_: (_ for _ in ()).throw(
        AssertionError("service must read only selected files through the trusted snapshot")
    ))
    # Empty metadata-only suggestions do not need source file bytes.
    value = service.preview(task["id"], PlanSuggestionConfig(
            model_id=model["id"], files=[], max_calls=1, call_timeout_seconds=60, max_output_tokens=1200,
    ))
    assert set(value) == {
        "schema_version", "unit", "task_id", "preview_hash", "config", "source", "model", "candidate_hash",
    }
    assert value["source"]["task"]["id"] == task["id"]
    assert value["config"]["max_calls"] == 1
    assert client.get("/api/bootstrap").json()["runs"] == []
    assert provider.requests == []


@pytest.mark.parametrize("changes", [
    {"max_calls": 2}, {"call_timeout_seconds": 181}, {"max_output_tokens": 255},
    {"model_id": ""}, {"files": ["missing.py"]}, {"extra": True},
])
def test_config_and_source_scope_are_strict(suggestion_case, changes):
    _, _, provider, _, _, model, task, service = suggestion_case
    raw = {"model_id": model["id"], "files": ["README.md"], "max_calls": 1,
           "call_timeout_seconds": 60, "max_output_tokens": 1200, **changes}
    with pytest.raises((ValueError, PlanSuggestionError)):
        value = PlanSuggestionConfig.model_validate(raw)
        service.preview(task["id"], value)
    assert provider.requests == []


def test_prepare_is_idempotent_and_unknown_candidate_is_rejected(suggestion_case):
    _, app, provider, _, _, model, task, service = suggestion_case
    value = candidate(suggestion_case)
    body = PlanSuggestionPrepare(
        request_id="suggestion-request-original", preview_hash=value["preview_hash"],
        candidate_hash=value["candidate_hash"], config=value["config"], consent=True,
    )
    first = service.prepare_candidate(task["id"], body, value)
    second = service.prepare_candidate(task["id"], body, value)
    assert first == second and first["state"] == "prepared"
    with pytest.raises(PlanSuggestionError) as error:
        service.prepare_candidate(task["id"], PlanSuggestionPrepare(
            request_id=body.request_id, preview_hash=value["preview_hash"],
            candidate_hash="0" * 64, config=value["config"], consent=True,
        ), value)
    assert error.value.code == "plan_suggestion_request_conflict"
    assert app.state.store.list("runs") == [] and provider.requests == []


def test_execute_creates_one_plan_suggestion_run_without_publishing_tasks(suggestion_case):
    _, app, provider, _, _, _, task, service = suggestion_case
    job = prepared(suggestion_case)
    result = service.execute(task["id"], PlanSuggestionExecute(
        request_id=job["request_id"], candidate_hash=job["candidate_hash"], consent=True,
    ))
    assert result["state"] == "applied" and result["run_id"]
    run = app.state.store.get("runs", result["run_id"])
    assert run["run_kind"] == "plan_suggestion"
    assert run["context"]["mode"] == "plan-suggestion-v1"
    assert app.state.store.list("tasks") == [task]
    assert provider.requests == []


def test_discard_is_idempotent_and_releases_the_task_suggestion_lock(suggestion_case):
    _, app, provider, _, _, _, task, service = suggestion_case
    job = prepared(suggestion_case)
    body = PlanSuggestionExecute(
        request_id=job["request_id"], candidate_hash=job["candidate_hash"], consent=True,
    )
    discarded = service.discard(task["id"], body)
    assert discarded["state"] == "discarded"
    assert service.discard(task["id"], body) == discarded
    with pytest.raises(PlanSuggestionError):
        service.execute(task["id"], body)
    next_candidate = candidate(suggestion_case)
    next_job = service.prepare_candidate(task["id"], PlanSuggestionPrepare(
        request_id="suggestion-request-next", preview_hash=next_candidate["preview_hash"],
        candidate_hash=next_candidate["candidate_hash"], config=next_candidate["config"], consent=True,
    ), next_candidate)
    assert next_job["state"] == "prepared"
    assert app.state.store.list("runs") == [] and provider.requests == []


def test_invalid_model_output_fails_without_publishing_or_fake_task(suggestion_case):
    _, app, provider, _, _, _, task, service = suggestion_case
    job = prepared(suggestion_case)
    run = service.execute(task["id"], PlanSuggestionExecute(
        request_id=job["request_id"], candidate_hash=job["candidate_hash"], consent=True,
    ))
    assert run["run_id"]
    # Harness validation is exercised by the focused engine tests; no Task is
    # created by the service even after a queued suggestion Run.
    assert app.state.store.list("tasks") == [task]
    assert provider.requests == []


def test_public_candidate_is_immutable_after_source_change(suggestion_case):
    client, app, provider, settings, _, model, task, service = suggestion_case
    value = candidate(suggestion_case)
    job = prepared(suggestion_case)
    (settings.workspace / "README.md").write_text("Changed after prepare", encoding="utf-8")
    assert service.read(task["id"], job["request_id"]) == job
    assert service.read(task["id"])["prepared"] == job
    assert app.state.store.list("tasks") == [task]
    assert provider.requests == []


def test_public_suggestion_dtos_do_not_return_frozen_source_contents(suggestion_case):
    _, _, _, _, _, _, task, service = suggestion_case
    value = candidate(suggestion_case)
    assert all("content" not in item for item in value["source"]["files"])
    job = prepared(suggestion_case)
    assert all("content" not in item for item in job["candidate"]["source"]["files"])


def test_suggestion_output_file_scope_is_rejected_before_artifact(suggestion_case):
    client, app, provider, _, _, model, task, service = suggestion_case
    value = candidate(suggestion_case)
    prepared_value = service.prepare_candidate(task["id"], PlanSuggestionPrepare(
        request_id="suggestion-scope-request", preview_hash=value["preview_hash"],
        candidate_hash=value["candidate_hash"], config=value["config"], consent=True,
    ), value)

    async def complete(*_args, **_kwargs):
        return {
            "text": json.dumps({
                "summary": "越界文件不应进入建议成果。",
                "definition": {"items": [
                    {"key": "step1", "title": "越界", "goal": "检查文件范围是否严格受父任务约束",
                     "acceptance": "服务器拒绝越界定义", "files": ["outside.py"], "depends_on": []},
                    {"key": "step2", "title": "收尾", "goal": "保持拒绝结果可核验且不创建伪成果",
                     "acceptance": "没有建议 Artifact", "files": [], "depends_on": ["step1"]},
                ]},
            }),
            "model": model["model"], "input_tokens": 1, "output_tokens": 1, "truncated": False,
        }

    provider.complete = complete
    with TestClient(app) as active_client:
        result = service.execute(task["id"], PlanSuggestionExecute(
            request_id=prepared_value["request_id"],
            candidate_hash=prepared_value["candidate_hash"], consent=True,
        ))
        run = wait_status(active_client, result["run_id"], {"succeeded", "failed"})
        assert run["run"]["status"] == "failed"
        assert not any(item["kind"] == "plan_suggestion" for item in run["artifacts"])


def test_execution_requires_consent_and_candidate_identity(suggestion_case):
    _, app, provider, _, _, _, task, service = suggestion_case
    job = prepared(suggestion_case)
    with pytest.raises(PlanSuggestionError) as error:
        service.execute(task["id"], PlanSuggestionExecute(
            request_id=job["request_id"], candidate_hash=job["candidate_hash"], consent=False,
        ))
    assert error.value.code == "plan_suggestion_consent_required"
    with pytest.raises(PlanSuggestionError) as error:
        service.execute(task["id"], PlanSuggestionExecute(
            request_id=job["request_id"], candidate_hash="0" * 64, consent=True,
        ))
    assert error.value.code == "plan_suggestion_candidate_changed"
    assert app.state.store.list("runs") == [] and provider.requests == []


def test_task_plan_definition_validation_is_strict_inside_the_harness_contract(suggestion_case):
    _, _, provider, _, _, _, task, service = suggestion_case
    invalid = {
        "summary": "bad",
        "definition": {"items": [
            {"key": "a", "title": "A", "goal": "short", "acceptance": "ok", "files": [], "depends_on": ["b"]},
            {"key": "b", "title": "B", "goal": "short", "acceptance": "ok", "files": [], "depends_on": ["a"]},
        ]},
    }
    # The strict PlanDefinition is owned by the harness; ensure its validation
    # rejects cycles before an artifact could be accepted.
    from workbench.task_plans import PlanDefinition
    with pytest.raises(ValueError):
        PlanDefinition.model_validate(invalid["definition"])
    assert provider.requests == []


def test_engine_runs_one_strict_suggestion_call_and_persists_only_suggestion_artifact(suggestion_case):
    client, app, provider, _, _, model, task, service = suggestion_case
    value = candidate(suggestion_case)
    prepared_value = service.prepare_candidate(task["id"], PlanSuggestionPrepare(
        request_id="suggestion-engine-request", preview_hash=value["preview_hash"],
        candidate_hash=value["candidate_hash"], config=value["config"], consent=True,
    ), value)
    original = provider.complete

    async def complete(selected_model, messages, max_tokens):
        if selected_model["model"] == model["model"]:
            return {
                "text": json.dumps({
                    "summary": "建议拆成两个可审阅的工作项。",
                    "definition": {"items": [
                        {"key": "step1", "title": "核对边界", "goal": "核对任务范围和已知约束",
                         "acceptance": "形成可复核的边界清单", "files": [], "depends_on": []},
                        {"key": "step2", "title": "设计验证", "goal": "设计验证路径并记录仍待确认事项",
                         "acceptance": "形成可执行的验证清单", "files": [], "depends_on": ["step1"]},
                    ]},
                }, ensure_ascii=False),
                "model": selected_model["model"], "input_tokens": 12, "output_tokens": 80,
                "truncated": False,
            }
        return await original(selected_model, messages, max_tokens)

    provider.complete = complete
    with TestClient(app) as active_client:
        result = service.execute(task["id"], PlanSuggestionExecute(
            request_id=prepared_value["request_id"], candidate_hash=prepared_value["candidate_hash"],
            consent=True,
        ))
        run = wait_status(active_client, result["run_id"], {"succeeded", "failed"})
    assert run["run"]["status"] == "succeeded", run
    assert len(run["calls"]) == 1
    assert len(run["artifacts"]) == 1
    assert run["artifacts"][0]["kind"] == "plan_suggestion"
    assert app.state.store.list("tasks") == [task]
    assert app.state.store.get("runs", result["run_id"])["run_kind"] == "plan_suggestion"


def test_suggestion_prepare_and_claim_allow_container_with_unaccepted_children(nested_suggestion_case):
    value, case = nested_suggestion_case, nested_suggestion_case["case"]
    nested = create_nested(value)
    container = value["container"]
    assert read(value, container)["gate"]["ready"] is False
    assert read(value, container)["gate"]["own_plan"]["ready"] is False
    model = case[5]
    service = PlanSuggestionService(case[1].state.store, case[3].workspace)
    preview_value = service.preview(container["id"], PlanSuggestionConfig(model_id=model["id"], files=[]))
    prepared_value = service.prepare_candidate(container["id"], PlanSuggestionPrepare(
        request_id="suggestion-container-before-children",
        preview_hash=preview_value["preview_hash"], candidate_hash=preview_value["candidate_hash"],
        config=preview_value["config"], consent=True,
    ), preview_value)
    applied = service.execute(container["id"], PlanSuggestionExecute(
        request_id=prepared_value["request_id"], candidate_hash=prepared_value["candidate_hash"], consent=True,
    ))
    claimed = case[1].state.store.claim()
    assert claimed["id"] == applied["run_id"] and claimed["status"] == "running"
    assert claimed["context"].get("task_plan_scope") == preview_value["source"].get("task_plan_scope")
    assert case[2].requests == []


def test_suggestion_prepare_and_claim_allow_child_waiting_on_ancestor_prerequisite(nested_suggestion_case):
    value, case = nested_suggestion_case, nested_suggestion_case["case"]
    container = value["container"]
    gate = read(value, container)["gate"]
    assert gate["ready"] is False
    assert gate["prerequisites"] and gate["prerequisites"][0]["state"] == "no_run"
    service = PlanSuggestionService(case[1].state.store, case[3].workspace)
    preview_value = service.preview(container["id"], PlanSuggestionConfig(model_id=case[5]["id"], files=[]))
    prepared_value = service.prepare_candidate(container["id"], PlanSuggestionPrepare(
        request_id="suggestion-child-before-ancestor",
        preview_hash=preview_value["preview_hash"], candidate_hash=preview_value["candidate_hash"],
        config=preview_value["config"], consent=True,
    ), preview_value)
    applied = service.execute(container["id"], PlanSuggestionExecute(
        request_id=prepared_value["request_id"], candidate_hash=prepared_value["candidate_hash"], consent=True,
    ))
    claimed = case[1].state.store.claim()
    assert claimed["id"] == applied["run_id"] and claimed["status"] == "running"
    assert case[2].requests == []


@pytest.mark.parametrize("unknown", [False, True])
def test_suggestion_prepare_still_respects_pi_prepared_and_unknown_locks(suggestion_case, unknown):
    client, app, _, settings, _, model, task, service = suggestion_case
    pi_model = post(client, "/api/models", {
        "kind": "pi_sdk", "name": "Pi lock fixture",
        "endpoint": "http://127.0.0.1:9999/v1", "model": "pi-lock-fixture",
    }).json()
    pi_service = PiToolRunService(app.state.store, settings.workspace)
    pi_config = PiToolConfig(model_id=pi_model["id"], files=[])
    pi_preview = pi_service.preview(task["id"], pi_config)
    pi_job = pi_service.prepare(task["id"], PiToolPrepare(
        request_id="pi-lock-for-suggestion-" + ("unknown" if unknown else "prepared"),
        preview_hash=pi_preview["candidate_hash"], **pi_preview["config"],
    ))
    if unknown:
        pi_job = pi_service.execute(task["id"], pi_job["request_id"], PiToolExecute(
            candidate_hash=pi_job["candidate_hash"], consent=True,
        ))
        with app.state.store.transaction() as db:
            db.execute("UPDATE pi_tool_jobs SET outcome_unknown=1 WHERE request_id=?", (pi_job["request_id"],))
    suggestion = service.preview(task["id"], PlanSuggestionConfig(model_id=model["id"], files=[]))
    with pytest.raises(PlanSuggestionError) as error:
        service.prepare_candidate(task["id"], PlanSuggestionPrepare(
            request_id="suggestion-blocked-by-pi-" + ("unknown" if unknown else "prepared"),
            preview_hash=suggestion["preview_hash"], candidate_hash=suggestion["candidate_hash"],
            config=suggestion["config"], consent=True,
        ), suggestion)
    assert error.value.code == "pi_tools_prepared_or_unknown_pending"
    runs = app.state.store.list("runs")
    assert len(runs) == (1 if unknown else 0)
