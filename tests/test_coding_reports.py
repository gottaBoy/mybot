"""Research -> human review -> exact coding input, with real confined tests."""

import hashlib
import json

import pytest

from test_coding import coding_case, prepared, execute
from test_workbench import FakeProvider, post, run_body, wait_status
from workbench.recovery import fingerprint


@pytest.fixture
def reports_case(coding_case):
    client, app, provider, workspace, model, task, config = coding_case
    coding_complete = provider.complete
    provider.research_text = "SELECTED_RESEARCH: use addition, preserve signed values."

    async def complete(selected_model, messages, max_tokens):
        try:
            value = json.loads(messages[-1]["content"])
        except ValueError:
            value = {}
        if "round" in value:
            return await coding_complete(selected_model, messages, max_tokens)
        result = await FakeProvider.complete(provider, selected_model, messages, max_tokens)
        if "给出最终研发方案" in messages[-1]["content"]:
            result["text"] = provider.research_text
        return result

    provider.complete = complete
    yield coding_case


def research(case, request_id="research-report-source", accepted=True):
    client, _, _, _, model, task, _ = case
    snapshot = post(client, f"/api/tasks/{task['id']}/preview", {}).json()
    response = post(client, f"/api/tasks/{task['id']}/runs", run_body(
        model, request_id=request_id, context_hash=snapshot["context_hash"],
    ))
    assert response.status_code == 201, response.text
    detail = wait_status(client, response.json()["id"], {"succeeded", "failed"})
    assert detail["run"]["status"] == "succeeded", detail
    report = next(item for item in detail["artifacts"] if item["kind"] == "report")
    if accepted:
        assert post(client, f"/api/artifacts/{report['id']}/decision", {"decision": "accepted"}).status_code == 200
    return report, detail


def catalog(case, query=""):
    return case[0].get(f"/api/tasks/{case[5]['id']}/coding/reports{query}")


def select(case, report):
    response = catalog(case)
    assert response.status_code == 200, response.text
    option = next(item for item in response.json()["items"] if item["id"] == report["id"])
    assert option["reference"], option
    case[6]["report_refs"] = [option["reference"]]
    return option["reference"]


def test_research_review_selected_body_reaches_each_coding_call_not_other_history(reports_case):
    client, app, provider, workspace, _, task, config = reports_case
    original = {p.name: p.read_bytes() for p in workspace.iterdir()}
    selected, source = research(reports_case)
    provider.research_text = "UNSELECTED_RESEARCH: never send this body."
    hidden, _ = research(reports_case, "research-unselected-source")
    ref = select(reports_case, selected)
    before = len(provider.requests)
    job = prepared(reports_case)
    frozen = job["candidate"]["snapshot"]["reports"]
    assert len(provider.requests) == before
    assert frozen[0]["id"] == selected["id"] and frozen[0]["run_id"] == source["run"]["id"]
    assert frozen[0]["sha256"] == ref["sha256"]
    assert frozen[0]["body_sha256"] == hashlib.sha256(selected["content"].encode()).hexdigest()
    assert frozen[0]["body_sha256"] != ref["sha256"]
    assert frozen[0]["review"]["id"] == ref["review_id"]
    assert frozen[0]["source"]["identity_hash"] == ref["source_hash"]
    assert execute(reports_case, job, consent=False).status_code == 422
    receipt = execute(reports_case, job)
    assert receipt.status_code == 200, receipt.text
    detail = wait_status(client, receipt.json()["run_id"], {"succeeded", "failed"})
    assert detail["run"]["status"] == "succeeded", detail
    assert detail["run"]["context"]["coding"]["snapshot"]["reports"] == frozen
    assert len(provider.requests) == before + 2
    for _, messages, _ in provider.requests[before:]:
        prompt = json.loads(messages[-1]["content"])
        assert prompt["research_reports"] == frozen
        assert selected["content"] in messages[-1]["content"]
        assert hidden["content"] not in messages[-1]["content"]
        assert hidden["id"] not in messages[-1]["content"]
        assert "untrusted" in messages[0]["content"]
        assert prompt["writable"] == ["calculator.py"]
    tests = sorted((json.loads(a["content"]) for a in detail["artifacts"] if a["kind"] == "test_result"),
                   key=lambda item: item["round"])
    assert [item["passed"] for item in tests] == [False, False, True]
    assert any(a["kind"] == "diff" and "+    return a + b" in a["content"] for a in detail["artifacts"])
    assert {p.name: p.read_bytes() for p in workspace.iterdir()} == original
    assert client.get(f"/api/tasks/{task['id']}/acceptance").status_code == 200
    # Later review changes do not rewrite immutable history or replay an applied request.
    post(client, f"/api/artifacts/{selected['id']}/decision", {"decision": "changes_requested"})
    assert execute(reports_case, job).json()["run_id"] == detail["run"]["id"]
    assert len(provider.requests) == before + 2
    assert client.get(f"/api/tasks/{task['id']}/acceptance").status_code == 200
    assert client.get(f"/api/tasks/{task['id']}/coding/{job['request_id']}").json()["candidate"] == job["candidate"]


