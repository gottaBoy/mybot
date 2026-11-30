"""Independent C02 API regressions. Model responses are owned local fixtures."""

from __future__ import annotations

import asyncio
import json
import threading
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError
from workbench.recovery import fingerprint


HEADERS = {"X-Workbench-Request": "1"}


class OwnedWorkerProvider:
    def __init__(self):
        self.requests = []
        self.fail_alpha = False
        self.alpha_error_detail = {}
        self.hold = False
        self.release = threading.Event()

    async def complete(self, model, messages, max_tokens):
        prompt = messages[-1]["content"]
        key = "alpha" if "OBJECTIVE_ALPHA" in prompt else "beta"
        self.requests.append((key, dict(model), messages, max_tokens))
        while self.hold and not self.release.is_set():
            await asyncio.sleep(0.01)
        if self.fail_alpha and key == "alpha":
            code = self.fail_alpha if isinstance(self.fail_alpha, str) else "provider_connection_error"
            raise ProviderError(code, detail=self.alpha_error_detail)
        return {
            "text": f"Owned {key} report. No external model was contacted.",
            "model": model["model"], "input_tokens": 12, "output_tokens": 9,
            "truncated": False,
        }


def post(case, path, body, expected=200):
    response = case.client.post(path, json=body, headers=HEADERS)
    assert response.status_code == expected, response.text
    return response.json()


@pytest.fixture
def make_case(tmp_path):
    cases = []

    def create(files=None):
        root = tmp_path / str(len(cases))
        workspace = root / "workspace"
        workspace.mkdir(parents=True)
        files = files or {"alpha.md": "ALPHA_PRIVATE_SOURCE", "beta.md": "BETA_PRIVATE_SOURCE"}
        for name, content in files.items():
            (workspace / name).write_text(content, encoding="utf-8")
        provider = OwnedWorkerProvider()
        settings = Settings(root / "data", workspace, poll_interval=0.01)
        app = create_app(settings, provider)
        client = TestClient(app)
        client.__enter__()
        case = SimpleNamespace(
            client=client, app=app, provider=provider, workspace=workspace,
        )
        cases.append(case)
        case.project = post(case, "/api/projects", {
            "name": "Independent C02 fixture", "directory": ".",
            "notes": "Owned disposable data only",
        }, 201)
        case.models = [
            post(case, "/api/models", {
                "name": f"Fixture {key}", "model": f"owned-{key}",
                "endpoint": "http://127.0.0.1:9999/v1",
            }, 201)
            for key in ("alpha", "beta")
        ]
        case.task = post(case, "/api/tasks", {
            "project_id": case.project["id"], "title": "Independent dispatch",
            "goal": "Verify durable, isolated worker dispatch evidence",
            "acceptance": "No duplicate requests or hidden inputs",
            "files": list(files),
        }, 201)
        case.path = f"/api/tasks/{case.task['id']}/worker-dispatches"
        return case

    yield create
    for case in reversed(cases):
        case.provider.release.set()
        case.client.__exit__(None, None, None)


def config(case, *, parallel=2, files=None):
    selected = files or [["alpha.md"], ["beta.md"]]
    return {
        "workers": [{
            "key": key, "title": key.title(), "objective": f"OBJECTIVE_{key.upper()}",
            "model_id": model["id"], "files": paths,
        } for key, model, paths in zip(("alpha", "beta"), case.models, selected)],
        "parallel": parallel, "max_output_tokens": 1024,
        "call_timeout_seconds": 30, "minutes": 2,
    }


def prepare(case, request_id="independent-worker-prepare", **options):
    candidate = config(case, **options)
    preview = post(case, case.path + "/preview", candidate)
    receipt = post(case, case.path + "/prepare", {
        **candidate, "request_id": request_id, "preview_hash": preview["candidate_hash"],
    })
    return receipt, candidate


def execute(case, receipt):
    return post(case, case.path + f"/{receipt['request_id']}/execute", {
        "candidate_hash": receipt["candidate_hash"], "consent": True,
    })


def wait_run(case, run_id):
    deadline = time.monotonic() + 8
    value = None
    while time.monotonic() < deadline:
        response = case.client.get(f"/api/runs/{run_id}")
        assert response.status_code == 200, response.text
        value = response.json()
        if value["run"]["status"] in {"succeeded", "failed", "canceled"}:
            return value
        time.sleep(0.01)
    raise AssertionError(value)


@pytest.mark.parametrize(("error_code", "detail"), [
    ("provider_connection_error", {}),
    ("provider_http_502", {}),
    ("provider_http_503", {}),
    ("pi_sdk_provider_rejected", {"http_status": 502, "requests": 1}),
])
def test_serial_unknown_keeps_authorized_sibling_and_sticky_lock(make_case, error_code, detail):
    case = make_case()
    case.provider.fail_alpha = error_code
    case.provider.alpha_error_detail = detail
    prepared, candidate = prepare(case, parallel=1)
    result = wait_run(case, execute(case, prepared)["run_id"])
    assert result["run"]["status"] == "failed"
    assert [request[0] for request in case.provider.requests] == ["alpha", "beta"]
    summary = result["worker_dispatch"]
    assert summary["outcome_unknown"] is True
    workers = {row["worker_key"]: row for row in summary["workers"]}
    assert workers["alpha"]["outcome_unknown"] is True
    assert workers["beta"]["status"] == "succeeded"
    assert workers["beta"]["artifact_id"] in {item["id"] for item in result["artifacts"]}
    response = case.client.post(case.path + "/prepare", json={
        **candidate, "request_id": "independent-worker-blocked",
        "preview_hash": prepared["candidate_hash"],
    }, headers=HEADERS)
    assert response.status_code == 409
    original = case.client.get(case.path + f"/{prepared['request_id']}").json()
    assert original["run"]["outcome_unknown"] is True
    assert len(case.provider.requests) == 2


