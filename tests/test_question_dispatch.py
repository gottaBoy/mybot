"""ADR-0043 tests through real HTTP, SQLite admission, and Engine execution."""

from __future__ import annotations

import asyncio
import json
import time

import pytest

from test_worker_questions_independent import (
    make_question_case, post, get, QUESTION, REPORT,
)
from workbench.provider import ProviderError
from workbench.recovery import fingerprint


def configure(case):
    case.path = f"/api/tasks/{case.task['id']}/question-dispatches"
    case.questions = f"/api/tasks/{case.task['id']}/dispatch-questions"
    case.groups = f"/api/tasks/{case.task['id']}/question-dispatch-groups"
    case.config = {
        "workers": [
            {"key": "alpha", "title": "Alpha", "objective": "ALPHA_OBJECTIVE",
             "model_id": case.model["id"], "files": ["selected.md"]},
            {"key": "beta", "title": "Beta", "objective": "BETA_OBJECTIVE",
             "model_id": case.model["id"], "files": ["other.md"]},
        ],
        "parallel": 2, "max_output_tokens": 512, "call_timeout_seconds": 30, "minutes": 2,
    }
    return case


def prepare(case, request_id="group-initial-request"):
    candidate = post(case, case.path + "/preview", case.config)
    return post(case, case.path + "/prepare", {
        **case.config, "request_id": request_id, "preview_hash": candidate["candidate_hash"],
    })


def execute(case, job, consent=True, expected=200):
    return post(case, case.path + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": consent,
    }, expected)


def wait(case, run_id):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        detail = get(case, f"/api/runs/{run_id}")
        if detail["run"]["status"] in {"succeeded", "failed", "canceled"}:
            return detail
        time.sleep(0.01)
    raise AssertionError(detail)


def initial(case):
    job = prepare(case)
    detail = wait(case, execute(case, job)["run_id"])
    return job, detail, get(case, case.groups + "/" + job["request_id"])


def answer(case, question, request_id, **changes):
    body = {"answer": "EXPLICIT_ANSWER_" + question["worker_key"],
            "max_output_tokens": 768, "call_timeout_seconds": 30, "minutes": 2, **changes}
    path = case.questions + "/" + question["id"]
    candidate = post(case, path + "/preview-answer", body)
    return post(case, path + "/prepare-answer", {
        **body, "request_id": request_id, "preview_hash": candidate["candidate_hash"],
    })


def test_report_question_original_input_and_group_review(make_question_case):
    case = configure(make_question_case((REPORT, QUESTION, REPORT)))
    job = prepare(case)
    assert job["workers"] == [] and case.provider.requests == []
    assert job["candidate"]["snapshot"]["reply"] is None
    detail = wait(case, execute(case, job)["run_id"])
    assert detail["run"]["status"] == "succeeded", detail
    assert detail["run"]["source_run_id"] is None
    assert detail["execution"]["schema_version"] == 4
    assert len(detail["calls"]) == 2 and len(detail["artifacts"]) == 1
    group = get(case, case.groups + "/" + job["request_id"])
    assert group["pending_questions"] == 1 and not group["all_reports_present"]
    (case.workspace / "other.md").write_text("CHANGED_HOST_BODY", encoding="utf-8")
    source_run = detail["run"]
    source_attempts = detail["question_dispatch"]["workers"]
    prepared = answer(case, group["workers"][1]["question"], "group-answer-request")
    assert len(case.provider.requests) == 2
    assert len(prepared["candidate"]["config"]["workers"]) == 1
    assert prepared["candidate"]["config"]["parallel"] == 1
    assert prepared["candidate"]["snapshot"]["reply"]["source_run_id"] == detail["run"]["id"]
    execute(case, prepared, consent=False, expected=422)
    final = wait(case, execute(case, prepared)["run_id"])
    assert final["run"]["status"] == "succeeded", final
    assert final["run"]["source_run_id"] == detail["run"]["id"]
    assert len(final["calls"]) == len(final["agents"]) == len(final["artifacts"]) == 1
    prompt = json.dumps(case.provider.requests[2][1])
    assert "OTHER_UNSELECTED_SOURCE" in prompt and "CHANGED_HOST_BODY" not in prompt
    assert "SELECTED_FROZEN_SOURCE" not in prompt and "ALPHA_OBJECTIVE" not in prompt
    assert "EXPLICIT_ANSWER_beta" in prompt
    assert fingerprint(case.provider.requests[2][1]) == prepared["candidate"]["snapshot"]["workers"][0]["input_hash"]
    before = get(case, f"/api/runs/{source_run['id']}")
    assert before["run"] == source_run and before["question_dispatch"]["workers"] == source_attempts
    group = get(case, case.groups + "/" + job["request_id"])
    assert group["all_reports_present"] and not group["all_reports_accepted"]
    report_ids = [worker["report"]["artifact_id"] for worker in group["workers"]]
    post(case, f"/api/artifacts/{report_ids[1]}/decision", {"decision": "accepted"})
    assert not get(case, case.groups + "/" + job["request_id"])["all_reports_accepted"]
    post(case, f"/api/artifacts/{report_ids[0]}/decision", {"decision": "accepted"})
    reviewed = get(case, case.groups + "/" + job["request_id"])
    assert reviewed["all_reports_accepted"]
    assert reviewed["report_set_hash"] != group["report_set_hash"]
    post(case, f"/api/artifacts/{report_ids[0]}/decision", {"decision": "changes_requested"})
    assert not get(case, case.groups + "/" + job["request_id"])["all_reports_accepted"]
    assert execute(case, prepared)["run_id"] == final["run"]["id"]
    assert len(case.provider.requests) == 3


