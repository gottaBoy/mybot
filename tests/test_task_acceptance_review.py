"""Independent ADR-0044 Task acceptance API review.

The fixture uses the real FastAPI/SQLite/Engine/Worker stack.  Model responses
are deterministic local text and are never sent to a provider endpoint.  The
tests intentionally do not import or exercise a Task acceptance implementation;
they are the black-box contract for the root/backend implementation.
"""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from types import SimpleNamespace
import time

import pytest
from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError
from workbench.recovery import fingerprint


HEADERS = {"X-Workbench-Request": "1"}
REQUEST = "acceptance-review-request"
DECISION_FIELDS = {
    "id",
    "request_id",
    "task_id",
    "revision",
    "decision",
    "notes",
    "candidate_hash",
    "snapshot_hash",
    "created_at",
}
SNAPSHOT_FIELDS = {
    "schema_version",
    "unit",
    "task",
    "project",
    "run",
    "group",
    "review",
    "artifacts",
    "scope_hash",
    "ledger_hash",
    "snapshot_hash",
}
CURRENT_FIELDS = {
    "schema_version",
    "unit",
    "task_id",
    "status",
    "revision",
    "latest",
    "snapshot",
    "can_accept",
    "can_request_changes",
    "blockers",
}


class AcceptanceProvider:
    """Owned provider fixture: deterministic responses, no network access."""

    def __init__(self):
        self.requests: list[dict] = []
        self.fail = False
        self.delay = 0.005
        self.error = None
        self.question = False
        self.group_beta_question = True

    async def complete(self, model, messages, max_tokens):
        prompt = str(messages[-1].get("content", ""))
        self.requests.append({
            "model": dict(model),
            "messages": json.loads(json.dumps(messages)),
            "max_tokens": max_tokens,
            "input_hash": fingerprint(messages),
        })
        await asyncio.sleep(self.delay)
        if self.error:
            raise ProviderError(self.error)
        if self.fail:
            raise ProviderError("acceptance_fixture_provider_failure")
        if "仅返回 JSON" in prompt and '"tasks"' in prompt:
            text = json.dumps({"tasks": [{
                "title": "Review fixture",
                "objective": "Inspect only the explicitly selected fixture evidence.",
            }]})
        elif '"previous_test"' in prompt and '"writable"' in prompt:
            text = json.dumps({
                "summary": "Apply the bounded fixture correction.",
                "changes": [{
                    "path": "calculator.py",
                    "content": "def add(a, b):\n    return a + b\n",
                }],
            })
        elif '"type":"question"' in str(messages[0].get("content", "")):
            asking = (
                self.question or self.group_beta_question and "OBJECTIVE_BETA" in prompt
            ) and "A human answered the worker's exact question." not in prompt
            text = json.dumps({
                "type": "question",
                "question": "Which saved requirement controls this source?",
                "reason": "Two bounded interpretations require a human choice.",
            } if asking else {
                "type": "report",
                "report": "ACCEPTANCE_GROUP_FINAL_REPORT: exact selected evidence.",
            })
        else:
            text = "ACCEPTANCE_FINAL_REPORT: deterministic fixture evidence."
        return {
            "text": text,
            "model": model["model"],
            "input_tokens": 17,
            "output_tokens": 13,
            "truncated": False,
        }


def post(case, path, body, expected=None):
    response = case.client.post(path, json=body, headers=HEADERS)
    if expected is not None:
        assert response.status_code == expected, response.text
    return response


def get(case, path, expected=None):
    response = case.client.get(path, headers=HEADERS)
    if expected is not None:
        assert response.status_code == expected, response.text
    return response


def wait_run(case, run_id, statuses={"succeeded", "failed", "canceled"}, timeout=12):
    deadline = time.monotonic() + timeout
    value = None
    while time.monotonic() < deadline:
        value = get(case, f"/api/runs/{run_id}", 200).json()
        if value["run"]["status"] in statuses:
            return value
        time.sleep(0.01)
    raise AssertionError(f"run did not settle: {value}")


def run_body(case, context_hash, request_id):
    return {
        "coordinator_model": case.model["id"],
        "researcher_model": case.model["id"],
        "reviewer_model": case.model["id"],
        "max_calls": 3,
        "parallel": 1,
        "minutes": 2,
        "max_output_tokens": 1200,
        "consent": True,
        "request_id": request_id,
        "context_hash": context_hash,
    }


def mark_reports_accepted(case, detail):
    reports = [item for item in detail["artifacts"] if item["kind"] == "report"]
    assert reports, detail
    for report in reports:
        response = post(case, f"/api/artifacts/{report['id']}/decision", {
            "decision": "accepted",
        })
        assert response.status_code == 200, response.text
        report["decision"] = response.json()["decision"]
    return reports


