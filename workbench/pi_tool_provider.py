"""One native Pi model step; the host owns every tool execution and next step."""

from __future__ import annotations

import asyncio
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
from urllib.parse import urlsplit

from .pi_harness import PiToolCall, tool_declarations
from .pi_provider import PI_INTEGRITY, PI_VERSION, RUNTIME
from .provider import ProviderError


BRIDGE = RUNTIME / "bridge-tools.mjs"
MAX_BYTES = 1024 * 1024
MAX_TEXT_BYTES = 32768
MAX_MESSAGES = 64
MAX_CALLS = 16
MAX_SAFE_INTEGER = 2**53 - 1
NATIVE_PROVIDER = "mybot-explicit"
ASSISTANT_FIELDS = {
    "role", "content", "api", "provider", "model", "usage", "stopReason", "timestamp",
}


def pi_tools_available() -> bool:
    """Pinned local files and compatible Node only; never tests an endpoint."""
    try:
        package = json.loads((RUNTIME / "node_modules/@earendil-works/pi-coding-agent/package.json").read_text())
        lock = json.loads((RUNTIME / "package-lock.json").read_text())["packages"][
            "node_modules/@earendil-works/pi-coding-agent"
        ]
        node = shutil.which("node")
        if not (
            node and BRIDGE.is_file()
            and package["name"] == "@earendil-works/pi-coding-agent"
            and package["version"] == lock["version"] == PI_VERSION
            and lock["integrity"] == PI_INTEGRITY
            and (RUNTIME / "node_modules/@earendil-works/pi-coding-agent/dist/core/model-runtime.js").is_file()
        ):
            return False
        version = subprocess.run(
            [node, "--version"], check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            timeout=2, env={}, cwd="/",
        ).stdout.decode("ascii").strip()
        match = re.fullmatch(r"v(\d+)\.(\d+)\.(\d+)", version)
        return bool(match and tuple(map(int, match.groups())) >= (22, 19, 0))
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        return False


def _json_bytes(value) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8", "strict")


def _count(value) -> bool:
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _text(value, maximum=MAX_BYTES) -> bool:
    return isinstance(value, str) and len(value.encode("utf-8", "strict")) <= maximum and "\x00" not in value


def _usage(value) -> bool:
    fields = {"input", "output", "cacheRead", "cacheWrite", "totalTokens", "cost"}
    return (
        isinstance(value, dict) and set(value) == fields
        and all(_count(value[name]) for name in fields - {"cost"})
        and value["totalTokens"] == sum(value[name] for name in ("input", "output", "cacheRead", "cacheWrite"))
        and isinstance(value["cost"], dict)
        and set(value["cost"]) == {"input", "output", "cacheRead", "cacheWrite", "total"}
        and all(type(item) in {int, float} and math.isfinite(item) and item >= 0
                for item in value["cost"].values())
    )


def _assistant(value, model_id) -> list[dict]:
    if (
        not isinstance(value, dict) or set(value) != ASSISTANT_FIELDS
        or value["role"] != "assistant" or value["api"] != "openai-completions"
        or value["provider"] != NATIVE_PROVIDER or value["model"] != model_id
        or not _count(value["timestamp"]) or not _usage(value["usage"])
        or value["stopReason"] not in {"stop", "length", "toolUse"}
        or not isinstance(value["content"], list) or not 1 <= len(value["content"]) <= 64
    ):
        raise ValueError
    calls, text = [], ""
    for part in value["content"]:
        if not isinstance(part, dict):
            raise ValueError
        if set(part) == {"type", "text"} and part["type"] == "text" and _text(part["text"], MAX_TEXT_BYTES):
            text += part["text"]
        elif (
            set(part) == {"type", "id", "name", "arguments"} and part["type"] == "toolCall"
            and isinstance(part["arguments"], dict)
        ):
            calls.append(PiToolCall.from_payload({key: part[key] for key in ("id", "name", "arguments")}).model_dump())
        else:
            raise ValueError
    if (
        not _text(text, MAX_TEXT_BYTES) or len(calls) > MAX_CALLS
        or len({item["id"] for item in calls}) != len(calls)
        or bool(calls) != (value["stopReason"] == "toolUse") and value["stopReason"] != "length"
        or not calls and not text.strip()
    ):
        raise ValueError
    return calls