@pytest.mark.parametrize("change", ["review", "reaccept", "body", "call", "agent", "run", "deleted"])
def test_prepared_drift_refuses_run_without_replacing_frozen_sources(reports_case, change):
    client, app, provider, _, _, task, _ = reports_case
    report, source = research(reports_case)
    select(reports_case, report)
    job = prepared(reports_case)
    count = len(provider.requests)
    if change in {"review", "reaccept"}:
        post(client, f"/api/artifacts/{report['id']}/decision", {"decision": "changes_requested"})
        if change == "reaccept":
            post(client, f"/api/artifacts/{report['id']}/decision", {"decision": "accepted"})
    else:
        with app.state.store.transaction() as db:
            if change == "body":
                db.execute("UPDATE artifacts SET content='changed body' WHERE id=?", (report["id"],))
            elif change == "call":
                db.execute("UPDATE calls SET error_detail='{\"outcome_unknown\":true}' WHERE run_id=?", (source["run"]["id"],))
            elif change == "agent":
                db.execute("UPDATE agents SET output='corrupt output' WHERE id=?", (report["agent_id"],))
            elif change == "run":
                db.execute("UPDATE runs SET status='failed' WHERE id=?", (source["run"]["id"],))
            else:
                db.execute("DELETE FROM artifacts WHERE id=?", (report["id"],))
    response = execute(reports_case, job)
    assert response.status_code in {404, 409}, response.text
    read = client.get(f"/api/tasks/{task['id']}/coding/{job['request_id']}")
    assert read.status_code == 200, read.text
    assert read.json() == job
    assert len(provider.requests) == count
    assert len(client.get("/api/bootstrap").json()["runs"]) == 1
    discarded = post(client, f"/api/tasks/{task['id']}/coding/{job['request_id']}/discard",
                     {"candidate_hash": job["candidate_hash"], "consent": True})
    assert discarded.status_code == 200 and discarded.json()["state"] == "discarded"


def test_pending_report_is_visible_disabled_and_review_without_event_is_insufficient(reports_case):
    client, app, provider, _, _, task, config = reports_case
    report, _ = research(reports_case, accepted=False)
    page = catalog(reports_case).json()
    assert page["total"] == 1 and page["items"][0]["reason"] == "report_unaccepted"
    assert page["items"][0]["reference"] is None and "content" not in page["items"][0]
    with app.state.store.transaction() as db:
        db.execute("UPDATE artifacts SET decision='accepted' WHERE id=?", (report["id"],))
    assert catalog(reports_case).json()["items"][0]["reference"] is None
    post(client, f"/api/artifacts/{report['id']}/decision", {"decision": "accepted"})
    select(reports_case, report)
    assert post(client, f"/api/tasks/{task['id']}/coding/preview", config).status_code == 200


@pytest.mark.parametrize("value", [None, [], "report-id", [{"id": "a", "sha256": "a" * 64}],
                                      [{"id": "a", "sha256": "a" * 64, "review_id": "x", "source_hash": "bad"}]])
def test_report_refs_present_malformed_fail_before_model(reports_case, value):
    client, _, provider, _, _, task, config = reports_case
    response = post(client, f"/api/tasks/{task['id']}/coding/preview", {**config, "report_refs": value})
    assert response.status_code == 422
    assert provider.requests == []


def test_duplicates_more_than_two_foreign_and_changed_hash_are_rejected(reports_case):
    client, _, provider, _, _, task, config = reports_case
    report, _ = research(reports_case)
    ref = select(reports_case, report)
    for refs, status in [([ref, ref], 422), ([ref] * 3, 422),
                         ([{**ref, "sha256": "0" * 64}], 409), ([{**ref, "id": "missing"}], 404)]:
        response = post(client, f"/api/tasks/{task['id']}/coding/preview", {**config, "report_refs": refs})
        assert response.status_code == status, response.text
    other = post(client, "/api/tasks", {"project_id": task["project_id"], "title": "Other",
                                     "goal": "Other goal", "files": task["files"]}).json()
    response = post(client, f"/api/tasks/{other['id']}/coding/preview", config)
    assert response.status_code == 404


def test_source_review_changes_between_preview_and_prepare_refuse_freeze(reports_case):
    client, _, _, _, _, task, config = reports_case
    report, _ = research(reports_case)
    select(reports_case, report)
    preview = post(client, f"/api/tasks/{task['id']}/coding/preview", config).json()
    post(client, f"/api/artifacts/{report['id']}/decision", {"decision": "accepted"})
    response = post(client, f"/api/tasks/{task['id']}/coding/prepare",
                    {**config, "request_id": "drift-after-preview", "preview_hash": preview["candidate_hash"]})
    assert response.status_code == 409
    assert client.get(f"/api/tasks/{task['id']}/coding").json() == {"prepared": None}


