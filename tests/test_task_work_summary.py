import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from test_workbench import fixture, post, seed, run_body, wait_status
from test_recovery_diagnostics import rows
from test_plan_suggestions import suggestion_case, config as suggestion_config
from test_coding import coding_case, prepared as coding_prepared, execute as coding_execute
from test_worker_questions_independent import make_question_case, REPORT, QUESTION
from test_question_dispatch import configure, initial
from test_task_acceptance import finished, decide
from workbench.devices import DEVICE_COOKIE
from workbench.recovery import fingerprint
from test_execution_recovery_process import owned_root
from test_recovery_intents import intent_fixture, prepare as recovery_prepare
from test_task_turns import turn_case, save as save_turn, prepare as prepare_turn


def endpoint(task):
    return f"/api/tasks/{task['id']}/work-summary"


def suggestion_prepared(case):
    from workbench.plan_suggestions import PlanSuggestionPrepare
    _, _, _, _, _, model, task, service = case
    candidate = service.preview(task["id"], suggestion_config(model))
    return service.prepare(task["id"], PlanSuggestionPrepare(
        request_id="summary-suggestion-original", preview_hash=candidate["preview_hash"],
        candidate_hash=candidate["candidate_hash"], config=candidate["config"], consent=True,
    ))


def test_empty_summary_is_consistent_readonly_metadata_without_provider(fixture, monkeypatch):
    app, provider, _ = fixture
    with TestClient(app) as client:
        _, model, task = seed(client)
        before = rows(app.state.store)
        connections, queries = [], []
        original = sqlite3.connect
        def connect(*args, **kwargs):
            if not kwargs.get("uri"):
                return original(*args, **kwargs)
            connections.append(args[0])
            assert args[0].endswith("?mode=ro") and kwargs["uri"] is True
            db = original(*args, **kwargs)
            db.set_trace_callback(queries.append)
            return db
        monkeypatch.setattr("workbench.database.sqlite3.connect", connect)
        response = client.get(endpoint(task))
        assert response.status_code == 200, response.text
        value = response.json()
        assert value["progress"] == "not_started"
        assert value["recommended_action"] == {"kind": "arrange", "run_id": None, "target": None}
        assert value["pending"] == {"items": [], "total": 0, "has_more": False}
        assert value["task"] == task and value["run"] is None
        assert value["summary_hash"] == fingerprint({key: val for key, val in value.items() if key != "summary_hash"})
        assert len(connections) == 1 and "BEGIN" in queries and "PRAGMA query_only=ON" in queries
        monkeypatch.setattr("workbench.database.sqlite3.connect", original)
        assert rows(app.state.store) == before and not provider.requests
        assert model["endpoint"] not in json.dumps(value)
        assert client.get("/api/bootstrap").json()["capabilities"]["task_work_summary_v1"] is True


def test_actual_research_review_and_acceptance_remain_separate(fixture):
    app, provider, _ = fixture
    with TestClient(app) as client:
        _, model, task = seed(client)
        run = post(client, f"/api/tasks/{task['id']}/runs", run_body(model, max_calls=3)).json()
        detail = wait_status(client, run["id"], {"succeeded", "failed"})
        assert detail["run"]["status"] == "succeeded"
        value = client.get(endpoint(task)).json()
        assert value["progress"] == "research_ready"
        assert value["recommended_action"]["run_id"] == run["id"]
        assert value["acceptance"]["status"] == "unreviewed"
        for artifact in detail["artifacts"]:
            if artifact["kind"] == "report":
                post(client, f"/api/artifacts/{artifact['id']}/decision", {"decision": "accepted"})
        value = client.get(endpoint(task)).json()
        assert value["progress"] == "needs_review" and value["acceptance"]["can_accept"]
        body = post(client, f"/api/tasks/{task['id']}/acceptance/preview", {
            "decision": "accepted", "notes": "Reviewed the saved goal and all evidence.",
        }).json()
        result = post(client, f"/api/tasks/{task['id']}/acceptance/decisions", {
            **{key: body[key] for key in ("decision", "notes", "expected_revision", "candidate_hash")},
            "request_id": "summary-accept-original", "consent": True,
        })
        assert result.status_code == 200, result.text
        assert client.get(endpoint(task)).json()["progress"] == "accepted"
        with app.state.store.transaction() as db:
            db.execute("UPDATE tasks SET acceptance='Changed requirement' WHERE id=?", (task["id"],))
        assert client.get(endpoint(task)).json()["progress"] == "stale"
        assert len(provider.requests) == 3


