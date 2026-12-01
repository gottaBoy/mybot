"""Pure execution capability and frozen binding admission.

This module deliberately has no Store, Engine, provider, or filesystem
dependency.  A Run's persisted config/context is the only source for its
execution contract; live model rows and presentation labels are not consulted.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping


DEFAULT_MODE = "local-superagent"
MODE_CODING = "coding-v1"
MODE_SUGGESTION = "plan-suggestion-v1"
MODE_PI = "pi-tools-v1"
MODE_WORKERS = "bounded-workers-v1"
MODE_QUESTIONS = "question-worker-v1"
MODE_QUESTION_DISPATCH = "question-workers-v1"

PROVIDERS = frozenset({"chat_completions", "codex_cli", "pi_sdk"})
IDENTITY_FIELDS = ("id", "kind", "endpoint", "model", "key_env", "workspace")
MODEL_ROLES = ("coordinator_model", "researcher_model", "reviewer_model")


class ExecutionContractError(ValueError):
    """A deterministic execution admission error."""

    def __init__(self, code: str, *, detail: Mapping[str, Any] | None = None):
        self.code = code
        self.detail = dict(detail or {})
        super().__init__(code)


@dataclass(frozen=True)
class ModelBinding:
    model_id: str
    provider: str
    invocation: str
    model: Mapping[str, Any]


@dataclass(frozen=True)
class ExecutionBinding:
    """The immutable public contract plus private model bindings."""

    mode: str
    harness_id: str
    tool_scope: str
    actions: Mapping[str, str]
    models: tuple[ModelBinding, ...]

    def projection(self) -> dict:
        return {
            "schema_version": 4 if self.mode == MODE_QUESTION_DISPATCH else 3 if self.mode == MODE_QUESTIONS else 2 if self.mode == MODE_WORKERS else 1,
            "harness": {"id": self.harness_id, "version": 1},
            "actions": dict(self.actions),
            "tool_scope": self.tool_scope,
            "models": [
                {
                    "model_id": binding.model_id,
                    "provider": binding.provider,
                    "invocation": binding.invocation,
                }
                for binding in self.models
            ],
        }

    def model(self, model_id: str) -> ModelBinding:
        for binding in self.models:
            if binding.model_id == model_id:
                return binding
        raise ExecutionContractError("execution_model_invalid")


def _object(value: Any) -> dict:
    if not isinstance(value, dict):
        raise ExecutionContractError("execution_invalid")
    return value


def _identifier(value: Any, code: str = "execution_model_invalid") -> str:
    if not isinstance(value, str) or not 1 <= len(value) <= 100 or value.strip() != value:
        raise ExecutionContractError(code)
    try:
        value.encode("utf-8", "strict")
    except UnicodeError as exc:
        raise ExecutionContractError(code) from exc
    return value


def _compare_ids(value: str):
    return tuple(ord(char) for char in value)


def recorded_mode(context: Any) -> str:
    """Resolve the persisted mode, applying only the documented legacy default."""

    context = _object(context)
    if "mode" not in context:
        return DEFAULT_MODE
    value = context["mode"]
    if not isinstance(value, str):
        raise ExecutionContractError("execution_mode_invalid")
    if value in {MODE_CODING, MODE_SUGGESTION, MODE_PI, MODE_WORKERS, MODE_QUESTIONS, MODE_QUESTION_DISPATCH}:
        return value
    raise ExecutionContractError("execution_mode_invalid")


def _identity_model(model: dict) -> None:
    _identifier(model.get("id"))
    for field in ("endpoint", "model", "key_env"):
        if not isinstance(model.get(field), str):
            raise ExecutionContractError("execution_model_invalid")
    if "kind" in model and not isinstance(model["kind"], str):
        raise ExecutionContractError("execution_model_invalid")
    if "workspace" in model and model["workspace"] is not None and not isinstance(model["workspace"], str):
        raise ExecutionContractError("execution_model_invalid")


def _candidate_model_consistent(candidate: dict, recorded: dict, mode: str) -> None:
    effective_provider = recorded.get("kind", "chat_completions")
    if mode in {MODE_CODING, MODE_SUGGESTION}:
        if not isinstance(candidate.get("model"), dict):
            raise ExecutionContractError("execution_model_invalid")
        source = candidate["model"]
        for field in ("id", "endpoint", "model", "key_env"):
            if field not in source:
                raise ExecutionContractError("execution_model_invalid")
        frozen = [source]
        if "snapshot" in candidate:
            snapshot = _object(candidate["snapshot"])
            if "model" in snapshot:
                frozen.append(_object(snapshot["model"]))
    elif mode in {MODE_WORKERS, MODE_QUESTIONS, MODE_QUESTION_DISPATCH}:
        snapshot = _object(candidate.get("snapshot"))
        if mode == MODE_QUESTIONS:
            matches = [_object(snapshot.get("model"))] if snapshot.get("model", {}).get("id") == recorded.get("id") else []
        else:
            workers = snapshot.get("workers")
            if not isinstance(workers, list):
                raise ExecutionContractError("execution_model_invalid")
            matches = [
                _object(worker.get("model"))
                for worker in workers
                if isinstance(worker, dict)
                and isinstance(worker.get("model"), dict)
                and worker["model"].get("id") == recorded.get("id")
            ]
        if not matches:
            raise ExecutionContractError("execution_model_invalid")
        frozen = matches
    else:
        # Pi's durable Run context intentionally retains only its public
        # snapshot identity.  run_candidate() remains the private key_env and
        # current-record authority before a native call.
        snapshot = _object(candidate.get("snapshot"))
        if not isinstance(snapshot.get("model"), dict):
            raise ExecutionContractError("execution_model_invalid")
        source = snapshot["model"]
        for field in ("id", "endpoint", "model"):
            if field not in source:
                raise ExecutionContractError("execution_model_invalid")
        frozen = [source]
        if "model" in candidate:
            frozen.append(_object(candidate["model"]))
    for source in frozen:
        candidate_provider = source.get("kind", "chat_completions")
        if candidate_provider != effective_provider:
            raise ExecutionContractError("execution_model_invalid")
        for field in IDENTITY_FIELDS:
            if field in source and source[field] != recorded.get(field):
                raise ExecutionContractError("execution_model_invalid")


def _model_binding(model_id: str, recorded: Any, mode: str, candidate: dict | None) -> ModelBinding:
    model = _object(recorded)
    _identity_model(model)
    if model.get("id") != model_id:
        raise ExecutionContractError("execution_model_invalid")
    provider = model.get("kind", "chat_completions")
    if provider not in PROVIDERS:
        raise ExecutionContractError("execution_provider_invalid")
    if candidate is not None:
        _candidate_model_consistent(candidate, model, mode)
    invocation = "native_tools" if mode == MODE_PI else "text"
    if mode == MODE_PI and provider != "pi_sdk":
        raise ExecutionContractError("execution_provider_mode_denied")
    return ModelBinding(model_id, provider, invocation, model)


def resolve_execution(run: Any) -> ExecutionBinding:
    """Validate a frozen Run and return its capabilities and model bindings."""

    run = _object(run)
    context = _object(run.get("context"))
    config = _object(run.get("config"))
    mode = recorded_mode(context)
    models = _object(context.get("models"))

    role_ids = []
    for role in MODEL_ROLES:
        role_ids.append(_identifier(config.get(role)))

    candidate = None
    if mode != DEFAULT_MODE:
        candidate_key = {
            MODE_CODING: "coding",
            MODE_SUGGESTION: "plan_suggestion",
            MODE_PI: "pi_tools",
            MODE_WORKERS: "worker_dispatch",
            MODE_QUESTIONS: "question_run",
            MODE_QUESTION_DISPATCH: "question_dispatch",
        }[mode]
        candidate = _object(context.get(candidate_key))
        candidate_config = _object(candidate.get("config"))
        if mode in {MODE_WORKERS, MODE_QUESTION_DISPATCH}:
            worker_count = 2
            if mode == MODE_QUESTION_DISPATCH:
                stage = candidate.get("stage")
                if stage not in {"initial", "answer"}:
                    raise ExecutionContractError("execution_invalid")
                worker_count = 1 if stage == "answer" else 2
            workers = candidate_config.get("workers")
            if not isinstance(workers, list) or len(workers) != worker_count:
                raise ExecutionContractError("execution_model_invalid")
            workers = [_object(worker) for worker in workers]
            selected_ids = [_identifier(worker.get("model_id")) for worker in workers]
            snapshot = _object(candidate.get("snapshot"))
            public_workers = snapshot.get("workers")
            if not isinstance(public_workers, list) or len(public_workers) != worker_count:
                raise ExecutionContractError("execution_model_invalid")
            for selected, public in zip(workers, public_workers):
                public = _object(public)
                public_model = _object(public.get("model"))
                if public.get("key") != selected.get("key") or public_model.get("id") != selected["model_id"]:
                    raise ExecutionContractError("execution_model_invalid")
            worker_keys = [_identifier(worker.get("key"), "execution_invalid") for worker in workers]
            if len(set(worker_keys)) != worker_count or set(models) != set(selected_ids):
                raise ExecutionContractError("execution_model_invalid")
            if any(role_id != selected_ids[0] for role_id in role_ids):
                raise ExecutionContractError("execution_model_invalid")
            if config.get("max_calls") != worker_count or any(
                config.get(field) != candidate_config.get(field)
                for field in ("parallel", "max_output_tokens", "call_timeout_seconds", "minutes")
            ):
                raise ExecutionContractError("execution_invalid")
            if mode == MODE_QUESTION_DISPATCH and (
                type(config.get("parallel")) is not int or config["parallel"] not in {1, 2}
                or worker_count == 1 and config["parallel"] != 1
            ):
                raise ExecutionContractError("execution_invalid")
            role_ids = selected_ids
        elif mode == MODE_QUESTIONS:
            selected = _identifier(candidate_config.get("model_id"))
            if any(role_id != selected for role_id in role_ids):
                raise ExecutionContractError("execution_model_invalid")
            if set(models) != {selected}:
                raise ExecutionContractError("execution_model_invalid")
            if config.get("parallel") != 1 or config.get("max_calls") != 1:
                raise ExecutionContractError("execution_invalid")
            if any(config.get(field) != candidate_config.get(field)
                   for field in ("max_output_tokens", "call_timeout_seconds", "minutes")):
                raise ExecutionContractError("execution_invalid")
            role_ids = [selected]
        else:
            selected = _identifier(candidate_config.get("model_id"))
            if any(role_id != selected for role_id in role_ids):
                raise ExecutionContractError("execution_model_invalid")
            if "model_id" in config and config["model_id"] != selected:
                raise ExecutionContractError("execution_model_invalid")
            role_ids = [selected]

    expected_ids = sorted(set(role_ids), key=_compare_ids)
    bindings = []
    for model_id in expected_ids:
        if model_id not in models:
            raise ExecutionContractError("execution_model_invalid")
        bindings.append(_model_binding(model_id, models[model_id], mode, candidate))

    if mode == DEFAULT_MODE:
        harness_id, tool_scope = "local-superagent", "none"
        actions = {
            "pause": "boundary",
            "cancel": "local_request",
            "resume": "explicit_replay",
            "close": "unsupported",
        }
    elif mode == MODE_CODING:
        harness_id, tool_scope = "isolated-coding", "isolated_tests"
        actions = {
            "pause": "unsupported",
            "cancel": "local_request",
            "resume": "unsupported",
            "close": "unsupported",
        }
    elif mode == MODE_SUGGESTION:
        harness_id, tool_scope = "plan-suggestion-v1", "none"
        actions = {
            "pause": "unsupported",
            "cancel": "local_request",
            "resume": "unsupported",
            "close": "unsupported",
        }
    elif mode == MODE_WORKERS:
        harness_id, tool_scope = MODE_WORKERS, "none"
        actions = {
            "pause": "unsupported",
            "cancel": "local_request",
            "resume": "unsupported",
            "close": "unsupported",
        }
    elif mode in {MODE_QUESTIONS, MODE_QUESTION_DISPATCH}:
        harness_id, tool_scope = mode, "none"
        actions = {
            "pause": "unsupported",
            "cancel": "local_request",
            "resume": "unsupported",
            "close": "unsupported",
        }
    else:
        harness_id, tool_scope = "pi-tools-v1", "frozen_read_search"
        actions = {
            "pause": "unsupported",
            "cancel": "local_request",
            "resume": "unsupported",
            "close": "unsupported",
        }
    return ExecutionBinding(mode, harness_id, tool_scope, actions, tuple(bindings))


def execution_projection(run: Any) -> dict:
    return resolve_execution(run).projection()


def control_supported(run: Any, action: str) -> bool:
    binding = resolve_execution(run)
    return binding.actions.get(action) not in {None, "unsupported"}
