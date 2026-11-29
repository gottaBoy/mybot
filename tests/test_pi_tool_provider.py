"""Real pinned Pi SDK, owned localhost SSE, and no external model calls."""

import asyncio
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import signal
import shutil
import subprocess
import threading
import time
from types import SimpleNamespace

import pytest

from workbench.pi_harness import PiToolHarness, tool_declarations
from workbench.pi_tool_provider import PiToolStepProvider, pi_tools_available
from workbench.provider import ProviderError
import workbench.pi_tool_provider as pi_module


INITIAL = [
    {"role": "system", "content": "Only explicitly approved frozen files.", "timestamp": 0},
    {"role": "user", "content": "Inspect the selected file.", "timestamp": 0},
]
USAGE = {
    "prompt_tokens": 20, "completion_tokens": 7,
    "prompt_tokens_details": {"cached_tokens": 3, "cache_write_tokens": 2},
}


@contextmanager
def tool_server(responder=None):
    calls = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            calls.append({
                "path": self.path, "body": body,
                "headers": {key.lower(): value for key, value in self.headers.items()},
            })
            reply = responder(body, len(calls) - 1) if responder else {"text": "Final report"}
            if reply.get("disconnect"):
                self.connection.shutdown(2)
                self.connection.close()
                return
            time.sleep(reply.get("delay", 0))
            status = reply.get("status", 200)
            self.send_response(status)
            self.send_header("Content-Type", "text/event-stream" if status == 200 else "application/json")
            if reply.get("location"):
                self.send_header("Location", reply["location"])
            self.end_headers()
            try:
                if status != 200:
                    self.wfile.write(b'{"error":{"message":"PRIVATE_UPSTREAM_ERROR"}}')
                    return

                def event(delta, finish=None, usage=None):
                    value = {
                        "id": "fixture-response", "object": "chat.completion.chunk",
                        "created": 1, "model": body["model"],
                        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
                    }
                    if usage is not None:
                        value["usage"] = usage
                    self.wfile.write(f"data: {json.dumps(value)}\n\n".encode())
                    self.wfile.flush()

                if reply.get("reasoning"):
                    event({"role": "assistant", "reasoning_content": reply["reasoning"]})
                if "text" in reply:
                    event({"role": "assistant", "content": reply["text"]})
                if "fragments" in reply:
                    for fragment in reply["fragments"]:
                        event({"tool_calls": fragment})
                elif "calls" in reply:
                    event({"tool_calls": [
                        {"index": index, "id": call["id"], "type": "function",
                         "function": {"name": call["name"], "arguments": call["arguments"]
                                      if isinstance(call["arguments"], str) else json.dumps(call["arguments"])}}
                        for index, call in enumerate(reply["calls"])
                    ]})
                if not reply.get("incomplete"):
                    event({}, reply.get("finish", "tool_calls" if "calls" in reply or "fragments" in reply else "stop"),
                          reply.get("usage", USAGE))
                    self.wfile.write(b"data: [DONE]\n\n")
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield SimpleNamespace(endpoint=f"http://127.0.0.1:{server.server_port}/explicit/v1", calls=calls)
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


@pytest.fixture(autouse=True)
def installed_runtime():
    if not pi_tools_available():
        if os.environ.get("MYBOT_REQUIRE_PI_RUNTIME") == "1":
            pytest.fail("Pinned Pi runtime and compatible Node must already be installed")
        pytest.skip("Optional pinned Pi runtime is absent")


def model(server, **changes):
    return {"kind": "pi_sdk", "endpoint": server.endpoint, "model": "pi-tools-fixture", "key_env": "", **changes}


def step(server, messages=None, limit=400, **changes):
    return asyncio.run(PiToolStepProvider().step(model(server, **changes), INITIAL if messages is None else messages, limit))


def read_call(**changes):
    return {"id": "call-read", "name": "read_selected_file", "arguments": {"path": "src/a.py"}, **changes}


