"""Independent ADR-0042 HTTP/Engine checks using only owned model responses."""

from __future__ import annotations

import json
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError
from workbench.recovery import fingerprint


HEADERS = {"X-Workbench-Request": "1"}
QUESTION = {
    "type": "question",
    "question": "Which requirement should this research prioritize?",
    "reason": "The supplied evidence supports two distinct interpretations.",
}
REPORT = {"type": "report", "report": "Owned final evidence; human review remains required."}


class OwnedQuestionProvider:
    def __init__(self, outputs):
        self.outputs = list(outputs)
        self.requests = []

    async def complete(self, model, messages, max_tokens):
        index = len(self.requests)
        self.requests.append((dict(model), list(messages), max_tokens))
        if index >= len(self.outputs):
            raise AssertionError("An unauthorized extra provider request was attempted")
        value = self.outputs[index]
        if isinstance(value, Exception):
            raise value
        return {
            "text": value if isinstance(value, str) else json.dumps(value),
            "model": model["model"],
            "input_tokens": 19,
            "output_tokens": 11,
            "truncated": False,
        }


def post(case, path, body, expected=200):
    response = case.client.post(path, json=body, headers=HEADERS)
    assert response.status_code == expected, response.text
    return response.json()


def get(case, path):
    response = case.client.get(path)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture
def make_question_case(tmp_path):
    cases = []

    def create(outputs=(QUESTION, REPORT)):
        root = tmp_path / str(len(cases))
        workspace = root / "workspace"
        workspace.mkdir(parents=True)
        (workspace / "selected.md").write_text("SELECTED_FROZEN_SOURCE", encoding="utf-8")
        (workspace / "other.md").write_text("OTHER_UNSELECTED_SOURCE", encoding="utf-8")
        provider = OwnedQuestionProvider(outputs)
        settings = Settings(root / "data", workspace, poll_interval=0.01)
        app = create_app(settings, provider)
        client = TestClient(app)
        client.__enter__()
        case = SimpleNamespace(
            client=client, app=app, provider=provider, settings=settings, workspace=workspace,
        )
        cases.append(case)
        project = post(case, "/api/projects", {
            "name": "Independent C03 fixture", "directory": ".",
            "notes": "Owned temporary records; never a primary database.",
        }, 201)
        case.model = post(case, "/api/models", {
            "name": "Owned clarification model", "model": "owned-question-model",
            "endpoint": "http://127.0.0.1:9999/v1",
        }, 201)
        case.task = post(case, "/api/tasks", {
            "project_id": project["id"], "title": "Independent clarification",
            "goal": "Verify one explicit question and one separately authorized answer",
            "acceptance": "The final report requires a human decision",
            "files": ["selected.md", "other.md"],
        }, 201)
        case.path = f"/api/tasks/{case.task['id']}/question-runs"
        case.questions = f"/api/tasks/{case.task['id']}/questions"
        case.config = {
            "title": "Clarification researcher",
            "objective": "Inspect only the explicitly frozen selected file.",
            "model_id": case.model["id"], "files": ["selected.md"],
            "max_output_tokens": 512, "call_timeout_seconds": 30, "minutes": 2,
        }
        return case

    yield create
    for case in reversed(cases):
        case.client.__exit__(None, None, None)


def prepare_initial(case, request_id="independent-c03-initial"):
    candidate = post(case, case.path + "/preview", case.config)
    assert candidate["unit"] == "question_run_candidate"
    assert candidate["stage"] == "initial"
    return post(case, case.path + "/prepare", {
        **case.config, "request_id": request_id, "preview_hash": candidate["candidate_hash"],
    })


def execute(case, job):
    return post(case, case.path + f"/{job['request_id']}/execute", {
        "candidate_hash": job["candidate_hash"], "consent": True,
    })


def wait_run(case, run_id):
    deadline = time.monotonic() + 8
    detail = None
    while time.monotonic() < deadline:
        detail = get(case, f"/api/runs/{run_id}")
        if detail["run"]["status"] in {"succeeded", "failed", "canceled"}:
            return detail
        time.sleep(0.01)
    raise AssertionError(detail)


def ask(case):
    prepared = prepare_initial(case)
    assert case.provider.requests == []
    detail = wait_run(case, execute(case, prepared)["run_id"])
    assert detail["run"]["status"] == "succeeded"
    assert detail["run"]["source_run_id"] is None
    assert detail["artifacts"] == []
    result = detail["question_run"]["result"]
    assert result["type"] == "question"
    question = get(case, case.questions + f"/{result['question_id']}")
    assert question["state"] == "pending"
    assert question["source_run_id"] == detail["run"]["id"]
    assert question["source_call_id"] == detail["calls"][0]["id"]
    return prepared, detail, question


