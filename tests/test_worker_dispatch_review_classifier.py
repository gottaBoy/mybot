"""Independent C02 regression checks for provider outcome classification."""

from __future__ import annotations

import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError


HEADERS = {"X-Workbench-Request": "1"}


class ClassifiedFailureProvider:
    """A local model seam that records attempts and returns no external call."""

    def __init__(self, code: str, detail: dict | None = None):
        self.code = code
        self.detail = detail or {}
        self.requests: list[tuple[dict, list[dict], int]] = []

    async def complete(self, model, messages, max_tokens):
        self.requests.append((dict(model), list(messages), max_tokens))
        raise ProviderError(self.code, detail=self.detail)


def post(client, path, body, expected=200):
    response = client.post(path, json=body, headers=HEADERS)
    assert response.status_code == expected, response.text
    return response.json()


@pytest.fixture
def failure_case(tmp_path, request):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "alpha.md").write_text("alpha fixture source", encoding="utf-8")
    (workspace / "beta.md").write_text("beta fixture source", encoding="utf-8")
    provider = ClassifiedFailureProvider(*request.param)
    settings = Settings(tmp_path / "data", workspace, poll_interval=0.01)
    app = create_app(settings, provider)
    with TestClient(app) as client:
        project = post(client, "/api/projects", {
            "name": "C02 classifier fixture",
            "directory": ".",
            "notes": "Disposable local provider only",
        }, 201)
        models = [
            post(client, "/api/models", {
                "name": f"Classifier {key}",
                "model": f"fixture-{key}",
                "endpoint": "http://127.0.0.1:9999/v1",
            }, 201)
            for key in ("alpha", "beta")
        ]
        task = post(client, "/api/tasks", {
            "project_id": project["id"],
            "title": "C02 classifier review",
            "goal": "Verify unknown provider outcomes remain durable",
            "acceptance": "Unknown calls retain a sticky lock",
            "files": ["alpha.md", "beta.md"],
        }, 201)
        yield SimpleNamespace(
            app=app, client=client, provider=provider, models=models, task=task,
        )


def dispatch_config(case):
    return {
        "workers": [
            {
                "key": "alpha",
                "title": "Alpha",
                "objective": "Classify alpha provider outcome",
                "model_id": case.models[0]["id"],
                "files": ["alpha.md"],
            },
            {
                "key": "beta",
                "title": "Beta",
                "objective": "Classify beta provider outcome",
                "model_id": case.models[1]["id"],
                "files": ["beta.md"],
            },
        ],
        "parallel": 2,
        "max_output_tokens": 1024,
        "call_timeout_seconds": 30,
        "minutes": 2,
    }


def wait_terminal(case, run_id):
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


@pytest.mark.parametrize(
    "failure_case",
    [
        ("provider_http_502", {}),
        ("provider_http_503", {}),
        ("provider_rejected", {"http_status": 502, "requests": 1}),
    ],
    indirect=True,
)
def test_uncertain_provider_failures_keep_original_id_sticky(
    failure_case,
):
    case = failure_case
    config = dispatch_config(case)
    preview = post(
        case.client,
        f"/api/tasks/{case.task['id']}/worker-dispatches/preview",
        config,
    )
    prepared = post(
        case.client,
        f"/api/tasks/{case.task['id']}/worker-dispatches/prepare",
        {
            **config,
            "request_id": "classifier-original",
            "preview_hash": preview["candidate_hash"],
        },
    )
    applied = post(
        case.client,
        f"/api/tasks/{case.task['id']}/worker-dispatches/"
        f"{prepared['request_id']}/execute",
        {"candidate_hash": prepared["candidate_hash"], "consent": True},
    )
    result = wait_terminal(case, applied["run_id"])

    assert result["run"]["status"] == "failed"
    assert result["worker_dispatch"]["outcome_unknown"] is True
    assert len(case.provider.requests) == 2
    assert len(result["calls"]) == 2
    assert all(call["status"] == "failed" for call in result["calls"])
    assert all(call["error"] == case.provider.code for call in result["calls"])
    assert all(
        worker["outcome_unknown"] is True
        for worker in result["worker_dispatch"]["workers"]
    )

    # A new request ID cannot bypass the original unknown lock.
    blocked_preview = case.client.post(
        f"/api/tasks/{case.task['id']}/worker-dispatches/preview",
        json=config,
        headers=HEADERS,
    )
    assert blocked_preview.status_code == 200, blocked_preview.text
    blocked = case.client.post(
        f"/api/tasks/{case.task['id']}/worker-dispatches/prepare",
        json={
            **config,
            "request_id": "classifier-replacement",
            "preview_hash": blocked_preview.json()["candidate_hash"],
        },
        headers=HEADERS,
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["detail"]["code"] == (
        "worker_dispatch_prepared_or_unknown_pending"
    )

    replay = case.client.post(
        f"/api/tasks/{case.task['id']}/worker-dispatches/"
        f"{prepared['request_id']}/execute",
        json={"candidate_hash": prepared["candidate_hash"], "consent": True},
        headers=HEADERS,
    )
    assert replay.status_code == 409, replay.text
    assert replay.json()["detail"]["code"] == "worker_dispatch_outcome_unknown_get_only"
    assert len(case.provider.requests) == 2
