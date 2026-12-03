"""Actual process evidence for suggestion/native-Pi recovery."""

import json
import os
import sqlite3
import subprocess
import sys

import pytest

from test_execution_recovery_process import owned_root, records, snapshot
from execution_recovery_process import entries
from workbench.app import create_app
from workbench.config import Settings
from harness_recovery_process import JournalHarnessProvider


def process(root, command, **options):
    arguments = [sys.executable, "tests/harness_recovery_process.py", command, "--root", str(root)]
    for key, value in options.items():
        arguments.extend(["--" + key.replace("_", "-"), value])
    result = subprocess.run(
        arguments, env={**os.environ, "PYTHONPATH": ".:tests"},
        capture_output=True, text=True, timeout=25,
    )
    expected = 71 if command == "initial" else 72 if "recovery_exit" in options else 0
    assert result.returncode == expected, result.stderr + result.stdout
    if command == "restart" and expected == 0:
        return json.loads(sorted(root.glob("restart-*.json"))[-1].read_text())


@pytest.mark.parametrize("mode", ["suggestion", "pi"])
def test_first_committed_final_artifact_is_a_complete_run(owned_root, mode):
    process(owned_root, "initial", mode=mode, point="first_artifact_committed")
    before = snapshot(owned_root)
    assert len(before["artifacts"]) == 1
    recovered = process(owned_root, "restart")
    assert recovered["job_status"] == recovered["detail_status"] == 200
    assert recovered["detail"]["run"]["status"] == "succeeded"
    assert recovered["unknown"] is False
    assert recovered["provider_entries"] == (2 if mode == "pi" else 1)
    assert recovered["detail"]["agents"][0]["status"] == "succeeded"
    assert recovered["detail"]["artifacts"][0]["decision"] == "pending"
    if mode == "suggestion":
        assert recovered["job"]["artifact"]["id"] == before["artifacts"][0]["id"]


def assert_unknown(recovered, mode):
    assert recovered["unknown"] is True
    blocked = recovered["blocked"]
    assert blocked["research"] == blocked["plan-suggestions"] == blocked["same_discard"] == 409, blocked
    assert blocked["same_execute"] == (200 if mode == "suggestion" else 409), blocked
    if mode == "pi":
        assert blocked["pi-tools"] == 409


POINTS = (
    "prepared", "authorized", "parent_claimed", "agent_assigned", "call_started",
    "provider_received", "call_metered", "publication_before_commit", "first_artifact_committed", "completed",
)


@pytest.mark.parametrize("mode", ["suggestion", "pi"])
@pytest.mark.parametrize("point", POINTS)
def test_harness_process_boundaries_preserve_identity_and_stop_replay(owned_root, mode, point):
    process(owned_root, "initial", mode=mode, point=point)
    before = snapshot(owned_root)
    state = json.loads((owned_root / "state.json").read_text())
    source = {path.name: path.read_bytes() for path in (owned_root / "workspace").iterdir()}
    table = "pi_tool_jobs" if mode == "pi" else "plan_suggestion_jobs"
    recovered = process(owned_root, "restart")
    assert recovered["job_status"] == 200
    after = snapshot(owned_root)
    assert len(after["tasks"]) == 1 and all(not after[name] for name in (
        "task_plans", "task_plan_items", "task_plan_versions", "task_acceptance_decisions", "task_acceptance_operations",
    ))
    for field in ("candidate", "candidate_hash", "request_id", "task_id", "input_hash", "created_at"):
        assert before[table][0][field] == after[table][0][field]
    assert recovered["job"]["candidate"] == state["job"]["candidate"]
    assert source == {path.name: path.read_bytes() for path in (owned_root / "workspace").iterdir()}
    expected = (
        (2 if mode == "pi" else 1)
        if point in {"authorized", "first_artifact_committed", "publication_before_commit", "completed"} else
        1 if point in {"provider_received", "call_metered"} else 0
    )
    assert recovered["provider_entries"] == expected
    journal = entries(owned_root)
    assert all(row["invocation"] == ("native_tools" if mode == "pi" else "text") for row in journal)
    assert all(row["unselected_body_present"] is False for row in journal)
    if mode == "pi" and len(journal) == 2:
        assert journal[0]["frozen_body_present"] is False
        assert journal[1]["frozen_body_present"] is True
    if point == "prepared":
        assert after["runs"] == after["agents"] == after["calls"] == after["artifacts"] == []
        assert recovered["job"]["state"] == "prepared"
    else:
        assert recovered["detail_status"] == 200
        success = point in {"authorized", "first_artifact_committed", "completed"}
        status = recovered["detail"]["run"]["status"]
        unknown = not success and point in {"call_started", "provider_received", "call_metered", "publication_before_commit"}
        assert status == ("succeeded" if success else "interrupted" if mode == "pi" and unknown else "failed")
        assert recovered["unknown"] is unknown
        if unknown:
            assert_unknown(recovered, mode)
        assert len(after["artifacts"]) == int(success)
        assert all(row["status"] not in {"pending", "running"} for row in after["agents"])
        for call in after["calls"]:
            assert call["status"] != "running"
            if call["status"] == "succeeded":
                assert (call["input_tokens"], call["output_tokens"]) == (17, 9)
                original = next((item for item in before["calls"] if item["id"] == call["id"]), None)
                if original:
                    assert original == call
            else:
                assert call["input_tokens"] is call["output_tokens"] is None
        assert sum(event["kind"] == "run.succeeded" for event in recovered["detail"]["events"]) == int(success)
        if success:
            assert after["artifacts"][0]["decision"] == "pending"
    assert process(owned_root, "restart") == recovered
    assert snapshot(owned_root) == after