def answer_config():
    return {
        "answer": "Prioritize the verified evidence and preserve all unknowns.",
        "max_output_tokens": 768, "call_timeout_seconds": 30, "minutes": 2,
    }


def prepare_answer(case, question, request_id="independent-c03-answer"):
    body = answer_config()
    path = case.questions + f"/{question['id']}"
    candidate = post(case, path + "/preview-answer", body)
    assert candidate["stage"] == "answer"
    assert candidate["snapshot"]["reply"]["question_id"] == question["id"]
    return post(case, path + "/prepare-answer", {
        **body, "request_id": request_id, "preview_hash": candidate["candidate_hash"],
    })


def test_answer_uses_original_bodies_and_new_exact_once_run(make_question_case):
    case = make_question_case()
    prepared, source, question = ask(case)
    source_before = source["run"]
    frozen_hash = prepared["candidate"]["snapshot"]["input_hash"]
    assert fingerprint(case.provider.requests[0][1]) == frozen_hash
    (case.workspace / "selected.md").write_text("LATER_HOST_CONTENT", encoding="utf-8")
    reply = prepare_answer(case, question)
    assert len(case.provider.requests) == 1
    assert "SELECTED_FROZEN_SOURCE" not in json.dumps(reply)
    applied = execute(case, reply)
    result = wait_run(case, applied["run_id"])
    assert result["run"]["id"] != source["run"]["id"]
    assert result["run"]["source_run_id"] == source["run"]["id"]
    assert result["execution"]["schema_version"] == 3
    assert result["execution"]["harness"]["id"] == "question-worker-v1"
    assert result["run"]["status"] == "succeeded"
    assert result["question_run"]["result"]["type"] == "report"
    assert len(result["calls"]) == len(result["agents"]) == len(result["artifacts"]) == 1
    assert result["artifacts"][0]["kind"] == "report"
    assert result["artifacts"][0]["decision"] == "pending"
    assert get(case, f"/api/runs/{source['run']['id']}")["run"] == source_before
    assert get(case, case.questions + f"/{question['id']}")["state"] == "answered"
    prompt = json.dumps(case.provider.requests[1][1], ensure_ascii=False)
    assert "SELECTED_FROZEN_SOURCE" in prompt
    assert "LATER_HOST_CONTENT" not in prompt
    assert "OTHER_UNSELECTED_SOURCE" not in prompt
    assert answer_config()["answer"] in prompt and QUESTION["question"] in prompt
    assert fingerprint(case.provider.requests[1][1]) == reply["candidate"]["snapshot"]["input_hash"]
    replay = execute(case, reply)
    assert replay["run_id"] == applied["run_id"]
    assert len(case.provider.requests) == 2
    post(case, case.questions + f"/{question['id']}/preview-answer", answer_config(), 409)


def test_pending_question_blocks_c02_until_exact_dismiss_receipt(make_question_case):
    case = make_question_case()
    _, source, question = ask(case)
    current = get(case, case.path)
    assert current["question"]["id"] == question["id"]
    assert current["prepared"] is None
    blocked_config = {
        "workers": [{
            "key": key, "title": key.title(), "objective": "Inspect selected evidence only.",
            "model_id": case.model["id"], "files": [],
        } for key in ("alpha", "beta")],
        "parallel": 2, "max_output_tokens": 512, "call_timeout_seconds": 30, "minutes": 2,
    }
    post(case, f"/api/tasks/{case.task['id']}/worker-dispatches/preview", blocked_config, 409)
    body = {
        "request_id": "independent-c03-dismiss",
        "question_hash": question["question_hash"], "consent": True,
    }
    receipt = post(case, case.questions + f"/{question['id']}/dismiss", body)
    path = f"/api/tasks/{case.task['id']}/question-dismissals/{body['request_id']}"
    assert get(case, path) == receipt
    assert receipt["question_id"] == question["id"]
    assert get(case, case.path)["question"] is None
    assert post(case, case.questions + f"/{question['id']}/dismiss", body) == receipt
    post(case, f"/api/tasks/{case.task['id']}/worker-dispatches/preview", blocked_config)
    assert len(case.provider.requests) == 1
    assert get(case, f"/api/runs/{source['run']['id']}")["artifacts"] == []


@pytest.mark.parametrize("output", [
    '{"type":"report","report":"one","report":"two"}',
    '{"type":"question","question":"Which?","reason":"Why?","extra":true}',
    '```json\n{"type":"report","report":"Not an admitted envelope"}\n```',
])
def test_known_completed_invalid_output_does_not_become_processing_unknown(make_question_case, output):
    case = make_question_case([output])
    prepared = prepare_initial(case)
    detail = wait_run(case, execute(case, prepared)["run_id"])
    job = get(case, case.path + f"/{prepared['request_id']}")
    assert detail["run"]["status"] == "failed"
    assert detail["calls"][0]["status"] == "succeeded"
    assert job["run"]["outcome_unknown"] is False
    assert detail["artifacts"] == []
    assert get(case, case.path)["question"] is None
    prepare_initial(case, "independent-c03-after-known-error")
    assert len(case.provider.requests) == 1


