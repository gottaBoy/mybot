import json
import os
from pathlib import Path

import pytest

from workbench.pi_harness import (
    MAX_SOURCE_BYTES_PER_FILE,
    PiToolBudgets,
    PiToolCandidate,
    PiToolHarness,
    PiToolHarnessError,
    PiToolSourceFile,
    freeze_source_files,
    tool_declarations,
)


def candidate(*records, **changes):
    return PiToolCandidate(
        model_id="fixture-model",
        prompt="Read only the supplied snapshot.",
        source_files=list(records) or [
            PiToolSourceFile(path="README.md", content="alpha\nneedle one\nneedle two\n"),
            PiToolSourceFile(path="src/main.py", content="def main():\n    return 'needle'\n"),
        ],
        **changes,
    )


def test_candidate_is_strict_and_hash_binds_snapshot_and_budget():
    value = candidate()
    assert len(value.candidate_hash()) == 64
    assert len(value.snapshot_hash()) == 64
    with pytest.raises(ValueError):
        PiToolCandidate.model_validate({
            **value.model_dump(),
            "unexpected": True,
        })
    changed = candidate(
        PiToolSourceFile(path="README.md", content="changed"),
        PiToolSourceFile(path="src/main.py", content="def main():\n"),
    )
    assert changed.candidate_hash() != value.candidate_hash()
    budget_changed = candidate(budgets=PiToolBudgets(max_tool_calls=1))
    assert budget_changed.candidate_hash() != value.candidate_hash()


def test_describe_exposes_only_metadata_and_fixed_tools():
    value = candidate()
    description = PiToolHarness.describe(value)
    assert description["id"] == "pi-tool-v1"
    assert description["mode"] == "read_only"
    assert [item["name"] for item in description["tools"]] == [
        "read_selected_file", "search_selected_text",
    ]
    assert all("content" not in item for item in description["source_files"])
    serialized = json.dumps(description, ensure_ascii=False)
    assert "needle one" not in serialized
    assert description["supports_shell"] is False
    declarations = tool_declarations()
    declarations[0]["name"] = "mutated"
    assert tool_declarations()[0]["name"] == "read_selected_file"


def test_read_selected_file_uses_frozen_content_and_native_tool_result_shape():
    harness = PiToolHarness(candidate())
    result = harness.execute({
        "id": "call-1",
        "name": "read_selected_file",
        "arguments": {"path": "README.md"},
    })
    assert result.is_error is False
    assert json.loads(result.content) == {
        "content": "alpha\nneedle one\nneedle two\n",
        "path": "README.md",
    }
    message = result.tool_result_message()
    assert message["role"] == "toolResult"
    assert message["toolCallId"] == "call-1"
    assert message["isError"] is False
    assert "needle one" not in json.dumps(result.audit.model_dump())
    assert result.audit.arguments_sha256


@pytest.mark.parametrize("payload, code", [
    ({"id": "call-1", "name": "read_selected_file", "arguments": {"path": "../secret"}}, "pi_tool_path_invalid"),
    ({"id": "call-1", "name": "read_selected_file", "arguments": {"path": "missing.txt"}}, "pi_tool_file_not_selected"),
    ({"id": "call-1", "name": "search_selected_text", "arguments": {"query": "needle", "max_matches": 0}}, "pi_tool_max_matches_invalid"),
])
def test_invalid_or_unselected_inputs_fail_closed_with_audited_result(payload, code):
    harness = PiToolHarness(candidate())
    result = harness.execute(payload)
    assert result.is_error is True
    assert result.error_code == code
    assert harness.audit[0]["status"] in {"rejected", "failed"}
    assert harness.audit[0]["error_code"] == code


def test_search_is_deterministic_bounded_and_exact():
    harness = PiToolHarness(candidate())
    result = harness.execute({
        "id": "search-1",
        "name": "search_selected_text",
        "arguments": {"query": "needle", "max_matches": 2},
    })
    value = json.loads(result.content)
    assert result.is_error is False
    assert value["count"] == 2
    assert [(item["path"], item["line"]) for item in value["matches"]] == [
        ("README.md", 2), ("README.md", 3),
    ]