@pytest.mark.parametrize("order", [(0, 1), (1, 0)])
def test_both_questions_either_answer_order_and_max_four_calls(make_question_case, order):
    case = configure(make_question_case((QUESTION, QUESTION, REPORT, REPORT)))
    job, detail, group = initial(case)
    assert detail["run"]["status"] == "succeeded", detail
    assert group["pending_questions"] == 2 and detail["artifacts"] == []
    first = answer(case, group["workers"][order[0]]["question"], "first-answer-request")
    other = group["workers"][order[1]]["question"]
    post(case, case.questions + "/" + other["id"] + "/preview-answer", {"answer": "other"}, 409)
    first_run = wait(case, execute(case, first)["run_id"])
    assert first_run["run"]["status"] == "succeeded", first_run
    partial = get(case, case.groups + "/" + job["request_id"])
    assert partial["pending_questions"] == 1 and not partial["all_reports_present"]
    second = answer(case, other, "second-answer-request")
    final = wait(case, execute(case, second)["run_id"])
    assert final["run"]["status"] == "succeeded", final
    complete = get(case, case.groups + "/" + job["request_id"])
    assert complete["pending_questions"] == 0 and complete["all_reports_present"]
    assert len(case.provider.requests) == 4
    for index, key in enumerate(order):
        prompt = json.dumps(case.provider.requests[2 + index][1])
        selected = group["workers"][key]["key"]
        sibling = group["workers"][1 - key]["key"]
        assert "EXPLICIT_ANSWER_" + selected in prompt
        assert "EXPLICIT_ANSWER_" + sibling not in prompt
    post(case, case.questions + "/" + other["id"] + "/prepare-answer",
         {"answer": "second answer", "request_id": "fifth-answer-request", "preview_hash": second["candidate_hash"]}, 409)


def test_direct_reports_parallel_overlap_and_inputs(make_question_case):
    case = configure(make_question_case((REPORT, REPORT)))
    original = case.provider.complete
    peak, live = 0, 0

    async def delayed(*args):
        nonlocal peak, live
        live += 1
        peak = max(peak, live)
        try:
            await asyncio.sleep(0.06)
            return await original(*args)
        finally:
            live -= 1

    case.provider.complete = delayed
    job, detail, group = initial(case)
    assert detail["run"]["status"] == "succeeded", detail
    assert peak == 2 and group["all_reports_present"]
    for index, worker in enumerate(job["candidate"]["snapshot"]["workers"]):
        messages = case.provider.requests[index][1]
        assert fingerprint(messages) == worker["input_hash"]
        prompt = json.dumps(messages)
        assert ("ALPHA_OBJECTIVE" if index else "BETA_OBJECTIVE") not in prompt
    assert get(case, case.path)["group"] == group


@pytest.mark.parametrize("code,diagnostics,unknown", [
    ("provider_http_400", {}, False),
    ("provider_http_401", {}, False),
    ("provider_http_408", {}, True),
    ("provider_http_499", {}, True),
    ("provider_http_502", {}, True),
    ("pi_sdk_provider_rejected", {"http_status": 503, "requests": 1}, True),
    ("pi_sdk_provider_rejected", {"http_status": 429, "requests": 1}, False),
    ("pi_sdk_provider_rejected", {"http_status": 400, "requests": 0}, True),
    ("pi_sdk_native_error", {}, True),
    ("call_timeout_outcome_unknown", {}, True),
])
def test_conservative_failure_classification_and_sibling_evidence(make_question_case, code, diagnostics, unknown):
    case = configure(make_question_case((ProviderError(code, detail=diagnostics), QUESTION, REPORT)))
    case.config["parallel"] = 1
    job, detail, group = initial(case)
    assert detail["run"]["status"] == "failed", detail
    assert len(case.provider.requests) == 2
    assert group["outcome_unknown"] is unknown
    assert group["workers"][1]["question"] is not None
    assert not group["all_reports_present"]
    question = group["workers"][1]["question"]
    if unknown:
        post(case, case.questions + "/" + question["id"] + "/preview-answer", {"answer": "explicit"}, 409)
        execute(case, job, expected=409)
        post(case, case.path + "/preview", case.config, 409)
        case.app.state.store.recover()
        assert get(case, case.groups + "/" + job["request_id"])["outcome_unknown"]
    else:
        reply = answer(case, question, "partial-known-answer")
        final = wait(case, execute(case, reply)["run_id"])
        assert final["run"]["status"] == "succeeded", final
        assert not get(case, case.groups + "/" + job["request_id"])["all_reports_present"]