def start_research(case, request_id="acceptance-source-1"):
    preview = post(case, f"/api/tasks/{case.task['id']}/preview", {}, 200).json()
    applied = post(
        case,
        f"/api/tasks/{case.task['id']}/runs",
        run_body(case, preview["context_hash"], request_id),
        201,
    ).json()
    detail = wait_run(case, applied["id"])
    return detail


def start_coding(case, request_id="acceptance-coding-1"):
    config = {
        "model_id": case.model["id"],
        "writable": ["calculator.py"],
        "tests": ["test_calculator.py"],
        "profile": "python-unittest",
        "max_rounds": 1,
        "test_timeout": 5,
        "max_output_tokens": 2048,
    }
    preview = post(case, f"/api/tasks/{case.task['id']}/coding/preview", config, 200).json()
    prepared = post(case, f"/api/tasks/{case.task['id']}/coding/prepare", {
        **config,
        "request_id": request_id,
        "preview_hash": preview["candidate_hash"],
    }, 200).json()
    applied = post(case, f"/api/tasks/{case.task['id']}/coding/{request_id}/execute", {
        "candidate_hash": prepared["candidate_hash"],
        "consent": True,
    }, 200).json()
    return wait_run(case, applied["run_id"])


@pytest.fixture
def acceptance_case(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "README.md").write_text(
        "# Acceptance fixture\nExact selected source; no paid model.\n",
        encoding="utf-8",
    )
    (workspace / "alpha.md").write_text("ALPHA_SELECTED_SOURCE", encoding="utf-8")
    (workspace / "beta.md").write_text("BETA_SELECTED_SOURCE", encoding="utf-8")
    (workspace / "calculator.py").write_text(
        "def add(a, b):\n    return a - b\n", encoding="utf-8",
    )
    (workspace / "test_calculator.py").write_text(
        "import unittest\n"
        "from calculator import add\n"
        "class Addition(unittest.TestCase):\n"
        "    def test_add(self): self.assertEqual(add(2, 3), 5)\n",
        encoding="utf-8",
    )
    provider = AcceptanceProvider()
    settings = Settings(tmp_path / "data", workspace, poll_interval=0.01)
    app = create_app(settings, provider)
    client = TestClient(app)
    client.__enter__()
    case = SimpleNamespace(
        app=app,
        client=client,
        provider=provider,
        settings=settings,
        workspace=workspace,
    )
    case.project = post(case, "/api/projects", {
        "name": "ADR-0044 owned acceptance project",
        "goal": "Verify explicit Task delivery acceptance",
        "directory": ".",
        "notes": "Temporary fixture; not a production database.",
    }, 201).json()
    case.model = post(case, "/api/models", {
        "name": "ADR-0044 owned fixture model",
        "endpoint": "http://127.0.0.1:1/owned-never-contact",
        "model": "owned-acceptance-model",
        "key_env": "",
    }, 201).json()
    case.task = post(case, "/api/tasks", {
        "project_id": case.project["id"],
        "title": "Explicit delivery acceptance Task",
        "goal": "Review exact evidence and leave a human delivery conclusion.",
        "acceptance": "The current source report and tests satisfy the saved requirement.",
        "files": ["README.md", "alpha.md", "beta.md", "calculator.py", "test_calculator.py"],
    }, 201).json()
    try:
        yield case
    finally:
        client.__exit__(None, None, None)


def acceptance_path(case):
    return f"/api/tasks/{case.task['id']}/acceptance"


def preview_path(case):
    return acceptance_path(case) + "/preview"


def decisions_path(case):
    return acceptance_path(case) + "/decisions"


def operation_path(case, request_id):
    return acceptance_path(case) + f"/operations/{request_id}"


def create_plan(case):
    definition = {"items": [
        {
            "key": "source", "title": "Source child", "goal": "Review the selected source boundary.",
            "acceptance": "Actual source reports are reviewed.",
            "files": case.task["files"], "depends_on": [],
        },
        {
            "key": "dependent", "title": "Dependent child", "goal": "Validate the reviewed source conclusion.",
            "acceptance": "Validation follows exact reviewed source reports.",
            "files": case.task["files"], "depends_on": ["source"],
        },
    ]}
    path = f"/api/tasks/{case.task['id']}/plan"
    candidate = post(case, path + "/preview", definition, 200).json()
    return post(case, path, {
        **definition, "request_id": "acceptance-owned-plan",
        "preview_hash": candidate["preview_hash"], "consent": True,
    }, 200).json()


