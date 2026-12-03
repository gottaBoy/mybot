"""Real process exit evidence; no external model requests or primary data."""

import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

import pytest

from execution_recovery_process import MARKER


@pytest.fixture
def owned_root():
    with tempfile.TemporaryDirectory(prefix="mybot-execution-recovery.", dir="/tmp") as directory:
        root = Path(directory)
        (root / "marker").write_text(MARKER)
        (root / "marker").chmod(0o600)
        yield root


def process(root, command, **options):
    arguments = [sys.executable, "tests/execution_recovery_process.py", command, "--root", str(root)]
    for key, value in options.items():
        arguments.extend(["--" + key.replace("_", "-"), value])
    result = subprocess.run(
        arguments, env={**os.environ, "PYTHONPATH": ".:tests"},
        capture_output=True, text=True, timeout=25,
    )
    expected = 71 if command == "initial" else 72 if "recovery_exit" in options else 0
    assert result.returncode == expected, result.stderr + result.stdout
    if command == "restart" and expected == 0:
        files = sorted(root.glob("restart-*.json"))
        return json.loads(files[-1].read_text())


def records(root, table):
    path = root / "data" / "workbench.sqlite3"
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
        db.row_factory = sqlite3.Row
        return [dict(row) for row in db.execute(f'SELECT * FROM "{table}" ORDER BY rowid')]


def snapshot(root):
    path = root / "data" / "workbench.sqlite3"
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
        tables = [row[0] for row in db.execute(
            "SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name"
        )]
    return {name: records(root, name) for name in tables}


def assert_unknown(recovered):
    assert recovered["job"]["run"]["outcome_unknown"] is True
    assert len(recovered["unknown_probes"]) == 7
    assert {result["status"] for result in recovered["unknown_probes"].values()} == {409}, recovered["unknown_probes"]


def test_single_started_request_becomes_terminal_unknown_not_live(owned_root):
    process(owned_root, "initial", point="provider_received")
    before = records(owned_root, "calls")
    assert len(before) == 1 and before[0]["status"] == "running"
    recovered = process(owned_root, "restart")
    assert recovered["job_status"] == recovered["detail_status"] == 200
    assert recovered["provider_entries"] == 1
    assert recovered["job"]["run"]["outcome_unknown"] is True
    call = recovered["detail"]["calls"][0]
    assert call["status"] == "interrupted"
    assert call["error"] == "server_interrupted" and call["ended_at"] is not None
    assert call["input_tokens"] is call["output_tokens"] is None
    assert_unknown(recovered)


def test_single_published_question_remains_readable_after_abrupt_exit(owned_root):
    process(owned_root, "initial", point="result_published")
    assert len(records(owned_root, "worker_questions")) == 1
    recovered = process(owned_root, "restart")
    assert recovered["job_status"] == recovered["listing_status"] == recovered["detail_status"] == 200
    assert recovered["provider_entries"] == 1
    assert recovered["job"]["run"]["status"] == "succeeded"
    assert recovered["job"]["run"]["outcome_unknown"] is False
    assert recovered["listing"]["question"]["state"] == "pending"
    assert recovered["listing"]["question"]["source_call_id"] == recovered["detail"]["calls"][0]["id"]


POINTS = (
    "prepared", "authorized", "parent_claimed", "call_started", "provider_received",
    "call_metered", "agent_output", "publication_before_commit", "result_published", "completed",
)