def test_real_sdk_two_step_frozen_read_and_search_native_result_to_final(tmp_path):
    harness = PiToolHarness({
        "model_id": "fixture-model", "source_files": [{"path": "src/a.py", "content": "selected answer = 42\n"}],
    })
    calls = [read_call(), {"id": "call-search", "name": "search_selected_text",
                          "arguments": {"query": "answer", "max_matches": 3}}]
    with tool_server(lambda body, index: (
        {"calls": calls, "reasoning": "PRIVATE_REASONING"} if index == 0 else {"text": "Answer is 42"}
    )) as server:
        first = step(server, limit=511)
        assert first["tool_calls"] == calls and first["text"] == ""
        assert first["message"]["stopReason"] == "toolUse"
        assert "PRIVATE" not in json.dumps(first)
        assert len(server.calls) == 1
        results = [harness.execute(call).tool_result_message() for call in first["tool_calls"]]
        second = step(server, [*INITIAL, first["message"], *results], limit=377)
        assert second["text"] == "Answer is 42" and second["tool_calls"] == []
        assert len(server.calls) == 2
        assert second["diagnostics"]["requests"] == first["diagnostics"]["requests"] == 1
        assert all(item["diagnostics"]["process_reaped"] for item in (first, second))
        for index, limit in enumerate((511, 377)):
            sent = server.calls[index]
            assert sent["path"] == "/explicit/v1/chat/completions"
            assert sent["body"]["max_tokens"] == limit and sent["body"]["stream"] is True
            assert [entry["function"] for entry in sent["body"]["tools"]] == tool_declarations()
            assert "authorization" not in sent["headers"]
        assert server.calls[0]["body"]["messages"] == [
            {"role": item["role"], "content": item["content"]} for item in INITIAL
        ]
        transcript = server.calls[1]["body"]["messages"]
        assert [item["role"] for item in transcript] == ["system", "user", "assistant", "tool", "tool"]
        assert transcript[2]["tool_calls"][0]["id"] == "call-read"
        assert json.loads(transcript[2]["tool_calls"][0]["function"]["arguments"]) == {"path": "src/a.py"}
        assert transcript[3]["tool_call_id"] == "call-read"
        assert "selected answer = 42" in transcript[3]["content"]
        assert transcript[4]["tool_call_id"] == "call-search" and '"count":1' in transcript[4]["content"]
        assert "PRIVATE" not in json.dumps(transcript)
    assert list(tmp_path.iterdir()) == []


def test_streamed_argument_fragments_are_reassembled_by_real_sdk():
    with tool_server(lambda *_: {"fragments": [
        [{"index": 0, "id": "read-1", "type": "function", "function": {
            "name": "read_selected_file", "arguments": '{"path":'}}],
        [{"index": 0, "function": {"arguments": '"src/a.py"}'}}],
    ]}) as server:
        assert step(server)["tool_calls"] == [read_call(id="read-1")]
        assert len(server.calls) == 1


@pytest.mark.parametrize("call,error", [
    (read_call(name="bash", arguments={"command": "touch forbidden"}), "pi_tool_not_allowed"),
    (read_call(arguments={"path": "../outside"}), "pi_tool_path_invalid"),
    (read_call(arguments={"path": "src/a.py", "extra": True}), "pi_tool_arguments_invalid"),
    (read_call(name="search_selected_text", arguments={"query": "answer", "max_matches": 0}), "pi_tool_max_matches_invalid"),
])
def test_unknown_tools_and_schema_invalid_object_args_reach_host_without_execution(call, error, tmp_path):
    with tool_server(lambda *_: {"calls": [call]}) as server:
        result = step(server)
        assert result["tool_calls"] == [call]
        rejected = PiToolHarness({"model_id": "fixture"}).execute(result["tool_calls"][0])
        assert rejected.is_error and rejected.error_code == error
        assert len(server.calls) == 1
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize("call", [
    read_call(arguments='{"path":'),
    read_call(arguments='["src/a.py"]'),
    read_call(arguments="null"),
    read_call(arguments='{"path":"src/a.py"} trailing'),
    read_call(arguments={"path": "x" * 17000}),
    read_call(id="x" * 161),
    read_call(id="call\nbad"),
    read_call(name="bad-name"),
])
def test_malformed_tool_calls_fail_closed_after_one_post(call):
    with tool_server(lambda *_: {"calls": [call]}) as server:
        with pytest.raises(ProviderError, match="pi_tools_invalid_response") as error:
            step(server)
        assert error.value.detail["outcome_unknown"] is True
        assert error.value.detail["process_reaped"] is True and len(server.calls) == 1


