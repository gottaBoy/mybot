"""Real confined creation and continuation; no original project writes."""

import json
import os
import subprocess

import pytest

from test_coding import coding_case, execute, prepared
from test_coding_continuation import continuing, checkpoints, preview, prepare_next
from test_workbench import post, wait_status
from workbench.coding import CodingConfig
from workbench.coding_checkpoints import code_diff


def creating(case, monkeypatch, *, empty=False):
    client, app, provider, workspace, _, task, config = case
    config["new_files"] = ["helpers/addition.py"]
    config["writable"] = ["calculator.py", *config["new_files"]]
    (workspace / "test_calculator.py").write_text(
        "import unittest\n"
        "class AdditionTests(unittest.TestCase):\n"
        "    def test_positive(self):\n"
        "        from helpers.addition import add\n"
        "        self.assertEqual(add(2,3),5)\n"
        "    def test_negative(self):\n"
        "        from helpers.addition import add\n"
        "        self.assertEqual(add(-2,3),1)\n"
    )
    async def complete(model, messages, max_tokens):
        provider.requests.append((model, messages, max_tokens))
        request = json.loads(messages[-1]["content"])
        return {
            "text": json.dumps({
                "summary": "Create the explicitly selected addition module",
                "changes": [{
                    "path": config["new_files"][0],
                    "content": "" if empty else (
                        "def add(a,b):\n    return a+b\n" if request["round"] > 1
                        else "def add(a,b):\n    return a*b\n"
                    ),
                }],
            }),
            "model": model["model"], "input_tokens": 20, "output_tokens": 30, "truncated": False,
        }
    monkeypatch.setattr(provider, "complete", complete)
    return config


def artifacts(result, kind):
    return [item for item in result["artifacts"] if item["kind"] == kind]