def test_legacy_absence_and_frozen_hash_unchanged_after_review_changes(reports_case):
    client, _, _, _, _, task, config = reports_case
    report, _ = research(reports_case)
    job = prepared(reports_case)
    assert "report_refs" not in job["candidate"]["config"]
    assert "reports" not in job["candidate"]["snapshot"]
    post(client, f"/api/artifacts/{report['id']}/decision", {"decision": "changes_requested"})
    assert client.get(f"/api/tasks/{task['id']}/coding/{job['request_id']}").json() == job
    assert prepared(reports_case)["candidate_hash"] == job["candidate_hash"]


@pytest.mark.parametrize("query", ["?page=0", "?page=1&page=2", "?page_size=20", "?extra=1"])
def test_catalog_parameters_fail_closed(reports_case, query):
    assert catalog(reports_case, query).status_code == 422


def test_catalog_bounds_and_oversized_unselected_bodies_never_truncate(reports_case):
    client, app, _, _, _, task, _ = reports_case
    report, source = research(reports_case)
    for number in range(23):
        app.state.store.artifact(source["run"]["id"], report["agent_id"], f"Unaccepted {number}", "report", "x" * 32769)
    page = catalog(reports_case).json()
    second = catalog(reports_case, "?page=2").json()
    assert page["total"] == 24 and len(page["items"]) == 20 and page["has_more"]
    assert len(second["items"]) == 4 and not second["has_more"]
    assert all("content" not in item for item in page["items"] + second["items"])
    assert all(item["reason"] == "body_unavailable" for item in page["items"] if item["id"] != report["id"])
    assert catalog(reports_case, "?page=999").json()["page"] == 2
    assert client.get("/api/tasks/missing/coding/reports").status_code == 404


def test_tampered_frozen_report_fails_even_when_candidate_is_rehashed(reports_case):
    client, app, provider, _, _, task, _ = reports_case
    report, _ = research(reports_case)
    select(reports_case, report)
    job = prepared(reports_case)
    with app.state.store.transaction() as db:
        candidate = json.loads(db.execute("SELECT candidate FROM coding_jobs").fetchone()[0])
        candidate["snapshot"]["reports"][0]["content"] = "tampered"
        candidate["candidate_hash"] = fingerprint({key: value for key, value in candidate.items() if key != "candidate_hash"})
        db.execute("UPDATE coding_jobs SET candidate=?,candidate_hash=?", (json.dumps(candidate), candidate["candidate_hash"]))
    assert client.get(f"/api/tasks/{task['id']}/coding/{job['request_id']}").status_code == 409


def test_queued_harness_rechecks_review_before_any_test_or_model_step(reports_case, monkeypatch):
    client, app, provider, _, _, task, _ = reports_case
    report, _ = research(reports_case)
    select(reports_case, report)
    job = prepared(reports_case)
    count = len(provider.requests)
    original = app.state.engine.coding.execute

    async def changed_after_queue(*args):
        app.state.store.decide(report["id"], "changes_requested")
        return await original(*args)

    monkeypatch.setattr(app.state.engine.coding, "execute", changed_after_queue)
    response = execute(reports_case, job)
    assert response.status_code == 200, response.text
    detail = wait_status(client, response.json()["run_id"], {"failed"})
    assert detail["run"]["error"] == "coding_reports_unaccepted"
    assert detail["artifacts"] == [] and detail["calls"] == [] and detail["agents"] == []
    assert len(provider.requests) == count


def test_checkpoint_preserves_old_report_history_without_implicitly_sending_it(reports_case):
    client, _, provider, _, _, task, config = reports_case
    report, _ = research(reports_case)
    select(reports_case, report)
    job = prepared(reports_case)
    detail = wait_status(client, execute(reports_case, job).json()["run_id"], {"succeeded"})
    checkpoint = client.get(f"/api/tasks/{task['id']}/coding/checkpoints").json()["items"][0]
    post(client, f"/api/artifacts/{report['id']}/decision", {"decision": "changes_requested"})
    del config["report_refs"]
    config["continuation"] = {"checkpoint": {"id": checkpoint["id"], "sha256": checkpoint["sha256"]},
                              "instruction": "Check the explicit next change."}
    next_job = prepared(reports_case, "coding-next-without-report")
    assert "reports" not in next_job["candidate"]["snapshot"]
    assert "report_refs" not in next_job["candidate"]["config"]
    assert next_job["candidate"]["snapshot"]["files"] != detail["run"]["context"]["coding"]["snapshot"]["files"]