def question_config(case):
    return {
        "title": "Acceptance source worker",
        "objective": "Review only explicitly selected acceptance evidence.",
        "model_id": case.model["id"],
        "files": ["README.md"],
        "max_output_tokens": 512,
        "call_timeout_seconds": 30,
        "minutes": 2,
    }


def prepare_question(case, request_id="acceptance-question-prepared"):
    path = f"/api/tasks/{case.task['id']}/question-runs"
    config = question_config(case)
    candidate = post(case, path + "/preview", config, 200).json()
    return post(case, path + "/prepare", {
        **config, "request_id": request_id, "preview_hash": candidate["candidate_hash"],
    }, 200).json()


def decide(case, *, decision="accepted", notes="Human reviewed this exact evidence.", request_id=REQUEST):
    candidate = post(case, preview_path(case), {
        "decision": decision, "notes": notes,
    }, 200).json()
    return post(case, decisions_path(case), {
        "request_id": request_id,
        **{key: candidate[key] for key in (
            "decision", "notes", "expected_revision", "candidate_hash",
        )},
        "consent": True,
    }, 200).json()


def test_bootstrap_advertises_task_acceptance_and_owner_only_read(acceptance_case):
    case = acceptance_case
    bootstrap = get(case, "/api/bootstrap", 200).json()
    assert bootstrap["capabilities"]["task_acceptance_v1"] is True
    assert get(case, acceptance_path(case), 200).json()["unit"] == "task_acceptance"
    case.client.cookies.set("workbench_device", "invalid-device")
    assert get(case, acceptance_path(case)).status_code in {401, 403}


def test_current_state_exact_shape_and_no_source_is_not_success(acceptance_case):
    case = acceptance_case
    response = get(case, acceptance_path(case), 200)
    value = response.json()
    assert set(value) == CURRENT_FIELDS
    assert value["status"] == "unreviewed"
    assert value["revision"] == 0
    assert value["latest"] is None
    assert value["can_accept"] is False
    assert value["can_request_changes"] is False
    assert value["blockers"] == ["task_acceptance_no_source"]
    assert set(value["snapshot"]) == SNAPSHOT_FIELDS
    assert value["snapshot"]["run"] is None
    assert value["snapshot"]["review"]["reports"] == []
    assert case.provider.requests == []


def test_preview_is_strict_and_pure_with_exact_candidate_hash(acceptance_case):
    case = acceptance_case
    response = post(case, preview_path(case), {"decision": "accepted", "notes": "Review pending."})
    assert response.status_code == 200, response.text
    candidate = response.json()
    assert set(candidate) == {
        "schema_version", "unit", "task_id", "decision", "notes",
        "expected_revision", "snapshot", "candidate_hash",
    }
    assert candidate["unit"] == "task_acceptance_candidate"
    assert candidate["expected_revision"] == 0
    assert candidate["snapshot"]["snapshot_hash"] == candidate["snapshot"]["snapshot_hash"].lower()
    assert len(candidate["candidate_hash"]) == 64
    assert case.provider.requests == []
    for body in (
        {"decision": "accepted", "notes": "x", "extra": True},
        {"decision": "bad", "notes": "x"},
        {"decision": "accepted", "notes": ""},
        {"decision": "accepted", "notes": "x", "expected_revision": 0},
    ):
        assert post(case, preview_path(case), body).status_code == 422
    assert get(case, acceptance_path(case), 200).json()["revision"] == 0


def test_report_review_does_not_accept_task_and_acceptance_adds_no_calls(acceptance_case):
    case = acceptance_case
    detail = start_research(case)
    reports = mark_reports_accepted(case, detail)
    calls_before = len(case.provider.requests)
    value = get(case, acceptance_path(case), 200).json()
    assert value["snapshot"]["review"]["state"] == "accepted"
    assert value["status"] == "unreviewed"
    assert value["latest"] is None
    assert value["can_accept"] is True
    assert value["can_request_changes"] is True
    assert {item["id"] for item in value["snapshot"]["review"]["reports"]} == {
        item["id"] for item in reports
    }
    assert len(case.provider.requests) == calls_before