def test_tool_allowlist_duplicate_ids_and_budget_are_host_enforced():
    harness = PiToolHarness(candidate(budgets=PiToolBudgets(max_tool_calls=1)))
    denied = harness.execute({
        "id": "call-1", "name": "bash", "arguments": {"command": "touch forbidden"},
    })
    assert denied.is_error is True and denied.error_code == "pi_tool_not_allowed"
    with pytest.raises(PiToolHarnessError) as duplicate:
        harness.execute({
            "id": "call-1", "name": "bash", "arguments": {"command": "touch forbidden"},
        })
    assert duplicate.value.code == "pi_tool_duplicate_call_id"
    with pytest.raises(PiToolHarnessError) as budget:
        harness.execute({
            "id": "call-2", "name": "read_selected_file", "arguments": {"path": "README.md"},
        })
    assert budget.value.code == "pi_tool_budget_exhausted"


def test_tool_call_arguments_can_arrive_as_real_json_string():
    harness = PiToolHarness(candidate())
    result = harness.execute({
        "id": "call-json",
        "name": "read_selected_file",
        "arguments": json.dumps({"path": "src/main.py"}),
    })
    assert not result.is_error
    assert "def main" in json.loads(result.content)["content"]


def test_result_budget_rejects_without_truncating_or_leaking_partial_content():
    tiny = candidate(
        PiToolSourceFile(path="README.md", content="x" * 512),
        PiToolSourceFile(path="src/main.py", content="def main():\n"),
        budgets=PiToolBudgets(max_tool_result_bytes=256),
    )
    harness = PiToolHarness(tiny)
    result = harness.execute({
        "id": "call-small",
        "name": "read_selected_file",
        "arguments": {"path": "README.md"},
    })
    assert result.is_error is True
    assert result.error_code == "pi_tool_result_too_large"
    assert result.content == "pi_tool_result_too_large"
    assert result.output_bytes == 0


def test_freeze_source_files_rejects_symlink_invalid_utf8_and_preserves_bytes(tmp_path: Path):
    (tmp_path / "ok.txt").write_text("UTF-8 ✓\n", encoding="utf-8")
    (tmp_path / "bad.txt").write_bytes(b"\xff")
    if hasattr(os, "symlink"):
        (tmp_path / "link.txt").symlink_to(tmp_path / "ok.txt")
        with pytest.raises(PiToolHarnessError) as symlink:
            freeze_source_files(tmp_path, ["link.txt"])
        assert symlink.value.code == "pi_tool_source_unavailable"
    with pytest.raises(PiToolHarnessError) as invalid:
        freeze_source_files(tmp_path, ["bad.txt"])
    assert invalid.value.code == "pi_tool_source_invalid_utf8"
    records = freeze_source_files(tmp_path, ["ok.txt"])
    assert records[0].bytes == len("UTF-8 ✓\n".encode("utf-8"))
    assert records[0].content == "UTF-8 ✓\n"


def test_freeze_source_files_enforces_file_and_total_bounds(tmp_path: Path):
    (tmp_path / "large.txt").write_bytes(b"a" * (MAX_SOURCE_BYTES_PER_FILE + 1))
    with pytest.raises(PiToolHarnessError) as too_large:
        freeze_source_files(tmp_path, ["large.txt"])
    assert too_large.value.code == "pi_tool_source_too_large"
    for index in range(5):
        (tmp_path / f"{index}.txt").write_bytes(b"x" * (MAX_SOURCE_BYTES_PER_FILE // 2))
    with pytest.raises(PiToolHarnessError) as total:
        freeze_source_files(tmp_path, ["0.txt", "1.txt", "2.txt", "3.txt", "4.txt"])
    assert total.value.code == "pi_tool_source_total_too_large"