def _transcript(messages, model_id) -> None:
    if not isinstance(messages, list) or not 1 <= len(messages) <= MAX_MESSAGES:
        raise ValueError
    pending, seen, user_seen, loop_started = {}, set(), False, False
    for index, message in enumerate(messages):
        if not isinstance(message, dict):
            raise ValueError
        role = message.get("role")
        if role in {"system", "user"}:
            if (
                set(message) != {"role", "content", "timestamp"} or loop_started
                or role == "system" and index != 0 or role == "user" and user_seen
                or not _count(message["timestamp"])
            ):
                raise ValueError
            content = message["content"]
            if isinstance(content, list):
                if not content or any(
                    not isinstance(part, dict) or set(part) != {"type", "text"}
                    or part["type"] != "text" or not _text(part["text"]) for part in content
                ):
                    raise ValueError
            elif not _text(content):
                raise ValueError
            user_seen = user_seen or role == "user"
        elif role == "assistant":
            if not user_seen or pending:
                raise ValueError
            loop_started = True
            calls = _assistant(message, model_id)
            if message["stopReason"] != "toolUse" or not calls:
                raise ValueError
            for call in calls:
                if call["id"] in seen:
                    raise ValueError
                seen.add(call["id"])
                pending[call["id"]] = call["name"]
        elif role == "toolResult":
            required = {"role", "toolCallId", "toolName", "content", "isError", "timestamp"}
            if (
                not required <= set(message) or set(message) - required - {"details"}
                or message["toolCallId"] not in pending
                or pending[message["toolCallId"]] != message["toolName"]
                or type(message["isError"]) is not bool or not _count(message["timestamp"])
                or not isinstance(message["content"], list) or not message["content"]
                or any(not isinstance(part, dict) or set(part) != {"type", "text"} or part["type"] != "text"
                       or not _text(part["text"], 65536) for part in message["content"])
                or len(_json_bytes(message["content"])) > 128 * 1024
                or "details" in message and (
                    not isinstance(message["details"], dict) or len(_json_bytes(message["details"])) > 16384
                )
            ):
                raise ValueError
            del pending[message["toolCallId"]]
        else:
            raise ValueError
    if not user_seen or pending:
        raise ValueError