def test_acceptance_write_receipt_reload_history_and_exact_replay(acceptance_case):
    case = acceptance_case
    detail = start_research(case)
    mark_reports_accepted(case, detail)
    candidate = post(case, preview_path(case), {
        "decision": "accepted",
        "notes": "Human reviewed the current goal, report and tests.",
    }, 200).json()
    request_id = "acceptance-write-0001"
    body = {
        "request_id": request_id,
        "decision": "accepted",
        "notes": candidate["notes"],
        "expected_revision": candidate["expected_revision"],
        "candidate_hash": candidate["candidate_hash"],
        "consent": True,
    }
    receipt = post(case, decisions_path(case), body, 200).json()
    assert set(receipt) == {
        "schema_version", "unit", "request_id", "task_id", "candidate_hash",
        "state", "decision", "error", "created_at",
    }
    assert receipt["state"] == "applied"
    assert receipt["error"] is None
    assert set(receipt["decision"]) == {"schema_version", "unit", *DECISION_FIELDS, "snapshot"}
    assert get(case, operation_path(case, request_id), 200).json() == receipt
    assert post(case, decisions_path(case), body, 200).json() == receipt
    current = get(case, acceptance_path(case), 200).json()
    assert current["status"] == "accepted"
    assert current["revision"] == 1
    assert current["latest"]["id"] == receipt["decision"]["id"]
    history = get(case, acceptance_path(case) + "/history?page=1", 200).json()
    assert set(history) == {
        "schema_version", "unit", "task_id", "items", "total",
        "requested_page", "page", "page_size", "total_pages", "has_more",
    }
    assert history["total"] == 1
    assert history["items"][0]["revision"] == 1
    assert get(case, acceptance_path(case) + "/history?page=1&page_size=1").status_code == 422
    assert len(case.provider.requests) == 3


def test_rework_is_separate_and_links_same_task_without_draft_or_model(acceptance_case):
    case = acceptance_case
    detail = start_research(case)
    mark_reports_accepted(case, detail)
    accepted = post(case, decisions_path(case), {
        "request_id": "acceptance-rework-0001",
        "decision": "accepted",
        "notes": "Initial human delivery decision.",
        "expected_revision": 0,
        "candidate_hash": post(case, preview_path(case), {
            "decision": "accepted", "notes": "Initial human delivery decision.",
        }, 200).json()["candidate_hash"],
        "consent": True,
    }, 200).json()
    assert accepted["state"] == "applied"
    calls_before = len(case.provider.requests)
    preview = post(case, preview_path(case), {
        "decision": "changes_requested",
        "notes": "Please revise the evidence and keep this Task.",
    }, 200).json()
    receipt = post(case, decisions_path(case), {
        "request_id": "acceptance-rework-0002",
        "decision": "changes_requested",
        "notes": preview["notes"],
        "expected_revision": 1,
        "candidate_hash": preview["candidate_hash"],
        "consent": True,
    }, 200).json()
    assert receipt["state"] == "applied"
    assert receipt["decision"]["decision"] == "changes_requested"
    assert get(case, acceptance_path(case), 200).json()["status"] == "changes_requested"
    assert len(case.provider.requests) == calls_before
    assert get(case, f"/api/tasks/{case.task['id']}/turns", 200).status_code == 200


@pytest.mark.parametrize("changed", ["task", "project", "scope"])
def test_changed_current_source_makes_prior_decision_stale(acceptance_case, changed):
    case = acceptance_case
    parent = case.task
    if changed == "scope":
        plan = create_plan(case)
        case.task = plan["result"]["plan"]["items"][0]["task"]
    detail = start_research(case)
    mark_reports_accepted(case, detail)
    candidate = post(case, preview_path(case), {
        "decision": "accepted", "notes": "Frozen current evidence.",
    }, 200).json()
    post(case, decisions_path(case), {
        "request_id": f"acceptance-stale-{changed}",
        "decision": "accepted", "notes": candidate["notes"],
        "expected_revision": 0, "candidate_hash": candidate["candidate_hash"],
        "consent": True,
    }, 200)
    with case.app.state.store.transaction() as db:
        if changed == "task":
            db.execute("UPDATE tasks SET goal=goal||' changed' WHERE id=?", (case.task["id"],))
        elif changed == "project":
            db.execute("UPDATE projects SET notes=notes||' changed' WHERE id=?", (case.project["id"],))
        else:
            db.execute(
                "UPDATE task_plans SET plan_hash=? WHERE parent_task_id=?",
                ("f" * 64, parent["id"]),
            )
    current = get(case, acceptance_path(case), 200).json()
    assert current["status"] == "stale"
    assert current["latest"]["revision"] == 1
    assert current["snapshot"]["snapshot_hash"] != current["latest"]["snapshot_hash"]


