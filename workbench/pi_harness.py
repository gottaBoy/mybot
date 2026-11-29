"""A bounded, read-only Pi tool harness.

This module deliberately does not start Pi, read the configured workspace at
execution time, or provide shell/network/write capabilities.  A caller first
freezes explicitly selected UTF-8 files into :class:`PiToolCandidate`; the
harness then serves only those in-memory bytes to two fixed tools.

The interface is host-stepped: after a native Pi response contains tool calls,
the host calls :meth:`PiToolHarness.execute` and appends the returned
``toolResult`` message to the next model request.  This keeps one model
request and one persisted Call as separate units and leaves permission,
budget, cancellation, and durable event ownership to the host.
"""

from __future__ import annotations

import copy
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import stat
from typing import Any, Literal, Mapping, Sequence

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


TOOLSET_ID = "pi-tool-v1"
TOOLSET_VERSION = 1
MAX_SOURCE_FILES = 10
MAX_SOURCE_BYTES_PER_FILE = 32 * 1024
MAX_SOURCE_BYTES_TOTAL = 64 * 1024
MAX_TOOL_CALLS = 32
MAX_TOOL_RESULT_BYTES = 64 * 1024
MAX_TOOL_ARGUMENT_BYTES = 16 * 1024
MAX_QUERY_CHARS = 2_000
MAX_SEARCH_MATCHES = 50
MAX_TOOL_CALL_ID = 160
MAX_TOOL_NAME = 80


class PiToolHarnessError(ValueError):
    """A deterministic, safe-to-display harness validation or execution error."""

    def __init__(self, code: str, *, detail: Mapping[str, Any] | None = None):
        self.code = code
        self.detail = dict(detail or {})
        super().__init__(code)


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


def _utf8_bytes(value: str, code: str) -> bytes:
    if "\x00" in value or any(0 <= ord(char) < 32 and char not in "\n\r\t" for char in value):
        raise ValueError(code)
    try:
        return value.encode("utf-8", "strict")
    except UnicodeError as exc:
        raise ValueError(code) from exc


def _canonical_bytes(value: Any) -> bytes:
    try:
        return json.dumps(
            value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False,
        ).encode("utf-8", "strict")
    except (TypeError, ValueError, UnicodeError) as exc:
        raise PiToolHarnessError("pi_tool_non_json_value") from exc