@pytest.mark.parametrize("mode", ["single", "workers", "group"])
@pytest.mark.parametrize("point", POINTS)
def test_process_boundaries_preserve_receipt_usage_and_never_replay(owned_root, mode, point):
    process(owned_root, "initial", mode=mode, point=point)
    state = json.loads((owned_root / "state.json").read_text())
    before = snapshot(owned_root)
    source_files = {file.name: file.read_bytes() for file in (owned_root / "workspace").iterdir()}
    job_table = {"single": "question_run_jobs", "workers": "worker_dispatch_jobs", "group": "question_dispatch_jobs"}[mode]
    candidate = before[job_table][0]["candidate"]
    recovered = process(owned_root, "restart")
    assert recovered["job_status"] == recovered["listing_status"] == 200
    assert recovered["job"]["candidate"] == state["job"]["candidate"]
    after = snapshot(owned_root)
    assert after[job_table][0]["candidate"] == candidate
    for field in ("request_id", "task_id", "input_hash", "candidate_hash", "created_at"):
        assert after[job_table][0][field] == before[job_table][0][field]
    assert source_files == {file.name: file.read_bytes() for file in (owned_root / "workspace").iterdir()}
    assert all(row["decision"] == "pending" for row in after["artifacts"])
    assert after["task_acceptance_decisions"] == after["task_acceptance_operations"] == []
    expected_requests = (
        (1 if mode == "single" else 2) if point in {"authorized", "completed"} else
        1 if point in {"provider_received", "call_metered", "agent_output",
                      "publication_before_commit", "result_published"} else 0
    )
    assert recovered["provider_entries"] == expected_requests
    if point == "prepared":
        assert recovered["job"]["state"] == "prepared" and recovered["job"]["run"] is None
        assert after["runs"] == after["calls"] == after["agents"] == []
    else:
        assert recovered["detail_status"] == 200
        assert len(after["runs"]) == 1 and len({row["id"] for row in after["calls"]}) == len(after["calls"])
        success = point in {"authorized", "completed"} or mode == "single" and point == "result_published"
        assert recovered["detail"]["run"]["status"] == ("succeeded" if success else "failed")
        uncertain = point in {"call_started", "provider_received"}
        assert recovered["job"]["run"]["outcome_unknown"] is uncertain
        assert all(row["status"] not in {"running", "pending", "queued"} for row in after["agents"])
        if uncertain:
            assert_unknown(recovered)
            assert len(after["calls"]) == 1
            assert after["calls"][0]["status"] == "interrupted"
            assert after["calls"][0]["input_tokens"] is after["calls"][0]["output_tokens"] is None
        for call in after["calls"]:
            if call["status"] == "succeeded":
                assert (call["input_tokens"], call["output_tokens"]) == (17, 9)
                original = next((row for row in before["calls"] if row["id"] == call["id"]), None)
                if original:
                    assert call == original
        if point == "result_published":
            if mode == "workers":
                assert len(after["artifacts"]) == 1 and after["artifacts"] == before["artifacts"]
                assert after["worker_dispatch_attempts"][0] == before["worker_dispatch_attempts"][0]
            else:
                questions = "worker_questions" if mode == "single" else "dispatch_questions"
                assert after[questions] == before[questions] and len(after[questions]) == 1
                if mode == "group":
                    assert after["question_dispatch_attempts"][0] == before["question_dispatch_attempts"][0]
        elif point not in {"authorized", "completed"}:
            assert after["artifacts"] == after["worker_questions"] == after["dispatch_questions"] == []
        events = recovered["detail"]["events"]
        assert sum(event["kind"] == "run.succeeded" for event in events) == int(success)
    second = process(owned_root, "restart")
    assert second == recovered
    assert snapshot(owned_root) == after


@pytest.mark.parametrize("mode,point", [
    ("single", "agent_assigned"), ("single", "run_success_before_commit"),
    ("workers", "worker_claimed"), ("group", "worker_claimed"),
])
def test_claim_and_single_success_transaction_crashes(owned_root, mode, point):
    process(owned_root, "initial", mode=mode, point=point)
    recovered = process(owned_root, "restart")
    assert recovered["detail_status"] == recovered["job_status"] == 200
    assert recovered["job"]["run"]["status"] == "failed"
    assert recovered["job"]["run"]["outcome_unknown"] is False
    assert recovered["provider_entries"] == (1 if point == "run_success_before_commit" else 0)
    assert records(owned_root, "worker_questions") == records(owned_root, "artifacts") == []
    assert all(row["status"] != "pending" for row in records(owned_root, "agents"))