@pytest.mark.parametrize("invalid", [
    '{"type":"report","report":" "}',
    '{"type":"report","report":"ok","extra":1}',
    '{"type":"report","report":"ok","report":"duplicate"}',
    '```json\n{"type":"report","report":"ok"}\n```',
    '{"type":"report","report":"\\ud800"}',
    '{"type":"report","report":"\\u0000"}',
    '{"type":"report","report":"unfinished"',
])
def test_completed_invalid_output_known_and_does_not_erase_sibling(make_question_case, invalid):
    case = configure(make_question_case((invalid, REPORT)))
    _, detail, group = initial(case)
    assert detail["run"]["status"] == "failed"
    assert not group["outcome_unknown"] and not group["all_reports_present"]
    assert group["workers"][0]["report"] is None
    assert group["workers"][1]["report"] is not None
    assert len(detail["calls"]) == 2 and len(detail["artifacts"]) == 1
    assert all(call["status"] == "succeeded" for call in detail["calls"])
    assert post(case, case.path + "/preview", case.config)


def test_discard_answer_preserves_pending_and_exact_dismiss_receipt_namespace(make_question_case):
    case = configure(make_question_case((QUESTION, REPORT)))
    job, _, group = initial(case)
    question = group["workers"][0]["question"]
    prepared = answer(case, question, "discarded-answer-request")
    receipt = post(case, case.path + "/" + prepared["request_id"] + "/discard", {
        "candidate_hash": prepared["candidate_hash"], "consent": True,
    })
    assert receipt["state"] == "discarded"
    assert get(case, case.questions + "/" + question["id"])["state"] == "pending"
    command = {"request_id": "dismiss-question-request", "question_hash": question["question_hash"], "consent": True}
    collision = {**command, "request_id": prepared["request_id"]}
    post(case, case.questions + "/" + question["id"] + "/dismiss", collision, 409)
    dismissed = post(case, case.questions + "/" + question["id"] + "/dismiss", command)
    assert dismissed["unit"] == "dispatch_question_dismissal"
    exact = get(case, f"/api/tasks/{case.task['id']}/dispatch-question-dismissals/{command['request_id']}")
    assert exact == dismissed
    assert post(case, case.questions + "/" + question["id"] + "/dismiss", command) == dismissed
    assert not get(case, case.groups + "/" + job["request_id"])["all_reports_present"]
    preview = post(case, case.path + "/preview", case.config)
    post(case, case.path + "/prepare", {
        **case.config, "request_id": command["request_id"], "preview_hash": preview["candidate_hash"],
    }, 409)
    assert len(case.provider.requests) == 2


@pytest.mark.parametrize("empty,shared", [(True, False), (False, True)])
def test_empty_and_shared_64k_source_bank_stored_once(make_question_case, empty, shared):
    case = configure(make_question_case((REPORT, REPORT)))
    if empty:
        (case.workspace / "selected.md").write_text("", encoding="utf-8")
        case.config["workers"][1]["files"] = []
    else:
        for path in ("selected.md", "other.md"):
            (case.workspace / path).write_text(path[0] * 32768, encoding="utf-8")
        for worker in case.config["workers"]:
            worker["files"] = ["selected.md", "other.md"]
    job = prepare(case)
    with case.app.state.store.transaction() as db:
        stored = json.loads(db.execute("SELECT candidate FROM question_dispatch_jobs").fetchone()["candidate"])
    assert len(stored["source_files"]) == (1 if empty else 2)
    assert sum(record["bytes"] for record in stored["source_files"]) == (0 if empty else 65536)
    assert len(json.dumps(stored).encode()) < 131072
    detail = wait(case, execute(case, job)["run_id"])
    assert detail["run"]["status"] == "succeeded", detail
    assert "SELECTED_FROZEN_SOURCE" not in json.dumps(job)


@pytest.mark.parametrize("change", ["extra", "single", "duplicate", "parallel", "budget", "paths", "bool"])
def test_strict_initial_config_no_call(make_question_case, change):
    case = configure(make_question_case())
    if change == "extra":
        case.config["group_request_id"] = "invented-group"
    elif change == "single":
        case.config["workers"] = case.config["workers"][:1]
    elif change == "duplicate":
        case.config["workers"][1]["key"] = "alpha"
    elif change == "parallel":
        case.config["parallel"] = 3
    elif change == "budget":
        case.config["max_output_tokens"] = 255
    elif change == "paths":
        case.config["workers"][0]["files"] = ["outside.md"]
    else:
        case.config["parallel"] = True
    post(case, case.path + "/preview", case.config, 422)
    assert not case.provider.requests


@pytest.mark.parametrize("kind", ["pending", "prepared", "unknown"])
def test_group_locks_all_entry_modes_structural_and_device_pairing(make_question_case, kind):
    from test_devices import pair_body
    from workbench.task_turns import TaskTurnService
    from workbench.task_plan_revisions import task_blockers
    case = configure(make_question_case((QUESTION, REPORT)))
    if kind == "prepared":
        prepare(case)
    else:
        if kind == "unknown":
            case.provider.outputs[1] = ProviderError("provider_http_503")
        initial(case)
    model_id = case.model["id"]
    blocked = [
        (case.path + "/preview", case.config),
        (f"/api/tasks/{case.task['id']}/question-runs/preview",
         {"title": "Q", "objective": "Single", "model_id": model_id}),
        (f"/api/tasks/{case.task['id']}/worker-dispatches/preview", case.config),
        (f"/api/tasks/{case.task['id']}/coding/preview", {"model_id": model_id, "writable": [], "tests": []}),
        (f"/api/tasks/{case.task['id']}/plan-suggestions/preview", {"model_id": model_id, "files": []}),
        ("/api/devices/pairings", pair_body(case.task)),
    ]
    for path, body in blocked:
        response = case.client.post(path, json=body, headers={"X-Workbench-Request": "1"})
        assert response.status_code in {409, 422}, (path, response.text)
    with case.app.state.store.transaction() as db:
        with pytest.raises(ValueError):
            TaskTurnService.require_mutexes(db, case.task["id"])
        assert "prepared_or_pending_question_dispatch" in task_blockers(db, case.task["id"])
    assert len(case.provider.requests) == (0 if kind == "prepared" else 2)