def test_candidate_changed_revision_cas_and_namespace_are_fail_closed(acceptance_case):
    case = acceptance_case
    detail = start_research(case)
    mark_reports_accepted(case, detail)
    candidate = post(case, preview_path(case), {
        "decision": "accepted", "notes": "CAS candidate.",
    }, 200).json()
    changed = {**candidate, "notes": "Changed after preview."}
    assert post(case, decisions_path(case), {
        "request_id": "acceptance-cas-0001",
        "decision": "accepted", "notes": changed["notes"],
        "expected_revision": 0, "candidate_hash": candidate["candidate_hash"],
        "consent": True,
    }, 200).json()["state"] == "rejected"
    assert post(case, decisions_path(case), {
        "request_id": "acceptance-cas-0002",
        "decision": "accepted", "notes": candidate["notes"],
        "expected_revision": 1, "candidate_hash": candidate["candidate_hash"],
        "consent": True,
    }, 200).json()["state"] == "rejected"
    conflict = post(case, decisions_path(case), {
        "request_id": "acceptance-cas-0001",
        "decision": "changes_requested", "notes": "Different identity.",
        "expected_revision": 0, "candidate_hash": candidate["candidate_hash"],
        "consent": True,
    })
    assert conflict.status_code == 409
    assert get(case, f"/api/tasks/{case.task['id']}/acceptance/operations/acceptance-cas-0001", 200).json()["state"] == "rejected"
    assert case.provider.requests


def test_concurrent_same_revision_only_one_decision_applies(acceptance_case):
    case = acceptance_case
    detail = start_research(case)
    mark_reports_accepted(case, detail)
    candidate = post(case, preview_path(case), {
        "decision": "accepted", "notes": "Concurrent CAS candidate.",
    }, 200).json()
    body = {
        "decision": "accepted", "notes": candidate["notes"],
        "expected_revision": 0, "candidate_hash": candidate["candidate_hash"],
        "consent": True,
    }
    def write(number):
        return post(case, decisions_path(case), {
            **body, "request_id": f"acceptance-concurrent-{number:02d}",
        })
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(write, (1, 2)))
    assert sorted(response.status_code for response in responses) == [200, 200]
    assert sorted(response.json()["state"] for response in responses) == ["applied", "rejected"]
    assert get(case, acceptance_path(case), 200).json()["revision"] == 1


def test_coding_acceptance_requires_actual_final_test_result(acceptance_case):
    case = acceptance_case
    detail = start_coding(case)
    results = [
        json.loads(item["content"])
        for item in detail["artifacts"]
        if item["kind"] == "test_result"
    ]
    results.sort(key=lambda item: item["round"])
    assert results and results[-1]["passed"] is True
    assert results[-1]["exit_code"] == 0
    assert results[-1]["tests_run"] > 0
    assert not results[-1].get("all_skipped", False)
    reports = mark_reports_accepted(case, detail)
    value = get(case, acceptance_path(case), 200).json()
    assert value["snapshot"]["run"]["mode"] == "coding-v1"
    assert value["can_accept"] is True
    assert all(item["decision"] == "accepted" for item in reports)


def test_strict_index_preserves_request_order_and_rejects_missing(acceptance_case):
    case = acceptance_case
    other = post(case, "/api/tasks", {
        "project_id": case.project["id"],
        "title": "Second acceptance Task",
        "goal": "A second independent task for bounded index checks.",
    }, 201).json()
    query = json.dumps([other["id"], case.task["id"]], separators=(",", ":"))
    response = get(case, f"/api/task-acceptances?task_ids={query}", 200)
    value = response.json()
    assert set(value) == {"schema_version", "unit", "task_ids", "items"}
    assert value["task_ids"] == [other["id"], case.task["id"]]
    assert [item["task_id"] for item in value["items"]] == value["task_ids"]
    assert get(case, f"/api/task-acceptances?task_ids={json.dumps([case.task['id'], case.task['id']])}").status_code == 422
    assert get(case, "/api/task-acceptances?task_ids=[]").status_code == 422
    assert get(case, "/api/task-acceptances?task_ids=" + json.dumps(["missing-task"])).status_code == 404


def test_acceptance_read_write_keeps_legacy_dependency_and_source_ledger_unchanged(acceptance_case):
    case = acceptance_case
    detail = start_research(case)
    mark_reports_accepted(case, detail)
    before = {
        "run": case.app.state.store.get("runs", detail["run"]["id"]),
        "artifacts": case.app.state.store.list("artifacts"),
        "tasks": case.app.state.store.list("tasks"),
    }
    events_before = case.app.state.store.events(detail["run"]["id"])
    calls_before = len(case.provider.requests)
    candidate = post(case, preview_path(case), {
        "decision": "changes_requested",
        "notes": "Human review requests a new source, not an automatic Run.",
    }, 200).json()
    receipt = post(case, decisions_path(case), {
        "request_id": "acceptance-legacy-boundary",
        "decision": "changes_requested",
        "notes": candidate["notes"],
        "expected_revision": 0,
        "candidate_hash": candidate["candidate_hash"],
        "consent": True,
    }, 200).json()
    assert receipt["state"] == "applied"
    after = {
        "run": case.app.state.store.get("runs", detail["run"]["id"]),
        "artifacts": case.app.state.store.list("artifacts"),
        "tasks": case.app.state.store.list("tasks"),
    }
    assert after == before
    assert len(case.provider.requests) == calls_before
    assert [
        event for event in case.app.state.store.events(detail["run"]["id"])
        if event["kind"].startswith("model.")
    ] == [event for event in events_before if event["kind"].startswith("model.")]