@pytest.mark.parametrize("mode", ["single", "workers", "group"])
@pytest.mark.parametrize("boundary", ["before_commit", "after_commit"])
def test_recovery_process_exit_is_atomic_and_idempotent(owned_root, mode, boundary):
    process(owned_root, "initial", mode=mode, point="provider_received")
    before = snapshot(owned_root)
    process(owned_root, "restart", recovery_exit=boundary)
    partial = snapshot(owned_root)
    if boundary == "before_commit":
        assert partial == before
    else:
        assert partial["calls"][0]["status"] == "interrupted"
    recovered = process(owned_root, "restart")
    assert recovered["provider_entries"] == 1
    assert_unknown(recovered)
    after = snapshot(owned_root)
    if boundary == "after_commit":
        assert after == partial
    process(owned_root, "restart")
    assert snapshot(owned_root) == after


@pytest.mark.parametrize("point", [
    "prepared", "authorized", "provider_received", "call_metered", "result_published",
    "publication_before_commit", "completed",
])
def test_answer_execution_crashes_keep_source_and_exact_request(owned_root, point):
    process(owned_root, "initial", stage="answer", point=point)
    state = json.loads((owned_root / "state.json").read_text())
    before = snapshot(owned_root)
    source = next(row for row in before["runs"] if row["id"] == state["source_run_id"])
    recovered = process(owned_root, "restart")
    assert recovered["job_status"] == recovered["listing_status"] == 200
    assert recovered["provider_entries"] == (1 if point == "prepared" else 2)
    after = snapshot(owned_root)
    assert next(row for row in after["runs"] if row["id"] == source["id"]) == source
    for table in ("agents", "calls", "artifacts", "events"):
        assert [row for row in before[table] if row["run_id"] == source["id"]] == [
            row for row in after[table] if row["run_id"] == source["id"]
        ]
    if point != "prepared":
        assert recovered["detail"]["run"]["source_run_id"] == source["id"]
        success = point in {"authorized", "result_published", "completed"}
        assert recovered["job"]["run"]["status"] == ("succeeded" if success else "failed")
        assert len(after["artifacts"]) == int(success)
    assert after["worker_questions"] == before["worker_questions"]
    if point == "provider_received":
        assert_unknown(recovered)


def test_cancellation_admitted_before_single_publication_creates_no_result(owned_root):
    process(owned_root, "initial", point="cancel_before_publish")
    before = snapshot(owned_root)
    recovered = process(owned_root, "restart")
    assert recovered["job_status"] == recovered["detail_status"] == 200
    assert recovered["job"]["run"]["status"] == "canceled"
    assert recovered["job"]["run"]["outcome_unknown"] is False
    assert recovered["provider_entries"] == 1
    assert recovered["detail"]["calls"][0]["status"] == "succeeded"
    assert recovered["job"]["result"] is None
    assert records(owned_root, "worker_questions") == records(owned_root, "artifacts") == []
    assert snapshot(owned_root) == before


def test_previous_unknown_single_job_with_live_call_is_cleaned_without_replay(owned_root):
    process(owned_root, "initial", point="provider_received")
    path = owned_root / "data" / "workbench.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("UPDATE question_run_jobs SET state='unknown',outcome_unknown=1")
        db.execute("UPDATE runs SET status='failed',error='original-recovery-error',ended_at='original-time'")
    before = snapshot(owned_root)
    recovered = process(owned_root, "restart")
    assert_unknown(recovered)
    after = snapshot(owned_root)
    assert recovered["provider_entries"] == 1
    assert after["runs"] == before["runs"]
    assert after["question_run_jobs"] == before["question_run_jobs"]
    assert after["calls"][0]["status"] == after["agents"][0]["status"] == "interrupted"
    assert after["calls"][0]["ended_at"] is not None
    process(owned_root, "restart")
    assert snapshot(owned_root) == after


@pytest.mark.parametrize("point", ["result_published", "publication_before_commit", "run_success_before_commit", "completed"])
def test_single_report_publication_is_atomic_with_run_success(owned_root, point):
    process(owned_root, "initial", point=point, result="report")
    recovered = process(owned_root, "restart")
    assert recovered["job_status"] == recovered["detail_status"] == 200
    assert recovered["provider_entries"] == 1
    success = point in {"result_published", "completed"}
    assert recovered["job"]["run"]["status"] == ("succeeded" if success else "failed")
    assert recovered["job"]["run"]["outcome_unknown"] is False
    assert len(records(owned_root, "artifacts")) == int(success)
    assert records(owned_root, "worker_questions") == []