def test_device_cookie_and_unknown_fields_never_gain_owner_authority(make_question_case):
    from workbench.devices import DEVICE_COOKIE
    case = configure(make_question_case((QUESTION, REPORT)))
    job, _, group = initial(case)
    question = group["workers"][0]["question"]
    post(case, case.path + "/preview?extra=1", case.config, 422)
    post(case, case.questions + "/" + question["id"] + "/preview-answer", {"answer": "yes", "extra": True}, 422)
    case.client.cookies.set(DEVICE_COOKIE, "revoked-cookie")
    for path in (case.path, case.groups + "/" + job["request_id"], case.questions + "/" + question["id"]):
        assert case.client.get(path).status_code == 403
    post(case, case.path + "/preview", case.config, 403)
    case.client.cookies.delete(DEVICE_COOKIE)
    assert len(case.provider.requests) == 2


def test_codex_narrows_requested_parallelism(make_question_case):
    case = configure(make_question_case((REPORT, REPORT)))
    model = post(case, "/api/models", {
        "name": "Owned Codex fixture", "kind": "codex_cli", "endpoint": "codex://local", "model": "owned",
    }, 201)
    case.config["workers"][0]["model_id"] = model["id"]
    original, live, peak = case.provider.complete, 0, 0

    async def delayed(*args):
        nonlocal live, peak
        live += 1
        peak = max(live, peak)
        try:
            await asyncio.sleep(0.02)
            return await original(*args)
        finally:
            live -= 1

    case.provider.complete = delayed
    _, detail, group = initial(case)
    assert detail["run"]["status"] == "succeeded", detail
    assert peak == 1
    assert detail["harness"]["requested_parallel"] == 2 and detail["harness"]["effective_parallel"] == 1
    assert group["all_reports_present"]


@pytest.mark.parametrize("change", ["task", "project", "model", "source_call", "source_question", "source_result"])
def test_answer_currentness_and_source_tamper_fail_closed(make_question_case, change):
    case = configure(make_question_case((QUESTION, REPORT, REPORT)))
    job, detail, group = initial(case)
    question = group["workers"][0]["question"]
    with case.app.state.store.transaction() as db:
        if change == "task":
            db.execute("UPDATE tasks SET goal=goal||' drift' WHERE id=?", (case.task["id"],))
        elif change == "project":
            db.execute("UPDATE projects SET notes=notes||' drift' WHERE id=?", (case.task["project_id"],))
        elif change == "model":
            db.execute("UPDATE models SET model=model||'-drift' WHERE id=?", (case.model["id"],))
        elif change == "source_call":
            db.execute("UPDATE calls SET requested_model='wrong-model' WHERE id=?", (question["source_call_id"],))
        elif change == "source_question":
            db.execute("UPDATE dispatch_questions SET question='wrong body' WHERE id=?", (question["id"],))
        else:
            db.execute("UPDATE agents SET output=? WHERE id=?", (json.dumps(REPORT), question["source_agent_id"]))
    post(case, case.questions + "/" + question["id"] + "/preview-answer", {"answer": "explicit"}, 409)
    assert len(case.provider.requests) == 2


def plan_children(case):
    parent = case.task
    base = f"/api/tasks/{parent['id']}/plan"
    definition = {"items": [
        {"key": "source", "title": "Source", "goal": "Obtain two reviewed worker reports",
         "acceptance": "Both reports human accepted", "files": parent["files"], "depends_on": []},
        {"key": "dependent", "title": "Dependent", "goal": "Research after group acceptance",
         "acceptance": "The current two reports are accepted", "files": parent["files"], "depends_on": ["source"]},
    ]}
    candidate = post(case, base + "/preview", definition)
    receipt = post(case, base, {
        **definition, "request_id": "group-plan-create", "preview_hash": candidate["preview_hash"], "consent": True,
    })
    source, dependent = [item["task"] for item in receipt["result"]["plan"]["items"]]
    case.task = source
    configure(case)
    return source, dependent


def gate(case, dependent):
    return get(case, f"/api/tasks/{dependent['id']}/plan")["gate"]


def accept(case, report):
    post(case, f"/api/artifacts/{report['artifact_id']}/decision", {"decision": "accepted"})


