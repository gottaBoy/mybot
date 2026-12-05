"""Bounded human delivery decisions, independent of execution and report review."""

from __future__ import annotations

from contextlib import closing, contextmanager
import hashlib
import json
import re
import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .execution_contracts import MODE_CODING, MODE_SUGGESTION, resolve_execution
from .coding_runner import CodingError
from .recovery import fingerprint
from .store import dump, now, uid
from .task_artifacts import artifact_record
from .task_plans import dependency_state, latest_run, question_dispatch_provenance, reviewed_run, task_record
from .task_query import MAX_PAGE
from .task_turns import TaskTurnService


PREFIX = "task_acceptance_"
BLOCKERS = tuple(PREFIX + code for code in (
    "no_source", "source_unfinished", "source_unknown", "source_failed", "reports_unaccepted",
    "tests_unavailable", "tests_failed", "scope_blocked", "retired", "operation_pending",
))
REJECTIONS = set(BLOCKERS) | {PREFIX + code for code in (
    "evidence_unavailable", "record_invalid", "candidate_changed", "revision_conflict",
)}
TERMINAL = {"succeeded", "failed", "canceled"}
STATUSES = TERMINAL | {"queued", "running", "pause_requested", "paused", "cancel_requested", "interrupted"}
MODES = {"local-superagent", "coding-v1", "pi-tools-v1", "bounded-workers-v1",
         "question-worker-v1", "question-workers-v1"}
REVIEW_STATES = {"no_run", "run_unfinished", "run_failed", "report_unavailable", "report_missing",
                 "accepted", "changes_requested", "review_pending"}
REQUEST = re.compile(r"[A-Za-z0-9_-]{8,100}")
HASH = re.compile(r"[0-9a-f]{64}")
DECISION_KEYS = {"id", "request_id", "task_id", "revision", "decision", "notes",
                 "candidate_hash", "snapshot_hash", "created_at"}


class TaskAcceptanceError(ValueError):
    def __init__(self, code, status=409):
        self.code = code if code.startswith(PREFIX) else PREFIX + code
        self.status = status
        super().__init__(self.code)


class AcceptancePreview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    decision: Literal["accepted", "changes_requested"]
    notes: str = Field(min_length=1, max_length=4000)

    @field_validator("notes")
    @classmethod
    def valid_notes(cls, value):
        if not value.strip() or "\0" in value:
            raise ValueError("task_acceptance_input_invalid")
        value.encode("utf-8", "strict")
        return value


class AcceptanceWrite(AcceptancePreview):
    request_id: str = Field(pattern=r"^[A-Za-z0-9_-]{8,100}$")
    expected_revision: int = Field(ge=0, le=9007199254740991)
    candidate_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    consent: Literal[True]

    @field_validator("consent", mode="before")
    @classmethod
    def checked_consent(cls, value):
        if value is not True:
            raise ValueError("task_acceptance_input_invalid")
        return value


def _fail(code="evidence_unavailable", status=409):
    raise TaskAcceptanceError(code, status)


def _text(value, *, empty=False):
    if not isinstance(value, str) or "\0" in value or not empty and not value:
        _fail()
    value.encode("utf-8", "strict")
    return value


def _identifier(value):
    try:
        _text(value)
    except (ValueError, UnicodeError) as exc:
        raise TaskAcceptanceError("input_invalid", 422) from exc
    if len(value) > 100 or value.strip() != value:
        _fail("input_invalid", 422)
    return value


def _require_task(db, task_id):
    if db.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone() is None:
        raise KeyError(task_id)


def _object(value, keys):
    if not isinstance(value, dict) or set(value) != set(keys):
        _fail()


def _load(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                _fail()
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=unique, parse_constant=lambda _: _fail())


def _hash(value):
    if not isinstance(value, str) or HASH.fullmatch(value) is None:
        _fail()


