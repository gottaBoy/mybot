"""Acceptance admission, strict transport, current scope and immutable receipts."""

import asyncio
import copy
import json
import sqlite3
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from test_task_acceptance import (
    acceptance, decide, finished, preview, write_body,
)
from test_worker_questions_independent import make_question_case, post, get, REPORT, QUESTION
from test_question_dispatch import configure, prepare, execute, wait, plan_children
from test_nested_execution_scope import scoped_case, changed
from test_task_plans import plan_case
from test_bounded_worker_scope import config as worker_config
from test_workbench import fixture, seed, run_body, wait_status, post as legacy_post
from test_devices import pair_body, claim_body
from test_workflows import definition as workflow_definition
from workbench.devices import DEVICE_COOKIE
from workbench.provider import ProviderError
from workbench.recovery import fingerprint
from workbench.store import Store
from test_worker_questions_independent import prepare_initial, execute as execute_single, wait_run
from test_pi_tool_runs import case as pi_case, prepare as prepare_pi, run as run_pi
from test_bounded_workers import worker_case, prepare as prepare_workers


@pytest.fixture
def legacy_case(fixture):
    app, provider, settings = fixture
    with TestClient(app) as client:
        project, model, task = seed(client)
        run = legacy_post(client, f"/api/tasks/{task['id']}/runs", run_body(model)).json()
        detail = wait_status(client, run["id"], {"succeeded", "failed"})
        assert detail["run"]["status"] == "succeeded"
        for artifact in detail["artifacts"]:
            if artifact["kind"] == "report":
                app.state.store.decide(artifact["id"], "accepted")
        yield SimpleNamespace(client=client, app=app, provider=provider, settings=settings,
                              workspace=settings.workspace, model=model, task=task, detail=detail)


def test_metadata_only_no_source_index_exact_order_missing_and_no_calls(make_question_case):
    case = make_question_case()
    assert get(case, "/api/bootstrap")["capabilities"]["task_acceptance_v1"] is True
    current = get(case, acceptance(case))
    assert current["snapshot"]["run"] is None and current["status"] == "unreviewed"
    assert not current["can_accept"] and not current["can_request_changes"]
    assert current["blockers"] == ["task_acceptance_no_source"]
    other = post(case, "/api/tasks", {
        "project_id": case.task["project_id"], "title": "Second exact Task",
        "goal": "Check exact ordered index read semantics", "files": [],
    }, 201)
    ids = [other["id"], case.task["id"]]
    response = case.client.get("/api/task-acceptances", params={"task_ids": json.dumps(ids)})
    assert response.status_code == 200, response.text
    assert response.json()["task_ids"] == ids
    assert [item["task_id"] for item in response.json()["items"]] == ids
    assert case.client.get("/api/task-acceptances", params={"task_ids": json.dumps(ids + ["missing"])}).status_code == 404
    rejected = decide(case)
    assert rejected["error"] == "task_acceptance_no_source" and rejected["state"] == "rejected"
    assert not case.provider.requests


@pytest.mark.parametrize("body", [
    {}, {"decision": "accepted"}, {"decision": "done", "notes": "Review"},
    {"decision": "accepted", "notes": ""}, {"decision": "accepted", "notes": " \n\t"},
    {"decision": "accepted", "notes": "x" * 4001}, {"decision": "accepted", "notes": "NUL\0text"},
    {"decision": "accepted", "notes": "\ud800"}, {"decision": "accepted", "notes": 1},
    {"decision": "accepted", "notes": "Review", "extra": True},
])
def test_preview_strict_schema_and_unicode_no_call(make_question_case, body):
    case = make_question_case()
    response = case.client.post(acceptance(case) + "/preview", content=json.dumps(body),
                               headers={"X-Workbench-Request": "1", "Content-Type": "application/json"})
    assert response.status_code == 422, response.text
    assert response.json()["detail"]["code"] == "task_acceptance_input_invalid"
    assert not case.provider.requests