def test_queued_cancel_is_known_and_does_not_lock_task(make_case, monkeypatch):
    case = make_case()
    monkeypatch.setattr(case.app.state.store, "claim", lambda: None)
    prepared, _ = prepare(case)
    applied = execute(case, prepared)
    post(case, f"/api/runs/{applied['run_id']}/cancel", {})
    job = case.client.get(case.path + f"/{prepared['request_id']}").json()
    assert job["run"]["status"] == "canceled"
    assert job["run"]["outcome_unknown"] is False
    assert all(row["status"] == "canceled" for row in job["workers"])
    assert all(not row["outcome_unknown"] and row["call_id"] is None for row in job["workers"])
    prepare(case, request_id="independent-worker-after-known-cancel")
    assert case.provider.requests == []


def test_live_attempts_link_actual_calls_and_keep_inputs_private(make_case):
    case = make_case()
    case.provider.hold = True
    prepared, _ = prepare(case)
    applied = execute(case, prepared)
    deadline = time.monotonic() + 5
    while len(case.provider.requests) < 2 and time.monotonic() < deadline:
        time.sleep(0.01)
    assert len(case.provider.requests) == 2
    response = case.client.get(f"/api/runs/{applied['run_id']}")
    assert response.status_code == 200, response.text
    detail = response.json()
    calls = {row["id"]: row for row in detail["calls"]}
    summary = detail["worker_dispatch"]
    assert summary["unit"] == "worker_dispatch_run"
    for row in summary["workers"]:
        assert row["status"] == "running"
        assert row["call_id"] in calls
        assert calls[row["call_id"]]["agent_id"] == row["agent_id"]
        assert calls[row["call_id"]]["model_id"] == row["model_id"]
        assert row["started_at"] is not None
    public = json.dumps(case.client.get(case.path + f"/{prepared['request_id']}").json())
    assert "ALPHA_PRIVATE_SOURCE" not in public and "BETA_PRIVATE_SOURCE" not in public
    inputs = {
        worker["key"]: worker["input_hash"]
        for worker in prepared["candidate"]["snapshot"]["workers"]
    }
    for key, _, messages, _ in case.provider.requests:
        prompt = messages[-1]["content"]
        own, other = ("ALPHA", "BETA") if key == "alpha" else ("BETA", "ALPHA")
        assert own + "_PRIVATE_SOURCE" in prompt
        assert other + "_PRIVATE_SOURCE" not in prompt
        assert "OBJECTIVE_" + other not in prompt
        assert fingerprint(messages) == inputs[key]
    case.provider.release.set()
    assert wait_run(case, applied["run_id"])["run"]["status"] == "succeeded"


def test_ten_shared_files_count_as_one_union(make_case):
    files = {f"source-{i}.md": f"Selected source {i}" for i in range(10)}
    case = make_case(files)
    prepared, _ = prepare(case, files=[list(files), list(files)])
    workers = prepared["candidate"]["snapshot"]["workers"]
    assert workers[0]["files"] == workers[1]["files"]
    assert len(workers[0]["files"]) == 10
    assert case.provider.requests == []


def test_shared_full_size_union_does_not_duplicate_private_bodies(make_case):
    files = {"alpha.md": "A" * 32768, "beta.md": "B" * 32768}
    case = make_case(files)
    prepared, _ = prepare(case, files=[list(files), list(files)])
    assert prepared["state"] == "prepared"
    assert case.provider.requests == []


def test_union_snapshot_cannot_exceed_total_byte_ceiling(make_case):
    case = make_case({f"source-{i}.md": "Initially small" for i in range(3)})
    for i in range(3):
        (case.workspace / f"source-{i}.md").write_text(str(i) * 30000, encoding="utf-8")
    response = case.client.post(case.path + "/preview", json=config(
        case, files=[["source-0.md", "source-1.md"], ["source-2.md"]],
    ), headers=HEADERS)
    assert response.status_code == 422, response.text
    assert case.provider.requests == []


def test_forged_run_model_is_rejected_before_any_provider_attempt(make_case, monkeypatch):
    case = make_case()
    store = case.app.state.store
    claim = store.claim
    monkeypatch.setattr(store, "claim", lambda: None)
    prepared, _ = prepare(case)
    applied = execute(case, prepared)
    with store.transaction() as db:
        row = db.execute("SELECT context FROM runs WHERE id=?", (applied["run_id"],)).fetchone()
        context = json.loads(row["context"])
        context["models"][case.models[0]["id"]]["key_env"] = "MYBOT_C02_FORGED_MODEL_KEY"
        db.execute("UPDATE runs SET context=? WHERE id=?", (json.dumps(context), applied["run_id"]))
    monkeypatch.setenv("MYBOT_C02_FORGED_MODEL_KEY", "owned-fixture-only")
    claimed = claim()
    if claimed is not None:
        asyncio.run(case.app.state.engine.execute(claimed))
    assert store.get("runs", applied["run_id"])["status"] == "failed"
    assert case.provider.requests == []
    assert store.list("calls", applied["run_id"]) == []
