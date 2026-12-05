"""Explicit reviewed research input for an isolated coding candidate."""

from __future__ import annotations

import hashlib
import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .coding_runner import CodingError
from .recovery import fingerprint
from .task_artifacts import ArtifactReference, artifact_record, select_artifacts

RESEARCH_MODES = {
    "local-superagent", "pi-tools-v1", "bounded-workers-v1",
    "question-worker-v1", "question-workers-v1",
}


class CodingReportReference(ArtifactReference):
    review_id: str = Field(min_length=1, max_length=100)
    source_hash: str = Field(pattern=r"^[0-9a-f]{64}$")


def valid_references(value):
    if value is None or not 1 <= len(value) <= 2 or len({ref.id for ref in value}) != len(value):
        raise ValueError("coding_reports_invalid")
    return value


class ReportReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=100)
    seq: int = Field(ge=1)
    decision: Literal["accepted"]
    created_at: str = Field(min_length=1)


class ReportSource(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    request_id: str = Field(min_length=1, max_length=100)
    mode: Literal[
        "local-superagent", "pi-tools-v1", "bounded-workers-v1",
        "question-worker-v1", "question-workers-v1",
    ]
    identity_hash: str = Field(pattern=r"^[0-9a-f]{64}$")


class FrozenReport(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=100)
    run_id: str = Field(min_length=1, max_length=100)
    task_id: str = Field(min_length=1, max_length=100)
    title: str
    kind: Literal["report"]
    created_at: str = Field(min_length=1)
    content: str = Field(min_length=1)
    bytes: int = Field(ge=1, le=32768)
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    body_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    review: ReportReview
    source: ReportSource

    @model_validator(mode="after")
    def intact_body(self):
        record = artifact_record(self.model_dump())
        if (
            "\0" in self.content or record["bytes"] != self.bytes or record["sha256"] != self.sha256
            or hashlib.sha256(self.content.encode("utf-8")).hexdigest() != self.body_sha256
        ):
            raise ValueError("coding_reports_inconsistent")
        return self


def _review(db, row):
    event = db.execute(
        "SELECT * FROM events WHERE entity_id=? AND kind='artifact.reviewed' ORDER BY seq DESC LIMIT 1",
        (row["id"],),
    ).fetchone()
    if (row["decision"] != "accepted" or event is None or event["actor"] != "user"
            or event["run_id"] != row["run_id"] or json.loads(event["payload"]) != {"decision": "accepted"}):
        raise CodingError("coding_reports_unaccepted")
    return {"id": event["id"], "seq": event["seq"], "decision": "accepted", "created_at": event["created_at"]}


def _source(db, row, task_id):
    # Reuse durable result admission, without requiring the report to be Task-latest.
    from .task_acceptance import _run_record, _durable_source
    from .bounded_workers import _unknown_call

    run, execution = _run_record(db, row["run_id"], task_id)
    if run["status"] != "succeeded" or execution.mode not in RESEARCH_MODES:
        raise CodingError("coding_reports_source_unavailable")
    if row["source_artifact_id"] is not None:
        raise CodingError("coding_reports_source_unavailable")
    _durable_source(db, run, execution)
    agents = [dict(value) for value in db.execute("SELECT * FROM agents WHERE run_id=? ORDER BY id", (run["id"],))]
    calls = [dict(value) for value in db.execute("SELECT * FROM calls WHERE run_id=? ORDER BY id", (run["id"],))]
    by_agent = {agent["id"]: agent for agent in agents}
    agent = by_agent.get(row["agent_id"])
    if agent is None or agent["status"] != "succeeded" or agent["source_agent_id"] is not None:
        raise CodingError("coding_reports_source_unavailable")
    if not calls or any(call["status"] not in {"succeeded", "failed"} or _unknown_call(call) for call in calls):
        raise CodingError("coding_reports_source_unavailable")
    for call in calls:
        owner = by_agent.get(call["agent_id"])
        model = run["context"]["models"].get(call["model_id"])
        if (owner is None or model is None or owner["model_id"] != call["model_id"]
                or call["requested_model"] != model["model"]):
            raise CodingError("coding_reports_source_unavailable")
    if not any(call["agent_id"] == agent["id"] and call["status"] == "succeeded" for call in calls):
        raise CodingError("coding_reports_source_unavailable")
    durable = None
    if execution.mode == "local-superagent":
        if agent["step_key"] != "synthesis" or agent["role"] != "reviewer" or agent["output"] != row["content"]:
            raise CodingError("coding_reports_source_unavailable")
    elif execution.mode == "pi-tools-v1":
        from .pi_tool_runs import run_candidate
        durable = run_candidate(db, run)
        if agent["output"] != row["content"]:
            raise CodingError("coding_reports_source_unavailable")
    elif execution.mode == "bounded-workers-v1":
        from .bounded_workers import public_run_summary
        durable = public_run_summary(db, db.execute(
            "SELECT * FROM worker_dispatch_jobs WHERE run_id=?", (run["id"],),
        ).fetchone())
        if durable["outcome_unknown"] or not any(
            worker["status"] == "succeeded" and worker["artifact_id"] == row["id"]
            for worker in durable["workers"]
        ) or agent["output"] != row["content"]:
            raise CodingError("coding_reports_source_unavailable")
    elif execution.mode == "question-worker-v1":
        from .worker_questions import _public_job, parse_response
        durable = _public_job(db, db.execute("SELECT * FROM question_run_jobs WHERE run_id=?", (run["id"],)).fetchone())
        if (durable["run"]["outcome_unknown"] or durable["result"] != {"type": "report", "artifact_id": row["id"]}
                or parse_response(agent["output"], answer=durable["stage"] == "answer").get("report") != row["content"]):
            raise CodingError("coding_reports_source_unavailable")
    else:
        from .question_dispatch import public_job
        durable = public_job(db, db.execute("SELECT * FROM question_dispatch_jobs WHERE run_id=?", (run["id"],)).fetchone())
        if durable["run"]["outcome_unknown"] or not any(
            worker["status"] == "succeeded" and worker["result"] == {"type": "report", "artifact_id": row["id"]}
            for worker in durable["workers"]
        ):
            raise CodingError("coding_reports_source_unavailable")
    return {
        "request_id": run["request_id"], "mode": execution.mode,
        "identity_hash": fingerprint({"run": run, "agents": agents, "calls": calls, "durable": durable}),
    }


def _selected(db, task_id, ref):
    record = select_artifacts(db, task_id, [ref], CodingError)[0]
    row = db.execute("SELECT * FROM artifacts WHERE id=?", (record["id"],)).fetchone()
    try:
        if record["kind"] != "report":
            raise CodingError("coding_reports_source_unavailable")
        review, source = _review(db, row), _source(db, row, task_id)
        if review["id"] != ref.review_id or source["identity_hash"] != ref.source_hash:
            raise CodingError("coding_reports_changed")
        value = {**record, "body_sha256": hashlib.sha256(record["content"].encode()).hexdigest(),
                 "review": review, "source": source}
        return FrozenReport.model_validate(value).model_dump()
    except CodingError:
        raise
    except (ValueError, KeyError, TypeError, AttributeError, UnicodeError) as exc:
        raise CodingError("coding_reports_source_unavailable") from exc


def select_reports(db, task_id, refs):
    return [_selected(db, task_id, ref) for ref in valid_references(refs)]


def validate_frozen_reports(candidate, config):
    try:
        snapshot = candidate["snapshot"]
        if config.report_refs is None:
            if "reports" in snapshot:
                raise ValueError("unexpected_reports")
            return
        reports = snapshot["reports"]
        if not isinstance(reports, list) or len(reports) != len(config.report_refs):
            raise ValueError("reports_missing")
        for value, ref in zip(reports, config.report_refs):
            report = FrozenReport.model_validate(value)
            if (report.task_id != snapshot["task_id"] or report.id != ref.id or report.sha256 != ref.sha256
                    or report.review.id != ref.review_id or report.source.identity_hash != ref.source_hash):
                raise ValueError("reports_mismatch")
        if sum(value["bytes"] for value in reports) > 65536:
            raise ValueError("reports_too_large")
    except (ValueError, KeyError, TypeError, UnicodeError) as exc:
        raise CodingError("coding_reports_inconsistent") from exc


def require_current_reports(db, candidate, config):
    validate_frozen_reports(candidate, config)
    if config.report_refs is not None and select_reports(
        db, candidate["snapshot"]["task_id"], config.report_refs,
    ) != candidate["snapshot"]["reports"]:
        raise CodingError("coding_reports_changed")


def report_page(db, task_id, page):
    predicate = "r.task_id=? AND r.run_kind='execution' AND r.status IN ('succeeded','failed','canceled') AND a.kind='report'"
    total = db.execute(
        f"SELECT count(*) FROM artifacts a JOIN runs r ON r.id=a.run_id WHERE {predicate}", (task_id,),
    ).fetchone()[0]
    pages, current = max(1, (total + 19) // 20), min(page, max(1, (total + 19) // 20))
    rows = db.execute(
        "SELECT a.id,a.run_id,a.title,a.kind,a.created_at,a.decision,r.task_id,"
        "length(CAST(a.content AS BLOB)) AS bytes,"
        "CASE WHEN length(CAST(a.content AS BLOB)) BETWEEN 1 AND 32768 THEN a.content ELSE NULL END AS content"
        f" FROM artifacts a JOIN runs r ON r.id=a.run_id WHERE {predicate}"
        " ORDER BY a.created_at DESC,a.id ASC LIMIT 20 OFFSET ?", (task_id, (current - 1) * 20),
    ).fetchall()
    items = []
    for row in rows:
        item = {key: row[key] for key in ("id", "run_id", "task_id", "title", "created_at", "bytes", "decision")}
        reason, reference = None, None
        if row["content"] is None:
            reason = "body_unavailable"
        elif row["decision"] != "accepted":
            reason = "report_unaccepted"
        else:
            try:
                full = db.execute("SELECT * FROM artifacts WHERE id=?", (row["id"],)).fetchone()
                review, source = _review(db, full), _source(db, full, task_id)
                record = artifact_record(row)
                FrozenReport.model_validate({
                    **record, "body_sha256": hashlib.sha256(record["content"].encode()).hexdigest(),
                    "review": review, "source": source,
                })
                reference = {"id": row["id"], "sha256": record["sha256"],
                             "review_id": review["id"], "source_hash": source["identity_hash"]}
            except (CodingError, ValueError, KeyError, TypeError, AttributeError, UnicodeError):
                reference, reason = None, "source_unavailable"
        items.append({**item, "reference": reference, "reason": reason})
    return {"schema_version": 1, "unit": "coding_reports", "task_id": task_id, "items": items,
            "total": total, "requested_page": page, "page": current, "page_size": 20, "total_pages": pages,
            "has_more": current < pages, "order": "artifacts-created-v1"}
