"""Durable two-worker question groups with one separately authorized answer each."""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
from contextlib import closing, contextmanager
import sqlite3
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .bounded_workers import (
    WorkerInput, _execution_model, _public_model, _safe_file, _unknown_call,
)
from .context import snapshot_files
from .execution_contracts import resolve_execution
from .provider import key_available
from .recovery import fingerprint
from .store import decode, dump, now, uid
from .task_plan_scope import current_scope, require_scope
from .task_plans import require_dependencies
from .task_artifacts import artifact_record
from .task_turns import TaskTurnError, TaskTurnService
from .worker_questions import (
    AnswerPreview, SYSTEM,
    WorkerQuestionError, parse_response,
)


MODE = "question-workers-v1"
TERMINAL = {"succeeded", "failed", "canceled"}
REQUEST = re.compile(r"[A-Za-z0-9_-]{8,100}")
HASH = re.compile(r"[0-9a-f]{64}")
JOB_METADATA = (
    "request_id", "group_request_id", "task_id", "stage", "candidate_hash", "input_hash",
    "projection", "projection_hash", "run_hash", "integrity_valid", "state", "run_id", "created_at", "outcome_unknown",
)


class QuestionDispatchError(ValueError):
    def __init__(self, code: str, status: int = 409):
        self.code, self.status = code, status
        super().__init__(code)


class QuestionDispatchConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    workers: list[WorkerInput] = Field(min_length=2, max_length=2)
    parallel: int = Field(default=2, ge=1, le=2)
    max_output_tokens: int = Field(default=1800, ge=256, le=8192)
    call_timeout_seconds: int = Field(default=120, ge=10, le=180)
    minutes: int = Field(default=5, ge=1, le=10)

    @model_validator(mode="after")
    def unique_workers(self):
        if len({worker.key for worker in self.workers}) != len(self.workers):
            raise ValueError("question_dispatch_keys_duplicate")
        if len(set().union(*(set(worker.files) for worker in self.workers))) > 10:
            raise ValueError("question_dispatch_files_limit")
        return self


class AnswerConfig(QuestionDispatchConfig):
    workers: list[WorkerInput] = Field(min_length=1, max_length=1)
    parallel: int = Field(default=1, ge=1, le=1)


class QuestionDispatchPrepare(QuestionDispatchConfig):
    request_id: str = Field(pattern=r"^[A-Za-z0-9_-]{8,100}$")
    preview_hash: str = Field(pattern=r"^[0-9a-f]{64}$")


def _load(raw):
    try:
        value = json.loads(raw)
        if not isinstance(value, dict):
            raise ValueError()
        return value
    except (ValueError, TypeError) as exc:
        raise QuestionDispatchError("question_dispatch_ledger_invalid") from exc


def _fail(code="question_dispatch_receipt_inconsistent"):
    raise QuestionDispatchError(code)


def public_candidate(candidate):
    return {key: candidate[key] for key in (
        "schema_version", "unit", "task_id", "stage", "config", "snapshot", "candidate_hash",
    )}


def _messages(candidate, worker):
    bank = {record["path"]: record for record in candidate["source_files"]}
    files = "\n\n".join(
        f"FILE {path}\n{bank[path]['content']}\nEND FILE" for path in worker["files"]
    )
    task, project = candidate["snapshot"]["task"], candidate["snapshot"]["project"]
    user = (
        f"Task title: {task['title']}\nTask goal: {task['goal']}\n"
        f"Task acceptance: {task['acceptance']}\nProject notes: {project['notes']}\n"
        f"Worker title: {worker['title']}\nWorker objective: {worker['objective']}\n"
        f"Selected files:\n{files}"
    )
    reply = candidate["snapshot"]["reply"]
    if reply is not None:
        user += (
            "\n\nA human answered the worker's exact question.\n"
            f"QUESTION: {reply['question']}\nREASON: {reply['reason']}\n"
            f"ANSWER: {reply['answer']}\n"
            "Return a report only; a second question is invalid."
        )
    return [{"role": "system", "content": SYSTEM}, {"role": "user", "content": user}]


def _seal(candidate):
    candidate["candidate_hash"] = fingerprint({
        key: value for key, value in candidate.items() if key != "candidate_hash"
    })
    verify_candidate(candidate)
    return candidate


def verify_candidate(candidate):
    try:
        _verify_candidate(candidate)
    except QuestionDispatchError:
        raise
    except (ValueError, TypeError, KeyError, AttributeError, UnicodeError) as exc:
        raise QuestionDispatchError("question_dispatch_candidate_invalid") from exc


def _verify_candidate(candidate):
    if (
        not isinstance(candidate, dict)
        or set(candidate) != {
            "schema_version", "unit", "task_id", "stage", "config", "snapshot",
            "candidate_hash", "project", "workers", "source_files",
        }
        or type(candidate["schema_version"]) is not int or candidate["schema_version"] != 1
        or candidate["unit"] != "question_dispatch_candidate"
        or candidate["stage"] not in {"initial", "answer"}
        or fingerprint({key: value for key, value in candidate.items() if key != "candidate_hash"})
        != candidate["candidate_hash"]
    ):
        _fail("question_dispatch_candidate_invalid")
    if len(dump(candidate).encode("utf-8", "strict")) > 131072:
        _fail("question_dispatch_candidate_too_large")
    schema = AnswerConfig if candidate["stage"] == "answer" else QuestionDispatchConfig
    config = schema.model_validate(candidate["config"])
    if config.model_dump() != candidate["config"]:
        _fail("question_dispatch_config_invalid")
    snapshot = candidate["snapshot"]
    if set(snapshot) not in (
        {"task", "project", "workers", "reply"},
        {"task", "project", "workers", "reply", "task_plan_scope"},
    ):
        _fail()
    task, project = snapshot["task"], candidate["project"]
    if (
        set(task) != {"id", "project_id", "title", "goal", "acceptance", "files", "created_at"}
        or any(not isinstance(task[key], str) for key in set(task) - {"files"})
        or not isinstance(task["files"], list) or len(task["files"]) > 10
        or any(not isinstance(path, str) for path in task["files"])
        or len(set(task["files"])) != len(task["files"])
        or task["id"] != candidate["task_id"]
        or set(project) != {"id", "name", "goal", "directory", "notes", "created_at"}
        or task["project_id"] != project["id"]
        or snapshot["project"] != {key: project[key] for key in ("id", "name", "goal", "notes")}
    ):
        _fail()
    bank = candidate["source_files"]
    if not isinstance(bank, list) or len(bank) > 10:
        _fail()
    paths = []
    for record in bank:
        if (
            set(record) != {"path", "bytes", "content"}
            or not isinstance(record["path"], str) or not isinstance(record["content"], str)
            or "\x00" in record["content"] or type(record["bytes"]) is not int
            or record["bytes"] != len(record["content"].encode("utf-8", "strict"))
            or not 0 <= record["bytes"] <= 32768
        ):
            _fail("question_dispatch_source_invalid")
        paths.append(record["path"])
    if (
        len(set(paths)) != len(paths) or sum(item["bytes"] for item in bank) > 65536
        or set(paths) != set().union(*(set(worker.files) for worker in config.workers))
        or not set(paths) <= set(task["files"])
    ):
        _fail("question_dispatch_source_invalid")
    if len(candidate["workers"]) != len(config.workers) or len(snapshot["workers"]) != len(config.workers):
        _fail()
    by_path = {record["path"]: record for record in bank}
    for selected, worker, public in zip(config.workers, candidate["workers"], snapshot["workers"]):
        if (
            set(worker) != {"key", "title", "objective", "model_id", "model", "files", "input_hash"}
            or any(worker[key] != getattr(selected, key) for key in ("key", "title", "objective", "model_id", "files"))
            or set(worker["model"]) != {"id", "kind", "endpoint", "model", "key_env", "workspace", "name"}
            or worker["model"]["id"] != selected.model_id
            or worker["model"]["kind"] not in {"chat_completions", "codex_cli", "pi_sdk"}
            or set(public) != {"key", "title", "objective", "model", "files", "input_hash"}
            or public != {
                "key": selected.key, "title": selected.title, "objective": selected.objective,
                "model": _public_model(worker["model"]),
                "files": [_safe_file(by_path[path]) for path in selected.files],
                "input_hash": worker["input_hash"],
            }
            or worker["input_hash"] != fingerprint(_messages(candidate, worker))
        ):
            _fail("question_dispatch_input_inconsistent")
    reply = snapshot["reply"]
    if candidate["stage"] == "initial":
        if reply is not None:
            _fail()
    else:
        if not isinstance(reply, dict) or set(reply) != {
            "question_id", "question_hash", "group_request_id", "source_run_id",
            "source_attempt_id", "source_agent_id", "source_call_id", "worker_key",
            "question", "reason", "answer",
        }:
            _fail("question_dispatch_reply_invalid")
        AnswerPreview.model_validate({
            "answer": reply["answer"],
            **{key: candidate["config"][key] for key in (
                "max_output_tokens", "call_timeout_seconds", "minutes",
            )},
        })
        if reply["worker_key"] != config.workers[0].key:
            _fail("question_dispatch_reply_invalid")