def test_unknown_answer_remains_locked_after_restart_without_replay(make_question_case):
    case = make_question_case([QUESTION, ProviderError("provider_http_503")])
    _, _, question = ask(case)
    reply = prepare_answer(case, question)
    failed = wait_run(case, execute(case, reply)["run_id"])
    assert failed["run"]["status"] == "failed"
    original = get(case, case.path + f"/{reply['request_id']}")
    assert original["run"]["outcome_unknown"] is True, {
        "run": failed["run"]["error"],
        "calls": [(call["status"], call.get("error"), call.get("error_detail")) for call in failed["calls"]],
        "provider_requests": len(case.provider.requests),
    }
    case.client.__exit__(None, None, None)
    case.app = create_app(case.settings, case.provider)
    case.client = TestClient(case.app)
    case.client.__enter__()
    assert get(case, case.path + f"/{reply['request_id']}")["run"]["outcome_unknown"] is True
    post(case, case.path + f"/{reply['request_id']}/discard", {
        "candidate_hash": reply["candidate_hash"], "consent": True,
    }, 409)
    post(case, case.questions + f"/{question['id']}/dismiss", {
        "request_id": "independent-c03-bypass-dismiss",
        "question_hash": question["question_hash"], "consent": True,
    }, 409)
    post(case, case.path + "/preview", case.config, 409)
    assert len(case.provider.requests) == 2


def test_initial_prepare_replay_rejects_changed_input_with_old_hash(make_question_case):
    case = make_question_case()
    original = prepare_initial(case)
    post(case, case.path + "/prepare", {
        **case.config, "objective": "A different requirement must not inherit old consent.",
        "request_id": original["request_id"], "preview_hash": original["candidate_hash"],
    }, 409)
    assert get(case, case.path + f"/{original['request_id']}")["candidate"] == original["candidate"]
    assert case.provider.requests == []


def test_answer_prepare_replay_rejects_changed_answer_with_original_request(make_question_case):
    case = make_question_case()
    _, _, question = ask(case)
    original = prepare_answer(case, question)
    post(case, case.questions + f"/{question['id']}/prepare-answer", {
        **answer_config(), "answer": "A different answer cannot reuse the frozen request.",
        "request_id": original["request_id"], "preview_hash": original["candidate_hash"],
    }, 409)
    assert get(case, case.path + f"/{original['request_id']}")["candidate"] == original["candidate"]
    assert len(case.provider.requests) == 1


def test_dismissal_request_id_cannot_be_reused_for_new_job(make_question_case):
    case = make_question_case()
    _, _, question = ask(case)
    request_id = "independent-c03-shared-operation"
    post(case, case.questions + f"/{question['id']}/dismiss", {
        "request_id": request_id, "question_hash": question["question_hash"], "consent": True,
    })
    candidate = post(case, case.path + "/preview", case.config)
    post(case, case.path + "/prepare", {
        **case.config, "request_id": request_id, "preview_hash": candidate["candidate_hash"],
    }, 409)
    assert get(case, f"/api/tasks/{case.task['id']}/question-dismissals/{request_id}")["question_id"] == question["id"]
    assert len(case.provider.requests) == 1


def test_question_body_corruption_cannot_be_admitted_with_old_identity_hash(make_question_case):
    case = make_question_case()
    _, _, question = ask(case)
    with case.app.state.store.transaction() as db:
        db.execute(
            "UPDATE worker_questions SET question=? WHERE id=?",
            ("A body that was never returned by the recorded model Call.", question["id"]),
        )
    response = case.client.get(case.questions + f"/{question['id']}")
    assert response.status_code == 409
    post(case, case.questions + f"/{question['id']}/preview-answer", answer_config(), 409)
    assert len(case.provider.requests) == 1


@pytest.mark.parametrize("full_union", [False, True])
def test_selected_empty_file_and_full_union_preserve_snapshot_limits(make_question_case, full_union):
    case = make_question_case()
    if full_union:
        (case.workspace / "selected.md").write_text("A" * 32768, encoding="utf-8")
        (case.workspace / "other.md").write_text("B" * 32768, encoding="utf-8")
        case.config["files"] = ["selected.md", "other.md"]
    else:
        (case.workspace / "selected.md").write_text("", encoding="utf-8")
    job = prepare_initial(case)
    manifests = job["candidate"]["snapshot"]["files"]
    assert sum(item["bytes"] for item in manifests) == (65536 if full_union else 0)
    assert len(manifests) == (2 if full_union else 1)
    assert case.provider.requests == []
