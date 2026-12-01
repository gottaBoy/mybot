"""Independent ADR-0043 question-dispatch group contract checks.

These tests deliberately use the public schema4 wire and a real FastAPI /
SQLite / Engine / Worker stack.  The provider is an owned in-memory fixture;
no external or paid model endpoint is contacted.
"""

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
from workbench.provider import ProviderError, ProviderRouter
from workbench.recovery import fingerprint


HEADERS = {"X-Workbench-Request": "1"}
REPORT_ALPHA = {
    "type": "report",
    "report": "ALPHA_REPORT: selected alpha evidence only; human review remains required.",
}
REPORT_BETA = {
    "type": "report",
    "report": "BETA_REPORT: selected beta evidence only; human review remains required.",
}
QUESTION_ALPHA = {
    "type": "question",
    "question": "ALPHA_QUESTION: which selected requirement controls the result?",
    "reason": "ALPHA_REASON: the selected evidence leaves two bounded interpretations.",
}
QUESTION_BETA = {
    "type": "question",
    "question": "BETA_QUESTION: which selected requirement controls the result?",
    "reason": "BETA_REASON: the selected evidence leaves two bounded interpretations.",
}


class QuestionDispatchProvider:
    """Deterministic text provider with per-worker output and failure modes."""

    def __init__(self):
        self.requests: list[dict] = []
        self.outputs = {"alpha": "report", "beta": "question"}
        self.error: dict[str, str] = {}
        self.hold = False
        self.release = asyncio.Event()

    async def complete(self, model, messages, max_tokens):
        prompt = messages[-1]["content"]
        key = "alpha" if "OBJECTIVE_ALPHA" in prompt else "beta"
        item = {
            "key": key,
            "model": dict(model),
            "messages": list(messages),
            "max_tokens": max_tokens,
            "input_hash": fingerprint(messages),
        }
        self.requests.append(item)
        while self.hold and not self.release.is_set():
            await asyncio.sleep(0.01)
        if key in self.error:
            mode = self.error[key]
            if mode == "unknown":
                raise ProviderError("provider_http_503")
            if mode == "bad-json":
                return {
                    "text": '{"type":"report","report":',
                    "model": model["model"],
                    "input_tokens": 11,
                    "output_tokens": 4,
                    "truncated": False,
                }
            raise ProviderError(mode)
        answer = "ALPHA_HUMAN_ANSWER" in prompt or "BETA_HUMAN_ANSWER" in prompt
        if answer:
            value = REPORT_ALPHA if key == "alpha" else REPORT_BETA
        elif self.outputs.get(key) == "question":
            value = QUESTION_ALPHA if key == "alpha" else QUESTION_BETA
        else:
            value = REPORT_ALPHA if key == "alpha" else REPORT_BETA
        return {
            "text": json.dumps(value),
            "model": model["model"],
            "input_tokens": 17,
            "output_tokens": 13,
            "truncated": False,
        }


def post(case, path, body, expected=200):
    response = case.client.post(path, json=body, headers=HEADERS)
    assert response.status_code == expected, response.text
    return response.json()


def get(case, path, expected=200):
    response = case.client.get(path, headers=HEADERS)
    assert response.status_code == expected, response.text
    return response.json()


@pytest.fixture
def dispatch_case(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "alpha.md").write_text("ALPHA_PRIVATE_SOURCE", encoding="utf-8")
    (workspace / "beta.md").write_text("BETA_PRIVATE_SOURCE", encoding="utf-8")
    (workspace / "excluded.md").write_text("EXCLUDED_SIBLING_SOURCE", encoding="utf-8")
    provider = QuestionDispatchProvider()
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
        "name": "ADR-0043 owned project",
        "directory": ".",
        "goal": "Verify two-worker question groups",
        "notes": "Disposable fixture only",
    }, 201)
    case.models = {
        key: post(case, "/api/models", {
            "name": f"ADR-0043 {key} model",
            "endpoint": "http://127.0.0.1:1/owned-never-contact",
            "model": f"owned-{key}-model",
            "key_env": "",
        }, 201)
        for key in ("alpha", "beta")
    }
    case.task = post(case, "/api/tasks", {
        "project_id": case.project["id"],
        "title": "Two-worker question group",
        "goal": "Run isolated question-enabled workers",
        "acceptance": "Both final reports are reviewed by a human",
        "files": ["alpha.md", "beta.md", "excluded.md"],
    }, 201)
    case.path = f"/api/tasks/{case.task['id']}/question-dispatches"
    yield case
    provider.release.set()
    case.client.__exit__(None, None, None)


