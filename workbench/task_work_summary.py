"""Read-only Task progress. Recommendations navigate; they never authorize work."""

import json
import re
import sqlite3

from .bounded_workers import _unknown_call
from .database import read_only
from .execution_contracts import recorded_mode, resolve_execution
from .migrations import CURRENT_VERSION
from .recovery import fingerprint
from .recovery_diagnostics import JOB_TABLES
from .task_acceptance import STATUSES, _load, _durable_source
from .store import decode


LIMIT = 20
KINDS = dict(zip((table for table, _ in JOB_TABLES),
                 ("coding", "suggestion", "pi", "workers", "question", "dispatch")))
ORDER = {"unknown": 0, "prepared": 1, "question": 2}


class WorkSummaryError(ValueError):
    def __init__(self, code="task_work_summary_invalid", status=409):
        self.code, self.status = code, status
        super().__init__(code)


def _id(value):
    if not isinstance(value, str) or not value or len(value) > 100 or value.strip() != value:
        raise WorkSummaryError()
    value.encode("utf-8")
    return value


def _page(rows, total=None, limit=LIMIT):
    return {"items": rows[:limit], "total": len(rows) if total is None else total,
            "has_more": (len(rows) if total is None else total) > limit}


class TaskWorkSummaryService:
    def __init__(self, store, acceptance, plans):
        self.store, self.acceptance, self.plans = store, acceptance, plans

    def read(self, task_id):
        try:
            _id(task_id)
        except (ValueError, UnicodeError):
            raise WorkSummaryError("task_work_summary_parameters_invalid", 422) from None
        try:
            with read_only(self.store.path) as db:
                db.row_factory = sqlite3.Row
                if db.execute("PRAGMA user_version").fetchone()[0] != CURRENT_VERSION:
                    raise WorkSummaryError()
                if not db.execute("SELECT 1 FROM tasks WHERE id=?", (task_id,)).fetchone():
                    raise WorkSummaryError("task_work_summary_unavailable", 404)
                return self.read_in(db, task_id)
        except WorkSummaryError:
            raise
        except (sqlite3.OperationalError, OSError):
            raise WorkSummaryError("task_work_summary_read_failed", 503) from None
        except (ValueError, KeyError, TypeError, AttributeError, IndexError, sqlite3.Error):
            raise WorkSummaryError() from None

    def read_in(self, db, task_id):
        # Reuse the same review, source and mutex evidence as actual human acceptance.
        current = self.acceptance.current_in(db, task_id)
        snapshot = current["snapshot"]
        plan = self.plans.read_in(db, task_id)
        if db.execute(
            "SELECT 1 FROM runs WHERE task_id=? AND status NOT IN ("
            + ",".join("?" for _ in STATUSES) + ") LIMIT 1", (task_id, *STATUSES),
        ).fetchone():
            raise WorkSummaryError()
        pending, pending_total = [], 0

        def observe(kind, state, request_id, run_id=None, question_id=None, identity=None):
            nonlocal pending_total
            for value in (request_id, run_id, question_id):
                if value is not None:
                    _id(value)
            if run_id is not None and not db.execute(
                "SELECT 1 FROM runs WHERE id=? AND task_id=?", (run_id, task_id),
            ).fetchone():
                raise WorkSummaryError()
            item = {"id": kind + ":" + fingerprint([request_id, identity or question_id or request_id])[:32],
                    "kind": kind, "state": state, "request_id": request_id,
                    "run_id": run_id, "question_id": question_id}
            pending_total += 1
            pending.append(item)
            pending.sort(key=lambda row: (ORDER[row["state"]], row["id"]))
            del pending[LIMIT:]

        for table, mode in JOB_TABLES:
            unknown = "outcome_unknown" if table != "coding_jobs" else "0"
            for row in db.execute(
                f"SELECT request_id,state,run_id,candidate_hash,candidate,{unknown} AS uncertain FROM {table} "
                f"WHERE task_id=? AND (state IN ('prepared','applying','unknown') OR {unknown}=1)",
                (task_id,),
            ):
                if (row["state"] not in {"prepared", "applying", "unknown", "applied", "discarded", "rejected"} or
                        row["uncertain"] not in (0, 1) or
                        not isinstance(row["candidate_hash"], str) or
                        not re.fullmatch(r"[a-f0-9]{64}", row["candidate_hash"])):
                    raise WorkSummaryError()
                candidate = _load(row["candidate"])
                hashed = ({key: candidate[key] for key in ("config", "source", "model")}
                          if mode == "plan-suggestion-v1" and isinstance(candidate, dict) else
                          {key: value for key, value in candidate.items() if key != "candidate_hash"})
                if (not isinstance(candidate, dict) or candidate.get("candidate_hash") != row["candidate_hash"]
                        or fingerprint(hashed) != row["candidate_hash"]):
                    raise WorkSummaryError()
                selected_task = (candidate.get("snapshot", {}).get("task_id") if mode == "coding-v1" else
                                 candidate.get("source", {}).get("task", {}).get("id") if mode == "plan-suggestion-v1" else
                                 candidate.get("task_id"))
                if selected_task != task_id:
                    raise WorkSummaryError()
                if row["run_id"] is not None:
                    source = db.execute("SELECT request_id,context FROM runs WHERE id=? AND task_id=?",
                                        (row["run_id"], task_id)).fetchone()
                    if source is None or source["request_id"] != row["request_id"] or recorded_mode(json.loads(source["context"])) != mode:
                        raise WorkSummaryError()
                observe(KINDS[table], "unknown" if row["uncertain"] or row["state"] != "prepared" else "prepared",
                        row["request_id"], row["run_id"])
        for row in db.execute("SELECT id,request_id FROM task_turns WHERE task_id=? AND state='prepared'", (task_id,)):
            observe("turn", "prepared", row["request_id"], identity=row["id"])
        for row in db.execute(
            "SELECT i.request_id,i.source_run_id,i.state FROM recovery_intents i JOIN runs r "
            "ON r.id=i.source_run_id WHERE r.task_id=? AND i.state IN ('prepared','applying','unknown')", (task_id,),
        ):
            observe("recovery", "prepared" if row["state"] == "prepared" else "unknown",
                    row["request_id"], row["source_run_id"])
        for row in db.execute("SELECT * FROM worker_questions WHERE task_id=? AND state='pending'", (task_id,)):
            from .worker_questions import _validate_question_row
            _validate_question_row(db, row)
            observe("question_prompt", "question", row["source_request_id"], row["source_run_id"], row["id"])
        groups = set()
        for row in db.execute("SELECT * FROM dispatch_questions WHERE task_id=? AND state='pending'", (task_id,)):
            from .question_dispatch import public_group
            if row["group_request_id"] not in groups:
                group = public_group(db, row["group_request_id"])
                if group["task_id"] != task_id:
                    raise WorkSummaryError()
                groups.add(row["group_request_id"])
            observe("dispatch_prompt", "question", row["group_request_id"], row["source_run_id"], row["id"])
        # Historical uncertainty remains relevant after a later successful Run.
        for call in db.execute(
            "SELECT c.*,r.request_id,r.status AS run_status FROM calls c JOIN runs r ON r.id=c.run_id WHERE r.task_id=?",
            (task_id,),
        ):
            diagnostics = _load(call["error_detail"])
            if (not isinstance(diagnostics, dict) or call["run_status"] not in STATUSES or
                    call["status"] not in {"running", "succeeded", "failed", "interrupted", "canceled"}):
                raise WorkSummaryError()
            if call["agent_id"] is not None and not db.execute(
                "SELECT 1 FROM agents WHERE id=? AND run_id=? AND model_id=?",
                (call["agent_id"], call["run_id"], call["model_id"]),
            ).fetchone():
                raise WorkSummaryError()
            if _unknown_call(call):
                observe("call", "unknown", call["request_id"], call["run_id"], identity=call["id"])
        active = [dict(row) for row in db.execute(
            "SELECT id,status,created_at FROM runs WHERE task_id=? AND status NOT IN ('succeeded','failed','canceled') "
            "ORDER BY created_at DESC,rowid ASC LIMIT ?", (task_id, LIMIT),
        )]
        active_total = db.execute(
            "SELECT count(*) FROM runs WHERE task_id=? AND status NOT IN ('succeeded','failed','canceled')", (task_id,),
        ).fetchone()[0]
        if any(row["status"] not in STATUSES for row in active):
            raise WorkSummaryError()
        for row in active:
            recorded = decode(db.execute("SELECT * FROM runs WHERE id=? AND task_id=?", (row["id"], task_id)).fetchone())
            execution = resolve_execution(recorded)
            _durable_source(db, recorded, execution)
        run = snapshot["run"]
        action = {"kind": "arrange", "run_id": None, "target": None}
        progress = "not_started"
        if pending:
            selected = pending[0]
            progress = {"unknown": "needs_reconciliation", "prepared": "awaiting_confirmation", "question": "needs_answer"}[selected["state"]]
            action = {"kind": "question" if selected["state"] == "question" else "request",
                      "run_id": selected["run_id"], "target": selected}
        elif active:
            progress = "paused" if active[0]["status"] in {"paused", "interrupted"} else "active"
            action = {"kind": "work", "run_id": active[0]["id"], "target": None}
        elif "task_acceptance_operation_pending" in current["blockers"]:
            # A new mutex must never silently become permission to start work.
            raise WorkSummaryError()
        elif plan["gate"] and (not plan["gate"]["ready"] or plan["gate"].get("membership") == "retired"):
            progress = "retired" if plan["gate"].get("membership") == "retired" else "prerequisite"
            action["kind"] = "plan"
        elif run:
            action = {"kind": "review", "run_id": run["id"], "target": None}
            if current["status"] in {"accepted", "stale", "changes_requested"}:
                progress = {"accepted": "accepted", "stale": "stale", "changes_requested": "rework"}[current["status"]]
            elif run["mode"] == "coding-v1":
                progress = "coding_failed" if "task_acceptance_tests_failed" in current["blockers"] else (
                    "coding_passed" if run["status"] == "succeeded" and "task_acceptance_tests_unavailable" not in current["blockers"] else "failed")
            elif run["status"] != "succeeded":
                progress = "failed"
            else:
                progress = "needs_review" if snapshot["review"]["state"] == "accepted" else "research_ready"
        children = [] if plan["plan"] is None else [{
            "id": item["task"]["id"], "title": item["task"]["title"], "review": item["review"]["state"],
            "ready": item["gate"]["ready"] if item["gate"] else True,
        } for item in plan["plan"]["items"]]
        if len(children) > 8:
            raise WorkSummaryError()
        work = [] if run is None else [dict(row) for row in db.execute(
            "SELECT id,role,title,status FROM agents WHERE run_id=? ORDER BY rowid LIMIT ?", (run["id"], LIMIT),
        )]
        work_total = 0 if run is None else db.execute("SELECT count(*) FROM agents WHERE run_id=?", (run["id"],)).fetchone()[0]
        events = [] if run is None else [dict(row) for row in db.execute(
            "SELECT seq,kind,created_at FROM events WHERE run_id=? ORDER BY seq DESC LIMIT 10", (run["id"],),
        )]
        event_total = 0 if run is None else db.execute("SELECT count(*) FROM events WHERE run_id=?", (run["id"],)).fetchone()[0]
        value = {
            "schema_version": 1, "unit": "task_work_summary", "task": snapshot["task"],
            "run": run, "progress": progress, "review": snapshot["review"]["state"],
            "acceptance": {"status": current["status"], "revision": current["revision"],
                           "can_accept": current["can_accept"], "can_request_changes": current["can_request_changes"]},
            "blockers": current["blockers"], "scope_hash": snapshot["scope_hash"],
            "pending": _page(pending, pending_total), "active": _page(active, active_total),
            "children": children, "work": _page(work, work_total), "events": _page(events, event_total, 10),
            "evidence": _page(snapshot["artifacts"]), "recommended_action": action,
        }
        value["summary_hash"] = fingerprint(value)
        return value