@pytest.mark.parametrize("calls", [
    [read_call(), read_call()],
    [read_call(id=f"call-{index}") for index in range(17)],
])
def test_duplicate_ids_and_too_many_calls_cannot_be_hidden_by_sdk_normalization(calls):
    with tool_server(lambda *_: {"calls": calls}) as server:
        with pytest.raises(ProviderError, match="pi_tools_invalid_response"):
            step(server)
        assert len(server.calls) == 1


def test_clean_cwd_home_env_and_no_resource_discovery_or_ambient_credentials(tmp_path, monkeypatch):
    (tmp_path / "AGENTS.md").write_text("PRIVATE_AGENTS")
    agent = tmp_path / ".pi/agent"
    agent.mkdir(parents=True)
    (agent / "settings.json").write_text(json.dumps({
        "defaultTools": ["bash"], "packages": ["npm:do-not-load"], "retry": {"enabled": True},
    }))
    (agent / "auth.json").write_text('{"openai":{"type":"api_key","key":"PRIVATE_AUTH"}}')
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PI_CODING_AGENT_DIR", str(agent))
    monkeypatch.setenv("OPENAI_API_KEY", "PRIVATE_ENV")
    monkeypatch.setenv("NODE_OPTIONS", "--require=PRIVATE_NODE_OPTIONS")
    monkeypatch.setenv("HTTPS_PROXY", "http://PRIVATE_PROXY.invalid")
    monkeypatch.setenv("WORKBENCH_PI_TOOL_TEST_KEY", "explicit-fixture-key")
    with tool_server() as server:
        result = step(server, key_env="WORKBENCH_PI_TOOL_TEST_KEY")
        assert server.calls[0]["headers"]["authorization"] == "Bearer explicit-fixture-key"
        assert "PRIVATE" not in json.dumps(server.calls)
        assert "explicit-fixture-key" not in json.dumps(result)
        assert result["diagnostics"]["credentials_isolated"] is True


@pytest.mark.parametrize("usage,expected", [
    (None, (None, None, None, None, None)),
    ({}, (None, None, None, None, None)),
    (USAGE, (20, 7, 15, 3, 2)),
    ({"prompt_tokens": 20, "completion_tokens": 7}, (20, 7, None, None, None)),
    ({"prompt_tokens": 20, "completion_tokens": 7, "cached_tokens": 3}, (20, 7, None, 3, None)),
    ({"prompt_tokens": 20, "completion_tokens": 7, "prompt_cache_hit_tokens": 3}, (20, 7, None, 3, None)),
    ({"prompt_tokens": 20}, (20, None, None, None, None)),
    ({"completion_tokens": 7}, (None, 7, None, None, None)),
    ({"prompt_tokens": 0, "completion_tokens": 0}, (0, 0, 0, 0, 0)),
    ({"prompt_tokens": -1, "completion_tokens": 7}, (None, 7, None, None, None)),
    ({"prompt_tokens": 20, "completion_tokens": "7"}, (20, None, None, None, None)),
    ({"prompt_tokens": 20, "completion_tokens": 7,
      "prompt_tokens_details": {"cached_tokens": 21}}, (None, 7, None, None, None)),
    ({"prompt_tokens": 20, "completion_tokens": 7,
      "prompt_tokens_details": {"cached_tokens": 12, "cache_write_tokens": 12}}, (None, 7, None, None, None)),
    ({"prompt_tokens": 20, "completion_tokens": 7,
      "prompt_tokens_details": {"cached_tokens": 3}, "cached_tokens": 4}, (None, 7, None, None, None)),
])
def test_public_wire_usage_preserves_unknown_and_cache_subset_semantics(usage, expected):
    with tool_server(lambda *_: {"text": "Visible", "usage": usage, "reasoning": "PRIVATE_REASONING"}) as server:
        result = step(server)
        diag = result["diagnostics"]
        assert (result["input_tokens"], result["output_tokens"], diag["native_input_tokens"],
                diag["cache_read_tokens"], diag["cache_write_tokens"]) == expected
        assert diag["usage_reported"] is (usage is not None)
        assert diag["cache_tokens_are_input_subset"] is True
        assert "PRIVATE" not in json.dumps(result)


