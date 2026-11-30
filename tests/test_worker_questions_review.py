"""Independent C03 security/lifecycle checks outside the root's API suite."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings
from workbench.pi_provider import pi_sdk_available
from workbench.provider import ProviderRouter
from workbench.recovery import fingerprint


HEADERS = {"X-Workbench-Request": "1"}
QUESTION = {"type": "question", "question": "Which evidence has priority?", "reason": "Two interpretations remain."}
REPORT = {"type": "report", "report": "Independent reviewed evidence, not automatic Task completion."}


class ReviewProvider:
    def __init__(self):
        self.requests = []
        self.outputs = [QUESTION, REPORT]
        self.hold = False

    async def complete(self, model, messages, max_tokens):
        index = len(self.requests)
        self.requests.append((dict(model), list(messages), max_tokens))
        if self.hold:
            await asyncio.sleep(20)
        value = self.outputs[min(index, len(self.outputs) - 1)]
        return {
            "text": json.dumps(value), "model": model["model"],
            "input_tokens": 13, "output_tokens": 9, "truncated": False,
        }


def post(case, path, body, status=200):
    response = case.client.post(path, json=body, headers=HEADERS)
    assert response.status_code == status, response.text
    return response.json()


def read(case, path):
    response = case.client.get(path)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def review_case(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "selected.md").write_text("REVIEW_PRIVATE_SELECTED_BODY", encoding="utf-8")
    (workspace / "excluded.md").write_text("REVIEW_PRIVATE_EXCLUDED_BODY", encoding="utf-8")
    provider = ReviewProvider()
    settings = Settings(tmp_path / "data", workspace, poll_interval=0.01)
    case = SimpleNamespace(settings=settings, provider=provider, workspace=workspace)
    case.app = create_app(settings, provider)
    case.client = TestClient(case.app)
    case.client.__enter__()
    case.project = post(case, "/api/projects", {
        "name": "Independent review fixture", "directory": ".", "goal": "Verify C03",
        "notes": "Owned temporary project",
    }, 201)
    case.model = post(case, "/api/models", {
        "name": "Review model", "endpoint": "http://127.0.0.1:1/never-contact",
        "model": "review-owned-model", "key_env": "",
    }, 201)
    case.task = post(case, "/api/tasks", {
        "project_id": case.project["id"], "title": "Review question lifecycle",
        "goal": "Research explicit evidence", "acceptance": "A human reviews the final report",
        "files": ["selected.md", "excluded.md"],
    }, 201)
    case.config = {
        "title": "Review worker", "objective": "Read explicitly selected evidence only",
        "model_id": case.model["id"], "files": ["selected.md"],
        "max_output_tokens": 512, "call_timeout_seconds": 30, "minutes": 2,
    }
    yield case
    case.client.__exit__(None, None, None)


def base(case):
    return f"/api/tasks/{case.task['id']}/question-runs"


def prepare(case, request_id="review-c03-initial"):
    candidate = post(case, base(case) + "/preview", case.config)
    return post(case, base(case) + "/prepare", {
        **case.config, "request_id": request_id, "preview_hash": candidate["candidate_hash"],
    })


def execute(case, job):
    return post(case, base(case) + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })


def wait(case, run_id):
    deadline = time.monotonic() + 12
    result = None
    while time.monotonic() < deadline:
        result = read(case, f"/api/runs/{run_id}")
        if result["run"]["status"] in {"succeeded", "failed", "canceled"}:
            return result
        time.sleep(0.02)
    raise AssertionError(result)


def ask(case):
    job = prepare(case)
    detail = wait(case, execute(case, job)["run_id"])
    assert detail["run"]["status"] == "succeeded", detail["run"]
    assert "source_run_id" in detail["run"] and detail["run"]["source_run_id"] is None
    question = read(case, base(case))["question"]
    assert question is not None
    return job, detail, question


def answer_job(case, question, request_id="review-c03-answer"):
    path = f"/api/tasks/{case.task['id']}/questions/{question['id']}"
    body = {"answer": "Prioritize explicit evidence only", "max_output_tokens": 512,
            "call_timeout_seconds": 30, "minutes": 2}
    candidate = post(case, path + "/preview-answer", body)
    return post(case, path + "/prepare-answer", {
        **body, "request_id": request_id, "preview_hash": candidate["candidate_hash"],
    })


def restart(case):
    case.client.__exit__(None, None, None)
    case.app = create_app(case.settings, case.provider)
    case.client = TestClient(case.app)
    case.client.__enter__()


def test_queued_cancel_is_known_and_new_request_is_admitted(review_case, monkeypatch):
    case = review_case
    monkeypatch.setattr(case.app.state.store, "claim", lambda: None)
    job = prepare(case)
    applied = execute(case, job)
    post(case, f"/api/runs/{applied['run_id']}/cancel", {})
    detail = wait(case, applied["run_id"])
    exact = read(case, base(case) + f"/{job['request_id']}")
    assert detail["run"]["status"] == "canceled"
    assert exact["run"]["outcome_unknown"] is False
    assert detail["calls"] == [] and detail["agents"] == []
    prepare(case, "review-after-known-cancel")
    assert case.provider.requests == []


def test_untouched_queued_request_runs_once_after_restart(review_case, monkeypatch):
    case = review_case
    monkeypatch.setattr(case.app.state.store, "claim", lambda: None)
    job = prepare(case)
    applied = execute(case, job)
    assert read(case, f"/api/runs/{applied['run_id']}")["run"]["status"] == "queued"
    assert not case.provider.requests
    restart(case)
    detail = wait(case, applied["run_id"])
    assert detail["run"]["status"] == "succeeded", detail["run"]
    assert len(detail["calls"]) == len(detail["agents"]) == len(case.provider.requests) == 1
    restart(case)
    assert read(case, base(case))["question"]["state"] == "pending"
    assert len(case.provider.requests) == 1, read(case, f"/api/runs/{applied['run_id']}")["run"]


def test_cancel_after_call_start_is_unknown_and_get_only_after_restart(review_case):
    case = review_case
    case.provider.hold = True
    job = prepare(case)
    applied = execute(case, job)
    deadline = time.monotonic() + 5
    while not case.provider.requests and time.monotonic() < deadline:
        time.sleep(0.01)
    assert len(case.provider.requests) == 1
    post(case, f"/api/runs/{applied['run_id']}/cancel", {})
    detail = wait(case, applied["run_id"])
    assert len(detail["calls"]) == 1
    assert read(case, base(case) + f"/{job['request_id']}")["run"]["outcome_unknown"] is True
    restart(case)
    assert read(case, base(case))["prepared"]["request_id"] == job["request_id"]
    post(case, base(case) + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    }, 409)
    post(case, base(case) + f"/{job['request_id']}/discard", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    }, 409)
    assert len(case.provider.requests) == 1


@pytest.mark.parametrize("operation", ["job", "dismissal"])
def test_model_connection_test_cannot_reuse_question_operation_request_id(review_case, operation):
    case = review_case
    if operation == "job":
        job = prepare(case)
        request_id = job["request_id"]
    else:
        _, _, question = ask(case)
        request_id = "review-c03-dismiss-operation"
        post(case, f"/api/tasks/{case.task['id']}/questions/{question['id']}/dismiss", {
            "request_id": request_id, "question_hash": question["question_hash"], "consent": True,
        })
    before = len(case.provider.requests)
    post(case, f"/api/models/{case.model['id']}/test", {
        "request_id": request_id, "consent": True,
    }, 409)
    assert len(case.provider.requests) == before


def test_public_candidates_jobs_events_and_calls_omit_source_bodies(review_case):
    case = review_case
    job, detail, question = ask(case)
    public = [
        job, detail, question, read(case, base(case)),
        read(case, base(case) + f"/{job['request_id']}"),
    ]
    encoded = json.dumps(public)
    assert "REVIEW_PRIVATE_SELECTED_BODY" not in encoded
    assert "REVIEW_PRIVATE_EXCLUDED_BODY" not in encoded
    assert '"messages"' not in encoded and '"source_files"' not in encoded
    assert '"key_env"' not in json.dumps(job["candidate"])
    assert set(question) == {
        "schema_version", "unit", "id", "task_id", "question_hash", "source_request_id",
        "source_run_id", "source_agent_id", "source_call_id", "input_hash", "model_id",
        "question", "reason", "state", "answer_request_id", "answer_run_id",
        "created_at", "answered_at", "dismissed_at",
    }
    assert fingerprint(case.provider.requests[0][1]) == job["candidate"]["snapshot"]["input_hash"]
    assert detail["artifacts"] == [] and detail["calls"][0]["attempt"] == 1


def test_second_question_is_known_failed_without_a_third_call_or_generic_recovery(review_case):
    case = review_case
    case.provider.outputs = [QUESTION, QUESTION]
    _, source, question = ask(case)
    job = answer_job(case, question)
    result = wait(case, execute(case, job)["run_id"])
    assert result["run"]["status"] == "failed"
    assert result["run"]["source_run_id"] == source["run"]["id"]
    assert result["calls"][0]["status"] == "succeeded"
    assert result["question_run"]["outcome_unknown"] is False
    assert result["artifacts"] == [] and len(case.provider.requests) == 2
    decided = read(case, f"/api/tasks/{case.task['id']}/questions/{question['id']}")
    assert decided["state"] == "answered"
    assert decided["answer_request_id"] == job["request_id"]
    assert decided["answer_run_id"] == result["run"]["id"]
    post(case, f"/api/tasks/{case.task['id']}/questions/{question['id']}/preview-answer", {
        "answer": "Cannot authorize a third request in this chain",
    }, 409)
    response = case.client.get(f"/api/runs/{result['run']['id']}/retry-preview")
    assert response.status_code == 409, response.text
    prepare(case, "review-new-independent-after-second-question")
    assert len(case.provider.requests) == 2


def test_message_save_remains_available_but_cannot_share_the_job_request_id(review_case):
    case = review_case
    job = prepare(case)
    post(case, f"/api/tasks/{case.task['id']}/turns", {
        "request_id": job["request_id"], "content": "Different operation cannot steal original request ID",
    }, 409)
    post(case, f"/api/tasks/{case.task['id']}/turns", {
        "request_id": "review-message-during-preparation", "content": "Saving does not authorize model memory",
    }, 201)
    assert case.provider.requests == []


@pytest.mark.parametrize("table,column", [
    ("tasks", "goal"), ("projects", "notes"), ("models", "endpoint"),
])
@pytest.mark.parametrize("boundary", ["execution", "queue-claim"])
def test_current_identity_drift_never_reaches_provider(review_case, monkeypatch, table, column, boundary):
    case = review_case
    original_claim = case.app.state.store.claim
    monkeypatch.setattr(case.app.state.store, "claim", lambda: None)
    job = prepare(case)
    applied = execute(case, job) if boundary == "queue-claim" else None
    object_id = {"tasks": case.task["id"], "projects": case.project["id"], "models": case.model["id"]}[table]
    with case.app.state.store.transaction() as db:
        db.execute(f"UPDATE {table} SET {column}={column}||'/changed-owned-fixture' WHERE id=?", (object_id,))
    if boundary == "execution":
        post(case, base(case) + f"/{job['request_id']}/execute", {
            "candidate_hash": job["candidate_hash"], "consent": True,
        }, 409)
        assert read(case, base(case) + f"/{job['request_id']}")["state"] == "prepared"
    else:
        monkeypatch.setattr(case.app.state.store, "claim", original_claim)
        result = wait(case, applied["run_id"])
        assert result["run"]["status"] == "failed", result["run"]
        assert result["calls"] == []
    assert case.provider.requests == []


def test_dependency_question_and_unreviewed_answer_are_not_accepted_reports(review_case):
    case = review_case
    definition = {"items": [
        {"key": "source", "title": "Source", "goal": "Research evidence",
         "acceptance": "Reviewed source report", "files": ["selected.md"], "depends_on": []},
        {"key": "dependent", "title": "Dependent", "goal": "Use reviewed evidence",
         "acceptance": "Independent followup report", "files": ["selected.md"], "depends_on": ["source"]},
    ]}
    plan_path = f"/api/tasks/{case.task['id']}/plan"
    candidate = post(case, plan_path + "/preview", definition)
    receipt = post(case, plan_path, {
        **definition, "request_id": "review-c03-dependency-plan",
        "preview_hash": candidate["preview_hash"], "consent": True,
    })
    children = [item["task"] for item in receipt["result"]["plan"]["items"]]
    case.task = children[0]
    _, source, question = ask(case)
    dependent_path = f"/api/tasks/{children[1]['id']}/question-runs/preview"
    post(case, dependent_path, case.config, 409)
    answer_path = f"/api/tasks/{case.task['id']}/questions/{question['id']}"
    answer = {"answer": "Prioritize the explicit selected evidence", "max_output_tokens": 512,
              "call_timeout_seconds": 30, "minutes": 2}
    preview = post(case, answer_path + "/preview-answer", answer)
    job = post(case, answer_path + "/prepare-answer", {
        **answer, "request_id": "review-c03-dependency-answer",
        "preview_hash": preview["candidate_hash"],
    })
    result = wait(case, execute(case, job)["run_id"])
    assert result["run"]["status"] == "succeeded", result["run"]
    assert result["run"]["source_run_id"] == source["run"]["id"]
    assert source["artifacts"] == [] and len(result["artifacts"]) == 1
    post(case, dependent_path, case.config, 409)
    post(case, f"/api/artifacts/{result['artifacts'][0]['id']}/decision", {"decision": "accepted"})
    dependent_candidate = post(case, dependent_path, case.config)
    dependent_job = post(case, f"/api/tasks/{children[1]['id']}/question-runs/prepare", {
        **case.config, "request_id": "review-c03-dependent-prepared",
        "preview_hash": dependent_candidate["candidate_hash"],
    })
    post(case, f"/api/artifacts/{result['artifacts'][0]['id']}/decision", {"decision": "changes_requested"})
    post(case, f"/api/tasks/{children[1]['id']}/question-runs/{dependent_job['request_id']}/execute", {
        "candidate_hash": dependent_job["candidate_hash"], "consent": True,
    }, 409)
    assert len(case.provider.requests) == 2


def test_nested_changed_ready_scope_blocks_prepared_question_without_implicit_reports(review_case):
    case = review_case
    case.provider.outputs = [REPORT]
    root_task = case.task

    def create_plan(parent, items, request_id):
        path = f"/api/tasks/{parent['id']}/plan"
        candidate = post(case, path + "/preview", {"items": items})
        receipt = post(case, path, {
            "items": items, "request_id": request_id,
            "preview_hash": candidate["preview_hash"], "consent": True,
        })
        return [item["task"] for item in receipt["result"]["plan"]["items"]]

    def item(key, depends_on=()):
        return {"key": key, "title": key.title(), "goal": "Research only explicit selected evidence",
                "acceptance": "A reviewed report records this exact evidence", "files": ["selected.md"],
                "depends_on": list(depends_on)}

    source, container = create_plan(root_task, [item("source"), item("container", ["source"])], "review-root-scope-plan")
    first, second = create_plan(container, [item("first"), item("second", ["first"])], "review-nested-scope-plan")

    def reviewed_report(task, request_id):
        case.task = task
        job = prepare(case, request_id)
        result = wait(case, execute(case, job)["run_id"])
        assert result["run"]["status"] == "succeeded", result["run"]
        report = result["artifacts"][0]
        post(case, f"/api/artifacts/{report['id']}/decision", {"decision": "accepted"})
        return result

    reviewed_report(source, "review-scope-source")
    reviewed_report(first, "review-scope-first")
    reviewed_report(second, "review-scope-second")
    case.task = container
    job = prepare(case, "review-scope-frozen-parent")
    original_scope = job["candidate"]["snapshot"]["task_plan_scope"]
    assert original_scope["task_id"] == container["id"]
    reviewed_report(second, "review-scope-new-second")
    gate = read(case, f"/api/tasks/{container['id']}/plan")["gate"]
    assert gate["ready"] is True
    assert gate["scope_hash"] != original_scope["scope_hash"]
    case.task = container
    response = case.client.post(base(case) + f"/{job['request_id']}/execute", json={
        "candidate_hash": job["candidate_hash"], "consent": True,
    }, headers=HEADERS)
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["code"] == "task_plan_scope_changed"
    assert read(case, base(case) + f"/{job['request_id']}")["candidate"] == job["candidate"]
    assert len(case.provider.requests) == 4
    for _, messages, _ in case.provider.requests:
        assert REPORT["report"] not in json.dumps(messages)


def test_device_cookie_never_falls_back_to_owner_on_question_routes(review_case):
    case = review_case
    job, _, question = ask(case)
    case.client.cookies.set("workbench_device", "invalid-owned-fixture-cookie")
    paths = [
        ("GET", base(case), None),
        ("GET", base(case) + f"/{job['request_id']}", None),
        ("POST", base(case) + "/preview", case.config),
        ("GET", f"/api/tasks/{case.task['id']}/questions/{question['id']}", None),
        ("POST", f"/api/tasks/{case.task['id']}/questions/{question['id']}/dismiss", {
            "request_id": "review-device-dismiss", "question_hash": question["question_hash"], "consent": True,
        }),
        ("GET", f"/api/tasks/{case.task['id']}/question-dismissals/review-device-dismiss", None),
    ]
    for method, path, body in paths:
        response = case.client.request(method, path, json=body, headers=HEADERS)
        assert response.status_code == 403, (method, path, response.text)
    assert len(case.provider.requests) == 1


@contextmanager
def loopback_provider():
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append({"path": self.path, "body": body})
            model = body["model"]
            if model == "pi-owned-503":
                self.send_response(503)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":{"message":"PRIVATE_NATIVE_REJECTION"}}')
                return
            answer = "A human answered" in body["messages"][-1]["content"]
            envelope = REPORT if answer else QUESTION
            usage = {
                "prompt_tokens": 17, "completion_tokens": 12, "total_tokens": 29,
                "prompt_tokens_details": {"cached_tokens": 3, "cache_write_tokens": 0},
            }
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream" if body.get("stream") is True else "application/json")
            self.end_headers()
            if body.get("stream") is True:
                for delta, finish, metering in [
                    ({"role": "assistant", "content": json.dumps(envelope)}, None, None),
                    ({}, "stop", usage),
                ]:
                    event = {
                        "id": "owned-c03-response", "object": "chat.completion.chunk", "created": 1,
                        "model": model, "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
                    }
                    if metering is not None:
                        event["usage"] = metering
                    self.wfile.write(f"data: {json.dumps(event)}\n\n".encode())
                    self.wfile.flush()
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
                return
            self.wfile.write(json.dumps({
                "id": "owned-c03-response", "object": "chat.completion", "created": 1,
                "model": model, "choices": [{
                    "index": 0, "message": {"role": "assistant", "content": json.dumps(envelope)},
                    "finish_reason": "stop",
                }], "usage": usage,
            }).encode())

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield SimpleNamespace(endpoint=f"http://127.0.0.1:{server.server_port}/v1", requests=requests)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


@pytest.mark.parametrize("kind,model_name", [
    ("chat_completions", "chat-owned-c03"), ("pi_sdk", "pi-owned-c03"),
    ("pi_sdk", "pi-owned-503"),
])
def test_actual_text_ports_use_one_owned_loopback_request(review_case, kind, model_name):
    if kind == "pi_sdk" and not pi_sdk_available():
        pytest.skip("Pinned Pi SDK runtime unavailable")
    case = review_case
    case.client.__exit__(None, None, None)
    with loopback_provider() as fixture:
        case.app = create_app(case.settings, ProviderRouter())
        case.client = TestClient(case.app)
        case.client.__enter__()
        model = post(case, "/api/models", {
            "name": "Owned actual text adapter", "kind": kind, "endpoint": fixture.endpoint,
            "model": model_name, "key_env": "",
        }, 201)
        case.config["model_id"] = model["id"]
        job = prepare(case)
        result = wait(case, execute(case, job)["run_id"])
        assert len(fixture.requests) == len(result["calls"]) == 1
        request = fixture.requests[0]
        assert request["path"] == "/v1/chat/completions"
        assert request["body"]["stream"] is (kind == "pi_sdk")
        assert request["body"]["model"] == model_name
        assert request["body"]["max_tokens"] == case.config["max_output_tokens"]
        assert not request["body"].get("tools") and not request["body"].get("functions")
        assert fingerprint(request["body"]["messages"]) == job["candidate"]["snapshot"]["input_hash"]
        assert "REVIEW_PRIVATE_SELECTED_BODY" in json.dumps(request)
        assert "REVIEW_PRIVATE_EXCLUDED_BODY" not in json.dumps(request)
        call = result["calls"][0]
        if model_name.endswith("503"):
            assert result["run"]["status"] == "failed"
            assert result["question_run"]["outcome_unknown"] is True
            assert call["error"] == "pi_sdk_provider_rejected"
            assert call["error_detail"]["http_status"] == 503
            assert call["error_detail"]["requests"] == 1
            assert "PRIVATE_NATIVE_REJECTION" not in json.dumps(result)
        else:
            assert result["run"]["status"] == "succeeded", result["run"]
            assert result["artifacts"] == []
            assert call["input_tokens"] == 17 and call["output_tokens"] == 12
            if kind == "pi_sdk":
                diagnostics = call["error_detail"]
                assert diagnostics["requests"] == 1
                assert diagnostics["retries_disabled"] is True
                assert diagnostics["cache_warming_disabled"] is True
                assert diagnostics["session_in_memory"] is True
                assert diagnostics["process_reaped"] is True
                assert diagnostics["native_input_tokens"] == 14
                assert diagnostics["cache_read_tokens"] == 3
                assert diagnostics["cache_write_tokens"] == 0
                assert diagnostics["cache_tokens_are_input_subset"] is True
                assert diagnostics["native_input_tokens"] + diagnostics["cache_read_tokens"] == call["input_tokens"]
        restart(case)
        assert read(case, base(case) + f"/{job['request_id']}")["run_id"] == result["run"]["id"]
        assert len(fixture.requests) == 1