def run_resources(config):
    first = config["workers"][0]["model_id"]
    return {
        "coordinator_model": first, "researcher_model": first, "reviewer_model": first,
        "parallel": config["parallel"], "max_calls": len(config["workers"]),
        **{key: config[key] for key in ("max_output_tokens", "call_timeout_seconds", "minutes")},
    }


def _context(candidate, dependencies):
    value = {
        "mode": MODE, "goal": candidate["snapshot"]["task"]["goal"],
        "acceptance": candidate["snapshot"]["task"]["acceptance"],
        "notes": candidate["snapshot"]["project"]["notes"], "text": "",
        "evidence": [{"path": record["path"], "bytes": record["bytes"]}
                     for record in candidate["source_files"]],
        "hash": candidate["candidate_hash"],
        "models": {worker["model_id"]: worker["model"] for worker in candidate["workers"]},
        "question_dispatch": {key: candidate[key] for key in ("stage", "config", "snapshot", "candidate_hash")},
    }
    if "task_plan_scope" in candidate["snapshot"]:
        value["task_plan_scope"] = candidate["snapshot"]["task_plan_scope"]
    if dependencies is not None:
        value["task_dependencies"] = dependencies
    return value


def _run_hash(run):
    return fingerprint({key: run[key] for key in (
        "id", "task_id", "request_id", "source_run_id", "run_kind", "config", "context",
    )})


def run_candidate(db, run):
    job = db.execute("SELECT * FROM question_dispatch_jobs WHERE run_id=?", (run["id"],)).fetchone()
    if (
        job is None or job["state"] != "applied"
        or job["task_id"] != run["task_id"] or job["request_id"] != run["request_id"]
        or run.get("run_kind") != "execution" or job["run_hash"] != _run_hash(run)
    ):
        _fail()
    candidate = _load(job["candidate"])
    verify_candidate(candidate)
    if (
        not job["integrity_valid"] or _load(job["projection"]) != public_candidate(candidate)
        or job["projection_hash"] != fingerprint(public_candidate(candidate))
    ):
        _fail("question_dispatch_projection_inconsistent")
    expected = _context(candidate, run["context"].get("task_dependencies"))
    source = candidate["snapshot"]["reply"]["source_run_id"] if job["stage"] == "answer" else None
    if (
        candidate["task_id"] != job["task_id"] or candidate["stage"] != job["stage"]
        or candidate["candidate_hash"] != job["candidate_hash"]
        or run["context"] != expected or run["config"] != run_resources(candidate["config"])
        or run.get("source_run_id") != source
        or (job["stage"] == "initial" and job["group_request_id"] != job["request_id"])
        or (job["stage"] == "answer" and job["group_request_id"] != candidate["snapshot"]["reply"]["group_request_id"])
    ):
        _fail()
    resolve_execution(run)
    return candidate, job


def _question_hash(row):
    return fingerprint({key: row[key] for key in (
        "id", "task_id", "group_request_id", "worker_key", "source_run_id",
        "source_attempt_id", "source_agent_id", "source_call_id", "input_hash",
        "model_id", "question", "reason",
    )})


def _question_public(row):
    return {"schema_version": 1, "unit": "dispatch_question", **{
        key: row[key] for key in (
            "id", "task_id", "group_request_id", "question_hash", "worker_key",
            "source_run_id", "source_attempt_id", "source_agent_id", "source_call_id",
            "input_hash", "model_id", "question", "reason", "state",
            "answer_request_id", "answer_run_id", "created_at", "answered_at", "dismissed_at",
        )
    }}


def _result(row):
    return _load(row["result"]) if row["result"] is not None else None


def _attempt_public(row):
    value = {key: row[key] for key in (
        "id", "request_id", "group_request_id", "task_id", "run_id", "worker_key",
        "attempt", "input_hash", "model_id", "status", "owner_instance_id",
        "agent_id", "call_id", "error", "created_at", "claimed_at", "started_at", "ended_at",
    )}
    return {**value, "result": _result(row), "outcome_unknown": bool(row["outcome_unknown"])}


def _result_hash(row, result, response_hash, report_sha256, report_bytes, report_record_hash):
    return fingerprint({
        **{key: row[key] for key in (
            "id", "request_id", "group_request_id", "task_id", "run_id", "worker_key",
            "attempt", "input_hash", "model_id", "agent_id", "call_id",
        )},
        "result": result, "response_hash": response_hash, "report_sha256": report_sha256,
        "report_bytes": report_bytes, "report_record_hash": report_record_hash,
    })


def _verify_result_metadata(row, result):
    if (
        not row["integrity_valid"] or not isinstance(row["response_hash"], str)
        or not HASH.fullmatch(row["response_hash"])
        or row["result_hash"] != _result_hash(
            row, result, row["response_hash"], row["report_sha256"],
            row["report_bytes"], row["report_record_hash"],
        )
    ):
        _fail("question_dispatch_result_inconsistent")
    if result.get("type") == "report":
        if (
            not isinstance(row["report_sha256"], str) or not HASH.fullmatch(row["report_sha256"])
            or type(row["report_bytes"]) is not int or not 1 <= row["report_bytes"] <= 32768
            or not isinstance(row["report_record_hash"], str) or not HASH.fullmatch(row["report_record_hash"])
        ):
            _fail("question_dispatch_report_inconsistent")
    elif any(row[key] is not None for key in ("report_sha256", "report_bytes", "report_record_hash")):
        _fail("question_dispatch_result_inconsistent")


def job_unknown(db, job):
    return bool(
        job["outcome_unknown"]
        or db.execute("SELECT 1 FROM question_dispatch_attempts WHERE request_id=? AND outcome_unknown=1",
                      (job["request_id"],)).fetchone()
        or any(call["status"] == "running" and db.execute(
            "SELECT status FROM runs WHERE id=?", (job["run_id"],),
        ).fetchone()["status"] in TERMINAL or _unknown_call(call) for call in db.execute(
            "SELECT * FROM calls WHERE run_id=?", (job["run_id"],),
        ))
    )


