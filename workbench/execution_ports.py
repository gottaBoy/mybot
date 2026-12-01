"""Runtime ports and registries for the bounded execution contract."""

from __future__ import annotations

from typing import Any, Callable, Mapping

from .execution_contracts import (
    DEFAULT_MODE,
    ExecutionBinding,
    ExecutionContractError,
    MODE_CODING,
    MODE_PI,
    MODE_WORKERS,
    MODE_QUESTIONS,
    MODE_QUESTION_DISPATCH,
    MODE_SUGGESTION,
    ModelBinding,
    resolve_execution,
)


class HarnessPort:
    """Adapter around an existing mode-specific Harness implementation."""

    def __init__(self, mode: str, implementation: Any):
        self.mode = mode
        self.implementation = implementation

    async def execute(self, run, invoke, checkpoint, *, system=None):
        if self.mode == MODE_PI:
            return await self.implementation.execute(run, checkpoint)
        return await self.implementation.execute(
            run,
            lambda agent, prompt: invoke(agent, prompt, system),
            checkpoint,
        )

    def describe(self, *args, **kwargs):
        run = args[0] if args else kwargs.get("run")
        binding = resolve_execution(run)
        value = dict(self.implementation.describe(*args, **kwargs))
        if binding.mode != self.mode:
            raise ExecutionContractError("execution_mode_invalid")
        value.update({
            "id": binding.harness_id,
            "version": 1,
            "supports_pause": binding.actions["pause"] != "unsupported",
            "supports_cancel": binding.actions["cancel"] != "unsupported",
            "supports_resume": binding.actions["resume"] != "unsupported",
            "tool_scope": binding.tool_scope,
        })
        return value


class HarnessPortRegistry:
    def __init__(self, ports: Mapping[str, HarnessPort]):
        self._ports = dict(ports)

    def resolve(self, mode: str) -> HarnessPort:
        try:
            return self._ports[mode]
        except KeyError as exc:
            raise ExecutionContractError("execution_mode_invalid") from exc


class ModelPort:
    """Base adapter for one recorded provider kind and invocation."""

    provider: str
    invocation: str

    def __init__(self, provider: str, invocation: str):
        self.provider = provider
        self.invocation = invocation

    def _check(self, binding: ModelBinding) -> None:
        if binding.provider != self.provider or binding.invocation != self.invocation:
            raise ExecutionContractError("execution_provider_mode_denied")


class TextModelPort(ModelPort):
    def __init__(self, provider: str, provider_client: Any):
        super().__init__(provider, "text")
        self.provider_client = provider_client

    async def complete(
        self,
        binding: ModelBinding,
        messages: list[dict],
        max_tokens: int,
        *,
        model: dict | None = None,
    ) -> dict:
        self._check(binding)
        client = self.provider_client
        complete = getattr(client, "complete", None)
        if not callable(complete):
            raise ExecutionContractError("execution_provider_invalid")
        return await complete(dict(model or binding.model), messages, max_tokens)


class NativePiModelPort(ModelPort):
    def __init__(self, provider: Any = None, provider_factory: Callable[[], Any] | None = None):
        super().__init__("pi_sdk", "native_tools")
        self.provider_client = provider
        self.provider_factory = provider_factory

    async def step(
        self,
        binding: ModelBinding,
        messages: list[dict],
        max_tokens: int,
        *,
        model: dict | None = None,
    ) -> dict:
        self._check(binding)
        client = self.provider_client
        if client is None and self.provider_factory is not None:
            client = self.provider_factory()
            self.provider_client = client
        step = getattr(client, "step", None)
        if not callable(step):
            raise ExecutionContractError("execution_provider_invalid")
        return await step(dict(model or binding.model), messages, max_tokens)


class ModelPortRegistry:
    """Resolve text and native adapters without provider-kind fallback."""

    def __init__(self, provider: Any, pi_provider: Any = None):
        self.provider = provider
        self.chat = TextModelPort("chat_completions", provider)
        self.codex = TextModelPort("codex_cli", provider)
        self.pi_text = TextModelPort("pi_sdk", provider)
        self.pi_native = NativePiModelPort(pi_provider, _default_pi_provider)

    def set_pi_provider(self, provider: Any) -> None:
        self.pi_native.provider_client = provider

    def resolve(self, binding: ModelBinding) -> ModelPort:
        if binding.invocation == "native_tools":
            if binding.provider != "pi_sdk":
                raise ExecutionContractError("execution_provider_mode_denied")
            return self.pi_native
        if binding.invocation != "text":
            raise ExecutionContractError("execution_invocation_invalid")
        try:
            return {
                "chat_completions": self.chat,
                "codex_cli": self.codex,
                "pi_sdk": self.pi_text,
            }[binding.provider]
        except KeyError as exc:
            raise ExecutionContractError("execution_provider_invalid") from exc


def mode_ports(
    research: Any,
    coding: Any,
    suggestion: Any,
    pi_tools: Any,
    workers: Any = None,
    questions: Any = None,
    question_dispatch: Any = None,
) -> HarnessPortRegistry:
    values = {
        DEFAULT_MODE: HarnessPort(DEFAULT_MODE, research),
        MODE_CODING: HarnessPort(MODE_CODING, coding),
        MODE_SUGGESTION: HarnessPort(MODE_SUGGESTION, suggestion),
        MODE_PI: HarnessPort(MODE_PI, pi_tools),
    }
    if workers is not None:
        values[MODE_WORKERS] = HarnessPort(MODE_WORKERS, workers)
    if questions is not None:
        values[MODE_QUESTIONS] = HarnessPort(MODE_QUESTIONS, questions)
    if question_dispatch is not None:
        values[MODE_QUESTION_DISPATCH] = HarnessPort(MODE_QUESTION_DISPATCH, question_dispatch)
    return HarnessPortRegistry(values)


def _default_pi_provider():
    from .pi_tool_provider import PiToolStepProvider

    return PiToolStepProvider()