@pytest.mark.parametrize("patch", [
    {"expected_revision": True}, {"expected_revision": -1}, {"expected_revision": "0"},
    {"request_id": "short"}, {"request_id": "bad/request"}, {"request_id": "x" * 101},
    {"candidate_hash": "0" * 63}, {"candidate_hash": "F" * 64},
    {"consent": False}, {"consent": 1}, {"consent": "true"}, {"snapshot": {}},
])
def test_write_strict_input_before_any_operation(make_question_case, patch):
    case = make_question_case()
    body = write_body(preview(case)) | patch
    post(case, acceptance(case) + "/decisions", body, 422)
    with case.app.state.store.transaction() as db:
        assert db.execute("SELECT count(*) FROM task_acceptance_operations").fetchone()[0] == 0
    assert not case.provider.requests


@pytest.mark.parametrize("suffix", ["?extra=1", "/history?page=0", "/history?page=01", "/history?page=1.0",
                                     "/history?page=true", "/history?page=1&page=2", "/history?page=9007199254740992",
                                     "/history?page=1&extra=1"])
def test_strict_read_parameters(make_question_case, suffix):
    case = make_question_case()
    response = case.client.get(acceptance(case) + suffix)
    assert response.status_code == 422, response.text
    assert not case.provider.requests


@pytest.mark.parametrize("ids", [None, [], ["duplicate", "duplicate"], [1], [" has-space"], ["x\0y"], ["x"] * 101, {}])
def test_index_strict_finite_schema(make_question_case, ids):
    case = make_question_case()
    response = case.client.get("/api/task-acceptances", params={"task_ids": json.dumps(ids)})
    assert response.status_code == 422, response.text
    assert not case.provider.requests


def test_duplicate_json_fields_and_invalid_utf8_are_rejected(make_question_case):
    case = make_question_case()
    for raw in (b'{"decision":"accepted","decision":"changes_requested","notes":"checked"}',
                b'{"decision":"accepted","notes":"\xff"}'):
        response = case.client.post(acceptance(case) + "/preview", content=raw,
                                   headers={"X-Workbench-Request": "1", "Content-Type": "application/json"})
        assert response.status_code == 422, response.text
    assert not case.provider.requests


@pytest.mark.parametrize("cookie", ["invalid", "revoked"])
def test_device_cookie_never_inherits_owner_acceptance(make_question_case, cookie):
    case = make_question_case()
    candidate = preview(case)
    case.client.cookies.set(DEVICE_COOKIE, cookie)
    for suffix in ("", "/history", "/operations/unknown-operation"):
        assert case.client.get(acceptance(case) + suffix).status_code == 403
    assert case.client.get("/api/task-acceptances", params={"task_ids": json.dumps([case.task["id"]])}).status_code == 403
    post(case, acceptance(case) + "/preview", {"decision": "accepted", "notes": "checked"}, 403)
    post(case, acceptance(case) + "/decisions", write_body(candidate), 403)
    assert not case.provider.requests


@pytest.mark.parametrize("error,unknown", [("provider_http_400", False), ("provider_http_503", True)])
def test_known_failure_permits_rework_unknown_never_does(make_question_case, error, unknown):
    case = make_question_case((ProviderError(error), REPORT))
    finished(case)
    current = get(case, acceptance(case))
    assert not current["can_accept"]
    assert current["can_request_changes"] is not unknown
    receipt = decide(case, preview(case, "changes_requested"))
    assert receipt["state"] == ("rejected" if unknown else "applied")
    if unknown:
        assert "task_acceptance_source_unknown" in current["blockers"]
    assert len(case.provider.requests) == 2