class PiToolStepProvider:
    async def step(self, model: dict, messages: list[dict], max_tokens: int) -> dict:
        """Return one native assistant message and normalized calls, without execution.

        Initial system/user messages include native ``timestamp`` (usually 0).
        Append ``message`` and all matching native ``toolResult`` messages before
        the next step. Unknown tools/schema-invalid object arguments go to the
        host harness; malformed JSON, duplicate IDs and incomplete history fail.
        """
        if not pi_tools_available():
            raise ProviderError("pi_tools_not_available")
        try:
            endpoint, model_id, key_name = model.get("endpoint"), model.get("model"), model.get("key_env", "")
            parsed = urlsplit(endpoint)
            timeout = model.get("_timeout_seconds", 90)
            if (
                not isinstance(endpoint, str) or parsed.scheme not in {"http", "https"}
                or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment
                or any(ord(char) < 33 for char in endpoint)
                or not _text(model_id, 150) or not model_id or model_id != model_id.strip()
                or any(ord(char) < 32 for char in model_id)
                or not isinstance(key_name, str) or key_name and not re.fullmatch(r"[A-Z_][A-Z0-9_]{0,99}", key_name)
                or type(max_tokens) is not int or not 1 <= max_tokens <= 16384
                or type(timeout) not in {int, float} or not math.isfinite(timeout) or not 0 < timeout <= 300
            ):
                raise ValueError
            _transcript(messages, model_id)
            key = os.environ.get(key_name, "") if key_name else ""
            if key_name and not key:
                raise ProviderError("missing_api_key")
            if not _text(key, 8192):
                raise ValueError
            request = _json_bytes({
                "endpoint": endpoint.rstrip("/"), "model": model_id, "api_key": key,
                "messages": messages, "tools": tool_declarations(), "max_tokens": max_tokens,
                "timeout_ms": max(1, round(timeout * 1000)),
            })
            if len(request) > MAX_BYTES:
                raise ValueError
        except (ValueError, TypeError, UnicodeError, AttributeError, RecursionError) as error:
            raise ProviderError("pi_tools_invalid_input") from error

        process, tasks, output = None, [], bytearray()
        detail = {"sdk_version": PI_VERSION, "workspace_isolated": True, "credentials_isolated": True}

        def safe_detail(**extra):
            return {
                **detail, "process_reaped": process is not None and process.returncode is not None, **extra,
            }

        async def terminate():
            if process is None:
                return
            if process.returncode is None:
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                    await asyncio.wait_for(process.wait(), 0.5)
                except (ProcessLookupError, asyncio.TimeoutError):
                    if process.returncode is None:
                        try:
                            os.killpg(process.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
            await process.wait()
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

        async def consume():
            while chunk := await process.stdout.read(4096):
                output.extend(chunk)
                if len(output) > MAX_BYTES:
                    raise ProviderError("pi_tools_output_limit")

        with tempfile.TemporaryDirectory(prefix="mybot-pi-tools-") as directory:
            root = Path(directory)
            for name in ("home", "agent", "cwd", "config", "cache"):
                (root / name).mkdir()
            try:
                try:
                    async with asyncio.timeout(timeout):
                        spawn = asyncio.create_task(asyncio.create_subprocess_exec(
                            shutil.which("node"), str(BRIDGE), cwd=root / "cwd",
                            env={
                                "LANG": "C.UTF-8", "TZ": "UTC", "HOME": str(root / "home"),
                                "XDG_CONFIG_HOME": str(root / "config"), "XDG_CACHE_HOME": str(root / "cache"),
                                "PI_CODING_AGENT_DIR": str(root / "agent"), "PI_OFFLINE": "1",
                                "NODE_NO_WARNINGS": "1",
                            },
                            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                            stderr=asyncio.subprocess.DEVNULL, start_new_session=True,
                        ))
                        # Cancellation can arrive after fork but before the
                        # subprocess API returns the handle needed for reaping.
                        try:
                            process = await asyncio.shield(spawn)
                        except BaseException:
                            try:
                                process = await spawn
                            except Exception:
                                pass
                            raise
                        tasks = [asyncio.create_task(consume()), asyncio.create_task(process.wait())]
                        process.stdin.write(request)
                        await process.stdin.drain()
                        process.stdin.close()
                        await asyncio.gather(*tasks)
                except TimeoutError as error:
                    await terminate()
                    raise ProviderError("pi_tools_timeout_outcome_unknown", detail=safe_detail(outcome_unknown=True)) from error
                except asyncio.CancelledError as error:
                    await terminate()
                    error.detail = safe_detail(outcome_unknown=True)
                    raise
                except OSError as error:
                    await terminate()
                    code = "pi_tools_connection_outcome_unknown" if process is not None else "pi_tools_start_failed"
                    raise ProviderError(code, detail=safe_detail(outcome_unknown=process is not None)) from error
                except ProviderError as error:
                    await terminate()
                    raise ProviderError(error.code, detail=safe_detail(outcome_unknown=True)) from error
                try:
                    value = json.loads(output.decode("utf-8"))
                    diagnostics = value["diagnostics"]
                    _validate_diagnostics(diagnostics)
                    detail.update(diagnostics)
                    if "error" in value:
                        if set(value) != {"error", "diagnostics"} or value["error"] not in {
                            "pi_tools_not_available", "pi_tools_invalid_input", "pi_tools_policy_violation",
                            "pi_tools_provider_rejected", "pi_tools_output_limit", "pi_tools_invalid_response",
                            "pi_tools_empty_response", "pi_tools_connection_outcome_unknown",
                        }:
                            raise ValueError
                        raise ProviderError(value["error"], detail=safe_detail())
                    if process.returncode != 0 or set(value) != {
                        "message", "text", "tool_calls", "input_tokens", "output_tokens",
                        "truncated", "model", "diagnostics",
                    }:
                        raise ValueError
                    calls = _assistant(value["message"], model_id)
                    if (
                        value["tool_calls"] != calls or value["model"] != model_id
                        or value["text"] != "".join(part["text"] for part in value["message"]["content"] if part["type"] == "text").strip()
                        or type(value["truncated"]) is not bool
                        or value["truncated"] != (value["message"]["stopReason"] == "length")
                        or any(value[name] is not None and not _count(value[name]) for name in ("input_tokens", "output_tokens"))
                        or diagnostics["requests"] != 1 or diagnostics["outcome_unknown"]
                    ):
                        raise ValueError
                    old_ids = {part["id"] for item in messages if item["role"] == "assistant"
                               for part in item["content"] if part["type"] == "toolCall"}
                    if any(call["id"] in old_ids for call in calls):
                        raise ValueError
                    _validate_counts(value)
                except (ValueError, UnicodeError, KeyError, TypeError, RecursionError) as error:
                    raise ProviderError("pi_tools_invalid_response", detail=safe_detail(outcome_unknown=True)) from error
                return {**value, "diagnostics": safe_detail()}
            finally:
                await terminate()
                for task in tasks:
                    if not task.done():
                        task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)


