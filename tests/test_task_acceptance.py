"""ADR-0044 acceptance through owned HTTP, SQLite and actual Engine execution."""

from concurrent.futures import ThreadPoolExecutor
import json

import pytest

from test_worker_questions_independent import make_question_case, post, get, REPORT, QUESTION
from test_question_dispatch import configure, initial, answer, execute, wait
from test_coding import coding_case, prepared as coding_prepared, execute as coding_execute
from test_workbench import wait_status
from workbench.recovery import fingerprint
from workbench.task_acceptance import AcceptanceWrite


def acceptance(case):
    return f"/api/tasks/{case.task['id']}/acceptance"


def finished(case, reviewed=True):
    configure(case)
    job, detail, group = initial(case)
    if reviewed:
        for worker in group["workers"]:
            if worker["report"]:
                post(case, f"/api/artifacts/{worker['report']['artifact_id']}/decision", {"decision": "accepted"})
    return job, detail, group


def preview(case, decision="accepted", notes="Human checked the actual saved goal and evidence."):
    return post(case, acceptance(case) + "/preview", {"decision": decision, "notes": notes})


def write_body(candidate, request_id="acceptance-request-first"):
    return {key: candidate[key] for key in ("decision", "notes", "expected_revision", "candidate_hash")} | {
        "request_id": request_id, "consent": True,
    }


def decide(case, candidate=None, request_id="acceptance-request-first"):
    return post(case, acceptance(case) + "/decisions", write_body(candidate or preview(case), request_id))


def test_reports_and_execution_do_not_accept_task_and_writes_have_no_calls(make_question_case):
    case = make_question_case((REPORT, REPORT))
    _, detail, _ = finished(case)
    before = len(case.provider.requests)
    current = get(case, acceptance(case))
    assert current["status"] == "unreviewed" and current["revision"] == 0 and current["latest"] is None
    assert current["can_accept"] and current["can_request_changes"] and current["blockers"] == []
    assert current["snapshot"]["review"]["state"] == "accepted"
    assert len(current["snapshot"]["review"]["reports"]) == 2
    candidate = preview(case)
    assert fingerprint({k: v for k, v in candidate.items() if k != "candidate_hash"}) == candidate["candidate_hash"]
    receipt = decide(case, candidate)
    assert receipt["state"] == "applied" and receipt["error"] is None
    decision = receipt["decision"]
    assert decision["revision"] == 1 and decision["snapshot"] == current["snapshot"]
    assert get(case, acceptance(case))["status"] == "accepted"
    assert decide(case, candidate) == receipt
    assert get(case, acceptance(case) + "/operations/" + receipt["request_id"]) == receipt
    history = get(case, acceptance(case) + "/history")
    assert history["total"] == 1 and "snapshot" not in history["items"][0]
    assert case.app.state.store.get("runs", detail["run"]["id"])["status"] == "succeeded"
    assert len(case.provider.requests) == before == 2


def test_rework_is_separate_and_revision_cas_replay_rejections(make_question_case):
    case = make_question_case((REPORT, REPORT))
    finished(case, reviewed=False)
    assert not get(case, acceptance(case))["can_accept"]
    assert get(case, acceptance(case))["can_request_changes"]
    blocked = decide(case)
    assert blocked["state"] == "rejected" and blocked["decision"] is None
    assert blocked["error"] == "task_acceptance_reports_unaccepted"
    candidate = preview(case, "changes_requested", "Needs another pass on the saved requirement.")
    applied = decide(case, candidate, "rework-request-first")
    assert applied["state"] == "applied"
    stale = decide(case, candidate, "rework-request-second")
    assert stale["state"] == "rejected" and stale["error"] == "task_acceptance_revision_conflict"
    assert decide(case, candidate, "rework-request-second") == stale
    changed = write_body(candidate, "rework-request-first") | {"notes": "Different notes"}
    post(case, acceptance(case) + "/decisions", changed, 409)
    assert get(case, acceptance(case))["status"] == "changes_requested"
    assert get(case, acceptance(case) + "/history")["total"] == 1


@pytest.mark.parametrize("mutation", ["task", "project", "report", "review", "call"])
def test_current_snapshot_drift_is_stale_and_original_receipt_frozen(make_question_case, mutation):
    case = make_question_case((REPORT, REPORT))
    finished(case)
    original = decide(case)
    decision = original["decision"]
    with case.app.state.store.transaction() as db:
        if mutation == "task":
            db.execute("UPDATE tasks SET acceptance='Changed exact requirement' WHERE id=?", (case.task["id"],))
        elif mutation == "project":
            db.execute("UPDATE projects SET notes='Changed project notes' WHERE id=?", (case.task["project_id"],))
        elif mutation == "review":
            db.execute("UPDATE artifacts SET decision='pending' WHERE id=?", (decision["snapshot"]["review"]["reports"][0]["id"],))
        elif mutation == "call":
            db.execute("UPDATE calls SET returned_model='changed-model' WHERE run_id=?", (decision["snapshot"]["run"]["id"],))
        else:
            # Schema4 stores immutable report hashes, so changing a body is corruption.
            db.execute("UPDATE artifacts SET content='Damaged stored report' WHERE id=?", (decision["snapshot"]["review"]["reports"][0]["id"],))
    response = case.client.get(acceptance(case))
    if mutation == "report":
        assert response.status_code == 409, response.text
    else:
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "stale"
    assert get(case, acceptance(case) + "/operations/" + original["request_id"]) == original