@pytest.mark.parametrize("kind", ["prepared", "pending", "active"])
def test_cross_mode_pending_and_active_blocks_both_verdicts(make_question_case, kind):
    case = make_question_case((REPORT, REPORT, QUESTION, REPORT))
    finished(case)
    frozen = preview(case)
    if kind == "pending":
        # A new latest source question does not inherit the previous reviewed report set.
        job = prepare(case, "new-pending-question")
        wait(case, execute(case, job)["run_id"])
    else:
        job = prepare(case, "new-prepared-question")
        if kind == "active":
            original = case.provider.complete
            async def delayed(*args):
                await asyncio.sleep(0.15)
                return await original(*args)
            case.provider.complete = delayed
            execute(case, job)
    current = get(case, acceptance(case))
    assert not current["can_accept"] and not current["can_request_changes"]
    assert "task_acceptance_operation_pending" in current["blockers"]
    receipt = decide(case, frozen)
    assert receipt["state"] == "rejected"
    assert receipt["error"] == ("task_acceptance_operation_pending" if kind == "prepared" else "task_acceptance_candidate_changed")
    if kind == "active":
        wait(case, get(case, case.path + "/" + job["request_id"])["run_id"])


def test_bounded_history_and_full_original_operation_survive_store_reload(make_question_case):
    case = make_question_case((REPORT, REPORT))
    finished(case)
    first = None
    for number in range(22):
        receipt = decide(case, preview(case, "accepted" if number % 2 else "changes_requested",
                                      f"Explicit human delivery conclusion {number}"), f"acceptance-history-{number}")
        assert receipt["state"] == "applied", receipt
        first = first or receipt
    history = get(case, acceptance(case) + "/history?page=1")
    assert history["total"] == 22 and history["has_more"] and len(history["items"]) == 20
    assert [item["revision"] for item in history["items"]] == list(range(22, 2, -1))
    last = get(case, acceptance(case) + "/history?page=999")
    assert last["requested_page"] == 999 and last["page"] == 2 and [item["revision"] for item in last["items"]] == [2, 1]
    Store(case.settings.data_dir)
    assert get(case, acceptance(case) + "/operations/" + first["request_id"]) == first
    assert len(case.provider.requests) == 2


@pytest.mark.parametrize("table,column,value", [
    ("task_acceptance_decisions", "record_hash", "damaged"),
    ("task_acceptance_operations", "receipt_hash", "damaged"),
    ("task_acceptance_operations", "input", "{}"),
])
def test_corrupt_immutable_record_fails_closed(make_question_case, table, column, value):
    case = make_question_case((REPORT, REPORT))
    finished(case)
    receipt = decide(case)
    with case.app.state.store.transaction() as db:
        db.execute(f"UPDATE {table} SET {column}=? WHERE request_id=?", (value, receipt["request_id"]))
    for suffix in ("", "/history", "/operations/" + receipt["request_id"]):
        response = case.client.get(acceptance(case) + suffix)
        assert response.status_code == 409, response.text
        assert response.json()["detail"]["code"] == "task_acceptance_record_invalid"


def test_legacy_research_body_change_stales_and_new_execution_is_separate(legacy_case):
    case = legacy_case
    first = decide(case)
    assert first["state"] == "applied"
    report = first["decision"]["snapshot"]["review"]["reports"][0]
    with case.app.state.store.transaction() as db:
        db.execute("UPDATE artifacts SET content=content||' updated' WHERE id=?", (report["id"],))
    current = get(case, acceptance(case))
    assert current["status"] == "stale" and current["can_accept"]
    assert get(case, acceptance(case) + "/operations/" + first["request_id"]) == first
    second = decide(case, request_id="fresh-legacy-acceptance")
    assert second["decision"]["revision"] == 2
    context = post(case, f"/api/tasks/{case.task['id']}/preview", {})
    response = post(case, f"/api/tasks/{case.task['id']}/runs",
                    run_body(case.model, request_id="fresh-legacy-source", context_hash=context["context_hash"]), 201)
    wait_status(case.client, response["id"], {"succeeded", "failed"})
    current = get(case, acceptance(case))
    assert current["status"] == "stale" and not current["can_accept"] and current["can_request_changes"]
    assert current["snapshot"]["run"]["id"] == response["id"]