def test_actual_creation_repair_patch_and_schema2_continuation(coding_case, monkeypatch, tmp_path):
    config = creating(coding_case, monkeypatch)
    client, app, provider, workspace, _, task, _ = coding_case
    original = {item.name: item.read_bytes() for item in workspace.iterdir()}
    job = prepared(coding_case)
    assert job["candidate"]["snapshot"]["absent_files"] == config["new_files"]
    assert len(job["candidate"]["snapshot"]["files"]) == 2
    assert provider.requests == []
    result = wait_status(client, execute(coding_case, job).json()["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded", result
    tests = sorted((json.loads(item["content"]) for item in artifacts(result, "test_result")), key=lambda row: row["round"])
    assert [item["passed"] for item in tests] == [False, False, True]
    assert [item["tests_run"] for item in tests] == [2, 2, 2]
    patch = artifacts(result, "diff")[0]["content"]
    assert "--- /dev/null\n+++ b/helpers/addition.py" in patch
    patch_path = tmp_path / "created.patch"
    patch_path.write_text(patch)
    checked = subprocess.run(["git", "apply", "--check", "--", str(patch_path)], cwd=workspace, capture_output=True)
    assert checked.returncode == 0, checked.stderr
    assert not (workspace / "helpers").exists()
    final = json.loads(artifacts(result, "code_checkpoint")[0]["content"])
    assert final["schema_version"] == 2 and final["absent_files"] == config["new_files"]
    assert final["files"][-1]["path"] == "helpers/addition.py"
    assert {item.name: item.read_bytes() for item in workspace.iterdir()} == original

    option = checkpoints(coding_case).json()["items"][0]
    next_config = continuing(coding_case, option)
    async def annotate(model, messages, max_tokens):
        provider.requests.append((model, messages, max_tokens))
        return {"text": json.dumps({"summary": "Document addition", "changes": [{
            "path": "helpers/addition.py", "content": "def add(a,b):\n    # Signed addition.\n    return a+b\n",
        }]}), "model": model["model"], "input_tokens": 20, "output_tokens": 30, "truncated": False}
    monkeypatch.setattr(provider, "complete", annotate)
    response = preview(coding_case, next_config)
    assert response.status_code == 200, response.text
    next_job = prepare_next(coding_case, next_config, response.json()).json()
    next_result = wait_status(client, execute(coding_case, next_job).json()["run_id"], {"succeeded", "failed"})
    assert next_result["run"]["status"] == "succeeded", next_result
    assert all(json.loads(item["content"])["passed"] for item in artifacts(next_result, "test_result"))
    assert "--- /dev/null" in artifacts(next_result, "diff")[0]["content"]
    assert "--- a/helpers/addition.py" in artifacts(next_result, "incremental_diff")[0]["content"]
    assert {item.name: item.read_bytes() for item in workspace.iterdir()} == original
    prompt = json.loads(provider.requests[-1][1][-1]["content"])
    assert prompt["new_files"] == config["new_files"]
    assert any(item["path"] == "helpers/addition.py" for item in prompt["files"])


@pytest.mark.parametrize("names", [
    None, [], ["../outside.py"], ["/tmp/absolute.py"], [".hidden.py"], ["secrets/code.py"],
    ["node_modules/code.js"], ["src/credential.py"], ["test_new.py"], ["tests/helper.py"],
    ["conftest.py"], ["foo.py", "foo.py"], ["wrong.bin"], ["a//b.py"], ["a/./b.py"],
    ["a\\b.py"], ["a.py\n"], ["x" * 401 + ".py"], ["bad\0.py"],
    [f"file{i}.py" for i in range(6)],
])
def test_invalid_new_file_declarations_fail_before_provider(coding_case, names):
    client, _, provider, _, _, task, config = coding_case
    response = post(client, f"/api/tasks/{task['id']}/coding/preview", {**config, "new_files": names})
    assert response.status_code == 422, response.text
    assert provider.requests == []


@pytest.mark.parametrize("kind", ["file", "directory", "symlink", "dangling", "fifo", "parent-file", "parent-link"])
def test_existing_or_unsafe_paths_never_overwrite(coding_case, monkeypatch, kind, tmp_path):
    creating(coding_case, monkeypatch)
    workspace = coding_case[3]
    target = workspace / "helpers"
    if kind == "parent-file":
        target.write_text("existing")
    elif kind == "parent-link":
        target.symlink_to(tmp_path, target_is_directory=True)
    else:
        target.mkdir()
        leaf = target / "addition.py"
        if kind == "file":
            leaf.write_text("original")
        elif kind == "directory":
            leaf.mkdir()
        elif kind == "fifo":
            os.mkfifo(leaf)
        else:
            leaf.symlink_to(tmp_path / ("not-found" if kind == "dangling" else "source"))
    response = preview(coding_case, coding_case[6])
    assert response.status_code in {409, 422}, response.text
    assert coding_case[2].requests == []


def test_preview_prepare_race_then_frozen_copy_ignores_later_host_file(coding_case, monkeypatch):
    config = creating(coding_case, monkeypatch)
    client, app, provider, workspace, _, task, _ = coding_case
    candidate = preview(coding_case, config).json()
    (workspace / "helpers").mkdir()
    path = workspace / "helpers/addition.py"
    path.write_text("outside host change")
    rejected = prepare_next(coding_case, config, candidate)
    assert rejected.status_code == 409 and provider.requests == []
    path.unlink()
    job = prepare_next(coding_case, config, candidate).json()
    path.write_text("new host file after freezing")
    assert prepare_next(coding_case, config, candidate).json() == job
    result = wait_status(client, execute(coding_case, job).json()["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded", result
    assert path.read_text() == "new host file after freezing"
    assert client.get(f"/api/tasks/{task['id']}/coding/{job['request_id']}").json()["candidate"] == job["candidate"]


@pytest.mark.parametrize("patch", [
    {"new_files": ["calculator.py"]},
    {"new_files": ["module.py"], "writable": ["calculator.py"]},
    {"new_files": ["module.py"], "writable": ["module.py"], "tests": ["module.py"]},
    {"new_files": ["part.py", "part.py/child.py"], "writable": ["part.py", "part.py/child.py"]},
])
def test_scope_and_prefix_conflicts(coding_case, patch):
    response = preview(coding_case, {**coding_case[6], **patch})
    assert response.status_code == 422, response.text


def test_empty_file_is_a_real_creation_and_patch(tmp_path):
    value = code_diff({"code.py": "x=1\n"}, {"code.py": "x=1\n", "empty.py": ""})
    assert value == "diff --git a/empty.py b/empty.py\nnew file mode 100644\n"
    path = tmp_path / "empty.patch"
    path.write_text(value)
    result = subprocess.run(["git", "apply", "--check", "--", str(path)], cwd=tmp_path, capture_output=True)
    assert result.returncode == 0, result.stderr


def test_legacy_config_stays_absent(coding_case):
    config = CodingConfig.model_validate(coding_case[6])
    assert "new_files" not in config.model_dump(exclude_none=True)
    result = preview(coding_case, coding_case[6]).json()
    assert "absent_files" not in result["snapshot"] and "new_files" not in result["config"]


@pytest.mark.parametrize("kind", ["missing", "changed", "reordered", "reconcile", "created-on-host"])
def test_schema2_continuation_rejects_changed_authority(coding_case, monkeypatch, kind):
    config = creating(coding_case, monkeypatch)
    job = prepared(coding_case)
    wait_status(coding_case[0], execute(coding_case, job).json()["run_id"], {"succeeded"})
    next_config = continuing(coding_case)
    if kind == "missing":
        del next_config["new_files"]
    elif kind == "changed":
        next_config["new_files"] = ["other.py"]
        next_config["writable"] = ["calculator.py", "other.py"]
    elif kind == "reordered":
        next_config["new_files"] = ["other.py", "helpers/addition.py"]
        next_config["writable"] += ["other.py"]
    elif kind == "reconcile":
        response = post(coding_case[0], f"/api/tasks/{coding_case[5]['id']}/coding/reconciliation/preview", next_config)
        assert response.status_code == 422, response.text
        return
    else:
        (coding_case[3] / "helpers").mkdir()
        (coding_case[3] / "helpers/addition.py").write_text("host code")
    response = preview(coding_case, next_config)
    assert response.status_code in {409, 422}, response.text
    assert len(coding_case[2].requests) == 2


@pytest.mark.parametrize("change", ["scope", "version", "original-file", "unlisted", "candidate", "absence"])
def test_corrupt_schema2_checkpoint_fails_closed(coding_case, monkeypatch, change):
    from workbench.store import dump
    creating(coding_case, monkeypatch)
    job = prepared(coding_case)
    result = wait_status(coding_case[0], execute(coding_case, job).json()["run_id"], {"succeeded"})
    checkpoint = artifacts(result, "code_checkpoint")[0]
    body = json.loads(checkpoint["content"])
    if change == "scope":
        body["absent_files"] = ["other.py"]
    elif change == "version":
        body["schema_version"] = 1
        del body["absent_files"]
    elif change == "original-file":
        body["files"].pop(0)
    elif change == "unlisted":
        body["files"].append({"path": "other.py", "content": "", "bytes": 0})
    elif change == "candidate":
        body["candidate_hash"] = "f" * 64
    else:
        del body["absent_files"]
    with coding_case[1].state.store.transaction() as db:
        db.execute("UPDATE artifacts SET content=? WHERE id=?", (dump(body), checkpoint["id"]))
    from workbench.task_artifacts import artifact_record
    with coding_case[1].state.store.transaction() as db:
        row = db.execute("SELECT a.*,r.task_id FROM artifacts a JOIN runs r ON r.id=a.run_id WHERE a.id=?", (checkpoint["id"],)).fetchone()
        digest = artifact_record(row)["sha256"]
    config = continuing(coding_case, {"id": checkpoint["id"], "sha256": digest})
    response = preview(coding_case, config)
    assert response.status_code in {409, 422}, response.text


def test_created_file_report_can_enter_task_acceptance(coding_case, monkeypatch):
    creating(coding_case, monkeypatch)
    job = prepared(coding_case)
    client, _, _, _, _, task, _ = coding_case
    result = wait_status(client, execute(coding_case, job).json()["run_id"], {"succeeded"})
    report = artifacts(result, "report")[0]
    assert post(client, f"/api/artifacts/{report['id']}/decision", {"decision": "accepted"}).status_code == 200
    response = client.get(f"/api/tasks/{task['id']}/acceptance")
    assert response.status_code == 200, response.text
    assert response.json()["can_accept"] is True, response.json()


def test_present_empty_file_is_created_and_verified_without_editing_existing_code(coding_case, monkeypatch):
    creating(coding_case, monkeypatch, empty=True)
    coding_case[6]["writable"] = ["helpers/addition.py"]
    coding_case[6]["max_rounds"] = 1
    (coding_case[3] / "test_calculator.py").write_text(
        "import unittest\nfrom pathlib import Path\n"
        "class EmptyFile(unittest.TestCase):\n"
        "    def test_created(self):\n"
        "        self.assertTrue(Path('helpers/addition.py').is_file())\n"
        "        self.assertEqual(Path('helpers/addition.py').read_text(),'')\n"
    )
    job = prepared(coding_case)
    result = wait_status(coding_case[0], execute(coding_case, job).json()["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded", result
    assert artifacts(result, "diff")[0]["content"].endswith("new file mode 100644\n")
    assert not (coding_case[3] / "helpers").exists()


@pytest.mark.parametrize("profile", ["python-pytest", "node-test"])
def test_new_module_uses_existing_confined_test_profiles(coding_case, monkeypatch, profile):
    creating(coding_case, monkeypatch)
    config = coding_case[6]
    config["profile"] = profile
    if profile == "node-test":
        config["new_files"] = config["writable"] = ["helpers/addition.mjs"]
        config["tests"] = ["test_addition.mjs"]
        (coding_case[3] / "test_addition.mjs").write_text(
            "import test from 'node:test'\nimport assert from 'node:assert/strict'\n"
            "test('addition',async()=>{const {add}=await import('./helpers/addition.mjs'); assert.equal(add(2,3),5)})\n"
        )
        with coding_case[1].state.store.transaction() as db:
            db.execute("UPDATE tasks SET files=? WHERE id=?", (json.dumps(["test_addition.mjs"]), coding_case[5]["id"]))
        async def module(model, messages, max_tokens):
            coding_case[2].requests.append((model, messages, max_tokens))
            return {"text": json.dumps({"summary": "Add an ES module", "changes": [{
                "path": "helpers/addition.mjs", "content": "export const add=(a,b)=>a+b\n",
            }]}), "model": model["model"], "input_tokens": 20, "output_tokens": 30, "truncated": False}
        monkeypatch.setattr(coding_case[2], "complete", module)
    job = prepared(coding_case)
    result = wait_status(coding_case[0], execute(coding_case, job).json()["run_id"], {"succeeded", "failed"})
    assert result["run"]["status"] == "succeeded", result
    tests = [json.loads(item["content"]) for item in artifacts(result, "test_result")]
    assert all(item["profile"] == profile and item["tests_run"] > 0 for item in tests)
    assert not (coding_case[3] / "helpers").exists()


@pytest.mark.parametrize("name", ["with space.py", 'quoted"name.py', "模块.py"])
def test_new_file_patch_supports_admitted_filename_characters(tmp_path, name):
    from workbench.coding_new_files import validate_new_paths
    validate_new_paths([name])
    patch = tmp_path / "change.patch"
    patch.write_text(code_diff({}, {name: "value = 1\n"}))
    result = subprocess.run(["git", "apply", "--check", "--", str(patch)], cwd=tmp_path, capture_output=True)
    assert result.returncode == 0, result.stderr