def test_two_actual_group_reports_gate_dependent_and_withdrawal(make_question_case):
    case = configure(make_question_case((REPORT, QUESTION, REPORT, REPORT, REPORT)))
    source, dependent = plan_children(case)
    job, detail, group = initial(case)
    assert not gate(case, dependent)["ready"]
    accept(case, group["workers"][0]["report"])
    assert not gate(case, dependent)["ready"]
    reply = answer(case, group["workers"][1]["question"], "dependency-group-answer")
    answer_run = wait(case, execute(case, reply)["run_id"])
    group = get(case, case.groups + "/" + job["request_id"])
    # The newest Run has one report; the sibling's review is still required.
    post(case, f"/api/artifacts/{group['workers'][0]['report']['artifact_id']}/decision", {"decision": "changes_requested"})
    accept(case, group["workers"][1]["report"])
    assert not gate(case, dependent)["ready"]
    assert gate(case, dependent)["prerequisites"][0]["latest_run"]["id"] == answer_run["run"]["id"]
    accept(case, group["workers"][0]["report"])
    ready = gate(case, dependent)
    assert ready["ready"]
    base = f"/api/tasks/{dependent['id']}/question-dispatches"
    preview = post(case, base + "/preview", case.config)
    frozen = post(case, base + "/prepare", {
        **case.config, "request_id": "dependent-group-prepared", "preview_hash": preview["candidate_hash"],
    })
    assert "Owned final evidence" not in json.dumps(frozen)
    post(case, f"/api/artifacts/{group['workers'][0]['report']['artifact_id']}/decision", {"decision": "changes_requested"})
    assert not gate(case, dependent)["ready"]
    post(case, base + "/" + frozen["request_id"] + "/execute", {
        "candidate_hash": frozen["candidate_hash"], "consent": True,
    }, 409)
    assert get(case, base + "/" + frozen["request_id"])["candidate"] == frozen["candidate"]
    assert len(case.provider.requests) == 3


@pytest.mark.parametrize("outcome", ["pending", "dismissed", "failed", "unknown"])
def test_incomplete_group_cannot_satisfy_prerequisite(make_question_case, outcome):
    beta = QUESTION if outcome in {"pending", "dismissed"} else (
        ProviderError("provider_http_400") if outcome == "failed" else ProviderError("provider_http_503")
    )
    case = configure(make_question_case((REPORT, beta)))
    _, dependent = plan_children(case)
    job, _, group = initial(case)
    accept(case, group["workers"][0]["report"])
    if outcome == "dismissed":
        question = group["workers"][1]["question"]
        post(case, case.questions + "/" + question["id"] + "/dismiss", {
            "request_id": "dependency-group-dismiss", "question_hash": question["question_hash"], "consent": True,
        })
    assert not gate(case, dependent)["ready"]
    assert not get(case, case.groups + "/" + job["request_id"])["all_reports_accepted"]


def test_queued_cancel_and_restart_untouched_no_sticky_unknown(make_question_case, monkeypatch):
    case = configure(make_question_case((REPORT, REPORT)))
    store = case.app.state.store
    original_claim = store.claim
    monkeypatch.setattr(store, "claim", lambda: None)
    job = prepare(case)
    applied = execute(case, job)
    post(case, f"/api/runs/{applied['run_id']}/cancel", {})
    detail = get(case, f"/api/runs/{applied['run_id']}")
    assert detail["run"]["status"] == "canceled"
    assert all(row["status"] == "canceled" and not row["outcome_unknown"] for row in detail["question_dispatch"]["workers"])
    assert not detail["question_dispatch"]["outcome_unknown"] and not case.provider.requests
    next_job = prepare(case, "untouched-restart-request")
    next_run = execute(case, next_job)["run_id"]
    store.recover()
    assert store.get("runs", next_run)["status"] == "queued"
    monkeypatch.setattr(store, "claim", original_claim)
    detail = wait(case, next_run)
    assert detail["run"]["status"] == "succeeded"
    assert len(case.provider.requests) == 2


@pytest.mark.parametrize("call_started", [False, True])
def test_restart_claimed_run_never_replays_or_starts_remaining_sibling(make_question_case, monkeypatch, call_started):
    case = configure(make_question_case((REPORT, REPORT)))
    store, service = case.app.state.store, case.app.state.question_dispatch
    original_claim = store.claim
    monkeypatch.setattr(store, "claim", lambda: None)
    job = prepare(case)
    applied = execute(case, job)
    run = original_claim()
    assert run["id"] == applied["run_id"]
    agent = service.claim_attempt(run["id"], "alpha", "owned-restart-instance")
    if call_started:
        model = run["context"]["models"][case.model["id"]]
        worker = job["candidate"]["snapshot"]["workers"][0]
        store.start_call(run["id"], agent, model, worker["input_hash"])
    store.recover()
    detail = get(case, f"/api/runs/{run['id']}")
    assert detail["run"]["status"] == "failed"
    assert detail["question_dispatch"]["outcome_unknown"] is call_started
    assert all(row["status"] != "queued" for row in detail["question_dispatch"]["workers"])
    monkeypatch.setattr(store, "claim", original_claim)
    assert original_claim() is None
    assert case.provider.requests == []
    if call_started:
        execute(case, job, expected=409)