def initial_config(case, *, parallel=2):
    return {
        "workers": [
            {
                "key": "alpha",
                "title": "Alpha question worker",
                "objective": "OBJECTIVE_ALPHA: inspect only the selected alpha evidence.",
                "model_id": case.models["alpha"]["id"],
                "files": ["alpha.md"],
            },
            {
                "key": "beta",
                "title": "Beta question worker",
                "objective": "OBJECTIVE_BETA: inspect only the selected beta evidence.",
                "model_id": case.models["beta"]["id"],
                "files": ["beta.md"],
            },
        ],
        "parallel": parallel,
        "max_output_tokens": 512,
        "call_timeout_seconds": 30,
        "minutes": 2,
    }


def prepare_initial(case, request_id="adr0043-initial", **overrides):
    config = {**initial_config(case), **overrides}
    candidate = post(case, case.path + "/preview", config)
    job = post(case, case.path + "/prepare", {
        **config,
        "request_id": request_id,
        "preview_hash": candidate["candidate_hash"],
    })
    return candidate, job


def execute(case, path, job):
    return post(case, path + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"],
        "consent": True,
    })


def wait_run(case, run_id):
    deadline = time.monotonic() + 10
    detail = None
    while time.monotonic() < deadline:
        detail = get(case, f"/api/runs/{run_id}")
        if detail["run"]["status"] in {"succeeded", "failed", "canceled"}:
            return detail
        time.sleep(0.02)
    raise AssertionError(detail)


def group(case, request_id):
    return get(case, f"/api/tasks/{case.task['id']}/question-dispatch-groups/{request_id}")


def question(case, question_id):
    return get(case, f"/api/tasks/{case.task['id']}/dispatch-questions/{question_id}")


def restart(case):
    case.client.__exit__(None, None, None)
    case.app = create_app(case.settings, case.provider)
    case.client = TestClient(case.app)
    case.client.__enter__()


def answer_job(case, item, answer, request_id):
    qpath = f"/api/tasks/{case.task['id']}/dispatch-questions/{item['id']}"
    body = {
        "answer": answer,
        "max_output_tokens": 512,
        "call_timeout_seconds": 30,
        "minutes": 2,
    }
    candidate = post(case, qpath + "/preview-answer", body)
    assert candidate["stage"] == "answer"
    assert candidate["config"]["parallel"] == 1
    assert len(candidate["config"]["workers"]) == 1
    job = post(case, qpath + "/prepare-answer", {
        **body,
        "request_id": request_id,
        "preview_hash": candidate["candidate_hash"],
    })
    return qpath, candidate, job