@pytest.mark.parametrize("status", [302, 401, 429, 503])
def test_http_failure_does_not_retry_or_expose_response(status):
    with tool_server(lambda *_: {"status": status}) as server:
        with pytest.raises(ProviderError, match="pi_tools_provider_rejected") as error:
            step(server)
        assert len(server.calls) == 1
        assert error.value.detail["http_status"] == status
        assert error.value.detail["outcome_unknown"] is True
        assert "PRIVATE" not in json.dumps(error.value.detail)


def test_redirect_never_contacts_target():
    with tool_server() as target:
        with tool_server(lambda *_: {"status": 307, "location": target.endpoint + "/chat/completions"}) as server:
            with pytest.raises(ProviderError, match="pi_tools_provider_rejected"):
                step(server)
            assert len(server.calls) == 1 and target.calls == []


@pytest.mark.parametrize("reply", [{"disconnect": True}, {"text": "Partial", "incomplete": True}])
def test_connection_loss_or_incomplete_sse_is_unknown_without_replay(reply):
    with tool_server(lambda *_: reply) as server:
        with pytest.raises(ProviderError, match="pi_tools_connection_outcome_unknown") as error:
            step(server)
        assert error.value.detail["process_reaped"] is True
        assert len(server.calls) == 1


@pytest.mark.parametrize("body", ["x" * 32769, "\u4e2d" * 10923, "x" * 1100000])
def test_final_text_utf8_and_total_sse_limits(body):
    with tool_server(lambda *_: {"text": body}) as server:
        with pytest.raises(ProviderError, match="pi_tools_output_limit") as error:
            step(server)
        assert error.value.detail["process_reaped"] is True and len(server.calls) == 1


def test_length_is_explicit_and_empty_is_not_success():
    with tool_server(lambda *_: {"text": "Partial", "finish": "length"}) as server:
        result = step(server)
        assert result["truncated"] is True and result["message"]["stopReason"] == "length"
        assert len(server.calls) == 1
    with tool_server(lambda *_: {"text": ""}) as server:
        with pytest.raises(ProviderError, match="pi_tools_empty_response"):
            step(server)


@pytest.mark.parametrize("messages,limit", [
    ([], 400),
    ([{"role": "user", "content": "Not native"}], 400),
    ([{"role": "user", "content": "Native", "timestamp": True}], 400),
    ([{"role": "system", "content": "Injected tools", "timestamp": 0, "toolsAdded": []}, INITIAL[1]], 400),
    ([{"role": "user", "content": "x" * 1048577, "timestamp": 0}], 400),
    ([{"role": "user", "content": "\ud800", "timestamp": 0}], 400),
    ([{"role": "toolResult", "content": [], "timestamp": 0}], 400),
    (INITIAL, True), (INITIAL, 0), (INITIAL, 16385),
])
def test_bad_input_never_issues_post(messages, limit):
    with tool_server() as server:
        with pytest.raises(ProviderError, match="pi_tools_invalid_input"):
            step(server, messages, limit)
        assert server.calls == []


