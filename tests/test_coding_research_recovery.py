import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time

import pytest

from test_execution_recovery_process import owned_root, records, snapshot
from execution_recovery_process import entries
from workbench.coding_scratch import CodingScratch
from workbench.coding_runner import CodingError, PythonTestRunner


def process(root, command, **options):
    args = [sys.executable, "tests/coding_research_recovery_process.py", command, "--root", str(root)]
    for key, value in options.items():
        args.extend(["--" + key.replace("_", "-")] + ([] if value is True else [value]))
    result = subprocess.run(args, env={**os.environ, "PYTHONPATH": ".:tests"}, capture_output=True, text=True, timeout=35)
    assert result.returncode == (71 if command == "initial" else 72 if "recovery_exit" in options else 0), result.stderr
    if command == "restart" and "recovery_exit" not in options:
        return json.loads(sorted(root.glob("restart-*.json"))[-1].read_text())


@pytest.mark.parametrize("profile", ["python-unittest", "python-pytest", "node-test"])
@pytest.mark.parametrize("point", [
    "prepared", "authorized", "parent_claimed", "agent_assigned", "call_started", "provider_received",
    "call_metered", "test_result_committed", "test_before_commit", "diff_committed", "diff_before_commit",
    "report_committed", "report_before_commit", "completed",
])
def test_coding_fixed_profiles_recover_without_reexecution(owned_root, profile, point):
    process(owned_root, "initial", profile=profile, point=point)
    before = snapshot(owned_root)
    sources = {path.name: path.read_bytes() for path in (owned_root / "workspace").iterdir()}
    result = process(owned_root, "restart")
    assert result["diagnostic_status"] == 200, result["diagnostic"]
    after = snapshot(owned_root)
    assert before["coding_jobs"] == after["coding_jobs"]
    assert sources == {path.name: path.read_bytes() for path in (owned_root / "workspace").iterdir()}
    assert list((owned_root / "data" / "coding-scratch").iterdir()) == []
    completed = point in {"authorized", "report_committed", "completed"}
    expected = 1 if point in {"authorized", "provider_received", "call_metered", "diff_committed",
                             "diff_before_commit", "report_committed", "report_before_commit", "completed"} else 0
    assert result["provider_entries"] == expected
    if point == "prepared":
        assert after["runs"] == after["calls"] == after["agents"] == []
    else:
        assert result["detail_status"] == 200
        assert result["detail"]["run"]["status"] == ("succeeded" if completed else "interrupted")
        assert all(agent["status"] != "pending" and agent["status"] != "running" for agent in after["agents"])
        assert all(call["status"] != "running" for call in after["calls"])
        assert len([row for row in after["artifacts"] if row["kind"] == "report"]) == int(completed)
        if point == "diff_committed":
            assert {row["kind"] for row in after["artifacts"]} == {"diff", "code_checkpoint", "test_result"}
        if point == "diff_before_commit":
            assert {row["kind"] for row in after["artifacts"]} == {"test_result"}
        if point == "test_before_commit":
            assert after["artifacts"] == []
        if completed:
            tests = [json.loads(row["content"]) for row in after["artifacts"] if row["kind"] == "test_result"]
            assert [test["passed"] for test in tests] == [False, True]
            assert all(test["profile"] == profile and test["receipt"] is not None for test in tests)
    assert process(owned_root, "restart") == result
    assert snapshot(owned_root) == after


@pytest.mark.parametrize("profile", ["python-unittest", "python-pytest", "node-test"])
def test_host_exit_kills_real_confined_test_and_restart_cleans_copy(owned_root, profile):
    process(owned_root, "initial", profile=profile, point="test_child_running")
    pid = json.loads((owned_root / "test-child.json").read_text())["pid"]
    deadline = time.monotonic() + 3
    live = True
    while time.monotonic() < deadline:
        stat_file = Path(f"/proc/{pid}/stat")
        if not stat_file.exists() or stat_file.read_text().rsplit(")", 1)[1].split()[0] == "Z":
            live = False
            break
        time.sleep(0.02)
    assert not live, "confined test survived its spawning process"
    assert list((owned_root / "data" / "coding-scratch").iterdir())
    result = process(owned_root, "restart")
    assert result["detail"]["run"]["status"] == "interrupted" and result["provider_entries"] == 0
    assert list((owned_root / "data" / "coding-scratch").iterdir()) == []


