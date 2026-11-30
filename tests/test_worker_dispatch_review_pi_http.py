"""Independent C02 Pi text-port regression through a real loopback HTTP server."""

from __future__ import annotations

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings
from workbench.pi_provider import pi_sdk_available
from workbench.provider import ProviderRouter


HEADERS = {"X-Workbench-Request": "1"}


@contextmanager
def owned_http_fixture():
    """Serve Pi's 503 JSON rejection and Chat's 200 JSON response locally."""
    calls: list[dict] = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            model = body.get("model", "")
            calls.append({"model": model, "path": self.path, "status": None})
            item = calls[-1]
            if model.startswith("pi-"):
                item["status"] = 503
                self.send_response(503)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":{"message":"PRIVATE_FIXTURE_ERROR"}}')
                return
            item["status"] = 200
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({
                "choices": [{
                    "message": {"role": "assistant", "content": "Chat sibling report"},
                    "finish_reason": "stop",
                }],
                "model": model,
                "usage": {"prompt_tokens": 5, "completion_tokens": 4},
            }).encode())

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield SimpleNamespace(
            endpoint=f"http://127.0.0.1:{server.server_port}/v1",
            calls=calls,
        )
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def post(client, path, body, expected=200):
    response = client.post(path, json=body, headers=HEADERS)
    assert response.status_code == expected, response.text
    return response.json()


def wait_terminal(client, run_id):
    deadline = time.monotonic() + 20
    value = None
    while time.monotonic() < deadline:
        response = client.get(f"/api/runs/{run_id}")
        assert response.status_code == 200, response.text
        value = response.json()
        if value["run"]["status"] in {"succeeded", "failed", "canceled"}:
            return value
        time.sleep(0.02)
    raise AssertionError(value)


@pytest.mark.skipif(
    not pi_sdk_available(),
    reason="Pinned Pi SDK runtime is unavailable",
)
def test_native_pi_http_503_is_unknown_and_chat_sibling_report_survives_restart(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "alpha.md").write_text("Pi selected source", encoding="utf-8")
    (workspace / "beta.md").write_text("Chat selected source", encoding="utf-8")
    settings = Settings(tmp_path / "data", workspace, poll_interval=0.01)

    with owned_http_fixture() as fixture:
        router = ProviderRouter()
        with TestClient(create_app(settings, router)) as client:
            project = post(client, "/api/projects", {
                "name": "C02 Pi HTTP fixture",
                "directory": ".",
                "notes": "Loopback fixture only",
            }, 201)
            pi_model = post(client, "/api/models", {
                "name": "Pi HTTP fixture",
                "kind": "pi_sdk",
                "endpoint": fixture.endpoint,
                "model": "pi-http-fixture",
                "key_env": "",
            }, 201)
            chat_model = post(client, "/api/models", {
                "name": "Chat HTTP fixture",
                "kind": "chat_completions",
                "endpoint": fixture.endpoint,
                "model": "chat-http-fixture",
                "key_env": "",
            }, 201)
            task = post(client, "/api/tasks", {
                "project_id": project["id"],
                "title": "C02 native text boundary",
                "goal": "Prove Pi HTTP diagnostics retain an unknown outcome",
                "acceptance": "Chat sibling evidence survives the unknown Pi call",
                "files": ["alpha.md", "beta.md"],
            }, 201)
            config = {
                "workers": [
                    {
                        "key": "alpha",
                        "title": "Pi worker",
                        "objective": "Use Pi text binding",
                        "model_id": pi_model["id"],
                        "files": ["alpha.md"],
                    },
                    {
                        "key": "beta",
                        "title": "Chat worker",
                        "objective": "Retain sibling report",
                        "model_id": chat_model["id"],
                        "files": ["beta.md"],
                    },
                ],
                "parallel": 1,
                "max_output_tokens": 1024,
                "call_timeout_seconds": 30,
                "minutes": 2,
            }
            base = f"/api/tasks/{task['id']}/worker-dispatches"
            preview = post(client, base + "/preview", config)
            prepared = post(client, base + "/prepare", {
                **config,
                "request_id": "pi-http-original",
                "preview_hash": preview["candidate_hash"],
            })
            applied = post(client, f"{base}/{prepared['request_id']}/execute", {
                "candidate_hash": prepared["candidate_hash"],
                "consent": True,
            })
            result = wait_terminal(client, applied["run_id"])
            assert result["run"]["status"] == "failed"
            assert result["worker_dispatch"]["outcome_unknown"] is True

            assert len(fixture.calls) == 2
            assert sorted(item["model"] for item in fixture.calls) == [
                "chat-http-fixture",
                "pi-http-fixture",
            ]
            assert all(item["path"] == "/v1/chat/completions" for item in fixture.calls)
            assert {item["status"] for item in fixture.calls} == {200, 503}
            workers = {
                item["worker_key"]: item
                for item in result["worker_dispatch"]["workers"]
            }
            assert workers["alpha"]["outcome_unknown"] is True
            assert workers["beta"]["status"] == "succeeded"
            assert workers["beta"]["artifact_id"] is not None
            calls = {item["id"]: item for item in result["calls"]}
            pi_call = calls[workers["alpha"]["call_id"]]
            assert pi_call["error"] == "pi_sdk_provider_rejected"
            assert pi_call["error_detail"]["requests"] == 1
            assert pi_call["error_detail"]["http_status"] == 503
            assert pi_call["status"] == "failed"
            chat_call = calls[workers["beta"]["call_id"]]
            assert chat_call["status"] == "succeeded"
            assert chat_call["error"] is None

            run_id = applied["run_id"]
            request_id = prepared["request_id"]
            candidate_hash = prepared["candidate_hash"]

        # A fresh app instance performs GET-only recovery; it must not replay
        # either the Pi 503 or the sibling Chat request.
        with TestClient(create_app(settings, ProviderRouter())) as restarted:
            exact = restarted.get(
                f"/api/tasks/{task['id']}/worker-dispatches/{request_id}",
                headers=HEADERS,
            )
            assert exact.status_code == 200, exact.text
            after = exact.json()
            assert after["run_id"] == run_id
            assert after["run"]["outcome_unknown"] is True
            replay = restarted.post(
                f"/api/tasks/{task['id']}/worker-dispatches/{request_id}/execute",
                json={"candidate_hash": candidate_hash, "consent": True},
                headers=HEADERS,
            )
            assert replay.status_code == 409, replay.text
            assert replay.json()["detail"]["code"] == (
                "worker_dispatch_outcome_unknown_get_only"
            )
            replacement = restarted.post(
                f"/api/tasks/{task['id']}/worker-dispatches/prepare",
                json={
                    **config,
                    "request_id": "pi-http-replacement",
                    "preview_hash": candidate_hash,
                },
                headers=HEADERS,
            )
            assert replacement.status_code == 409, replacement.text
            assert replacement.json()["detail"]["code"] == (
                "worker_dispatch_prepared_or_unknown_pending"
            )
            assert len(fixture.calls) == 2