def _sha256(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def _path_error(path: str) -> bool:
    if not isinstance(path, str) or not path or path != path.strip() or "\\" in path or "\x00" in path:
        return True
    if any(ord(char) < 32 for char in path):
        return True
    pure = PurePosixPath(path)
    return (
        pure.is_absolute()
        or not pure.parts
        or any(part in {"", ".", ".."} for part in pure.parts)
        or str(pure) != path
    )


def _validate_path(value: str) -> str:
    if _path_error(value):
        raise ValueError("pi_tool_path_invalid")
    return value


class PiToolSourceFile(_StrictModel):
    """One immutable source file in the approved candidate snapshot."""

    path: str = Field(min_length=1, max_length=400)
    content: str = Field(max_length=MAX_SOURCE_BYTES_PER_FILE)
    bytes: int | None = Field(default=None, ge=0, le=MAX_SOURCE_BYTES_PER_FILE)
    sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")

    @field_validator("path")
    @classmethod
    def exact_path(cls, value: str) -> str:
        return _validate_path(value)

    @model_validator(mode="after")
    def validate_content_identity(self):
        raw = _utf8_bytes(self.content, "pi_tool_source_invalid_utf8")
        if len(raw) > MAX_SOURCE_BYTES_PER_FILE or b"\x00" in raw:
            raise ValueError("pi_tool_source_too_large_or_binary")
        digest = _sha256(raw)
        if self.bytes is not None and self.bytes != len(raw):
            raise ValueError("pi_tool_source_bytes_mismatch")
        if self.sha256 is not None and self.sha256 != digest:
            raise ValueError("pi_tool_source_hash_mismatch")
        object.__setattr__(self, "bytes", len(raw))
        object.__setattr__(self, "sha256", digest)
        return self


class PiToolBudgets(_StrictModel):
    """Finite limits bound to a candidate and therefore to user approval."""

    max_model_calls: int = Field(default=8, ge=1, le=16)
    max_tool_calls: int = Field(default=MAX_TOOL_CALLS, ge=1, le=MAX_TOOL_CALLS)
    max_tool_result_bytes: int = Field(
        default=MAX_TOOL_RESULT_BYTES, ge=256, le=MAX_TOOL_RESULT_BYTES,
    )
    max_output_tokens: int = Field(default=4_096, ge=256, le=16_384)
    call_timeout_seconds: int = Field(default=90, ge=1, le=300)
    total_timeout_seconds: int = Field(default=300, ge=1, le=1_800)


class PiToolCandidate(_StrictModel):
    """User-approved model/tool/snapshot/budget identity.

    ``candidate_hash`` is computed from all fields, including source contents,
    toolset identity and budgets.  It is intentionally not a caller-supplied
    field, so the host cannot accidentally approve one snapshot and execute
    another.
    """

    schema_version: Literal[1] = 1
    toolset_id: Literal[TOOLSET_ID] = TOOLSET_ID
    model_id: str = Field(min_length=1, max_length=100)
    prompt: str = Field(default="", max_length=8_000)
    source_files: list[PiToolSourceFile] = Field(
        default_factory=list, max_length=MAX_SOURCE_FILES,
    )
    budgets: PiToolBudgets = Field(default_factory=PiToolBudgets)

    @field_validator("model_id")
    @classmethod
    def exact_model_id(cls, value: str) -> str:
        if value != value.strip() or "\x00" in value or any(ord(char) < 32 for char in value):
            raise ValueError("pi_tool_model_id_invalid")
        _utf8_bytes(value, "pi_tool_model_id_invalid")
        return value

    @field_validator("prompt")
    @classmethod
    def valid_prompt(cls, value: str) -> str:
        _utf8_bytes(value, "pi_tool_prompt_invalid")
        if value and value != value.strip():
            raise ValueError("pi_tool_prompt_invalid")
        return value

    @model_validator(mode="after")
    def validate_snapshot(self):
        paths = [record.path for record in self.source_files]
        if len(set(paths)) != len(paths):
            raise ValueError("pi_tool_source_paths_duplicate")
        total = sum(record.bytes or 0 for record in self.source_files)
        if total > MAX_SOURCE_BYTES_TOTAL:
            raise ValueError("pi_tool_source_total_too_large")
        return self

    def snapshot_hash(self) -> str:
        return _sha256(_canonical_bytes([
            {"path": record.path, "bytes": record.bytes, "sha256": record.sha256}
            for record in self.source_files
        ]))

    def candidate_hash(self) -> str:
        return _sha256(_canonical_bytes(self.model_dump(mode="json")))


class ReadSelectedFileArgs(_StrictModel):
    path: str = Field(min_length=1, max_length=400)

    @field_validator("path")
    @classmethod
    def exact_path(cls, value: str) -> str:
        return _validate_path(value)


class SearchSelectedTextArgs(_StrictModel):
    query: str = Field(min_length=1, max_length=MAX_QUERY_CHARS)
    max_matches: int = Field(ge=1, le=MAX_SEARCH_MATCHES)

    @field_validator("query")
    @classmethod
    def valid_query(cls, value: str) -> str:
        _utf8_bytes(value, "pi_tool_query_invalid")
        if value != value.strip():
            raise ValueError("pi_tool_query_invalid")
        return value


class PiToolCall(_StrictModel):
    """Normalized native tool call accepted by the host step."""

    id: str = Field(min_length=1, max_length=MAX_TOOL_CALL_ID)
    name: str = Field(min_length=1, max_length=MAX_TOOL_NAME)
    arguments: dict[str, Any]

    @field_validator("id")
    @classmethod
    def valid_id(cls, value: str) -> str:
        if "\x00" in value or any(ord(char) < 32 for char in value):
            raise ValueError("pi_tool_call_id_invalid")
        _utf8_bytes(value, "pi_tool_call_id_invalid")
        return value

    @field_validator("name")
    @classmethod
    def valid_name(cls, value: str) -> str:
        if "\x00" in value or any(ord(char) < 32 for char in value):
            raise ValueError("pi_tool_name_invalid")
        if not value.replace("_", "").isalnum() or not value[0].isalpha():
            raise ValueError("pi_tool_name_invalid")
        return value

    @model_validator(mode="after")
    def bounded_json_arguments(self):
        if len(_canonical_bytes(self.arguments)) > MAX_TOOL_ARGUMENT_BYTES:
            raise ValueError("pi_tool_arguments_too_large")
        return self

    @classmethod
    def from_payload(cls, payload: Mapping[str, Any]) -> "PiToolCall":
        if not isinstance(payload, Mapping):
            raise PiToolHarnessError("pi_tool_call_invalid")
        unknown = set(payload) - {"id", "name", "arguments"}
        if unknown or set(payload) != {"id", "name", "arguments"}:
            raise PiToolHarnessError("pi_tool_call_invalid")
        arguments = payload["arguments"]
        if isinstance(arguments, str):
            try:
                arguments = json.loads(arguments)
            except (json.JSONDecodeError, TypeError) as exc:
                raise PiToolHarnessError("pi_tool_arguments_invalid") from exc
        if not isinstance(arguments, dict):
            raise PiToolHarnessError("pi_tool_arguments_invalid")
        try:
            return cls.model_validate({**payload, "arguments": arguments})
        except ValueError as exc:
            code = "pi_tool_arguments_invalid" if "arguments" in str(exc) else "pi_tool_call_invalid"
            raise PiToolHarnessError(code) from exc


class PiToolAudit(_StrictModel):
    """Safe event payload; it never contains source text, prompt, or raw args."""

    toolset_id: Literal[TOOLSET_ID] = TOOLSET_ID
    schema_version: Literal[1] = 1
    sequence: int = Field(ge=1)
    tool_call_id: str
    tool_name: str
    candidate_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    snapshot_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    arguments_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    status: Literal["succeeded", "rejected", "failed"]
    output_bytes: int = Field(ge=0)
    error_code: str | None = None


class PiToolExecution(_StrictModel):
    """Model-facing tool result plus its safe host audit record."""

    tool_call_id: str
    tool_name: str
    content: str
    is_error: bool
    output_bytes: int = Field(ge=0, le=MAX_TOOL_RESULT_BYTES)
    error_code: str | None = None
    audit: PiToolAudit

    def tool_result_message(self, *, timestamp: int = 0) -> dict[str, Any]:
        """Convert to Pi's native transcript shape for the next model step."""
        if type(timestamp) is not int or timestamp < 0:
            raise PiToolHarnessError("pi_tool_timestamp_invalid")
        return {
            "role": "toolResult",
            "toolCallId": self.tool_call_id,
            "toolName": self.tool_name,
            "content": [{"type": "text", "text": self.content}],
            "details": self.audit.model_dump(mode="json"),
            "isError": self.is_error,
            "timestamp": timestamp,
        }


def tool_declarations() -> list[dict[str, Any]]:
    """Return fresh JSON schemas for the only tools this harness exposes."""
    return copy.deepcopy([
        {
            "name": "read_selected_file",
            "description": "Read one file from the explicitly approved frozen source snapshot.",
            "parameters": {
                "type": "object",
                "properties": {"path": {"type": "string", "minLength": 1, "maxLength": 400}},
                "required": ["path"],
                "additionalProperties": False,
            },
        },
        {
            "name": "search_selected_text",
            "description": "Search exact text in the explicitly approved frozen source snapshot.",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "minLength": 1, "maxLength": MAX_QUERY_CHARS},
                    "max_matches": {
                        "type": "integer", "minimum": 1, "maximum": MAX_SEARCH_MATCHES,
                    },
                },
                "required": ["query", "max_matches"],
                "additionalProperties": False,
            },
        },
    ])


