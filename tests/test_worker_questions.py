from __future__ import annotations

import json
import sqlite3

import pytest

from workbench.worker_questions import WorkerQuestionError, parse_response


@pytest.mark.parametrize("value", [
    '{"type":"report","report":"   "}',
    '{"type":"report","report":""}',
    '{"type":"report","report":"ok","extra":1}',
    '{"type":"report","report":"ok","report":"other"}',
    '```json\n{"type":"report","report":"ok"}\n```',
])
def test_question_response_rejects_blank_duplicate_extra_and_fenced(value):
    with pytest.raises(WorkerQuestionError):
        parse_response(value)


def test_question_response_allows_maximum_report_body_with_bounded_envelope():
    body = "x" * 32768
    parsed = parse_response(json.dumps({"type": "report", "report": body}))
    assert parsed["report"] == body


def test_answer_response_rejects_second_question():
    with pytest.raises(WorkerQuestionError):
        parse_response(
            '{"type":"question","question":"Need more","reason":"Missing context"}',
            answer=True,
        )


def test_response_rejects_surrogate_nul_and_truncated_envelope():
    for value in (
        '{"type":"report","report":"\\u0000"}',
        '{"type":"report","report":"\\ud800"}',
        '{"type":"report","report":"unterminated"',
    ):
        with pytest.raises(WorkerQuestionError):
            parse_response(value)


def test_question_public_state_is_narrow():
    from workbench.worker_questions import QuestionConfig

    config = QuestionConfig(
        title="Question",
        objective="Inspect the selected source",
        model_id="model-1",
    )
    assert set(config.model_dump()) == {
        "title", "objective", "model_id", "files",
        "max_output_tokens", "call_timeout_seconds", "minutes",
    }


def test_question_tables_are_additive_and_start_empty(tmp_path):
    from workbench.store import Store

    store = Store(tmp_path / "data")
    with sqlite3.connect(store.path) as db:
        for table in ("question_run_jobs", "worker_questions", "worker_question_dismissals"):
            assert db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] == 0


def test_zero_byte_selected_source_is_valid_and_keeps_zero_manifest(tmp_path):
    from workbench.store import Store
    from workbench.worker_questions import QuestionConfig, WorkerQuestionService

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "empty.md").write_text("", encoding="utf-8")
    store = Store(tmp_path / "data")
    project = store.add("projects", {
        "name": "Empty source", "goal": "", "directory": ".", "notes": "",
    }, "project.created")
    model = store.add("models", {
        "name": "Fixture", "kind": "chat_completions",
        "endpoint": "http://127.0.0.1:9999/v1", "model": "fixture", "key_env": "",
    }, "model.created")
    task = store.add("tasks", {
        "project_id": project["id"], "title": "Question", "goal": "Inspect empty source",
        "acceptance": "The empty file remains explicit", "files": ["empty.md"],
    }, "task.created")
    service = WorkerQuestionService(store, workspace)
    candidate = service.preview(task["id"], QuestionConfig(
        title="Empty source question", objective="Inspect the selected empty file",
        model_id=model["id"], files=["empty.md"],
    ))
    assert candidate["snapshot"]["files"] == [{
        "path": "empty.md", "bytes": 0,
        "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    }]
