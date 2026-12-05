"""Validate each existing research producer, without manufacturing provenance."""

import pytest

from test_workbench import fixture, post
from test_bounded_workers import worker_case, prepare as worker_prepare, wait_status
from test_pi_tool_runs import case as pi_case, prepare as pi_prepare, run as pi_run
from test_worker_questions_independent import (
    make_question_case, REPORT, post as question_post, prepare_initial, execute as question_execute, wait_run,
)
from test_question_dispatch import configure, initial
from workbench.coding_reports import CodingReportReference, select_reports


def accepted(client, app, task_id, report_id):
    assert post(client, f"/api/artifacts/{report_id}/decision", {"decision": "accepted"}).status_code == 200
    response = client.get(f"/api/tasks/{task_id}/coding/reports")
    assert response.status_code == 200, response.text
    option = next(item for item in response.json()["items"] if item["id"] == report_id)
    assert option["reference"], option
    with app.state.store.transaction() as db:
        return select_reports(db, task_id, [CodingReportReference.model_validate(option["reference"])])[0]


def test_two_worker_report_selection_does_not_claim_sibling_consensus(worker_case):
    client, app, _, _, model, task = worker_case
    job = worker_prepare(client, task, model)
    receipt = post(client, f"/api/tasks/{task['id']}/worker-dispatches/{job['request_id']}/execute",
                   {"candidate_hash": job["candidate_hash"], "consent": True}).json()
    detail = wait_status(client, receipt["run_id"], {"succeeded", "failed"})
    assert detail["run"]["status"] == "succeeded", detail
    first, other = detail["artifacts"]
    post(client, f"/api/artifacts/{other['id']}/decision", {"decision": "changes_requested"})
    selected = accepted(client, app, task["id"], first["id"])
    assert selected["content"] == first["content"]
    assert selected["source"]["mode"] == "bounded-workers-v1"
    with app.state.store.transaction() as db:
        db.execute("UPDATE worker_dispatch_jobs SET outcome_unknown=1 WHERE request_id=?", (job["request_id"],))
    page = client.get(f"/api/tasks/{task['id']}/coding/reports").json()
    assert next(item for item in page["items"] if item["id"] == first["id"])["reference"] is None


def test_native_pi_report_requires_durable_job_and_known_actual_call(pi_case):
    detail = pi_run(pi_case, pi_prepare(pi_case))
    assert detail["run"]["status"] == "succeeded", detail
    selected = accepted(pi_case[0], pi_case[1], pi_case[6]["id"], detail["artifacts"][0]["id"])
    assert selected["source"]["mode"] == "pi-tools-v1"
    assert selected["content"] == detail["artifacts"][0]["content"]


def test_single_question_worker_report_uses_parsed_body_not_its_json_envelope(make_question_case):
    case = make_question_case((REPORT,))
    detail = wait_run(case, question_execute(case, prepare_initial(case))["run_id"])
    assert detail["run"]["status"] == "succeeded"
    selected = accepted(case.client, case.app, case.task["id"], detail["artifacts"][0]["id"])
    assert selected["content"] == REPORT["report"]
    assert selected["source"]["mode"] == "question-worker-v1"


def test_group_reports_validate_original_result_hashes_and_selected_review_only(make_question_case):
    case = configure(make_question_case((REPORT, REPORT)))
    _, detail, group = initial(case)
    assert detail["run"]["status"] == "succeeded", detail
    first, other = group["workers"]
    question_post(case, f"/api/artifacts/{other['report']['artifact_id']}/decision", {"decision": "changes_requested"})
    selected = accepted(case.client, case.app, case.task["id"], first["report"]["artifact_id"])
    assert selected["source"]["mode"] == "question-workers-v1"
    assert selected["content"] == REPORT["report"]
    with case.app.state.store.transaction() as db:
        db.execute("UPDATE artifacts SET content='damaged original report' WHERE id=?", (selected["id"],))
    page = case.client.get(f"/api/tasks/{case.task['id']}/coding/reports").json()
    assert next(item for item in page["items"] if item["id"] == selected["id"])["reference"] is None