def freeze_source_files(workspace: Path, files: Sequence[str]) -> list[PiToolSourceFile]:
    """Read explicit files once using no-follow descriptors.

    This helper is the only filesystem entry point in the module.  The
    resulting DTOs contain the complete bytes needed by the Harness; execution
    never reopens ``workspace``.
    """
    if not isinstance(workspace, Path):
        workspace = Path(workspace)
    if (
        isinstance(files, (str, bytes))
        or not isinstance(files, Sequence)
        or len(files) > MAX_SOURCE_FILES
    ):
        raise PiToolHarnessError("pi_tool_source_file_count_invalid")
    if len(set(files)) != len(files):
        raise PiToolHarnessError("pi_tool_source_paths_duplicate")
    try:
        root_info = workspace.lstat()
    except OSError as exc:
        raise PiToolHarnessError("pi_tool_workspace_unavailable") from exc
    if stat.S_ISLNK(root_info.st_mode) or not stat.S_ISDIR(root_info.st_mode):
        raise PiToolHarnessError("pi_tool_workspace_invalid")

    root_flags = os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0)
    records: list[PiToolSourceFile] = []
    total = 0
    try:
        root_fd = os.open(workspace, root_flags)
    except OSError as exc:
        raise PiToolHarnessError("pi_tool_workspace_unavailable") from exc
    try:
        for name in files:
            try:
                _validate_path(name)
            except ValueError as exc:
                raise PiToolHarnessError("pi_tool_source_path_invalid") from exc
            parts = PurePosixPath(name).parts
            directory_fd = os.dup(root_fd)
            try:
                for part in parts[:-1]:
                    next_fd = os.open(
                        part, os.O_RDONLY | os.O_DIRECTORY | getattr(os, "O_NOFOLLOW", 0),
                        dir_fd=directory_fd,
                    )
                    os.close(directory_fd)
                    directory_fd = next_fd
                file_fd = os.open(
                    parts[-1], os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_NOFOLLOW", 0),
                    dir_fd=directory_fd,
                )
                try:
                    info = os.fstat(file_fd)
                    if not stat.S_ISREG(info.st_mode):
                        raise PiToolHarnessError("pi_tool_source_not_regular")
                    if info.st_size > MAX_SOURCE_BYTES_PER_FILE:
                        raise PiToolHarnessError("pi_tool_source_too_large")
                    with os.fdopen(file_fd, "rb", closefd=False) as handle:
                        raw = handle.read(MAX_SOURCE_BYTES_PER_FILE + 1)
                    if len(raw) > MAX_SOURCE_BYTES_PER_FILE or b"\x00" in raw:
                        raise PiToolHarnessError("pi_tool_source_too_large_or_binary")
                    try:
                        text = raw.decode("utf-8", "strict")
                    except UnicodeDecodeError as exc:
                        raise PiToolHarnessError("pi_tool_source_invalid_utf8") from exc
                    total += len(raw)
                    if total > MAX_SOURCE_BYTES_TOTAL:
                        raise PiToolHarnessError("pi_tool_source_total_too_large")
                    records.append(PiToolSourceFile(path=name, content=text))
                finally:
                    os.close(file_fd)
            except PiToolHarnessError:
                raise
            except (OSError, ValueError) as exc:
                raise PiToolHarnessError("pi_tool_source_unavailable") from exc
            finally:
                os.close(directory_fd)
    finally:
        os.close(root_fd)
    return records