def _validated_attempts(db, job, candidate, *, metadata=False):
    rows = list(db.execute("SELECT * FROM question_dispatch_attempts WHERE request_id=?", (job["request_id"],)))
    if job["state"] != "applied":
        if rows or job["run_id"] is not None or job["outcome_unknown"]:
            _fail()
        return []
    run = decode(db.execute("SELECT * FROM runs WHERE id=?", (job["run_id"],)).fetchone())
    if run is None:
        _fail()
    if metadata:
        _metadata_run_candidate(run, job, candidate)
        admitted = candidate
    else:
        admitted, _ = run_candidate(db, run)
    if admitted != candidate:
        _fail()
    by_key = {row["worker_key"]: row for row in rows}
    if len(rows) != len(candidate["workers"]) or len(by_key) != len(rows):
        _fail()
    ordered, agents, calls, artifacts, questions = [], set(), set(), set(), set()
    for worker in candidate["workers"]:
        row = by_key.get(worker["key"])
        if (
            row is None or not row["integrity_valid"]
            or row["task_id"] != job["task_id"] or row["run_id"] != job["run_id"]
            or row["group_request_id"] != job["group_request_id"]
            or row["attempt"] != 1 or row["input_hash"] != worker["input_hash"]
            or row["model_id"] != worker["model_id"]
        ):
            _fail()
        agent_fields = "id,run_id,step_key,role,title,objective,model_id,status" if metadata else "*"
        agent = db.execute(f"SELECT {agent_fields} FROM agents WHERE id=?", (row["agent_id"],)).fetchone() if row["agent_id"] else None
        call = db.execute("SELECT * FROM calls WHERE id=?", (row["call_id"],)).fetchone() if row["call_id"] else None
        if row["agent_id"]:
            if (
                agent is None or agent["run_id"] != run["id"] or agent["step_key"] != f"worker-{worker['key']}"
                or agent["role"] != "researcher" or agent["model_id"] != worker["model_id"]
                or agent["title"] != worker["title"] or agent["objective"] != worker["objective"]
                or not row["owner_instance_id"] or row["claimed_at"] is None
            ):
                _fail("question_dispatch_agent_inconsistent")
            agents.add(agent["id"])
        elif call or row["result"] is not None or row["status"] == "running":
            _fail()
        if row["call_id"]:
            if (
                call is None or call["run_id"] != run["id"] or call["agent_id"] != row["agent_id"]
                or call["model_id"] != worker["model_id"] or call["attempt"] != 1
                or call["requested_model"] != worker["model"]["model"]
                or row["started_at"] is None
            ):
                _fail("question_dispatch_call_inconsistent")
            calls.add(call["id"])
        result = _result(row)
        if result is not None:
            _verify_result_metadata(row, result)
            if (
                row["status"] != "succeeded" or not agent or not call
                or agent["status"] != "succeeded" or call["status"] != "succeeded"
                or _unknown_call(call) or row["outcome_unknown"] or row["ended_at"] is None
            ):
                _fail("question_dispatch_result_inconsistent")
            parsed = None
            if not metadata:
                try:
                    parsed = parse_response(agent["output"], answer=job["stage"] == "answer")
                    if hashlib.sha256(agent["output"].encode("utf-8", "strict")).hexdigest() != row["response_hash"]:
                        _fail("question_dispatch_result_inconsistent")
                except WorkerQuestionError as exc:
                    raise QuestionDispatchError("question_dispatch_result_inconsistent") from exc
            if result.get("type") == "report" and set(result) == {"type", "artifact_id"}:
                artifact_fields = "id,run_id,agent_id,title,kind,decision,source_artifact_id,created_at" if metadata else "*"
                artifact = db.execute(f"SELECT {artifact_fields} FROM artifacts WHERE id=?", (result["artifact_id"],)).fetchone()
                if (
                    artifact is None or artifact["run_id"] != run["id"]
                    or artifact["agent_id"] != row["agent_id"] or artifact["kind"] != "report"
                    or artifact["title"] != worker["title"]
                    or not metadata and parsed != {"type": "report", "report": artifact["content"]}
                    or artifact["decision"] not in {"pending", "accepted", "changes_requested"}
                ):
                    _fail("question_dispatch_report_inconsistent")
                if not metadata:
                    raw = artifact["content"].encode("utf-8", "strict")
                    if (
                        row["report_sha256"] != hashlib.sha256(raw).hexdigest() or row["report_bytes"] != len(raw)
                        or row["report_record_hash"] != artifact_record({**dict(artifact), "task_id": job["task_id"]})["sha256"]
                    ):
                        _fail("question_dispatch_report_inconsistent")
                artifacts.add(artifact["id"])
            elif result.get("type") == "question" and set(result) == {"type", "question_id"} and job["stage"] == "initial":
                question = db.execute("SELECT * FROM dispatch_questions WHERE id=?", (result["question_id"],)).fetchone()
                if (
                    question is None or question["task_id"] != job["task_id"]
                    or question["group_request_id"] != job["request_id"] or question["worker_key"] != worker["key"]
                    or question["source_run_id"] != run["id"] or question["source_attempt_id"] != row["id"]
                    or question["source_agent_id"] != row["agent_id"] or question["source_call_id"] != row["call_id"]
                    or question["input_hash"] != row["input_hash"] or question["model_id"] != row["model_id"]
                    or question["question_hash"] != _question_hash(question)
                    or not metadata and parsed != {"type": "question", "question": question["question"], "reason": question["reason"]}
                ):
                    _fail("question_dispatch_question_inconsistent")
                questions.add(question["id"])
            else:
                _fail("question_dispatch_result_inconsistent")
        elif row["status"] == "succeeded" or any(row[key] is not None for key in (
            "response_hash", "result_hash", "report_sha256", "report_bytes", "report_record_hash",
        )):
            _fail("question_dispatch_result_inconsistent")
        ordered.append(row)
    for table, expected in (("agents", agents), ("calls", calls), ("artifacts", artifacts)):
        actual = {row["id"] for row in db.execute(f"SELECT id FROM {table} WHERE run_id=?", (run["id"],))}
        if actual != expected:
            _fail("question_dispatch_ledger_inconsistent")
    actual_questions = {row["id"] for row in db.execute(
        "SELECT id FROM dispatch_questions WHERE source_run_id=?", (run["id"],),
    )}
    if actual_questions != questions:
        _fail("question_dispatch_ledger_inconsistent")
    return ordered


def _base_job(db, job):
    if job is None:
        _fail()
    if db.execute("SELECT 1 FROM dispatch_question_dismissals WHERE request_id=?", (job["request_id"],)).fetchone():
        _fail("question_dispatch_request_conflict")
    candidate = _load(job["candidate"])
    verify_candidate(candidate)
    if (
        not job["integrity_valid"] or _load(job["projection"]) != public_candidate(candidate)
        or fingerprint(public_candidate(candidate)) != job["projection_hash"]
    ):
        _fail("question_dispatch_projection_inconsistent")
    if (
        job["task_id"] != candidate["task_id"] or job["stage"] != candidate["stage"]
        or job["candidate_hash"] != candidate["candidate_hash"]
        or (job["stage"] == "initial" and job["group_request_id"] != job["request_id"])
        or (job["stage"] == "answer" and job["group_request_id"] != candidate["snapshot"]["reply"]["group_request_id"])
    ):
        _fail()
    return candidate, _validated_attempts(db, job, candidate)


def _metadata_candidate(job):
    """Admit the persisted public projection without touching its private bank."""
    try:
        candidate = _load(job["projection"])
        if (
            not job["integrity_valid"] or fingerprint(candidate) != job["projection_hash"]
            or set(candidate) != {"schema_version", "unit", "task_id", "stage", "config", "snapshot", "candidate_hash"}
            or type(candidate["schema_version"]) is not int or candidate["schema_version"] != 1
            or candidate["unit"] != "question_dispatch_candidate"
            or candidate["task_id"] != job["task_id"] or candidate["stage"] != job["stage"]
            or candidate["candidate_hash"] != job["candidate_hash"]
            or not HASH.fullmatch(candidate["candidate_hash"])
        ):
            _fail("question_dispatch_projection_inconsistent")
        config_type = QuestionDispatchConfig if candidate["stage"] == "initial" else AnswerConfig
        if candidate["stage"] not in {"initial", "answer"}:
            _fail()
        config = config_type.model_validate(candidate["config"])
        if config.model_dump() != candidate["config"]:
            _fail()
        snapshot = candidate["snapshot"]
        if set(snapshot) not in (
            {"task", "project", "workers", "reply"},
            {"task", "project", "workers", "reply", "task_plan_scope"},
        ):
            _fail()
        task, project = snapshot["task"], snapshot["project"]
        if (
            set(task) != {"id", "project_id", "title", "goal", "acceptance", "files", "created_at"}
            or any(not isinstance(task[key], str) for key in set(task) - {"files"})
            or not isinstance(task["files"], list) or len(set(task["files"])) != len(task["files"])
            or task["id"] != job["task_id"] or set(project) != {"id", "name", "goal", "notes"}
            or any(not isinstance(item, str) for item in project.values())
            or task["project_id"] != project["id"] or len(snapshot["workers"]) != len(config.workers)
        ):
            _fail()
        workers, manifests = [], {}
        for selected, public in zip(config.workers, snapshot["workers"]):
            if (
                set(public) != {"key", "title", "objective", "model", "files", "input_hash"}
                or any(public[key] != getattr(selected, key) for key in ("key", "title", "objective"))
                or set(public["model"]) != {"id", "name", "kind", "endpoint", "model"}
                or public["model"]["id"] != selected.model_id
                or public["model"]["kind"] not in {"chat_completions", "codex_cli", "pi_sdk"}
                or not HASH.fullmatch(public["input_hash"])
                or [item["path"] for item in public["files"]] != selected.files
            ):
                _fail()
            for manifest in public["files"]:
                if (
                    set(manifest) != {"path", "bytes", "sha256"}
                    or type(manifest["bytes"]) is not int or not 0 <= manifest["bytes"] <= 32768
                    or not HASH.fullmatch(manifest["sha256"]) or manifest["path"] not in task["files"]
                    or manifest["path"] in manifests and manifests[manifest["path"]] != manifest
                ):
                    _fail()
                manifests[manifest["path"]] = manifest
            workers.append({**selected.model_dump(), "model": public["model"], "input_hash": public["input_hash"]})
        if sum(item["bytes"] for item in manifests.values()) > 65536:
            _fail()
        reply = snapshot["reply"]
        if candidate["stage"] == "initial":
            if reply is not None or job["group_request_id"] != job["request_id"]:
                _fail()
        elif (
            not isinstance(reply, dict) or set(reply) != {
                "question_id", "question_hash", "group_request_id", "source_run_id", "source_attempt_id",
                "source_agent_id", "source_call_id", "worker_key", "question", "reason", "answer",
            }
            or reply["group_request_id"] != job["group_request_id"]
            or reply["worker_key"] != workers[0]["key"]
        ):
            _fail()
        paths = sorted(manifests) if candidate["stage"] == "initial" else config.workers[0].files
        return {**candidate, "workers": workers, "project": project,
                "source_files": [manifests[path] for path in paths]}
    except QuestionDispatchError:
        raise
    except (TypeError, ValueError, KeyError, AttributeError) as exc:
        raise QuestionDispatchError("question_dispatch_projection_inconsistent") from exc


def _metadata_run_candidate(run, job, candidate):
    if (
        run["task_id"] != job["task_id"] or run["request_id"] != job["request_id"]
        or run["run_kind"] != "execution" or job["state"] != "applied"
        or run["id"] != job["run_id"] or run["config"] != run_resources(candidate["config"])
        or job["run_hash"] != _run_hash(run)
        or run.get("source_run_id") != (
            candidate["snapshot"]["reply"]["source_run_id"] if candidate["stage"] == "answer" else None
        )
    ):
        _fail()
    binding = resolve_execution(run)
    if binding.mode != MODE:
        _fail()
    expected = _context(candidate, run["context"].get("task_dependencies"))
    expected["models"] = run["context"]["models"]
    if run["context"] != expected:
        _fail("question_dispatch_run_inconsistent")
    for worker in candidate["workers"]:
        if _public_model(binding.model(worker["model_id"]).model) != worker["model"]:
            _fail("question_dispatch_model_inconsistent")