def test_snapshot_exact_metadata_hashes_and_private_body_exclusion(acceptance_case, monkeypatch):
    case = acceptance_case
    detail = start_research(case)
    mark_reports_accepted(case, detail)
    def deny_host_files(*_args, **_kwargs):
        raise AssertionError("Acceptance reads may not open host context files")
    monkeypatch.setattr("workbench.context.snapshot_files", deny_host_files)
    current = get(case, acceptance_path(case), 200).json()
    snapshot = current["snapshot"]
    assert set(snapshot) == SNAPSHOT_FIELDS
    assert snapshot["task"] == case.task
    assert snapshot["project"] == {key: case.project[key] for key in ("id", "name", "goal", "notes")}
    assert set(snapshot["run"]) == {
        "id", "task_id", "status", "created_at", "mode", "identity_hash",
    }
    assert set(snapshot["review"]) == {"state", "reports"}
    assert all(set(item) == {"id", "run_id", "decision", "sha256"} for item in snapshot["review"]["reports"])
    by_id = {item["id"]: item for item in detail["artifacts"]}
    for ref in snapshot["artifacts"]:
        assert set(ref) == {"id", "run_id", "agent_id", "title", "kind", "bytes", "sha256"}
        body = by_id[ref["id"]]["content"].encode()
        assert ref["bytes"] == len(body)
        assert ref["sha256"] == hashlib.sha256(body).hexdigest()
    public = json.dumps(current)
    for private in ("Exact selected source", "ALPHA_SELECTED_SOURCE", "BETA_SELECTED_SOURCE", "key_env", '"content"', '"workspace"'):
        assert private not in public
    assert snapshot["snapshot_hash"] == fingerprint({
        key: value for key, value in snapshot.items() if key != "snapshot_hash"
    })


@pytest.mark.parametrize("mutation", ["report", "review", "source", "call"])
def test_legacy_source_drift_stales_original_receipt_without_rewriting(acceptance_case, mutation):
    case = acceptance_case
    detail = start_research(case)
    reports = mark_reports_accepted(case, detail)
    receipt = decide(case)
    with case.app.state.store.transaction() as db:
        if mutation == "report":
            db.execute("UPDATE artifacts SET content=content||' later' WHERE id=?", (reports[0]["id"],))
        elif mutation == "review":
            db.execute("UPDATE artifacts SET decision='pending' WHERE id=?", (reports[0]["id"],))
        elif mutation == "source":
            context = {**detail["run"]["context"], "source_run_id": "later-source"}
            db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), detail["run"]["id"]))
        else:
            db.execute("UPDATE calls SET returned_model='later-model' WHERE id=?", (detail["calls"][0]["id"],))
    current = get(case, acceptance_path(case), 200).json()
    assert current["status"] == "stale"
    assert get(case, operation_path(case, REQUEST), 200).json() == receipt
    if mutation == "review":
        assert current["can_accept"] is False


@pytest.mark.parametrize("error,unknown", [
    ("provider_http_400", False), ("provider_http_503", True),
])
def test_known_failed_execution_allows_rework_and_unknown_blocks_it(acceptance_case, error, unknown):
    case = acceptance_case
    case.provider.error = error
    detail = start_research(case)
    assert detail["run"]["status"] == "failed"
    before = len(case.provider.requests)
    current = get(case, acceptance_path(case), 200).json()
    assert current["can_accept"] is False
    assert current["can_request_changes"] is not unknown
    assert "task_acceptance_source_failed" in current["blockers"]
    if unknown:
        assert "task_acceptance_source_unknown" in current["blockers"]
    receipt = decide(case, decision="changes_requested")
    assert receipt["state"] == ("rejected" if unknown else "applied")
    assert len(case.provider.requests) == before