@pytest.mark.parametrize("limit", ["body", "total", "count"])
def test_artifact_evidence_limits_fail_instead_of_truncating(legacy_case, limit):
    case = legacy_case
    run_id = case.detail["run"]["id"]
    count, size = {"body": (1, 262145), "total": (9, 262144), "count": (30, 1)}[limit]
    for number in range(count):
        case.app.state.store.artifact(run_id, None, f"Exact evidence {number}", "research", "x" * size)
    response = case.client.get(acceptance(case))
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "task_acceptance_evidence_unavailable"


def test_reads_preview_and_write_open_no_project_files(legacy_case, monkeypatch):
    case = legacy_case
    before = len(case.provider.requests)
    def forbidden(*args, **kwargs):
        raise AssertionError("Acceptance must only read its SQLite evidence")
    monkeypatch.setattr("workbench.app.snapshot", forbidden)
    monkeypatch.setattr("workbench.context.snapshot_files", forbidden)
    monkeypatch.setattr(Path, "read_text", forbidden)
    monkeypatch.setattr(Path, "read_bytes", forbidden)
    assert get(case, acceptance(case))["can_accept"]
    assert decide(case)["state"] == "applied"
    assert get(case, acceptance(case) + "/history")["total"] == 1
    assert len(case.provider.requests) == before


def test_exact_namespace_both_directions_device_workflow_and_execution(make_question_case):
    case = configure(make_question_case((REPORT, REPORT)))
    receipt = decide(case)
    request_id = receipt["request_id"]
    # A rejected receipt reserves the same namespace as an applied receipt.
    post(case, "/api/devices/pairings", pair_body(case.task, request_id=request_id), 409)
    current = get(case, "/api/workflows/local-research")
    post(case, "/api/workflows/local-research/draft", {
        "request_id": request_id, "expected_revision": current["revision"],
        "definition": workflow_definition(case.model),
    }, 409)
    candidate = post(case, case.path + "/preview", case.config)
    post(case, case.path + "/prepare", {**case.config, "request_id": request_id, "preview_hash": candidate["candidate_hash"]}, 409)
    paired = post(case, "/api/devices/pairings", pair_body(case.task, request_id="new-acceptance-pair"))
    post(case, "/api/device/claim", claim_body(pairing_id=paired["result"]["id"], request_id=request_id), 409)
    reverse = write_body(preview(case), "new-acceptance-pair")
    post(case, acceptance(case) + "/decisions", reverse, 409)
    assert not case.provider.requests


def test_retired_membership_stales_without_rewriting_historical_decision(make_question_case):
    case = configure(make_question_case((REPORT, REPORT)))
    parent = case.task
    source, dependent = plan_children(case)
    finished(case)
    original = decide(case)
    assert original["state"] == "applied"
    base = f"/api/tasks/{parent['id']}/plan"
    current = get(case, base)["plan"]
    definition = copy.deepcopy(current["definition"]["items"])
    definition[0]["acceptance"] += " Changed human requirement."
    body = {"expected_version": current["version"], "expected_plan_hash": current["plan_hash"], "items": definition}
    candidate = post(case, base + "/revisions/preview", body)
    post(case, base + "/revisions", {
        **body, "request_id": "acceptance-plan-revision", "preview_hash": candidate["preview_hash"], "consent": True,
    })
    current = get(case, acceptance(case))
    assert current["status"] == "stale"
    assert not current["can_accept"] and not current["can_request_changes"]
    assert "task_acceptance_retired" in current["blockers"]
    assert get(case, acceptance(case) + "/operations/" + original["request_id"]) == original