def test_answer_second_question_known_failure_cannot_answer_again(make_question_case):
    case = configure(make_question_case((REPORT, QUESTION, QUESTION)))
    job, _, group = initial(case)
    question = group["workers"][1]["question"]
    reply = answer(case, question, "second-question-answer")
    detail = wait(case, execute(case, reply)["run_id"])
    assert detail["run"]["status"] == "failed"
    assert detail["artifacts"] == [] and not detail["question_dispatch"]["outcome_unknown"]
    assert get(case, case.questions + "/" + question["id"])["state"] == "answered"
    post(case, case.questions + "/" + question["id"] + "/preview-answer", {"answer": "retry"}, 409)
    post(case, f"/api/runs/{detail['run']['id']}/retry-preview", {}, 404)
    assert case.client.get(f"/api/runs/{detail['run']['id']}/retry-preview").status_code == 409
    assert not get(case, case.groups + "/" + job["request_id"])["all_reports_present"]
    assert len(case.provider.requests) == 3


@pytest.mark.parametrize("kind", ["chat_completions", "pi_sdk"])
def test_real_chat_json_and_pinned_pi_streaming_http_four_requests(make_question_case, kind):
    from test_worker_questions_review import loopback_provider
    from workbench.provider import ProviderRouter
    from workbench.execution_ports import ModelPortRegistry
    from workbench.pi_provider import pi_sdk_available
    if kind == "pi_sdk" and not pi_sdk_available():
        pytest.skip("Pinned Pi SDK runtime unavailable")
    case = configure(make_question_case(()))
    router = ProviderRouter()
    engine = case.app.state.engine
    engine.provider = router
    engine.model_ports = ModelPortRegistry(router)
    with loopback_provider() as fixture:
        model = post(case, "/api/models", {
            "name": "Owned actual HTTP", "kind": kind, "endpoint": fixture.endpoint,
            "model": "pi-owned-c03" if kind == "pi_sdk" else "chat-owned-c03",
        }, 201)
        for worker in case.config["workers"]:
            worker["model_id"] = model["id"]
        job, detail, group = initial(case)
        assert detail["run"]["status"] == "succeeded", detail
        assert group["pending_questions"] == 2
        for index in (1, 0):
            reply = answer(case, group["workers"][index]["question"], "http-answer-request-" + str(index))
            final = wait(case, execute(case, reply)["run_id"])
            assert final["run"]["status"] == "succeeded", final
            assert len(final["calls"]) == 1
            assert final["calls"][0]["input_tokens"] == 17
            assert final["calls"][0]["output_tokens"] == 12
        assert len(fixture.requests) == 4
        assert all(item["path"] == "/v1/chat/completions" for item in fixture.requests)
        assert all(item["body"].get("stream") is True for item in fixture.requests) is (kind == "pi_sdk")
        assert get(case, case.groups + "/" + job["request_id"])["all_reports_present"]


def test_concurrent_execute_receipts_create_one_run_two_calls(make_question_case):
    from concurrent.futures import ThreadPoolExecutor
    case = configure(make_question_case((REPORT, REPORT)))
    job = prepare(case)
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: execute(case, job), range(2)))
    assert results[0]["run_id"] == results[1]["run_id"]
    detail = wait(case, results[0]["run_id"])
    assert detail["run"]["status"] == "succeeded"
    assert len(detail["question_dispatch"]["workers"]) == len(detail["calls"]) == 2
    assert len(case.provider.requests) == 2


def test_restart_preserves_completed_question_and_does_not_call_queued_sibling(make_question_case, monkeypatch):
    from workbench.question_dispatch import _messages, run_candidate
    from workbench.worker_questions import parse_response
    case = configure(make_question_case((QUESTION, REPORT)))
    store, service = case.app.state.store, case.app.state.question_dispatch
    original_claim = store.claim
    monkeypatch.setattr(store, "claim", lambda: None)
    job = prepare(case)
    execute(case, job)
    run = original_claim()
    agent = service.claim_attempt(run["id"], "alpha", "partial-restart-instance")
    with service.reader() as db:
        candidate, _ = run_candidate(db, run)
    text = asyncio.run(case.app.state.engine.invoke(run, agent, _messages(candidate, candidate["workers"][0])[-1]["content"],
                                                  system=_messages(candidate, candidate["workers"][0])[0]["content"]))
    service.publish_result(run["id"], "alpha", parse_response(text), "partial-restart-instance")
    before = get(case, f"/api/runs/{run['id']}")["question_dispatch"]["workers"][0]
    store.recover()
    after = get(case, f"/api/runs/{run['id']}")
    assert after["run"]["status"] == "failed"
    assert after["question_dispatch"]["workers"][0] == before
    assert after["question_dispatch"]["workers"][1]["status"] == "failed"
    assert not after["question_dispatch"]["outcome_unknown"]
    group = get(case, case.groups + "/" + job["request_id"])
    assert group["pending_questions"] == 1
    monkeypatch.setattr(store, "claim", original_claim)
    reply = answer(case, group["workers"][0]["question"], "partial-restart-answer")
    final = wait(case, execute(case, reply)["run_id"])
    assert final["run"]["status"] == "succeeded"
    assert len(case.provider.requests) == 2
    assert not get(case, case.groups + "/" + job["request_id"])["all_reports_present"]