def test_prepared_suggestion_uses_original_request_without_creating_run(suggestion_case):
    client, app, provider, _, _, _, task, _ = suggestion_case
    job = suggestion_prepared(suggestion_case)
    before = rows(app.state.store)
    value = client.get(endpoint(task)).json()
    assert value["progress"] == "awaiting_confirmation"
    assert value["recommended_action"]["target"]["request_id"] == job["request_id"]
    assert value["recommended_action"]["target"]["kind"] == "suggestion"
    assert value["run"] is None and rows(app.state.store) == before and not provider.requests


def test_active_suggestion_is_work_without_becoming_latest_execution(suggestion_case):
    from workbench.plan_suggestions import PlanSuggestionExecute
    client, app, provider, _, _, _, task, service = suggestion_case
    job = suggestion_prepared(suggestion_case)
    applied = service.execute(task["id"], PlanSuggestionExecute(
        request_id=job["request_id"], candidate_hash=job["candidate_hash"], consent=True,
    ))
    response = client.get(endpoint(task))
    assert response.status_code == 200, response.text
    value = response.json()
    assert value["progress"] == "active" and value["run"] is None
    assert value["recommended_action"]["run_id"] == applied["run_id"] and not provider.requests


def test_damaged_prepared_candidate_is_not_recommended(suggestion_case):
    client, app, _, _, _, _, task, _ = suggestion_case
    suggestion_prepared(suggestion_case)
    with app.state.store.transaction() as db:
        db.execute("UPDATE plan_suggestion_jobs SET candidate=json_set(candidate,'$.source.task.id','other')")
    assert client.get(endpoint(task)).status_code == 409


def test_coding_uses_actual_final_test_evidence(coding_case):
    client, app, provider, _, _, task, _ = coding_case
    job = coding_prepared(coding_case)
    value = client.get(endpoint(task)).json()
    assert value["progress"] == "awaiting_confirmation"
    assert value["recommended_action"]["target"]["kind"] == "coding"
    run = coding_execute(coding_case, job).json()
    wait_status(client, run["run_id"], {"succeeded", "failed"})
    response = client.get(endpoint(task))
    assert response.status_code == 200, response.text
    value = response.json()
    assert value["progress"] == "coding_passed"
    assert len(provider.requests) == 2
    assert any(item["kind"] == "test_result" for item in value["evidence"]["items"])


def test_group_pending_question_is_exact_and_does_not_call_provider(make_question_case):
    case = configure(make_question_case((REPORT, QUESTION)))
    job, _, group = initial(case)
    before = len(case.provider.requests)
    response = case.client.get(endpoint(case.task))
    assert response.status_code == 200, response.text
    value = response.json()
    assert value["progress"] == "needs_answer"
    target = value["recommended_action"]["target"]
    assert target["question_id"] == group["workers"][1]["question"]["id"]
    assert target["request_id"] == job["request_id"] and target["kind"] == "dispatch_prompt"
    assert len(case.provider.requests) == before == 2


def test_group_task_accepted_state_reuses_original_acceptance(make_question_case):
    case = make_question_case((REPORT, REPORT))
    finished(case)
    decide(case)
    response = case.client.get(endpoint(case.task))
    assert response.status_code == 200, response.text
    assert response.json()["progress"] == "accepted"


def test_single_question_is_navigated_by_exact_source(make_question_case):
    from test_worker_questions_independent import ask
    case = make_question_case((QUESTION,))
    _, detail, question = ask(case)
    response = case.client.get(endpoint(case.task))
    assert response.status_code == 200, response.text
    target = response.json()["recommended_action"]["target"]
    assert target["question_id"] == question["id"] and target["run_id"] == detail["run"]["id"]
    assert target["kind"] == "question_prompt" and len(case.provider.requests) == 1


@pytest.mark.parametrize("mode,creator,kind", [
    ("single", "worker", "question"), ("workers", "worker", "workers"), ("group", "worker", "dispatch"),
    ("suggestion", "harness", "suggestion"), ("pi", "harness", "pi"),
])
def test_original_prepared_mode_sources_are_observed_without_initialization(owned_root, mode, creator, kind):
    from types import SimpleNamespace
    from test_execution_recovery_process import process as worker_process
    from test_harness_recovery_process import process as harness_process
    from workbench.task_work_summary import TaskWorkSummaryService
    from workbench.task_acceptance import TaskAcceptanceService
    from workbench.task_plans import TaskPlanService
    (worker_process if creator == "worker" else harness_process)(owned_root, "initial", mode=mode, point="prepared")
    state = json.loads((owned_root / "state.json").read_text())
    store = SimpleNamespace(path=owned_root / "data/workbench.sqlite3")
    service = TaskWorkSummaryService(store, TaskAcceptanceService(store), TaskPlanService(store))
    value = service.read(state["task_id"])
    assert value["progress"] == "awaiting_confirmation"
    assert value["recommended_action"]["target"]["kind"] == kind
    assert value["recommended_action"]["target"]["request_id"] == "owned-crash-request"
    assert value["run"] is None