def test_full_current_flat_gate_changes_stale_frozen_acceptance_and_legacy_gate_is_unchanged(make_question_case):
    case = configure(make_question_case((REPORT,) * 6))
    source, dependent = plan_children(case)
    def complete(task, request_id):
        case.task = task
        configure(case)
        job = prepare(case, request_id)
        detail = wait(case, execute(case, job)["run_id"])
        for artifact in detail["artifacts"]:
            post(case, f"/api/artifacts/{artifact['id']}/decision", {"decision": "accepted"})
    complete(source, "flat-acceptance-source")
    gate_before = get(case, f"/api/tasks/{dependent['id']}/plan")["gate"]
    rework = decide(case, preview(case, "changes_requested"), "source-human-rework")
    assert rework["state"] == "applied"
    assert get(case, f"/api/tasks/{dependent['id']}/plan")["gate"] == gate_before
    complete(dependent, "flat-acceptance-dependent")
    original = decide(case, request_id="flat-human-dependent")
    assert original["state"] == "applied"
    frozen = preview(case)
    complete(source, "flat-new-source")
    case.task = dependent
    configure(case)
    current = get(case, acceptance(case))
    assert current["status"] == "stale" and current["can_accept"]
    assert current["snapshot"]["scope_hash"] != frozen["snapshot"]["scope_hash"]
    assert decide(case, frozen, "stale-flat-gate-write")["error"] == "task_acceptance_candidate_changed"
    assert get(case, acceptance(case) + "/operations/" + original["request_id"]) == original


def test_full_current_nested_gate_changes_stale_without_rewriting_old_scope(scoped_case):
    value, case = scoped_case, scoped_case["case"]
    client, app, provider, task = case[0], case[1], case[2], value["container"]
    async def owned_report(model, messages, max_tokens):
        provider.requests.append(messages)
        return {"text": json.dumps(REPORT), "model": model["model"], "input_tokens": 3, "output_tokens": 2, "truncated": False}
    provider.complete = owned_report
    base = f"/api/tasks/{task['id']}/question-dispatches"
    candidate = legacy_post(client, base + "/preview", worker_config(case)).json()
    prepared = legacy_post(client, base + "/prepare", {
        **worker_config(case), "request_id": "nested-acceptance-execution", "preview_hash": candidate["candidate_hash"],
    }).json()
    applied = legacy_post(client, base + "/" + prepared["request_id"] + "/execute", {
        "candidate_hash": candidate["candidate_hash"], "consent": True,
    })
    assert applied.status_code == 200, applied.text
    run = app.state.store.claim()
    asyncio.run(app.state.engine.execute(run))
    for artifact in app.state.store.list("artifacts", run["id"]):
        app.state.store.decide(artifact["id"], "accepted")
    subject = SimpleNamespace(client=client, app=app, provider=provider, task=task)
    original = decide(subject)
    assert original["state"] == "applied"
    frozen = preview(subject)
    changed(value, "acceptance-current-scope")
    current = get(subject, acceptance(subject))
    assert current["status"] == "stale"
    assert current["snapshot"]["scope_hash"] != frozen["snapshot"]["scope_hash"]
    assert app.state.store.get("runs", run["id"])["context"] == run["context"]
    assert get(subject, acceptance(subject) + "/operations/" + original["request_id"]) == original


def test_current_evidence_corruption_persists_known_rejected_receipt_and_history_is_readable(legacy_case):
    case = legacy_case
    original = decide(case)
    frozen = preview(case)
    with case.app.state.store.transaction() as db:
        db.execute("UPDATE tasks SET files='bad json' WHERE id=?", (case.task["id"],))
    receipt = decide(case, frozen, "corrupt-current-rejection")
    assert receipt["state"] == "rejected" and receipt["error"] == "task_acceptance_evidence_unavailable"
    assert get(case, acceptance(case) + "/operations/" + receipt["request_id"]) == receipt
    assert get(case, acceptance(case) + "/history")["total"] == 1
    assert get(case, acceptance(case) + "/operations/" + original["request_id"]) == original