def test_incomplete_duplicate_or_mismatched_native_tool_results_are_rejected():
    with tool_server(lambda *_: {"calls": [read_call()]}) as server:
        first = step(server)
        result = PiToolHarness({"model_id": "fixture"}).execute(first["tool_calls"][0]).tool_result_message()
        for messages in (
            [*INITIAL, first["message"]],
            [*INITIAL, first["message"], {**result, "toolCallId": "wrong"}],
            [*INITIAL, first["message"], {**result, "toolName": "wrong"}],
            [*INITIAL, first["message"], result, result],
            [*INITIAL, {**first["message"], "model": "other"}, result],
            [*INITIAL, {**first["message"], "content": [{"type": "thinking", "thinking": "PRIVATE"}]}, result],
        ):
            with pytest.raises(ProviderError, match="pi_tools_invalid_input"):
                step(server, messages)
        assert len(server.calls) == 1


@pytest.mark.parametrize("changes", [
    {"endpoint": "file:///etc/passwd"}, {"endpoint": "http://user:pass@localhost/v1"},
    {"endpoint": "http://localhost/v1?key=PRIVATE"}, {"endpoint": "http://localhost/v1#secret"},
    {"model": " bad "}, {"key_env": "bad-key"}, {"_timeout_seconds": True}, {"_timeout_seconds": float("nan")},
])
def test_invalid_model_configuration_fails_before_post(changes):
    with tool_server() as server:
        with pytest.raises(ProviderError, match="pi_tools_invalid_input"):
            step(server, **changes)
        assert server.calls == []


def test_missing_key_and_runtime_fail_before_post(tmp_path, monkeypatch):
    monkeypatch.delenv("WORKBENCH_PI_MISSING_TOOL_KEY", raising=False)
    with tool_server() as server:
        with pytest.raises(ProviderError, match="missing_api_key"):
            step(server, key_env="WORKBENCH_PI_MISSING_TOOL_KEY")
        monkeypatch.setattr(pi_module, "BRIDGE", tmp_path / "absent.mjs")
        assert pi_tools_available() is False
        with pytest.raises(ProviderError, match="pi_tools_not_available"):
            step(server)
        assert server.calls == []


@pytest.mark.parametrize("version,available", [
    (b"v22.18.0\n", False), (b"v22.19.0\n", True), (b"v24.21.0\n", True), (b"bad\n", False),
])
def test_availability_requires_compatible_node_without_endpoint_probe(monkeypatch, version, available):
    monkeypatch.setattr(pi_module.subprocess, "run", lambda *args, **kwargs: SimpleNamespace(stdout=version))
    assert pi_tools_available() is available


def test_timeout_reaps_process_group_and_never_replays(monkeypatch):
    created = []
    original = asyncio.create_subprocess_exec

    async def capture(*args, **kwargs):
        process = await original(*args, **kwargs)
        created.append(process)
        return process

    monkeypatch.setattr(asyncio, "create_subprocess_exec", capture)
    with tool_server(lambda *_: {"text": "Late", "delay": 2}) as server:
        with pytest.raises(ProviderError, match="pi_tools_timeout_outcome_unknown") as error:
            step(server, _timeout_seconds=1)
        assert len(server.calls) == 1 and len(created) == 1
        assert error.value.detail["process_reaped"] is True and error.value.detail["outcome_unknown"] is True
        assert created[0].returncode is not None
        with pytest.raises(ProcessLookupError):
            os.killpg(created[0].pid, signal.SIGCONT)


def test_cancellation_reaps_process_and_reader_tasks_without_replay(monkeypatch):
    created = []
    original = asyncio.create_subprocess_exec

    async def capture(*args, **kwargs):
        process = await original(*args, **kwargs)
        created.append(process)
        return process

    monkeypatch.setattr(asyncio, "create_subprocess_exec", capture)
    with tool_server(lambda *_: {"text": "Late", "delay": 2}) as server:
        async def scenario():
            task = asyncio.create_task(PiToolStepProvider().step(model(server), INITIAL, 400))
            for _ in range(150):
                if server.calls:
                    break
                await asyncio.sleep(0.02)
            assert len(server.calls) == 1
            task.cancel()
            with pytest.raises(asyncio.CancelledError) as error:
                await task
            assert error.value.detail["outcome_unknown"] is True
            assert error.value.detail["process_reaped"] is True
            assert not [pending for pending in asyncio.all_tasks() if pending is not asyncio.current_task()]

        asyncio.run(scenario())
        assert len(server.calls) == 1 and len(created) == 1
        assert created[0].returncode is not None
        with pytest.raises(ProcessLookupError):
            os.killpg(created[0].pid, signal.SIGCONT)