def _metadata_job(db, job):
    candidate = _metadata_candidate(job)
    if db.execute("SELECT 1 FROM dispatch_question_dismissals WHERE request_id=?", (job["request_id"],)).fetchone():
        _fail("question_dispatch_request_conflict")
    return candidate, _validated_attempts(db, job, candidate, metadata=True)


def _validate_answer_source(db, job, candidate, initial, initial_candidate, initial_attempts):
    reply = candidate["snapshot"]["reply"]
    question = db.execute("SELECT * FROM dispatch_questions WHERE id=?", (reply["question_id"],)).fetchone()
    if question is None or question["group_request_id"] != initial["request_id"]:
        _fail("question_dispatch_source_inconsistent")
    attempt = next((row for row in initial_attempts if row["id"] == question["source_attempt_id"]), None)
    selected = next((worker for worker in initial_candidate["workers"] if worker["key"] == question["worker_key"]), None)
    expected_reply = {
        **{key: question[key] for key in (
            "question_hash", "group_request_id", "source_run_id", "source_attempt_id",
            "source_agent_id", "source_call_id", "worker_key", "question", "reason",
        )}, "question_id": question["id"], "answer": reply["answer"],
    }
    frozen = candidate["workers"][0]
    if (
        attempt is None or selected is None or _result(attempt) != {"type": "question", "question_id": question["id"]}
        or reply != expected_reply or initial["run_id"] != reply["source_run_id"]
        or any(frozen[key] != selected[key] for key in set(selected) - {"input_hash"})
        or candidate["snapshot"]["task"] != initial_candidate["snapshot"]["task"]
        or candidate["project"] != initial_candidate["project"]
        or candidate["snapshot"].get("task_plan_scope") != initial_candidate["snapshot"].get("task_plan_scope")
        or candidate["source_files"] != [
            record for path in selected["files"] for record in initial_candidate["source_files"]
            if record["path"] == path
        ]
        or any(candidate["config"]["workers"][0][key] != initial_candidate["config"]["workers"][
            next(index for index, item in enumerate(initial_candidate["workers"]) if item["key"] == selected["key"])
        ][key] for key in ("key", "title", "objective", "model_id", "files"))
    ):
        _fail("question_dispatch_source_inconsistent")
    if job["state"] == "applied":
        if (
            question["state"] != "answered" or question["answer_request_id"] != job["request_id"]
            or question["answer_run_id"] != job["run_id"] or question["answered_at"] is None
        ):
            _fail("question_dispatch_source_inconsistent")
    return question


def _group_ledger(db, group_id, *, metadata=False):
    fields = ",".join(JOB_METADATA) if metadata else "*"
    base_job = _metadata_job if metadata else _base_job
    initial = db.execute(f"SELECT {fields} FROM question_dispatch_jobs WHERE request_id=?", (group_id,)).fetchone()
    if initial is None or initial["stage"] != "initial" or initial["state"] != "applied":
        _fail("question_dispatch_group_unavailable")
    candidate, attempts = base_job(db, initial)
    jobs = list(db.execute(f"SELECT {fields} FROM question_dispatch_jobs WHERE group_request_id=? ORDER BY rowid", (group_id,)))
    answers = {}
    for job in jobs:
        if job["request_id"] == group_id:
            continue
        if job["stage"] != "answer" or job["task_id"] != initial["task_id"]:
            _fail()
        answer_candidate, answer_attempts = base_job(db, job)
        question = _validate_answer_source(db, job, answer_candidate, initial, candidate, attempts)
        if job["state"] == "applied":
            if question["id"] in answers:
                _fail("question_dispatch_answer_duplicate")
            answers[question["id"]] = (job, answer_candidate, answer_attempts)
    questions = list(db.execute("SELECT * FROM dispatch_questions WHERE group_request_id=?", (group_id,)))
    expected_questions = {
        result["question_id"] for attempt in attempts
        if (result := _result(attempt)) is not None and result["type"] == "question"
    }
    if {question["id"] for question in questions} != expected_questions:
        _fail("question_dispatch_question_inconsistent")
    for question in questions:
        if question["state"] == "answered":
            if question["id"] not in answers or question["dismissed_at"] is not None:
                _fail()
        elif question["state"] == "pending":
            if any(question[key] is not None for key in ("answer_request_id", "answer_run_id", "answered_at", "dismissed_at")):
                _fail()
        elif question["state"] == "dismissed":
            receipts = list(db.execute(
                "SELECT * FROM dispatch_question_dismissals WHERE question_id=?", (question["id"],),
            ))
            if (
                len(receipts) != 1 or question["dismissed_at"] is None
                or any(question[key] is not None for key in ("answer_request_id", "answer_run_id", "answered_at"))
                or any(receipts[0][key] != question[key] for key in ("task_id", "group_request_id", "question_hash"))
                or receipts[0]["state"] != "applied"
            ):
                _fail()
        else:
            _fail()
    if len(answers) > 2 or sum(len(rows) for _, _, rows in answers.values()) + len(attempts) > 4:
        _fail("question_dispatch_call_limit")
    return initial, candidate, attempts, jobs, answers


def public_job(db, job):
    candidate, attempts = _base_job(db, job)
    if job["state"] == "applied" or job["stage"] == "answer":
        _group_ledger(db, job["group_request_id"])
    run = None
    if job["run_id"] is not None:
        row = db.execute("SELECT * FROM runs WHERE id=?", (job["run_id"],)).fetchone()
        run = {key: row[key] for key in ("id", "status", "error")}
        run["outcome_unknown"] = job_unknown(db, job)
    return {
        "schema_version": 1, "unit": "question_dispatch_job",
        **{key: job[key] for key in (
            "request_id", "group_request_id", "task_id", "stage", "candidate_hash", "state", "run_id", "created_at",
        )},
        "candidate": public_candidate(candidate), "run": run,
        "workers": [_attempt_public(row) for row in attempts],
    }


def _report_ref(db, attempt):
    result = _result(attempt)
    if result is None or result["type"] != "report" or attempt["status"] != "succeeded" or attempt["outcome_unknown"]:
        return None
    artifact = db.execute("SELECT id,decision FROM artifacts WHERE id=?", (result["artifact_id"],)).fetchone()
    return {
        "artifact_id": artifact["id"], "run_id": attempt["run_id"], "agent_id": attempt["agent_id"],
        "call_id": attempt["call_id"], "model_id": attempt["model_id"], "input_hash": attempt["input_hash"],
        "decision": artifact["decision"], "bytes": attempt["report_bytes"], "sha256": attempt["report_sha256"],
    }


def public_group(db, group_id):
    initial, candidate, attempts, jobs, answers = _group_ledger(db, group_id, metadata=True)
    initial_run = db.execute("SELECT * FROM runs WHERE id=?", (initial["run_id"],)).fetchone()
    unknown = any(job_unknown(db, job) for job in jobs)
    active = [job["run_id"] for job in jobs if job["run_id"] is not None and db.execute(
        "SELECT status FROM runs WHERE id=?", (job["run_id"],),
    ).fetchone()["status"] not in TERMINAL]
    if len(active) > 1:
        _fail()
    workers = []
    continuation_ok = True
    for worker, attempt in zip(candidate["workers"], attempts):
        result, question, report = _result(attempt), None, None
        if result and result["type"] == "question":
            question = db.execute("SELECT * FROM dispatch_questions WHERE id=?", (result["question_id"],)).fetchone()
            if question["state"] == "answered" and question["id"] in answers:
                answer_job, _, answer_attempts = answers[question["id"]]
                answer_run = db.execute("SELECT status FROM runs WHERE id=?", (answer_job["run_id"],)).fetchone()
                if answer_run["status"] == "succeeded" and not job_unknown(db, answer_job):
                    report = _report_ref(db, answer_attempts[0])
            if report is None:
                continuation_ok = False
        else:
            report = _report_ref(db, attempt)
        workers.append({
            "key": worker["key"], "title": worker["title"],
            "initial_attempt_id": attempt["id"], "initial_status": attempt["status"],
            "question": _question_public(question) if question else None, "report": report,
        })
    pending = sum(worker["question"] is not None and worker["question"]["state"] == "pending" for worker in workers)
    present = bool(
        initial_run["status"] == "succeeded" and all(row["status"] == "succeeded" for row in attempts)
        and not unknown and not pending and not active and continuation_ok
        and all(worker["report"] is not None for worker in workers)
        and len({worker["report"]["artifact_id"] for worker in workers if worker["report"]}) == 2
    )
    report_set_hash = fingerprint({
        "candidate_hash": candidate["candidate_hash"], "workers": workers,
        "runs": [{"request_id": job["request_id"], "candidate_hash": job["candidate_hash"],
                  "state": job["state"], "run_id": job["run_id"],
                  "status": db.execute("SELECT status FROM runs WHERE id=?", (job["run_id"],)).fetchone()["status"]
                  if job["run_id"] else None, "unknown": job_unknown(db, job)}
                 for job in jobs if job["state"] == "applied"],
    })
    return {
        "schema_version": 1, "unit": "question_dispatch_group",
        "request_id": group_id, "task_id": initial["task_id"], "initial_run_id": initial["run_id"],
        "candidate_hash": initial["candidate_hash"], "outcome_unknown": unknown,
        "workers": workers, "pending_questions": pending, "active_run_ids": active,
        "report_set_hash": report_set_hash, "all_reports_present": present,
        "all_reports_accepted": present and all(worker["report"]["decision"] == "accepted" for worker in workers),
    }