def test_initial_report_and_question_use_schema4_and_exact_isolated_sources(dispatch_case):
    case = dispatch_case
    case.provider.outputs = {"alpha": "report", "beta": "question"}
    candidate, job = prepare_initial(case)
    assert candidate["schema_version"] == 1
    assert candidate["unit"] == "question_dispatch_candidate"
    assert candidate["stage"] == "initial"
    assert job["schema_version"] == 1
    assert job["unit"] == "question_dispatch_job"
    assert job["candidate"]["snapshot"]["reply"] is None
    assert len(job["candidate"]["snapshot"]["workers"]) == 2
    assert case.provider.requests == []

    applied = execute(case, case.path, job)
    detail = wait_run(case, applied["run_id"])
    assert detail["run"]["status"] == "succeeded", detail["run"]
    assert detail["run"]["source_run_id"] is None
    assert len(case.provider.requests) == 2
    assert all(item["input_hash"] for item in case.provider.requests)
    for item in case.provider.requests:
        text = json.dumps(item["messages"])
        if item["key"] == "alpha":
            assert "ALPHA_PRIVATE_SOURCE" in text
            assert "BETA_PRIVATE_SOURCE" not in text
            assert "OBJECTIVE_BETA" not in text
        else:
            assert "BETA_PRIVATE_SOURCE" in text
            assert "ALPHA_PRIVATE_SOURCE" not in text
            assert "OBJECTIVE_ALPHA" not in text
        assert "EXCLUDED_SIBLING_SOURCE" not in text

    current = get(case, case.path)
    assert current["prepared"] is None
    assert current["group"]["schema_version"] == 1
    assert current["group"]["unit"] == "question_dispatch_group"
    assert current["group"]["all_reports_present"] is False
    workers = {item["key"]: item for item in current["group"]["workers"]}
    assert workers["alpha"]["report"]["run_id"] == detail["run"]["id"]
    assert workers["beta"]["question"]["state"] == "pending"
    q = workers["beta"]["question"]
    assert q["source_run_id"] == detail["run"]["id"]
    public = json.dumps({"job": job, "current": current, "detail": detail, "question": q})
    for secret in ("ALPHA_PRIVATE_SOURCE", "BETA_PRIVATE_SOURCE", "EXCLUDED_SIBLING_SOURCE"):
        assert secret not in public
    assert '"messages"' not in public


@pytest.mark.parametrize("answer_first", ["alpha", "beta"])
def test_both_questions_can_be_answered_in_either_order_with_at_most_four_calls(
    dispatch_case, answer_first
):
    case = dispatch_case
    case.provider.outputs = {"alpha": "question", "beta": "question"}
    _, initial = prepare_initial(case, "adr0043-both-questions")
    source = wait_run(case, execute(case, case.path, initial)["run_id"])
    assert source["run"]["status"] == "succeeded"
    current = get(case, case.path)
    questions = {
        worker["key"]: worker["question"]
        for worker in current["group"]["workers"]
    }
    assert set(questions) == {"alpha", "beta"}
    assert all(item and item["state"] == "pending" for item in questions.values())

    second = "beta" if answer_first == "alpha" else "alpha"
    first_path, _, first_job = answer_job(
        case,
        questions[answer_first],
        f"{answer_first.upper()}_HUMAN_ANSWER: use only the selected body.",
        f"adr0043-answer-{answer_first}",
    )
    first_detail = wait_run(case, execute(case, case.path, first_job)["run_id"])
    assert first_detail["run"]["status"] == "succeeded"
    assert first_detail["run"]["source_run_id"] == source["run"]["id"]
    assert first_detail["artifacts"]
    second_path, _, second_job = answer_job(
        case,
        questions[second],
        f"{second.upper()}_HUMAN_ANSWER: use only the selected body.",
        f"adr0043-answer-{second}",
    )
    second_detail = wait_run(case, execute(case, case.path, second_job)["run_id"])
    assert second_detail["run"]["status"] == "succeeded"
    assert second_detail["run"]["source_run_id"] == source["run"]["id"]
    assert len(case.provider.requests) == 4
    for item in case.provider.requests[2:]:
        text = json.dumps(item["messages"])
        assert "ALPHA_PRIVATE_SOURCE" in text if item["key"] == "alpha" else "BETA_PRIVATE_SOURCE" in text
        assert "ALPHA_PRIVATE_SOURCE" not in text if item["key"] == "beta" else "BETA_PRIVATE_SOURCE" not in text
        assert "HUMAN_ANSWER" in text
        assert "OBJECTIVE_" + ("BETA" if item["key"] == "alpha" else "ALPHA") not in text
    refreshed = group(case, initial["request_id"])
    assert refreshed["pending_questions"] == 0
    assert refreshed["all_reports_present"] is True