@pytest.mark.parametrize("phase", ["prepared", "pending", "active"])
def test_prepared_pending_or_active_task_operation_blocks_both_verdicts(acceptance_case, phase):
    case = acceptance_case
    mark_reports_accepted(case, start_research(case))
    if phase == "pending":
        case.provider.question = True
    if phase == "active":
        case.provider.delay = 0.3
    job = prepare_question(case)
    if phase != "prepared":
        applied = post(case, f"/api/tasks/{case.task['id']}/question-runs/{job['request_id']}/execute", {
            "candidate_hash": job["candidate_hash"], "consent": True,
        }, 200).json()
        wait_run(case, applied["run_id"], {"running"} if phase == "active" else {"succeeded"})
    current = get(case, acceptance_path(case), 200).json()
    assert current["can_accept"] is False
    assert current["can_request_changes"] is False
    assert "task_acceptance_operation_pending" in current["blockers"]


def test_schema4_snapshot_binds_both_real_cross_run_reports(acceptance_case):
    case = acceptance_case
    path = f"/api/tasks/{case.task['id']}/question-dispatches"
    config = {
        "workers": [{
            "key": key,
            "title": key.title(),
            "objective": f"OBJECTIVE_{key.upper()}: selected evidence only.",
            "model_id": case.model["id"],
            "files": [f"{key}.md"],
        } for key in ("alpha", "beta")],
        "parallel": 2,
        "max_output_tokens": 512,
        "call_timeout_seconds": 30,
        "minutes": 2,
    }
    candidate = post(case, path + "/preview", config, 200).json()
    prepared = post(case, path + "/prepare", {
        **config, "request_id": "acceptance-group-initial",
        "preview_hash": candidate["candidate_hash"],
    }, 200).json()
    first = wait_run(case, post(case, path + f"/{prepared['request_id']}/execute", {
        "candidate_hash": prepared["candidate_hash"], "consent": True,
    }, 200).json()["run_id"])
    group_path = f"/api/tasks/{case.task['id']}/question-dispatch-groups/{prepared['request_id']}"
    group = get(case, group_path, 200).json()
    question = group["workers"][1]["question"]
    assert question["state"] == "pending"
    current = get(case, acceptance_path(case), 200).json()
    assert not current["can_accept"] and not current["can_request_changes"]
    answer_path = f"/api/tasks/{case.task['id']}/dispatch-questions/{question['id']}"
    answer = {
        "answer": "Prioritize the exact saved requirement.",
        "max_output_tokens": 512, "call_timeout_seconds": 30, "minutes": 2,
    }
    preview = post(case, answer_path + "/preview-answer", answer, 200).json()
    reply = post(case, answer_path + "/prepare-answer", {
        **answer, "request_id": "acceptance-group-answer",
        "preview_hash": preview["candidate_hash"],
    }, 200).json()
    final = wait_run(case, post(case, path + f"/{reply['request_id']}/execute", {
        "candidate_hash": reply["candidate_hash"], "consent": True,
    }, 200).json()["run_id"])
    mark_reports_accepted(case, final)
    current = get(case, acceptance_path(case), 200).json()
    assert current["can_accept"] is False, "Accepting only the newest answer report is insufficient"
    mark_reports_accepted(case, first)
    current = get(case, acceptance_path(case), 200).json()
    assert current["can_accept"] is True
    assert current["snapshot"]["run"]["id"] == final["run"]["id"]
    assert current["snapshot"]["group"]["initial_run_id"] == first["run"]["id"]
    assert {item["run_id"] for item in current["snapshot"]["review"]["reports"]} == {
        first["run"]["id"], final["run"]["id"],
    }
    assert len(case.provider.requests) == 3


def test_task_verdict_does_not_rewrite_legacy_dependency_gate(acceptance_case):
    case = acceptance_case
    plan = create_plan(case)
    source, dependent = [item["task"] for item in plan["result"]["plan"]["items"]]
    case.task = source
    mark_reports_accepted(case, start_research(case))
    from workbench.task_plans import dependency_state, reviewed_run
    with case.app.state.store.transaction() as db:
        before = dependency_state(db, dependent["id"])
        reviewed_before = reviewed_run(db, source["id"])
    assert before["ready"] is True
    assert reviewed_before["state"] == "accepted"
    receipt = decide(case, decision="changes_requested")
    assert receipt["state"] == "applied"
    with case.app.state.store.transaction() as db:
        assert dependency_state(db, dependent["id"]) == before
        assert reviewed_run(db, source["id"]) == reviewed_before