def locked_job(db, task_id, own_request_id=None, own_group_id=None):
    own = db.execute("SELECT * FROM question_dispatch_jobs WHERE request_id=? AND task_id=?",
                     (own_request_id or "", task_id)).fetchone()
    if own is not None:
        _base_job(db, own)
        if own["stage"] == "answer":
            _group_ledger(db, own["group_request_id"])
        if own["state"] == "applied" or own["stage"] == "answer":
            own_group_id = own["group_request_id"]
    if own_group_id is not None:
        initial, _, _, _, _ = _group_ledger(db, own_group_id)
        if initial["task_id"] != task_id:
            _fail()
    rows = list(db.execute("SELECT * FROM question_dispatch_jobs WHERE task_id=? ORDER BY rowid", (task_id,)))
    for job in rows:
        run_state = db.execute(
            "SELECT status FROM runs WHERE id=?", (job["run_id"],),
        ).fetchone()["status"] if job["run_id"] is not None else None
        active = run_state is not None and run_state not in TERMINAL
        # Already authorized initial siblings may finish independently.
        own_active_initial = bool(
            own and own["request_id"] == job["request_id"] and own["stage"] == "initial" and run_state == "running"
        )
        if job_unknown(db, job) and not own_active_initial:
            return job
        if job["request_id"] != (own_request_id or "") and (job["state"] == "prepared" or active):
            return job
    pending = db.execute(
        "SELECT * FROM dispatch_questions WHERE task_id=? AND state='pending' AND group_request_id!=? LIMIT 1",
        (task_id, own_group_id or ""),
    ).fetchone()
    return pending


def require_no_lock(db, task_id, own_request_id=None, own_group_id=None):
    if locked_job(db, task_id, own_request_id, own_group_id) is not None:
        _fail("question_dispatch_pending")


def settle_parent(db, run_id, status, error=None):
    for row in list(db.execute(
        "SELECT * FROM question_dispatch_attempts WHERE run_id=? AND status IN ('queued','running')", (run_id,),
    )):
        call = db.execute("SELECT * FROM calls WHERE id=?", (row["call_id"],)).fetchone() if row["call_id"] else None
        unknown = bool(row["outcome_unknown"] or call and (call["status"] == "running" or _unknown_call(call)))
        dst = "canceled" if status == "canceled" else "interrupted" if status == "interrupted" else "failed"
        db.execute(
            "UPDATE question_dispatch_attempts SET status=?,error=?,outcome_unknown=?,ended_at=? WHERE id=?",
            (dst, error or ("question_dispatch_outcome_unknown_get_only" if unknown else "question_dispatch_stopped_before_call"),
             int(unknown), now(), row["id"]),
        )
        if call and call["status"] == "running":
            db.execute("UPDATE calls SET status='interrupted',error='server_interrupted',ended_at=? WHERE id=?", (now(), call["id"]))
        if row["agent_id"]:
            db.execute("UPDATE agents SET status=?,ended_at=? WHERE id=?", (dst, now(), row["agent_id"]))
        if unknown:
            db.execute("UPDATE question_dispatch_jobs SET outcome_unknown=1 WHERE request_id=?", (row["request_id"],))


def recover(db):
    for job in list(db.execute("SELECT * FROM question_dispatch_jobs WHERE state='applied'")):
        run = db.execute("SELECT * FROM runs WHERE id=?", (job["run_id"],)).fetchone()
        attempts = list(db.execute("SELECT * FROM question_dispatch_attempts WHERE request_id=?", (job["request_id"],)))
        calls = list(db.execute("SELECT * FROM calls WHERE run_id=?", (job["run_id"],)))
        unknown = bool(job["outcome_unknown"] or any(call["status"] == "running" or _unknown_call(call) for call in calls))
        if unknown:
            db.execute("UPDATE question_dispatch_jobs SET outcome_unknown=1 WHERE request_id=?", (job["request_id"],))
        untouched = bool(
            run["status"] == "queued" and not calls and attempts
            and all(row["status"] == "queued" and all(row[key] is None for key in (
                "owner_instance_id", "agent_id", "call_id", "claimed_at", "started_at",
            )) for row in attempts)
        )
        if run["status"] not in TERMINAL and not untouched:
            dst = "canceled" if run["status"] == "cancel_requested" else "failed"
            code = "question_dispatch_restart_outcome_unknown" if unknown else "question_dispatch_restart_no_replay"
            settle_parent(db, run["id"], dst, code)
            db.execute("UPDATE runs SET status=?,error=?,ended_at=? WHERE id=?", (dst, code, now(), run["id"]))