@pytest.mark.parametrize("point", [
    "authorized", "parent_claimed", "agent_assigned", "call_started", "provider_received",
    "call_metered", "agent_output", "research_partial", "synthesis_output", "report_committed",
    "report_before_commit", "completed",
])
def test_ordinary_research_restart_and_explicit_reuse(owned_root, point):
    process(owned_root, "initial", mode="research", point=point)
    result = process(owned_root, "restart")
    assert result["diagnostic_status"] == result["detail_status"] == 200, result
    after = snapshot(owned_root)
    success = point in {"authorized", "report_committed", "completed"}
    assert result["detail"]["run"]["status"] == ("succeeded" if success else "interrupted")
    assert all(row["status"] not in {"pending", "running"} for row in after["agents"])
    assert all(row["status"] != "running" for row in after["calls"])
    assert process(owned_root, "restart") == result
    assert snapshot(owned_root) == after
    if not success:
        before_count = len(entries(owned_root))
        retried = process(owned_root, "restart", retry=True)
        child = retried["retry"]["detail"]
        assert child["run"]["status"] == "succeeded", child["run"]
        assert retried["retry"]["provider_entries"] - before_count == len(child["calls"])
        assert len(child["calls"]) == retried["retry"]["preview"]["minimum_calls"]
        for table in ("runs", "agents", "calls", "artifacts"):
            current = records(owned_root, table)
            assert [row for row in current if row["id"] in {old["id"] for old in after[table]}] == after[table]
        assert child["run"]["source_run_id"] == result["detail"]["run"]["id"]
        assert len(child["calls"]) <= 4
        if point == "research_partial":
            assert len(child["calls"]) == 2
            assert {agent["step_key"] for agent in child["agents"] if agent["source_agent_id"]} == {"plan", "research-0"}
        if point in {"synthesis_output", "report_before_commit"}:
            assert len(child["calls"]) == 1


@pytest.mark.parametrize("mode", ["coding", "research"])
@pytest.mark.parametrize("boundary", ["before_commit", "after_commit"])
def test_recovery_transaction_itself_survives_exit(owned_root, mode, boundary):
    process(owned_root, "initial", mode=mode, point="provider_received")
    before = snapshot(owned_root)
    process(owned_root, "restart", recovery_exit=boundary)
    partial = snapshot(owned_root)
    if boundary == "before_commit":
        assert before == partial
    result = process(owned_root, "restart")
    assert result["provider_entries"] == 1 and result["detail"]["calls"][0]["status"] == "interrupted"
    after = snapshot(owned_root)
    if boundary == "after_commit":
        assert after == partial
    process(owned_root, "restart")
    assert snapshot(owned_root) == after


def test_scratch_normal_cleanup_and_bad_entries_fail_closed(tmp_path):
    scratch = CodingScratch(tmp_path)
    with scratch.workspace() as root:
        (root / "file.py").write_text("private source")
        assert root.is_dir()
    assert scratch.recover() == 0
    foreign = scratch.path / "unrecognized"
    foreign.mkdir()
    (foreign / "keep").write_text("not owned")
    with pytest.raises(CodingError, match="coding_scratch_entry_invalid"):
        scratch.recover()
    assert (foreign / "keep").read_text() == "not owned"


def test_invalid_scratch_set_does_not_partially_delete_owned_entries(owned_root):
    process(owned_root, "initial", point="agent_assigned")
    scratch = CodingScratch(owned_root / "data")
    owned = list(scratch.path.iterdir())
    assert owned
    foreign = scratch.path / "foreign"
    foreign.mkdir()
    with pytest.raises(CodingError, match="coding_scratch_entry_invalid"):
        scratch.recover()
    assert all(path.exists() for path in owned) and foreign.exists()
    foreign.rmdir()
    assert scratch.recover() == len(owned)


@pytest.mark.parametrize("target", ["root", "container", "marker", "inside"])
def test_scratch_symlinks_never_touch_external_data(tmp_path, target):
    scratch = CodingScratch(tmp_path / "private")
    scratch.path.parent.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "keep").write_text("must remain")
    if target == "root":
        scratch.path.symlink_to(outside, target_is_directory=True)
        with pytest.raises(OSError):
            scratch.recover()
    elif target == "container":
        scratch.path.mkdir(mode=0o700)
        (scratch.path / ("a" * 32)).symlink_to(outside, target_is_directory=True)
        with pytest.raises(OSError):
            scratch.recover()
    else:
        with scratch.workspace() as root:
            if target == "inside":
                (root / "link").symlink_to(outside, target_is_directory=True)
            else:
                marker = root.parent / "owner.json"
                marker.unlink()
                marker.symlink_to(outside / "keep")
                with pytest.raises(OSError):
                    scratch.recover()
                marker.unlink()
                marker.write_text(json.dumps({"marker": "mybot-coding-scratch-v1", "id": root.parent.name}))
                marker.chmod(0o600)
    assert (outside / "keep").read_text() == "must remain"