def test_schema4_acceptance_reads_keep_group_metadata_boundary(make_question_case, monkeypatch):
    case = make_question_case((REPORT, REPORT))
    finished(case)
    connect = sqlite3.connect
    def guarded(*args, **kwargs):
        db = connect(*args, **kwargs)
        if kwargs.get("uri") and "mode=ro" in str(args[0]):
            def authorize(action, table, column, *_):
                if action == sqlite3.SQLITE_READ and (
                    table == "question_dispatch_jobs" and column == "candidate"
                    or table == "agents" and column == "output"
                ):
                    return sqlite3.SQLITE_DENY
                return sqlite3.SQLITE_OK
            db.set_authorizer(authorize)
        return db
    monkeypatch.setattr(sqlite3, "connect", guarded)
    current = get(case, acceptance(case))
    assert current["can_accept"] and len(current["snapshot"]["review"]["reports"]) == 2
    assert preview(case)["snapshot"] == current["snapshot"]


def test_completed_plan_suggestion_is_not_a_new_acceptance_source(legacy_case):
    case = legacy_case
    original = decide(case)
    before = len(case.provider.requests)
    async def suggestion(model, messages, max_tokens):
        case.provider.requests.append((model, messages))
        return {"text": json.dumps({"summary": "Owned suggestion, separate from delivery evidence.", "definition": {"items": [
            {"key": "first", "title": "First suggested task", "goal": "Investigate the explicit source",
             "acceptance": "Review the source boundary", "files": [], "depends_on": []},
            {"key": "second", "title": "Second suggested task", "goal": "Investigate a separate source",
             "acceptance": "Review the separate boundary", "files": [], "depends_on": []},
        ]}}), "model": model["model"], "input_tokens": 3, "output_tokens": 2, "truncated": False}
    case.provider.complete = suggestion
    base = f"/api/tasks/{case.task['id']}/plan-suggestions"
    candidate = post(case, base + "/preview", {"model_id": case.model["id"], "files": []})
    prepared = post(case, base + "/prepare", {
        "request_id": "acceptance-later-suggestion", "preview_hash": candidate["preview_hash"],
        "candidate_hash": candidate["candidate_hash"], "config": candidate["config"], "consent": True,
    })
    result = post(case, base + "/" + prepared["request_id"] + "/execute", {
        "request_id": prepared["request_id"], "candidate_hash": prepared["candidate_hash"], "consent": True,
    })
    detail = wait_status(case.client, result["run_id"], {"failed", "succeeded"})
    assert detail["run"]["run_kind"] == "plan_suggestion" and detail["run"]["status"] == "succeeded"
    current = get(case, acceptance(case))
    assert current["status"] == "accepted" and current["snapshot"] == original["decision"]["snapshot"]
    assert len(case.provider.requests) == before + 1


def test_c03_single_worker_report_supports_separate_human_acceptance(make_question_case):
    case = make_question_case((REPORT,))
    detail = wait_run(case, execute_single(case, prepare_initial(case))["run_id"])
    for artifact in detail["artifacts"]:
        post(case, f"/api/artifacts/{artifact['id']}/decision", {"decision": "accepted"})
    current = get(case, acceptance(case))
    assert current["snapshot"]["run"]["mode"] == "question-worker-v1" and current["can_accept"]
    assert current["snapshot"]["group"] is None
    assert decide(case)["state"] == "applied"
    assert len(case.provider.requests) == 1