def test_prepare_is_zero_call_and_answer_freezes_original_source_identity(dispatch_case):
    case = dispatch_case
    case.provider.outputs = {"alpha": "report", "beta": "question"}
    _, initial = prepare_initial(case, "adr0043-freeze")
    assert case.provider.requests == []
    source = wait_run(case, execute(case, case.path, initial)["run_id"])
    q = next(item["question"] for item in group(case, initial["request_id"])["workers"] if item["question"])
    qpath, candidate, job = answer_job(case, q, "BETA_HUMAN_ANSWER: answer the exact question.", "adr0043-freeze-answer")
    assert case.provider.requests and len(case.provider.requests) == 2
    reply = candidate["snapshot"]["reply"]
    assert reply["source_run_id"] == source["run"]["id"]
    assert reply["source_attempt_id"] == q["source_attempt_id"]
    assert reply["source_agent_id"] == q["source_agent_id"]
    assert reply["source_call_id"] == q["source_call_id"]
    assert reply["question_id"] == q["id"]
    assert reply["worker_key"] == q["worker_key"]
    assert job["candidate"]["config"]["workers"][0]["files"] == ["beta.md"]
    assert "ALPHA_PRIVATE_SOURCE" not in json.dumps(job["candidate"])
    before = len(case.provider.requests)
    applied = execute(case, case.path, job)
    result = wait_run(case, applied["run_id"])
    assert result["run"]["source_run_id"] == source["run"]["id"]
    assert len(case.provider.requests) == before + 1


@pytest.mark.parametrize("mode", ["bad-json", "unknown"])
def test_known_parser_failure_and_ambiguous_failure_have_distinct_locks(dispatch_case, mode):
    case = dispatch_case
    case.provider.outputs = {"alpha": "report", "beta": "question"}
    case.provider.error["alpha"] = mode
    _, initial = prepare_initial(case, f"adr0043-{mode}")
    result = wait_run(case, execute(case, case.path, initial)["run_id"])
    assert result["run"]["status"] == "failed"
    summary = get(case, case.path)["group"]
    assert summary["outcome_unknown"] is (mode == "unknown")
    if mode == "unknown":
        blocked = case.client.post(case.path + "/preview", json=initial_config(case), headers=HEADERS)
        assert blocked.status_code == 409, blocked.text
    else:
        assert summary["outcome_unknown"] is False


def test_queued_cancel_and_restart_claim_once_without_replay(dispatch_case, monkeypatch):
    case = dispatch_case
    case.provider.outputs = {"alpha": "report", "beta": "question"}
    monkeypatch.setattr(case.app.state.store, "claim", lambda: None)
    _, initial = prepare_initial(case, "adr0043-restart")
    applied = execute(case, case.path, initial)
    post(case, f"/api/runs/{applied['run_id']}/cancel", {})
    result = wait_run(case, applied["run_id"])
    assert result["run"]["status"] == "canceled"
    exact = get(case, case.path + f"/{initial['request_id']}")
    assert exact["run"]["outcome_unknown"] is False
    assert case.provider.requests == []


def test_group_review_requires_both_exact_reports_and_acceptance(dispatch_case):
    case = dispatch_case
    case.provider.outputs = {"alpha": "report", "beta": "report"}
    _, initial = prepare_initial(case, "adr0043-review")
    result = wait_run(case, execute(case, case.path, initial)["run_id"])
    assert result["run"]["status"] == "succeeded"
    reports = list(result["artifacts"])
    assert len(reports) == 2
    summary = group(case, initial["request_id"])
    assert summary["all_reports_present"] is True
    assert summary["all_reports_accepted"] is False
    post(case, f"/api/artifacts/{reports[0]['id']}/decision", {"decision": "accepted"})
    summary = group(case, initial["request_id"])
    assert summary["all_reports_present"] is True
    assert summary["all_reports_accepted"] is False
    post(case, f"/api/artifacts/{reports[1]['id']}/decision", {"decision": "accepted"})
    summary = group(case, initial["request_id"])
    assert summary["all_reports_accepted"] is True
    post(case, f"/api/artifacts/{reports[1]['id']}/decision", {"decision": "changes_requested"})
    assert group(case, initial["request_id"])["all_reports_accepted"] is False