def _validate_diagnostics(value):
    fixed = {
        "sdk_version", "requests", "events", "http_status", "fixed_tools", "resources_disabled",
        "session_in_memory", "retries_disabled", "cache_warming_disabled", "outcome_unknown",
    }
    metrics = {
        "usage_reported", "native_input_tokens", "cache_read_tokens",
        "cache_write_tokens", "cache_tokens_are_input_subset",
    }
    if (
        not isinstance(value, dict) or set(value) not in (fixed, fixed | metrics)
        or value["sdk_version"] != PI_VERSION or type(value["requests"]) is not int or value["requests"] not in {0, 1}
        or not _count(value["events"]) or type(value["outcome_unknown"]) is not bool
        or value["http_status"] is not None and (
            type(value["http_status"]) is not int or not 100 <= value["http_status"] <= 599
        )
        or any(value[name] is not True for name in (
            "fixed_tools", "resources_disabled", "session_in_memory", "retries_disabled", "cache_warming_disabled",
        ))
    ):
        raise ValueError


def _validate_counts(value):
    diagnostics, total = value["diagnostics"], value["input_tokens"]
    fields = ("native_input_tokens", "cache_read_tokens", "cache_write_tokens")
    if (
        diagnostics.get("cache_tokens_are_input_subset") is not True
        or type(diagnostics.get("usage_reported")) is not bool
        or any(diagnostics.get(name) is not None and not _count(diagnostics[name]) for name in fields)
        or total is None and any(diagnostics.get(name) is not None for name in fields)
        or total is not None and (
            any(diagnostics.get(name) is not None and diagnostics[name] > total for name in fields)
            or sum(diagnostics.get(name) or 0 for name in fields[1:]) > total
            or diagnostics.get(fields[0]) is not None and (
                any(diagnostics.get(name) is None for name in fields[1:])
                or sum(diagnostics[name] for name in fields) != total
            )
        )
    ):
        raise ValueError
