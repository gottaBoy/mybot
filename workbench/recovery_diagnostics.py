"""Bounded, metadata-only recovery observations. Never initializes or executes."""

import json
import re
import sqlite3

from .database import read_only
from .execution_contracts import DEFAULT_MODE, recorded_mode
from .bounded_workers import _unknown_call
from .migrations import CURRENT_VERSION


LIMIT = 64
IDENTIFIER = re.compile(r"^[A-Za-z0-9_-]{1,100}$")
JOB_TABLES = (
    ("coding_jobs", "coding-v1"), ("plan_suggestion_jobs", "plan-suggestion-v1"),
    ("pi_tool_jobs", "pi-tools-v1"), ("worker_dispatch_jobs", "bounded-workers-v1"),
    ("question_run_jobs", "question-worker-v1"), ("question_dispatch_jobs", "question-workers-v1"),
)


class DiagnosticError(ValueError):
    def __init__(self, code, status=409):
        super().__init__(code)
        self.code, self.status = code, status


def validate(task_id, run_id=None, request_id=None):
    if (
        not isinstance(task_id, str) or not IDENTIFIER.fullmatch(task_id)
        or (run_id is None) == (request_id is None)
        or any(value is not None and (not isinstance(value, str) or not IDENTIFIER.fullmatch(value))
               for value in (run_id, request_id))
    ):
        raise DiagnosticError("recovery_diagnostic_parameters_invalid", 422)


def _page(db, sql, parameters):
    rows = [dict(row) for row in db.execute(sql + " LIMIT ?", (*parameters, LIMIT + 1))]
    return rows[:LIMIT], len(rows) > LIMIT


def read_diagnostic(path, task_id, run_id=None, request_id=None):
    validate(task_id, run_id, request_id)
    try:
        with read_only(path) as db:
            db.row_factory = sqlite3.Row
            if db.execute("PRAGMA user_version").fetchone()[0] != CURRENT_VERSION:
                raise DiagnosticError("recovery_diagnostic_schema_unavailable")
            return _read(db, task_id, run_id, request_id)
    except DiagnosticError:
        raise
    except (sqlite3.OperationalError, OSError):
        raise DiagnosticError("recovery_diagnostic_read_failed", 503) from None
    except (ValueError, KeyError, TypeError, AttributeError, sqlite3.Error):
        raise DiagnosticError("recovery_diagnostic_record_invalid") from None