def test_real_plan_revision_retires_old_execution_but_preserves_decision_history(acceptance_case):
    case = acceptance_case
    parent = case.task
    plan = create_plan(case)
    case.task = plan["result"]["plan"]["items"][0]["task"]
    mark_reports_accepted(case, start_research(case))
    original = decide(case)
    path = f"/api/tasks/{parent['id']}/plan"
    current = get(case, path, 200).json()["plan"]
    items = json.loads(json.dumps(current["definition"]["items"]))
    items[0]["acceptance"] += " Require a fresh reviewed source."
    body = {
        "expected_version": current["version"],
        "expected_plan_hash": current["plan_hash"],
        "items": items,
    }
    candidate = post(case, path + "/revisions/preview", body, 200).json()
    post(case, path + "/revisions", {
        **body, "request_id": "acceptance-real-plan-revision",
        "preview_hash": candidate["preview_hash"], "consent": True,
    }, 200)
    current = get(case, acceptance_path(case), 200).json()
    assert current["status"] == "stale"
    assert "task_acceptance_retired" in current["blockers"]
    assert not current["can_accept"] and not current["can_request_changes"]
    assert get(case, operation_path(case, REQUEST), 200).json() == original


def test_acceptance_request_namespace_blocks_legacy_message_reuse(acceptance_case):
    case = acceptance_case
    rejected = decide(case)
    assert rejected["state"] == "rejected"
    assert post(case, f"/api/tasks/{case.task['id']}/turns", {
        "request_id": REQUEST, "content": "A different immutable request.",
    }).status_code == 409
    assert post(case, "/api/devices/pairings", {
        "request_id": REQUEST, "task_id": case.task["id"], "label": "Owned fixture device",
        "pair_secret": "A" * 43, "consent": True,
    }).status_code == 409
    assert get(case, operation_path(case, REQUEST), 200).json() == rejected


@pytest.mark.parametrize("patch", [
    {"request_id": "short"},
    {"request_id": "request/unsafe"},
    {"decision": "complete"},
    {"notes": " "},
    {"notes": "a" * 4001},
    {"expected_revision": True},
    {"expected_revision": "0"},
    {"consent": "true"},
    {"consent": False},
    {"extra": True},
])
def test_write_schema_rejects_malformed_inputs_before_persistence(acceptance_case, patch):
    case = acceptance_case
    candidate = post(case, preview_path(case), {
        "decision": "accepted", "notes": "Exact candidate input.",
    }, 200).json()
    response = post(case, decisions_path(case), {
        "request_id": "acceptance-strict-input",
        "decision": "accepted", "notes": candidate["notes"],
        "expected_revision": 0, "candidate_hash": candidate["candidate_hash"],
        "consent": True, **patch,
    })
    assert response.status_code == 422, response.text
    assert get(case, acceptance_path(case), 200).json()["revision"] == 0
    assert case.provider.requests == []


@pytest.mark.parametrize("query", [
    "?extra=1", "/history?page=0", "/history?page=01", "/history?page=1.0",
    "/history?page=1&page=2", "/history?page=9007199254740992",
])
def test_query_schema_is_strict_and_read_errors_do_not_become_empty(acceptance_case, query):
    case = acceptance_case
    assert get(case, acceptance_path(case) + query).status_code == 422
    assert get(case, "/api/tasks/missing-task/acceptance").status_code == 404
    response = get(case, operation_path(case, "not-an-operation"))
    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "task_acceptance_operation_unavailable"


def test_known_rejection_is_exact_receipt_and_unknown_missing_id_does_not_create_record(acceptance_case):
    case = acceptance_case
    rejected = decide(case, request_id="acceptance-no-source-rejected")
    assert rejected["state"] == "rejected"
    assert rejected["error"] == "task_acceptance_no_source"
    assert rejected["decision"] is None
    assert get(case, operation_path(case, rejected["request_id"]), 200).json() == rejected
    assert get(case, operation_path(case, "acceptance-response-unknown")).status_code == 404
    assert get(case, acceptance_path(case), 200).json()["revision"] == 0


@pytest.mark.parametrize("field,value", [
    ("passed", False), ("exit_code", 1), ("tests_run", 0),
    ("profile", "node-test"), ("round", 0), ("receipt", None),
])
def test_coding_final_test_corruption_cannot_be_accepted_prose(acceptance_case, field, value):
    case = acceptance_case
    detail = start_coding(case)
    mark_reports_accepted(case, detail)
    tests = [item for item in detail["artifacts"] if item["kind"] == "test_result"]
    final = max(tests, key=lambda item: json.loads(item["content"])["round"])
    content = json.loads(final["content"])
    content[field] = value
    with case.app.state.store.transaction() as db:
        db.execute("UPDATE artifacts SET content=? WHERE id=?", (json.dumps(content), final["id"]))
    response = get(case, acceptance_path(case))
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "task_acceptance_evidence_unavailable"