def test_pending_questions_and_original_source_ledger_survive_restart_without_replay(dispatch_case):
    case = dispatch_case
    case.provider.outputs = {"alpha": "question", "beta": "question"}
    _, job = prepare_initial(case, "review-durable-two-questions")
    source = wait_run(case, execute(case, case.path, job)["run_id"])
    before = get(case, case.path)
    assert before["group"]["pending_questions"] == 2
    assert len(case.provider.requests) == 2
    restart(case)
    assert get(case, case.path) == before
    assert get(case, f"/api/runs/{source['run']['id']}") == source
    assert len(case.provider.requests) == 2


def test_unknown_sibling_keeps_successful_report_readable_and_locks_whole_task(dispatch_case):
    case = dispatch_case
    case.provider.outputs = {"alpha": "report", "beta": "question"}
    case.provider.error["beta"] = "unknown"
    _, initial = prepare_initial(case, "review-unknown-sibling")
    detail = wait_run(case, execute(case, case.path, initial)["run_id"])
    assert detail["run"]["status"] == "failed"
    summary = group(case, initial["request_id"])
    alpha, beta = summary["workers"]
    assert alpha["report"] is not None
    assert beta["report"] is None
    assert summary["outcome_unknown"] is True
    report = next(item for item in detail["artifacts"] if item["id"] == alpha["report"]["artifact_id"])
    assert report["content"] == REPORT_ALPHA["report"]
    exact = get(case, case.path + f"/{initial['request_id']}")
    assert exact["run"]["outcome_unknown"] is True
    for action in ("execute", "discard"):
        post(case, case.path + f"/{initial['request_id']}/{action}", {
            "candidate_hash": initial["candidate_hash"], "consent": True,
        }, 409)
    post(case, case.path + "/preview", initial_config(case), 409)
    post(case, f"/api/tasks/{case.task['id']}/turns", {
        "request_id": "review-save-under-unknown",
        "content": "An owner message is durable data, not model authorization.",
    }, 201)
    restart(case)
    assert get(case, case.path + f"/{initial['request_id']}")["run"]["outcome_unknown"] is True
    assert len(case.provider.requests) == 2


def test_job_and_dismissal_share_operation_namespace_and_preserve_receipts(dispatch_case):
    case = dispatch_case
    _, job = prepare_initial(case, "review-namespace-initial")
    post(case, f"/api/models/{case.models['alpha']['id']}/test", {
        "request_id": job["request_id"], "consent": True,
    }, 409)
    post(case, f"/api/tasks/{case.task['id']}/turns", {
        "request_id": job["request_id"], "content": "Cannot change namespace operation",
    }, 409)
    source = wait_run(case, execute(case, case.path, job)["run_id"])
    q = next(row["question"] for row in group(case, job["request_id"])["workers"] if row["question"])
    receipt_path = f"/api/tasks/{case.task['id']}/dispatch-question-dismissals/review-namespace-dismiss"
    qpath = f"/api/tasks/{case.task['id']}/dispatch-questions/{q['id']}"
    body = {
        "request_id": "review-namespace-dismiss",
        "question_hash": q["question_hash"], "consent": True,
    }
    receipt = post(case, qpath + "/dismiss", body)
    assert receipt["unit"] == "dispatch_question_dismissal"
    assert get(case, receipt_path) == receipt
    assert post(case, qpath + "/dismiss", body) == receipt
    assert question(case, q["id"])["state"] == "dismissed"
    post(case, f"/api/models/{case.models['alpha']['id']}/test", {
        "request_id": body["request_id"], "consent": True,
    }, 409)
    assert len(case.provider.requests) == 2
    assert get(case, f"/api/runs/{source['run']['id']}")["run"] == source["run"]