def test_cancel_running_sibling_retains_report_and_unknown_lock(make_question_case):
    case = configure(make_question_case((REPORT, REPORT)))
    original = case.provider.complete

    async def slow_beta(model, messages, tokens):
        result = await original(model, messages, tokens)
        if "BETA_OBJECTIVE" in messages[-1]["content"]:
            await asyncio.sleep(10)
        return result

    case.provider.complete = slow_beta
    job = prepare(case)
    run_id = execute(case, job)["run_id"]
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        detail = get(case, f"/api/runs/{run_id}")
        if detail["artifacts"] and len(detail["calls"]) == 2:
            break
        time.sleep(0.01)
    assert len(detail["artifacts"]) == 1
    post(case, f"/api/runs/{run_id}/cancel", {})
    final = wait(case, run_id)
    assert final["run"]["status"] == "canceled"
    group = get(case, case.groups + "/" + job["request_id"])
    assert group["outcome_unknown"]
    assert group["workers"][0]["report"] is not None
    assert len(final["artifacts"]) == 1 and len(case.provider.requests) == 2
    post(case, case.path + "/preview", case.config, 409)


def test_actual_output_budget_truncation_is_known_and_preserves_metering(make_question_case):
    case = configure(make_question_case((REPORT, REPORT)))
    original = case.provider.complete

    async def truncated(model, messages, tokens):
        result = await original(model, messages, tokens)
        if "ALPHA_OBJECTIVE" in messages[-1]["content"]:
            result["truncated"] = True
        return result

    case.provider.complete = truncated
    _, detail, group = initial(case)
    assert detail["run"]["status"] == "failed" and not group["outcome_unknown"]
    alpha = next(call for call in detail["calls"] if call["agent_id"] == detail["question_dispatch"]["workers"][0]["agent_id"])
    assert alpha["error"] == "output_truncated" and alpha["input_tokens"] == 19
    assert group["workers"][1]["report"] is not None and group["workers"][0]["report"] is None
    assert all(request[2] == case.config["max_output_tokens"] for request in case.provider.requests)


def test_claim_and_call_reservation_are_exact_and_at_most_once(make_question_case, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    case = configure(make_question_case())
    store, service = case.app.state.store, case.app.state.question_dispatch
    original_claim = store.claim
    monkeypatch.setattr(store, "claim", lambda: None)
    job = prepare(case)
    execute(case, job)
    run = original_claim()
    with ThreadPoolExecutor(2) as pool:
        claimed = list(pool.map(lambda _: service.claim_attempt(run["id"], "alpha", "owned-claim-instance"), range(2)))
    assert sum(agent is not None for agent in claimed) == 1
    agent = next(agent for agent in claimed if agent is not None)
    model, input_hash = run["context"]["models"][case.model["id"]], job["candidate"]["snapshot"]["workers"][0]["input_hash"]
    with pytest.raises(ValueError):
        store.start_call(run["id"], {**agent, "_worker_instance_id": "other-instance"}, model, input_hash)
    with pytest.raises(ValueError):
        store.start_call(run["id"], agent, model, "0" * 64)
    call = store.start_call(run["id"], agent, model, input_hash)
    with pytest.raises(ValueError):
        store.start_call(run["id"], agent, model, input_hash)
    assert len(store.list("calls", run["id"])) == 1
    assert len(store.list("agents", run["id"])) == 1
    assert store.get("calls", call)["attempt"] == 1
    store.recover()
    assert case.provider.requests == []


def test_latest_legacy_run_keeps_single_report_review_semantics(make_question_case, monkeypatch):
    from test_workbench import run_body
    case = configure(make_question_case((REPORT, REPORT)))
    _, dependent = plan_children(case)
    job, _, group = initial(case)
    assert not gate(case, dependent)["ready"]
    monkeypatch.setattr(case.app.state.store, "claim", lambda: None)
    context = post(case, f"/api/tasks/{case.task['id']}/preview", {})
    legacy = post(case, f"/api/tasks/{case.task['id']}/runs", run_body(
        {**case.model, "context_hash": context["context_hash"]}, request_id="newest-legacy-run",
    ), 201)
    case.app.state.store.finish_run(legacy["id"], "succeeded")
    report = case.app.state.store.artifact(legacy["id"], None, "Legacy report", "report", "Persisted legacy fixture evidence")
    post(case, f"/api/artifacts/{report}/decision", {"decision": "accepted"})
    assert gate(case, dependent)["ready"]
    assert gate(case, dependent)["prerequisites"][0]["latest_run"]["id"] == legacy["id"]
    assert not get(case, case.groups + "/" + job["request_id"])["all_reports_accepted"]
    assert len(case.provider.requests) == 2


@pytest.mark.parametrize("damage", ["mode", "missing_mode", "job_task"])
def test_group_provenance_corruption_never_downgrades_to_legacy_review(make_question_case, damage):
    from workbench.task_plans import reviewed_run

    case = configure(make_question_case((REPORT, REPORT)))
    job, detail, group = initial(case)
    for worker in group["workers"]:
        post(case, f"/api/artifacts/{worker['report']['artifact_id']}/decision", {"decision": "accepted"})
    with case.app.state.store.transaction() as db:
        assert reviewed_run(db, case.task["id"])["state"] == "accepted"
        if damage in {"mode", "missing_mode"}:
            context = dict(detail["run"]["context"])
            if damage == "mode":
                context["mode"] = "research"
            else:
                context.pop("mode", None)
            db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), detail["run"]["id"]))
        else:
            db.execute(
                "UPDATE question_dispatch_jobs SET group_request_id='wrong-group' WHERE request_id=?",
                (job["request_id"],),
            )
        assert reviewed_run(db, case.task["id"])["state"] == "report_unavailable"