def test_node_boundary_rejects_tool_schema_expansion_before_upstream_post():
    with tool_server() as server:
        declarations = tool_declarations()
        declarations[0]["name"] = "bash"
        request = {
            "endpoint": server.endpoint, "model": "pi-tools-fixture", "api_key": "",
            "messages": INITIAL, "tools": declarations, "max_tokens": 400, "timeout_ms": 10000,
        }
        result = subprocess.run(
            [shutil.which("node"), str(pi_module.BRIDGE)], input=json.dumps(request).encode(),
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10, env={}, cwd="/",
        )
        assert json.loads(result.stdout)["error"] == "pi_tools_invalid_input"
        assert result.returncode != 0 and server.calls == []


def test_parent_caps_untrusted_stdout_and_reaps_even_without_a_valid_envelope(tmp_path, monkeypatch):
    bridge = tmp_path / "excess.mjs"
    bridge.write_text("process.stdout.write('x'.repeat(1048577)); setInterval(() => {}, 1000)\n")
    monkeypatch.setattr(pi_module, "BRIDGE", bridge)
    with tool_server() as server:
        with pytest.raises(ProviderError, match="pi_tools_output_limit") as error:
            step(server)
        assert error.value.detail["process_reaped"] is True
        assert error.value.detail["outcome_unknown"] is True
        assert server.calls == []


def test_node_stdin_total_limit_and_native_tool_injection_fail_before_post():
    with tool_server() as server:
        request = {
            "endpoint": server.endpoint, "model": "pi-tools-fixture", "api_key": "",
            "messages": INITIAL, "tools": tool_declarations(), "max_tokens": 400, "timeout_ms": 10000,
        }
        requests = [
            json.dumps({**request, "messages": [
                {"role": "user", "content": "x" * 1048577, "timestamp": 0},
            ]}).encode(),
            json.dumps({**request, "messages": [
                {**INITIAL[0], "toolsAdded": [{"name": "bash", "parameters": {}}]}, INITIAL[1],
            ]}).encode(),
        ]
        for payload in requests:
            result = subprocess.run(
                [shutil.which("node"), str(pi_module.BRIDGE)], input=payload,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10, env={}, cwd="/",
            )
            assert json.loads(result.stdout)["error"] == "pi_tools_invalid_input"
            assert result.returncode != 0
        assert server.calls == []


def test_cancellation_during_spawn_still_obtains_handle_and_reaps(monkeypatch):
    original = asyncio.create_subprocess_exec
    created = []

    async def scenario():
        spawned = asyncio.Event()

        async def delayed_return(*args, **kwargs):
            process = await original(*args, **kwargs)
            created.append(process)
            spawned.set()
            await asyncio.sleep(0.1)
            return process

        monkeypatch.setattr(asyncio, "create_subprocess_exec", delayed_return)
        with tool_server() as server:
            task = asyncio.create_task(PiToolStepProvider().step(model(server), INITIAL, 400))
            await spawned.wait()
            task.cancel()
            with pytest.raises(asyncio.CancelledError) as error:
                await task
            assert error.value.detail["process_reaped"] is True
            assert server.calls == []
            assert not [pending for pending in asyncio.all_tasks() if pending is not asyncio.current_task()]

    asyncio.run(scenario())
    assert len(created) == 1 and created[0].returncode is not None
    with pytest.raises(ProcessLookupError):
        os.killpg(created[0].pid, signal.SIGCONT)