def _validate_snapshot(snapshot, task_id):
    _object(snapshot, (
        "schema_version", "unit", "task", "project", "run", "group", "review",
        "artifacts", "scope_hash", "ledger_hash", "snapshot_hash",
    ))
    if type(snapshot["schema_version"]) is not int or snapshot["schema_version"] != 1:
        _fail()
    if snapshot["unit"] != "task_acceptance_snapshot":
        _fail()
    task, project = snapshot["task"], snapshot["project"]
    _object(task, ("id", "project_id", "title", "goal", "acceptance", "files", "created_at"))
    _object(project, ("id", "name", "goal", "notes"))
    for obj in (task, project):
        for key, value in obj.items():
            if key != "files":
                _text(value, empty=key in {"goal", "acceptance", "notes"})
    if task["id"] != task_id or task["project_id"] != project["id"]:
        _fail()
    files = task["files"]
    if not isinstance(files, list) or len(files) > 10 or any(not isinstance(item, str) for item in files):
        _fail()
    if len(set(files)) != len(files):
        _fail()
    for item in files:
        _text(item)
    run = snapshot["run"]
    if run is not None:
        _object(run, ("id", "task_id", "status", "created_at", "mode", "identity_hash"))
        if run["task_id"] != task_id or run["status"] not in STATUSES or run["mode"] not in MODES:
            _fail()
        for key in ("id", "created_at"):
            _text(run[key])
        _hash(run["identity_hash"])
    group = snapshot["group"]
    if group is not None:
        _object(group, ("request_id", "initial_run_id", "report_set_hash"))
        if run is None or run["mode"] != "question-workers-v1" or not REQUEST.fullmatch(group["request_id"]):
            _fail()
        _text(group["initial_run_id"])
        _hash(group["report_set_hash"])
    review = snapshot["review"]
    _object(review, ("state", "reports"))
    if review["state"] not in REVIEW_STATES or not isinstance(review["reports"], list) or len(review["reports"]) > 8:
        _fail()
    if group is not None and len(review["reports"]) > 2:
        _fail()
    artifacts = snapshot["artifacts"]
    if not isinstance(artifacts, list) or len(artifacts) > 32:
        _fail()
    ids, total = {}, 0
    for item in artifacts:
        _object(item, ("id", "run_id", "agent_id", "title", "kind", "bytes", "sha256"))
        for key in ("id", "run_id", "title", "kind"):
            _text(item[key])
        if item["agent_id"] is not None:
            _text(item["agent_id"])
        if type(item["bytes"]) is not int or not 0 <= item["bytes"] <= 262144 or item["id"] in ids:
            _fail()
        total += item["bytes"]
        _hash(item["sha256"])
        ids[item["id"]] = item
    if total > 2097152:
        _fail()
    reports = set()
    for item in review["reports"]:
        _object(item, ("id", "run_id", "decision", "sha256"))
        if item["decision"] not in {"pending", "accepted", "changes_requested"} or item["id"] in reports:
            _fail()
        _hash(item["sha256"])
        artifact = ids.get(item["id"])
        if artifact is None or artifact["kind"] != "report" or artifact["run_id"] != item["run_id"]:
            _fail()
        reports.add(item["id"])
    for key in ("scope_hash", "ledger_hash", "snapshot_hash"):
        _hash(snapshot[key])
    if fingerprint({key: value for key, value in snapshot.items() if key != "snapshot_hash"}) != snapshot["snapshot_hash"]:
        _fail()


def _candidate(task_id, decision, notes, revision, snapshot):
    result = {
        "schema_version": 1, "unit": "task_acceptance_candidate", "task_id": task_id,
        "decision": decision, "notes": notes, "expected_revision": revision, "snapshot": snapshot,
    }
    return {**result, "candidate_hash": fingerprint(result)}


def _reference(decision):
    return {key: decision[key] for key in DECISION_KEYS}


def _validate_decision(value):
    try:
        _object(value, DECISION_KEYS | {"schema_version", "unit", "snapshot"})
        if type(value["schema_version"]) is not int or value["schema_version"] != 1 or value["unit"] != "task_acceptance_decision":
            _fail()
        AcceptancePreview.model_validate({key: value[key] for key in ("decision", "notes")})
        if type(value["revision"]) is not int or value["revision"] < 1:
            _fail()
        if not REQUEST.fullmatch(value["request_id"]):
            _fail()
        for key in ("id", "task_id", "created_at"):
            _text(value[key])
        _validate_snapshot(value["snapshot"], value["task_id"])
        expected = _candidate(value["task_id"], value["decision"], value["notes"], value["revision"] - 1, value["snapshot"])
        if value["candidate_hash"] != expected["candidate_hash"] or value["snapshot_hash"] != value["snapshot"]["snapshot_hash"]:
            _fail()
    except (ValueError, KeyError, TypeError, UnicodeError, AttributeError) as exc:
        raise TaskAcceptanceError("record_invalid") from exc
    return value


def _run_record(db, run_id, task_id):
    row = db.execute("SELECT * FROM runs WHERE id=?", (run_id,)).fetchone()
    run = dict(row) if row else None
    if run is not None:
        for key in ("config", "context", "plan"):
            run[key] = _load(run[key])
    if run is None or run["task_id"] != task_id or run["run_kind"] != "execution" or run["status"] not in STATUSES:
        _fail()
    if run["source_run_id"] is not None:
        source = db.execute("SELECT id,task_id,run_kind FROM runs WHERE id=?", (run["source_run_id"],)).fetchone()
        if (source is None or source["id"] == run_id or source["task_id"] != task_id
                or source["run_kind"] != "execution"):
            _fail()
    execution = resolve_execution(run)
    if execution.mode == MODE_SUGGESTION:
        _fail()
    return run, execution