def test_known_pending_question_cannot_close_while_answer_is_prepared(make_question_case):
    case = configure(make_question_case((REPORT, QUESTION)))
    job, _, group = initial(case)
    question = group["workers"][1]["question"]
    prepared = answer(case, question, "dismiss-prepared-answer")
    response = case.client.post(
        case.questions + f"/{question['id']}/dismiss",
        json={
            "request_id": "dismiss-while-answer-prepared",
            "question_hash": question["question_hash"],
            "consent": True,
        },
        headers={"X-Workbench-Request": "1"},
    )
    assert response.status_code == 409, response.text
    assert get(case, case.questions + f"/{question['id']}")["state"] == "pending"
    assert get(case, case.path + f"/{prepared['request_id']}")["state"] == "prepared"
    assert len(case.provider.requests) == 2


def test_known_pending_question_cannot_close_after_source_becomes_unknown(make_question_case):
    case = configure(make_question_case((REPORT, QUESTION)))
    job, detail, group = initial(case)
    question = group["workers"][1]["question"]
    with case.app.state.store.transaction() as db:
        db.execute(
            "UPDATE calls SET status='failed',error='provider_timeout_outcome_unknown',error_detail=? WHERE id=?",
            (json.dumps({"outcome_unknown": True}), question["source_call_id"]),
        )
    response = case.client.post(
        case.questions + f"/{question['id']}/dismiss",
        json={
            "request_id": "dismiss-while-source-unknown",
            "question_hash": question["question_hash"],
            "consent": True,
        },
        headers={"X-Workbench-Request": "1"},
    )
    assert response.status_code == 409, response.text
    with case.app.state.store.transaction() as db:
        assert db.execute(
            "SELECT state FROM dispatch_questions WHERE id=?", (question["id"],)
        ).fetchone()["state"] == "pending"
        assert db.execute(
            "SELECT outcome_unknown FROM question_dispatch_jobs WHERE request_id=?", (job["request_id"],)
        ).fetchone()["outcome_unknown"] == 0
    assert len(case.provider.requests) == 2


def test_group_get_never_reads_private_bank_prompts_or_report_bodies(make_question_case, monkeypatch):
    import sqlite3
    from contextlib import closing, contextmanager
    case = configure(make_question_case((REPORT, QUESTION, REPORT)))
    job, _, group = initial(case)
    reply = answer(case, group["workers"][1]["question"], "metadata-only-answer")
    wait(case, execute(case, reply)["run_id"])
    service = case.app.state.question_dispatch
    reads = []

    @contextmanager
    def guarded_reader():
        with closing(sqlite3.connect(service.store.path.as_uri() + "?mode=ro", uri=True)) as db:
            db.row_factory = sqlite3.Row

            def authorize(action, table, column, *_args):
                if action == sqlite3.SQLITE_READ:
                    reads.append((table, column))
                    if (table, column) in {
                        ("question_dispatch_jobs", "candidate"),
                        ("agents", "output"), ("artifacts", "content"),
                    }:
                        return sqlite3.SQLITE_DENY
                return sqlite3.SQLITE_OK

            db.set_authorizer(authorize)
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            yield db

    monkeypatch.setattr(service, "reader", guarded_reader)
    monkeypatch.setattr("workbench.question_dispatch.snapshot_files",
                        lambda *_: (_ for _ in ()).throw(AssertionError("Host source read forbidden")))
    complete = get(case, case.groups + "/" + job["request_id"])
    assert complete["all_reports_present"]
    assert not {("question_dispatch_jobs", "candidate"), ("agents", "output"), ("artifacts", "content")} & set(reads)


@pytest.mark.parametrize("target", ["bank", "report", "output", "projection", "result", "run_model"])
def test_metadata_group_rejects_tampered_immutable_source_without_body_hydration(make_question_case, target):
    case = configure(make_question_case((REPORT, REPORT)))
    job, detail, group = initial(case)
    attempt = detail["question_dispatch"]["workers"][0]
    with case.app.state.store.transaction() as db:
        if target == "bank":
            db.execute("UPDATE question_dispatch_jobs SET candidate='{}' WHERE request_id=?", (job["request_id"],))
        elif target == "report":
            db.execute("UPDATE artifacts SET content='tampered' WHERE id=?", (attempt["result"]["artifact_id"],))
        elif target == "output":
            db.execute("UPDATE agents SET output='tampered' WHERE id=?", (attempt["agent_id"],))
        elif target == "projection":
            db.execute("UPDATE question_dispatch_jobs SET projection='{}' WHERE request_id=?", (job["request_id"],))
        elif target == "result":
            db.execute("UPDATE question_dispatch_attempts SET result='{}' WHERE id=?", (attempt["id"],))
        else:
            context = detail["run"]["context"]
            context["models"][case.model["id"]]["key_env"] = "MYBOT_TAMPERED_KEY"
            db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), detail["run"]["id"]))
    response = case.client.get(case.groups + "/" + job["request_id"])
    assert response.status_code == 409, response.text
    assert len(case.provider.requests) == 2