def test_prepared_recovery_uses_exact_source_and_request(intent_fixture):
    client, app, provider, _, _, _, task, source_id = intent_fixture
    job = recovery_prepare(client, source_id).json()
    value = client.get(endpoint(task)).json()
    target = value["recommended_action"]["target"]
    assert value["progress"] == "awaiting_confirmation"
    assert target["kind"] == "recovery" and target["run_id"] == source_id and target["request_id"] == job["request_id"]
    assert not provider.requests


def test_prepared_supplement_is_not_a_new_model_request(turn_case):
    client, _, provider, _, _, model, task = turn_case
    turn = prepare_turn(client, task, save_turn(client, task), model)
    value = client.get(endpoint(task)).json()
    assert value["progress"] == "awaiting_confirmation"
    assert value["recommended_action"]["target"]["kind"] == "turn"
    assert value["recommended_action"]["target"]["request_id"] == turn["request_id"]
    assert not provider.requests


def test_complete_historical_uncertainty_check_is_not_truncated(fixture):
    app, provider, _ = fixture
    client = TestClient(app)
    _, model, task = seed(client)
    run = post(client, f"/api/tasks/{task['id']}/runs", run_body(model)).json()
    store = app.state.store
    with store.transaction() as db:
        db.execute("INSERT INTO runs(id,task_id,request_id,status,config,context,created_at)"
                   " SELECT 'historical-run',task_id,'historical-request','failed',config,context,'2000-01-01T00:00:00Z'"
                   " FROM runs WHERE id=?", (run["id"],))
    agent = store.agent("historical-run", "research", "researcher", "Analysis", "Private", model["id"])
    with store.transaction() as db:
        for index in range(25):
            db.execute("INSERT INTO calls(id,run_id,agent_id,model_id,attempt,status,requested_model,error,started_at)"
                       " VALUES(?,?,?,?,1,'failed','private','provider_timeout_outcome_unknown','time')",
                       (f"uncertain-{index:03}", "historical-run", agent["id"], model["id"]))
    response = client.get(endpoint(task))
    assert response.status_code == 200, response.text
    value = response.json()
    assert value["progress"] == "needs_reconciliation"
    assert value["pending"]["total"] == 25 and value["pending"]["has_more"]
    assert len(value["pending"]["items"]) == 20 and value["active"]["total"] == 1
    assert value["recommended_action"]["target"] in value["pending"]["items"]
    assert value["recommended_action"]["target"]["run_id"] == "historical-run"
    assert not provider.requests
    client.close()


@pytest.mark.parametrize("query", ["?extra=1", "?page=1", "?run_id=x&run_id=y"])
def test_parameters_are_strict(fixture, query):
    app, provider, _ = fixture
    with TestClient(app) as client:
        _, _, task = seed(client)
        assert client.get(endpoint(task) + query).status_code == 422
        assert not provider.requests


def test_auth_missing_device_and_cross_site_are_distinct(fixture):
    app, _, settings = fixture
    with TestClient(app) as client:
        _, _, task = seed(client)
        assert client.get("/api/tasks/missing/work-summary").status_code == 404
        assert client.get(endpoint(task), headers={"sec-fetch-site": "cross-site"}).status_code == 403
        client.cookies.set(DEVICE_COOKIE, "invalid-device")
        assert client.get(endpoint(task)).status_code == 403
        client.cookies.clear()
        settings.access_token = "owned"
        assert client.get(endpoint(task)).status_code == 401


@pytest.mark.parametrize("mutation", [
    "UPDATE runs SET context=json_set(context,'$.mode','future')",
    "UPDATE runs SET status='future'",
    "UPDATE calls SET agent_id='wrong-source'",
    "UPDATE calls SET error_detail='[]'",
])
def test_corruption_cannot_become_arrange_work(fixture, mutation):
    app, provider, _ = fixture
    client = TestClient(app)
    _, model, task = seed(client)
    run = post(client, f"/api/tasks/{task['id']}/runs", run_body(model)).json()
    agent = app.state.store.agent(run["id"], "plan", "coordinator", "Plan", "Inspect", model["id"])
    app.state.store.start_call(run["id"], agent, app.state.store.get("models", model["id"]))
    with sqlite3.connect(app.state.store.path) as db:
        db.execute(mutation)
    before = rows(app.state.store)
    response = client.get(endpoint(task))
    assert response.status_code == 409, response.text
    assert rows(app.state.store) == before and not provider.requests
    client.close()