def _coding_test_state(run, artifacts, agents):
    """Require the validator's actual last round, tied to the final implementation."""
    from .coding import CodingConfig
    from .coding_runner import parse_test_result
    from .coding_checkpoints import checkpoint_value
    candidate = run["context"]["coding"]
    config = CodingConfig.model_validate(candidate["config"])
    snapshot = candidate["snapshot"]
    if (candidate["candidate_hash"] != fingerprint({k: v for k, v in candidate.items() if k != "candidate_hash"})
            or snapshot["task_id"] != run["task_id"] or snapshot["profile"] != config.test_profile):
        _fail()
    by_id = {agent["id"]: agent for agent in agents}
    tests, rounds = {}, set()
    for agent in agents:
        if agent["step_key"].startswith("implement-"):
            number = int(agent["step_key"].removeprefix("implement-"))
            if not 1 <= number <= config.max_rounds:
                _fail()
            rounds.add(number)
    for item in artifacts:
        if item["kind"] != "test_result":
            continue
        value = _load(item["content"])
        required = {"exit_code", "tests_run", "passed", "receipt", "round", "test_files", "profile", "timed_out", "truncated"}
        if not isinstance(value, dict) or not required <= set(value):
            _fail()
        number = value["round"]
        agent = by_id.get(item["agent_id"])
        if (
            type(number) is not int or not 0 <= number <= config.max_rounds or number in tests
            or value["test_files"] != config.tests or value["profile"] != config.test_profile
            or agent is None or agent["step_key"] != f"test-{number}" or agent["role"] != "validator"
            or agent["model_id"] != "system:" + config.test_profile
            or type(value["passed"]) is not bool or type(value["exit_code"]) is not int
            or type(value["tests_run"]) is not int or value["tests_run"] < 0
            or type(value["timed_out"]) is not bool or type(value["truncated"]) is not bool
        ):
            _fail()
        command = value.get("command")
        if (not isinstance(command, list) or not all(isinstance(arg, str) for arg in command)
                or len(command) != (8 if config.test_profile == "node-test" else 6)
                or command[1:3] != ["-I", "-B"] or not isinstance(value.get("output"), str)):
            _fail()
        selected = _load(command[-1])
        expected_selection = config.tests if config.test_profile == "python-unittest" else {
            "profile": config.test_profile, "test_files": config.tests,
        }
        if selected != expected_selection:
            _fail()
        parsed = parse_test_result(value)
        if any(parsed[key] != value[key] for key in ("passed", "receipt", "tests_run")):
            _fail()
        receipt = value["receipt"]
        if receipt is not None:
            _object(receipt, ("tests_run", "failures", "errors", "skipped", "success"))
            if (any(type(receipt[key]) is not int or not 0 <= receipt[key] <= value["tests_run"]
                    for key in ("tests_run", "failures", "errors", "skipped"))
                    or receipt["tests_run"] != value["tests_run"] or type(receipt["success"]) is not bool):
                _fail()
        passed = bool(value["exit_code"] == 0 and not value["timed_out"] and not value["truncated"]
                      and value["tests_run"] > 0 and receipt is not None and receipt["success"]
                      and receipt["tests_run"] > receipt["skipped"] and receipt["failures"] == receipt["errors"] == 0)
        if passed != value["passed"] or agent["status"] != ("succeeded" if passed else "failed"):
            _fail()
        tests[number] = (value, passed)
    final_round = max(rounds, default=0)
    if final_round not in tests:
        return "tests_unavailable"
    if set(tests) != set(range(final_round + 1)) or rounds != set(range(1, final_round + 1)):
        _fail()
    for item in artifacts:
        if item["kind"] == "report":
            agent = by_id.get(item["agent_id"])
            if agent is None or agent["step_key"] != f"implement-{final_round}" or agent["status"] != "succeeded":
                _fail()
        if item["kind"] == "code_checkpoint":
            checkpoint = checkpoint_value(item)
            agent = by_id.get(item["agent_id"])
            if (
                checkpoint["candidate_hash"] != candidate["candidate_hash"]
                or checkpoint.get("absent_files") != config.new_files
                or agent is None or agent["step_key"] != f"implement-{checkpoint['round']}"
                or checkpoint["round"] not in rounds
            ):
                _fail()
    if final_round > 0 and tests[final_round][1] and not any(
        item["kind"] == "code_checkpoint" and _load(item["content"])["round"] == final_round for item in artifacts
    ):
        return "tests_unavailable"
    return None if final_round > 0 and tests[final_round][1] else "tests_failed"


def _durable_source(db, run, execution):
    """Admit existing frozen execution records without consulting live resources."""
    mapping = {
        "coding_jobs": "coding-v1", "pi_tool_jobs": "pi-tools-v1",
        "worker_dispatch_jobs": "bounded-workers-v1", "question_run_jobs": "question-worker-v1",
        "question_dispatch_jobs": "question-workers-v1", "plan_suggestion_jobs": "plan-suggestion-v1",
    }
    for table, mode in mapping.items():
        rows = list(db.execute(f"SELECT request_id,run_id,task_id,state FROM {table} WHERE run_id=? OR request_id=?",
                               (run["id"], run["request_id"])))
        if rows and (len(rows) != 1 or execution.mode != mode or rows[0]["run_id"] != run["id"]
                     or rows[0]["request_id"] != run["request_id"] or rows[0]["task_id"] != run["task_id"]
                     or rows[0]["state"] not in {"applied", "unknown"}):
            _fail()
        if execution.mode == mode and not rows:
            _fail()
    if execution.mode == "coding-v1":
        from .coding import CodingConfig
        from .coding_reconciliation import validate_frozen_reconciliation
        from .coding_new_files import validate_frozen_new_files
        from .coding_reports import validate_frozen_reports
        candidate = run["context"]["coding"]
        config = CodingConfig.model_validate(candidate["config"])
        validate_frozen_reconciliation(candidate, config)
        validate_frozen_new_files(candidate, config)
        validate_frozen_reports(candidate, config)
        row = db.execute("SELECT * FROM coding_jobs WHERE run_id=?", (run["id"],)).fetchone()
        if (
            _load(row["candidate"]) != candidate or row["candidate_hash"] != candidate["candidate_hash"]
            or fingerprint({k: v for k, v in candidate.items() if k != "candidate_hash"}) != candidate["candidate_hash"]
            or run["context"]["hash"] != candidate["candidate_hash"]
        ):
            _fail()
    elif execution.mode == "bounded-workers-v1":
        from .bounded_workers import public_run_summary
        public_run_summary(db, db.execute("SELECT * FROM worker_dispatch_jobs WHERE run_id=?", (run["id"],)).fetchone())
    elif execution.mode == "question-worker-v1":
        from .worker_questions import _public_job
        _public_job(db, db.execute("SELECT * FROM question_run_jobs WHERE run_id=?", (run["id"],)).fetchone())
    elif execution.mode == "pi-tools-v1":
        from .pi_tool_runs import _verify_candidate, run_resources
        row = db.execute("SELECT * FROM pi_tool_jobs WHERE run_id=?", (run["id"],)).fetchone()
        candidate = _load(row["candidate"])
        _verify_candidate(candidate)
        if (
            run["context"]["pi_tools"] != {key: candidate[key] for key in ("candidate_hash", "config", "snapshot")}
            or row["candidate_hash"] != run["context"]["hash"] or run["config"] != run_resources(candidate["config"])
            or run["context"]["models"] != {candidate["config"]["model_id"]: candidate["model"]}
        ):
            _fail()