def _read(db, task_id, run_id, request_id):
    if db.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone() is None:
        raise DiagnosticError("recovery_diagnostic_task_unavailable", 404)
    run = db.execute(
        "SELECT id,task_id,request_id,status,source_run_id,json_type(context,'$.mode') AS mode_type,"
        "json_extract(context,'$.mode') AS recorded_mode,json_extract(context,'$.hash') AS context_hash "
        "FROM runs WHERE task_id=? AND " + ("id=?" if run_id else "request_id=?"),
        (task_id, run_id or request_id),
    ).fetchone()
    jobs = []
    for table, mode in JOB_TABLES:
        row = db.execute(
            f"SELECT request_id,task_id,state,run_id,candidate_hash,created_at"
            + (",outcome_unknown" if table != "coding_jobs" else "")
            + f" FROM {table} WHERE task_id=? AND " + ("run_id=?" if run else "request_id=?"),
            (task_id, run["id"] if run else request_id),
        ).fetchone()
        if row is not None:
            jobs.append((dict(row), mode))
    if run is None and not jobs:
        raise DiagnosticError("recovery_diagnostic_selection_unavailable", 404)
    if len(jobs) > 1:
        raise DiagnosticError("recovery_diagnostic_record_invalid")
    job, mode = jobs[0] if jobs else (None, DEFAULT_MODE)
    if job is not None and (
        not IDENTIFIER.fullmatch(job["request_id"])
        or re.fullmatch(r"[0-9a-f]{64}", job["candidate_hash"]) is None
        or job["state"] not in {"prepared", "applied", "applying", "unknown", "discarded", "rejected"}
        or job.get("outcome_unknown", 0) not in (0, 1)
    ):
        raise DiagnosticError("recovery_diagnostic_record_invalid")
    if run is None:
        if run_id is not None or job["run_id"] is not None or job["state"] not in {
            "prepared", "discarded", "applying", "unknown", "rejected",
        }:
            raise DiagnosticError("recovery_diagnostic_record_invalid")
        phase = job["state"]
        calls = agents = evidence = []
        calls_more = agents_more = evidence_more = False
        call_total = evidence_total = 0
        unknown = bool(job.get("outcome_unknown") or job["state"] in {"applying", "unknown"})
        event = None
        run_projection = None
        final_evidence = False
    else:
        context = {"mode": run["recorded_mode"]} if run["mode_type"] is not None else {}
        actual_mode = recorded_mode(context)
        mode = actual_mode
        if job is not None and (
            mode != jobs[0][1] or job["run_id"] != run["id"] or job["request_id"] != run["request_id"]
            or job["candidate_hash"] != run["context_hash"]
        ):
            raise DiagnosticError("recovery_diagnostic_record_invalid")
        if mode != DEFAULT_MODE and job is None:
            raise DiagnosticError("recovery_diagnostic_record_invalid")
        if (
            run["status"] not in {"queued", "running", "pause_requested", "cancel_requested",
                                 "paused", "interrupted", "succeeded", "failed", "canceled"}
            or not IDENTIFIER.fullmatch(run["request_id"])
        ):
            raise DiagnosticError("recovery_diagnostic_record_invalid")
        if actual_mode != mode:
            raise DiagnosticError("recovery_diagnostic_record_invalid")
        calls, calls_more = _page(db,
            "SELECT id,run_id,agent_id,model_id,attempt,status,input_tokens,output_tokens,duration_ms,"
            "error,error_detail,started_at,ended_at FROM calls WHERE run_id=? ORDER BY rowid", (run["id"],))
        agents, agents_more = _page(db,
            "SELECT id,run_id,step_key,role,status,model_id,source_agent_id FROM agents WHERE run_id=? ORDER BY rowid",
            (run["id"],))
        evidence, evidence_more = _page(db,
            "SELECT id,run_id,agent_id,kind,decision,source_artifact_id,created_at "
            "FROM artifacts WHERE run_id=? ORDER BY rowid", (run["id"],))
        call_total = db.execute("SELECT COUNT(*) FROM calls WHERE run_id=?", (run["id"],)).fetchone()[0]
        evidence_total = db.execute("SELECT COUNT(*) FROM artifacts WHERE run_id=?", (run["id"],)).fetchone()[0]
        unknown = bool(job and job.get("outcome_unknown")) or any(
            call["status"] == "running" or _unknown_call(call) for call in calls)
        # Omitted call rows must not imply a known processing outcome.
        if calls_more and not unknown:
            unknown = None
        for call in calls:
            if call["agent_id"] is not None and not db.execute(
                "SELECT 1 FROM agents WHERE id=? AND run_id=? AND model_id=?",
                (call["agent_id"], run["id"], call["model_id"]),
            ).fetchone():
                raise DiagnosticError("recovery_diagnostic_record_invalid")
            for field in ("input_tokens", "output_tokens", "duration_ms"):
                if call[field] is not None and (type(call[field]) is not int or call[field] < 0):
                    raise DiagnosticError("recovery_diagnostic_record_invalid")
            call["usage"] = "known" if call["input_tokens"] is not None and call["output_tokens"] is not None else "unknown"
            del call["error_detail"]
            del call["error"]
        for artifact in evidence:
            if artifact["agent_id"] is not None and not db.execute(
                "SELECT 1 FROM agents WHERE id=? AND run_id=?", (artifact["agent_id"], run["id"]),
            ).fetchone():
                raise DiagnosticError("recovery_diagnostic_record_invalid")
        event_row = db.execute(
            "SELECT seq,kind,created_at FROM events WHERE run_id=? ORDER BY seq DESC LIMIT 1", (run["id"],),
        ).fetchone()
        event = dict(event_row) if event_row else None
        phase = (
            run["status"] if run["status"] in {"queued", "interrupted", "paused", "pause_requested",
                                               "cancel_requested", "failed", "canceled", "succeeded"} else
            "model_in_flight" if any(call["status"] == "running" for call in calls) else
            "evidence_recorded" if evidence_total else "claimed"
        )
        run_projection = {key: run[key] for key in ("id", "task_id", "request_id", "status", "source_run_id")}
        final_evidence = db.execute(
            "SELECT 1 FROM artifacts WHERE run_id=? AND kind IN ('report','plan_suggestion') LIMIT 1",
            (run["id"],),
        ).fetchone() is not None
    locks = []
    truncated_locks = False
    for table, _ in JOB_TABLES:
        predicate = "state IN ('prepared','applying','unknown')" + (
            " OR outcome_unknown=1" if table != "coding_jobs" else "")
        rows, more = _page(db,
            f"SELECT request_id,state FROM {table} WHERE task_id=? AND ({predicate}) ORDER BY rowid", (task_id,))
        locks.extend({"kind": table, **row} for row in rows)
        truncated_locks |= more
    for table, sql in (
        ("recovery_intents", "SELECT i.request_id,i.state FROM recovery_intents i JOIN runs r "
         "ON r.id=i.source_run_id WHERE r.task_id=? AND i.state IN ('prepared','applying','unknown') ORDER BY i.rowid"),
        ("task_turns", "SELECT request_id,state FROM task_turns WHERE task_id=? AND state='prepared' ORDER BY rowid"),
        ("worker_questions", "SELECT source_request_id AS request_id,state FROM worker_questions "
         "WHERE task_id=? AND state='pending' ORDER BY rowid"),
        ("dispatch_questions", "SELECT group_request_id AS request_id,state FROM dispatch_questions "
         "WHERE task_id=? AND state='pending' ORDER BY rowid"),
        ("runs", "SELECT request_id,status AS state FROM runs WHERE task_id=? "
         "AND status NOT IN ('succeeded','failed','canceled') ORDER BY rowid"),
    ):
        rows, more = _page(db, sql, (task_id,))
        locks.extend({"kind": table, **row} for row in rows)
        truncated_locks |= more
    uncertain_calls, more = _page(db,
        "SELECT r.request_id,c.id AS call_id,c.status,c.error,c.error_detail FROM calls c "
        "JOIN runs r ON r.id=c.run_id WHERE r.task_id=? "
        "AND (c.status!='succeeded' OR c.error IS NOT NULL OR c.error_detail!='{}') ORDER BY c.rowid",
        (task_id,))
    for call in uncertain_calls:
        if call["status"] == "running" or _unknown_call(call):
            locks.append({"kind": "calls", "request_id": call["request_id"],
                          "call_id": call["call_id"], "state": "processing_unknown"})
    truncated_locks |= more
    truncated_locks |= len(locks) > LIMIT
    return {
        "schema_version": 1, "unit": "recovery_diagnostic", "task_id": task_id,
        "selector": {"run_id": run_id, "request_id": request_id}, "mode": mode,
        "run": run_projection, "request": job, "persisted_phase": phase,
        "processing_unknown": unknown, "last_event": event,
        "final_evidence_recorded": final_evidence,
        "calls": {"items": calls, "total": call_total, "has_more": calls_more},
        "agents": {"items": agents, "has_more": agents_more},
        "evidence": {"items": evidence, "total": evidence_total, "has_more": evidence_more},
        "unresolved_requests": {"items": locks[:LIMIT], "has_more": truncated_locks},
        "execution_authorized_by_read": False,
    }