class PiToolHarness:
    """Host-stepped executor for the fixed ``pi-tool-v1`` read-only tools."""

    id = TOOLSET_ID
    version = TOOLSET_VERSION

    def __init__(self, candidate: PiToolCandidate | Mapping[str, Any]):
        try:
            normalized = (
                candidate
                if isinstance(candidate, PiToolCandidate)
                else PiToolCandidate.model_validate(candidate)
            )
        except ValueError as exc:
            raise PiToolHarnessError("pi_tool_candidate_invalid") from exc
        self.candidate = PiToolCandidate.model_validate(normalized.model_dump(mode="json"))
        self._files = {record.path: record for record in self.candidate.source_files}
        self._calls = 0
        self._result_bytes = 0
        self._seen_ids: set[str] = set()
        self._audit: list[PiToolAudit] = []

    @classmethod
    def describe(cls, candidate: PiToolCandidate | Mapping[str, Any]) -> dict[str, Any]:
        harness = cls(candidate)
        return {
            "id": cls.id,
            "version": cls.version,
            "mode": "read_only",
            "toolset_id": TOOLSET_ID,
            "tools": tool_declarations(),
            "candidate_hash": harness.candidate.candidate_hash(),
            "snapshot_hash": harness.candidate.snapshot_hash(),
            "source_files": [
                {"path": record.path, "bytes": record.bytes, "sha256": record.sha256}
                for record in harness.candidate.source_files
            ],
            "budgets": harness.candidate.budgets.model_dump(mode="json"),
            "supports_shell": False,
            "supports_write": False,
            "supports_network": False,
            "supports_discovery": False,
        }

    @property
    def audit(self) -> list[dict[str, Any]]:
        return [item.model_dump(mode="json") for item in self._audit]

    @property
    def tool_calls_used(self) -> int:
        return self._calls

    def execute(self, call: PiToolCall | Mapping[str, Any]) -> PiToolExecution:
        """Execute one normalized native tool call against the frozen snapshot."""
        normalized = call if isinstance(call, PiToolCall) else PiToolCall.from_payload(call)
        if normalized.id in self._seen_ids:
            raise PiToolHarnessError("pi_tool_duplicate_call_id")
        if self._calls >= self.candidate.budgets.max_tool_calls:
            raise PiToolHarnessError("pi_tool_budget_exhausted")
        self._seen_ids.add(normalized.id)
        self._calls += 1
        args_hash = _sha256(_canonical_bytes(normalized.arguments))
        if normalized.name not in {"read_selected_file", "search_selected_text"}:
            return self._record(
                normalized, args_hash, "rejected", "", "pi_tool_not_allowed",
            )
        try:
            if normalized.name == "read_selected_file":
                args = ReadSelectedFileArgs.model_validate(normalized.arguments)
                content = self._read(args.path)
            else:
                args = SearchSelectedTextArgs.model_validate(normalized.arguments)
                content = self._search(args.query, args.max_matches)
        except PiToolHarnessError as exc:
            return self._record(normalized, args_hash, "failed", "", exc.code)
        except ValueError as exc:
            return self._record(
                normalized, args_hash, "rejected", "", _validation_code(exc),
            )
        return self._record(normalized, args_hash, "succeeded", content, None)

    def _read(self, path: str) -> str:
        record = self._files.get(path)
        if record is None:
            raise PiToolHarnessError("pi_tool_file_not_selected")
        result = json.dumps(
            {"path": record.path, "content": record.content},
            ensure_ascii=False, sort_keys=True, separators=(",", ":"),
        )
        self._check_result_size(result)
        return result

    def _search(self, query: str, max_matches: int) -> str:
        matches: list[dict[str, Any]] = []
        for record in self.candidate.source_files:
            for line_number, line in enumerate(record.content.splitlines(), start=1):
                if query in line:
                    matches.append({"path": record.path, "line": line_number, "text": line})
                    if len(matches) >= max_matches:
                        break
            if len(matches) >= max_matches:
                break
        result = json.dumps(
            {"matches": matches, "count": len(matches), "query": query},
            ensure_ascii=False, sort_keys=True, separators=(",", ":"),
        )
        self._check_result_size(result)
        return result

    def _check_result_size(self, result: str) -> None:
        try:
            size = len(result.encode("utf-8", "strict"))
        except UnicodeError as exc:
            raise PiToolHarnessError("pi_tool_result_invalid_utf8") from exc
        if self._result_bytes + size > self.candidate.budgets.max_tool_result_bytes:
            raise PiToolHarnessError("pi_tool_result_too_large")
        self._result_bytes += size

    def _record(
        self,
        call: PiToolCall,
        args_hash: str,
        status: Literal["succeeded", "rejected", "failed"],
        content: str,
        error_code: str | None,
    ) -> PiToolExecution:
        output_bytes = len(content.encode("utf-8", "strict"))
        audit = PiToolAudit(
            toolset_id=TOOLSET_ID,
            schema_version=TOOLSET_VERSION,
            sequence=self._calls,
            tool_call_id=call.id,
            tool_name=call.name,
            candidate_hash=self.candidate.candidate_hash(),
            snapshot_hash=self.candidate.snapshot_hash(),
            arguments_sha256=args_hash,
            status=status,
            output_bytes=output_bytes,
            error_code=error_code,
        )
        self._audit.append(audit)
        return PiToolExecution(
            tool_call_id=call.id,
            tool_name=call.name,
            content=content if content else (error_code or "Tool call rejected"),
            is_error=status != "succeeded",
            output_bytes=output_bytes,
            error_code=error_code,
            audit=audit,
        )


def _validation_code(error: ValueError) -> str:
    text = str(error)
    if "path" in text:
        return "pi_tool_path_invalid"
    if "query" in text:
        return "pi_tool_query_invalid"
    if "max_matches" in text:
        return "pi_tool_max_matches_invalid"
    return "pi_tool_arguments_invalid"
