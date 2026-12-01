"""Root integration checks for ADR-0043, using owned HTTP/SQLite fixtures."""

from contextlib import contextmanager
import json
import sqlite3

import pytest

from test_question_dispatch_review import (
    answer_job,
    dispatch_case,
    execute,
    get,
    group,
    initial_config,
    post,
    prepare_initial,
    wait_run,
)


def run_initial(case, request_id="root-question-dispatch"):
    _, prepared = prepare_initial(case, request_id)
    applied = execute(case, case.path, prepared)
    detail = wait_run(case, applied["run_id"])
    return prepared, detail, group(case, prepared["request_id"])


@pytest.mark.parametrize("with_answer", [False, True])
def test_group_get_does_not_select_private_candidate_bank(
    dispatch_case, monkeypatch, with_answer,
):
    case = dispatch_case
    if not with_answer:
        case.provider.outputs["beta"] = "report"
    prepared, _, initial = run_initial(case)
    if with_answer:
        question = initial["workers"][1]["question"]
        _, _, reply = answer_job(case, question, "BETA_HUMAN_ANSWER", "root-group-answer")
        wait_run(case, execute(case, case.path, reply)["run_id"])
    expected = group(case, prepared["request_id"])
    service = case.app.state.question_dispatch
    original_reader = service.reader
    denied = []

    @contextmanager
    def metadata_only_reader():
        with original_reader() as db:
            def authorize(action, table, column, *_):
                if (
                    action == sqlite3.SQLITE_READ
                    and table == "question_dispatch_jobs"
                    and column == "candidate"
                ):
                    denied.append((table, column))
                    return sqlite3.SQLITE_DENY
                return sqlite3.SQLITE_OK

            db.set_authorizer(authorize)
            yield db

    monkeypatch.setattr(service, "reader", metadata_only_reader)
    actual = group(case, prepared["request_id"])
    assert actual == expected
    assert denied == []
    assert len(case.provider.requests) == (3 if with_answer else 2)


def test_public_candidate_group_and_events_do_not_expose_source_bank(dispatch_case):
    case = dispatch_case
    prepared, detail, current = run_initial(case)
    public = json.dumps({
        "job": get(case, case.path + "/" + prepared["request_id"]),
        "group": current,
        "events": detail["events"],
    })
    for private in (
        "ALPHA_PRIVATE_SOURCE", "BETA_PRIVATE_SOURCE", "EXCLUDED_SIBLING_SOURCE",
        '"source_files"', '"key_env"', '"workspace"',
    ):
        assert private not in public
    assert set(prepared["candidate"]) == {
        "schema_version", "unit", "task_id", "stage", "config", "snapshot", "candidate_hash",
    }
    assert case.provider.requests[0]["max_tokens"] == 512
    assert case.provider.requests[1]["max_tokens"] == 512
    assert case.provider.requests[0]["input_hash"] != case.provider.requests[1]["input_hash"]


@pytest.mark.parametrize("target", ["source_attempt", "source_call", "answer_model"])
def test_group_rejects_cross_run_ledger_identity_drift(dispatch_case, target):
    case = dispatch_case
    prepared, _, current = run_initial(case)
    question = current["workers"][1]["question"]
    _, _, reply = answer_job(case, question, "BETA_HUMAN_ANSWER", "root-ledger-answer")
    answer_detail = wait_run(case, execute(case, case.path, reply)["run_id"])
    assert group(case, prepared["request_id"])["all_reports_present"]
    with case.app.state.store.transaction() as db:
        if target == "source_attempt":
            db.execute(
                "UPDATE dispatch_questions SET source_attempt_id=? WHERE id=?",
                (current["workers"][0]["initial_attempt_id"], question["id"]),
            )
        elif target == "source_call":
            db.execute(
                "UPDATE calls SET requested_model='wrong-original-model' WHERE id=?",
                (question["source_call_id"],),
            )
        else:
            db.execute(
                "UPDATE calls SET model_id=? WHERE id=?",
                (case.models["alpha"]["id"], answer_detail["calls"][0]["id"]),
            )
    response = case.client.get(
        f"/api/tasks/{case.task['id']}/question-dispatch-groups/{prepared['request_id']}",
    )
    assert response.status_code == 409, response.text
    assert len(case.provider.requests) == 3


def test_execute_strict_body_and_source_receipts_are_not_retry_authority(dispatch_case):
    case = dispatch_case
    _, prepared = prepare_initial(case, "root-strict-initial")
    post(case, case.path + "/" + prepared["request_id"] + "/execute", {
        "candidate_hash": prepared["candidate_hash"], "consent": True, "retry": True,
    }, 422)
    assert case.provider.requests == []
    applied = execute(case, case.path, prepared)
    wait_run(case, applied["run_id"])
    assert execute(case, case.path, prepared)["run_id"] == applied["run_id"]
    assert len(case.provider.requests) == 2
    changed = initial_config(case)
    changed["workers"][0]["objective"] += " Changed."
    post(case, case.path + "/prepare", {
        **changed,
        "request_id": prepared["request_id"],
        "preview_hash": prepared["candidate_hash"],
    }, 409)
    assert len(case.provider.requests) == 2


def test_group_latest_mode_corruption_cannot_fall_back_to_legacy_review(dispatch_case):
    from workbench.task_plans import reviewed_run

    case = dispatch_case
    case.provider.outputs["beta"] = "report"
    _, detail, current = run_initial(case)
    for worker in current["workers"]:
        post(case, f"/api/artifacts/{worker['report']['artifact_id']}/decision", {
            "decision": "accepted",
        })
    with case.app.state.store.transaction() as db:
        assert reviewed_run(db, case.task["id"])["state"] == "accepted"
        damaged = {**detail["run"]["context"], "mode": "research"}
        db.execute(
            "UPDATE runs SET context=? WHERE id=?",
            (json.dumps(damaged), detail["run"]["id"]),
        )
        assert reviewed_run(db, case.task["id"])["state"] == "report_unavailable"


@pytest.mark.parametrize("changed", ["model", "project"])
def test_known_question_can_be_dismissed_after_nonexecuting_resource_drift(
    dispatch_case, changed,
):
    case = dispatch_case
    prepared, _, current = run_initial(case)
    question = current["workers"][1]["question"]
    with case.app.state.store.transaction() as db:
        if changed == "model":
            db.execute(
                "UPDATE models SET model='explicitly-reconfigured-model' WHERE id=?",
                (case.models["beta"]["id"],),
            )
        else:
            db.execute(
                "UPDATE projects SET notes='Later explicit project notes' WHERE id=?",
                (case.project["id"],),
            )
    base = f"/api/tasks/{case.task['id']}/dispatch-questions/{question['id']}"
    post(case, base + "/preview-answer", {
        "answer": "BETA_HUMAN_ANSWER",
    }, 409)
    receipt = post(case, base + "/dismiss", {
        "request_id": "root-dismiss-drift-" + changed,
        "question_hash": question["question_hash"], "consent": True,
    })
    assert receipt["state"] == "applied"
    result = group(case, prepared["request_id"])
    assert result["workers"][1]["question"]["state"] == "dismissed"
    assert not result["all_reports_present"] and not result["all_reports_accepted"]
    post(case, case.path + "/preview", initial_config(case))
    assert len(case.provider.requests) == 2