def test_schema4_cross_run_reports_are_both_bound(make_question_case):
    case = configure(make_question_case((REPORT, QUESTION, REPORT)))
    job, first, group = initial(case)
    pending = get(case, acceptance(case))
    assert not pending["can_accept"] and not pending["can_request_changes"]
    prepared = answer(case, group["workers"][1]["question"], "acceptance-group-answer")
    final = wait(case, execute(case, prepared)["run_id"])
    group = get(case, case.groups + "/" + job["request_id"])
    for worker in group["workers"]:
        post(case, f"/api/artifacts/{worker['report']['artifact_id']}/decision", {"decision": "accepted"})
    current = get(case, acceptance(case))
    assert current["can_accept"]
    assert current["snapshot"]["run"]["id"] == final["run"]["id"]
    assert current["snapshot"]["group"]["initial_run_id"] == first["run"]["id"]
    assert {item["run_id"] for item in current["snapshot"]["review"]["reports"]} == {first["run"]["id"], final["run"]["id"]}
    assert decide(case)["state"] == "applied"


def test_competing_same_revision_decisions_apply_once(make_question_case):
    case = make_question_case((REPORT, REPORT))
    finished(case)
    candidate = preview(case)
    service = case.app.state.task_acceptance
    def save(number):
        return service.write(case.task["id"], AcceptanceWrite.model_validate(write_body(candidate, f"concurrent-acceptance-{number}")))
    with ThreadPoolExecutor(max_workers=2) as pool:
        receipts = list(pool.map(save, (1, 2)))
    assert sorted(item["state"] for item in receipts) == ["applied", "rejected"]
    assert next(item for item in receipts if item["state"] == "rejected")["error"] == "task_acceptance_revision_conflict"
    assert get(case, acceptance(case) + "/history")["total"] == 1


def test_real_coding_failed_repair_pass_uses_final_validator(coding_case):
    client, app, provider, workspace, model, task, config = coding_case
    before = {path.name: path.read_bytes() for path in workspace.iterdir()}
    job = coding_prepared(coding_case)
    response = coding_execute(coding_case, job)
    detail = wait_status(client, response.json()["run_id"], {"failed", "succeeded"})
    assert detail["run"]["status"] == "succeeded"
    for artifact in detail["artifacts"]:
        if artifact["kind"] == "report":
            assert client.post(f"/api/artifacts/{artifact['id']}/decision", json={"decision": "accepted"},
                               headers={"X-Workbench-Request": "1"}).status_code == 200
    path = f"/api/tasks/{task['id']}/acceptance"
    current = client.get(path)
    assert current.status_code == 200, current.text
    assert current.json()["can_accept"]
    assert len(provider.requests) == 2
    assert {path.name: path.read_bytes() for path in workspace.iterdir()} == before
    last_test = max((artifact for artifact in detail["artifacts"] if artifact["kind"] == "test_result"),
                    key=lambda artifact: json.loads(artifact["content"])["round"])
    with app.state.store.transaction() as db:
        value = json.loads(last_test["content"])
        value["tests_run"] = 0
        db.execute("UPDATE artifacts SET content=? WHERE id=?", (json.dumps(value), last_test["id"]))
    assert client.get(path).status_code == 409


def test_real_coding_failure_allows_human_rework_without_a_report(coding_case):
    client, app, provider, workspace, model, task, config = coding_case
    config["max_rounds"] = 1
    job = coding_prepared(coding_case)
    detail = wait_status(client, coding_execute(coding_case, job).json()["run_id"], {"failed", "succeeded"})
    assert detail["run"]["status"] == "failed"
    assert not any(item["kind"] == "report" for item in detail["artifacts"])
    path = f"/api/tasks/{task['id']}/acceptance"
    current = client.get(path)
    assert current.status_code == 200, current.text
    assert current.json()["can_request_changes"] and not current.json()["can_accept"]
    assert "task_acceptance_tests_failed" in current.json()["blockers"]
    candidate = client.post(path + "/preview", json={"decision": "changes_requested", "notes": "Actual final tests still fail."},
                            headers={"X-Workbench-Request": "1"}).json()
    receipt = client.post(path + "/decisions", json=write_body(candidate),
                          headers={"X-Workbench-Request": "1"})
    assert receipt.status_code == 200 and receipt.json()["state"] == "applied", receipt.text
    assert len(provider.requests) == 1


def test_coding_missing_and_inconsistent_final_profile_round_receipt_are_not_prose_evidence(coding_case):
    client, app, provider, workspace, model, task, config = coding_case
    job = coding_prepared(coding_case)
    detail = wait_status(client, coding_execute(coding_case, job).json()["run_id"], {"failed", "succeeded"})
    assert detail["run"]["status"] == "succeeded"
    final = max((item for item in detail["artifacts"] if item["kind"] == "test_result"),
                key=lambda item: json.loads(item["content"])["round"])
    for item in detail["artifacts"]:
        if item["kind"] == "report":
            app.state.store.decide(item["id"], "accepted")
    path = f"/api/tasks/{task['id']}/acceptance"
    original = json.loads(final["content"])
    for patch in ({"profile": "node-test"}, {"round": 0}, {"test_files": ["wrong.py"]},
                  {"passed": False}, {"receipt": None}, {"exit_code": 1}, {"tests_run": True}):
        with app.state.store.transaction() as db:
            db.execute("UPDATE artifacts SET content=? WHERE id=?", (json.dumps(original | patch), final["id"]))
        assert client.get(path).status_code == 409, patch
    with app.state.store.transaction() as db:
        db.execute("UPDATE artifacts SET content=? WHERE id=?", (final["content"], final["id"]))
        db.execute("DELETE FROM artifacts WHERE id=?", (final["id"],))
    current = client.get(path)
    assert current.status_code == 200, current.text
    assert not current.json()["can_accept"] and current.json()["can_request_changes"]
    assert "task_acceptance_tests_unavailable" in current.json()["blockers"]
    assert len(provider.requests) == 2
