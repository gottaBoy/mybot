from __future__ import annotations

import pytest

from workbench.execution_contracts import MODE_QUESTIONS, resolve_execution
from workbench.worker_questions import QuestionConfig, WorkerQuestionError


def test_question_execution_projection_is_schema_three():
    run = {
        "config": {
            "coordinator_model": "m",
            "researcher_model": "m",
            "reviewer_model": "m",
            "parallel": 1,
            "max_calls": 1,
            "max_output_tokens": 512,
            "call_timeout_seconds": 30,
            "minutes": 2,
        },
        "context": {
            "mode": MODE_QUESTIONS,
            "models": {
                "m": {
                    "id": "m", "name": "M", "kind": "chat_completions",
                    "endpoint": "http://127.0.0.1:9999/v1", "model": "fixture",
                    "key_env": "", "workspace": None,
                },
            },
            "question_run": {
                "config": {
                    "title": "Q", "objective": "Inspect evidence", "model_id": "m",
                    "files": [], "max_output_tokens": 512,
                    "call_timeout_seconds": 30, "minutes": 2,
                },
                "snapshot": {
                    "task": {
                        "id": "t", "project_id": "p", "title": "T",
                        "goal": "A valid task goal", "acceptance": "A valid acceptance",
                        "files": [], "created_at": "2026-01-01T00:00:00+00:00",
                    },
                    "project": {"id": "p", "name": "P", "goal": "", "notes": ""},
                    "model": {
                        "id": "m", "name": "M", "kind": "chat_completions",
                        "endpoint": "http://127.0.0.1:9999/v1", "model": "fixture",
                    },
                    "files": [], "input_hash": "0" * 64, "reply": None,
                },
                "stage": "initial",
                "candidate_hash": "1" * 64,
            },
            "hash": "1" * 64,
        },
    }
    projection = resolve_execution(run).projection()
    assert projection["schema_version"] == 3
    assert projection["harness"] == {"id": MODE_QUESTIONS, "version": 1}
    assert projection["actions"]["resume"] == "unsupported"


def test_question_config_rejects_unknown_fields_and_bad_budget():
    with pytest.raises(ValueError):
        QuestionConfig(
            title="Q", objective="Inspect evidence", model_id="m",
            unsupported=True,
        )
    with pytest.raises(ValueError):
        QuestionConfig(
            title="Q", objective="Inspect evidence", model_id="m",
            max_output_tokens=1,
        )