def _snapshot(db, task_id):
    try:
        task = task_record(db, task_id)
        project = db.execute("SELECT id,name,goal,notes FROM projects WHERE id=?", (task["project_id"],)).fetchone()
        if project is None:
            _fail()
        gate = dependency_state(db, task_id)
        latest = latest_run(db, task_id)
        actual = db.execute(
            "SELECT r.id FROM runs r WHERE r.task_id=? AND (r.run_kind='execution'"
            " OR EXISTS(SELECT 1 FROM question_dispatch_jobs j WHERE j.run_id=r.id)"
            " OR EXISTS(SELECT 1 FROM question_dispatch_attempts a WHERE a.run_id=r.id))"
            " ORDER BY r.created_at DESC,r.rowid ASC LIMIT 1", (task_id,),
        ).fetchone()
        if actual is not None and (latest is None or actual["id"] != latest["id"]):
            _fail()
        review = reviewed_run(db, task_id)
        source, group, group_info = None, None, None
        run_ids, report_ids = [], []
        runs, agents, calls, ledger = [], [], [], {}
        if latest is not None:
            source, execution = _run_record(db, latest["id"], task_id)
            marked, job = question_dispatch_provenance(db, source["id"])
            if marked:
                from .question_dispatch import public_group
                if job is None or execution.mode != "question-workers-v1":
                    _fail()
                group_info = public_group(db, job["group_request_id"])
                if group_info["task_id"] != task_id:
                    _fail()
                group = {key: group_info[key] for key in ("request_id", "initial_run_id", "report_set_hash")}
                run_ids = [row["run_id"] for row in db.execute(
                    "SELECT run_id FROM question_dispatch_jobs WHERE group_request_id=? AND state='applied' ORDER BY rowid",
                    (job["group_request_id"],),
                )]
                report_ids = [worker["report"]["artifact_id"] for worker in group_info["workers"] if worker["report"]]
            elif execution.mode == "question-workers-v1":
                _fail()
            else:
                run_ids = [source["id"]]
            for run_id in run_ids:
                run, binding = _run_record(db, run_id, task_id)
                _durable_source(db, run, binding)
                runs.append(run)
                # Schema4's durable response hashes and integrity markers bind
                # outputs; its metadata path must not reread private output bodies.
                agent_fields = (
                    "id,run_id,parent_id,step_key,role,title,objective,model_id,status,started_at,ended_at,source_agent_id"
                    if binding.mode == "question-workers-v1" else "*"
                )
                agents.extend(dict(row) for row in db.execute(
                    f"SELECT {agent_fields} FROM agents WHERE run_id=? ORDER BY id", (run_id,),
                ))
                calls.extend(dict(row) for row in db.execute("SELECT * FROM calls WHERE run_id=? ORDER BY id", (run_id,)))
            by_agent = {item["id"]: item for item in agents}
            for agent in agents:
                if agent["parent_id"] is not None and (
                    agent["parent_id"] not in by_agent or by_agent[agent["parent_id"]]["run_id"] != agent["run_id"]
                ):
                    _fail()
                if agent["source_agent_id"] is not None:
                    origin = db.execute(
                        "SELECT r.task_id FROM agents a JOIN runs r ON r.id=a.run_id WHERE a.id=?",
                        (agent["source_agent_id"],),
                    ).fetchone()
                    if origin is None or origin["task_id"] != task_id or agent["source_agent_id"] == agent["id"]:
                        _fail()
            for call in calls:
                if call["agent_id"] not in by_agent or by_agent[call["agent_id"]]["run_id"] != call["run_id"]:
                    _fail()
                call_run = next(item for item in runs if item["id"] == call["run_id"])
                model = call_run["context"]["models"].get(call["model_id"])
                if (model is None or call["model_id"] != by_agent[call["agent_id"]]["model_id"]
                        or call["requested_model"] != model["model"]):
                    _fail()
                detail = _load(call["error_detail"])
                if not isinstance(detail, dict):
                    _fail()
            # Bind durable result/unknown records without inspecting private source banks.
            for table in ("coding_jobs", "pi_tool_jobs", "worker_dispatch_jobs", "worker_dispatch_attempts",
                          "question_run_jobs", "worker_questions", "question_dispatch_jobs",
                          "question_dispatch_attempts", "dispatch_questions"):
                columns = {row["name"] for row in db.execute(f"PRAGMA table_info({table})")}
                column = "run_id" if "run_id" in columns else "source_run_id"
                rows = []
                fields = "*"
                if table == "question_dispatch_jobs":
                    from .question_dispatch import JOB_METADATA
                    fields = ",".join(JOB_METADATA)
                for run_id in run_ids:
                    for row in db.execute(f"SELECT {fields} FROM {table} WHERE {column}=? ORDER BY rowid", (run_id,)):
                        rows.append({key: fingerprint(row[key]) if key in {"candidate", "projection", "result"}
                                     and row[key] is not None else row[key] for key in row.keys()})
                ledger[table] = rows
        params = [source["id"]] if source else [""]
        predicate = "a.run_id=?"
        if report_ids:
            predicate += " OR a.id IN (" + ",".join("?" for _ in report_ids) + ")"
            params.extend(report_ids)
        metadata = list(db.execute(
            "SELECT a.id,a.run_id,a.agent_id,a.title,a.kind,a.decision,a.source_artifact_id,a.created_at,"
            "length(CAST(a.content AS BLOB)) AS bytes,r.task_id"
            " FROM artifacts a JOIN runs r ON r.id=a.run_id WHERE " + predicate
            + " ORDER BY a.created_at,a.id LIMIT 33", params,
        ))
        refs, total = [], 0
        if (len(metadata) > 32 or any(type(row["bytes"]) is not int or row["bytes"] > 262144 for row in metadata)
                or sum(row["bytes"] for row in metadata) > 2097152):
            _fail()
        artifacts = []
        for row in metadata:
            content = db.execute("SELECT content FROM artifacts WHERE id=?", (row["id"],)).fetchone()["content"]
            artifacts.append({**dict(row), "content": content})
        for item in artifacts:
            if item["task_id"] != task_id or item["content"] is None or item["decision"] not in {"pending", "accepted", "changes_requested"}:
                _fail()
            content = _text(item["content"], empty=True).encode("utf-8", "strict")
            total += len(content)
            if total > 2097152:
                _fail()
            if item["agent_id"] is not None and not any(
                agent["id"] == item["agent_id"] and agent["run_id"] == item["run_id"] for agent in agents
            ):
                _fail()
            if item["source_artifact_id"] is not None:
                origin = db.execute(
                    "SELECT a.kind,r.task_id FROM artifacts a JOIN runs r ON r.id=a.run_id WHERE a.id=?",
                    (item["source_artifact_id"],),
                ).fetchone()
                if (origin is None or origin["task_id"] != task_id or origin["kind"] != item["kind"]
                        or item["source_artifact_id"] == item["id"]):
                    _fail()
            refs.append({key: item[key] for key in ("id", "run_id", "agent_id", "title", "kind")}
                        | {"bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()})
        reports = []
        artifact_map = {item["id"]: item for item in artifacts}
        for item in review["reports"]:
            artifact = artifact_map.get(item["id"])
            if artifact is None or item["sha256"] is None or artifact_record(artifact)["sha256"] != item["sha256"]:
                _fail()
            reports.append({**item, "run_id": artifact["run_id"]})
        if source and source["status"] != "succeeded" and group is None:
            reports = [{"id": item["id"], "run_id": item["run_id"], "decision": item["decision"],
                        "sha256": artifact_record(item)["sha256"]} for item in artifacts if item["kind"] == "report"]
        if review["state"] == "report_unavailable":
            from .bounded_workers import _unknown_call
            known_unknown = any(_unknown_call(call) for call in calls) or any(
                row.get("outcome_unknown") for rows in ledger.values() for row in rows
            ) or group_info is not None and group_info["outcome_unknown"]
            if not known_unknown:
                _fail()
        snapshot = {
            "schema_version": 1, "unit": "task_acceptance_snapshot", "task": task, "project": dict(project),
            "run": ({
                **{key: source[key] for key in ("id", "task_id", "status", "created_at")},
                "mode": resolve_execution(source).mode,
                "identity_hash": fingerprint({key: source[key] for key in (
                    "id", "task_id", "request_id", "source_run_id", "run_kind", "config", "context", "created_at",
                )}),
            } if source else None),
            "group": group, "review": {"state": review["state"], "reports": reports},
            "artifacts": refs, "scope_hash": fingerprint(gate),
            "ledger_hash": fingerprint({
                "runs": runs, "agents": agents, "calls": calls, "durable": ledger,
                "artifacts": [
                    {key: item[key] for key in (
                        "id", "run_id", "agent_id", "title", "kind", "decision", "source_artifact_id", "created_at",
                    )} | {"sha256": ref["sha256"]}
                    for item, ref in zip(artifacts, refs)
                ],
            }),
        }
        snapshot["snapshot_hash"] = fingerprint(snapshot)
        _validate_snapshot(snapshot, task_id)
        facts = {"source": source, "runs": runs, "agents": agents, "calls": calls, "ledger": ledger,
                 "group": group_info, "gate": gate, "artifacts": artifacts}
        return snapshot, facts
    except TaskAcceptanceError:
        raise
    except (ValueError, TypeError, KeyError, UnicodeError, AttributeError, IndexError, sqlite3.DatabaseError, CodingError) as exc:
        # Missing Task uses the existing object-unavailable response.
        if getattr(exc, "status", None) == 404 and getattr(exc, "code", None) == "task_plan_task_unavailable":
            raise
        raise TaskAcceptanceError("evidence_unavailable") from exc


def _pending_operation(db, task_id):
    from .bounded_workers import _unknown_call
    conditions = (
        ("task_turns", "state='prepared'"),
        ("coding_jobs", "state='prepared'"),
        ("plan_suggestion_jobs", "state IN ('prepared','applying','unknown') OR outcome_unknown=1"),
        ("pi_tool_jobs", "state='prepared' OR outcome_unknown=1"),
        ("worker_dispatch_jobs", "state='prepared' OR outcome_unknown=1"),
        ("question_run_jobs", "state IN ('prepared','unknown') OR outcome_unknown=1"),
        ("question_dispatch_jobs", "state='prepared' OR outcome_unknown=1"),
        ("worker_questions", "state='pending'"),
        ("dispatch_questions", "state='pending'"),
    )
    for table, predicate in conditions:
        if db.execute(f"SELECT 1 FROM {table} WHERE task_id=? AND ({predicate}) LIMIT 1", (task_id,)).fetchone():
            return True
    if db.execute(
        "SELECT 1 FROM recovery_intents i JOIN runs r ON r.id=i.source_run_id"
        " WHERE r.task_id=? AND i.state IN ('prepared','applying','unknown') LIMIT 1", (task_id,),
    ).fetchone():
        return True
    if db.execute("SELECT 1 FROM runs WHERE task_id=? AND status NOT IN ('succeeded','failed','canceled') LIMIT 1",
                  (task_id,)).fetchone():
        return True
    return any(call["status"] == "running" or _unknown_call(call) for call in db.execute(
        "SELECT c.* FROM calls c JOIN runs r ON r.id=c.run_id WHERE r.task_id=?", (task_id,),
    ))


def _admission(db, task_id, snapshot, facts):
    from .bounded_workers import _unknown_call
    found = set()
    source = facts["source"]
    if source is None:
        found.add("no_source")
    else:
        if any(run["status"] not in TERMINAL for run in facts["runs"]):
            found.add("source_unfinished")
        if any(agent["status"] not in TERMINAL for agent in facts["agents"]) or any(
            call["status"] == "running" for call in facts["calls"]
        ):
            found.add("source_unfinished")
        if any(call["status"] == "running" or _unknown_call(call) for call in facts["calls"]) or any(
            row.get("outcome_unknown") for rows in facts["ledger"].values() for row in rows
        ) or facts["group"] is not None and facts["group"]["outcome_unknown"]:
            found.add("source_unknown")
        if any(run["status"] in TERMINAL - {"succeeded"} for run in facts["runs"]):
            found.add("source_failed")
        if snapshot["review"]["state"] != "accepted":
            found.add("reports_unaccepted")
        if snapshot["run"]["mode"] == MODE_CODING:
            state = _coding_test_state(source, facts["artifacts"], facts["agents"])
            if state:
                found.add(state)
        elif any(agent["status"] in TERMINAL - {"succeeded"} for agent in facts["agents"]) or any(
            call["status"] in TERMINAL - {"succeeded"} for call in facts["calls"]
        ):
            found.add("source_failed")
        if source["status"] == "succeeded" and (not facts["agents"] or not facts["calls"]):
            found.add("source_failed")
    gate = facts["gate"]
    if gate is not None and not gate["ready"]:
        found.add("scope_blocked")
    if gate is not None and gate.get("membership") == "retired":
        found.add("retired")
    if _pending_operation(db, task_id):
        found.add("operation_pending")
    blockers = [code for code in BLOCKERS if code.removeprefix(PREFIX) in found]
    negative = {"no_source", "source_unfinished", "source_unknown", "retired", "operation_pending"}
    return not found, not bool(found & negative), blockers


class TaskAcceptanceService:
    def __init__(self, store):
        self.store = store

    @contextmanager
    def reader(self):
        with closing(sqlite3.connect(self.store.path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)) as db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA query_only=ON")
            db.execute("BEGIN")
            yield db

    def _decision(self, db, row):
        try:
            value = _validate_decision(_load(row["record"]))
            if fingerprint(value) != row["record_hash"] or any(
                value[key] != row[key] for key in ("id", "request_id", "task_id", "revision", "created_at")
            ):
                _fail("record_invalid")
            operation = db.execute("SELECT * FROM task_acceptance_operations WHERE request_id=?", (row["request_id"],)).fetchone()
            if operation is None:
                _fail("record_invalid")
            receipt = self._operation(db, operation, check_decision=False)
            if receipt["decision"] != value or receipt["state"] != "applied":
                _fail("record_invalid")
            return value
        except (ValueError, KeyError, TypeError, UnicodeError) as exc:
            raise TaskAcceptanceError("record_invalid") from exc

    def _latest(self, db, task_id):
        row = db.execute("SELECT * FROM task_acceptance_decisions WHERE task_id=? ORDER BY revision DESC LIMIT 1", (task_id,)).fetchone()
        stats = db.execute("SELECT count(*),min(revision),max(revision) FROM task_acceptance_decisions WHERE task_id=?", (task_id,)).fetchone()
        if stats[0] and (stats[1] != 1 or stats[2] != stats[0]):
            _fail("record_invalid")
        try:
            applied = db.execute(
                "SELECT count(*) FROM task_acceptance_operations WHERE task_id=?"
                " AND json_extract(receipt,'$.state')='applied'", (task_id,),
            ).fetchone()[0]
        except sqlite3.DatabaseError as exc:
            raise TaskAcceptanceError("record_invalid") from exc
        if applied != stats[0]:
            _fail("record_invalid")
        return self._decision(db, row) if row else None

    def _operation(self, db, row, *, check_decision=True):
        try:
            receipt, body = _load(row["receipt"]), AcceptanceWrite.model_validate(_load(row["input"]))
            _object(receipt, ("schema_version", "unit", "request_id", "task_id", "candidate_hash", "state",
                              "decision", "error", "created_at"))
            for key in ("request_id", "task_id", "created_at"):
                _text(receipt[key])
            if (
                type(receipt["schema_version"]) is not int or receipt["schema_version"] != 1
                or receipt["unit"] != "task_acceptance_operation" or receipt["state"] not in {"applied", "rejected"}
                or fingerprint(receipt) != row["receipt_hash"] or fingerprint(body.model_dump()) != row["input_hash"]
                or receipt["request_id"] != row["request_id"] or body.request_id != row["request_id"]
                or receipt["task_id"] != row["task_id"] or receipt["created_at"] != row["created_at"]
                or receipt["candidate_hash"] != body.candidate_hash
            ):
                _fail()
            if receipt["state"] == "rejected":
                if receipt["decision"] is not None or receipt["error"] not in REJECTIONS or db.execute(
                    "SELECT 1 FROM task_acceptance_decisions WHERE request_id=?", (row["request_id"],),
                ).fetchone():
                    _fail()
            else:
                decision = _validate_decision(receipt["decision"])
                if receipt["error"] is not None or any(decision[key] != receipt[key] for key in ("request_id", "task_id", "candidate_hash")):
                    _fail()
                if (decision["decision"] != body.decision or decision["notes"] != body.notes
                        or decision["revision"] != body.expected_revision + 1):
                    _fail()
                if check_decision:
                    decision_row = db.execute("SELECT * FROM task_acceptance_decisions WHERE request_id=?", (row["request_id"],)).fetchone()
                    if decision_row is None or self._decision(db, decision_row) != decision:
                        _fail()
            return receipt
        except (ValueError, KeyError, TypeError, UnicodeError) as exc:
            raise TaskAcceptanceError("record_invalid") from exc

    def current_in(self, db, task_id):
        snapshot, facts = _snapshot(db, task_id)
        latest = self._latest(db, task_id)
        try:
            can_accept, can_rework, blockers = _admission(db, task_id, snapshot, facts)
        except TaskAcceptanceError:
            raise
        except (ValueError, KeyError, TypeError, UnicodeError, AttributeError, sqlite3.DatabaseError, CodingError) as exc:
            raise TaskAcceptanceError("evidence_unavailable") from exc
        status = "unreviewed" if latest is None else latest["decision"] if latest["snapshot"] == snapshot else "stale"
        return {
            "schema_version": 1, "unit": "task_acceptance", "task_id": task_id, "status": status,
            "revision": latest["revision"] if latest else 0, "latest": latest, "snapshot": snapshot,
            "can_accept": can_accept, "can_request_changes": can_rework, "blockers": blockers,
        }

    def current(self, task_id):
        _identifier(task_id)
        with self.reader() as db:
            return self.current_in(db, task_id)

    def preview(self, task_id, body):
        _identifier(task_id)
        with self.reader() as db:
            current = self.current_in(db, task_id)
            return _candidate(task_id, body.decision, body.notes, current["revision"], current["snapshot"])

    def write(self, task_id, body):
        _identifier(task_id)
        with self.store.transaction() as db:
            _require_task(db, task_id)
            row = db.execute("SELECT * FROM task_acceptance_operations WHERE request_id=?", (body.request_id,)).fetchone()
            if row is not None:
                receipt = self._operation(db, row)
                if row["task_id"] != task_id or _load(row["input"]) != body.model_dump():
                    _fail("request_conflict")
                return receipt
            try:
                self.store.require_request_id_available(db, body.request_id, {"task_acceptance_operations"})
                for table in ("workflow_operations", "device_operations", "device_messages", "device_execution_operations"):
                    if db.execute(f"SELECT 1 FROM {table} WHERE request_id=?", (body.request_id,)).fetchone():
                        _fail("request_conflict")
                if db.execute("SELECT 1 FROM devices WHERE claim_request_id=?", (body.request_id,)).fetchone():
                    _fail("request_conflict")
            except ValueError as exc:
                raise TaskAcceptanceError("request_conflict") from exc
            error, decision = None, None
            try:
                current = self.current_in(db, task_id)
                if body.expected_revision != current["revision"]:
                    _fail("revision_conflict")
                candidate = _candidate(task_id, body.decision, body.notes, body.expected_revision, current["snapshot"])
                if body.candidate_hash != candidate["candidate_hash"]:
                    _fail("candidate_changed")
                allowed = current["can_accept"] if body.decision == "accepted" else current["can_request_changes"]
                if not allowed:
                    positive_only = {PREFIX + code for code in ("source_failed", "reports_unaccepted", "tests_unavailable", "tests_failed", "scope_blocked")}
                    _fail(next(code for code in current["blockers"] if body.decision == "accepted" or code not in positive_only))
                try:
                    TaskTurnService.require_mutexes(db, task_id)
                except ValueError as exc:
                    pending_codes = {
                        "pi_tools_prepared_or_unknown_pending", "worker_dispatch_prepared_or_unknown_pending",
                        "worker_question_pending", "question_dispatch_pending", "plan_suggestion_prepared_pending",
                        "coding_prepared_pending", "task_turn_prepared_pending", "task_turn_recovery_pending",
                        "task_turn_run_unfinished",
                    }
                    _fail("operation_pending" if getattr(exc, "code", str(exc)) in pending_codes else "evidence_unavailable")
                decision = {
                    "schema_version": 1, "unit": "task_acceptance_decision", "id": uid(),
                    "request_id": body.request_id, "task_id": task_id, "revision": body.expected_revision + 1,
                    "decision": body.decision, "notes": body.notes, "candidate_hash": body.candidate_hash,
                    "snapshot_hash": current["snapshot"]["snapshot_hash"], "snapshot": current["snapshot"], "created_at": now(),
                }
                _validate_decision(decision)
            except TaskAcceptanceError as exc:
                if exc.code not in REJECTIONS:
                    raise
                error = exc.code
            receipt = {
                "schema_version": 1, "unit": "task_acceptance_operation", "request_id": body.request_id,
                "task_id": task_id, "candidate_hash": body.candidate_hash, "state": "rejected" if error else "applied",
                "decision": decision, "error": error, "created_at": now(),
            }
            db.execute("INSERT INTO task_acceptance_operations VALUES(?,?,?,?,?,?,?)", (
                body.request_id, task_id, dump(body.model_dump()), fingerprint(body.model_dump()),
                dump(receipt), fingerprint(receipt), receipt["created_at"],
            ))
            if decision is not None:
                db.execute("INSERT INTO task_acceptance_decisions VALUES(?,?,?,?,?,?,?)", (
                    decision["id"], body.request_id, task_id, decision["revision"], dump(decision),
                    fingerprint(decision), decision["created_at"],
                ))
            return receipt

    def operation(self, task_id, request_id):
        _identifier(task_id)
        if REQUEST.fullmatch(request_id) is None:
            _fail("input_invalid", 422)
        with self.reader() as db:
            _require_task(db, task_id)
            row = db.execute("SELECT * FROM task_acceptance_operations WHERE request_id=? AND task_id=?", (request_id, task_id)).fetchone()
            if row is None:
                _fail("operation_unavailable", 404)
            return self._operation(db, row)

    def history(self, task_id, page=1):
        _identifier(task_id)
        if type(page) is not int or not 1 <= page <= MAX_PAGE:
            _fail("input_invalid", 422)
        with self.reader() as db:
            _require_task(db, task_id)
            latest = self._latest(db, task_id)
            total = latest["revision"] if latest else 0
            pages = max(1, (total + 19) // 20)
            current = min(page, pages)
            rows = db.execute("SELECT * FROM task_acceptance_decisions WHERE task_id=? ORDER BY revision DESC LIMIT 20 OFFSET ?",
                              (task_id, (current - 1) * 20))
            return {
                "schema_version": 1, "unit": "task_acceptance_history", "task_id": task_id,
                "items": [_reference(self._decision(db, row)) for row in rows], "total": total,
                "requested_page": page, "page": current, "page_size": 20, "total_pages": pages, "has_more": current < pages,
            }

    def index(self, task_ids):
        if (not isinstance(task_ids, list) or not 1 <= len(task_ids) <= 100
                or any(not isinstance(item, str) for item in task_ids) or len(set(task_ids)) != len(task_ids)):
            _fail("input_invalid", 422)
        for item in task_ids:
            _identifier(item)
        with self.reader() as db:
            items = []
            for task_id in task_ids:
                current = self.current_in(db, task_id)
                latest = current["latest"]
                items.append({
                    "task_id": task_id, "status": current["status"], "revision": current["revision"],
                    "snapshot_hash": current["snapshot"]["snapshot_hash"],
                    "last_decision_id": latest["id"] if latest else None,
                    "last_decision_at": latest["created_at"] if latest else None,
                })
            return {"schema_version": 1, "unit": "task_acceptance_index", "task_ids": task_ids, "items": items}


def parse_parameters(request, *, history=False, index=False):
    pairs = list(request.query_params.multi_items())
    if not pairs:
        if index:
            _fail("input_invalid", 422)
        return 1 if history else None
    if len(pairs) != 1:
        _fail("input_invalid", 422)
    key, value = pairs[0]
    if history and key == "page" and re.fullmatch(r"[1-9][0-9]{0,15}", value) and int(value) <= MAX_PAGE:
        return int(value)
    if index and key == "task_ids" and len(value.encode("utf-8")) <= 65536:
        try:
            ids = _load(value)
            if (isinstance(ids, list) and 1 <= len(ids) <= 100 and all(isinstance(item, str) for item in ids)
                    and len(set(ids)) == len(ids)):
                for item in ids:
                    _identifier(item)
                return ids
        except (ValueError, TypeError, UnicodeError):
            pass
    _fail("input_invalid", 422)