def test_one_prepared_answer_blocks_sibling_until_known_discard(dispatch_case):
    case = dispatch_case
    case.provider.outputs = {"alpha": "question", "beta": "question"}
    _, initial = prepare_initial(case, "review-one-answer-at-a-time")
    wait_run(case, execute(case, case.path, initial)["run_id"])
    questions = [row["question"] for row in group(case, initial["request_id"])["workers"]]
    _, _, answer = answer_job(case, questions[0], "ALPHA_HUMAN_ANSWER", "review-first-prepared")
    post(case, f"/api/tasks/{case.task['id']}/dispatch-questions/{questions[1]['id']}/preview-answer", {
        "answer": "BETA_HUMAN_ANSWER",
    }, 409)
    discarded = post(case, case.path + f"/{answer['request_id']}/discard", {
        "candidate_hash": answer["candidate_hash"], "consent": True,
    })
    assert discarded["state"] == "discarded"
    assert question(case, questions[0]["id"])["state"] == "pending"
    answer_job(case, questions[1], "BETA_HUMAN_ANSWER", "review-second-prepared")
    assert len(case.provider.requests) == 2


def test_schema4_exact_projection_and_public_job_shape(dispatch_case):
    case = dispatch_case
    candidate, job = prepare_initial(case, "review-schema4-exact")
    assert set(candidate) == {
        "schema_version", "unit", "task_id", "stage", "config", "snapshot", "candidate_hash",
    }
    assert set(job) == {
        "schema_version", "unit", "request_id", "group_request_id", "task_id", "stage",
        "candidate_hash", "state", "run_id", "candidate", "created_at", "run", "workers",
    }
    assert set(candidate["snapshot"]) == {"task", "project", "workers", "reply"}
    assert set(candidate["snapshot"]["task"]) == {
        "id", "project_id", "title", "goal", "acceptance", "files", "created_at",
    }
    assert set(candidate["snapshot"]["project"]) == {"id", "name", "goal", "notes"}
    detail = wait_run(case, execute(case, case.path, job)["run_id"])
    assert detail["execution"]["schema_version"] == 4
    assert detail["execution"]["harness"] == {"id": "question-workers-v1", "version": 1}
    assert detail["execution"]["tool_scope"] == "none"
    assert set(detail["question_dispatch"]) == {
        "schema_version", "unit", "request_id", "group_request_id", "task_id", "run_id",
        "stage", "candidate_hash", "outcome_unknown", "workers",
    }
    assert detail["question_dispatch"]["unit"] == "question_dispatch_run"
    assert detail["run"]["source_run_id"] is None
    for attempt in detail["question_dispatch"]["workers"]:
        assert attempt["attempt"] == 1
        assert set(attempt) == {
            "id", "request_id", "group_request_id", "task_id", "run_id", "worker_key",
            "attempt", "input_hash", "model_id", "status", "owner_instance_id",
            "agent_id", "call_id", "result", "error", "outcome_unknown", "created_at",
            "claimed_at", "started_at", "ended_at",
        }
        call = next(row for row in detail["calls"] if row["id"] == attempt["call_id"])
        assert call["agent_id"] == attempt["agent_id"]
        assert call["model_id"] == attempt["model_id"]
        assert attempt["input_hash"] == next(
            row["input_hash"] for row in candidate["snapshot"]["workers"]
            if row["key"] == attempt["worker_key"]
        )