def test_c02_dual_worker_reports_support_separate_human_acceptance(worker_case):
    client, app, provider, project, model, task = worker_case
    job = prepare_workers(client, task, model)
    result = legacy_post(client, f"/api/tasks/{task['id']}/worker-dispatches/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })
    assert result.status_code == 200, result.text
    detail = wait_status(client, result.json()["run_id"], {"succeeded", "failed"})
    for artifact in detail["artifacts"]:
        app.state.store.decide(artifact["id"], "accepted")
    subject = SimpleNamespace(client=client, app=app, task=task)
    current = get(subject, acceptance(subject))
    assert current["snapshot"]["run"]["mode"] == "bounded-workers-v1" and current["can_accept"]
    assert len(current["snapshot"]["review"]["reports"]) == 2
    assert decide(subject)["state"] == "applied"
    assert len(provider.complete_requests) == 2


def test_pi_tools_stored_frozen_source_supports_human_acceptance(pi_case):
    client, app, ordinary, settings, project, model, task, provider = pi_case
    detail = run_pi(pi_case, prepare_pi(pi_case))
    for artifact in detail["artifacts"]:
        app.state.store.decide(artifact["id"], "accepted")
    subject = SimpleNamespace(client=client, app=app, task=task)
    current = get(subject, acceptance(subject))
    assert current["snapshot"]["run"]["mode"] == "pi-tools-v1" and current["can_accept"]
    assert decide(subject)["state"] == "applied"
    assert not ordinary.requests and len(provider.requests) == 1


def test_nonreport_review_decision_changes_are_bound_in_ledger(legacy_case):
    case = legacy_case
    original = decide(case)
    artifact = next(item for item in case.detail["artifacts"] if item["kind"] == "research")
    case.app.state.store.decide(artifact["id"], "accepted")
    current = get(case, acceptance(case))
    assert current["status"] == "stale"
    assert current["snapshot"]["ledger_hash"] != original["decision"]["snapshot"]["ledger_hash"]


def test_deleted_decision_cannot_turn_applied_operation_into_unreviewed(legacy_case):
    case = legacy_case
    original = decide(case)
    with case.app.state.store.transaction() as db:
        db.execute("DELETE FROM task_acceptance_decisions WHERE request_id=?", (original["request_id"],))
    for suffix in ("", "/history", "/operations/" + original["request_id"]):
        response = case.client.get(acceptance(case) + suffix)
        assert response.status_code == 409, response.text
        assert response.json()["detail"]["code"] == "task_acceptance_record_invalid"


@pytest.mark.parametrize("damage", ["absent_mode", "changed_mode", "changed_kind"])
def test_schema4_durable_provenance_never_falls_back_to_legacy_or_no_source(make_question_case, damage):
    case = make_question_case((REPORT, REPORT))
    finished(case)
    original = decide(case)
    run_id = original["decision"]["snapshot"]["run"]["id"]
    with case.app.state.store.transaction() as db:
        if damage == "changed_kind":
            db.execute("UPDATE runs SET run_kind='plan_suggestion' WHERE id=?", (run_id,))
        else:
            context = json.loads(db.execute("SELECT context FROM runs WHERE id=?", (run_id,)).fetchone()["context"])
            if damage == "absent_mode":
                del context["mode"]
            else:
                context["mode"] = "coding-v1"
            db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), run_id))
    response = case.client.get(acceptance(case))
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "task_acceptance_evidence_unavailable"
    assert get(case, acceptance(case) + "/operations/" + original["request_id"]) == original


@pytest.mark.parametrize("damage", ["source_run", "artifact_source", "agent_parent", "call_model"])
def test_legacy_cross_object_identity_corruption_cannot_support_either_verdict(legacy_case, damage):
    case = legacy_case
    original = decide(case)
    run_id = case.detail["run"]["id"]
    with case.app.state.store.transaction() as db:
        if damage == "source_run":
            db.execute("UPDATE runs SET source_run_id=id WHERE id=?", (run_id,))
        elif damage == "artifact_source":
            db.execute("UPDATE artifacts SET source_artifact_id=id WHERE run_id=?", (run_id,))
        elif damage == "agent_parent":
            db.execute("UPDATE agents SET parent_id='missing-parent' WHERE run_id=?", (run_id,))
        else:
            db.execute("UPDATE calls SET requested_model='wrong-frozen-model' WHERE run_id=?", (run_id,))
    response = case.client.get(acceptance(case))
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "task_acceptance_evidence_unavailable"
    assert get(case, acceptance(case) + "/operations/" + original["request_id"]) == original