class QuestionDispatchService:
    def __init__(self, store, workspace: Path):
        self.store, self.workspace = store, workspace

    @contextmanager
    def reader(self):
        with closing(sqlite3.connect(self.store.path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            yield db

    @staticmethod
    def task(db, task_id):
        return TaskTurnService.task(db, task_id)

    @staticmethod
    def exact(db, task_id, request_id):
        if not REQUEST.fullmatch(request_id):
            raise QuestionDispatchError("question_dispatch_request_invalid", 422)
        row = db.execute("SELECT * FROM question_dispatch_jobs WHERE task_id=? AND request_id=?", (task_id, request_id)).fetchone()
        if row is None:
            raise QuestionDispatchError("question_dispatch_request_unavailable", 404)
        return row

    def verify_current(self, db, task_id, candidate):
        verify_candidate(candidate)
        task = self.task(db, task_id)
        project = decode(db.execute("SELECT * FROM projects WHERE id=?", (task["project_id"],)).fetchone())
        if task != candidate["snapshot"]["task"] or project != candidate["project"]:
            _fail("question_dispatch_task_or_project_changed")
        for worker in candidate["workers"]:
            model = decode(db.execute("SELECT * FROM models WHERE id=?", (worker["model_id"],)).fetchone())
            if model and model.get("kind") == "codex_cli":
                model = {**model, "workspace": str(self.workspace)}
            if model is None or not key_available(model) or _execution_model(model) != worker["model"]:
                _fail("question_dispatch_model_changed")
        dependencies = require_dependencies(db, task_id)
        require_scope(candidate["snapshot"].get("task_plan_scope"), dependencies)
        return dependencies

    def _ready(self, db, task_id, own=None, group=None, run_id=None):
        return TaskTurnService.require_ready(
            db, task_id, own_question_dispatch_id=own, own_question_dispatch_group=group, own_run_id=run_id,
        )

    def build(self, db, task_id, config):
        self._ready(db, task_id)
        task = self.task(db, task_id)
        project = decode(db.execute("SELECT * FROM projects WHERE id=?", (task["project_id"],)).fetchone())
        if project is None:
            raise QuestionDispatchError("question_dispatch_project_unavailable", 404)
        paths = sorted(set().union(*(set(worker.files) for worker in config.workers)))
        if not set(paths) <= set(task["files"]):
            raise QuestionDispatchError("question_dispatch_files_outside_task", 422)
        records = snapshot_files(self.workspace, project, paths) if paths else []
        candidate = {
            "schema_version": 1, "unit": "question_dispatch_candidate",
            "task_id": task_id, "stage": "initial", "config": config.model_dump(),
            "project": project, "source_files": records, "workers": [],
            "snapshot": {"task": task, "project": {key: project[key] for key in ("id", "name", "goal", "notes")},
                         "workers": [], "reply": None},
        }
        scope = current_scope(db, task_id)
        if scope is not None:
            candidate["snapshot"]["task_plan_scope"] = scope
        bank = {record["path"]: record for record in records}
        for selected in config.workers:
            model = decode(db.execute("SELECT * FROM models WHERE id=?", (selected.model_id,)).fetchone())
            if model is None or model.get("kind") not in {"chat_completions", "codex_cli", "pi_sdk"} or not key_available(model):
                raise QuestionDispatchError("question_dispatch_model_unavailable", 422)
            if model["kind"] == "codex_cli":
                model = {**model, "workspace": str(self.workspace)}
            worker = {**selected.model_dump(), "model": _execution_model(model)}
            worker["input_hash"] = fingerprint(_messages(candidate, worker))
            candidate["workers"].append(worker)
            candidate["snapshot"]["workers"].append({
                "key": worker["key"], "title": worker["title"], "objective": worker["objective"],
                "model": _public_model(worker["model"]),
                "files": [_safe_file(bank[path]) for path in worker["files"]],
                "input_hash": worker["input_hash"],
            })
        return _seal(candidate)

    def preview(self, task_id, body):
        config = QuestionDispatchConfig.model_validate(body.model_dump() if hasattr(body, "model_dump") else body)
        with self.reader() as db:
            return public_candidate(self.build(db, task_id, config))

    def _namespace(self, db, request_id, exclude):
        try:
            self.store.require_request_id_available(db, request_id, {exclude})
        except ValueError as exc:
            raise QuestionDispatchError(str(exc)) from exc
        for table, column in (
            ("workflow_operations", "request_id"), ("device_operations", "request_id"),
            ("device_messages", "request_id"), ("device_execution_operations", "request_id"),
            ("devices", "claim_request_id"),
        ):
            if db.execute(f"SELECT 1 FROM {table} WHERE {column}=?", (request_id,)).fetchone():
                _fail("question_dispatch_request_conflict")

    def _prepare(self, db, task_id, candidate, body, group_id):
        if candidate["candidate_hash"] != body.preview_hash:
            _fail("question_dispatch_preview_changed")
        db.execute(
            "INSERT INTO question_dispatch_jobs(request_id,group_request_id,task_id,stage,candidate_hash,input_hash,candidate,projection,projection_hash,state,created_at)"
            " VALUES(?,?,?,?,?,?,?,?,?,'prepared',?)",
            (body.request_id, group_id, task_id, candidate["stage"], candidate["candidate_hash"],
             fingerprint([task_id, body.model_dump()]), dump(candidate),
             dump(public_candidate(candidate)), fingerprint(public_candidate(candidate)), now()),
        )
        self.store.event(db, "question_dispatch.prepared", {
            "request_id": body.request_id, "group_request_id": group_id, "task_id": task_id,
            "candidate_hash": candidate["candidate_hash"], "execution_authorized": False,
        }, entity_id=body.request_id, actor="user")
        return public_job(db, self.exact(db, task_id, body.request_id))

    def prepare(self, task_id, body):
        config = QuestionDispatchConfig.model_validate(body.model_dump(exclude={"request_id", "preview_hash"}))
        with self.store.transaction() as db:
            old = db.execute("SELECT * FROM question_dispatch_jobs WHERE request_id=?", (body.request_id,)).fetchone()
            if old:
                if old["task_id"] != task_id or old["stage"] != "initial" or old["input_hash"] != fingerprint([task_id, body.model_dump()]):
                    _fail("question_dispatch_request_conflict")
                if job_unknown(db, old):
                    _fail("question_dispatch_outcome_unknown_get_only")
                return public_job(db, old)
            self._namespace(db, body.request_id, "question_dispatch_jobs")
            return self._prepare(db, task_id, self.build(db, task_id, config), body, body.request_id)

    def _question(self, db, task_id, question_id):
        question = db.execute("SELECT * FROM dispatch_questions WHERE task_id=? AND id=?", (task_id, question_id)).fetchone()
        if question is None:
            raise QuestionDispatchError("dispatch_question_unavailable", 404)
        _group_ledger(db, question["group_request_id"])
        return question

    def _answer_candidate(self, db, task_id, question_id, body):
        question = self._question(db, task_id, question_id)
        if question["state"] != "pending":
            _fail("dispatch_question_already_decided")
        group_id = question["group_request_id"]
        self._ready(db, task_id, group=group_id)
        source = db.execute("SELECT * FROM question_dispatch_jobs WHERE request_id=?", (group_id,)).fetchone()
        initial = _load(source["candidate"])
        source_run = db.execute("SELECT status FROM runs WHERE id=?", (source["run_id"],)).fetchone()
        if source_run["status"] not in TERMINAL or job_unknown(db, source):
            _fail("question_dispatch_source_not_terminal_known")
        worker = next(worker for worker in initial["workers"] if worker["key"] == question["worker_key"])
        records = {record["path"]: record for record in initial["source_files"]}
        reply = {
            "question_id": question["id"], "answer": body.answer,
            **{key: question[key] for key in (
                "question_hash", "group_request_id", "source_run_id", "source_attempt_id",
                "source_agent_id", "source_call_id", "worker_key", "question", "reason",
            )},
        }
        selected = {key: worker[key] for key in ("key", "title", "objective", "model_id", "files")}
        config = {**body.model_dump(), "workers": [selected], "parallel": 1}
        candidate = {
            "schema_version": 1, "unit": "question_dispatch_candidate", "task_id": task_id,
            "stage": "answer", "config": config, "project": initial["project"],
            "source_files": [records[path] for path in worker["files"]], "workers": [],
            "snapshot": {
                "task": initial["snapshot"]["task"], "project": initial["snapshot"]["project"],
                "workers": [], "reply": reply,
                **({"task_plan_scope": initial["snapshot"]["task_plan_scope"]}
                   if "task_plan_scope" in initial["snapshot"] else {}),
            },
        }
        candidate["config"].pop("answer")
        frozen = {**worker, "input_hash": fingerprint(_messages(candidate, worker))}
        candidate["workers"] = [frozen]
        candidate["snapshot"]["workers"] = [{
            "key": frozen["key"], "title": frozen["title"], "objective": frozen["objective"],
            "model": _public_model(frozen["model"]),
            "files": [_safe_file(records[path]) for path in frozen["files"]], "input_hash": frozen["input_hash"],
        }]
        candidate = _seal(candidate)
        self.verify_current(db, task_id, candidate)
        return candidate

    def preview_answer(self, task_id, question_id, body):
        body = AnswerPreview.model_validate(body.model_dump())
        with self.reader() as db:
            return public_candidate(self._answer_candidate(db, task_id, question_id, body))

    def prepare_answer(self, task_id, question_id, body):
        with self.store.transaction() as db:
            old = db.execute("SELECT * FROM question_dispatch_jobs WHERE request_id=?", (body.request_id,)).fetchone()
            if old:
                candidate = _load(old["candidate"])
                if (
                    old["task_id"] != task_id or old["stage"] != "answer"
                    or candidate["snapshot"]["reply"]["question_id"] != question_id
                    or old["input_hash"] != fingerprint([task_id, body.model_dump()])
                ):
                    _fail("question_dispatch_request_conflict")
                if job_unknown(db, old):
                    _fail("question_dispatch_outcome_unknown_get_only")
                return public_job(db, old)
            self._namespace(db, body.request_id, "question_dispatch_jobs")
            candidate = self._answer_candidate(
                db, task_id, question_id, AnswerPreview.model_validate(body.model_dump(exclude={"request_id", "preview_hash"})),
            )
            return self._prepare(db, task_id, candidate, body, candidate["snapshot"]["reply"]["group_request_id"])

    def execute(self, task_id, request_id, body):
        if not body.consent:
            raise QuestionDispatchError("question_dispatch_consent_required", 422)
        with self.store.transaction() as db:
            job = self.exact(db, task_id, request_id)
            candidate, _ = _base_job(db, job)
            if body.candidate_hash != job["candidate_hash"]:
                _fail("question_dispatch_candidate_changed")
            if job_unknown(db, job):
                _fail("question_dispatch_outcome_unknown_get_only")
            if job["state"] == "applied":
                return public_job(db, job)
            if job["state"] != "prepared":
                _fail("question_dispatch_not_prepared")
            self._namespace(db, request_id, "question_dispatch_jobs")
            dependencies = self._ready(db, task_id, own=request_id)
            self.verify_current(db, task_id, candidate)
            question = None
            if job["stage"] == "answer":
                initial, initial_candidate, attempts, _, _ = _group_ledger(db, job["group_request_id"])
                question = _validate_answer_source(db, job, candidate, initial, initial_candidate, attempts)
                if question["state"] != "pending":
                    _fail("dispatch_question_already_decided")
            run_id, at = uid(), now()
            source_run_id = candidate["snapshot"]["reply"]["source_run_id"] if question else None
            db.execute(
                "INSERT INTO runs(id,task_id,request_id,source_run_id,status,config,context,created_at)"
                " VALUES(?,?,?,?,'queued',?,?,?)",
                (run_id, task_id, request_id, source_run_id, dump(run_resources(candidate["config"])),
                 dump(_context(candidate, dependencies)), at),
            )
            admitted_run = decode(db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
            db.execute(
                "UPDATE question_dispatch_jobs SET state='applied',run_id=?,run_hash=? WHERE request_id=? AND state='prepared'",
                (run_id, _run_hash(admitted_run), request_id),
            )
            for worker in candidate["workers"]:
                db.execute(
                    "INSERT INTO question_dispatch_attempts(id,request_id,group_request_id,task_id,run_id,worker_key,attempt,input_hash,model_id,status,created_at)"
                    " VALUES(?,?,?,?,?,?,1,?,?,'queued',?)",
                    (uid(), request_id, job["group_request_id"], task_id, run_id, worker["key"], worker["input_hash"], worker["model_id"], at),
                )
            if question:
                changed = db.execute(
                    "UPDATE dispatch_questions SET state='answered',answer_request_id=?,answer_run_id=?,answered_at=?"
                    " WHERE id=? AND state='pending'",
                    (request_id, run_id, at, question["id"]),
                )
                if changed.rowcount != 1:
                    _fail("dispatch_question_already_decided")
            self.store.event(db, "question_dispatch.authorized", {
                "request_id": request_id, "group_request_id": job["group_request_id"],
                "candidate_hash": job["candidate_hash"], "stage": job["stage"], "consent": True,
            }, run_id, request_id, actor="user")
            return public_job(db, self.exact(db, task_id, request_id))

    def discard(self, task_id, request_id, body):
        if not body.consent:
            raise QuestionDispatchError("question_dispatch_discard_consent_required", 422)
        with self.store.transaction() as db:
            job = self.exact(db, task_id, request_id)
            _base_job(db, job)
            if body.candidate_hash != job["candidate_hash"]:
                _fail("question_dispatch_candidate_changed")
            if job["state"] not in {"prepared", "discarded"} or job_unknown(db, job):
                _fail("question_dispatch_discard_conflict")
            db.execute("UPDATE question_dispatch_jobs SET state='discarded' WHERE request_id=?", (request_id,))
            return public_job(db, self.exact(db, task_id, request_id))

    def read(self, task_id, request_id=None):
        with self.reader() as db:
            self.task(db, task_id)
            if request_id is not None:
                return public_job(db, self.exact(db, task_id, request_id))
            jobs = list(db.execute(
                f"SELECT {','.join(JOB_METADATA)} FROM question_dispatch_jobs WHERE task_id=? ORDER BY rowid DESC",
                (task_id,),
            ))
            prepared = next((job for job in jobs if job["state"] == "prepared" or job_unknown(db, job)), None)
            initial = next((job for job in jobs if job["stage"] == "initial" and job["state"] == "applied"), None)
            return {"prepared": public_job(db, self.exact(db, task_id, prepared["request_id"])) if prepared else None,
                    "group": public_group(db, initial["request_id"]) if initial else None}

    def group(self, task_id, group_id):
        with self.reader() as db:
            self.task(db, task_id)
            if not REQUEST.fullmatch(group_id):
                raise QuestionDispatchError("question_dispatch_request_invalid", 422)
            job = db.execute(
                "SELECT stage,state FROM question_dispatch_jobs WHERE task_id=? AND request_id=?", (task_id, group_id),
            ).fetchone()
            if job is None or job["stage"] != "initial" or job["state"] != "applied":
                raise QuestionDispatchError("question_dispatch_group_unavailable", 404)
            return public_group(db, group_id)

    def question(self, task_id, question_id):
        with self.reader() as db:
            self.task(db, task_id)
            return _question_public(self._question(db, task_id, question_id))

    def dismiss(self, task_id, question_id, body):
        if not body.consent:
            raise QuestionDispatchError("dispatch_question_dismiss_consent_required", 422)
        with self.store.transaction() as db:
            old = db.execute("SELECT * FROM dispatch_question_dismissals WHERE request_id=?", (body.request_id,)).fetchone()
            if old:
                if old["task_id"] != task_id or old["question_id"] != question_id or old["question_hash"] != body.question_hash:
                    _fail("dispatch_question_dismiss_request_conflict")
                self._namespace(db, body.request_id, "dispatch_question_dismissals")
                self._question(db, task_id, question_id)
                return _dismissal_public(old)
            self._namespace(db, body.request_id, "dispatch_question_dismissals")
            question = self._question(db, task_id, question_id)
            if question["question_hash"] != body.question_hash:
                _fail("dispatch_question_hash_changed")
            if question["state"] != "pending":
                _fail("dispatch_question_already_decided")
            try:
                TaskTurnService.require_mutexes(
                    db, task_id, own_question_dispatch_group=question["group_request_id"],
                )
            except (TaskTurnError, ValueError) as exc:
                raise QuestionDispatchError(getattr(exc, "code", str(exc)), getattr(exc, "status", 409)) from exc
            initial, initial_candidate, initial_attempts, _, _ = _group_ledger(
                db, question["group_request_id"],
            )
            source_run = db.execute(
                "SELECT status FROM runs WHERE id=?", (initial["run_id"],)
            ).fetchone()
            source_attempt = next(
                (attempt for attempt in initial_attempts if attempt["id"] == question["source_attempt_id"]),
                None,
            )
            source_worker = next(
                (worker for worker in initial_candidate["workers"] if worker["key"] == question["worker_key"]),
                None,
            )
            if (
                source_run is None or source_run["status"] not in TERMINAL
                or job_unknown(db, initial) or source_attempt is None or source_worker is None
                or _result(source_attempt) != {"type": "question", "question_id": question_id}
            ):
                _fail("question_dispatch_source_inconsistent")
            at = now()
            db.execute("UPDATE dispatch_questions SET state='dismissed',dismissed_at=? WHERE id=?", (at, question_id))
            db.execute(
                "INSERT INTO dispatch_question_dismissals(request_id,task_id,group_request_id,question_id,question_hash,state,created_at)"
                " VALUES(?,?,?,?,?,'applied',?)",
                (body.request_id, task_id, question["group_request_id"], question_id, body.question_hash, at),
            )
            self.store.event(db, "dispatch_question.dismissed", {
                "request_id": body.request_id, "question_id": question_id,
                "group_request_id": question["group_request_id"], "execution_authorized": False,
            }, entity_id=question_id, actor="user")
            return _dismissal_public(db.execute("SELECT * FROM dispatch_question_dismissals WHERE request_id=?", (body.request_id,)).fetchone())

    def dismissal(self, task_id, request_id):
        with self.reader() as db:
            self.task(db, task_id)
            if not REQUEST.fullmatch(request_id):
                raise QuestionDispatchError("question_dispatch_request_invalid", 422)
            row = db.execute("SELECT * FROM dispatch_question_dismissals WHERE task_id=? AND request_id=?", (task_id, request_id)).fetchone()
            if row is None:
                raise QuestionDispatchError("dispatch_question_dismissal_unavailable", 404)
            self._question(db, task_id, row["question_id"])
            return _dismissal_public(row)

    def admit_run(self, db, run, *, untouched=False):
        candidate, job = run_candidate(db, run)
        if untouched and job_unknown(db, job):
            _fail("question_dispatch_outcome_unknown_get_only")
        self._ready(db, run["task_id"], own=job["request_id"], run_id=run["id"])
        self.verify_current(db, run["task_id"], candidate)
        attempts = _validated_attempts(db, job, candidate)
        if job["stage"] == "answer":
            _group_ledger(db, job["group_request_id"])
        if untouched and any(
            row["status"] != "queued" or any(row[key] is not None for key in (
                "agent_id", "call_id", "owner_instance_id", "claimed_at", "started_at",
            )) for row in attempts
        ):
            _fail("question_dispatch_restart_replay_forbidden")
        return candidate, job, attempts

    def claim_attempt(self, run_id, worker_key, instance_id):
        with self.store.transaction() as db:
            run = decode(db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
            if run is None or run["status"] != "running":
                _fail("question_dispatch_parent_not_running")
            candidate, job, attempts = self.admit_run(db, run)
            attempt = next((row for row in attempts if row["worker_key"] == worker_key), None)
            if attempt is None:
                _fail()
            if attempt["status"] != "queued":
                return None
            at, agent_id = now(), uid()
            worker = next(worker for worker in candidate["workers"] if worker["key"] == worker_key)
            db.execute(
                "INSERT INTO agents(id,run_id,step_key,role,title,objective,model_id,status)"
                " VALUES(?,?,?,'researcher',?,?,?,'pending')",
                (agent_id, run_id, f"worker-{worker_key}", worker["title"], worker["objective"], worker["model_id"]),
            )
            changed = db.execute(
                "UPDATE question_dispatch_attempts SET status='running',owner_instance_id=?,claimed_at=?,agent_id=?"
                " WHERE id=? AND status='queued'",
                (instance_id, at, agent_id, attempt["id"]),
            )
            if changed.rowcount != 1:
                _fail("question_dispatch_claim_conflict")
            self.store.event(db, "question_dispatch.claimed", {
                "request_id": job["request_id"], "worker_key": worker_key,
                "input_hash": worker["input_hash"], "agent_id": agent_id, "owner_instance_id": instance_id,
            }, run_id, attempt["id"])
            return {**dict(attempt), "agent_id": agent_id, "status": "pending",
                    "_worker_instance_id": instance_id, "id": agent_id}

    def before_call(self, db, run, agent, model, input_hash):
        candidate, job, attempts = self.admit_run(db, run)
        attempt = next((row for row in attempts if row["agent_id"] == agent["id"]), None)
        if (
            run["status"] != "running" or attempt is None or attempt["status"] != "running"
            or attempt["call_id"] is not None or attempt["input_hash"] != input_hash
            or attempt["owner_instance_id"] != agent.get("_worker_instance_id")
            or not agent.get("_worker_instance_id") or attempt["model_id"] != agent["model_id"]
            or db.execute("SELECT 1 FROM calls WHERE agent_id=?", (agent["id"],)).fetchone()
        ):
            _fail("question_dispatch_attempt_call_exists")
        worker = next(worker for worker in candidate["workers"] if worker["key"] == attempt["worker_key"])
        if fingerprint(_messages(candidate, worker)) != input_hash or _execution_model(model) != worker["model"]:
            _fail("question_dispatch_input_inconsistent")
        return attempt

    def publish_result(self, run_id, worker_key, parsed, instance_id):
        with self.store.transaction() as db:
            run = decode(db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
            candidate, job = run_candidate(db, run)
            attempt = db.execute("SELECT * FROM question_dispatch_attempts WHERE run_id=? AND worker_key=?", (run_id, worker_key)).fetchone()
            if attempt is None or attempt["status"] != "running" or attempt["owner_instance_id"] != instance_id:
                _fail("question_dispatch_claim_conflict")
            call = db.execute("SELECT * FROM calls WHERE id=?", (attempt["call_id"],)).fetchone()
            agent = db.execute("SELECT * FROM agents WHERE id=?", (attempt["agent_id"],)).fetchone()
            if (
                run["status"] != "running" or call is None or agent is None
                or call["status"] != "succeeded" or _unknown_call(call) or attempt["outcome_unknown"]
                or agent["status"] != "succeeded" or parse_response(agent["output"], answer=job["stage"] == "answer") != parsed
                or call["run_id"] != run_id or call["agent_id"] != agent["id"]
                or call["model_id"] != attempt["model_id"] or call["attempt"] != 1
            ):
                _fail("question_dispatch_result_inconsistent")
            if parsed["type"] == "report":
                artifact_id = uid()
                title = next(worker["title"] for worker in candidate["workers"] if worker["key"] == worker_key)
                db.execute(
                    "INSERT INTO artifacts(id,run_id,agent_id,title,kind,content,created_at)"
                    " VALUES(?,?,?,?,'report',?,?)",
                    (artifact_id, run_id, agent["id"], title, parsed["report"], now()),
                )
                result = {"type": "report", "artifact_id": artifact_id}
                artifact = db.execute("SELECT * FROM artifacts WHERE id=?", (artifact_id,)).fetchone()
                report_raw = parsed["report"].encode("utf-8", "strict")
                report_sha256 = hashlib.sha256(report_raw).hexdigest()
                report_bytes = len(report_raw)
                report_record_hash = artifact_record({**dict(artifact), "task_id": job["task_id"]})["sha256"]
                self.store.event(db, "artifact.created", {"title": title, "kind": "report"}, run_id, artifact_id)
            else:
                if job["stage"] != "initial":
                    _fail("question_dispatch_second_question")
                question = {
                    "id": uid(), "task_id": job["task_id"], "group_request_id": job["group_request_id"],
                    "worker_key": worker_key, "source_run_id": run_id, "source_attempt_id": attempt["id"],
                    "source_agent_id": agent["id"], "source_call_id": call["id"],
                    "input_hash": attempt["input_hash"], "model_id": attempt["model_id"],
                    "question": parsed["question"], "reason": parsed["reason"],
                }
                question["question_hash"] = _question_hash(question)
                fields = list(question)
                db.execute(
                    f"INSERT INTO dispatch_questions({','.join(fields)},state,created_at)"
                    f" VALUES({','.join('?' for _ in fields)},'pending',?)",
                    (*question.values(), now()),
                )
                result = {"type": "question", "question_id": question["id"]}
                report_sha256 = report_bytes = report_record_hash = None
            response_hash = hashlib.sha256(agent["output"].encode("utf-8", "strict")).hexdigest()
            result_hash = _result_hash(attempt, result, response_hash, report_sha256, report_bytes, report_record_hash)
            db.execute(
                "UPDATE question_dispatch_attempts SET status='succeeded',result=?,response_hash=?,"
                "result_hash=?,report_sha256=?,report_bytes=?,report_record_hash=?,ended_at=? WHERE id=?",
                (dump(result), response_hash, result_hash, report_sha256, report_bytes, report_record_hash, now(), attempt["id"]),
            )
            self.store.event(db, "question_dispatch.result", {
                "request_id": job["request_id"], "worker_key": worker_key,
                "input_hash": attempt["input_hash"], "call_id": call["id"], "result": result,
            }, run_id, attempt["id"])

    def settle_attempt(self, run_id, worker_key, instance_id, status, error):
        with self.store.transaction() as db:
            attempt = db.execute("SELECT * FROM question_dispatch_attempts WHERE run_id=? AND worker_key=?", (run_id, worker_key)).fetchone()
            if attempt is None or attempt["owner_instance_id"] != instance_id:
                _fail("question_dispatch_claim_conflict")
            if attempt["status"] != "running":
                return
            call = db.execute("SELECT * FROM calls WHERE id=?", (attempt["call_id"],)).fetchone() if attempt["call_id"] else None
            unknown = bool(attempt["outcome_unknown"] or call and (call["status"] == "running" or _unknown_call(call)))
            db.execute("UPDATE question_dispatch_attempts SET status=?,error=?,outcome_unknown=?,ended_at=? WHERE id=?",
                       (status, error, int(unknown), now(), attempt["id"]))
            if attempt["agent_id"]:
                db.execute("UPDATE agents SET status=?,ended_at=? WHERE id=?", (status, now(), attempt["agent_id"]))
            if unknown:
                db.execute("UPDATE question_dispatch_jobs SET outcome_unknown=1 WHERE request_id=?", (attempt["request_id"],))

    def run_detail(self, run_id, harness_port):
        with self.reader() as db:
            run = decode(db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone())
            candidate, job = run_candidate(db, run)
            attempts = _validated_attempts(db, job, candidate)
            _group_ledger(db, job["group_request_id"])
            task = self.task(db, run["task_id"])
            project = decode(db.execute("SELECT * FROM projects WHERE id=?", (task["project_id"],)).fetchone())
            facts = {
                table: [decode(row) for row in db.execute(f"SELECT * FROM {table} WHERE run_id=? ORDER BY {order}", (run_id,))]
                for table, order in (("agents", "rowid DESC"), ("calls", "started_at DESC"), ("artifacts", "created_at DESC"))
            }
            events = [decode(row) for row in db.execute("SELECT * FROM events WHERE run_id=? ORDER BY seq LIMIT 500", (run_id,))]
            return {
                "run": run, "task": task, "project": project, **facts, "events": events,
                "retry_runs": [dict(row) for row in db.execute(
                    "SELECT id,status,created_at FROM runs WHERE source_run_id=? ORDER BY created_at DESC", (run_id,),
                )],
                "execution": resolve_execution(run).projection(),
                "question_dispatch": {
                    "schema_version": 1, "unit": "question_dispatch_run",
                    **{key: job[key] for key in ("request_id", "group_request_id", "task_id", "run_id", "stage", "candidate_hash")},
                    "outcome_unknown": job_unknown(db, job), "workers": [_attempt_public(row) for row in attempts],
                },
                "harness": harness_port.describe(run, facts["agents"], facts["calls"], facts["artifacts"], events),
            }


def _dismissal_public(row):
    return {"schema_version": 1, "unit": "dispatch_question_dismissal", **{
        key: row[key] for key in (
            "request_id", "task_id", "group_request_id", "question_id", "question_hash", "state", "created_at",
        )
    }}


class QuestionDispatchHarness:
    id = MODE

    def __init__(self, store, service):
        self.store, self.service = store, service
        self.stopping = False

    @staticmethod
    def describe(run, agents, calls, artifacts, events):
        from .bounded_workers import BoundedWorkerHarness
        # Share the existing fact-only stage presentation, without changing the Run.
        adapted = {**run, "context": {**run["context"], "worker_dispatch": run["context"]["question_dispatch"]}}
        return {**BoundedWorkerHarness.describe(adapted, agents, calls, artifacts, events), "id": MODE}

    async def execute(self, run, invoke, checkpoint, *, system=None):
        with self.service.reader() as db:
            candidate, _, _ = self.service.admit_run(db, run)
        parallel = 1 if any(worker["model"]["kind"] == "codex_cli" for worker in candidate["workers"]) else candidate["config"]["parallel"]
        instance_id = getattr(self.store, "worker_instance_id", None) or uid()
        self.store.worker_instance_id = instance_id

        async def one(worker):
            key = worker["key"]
            checkpoint(run["id"])
            agent = self.service.claim_attempt(run["id"], key, instance_id)
            if agent is None:
                return
            try:
                messages = _messages(candidate, worker)
                if fingerprint(messages) != worker["input_hash"]:
                    _fail("question_dispatch_input_inconsistent")
                text = await invoke(agent, messages[-1]["content"])
                checkpoint(run["id"])
                parsed = parse_response(text, answer=candidate["stage"] == "answer")
                self.service.publish_result(run["id"], key, parsed, instance_id)
            except asyncio.CancelledError:
                self.service.settle_attempt(run["id"], key, instance_id, "interrupted" if self.stopping else "canceled",
                                            "server_interrupted" if self.stopping else "parent_canceled")
                raise
            except Exception as exc:
                self.service.settle_attempt(run["id"], key, instance_id, "failed",
                                            getattr(exc, "code", "question_dispatch_execution_error"))
                raise

        if parallel == 1:
            for worker in candidate["workers"]:
                try:
                    await one(worker)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    pass
        else:
            await asyncio.gather(*(one(worker) for worker in candidate["workers"]), return_exceptions=True)
        checkpoint(run["id"])
        with self.service.reader() as db:
            job = db.execute("SELECT * FROM question_dispatch_jobs WHERE run_id=?", (run["id"],)).fetchone()
            attempts = _validated_attempts(db, job, candidate)
            if job_unknown(db, job):
                _fail("question_dispatch_outcome_unknown_get_only")
            if any(row["status"] != "succeeded" for row in attempts):
                _fail("question_dispatch_worker_failed")