@contextmanager
def actual_loopback_text_ports():
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            return

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append({"path": self.path, "body": body})
            if body["model"].endswith("-503"):
                self.send_response(503)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":{"message":"OWNED_PRIVATE_503_BODY"}}')
                return
            prompt = body["messages"][-1]["content"]
            answer = "A human answered the worker's exact question." in prompt
            alpha = "OBJECTIVE_ALPHA" in prompt
            value = REPORT_ALPHA if alpha else REPORT_BETA if answer else QUESTION_BETA
            usage = {
                "prompt_tokens": 17, "completion_tokens": 12, "total_tokens": 29,
                "prompt_tokens_details": {"cached_tokens": 3, "cache_write_tokens": 0},
            }
            self.send_response(200)
            self.send_header(
                "Content-Type",
                "text/event-stream" if body.get("stream") is True else "application/json",
            )
            self.end_headers()
            if body.get("stream") is True:
                for delta, finish, metering in [
                    ({"role": "assistant", "content": json.dumps(value)}, None, None),
                    ({}, "stop", usage),
                ]:
                    event = {
                        "id": "owned-adr0043-response", "object": "chat.completion.chunk",
                        "created": 1, "model": body["model"],
                        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
                    }
                    if metering is not None:
                        event["usage"] = metering
                    self.wfile.write(f"data: {json.dumps(event)}\n\n".encode())
                    self.wfile.flush()
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
            else:
                self.wfile.write(json.dumps({
                    "id": "owned-adr0043-response", "object": "chat.completion",
                    "created": 1, "model": body["model"],
                    "choices": [{
                        "index": 0, "message": {"role": "assistant", "content": json.dumps(value)},
                        "finish_reason": "stop",
                    }],
                    "usage": usage,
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
        assert not thread.is_alive()


@pytest.mark.parametrize("ambiguous", [False, True])
def test_actual_chat_json_and_pi_sse_each_make_one_owned_http_request(dispatch_case, ambiguous):
    if not pi_sdk_available():
        pytest.skip("Pinned Pi SDK runtime unavailable")
    case = dispatch_case
    case.client.__exit__(None, None, None)
    case.provider = ProviderRouter()
    with actual_loopback_text_ports() as fixture:
        case.app = create_app(case.settings, case.provider)
        case.client = TestClient(case.app)
        case.client.__enter__()
        case.models = {
            key: post(case, "/api/models", {
                "name": f"Actual owned {key}", "kind": kind,
                "endpoint": fixture.endpoint,
                "model": f"owned-{key}" + ("-503" if key == "beta" and ambiguous else ""),
                "key_env": "",
            }, 201)
            for key, kind in (("alpha", "chat_completions"), ("beta", "pi_sdk"))
        }
        _, prepared = prepare_initial(case, f"review-actual-text-{'unknown' if ambiguous else 'known'}")
        assert fixture.requests == []
        result = wait_run(case, execute(case, case.path, prepared)["run_id"])
        assert len(fixture.requests) == len(result["calls"]) == 2
        workers = {
            item["key"]: item for item in prepared["candidate"]["snapshot"]["workers"]
        }
        for request in fixture.requests:
            body = request["body"]
            key = "alpha" if body["model"].startswith("owned-alpha") else "beta"
            assert request["path"] == "/v1/chat/completions"
            assert body["stream"] is (key == "beta")
            assert body["max_tokens"] == 512
            assert not body.get("tools") and not body.get("functions")
            assert fingerprint(body["messages"]) == workers[key]["input_hash"]
            prompt = json.dumps(body["messages"])
            assert ("ALPHA_PRIVATE_SOURCE" if key == "alpha" else "BETA_PRIVATE_SOURCE") in prompt
            assert ("BETA_PRIVATE_SOURCE" if key == "alpha" else "ALPHA_PRIVATE_SOURCE") not in prompt
            assert "EXCLUDED_SIBLING_SOURCE" not in prompt
        summary = group(case, prepared["request_id"])
        assert summary["outcome_unknown"] is ambiguous
        assert summary["workers"][0]["report"] is not None
        if ambiguous:
            assert result["run"]["status"] == "failed"
            assert "OWNED_PRIVATE_503_BODY" not in json.dumps(result)
            post(case, case.path + "/preview", initial_config(case), 409)
        else:
            assert result["run"]["status"] == "succeeded"
            assert summary["workers"][1]["question"]["state"] == "pending"
            pi_call = next(row for row in result["calls"] if row["model_id"] == case.models["beta"]["id"])
            assert pi_call["input_tokens"] == 17 and pi_call["output_tokens"] == 12
            assert pi_call["error_detail"]["native_input_tokens"] == 14
            assert pi_call["error_detail"]["cache_read_tokens"] == 3
            assert pi_call["error_detail"]["cache_tokens_are_input_subset"] is True
        restart(case)
        assert get(case, case.path + f"/{prepared['request_id']}")["run_id"] == result["run"]["id"]
        assert len(fixture.requests) == 2