@pytest.mark.parametrize("point,call_count,provider_count,started,completed", [
    ("tool_started", 1, 1, 1, 0),
    ("tool_executed", 1, 1, 1, 0),
    ("tool_completed", 1, 1, 1, 1),
    ("second_call_started", 2, 1, 1, 1),
    ("second_provider_received", 2, 2, 1, 1),
    ("second_call_metered", 2, 2, 1, 1),
])
def test_native_tool_and_second_step_exit_never_replays(owned_root, point, call_count, provider_count, started, completed):
    process(owned_root, "initial", mode="pi", point=point)
    before = snapshot(owned_root)
    recovered = process(owned_root, "restart")
    assert recovered["provider_entries"] == provider_count
    assert_unknown(recovered, "pi")
    after = snapshot(owned_root)
    assert len(after["calls"]) == call_count and after["artifacts"] == []
    audit = [event for event in after["events"] if event["kind"].startswith("pi_tool.")]
    assert sum(row["kind"] == "pi_tool.started" for row in audit) == started
    assert sum(row["kind"] == "pi_tool.completed" for row in audit) == completed
    assert audit == [event for event in before["events"] if event["kind"].startswith("pi_tool.")]
    assert all("EXPLICIT_FROZEN_alpha.md" not in row["payload"] for row in audit)
    process(owned_root, "restart")
    assert snapshot(owned_root) == after


@pytest.mark.parametrize("mode", ["suggestion", "pi"])
@pytest.mark.parametrize("boundary", ["before_commit", "after_commit"])
def test_harness_recovery_itself_is_atomic_and_repeatable(owned_root, mode, boundary):
    process(owned_root, "initial", mode=mode, point="provider_received")
    before = snapshot(owned_root)
    process(owned_root, "restart", recovery_exit=boundary)
    interrupted = snapshot(owned_root)
    if boundary == "before_commit":
        assert interrupted == before
    recovered = process(owned_root, "restart")
    assert recovered["provider_entries"] == 1
    assert_unknown(recovered, mode)
    after = snapshot(owned_root)
    if boundary == "after_commit":
        assert after == interrupted
    process(owned_root, "restart")
    assert snapshot(owned_root) == after


@pytest.mark.parametrize("mode", ["suggestion", "pi"])
def test_cancellation_before_result_publishes_nothing(owned_root, mode):
    process(owned_root, "initial", mode=mode, point="cancel_before_publication")
    recovered = process(owned_root, "restart")
    assert recovered["detail"]["run"]["status"] == "canceled"
    assert recovered["unknown"] is False and recovered["provider_entries"] == 1
    assert recovered["detail"]["artifacts"] == []
    assert recovered["detail"]["calls"][0]["status"] == "succeeded"


@pytest.mark.parametrize("mode", ["suggestion", "pi"])
@pytest.mark.parametrize("point", ["error_ambiguous", "error_known"])
def test_known_rejection_and_ambiguous_failures_keep_distinct_locks(owned_root, mode, point):
    process(owned_root, "initial", mode=mode, point=point)
    before = snapshot(owned_root)
    table = "pi_tool_jobs" if mode == "pi" else "plan_suggestion_jobs"
    expected = point == "error_ambiguous"
    assert bool(before[table][0]["outcome_unknown"]) is expected
    recovered = process(owned_root, "restart")
    assert recovered["detail"]["run"]["status"] == "failed"
    assert recovered["unknown"] is expected and recovered["provider_entries"] == 1
    if expected:
        assert_unknown(recovered, mode)
    assert snapshot(owned_root) == before


def test_completed_invalid_suggestion_output_is_known_and_has_no_plan(owned_root):
    process(owned_root, "initial", point="invalid_output")
    recovered = process(owned_root, "restart")
    assert recovered["unknown"] is False
    assert recovered["detail"]["run"]["status"] == "failed"
    assert recovered["detail"]["calls"][0]["status"] == "succeeded"
    assert recovered["detail"]["artifacts"] == []
    assert len(records(owned_root, "tasks")) == 1 and records(owned_root, "task_plans") == []


@pytest.mark.parametrize("mode", ["suggestion", "pi"])
@pytest.mark.parametrize("point", ["agent_assigned", "call_started"])
def test_started_work_forged_back_to_queue_is_never_admitted(owned_root, mode, point):
    process(owned_root, "initial", mode=mode, point=point)
    path = owned_root / "data" / "workbench.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("UPDATE runs SET status='queued'")
    recovered = process(owned_root, "restart")
    assert recovered["detail"]["run"]["status"] == "failed"
    assert recovered["provider_entries"] == 0
    assert recovered["unknown"] is (point == "call_started")


@pytest.mark.parametrize("mode", ["suggestion", "pi"])
def test_direct_claim_also_rejects_a_previously_claimed_queue(owned_root, mode):
    process(owned_root, "initial", mode=mode, point="agent_assigned")
    path = owned_root / "data" / "workbench.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("UPDATE runs SET status='queued'")
    provider = JournalHarnessProvider(owned_root, mode)
    app = create_app(Settings(owned_root / "data", owned_root / "workspace"), provider)
    assert app.state.store.claim() is None
    assert records(owned_root, "runs")[0]["status"] == "failed"
    assert entries(owned_root) == []
