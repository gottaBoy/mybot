"""Disposable C01 execution-contract fixture.

The provider in this module is deliberately a model fixture.  The FastAPI
application, SQLite store, worker loop, coding test runner and HTTP boundary
remain real; no external model endpoint is contacted.
"""

from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings


HEADERS = {"X-Workbench-Request": "1"}


class ExecutionContractProvider:
    """Deterministic text/native responses for the four supported modes."""

    def __init__(self, delay: float = 0.01):
        self.delay = delay
        self.complete_requests: list[tuple[dict, list[dict], int]] = []
        self.step_requests: list[tuple[dict, list[dict], int]] = []
        # Engine.pi_tools reads a separate native adapter from this attribute.
        self.pi_tools = self

    async def complete(self, model: dict, messages: list[dict], max_tokens: int) -> dict:
        self.complete_requests.append((dict(model), json.loads(json.dumps(messages)), max_tokens))
        await asyncio.sleep(self.delay)
        prompt = str(messages[-1].get("content", ""))
        if "仅返回 JSON" in prompt and '"tasks"' in prompt:
            text = json.dumps({
                "tasks": [
                    {"title": "检查边界", "objective": "核对执行端口与能力边界"},
                    {"title": "记录证据", "objective": "记录可重复的协议和控制证据"},
                ],
            }, ensure_ascii=False)
        elif '"writable"' in prompt and '"previous_test"' in prompt:
            try:
                request = json.loads(prompt)
            except (TypeError, json.JSONDecodeError):
                request = {}
            text = json.dumps({
                "summary": "修复夹具实现并运行隔离测试",
                "changes": [{
                    "path": "calculator.py",
                    "content": "def add(a, b):\n    return a + b\n",
                }],
            })
        elif "response_schema" in prompt:
            text = json.dumps({
                "summary": "执行合同夹具建议",
                "definition": {
                    "items": [
                        {
                            "key": "verify",
                            "title": "验证执行合同",
                            "goal": "核对四种执行模式的能力和控制投影",
                            "acceptance": "四种模式均有可核查的执行合同",
                            "files": ["README.md"],
                            "depends_on": [],
                        },
                        {
                            "key": "review",
                            "title": "审查验证证据",
                            "goal": "确认投影与实际运行状态保持一致",
                            "acceptance": "执行记录可由人工复核",
                            "files": ["README.md"],
                            "depends_on": ["verify"],
                        },
                    ],
                },
            }, ensure_ascii=False)
        else:
            text = "Execution contract fixture report. No paid model was called."
        return {
            "text": text,
            "model": model["model"],
            "input_tokens": 12,
            "output_tokens": 9,
            "truncated": False,
        }

    async def step(self, model: dict, messages: list[dict], max_tokens: int) -> dict:
        self.step_requests.append((dict(model), json.loads(json.dumps(messages)), max_tokens))
        await asyncio.sleep(self.delay)
        return {
            "message": {
                "role": "assistant",
                "content": [{"type": "text", "text": "Pi execution contract fixture report."}],
                "model": model["model"],
                "stopReason": "stop",
                "timestamp": 0,
            },
            "text": "Pi execution contract fixture report.",
            "tool_calls": [],
            "input_tokens": 11,
            "output_tokens": 8,
            "truncated": False,
            "model": model["model"],
            "diagnostics": {"fixture": True},
        }


@dataclass
class ExecutionContractCase:
    client: TestClient
    app: Any
    provider: ExecutionContractProvider
    settings: Settings
    workspace: Path
    project: dict
    model: dict
    task: dict


def post(client: TestClient, path: str, body: dict):
    return client.post(path, json=body, headers=HEADERS)


def wait_status(client: TestClient, run_id: str, statuses: set[str], timeout: float = 10):
    deadline = time.monotonic() + timeout
    value = None
    while time.monotonic() < deadline:
        value = client.get(f"/api/runs/{run_id}").json()
        if value.get("run", {}).get("status") in statuses:
            return value
        time.sleep(0.01)
    raise AssertionError(f"run {run_id} did not settle: {value}")


def seed_case(
    client: TestClient,
    *,
    model_kind: str = "chat_completions",
    model_name: str = "C01 text fixture",
    model_value: str = "c01-text-fixture",
    task_title: str = "Execution contract",
    task_goal: str = "Verify execution ports and capability admission",
    files: list[str] | None = None,
):
    project = post(client, "/api/projects", {
        "name": "C01 fixture project",
        "goal": "Execution contract verification",
        "directory": ".",
        "notes": "Owned disposable fixture; no production data.",
    }).json()
    model = post(client, "/api/models", {
        "name": model_name,
        "kind": model_kind,
        "endpoint": "http://127.0.0.1:9999/v1" if model_kind != "codex_cli" else "codex://local",
        "model": model_value,
    }).json()
    task = post(client, "/api/tasks", {
        "project_id": project["id"],
        "title": task_title,
        "goal": task_goal,
        "acceptance": "The fixture reports exact mode, provider and control facts.",
        "files": files if files is not None else ["README.md", "calculator.py", "test_calculator.py"],
    }).json()
    return project, model, task


def research_run_body(model: dict, context_hash: str, request_id: str = "c01-research-run"):
    return {
        "coordinator_model": model["id"],
        "researcher_model": model["id"],
        "reviewer_model": model["id"],
        "consent": True,
        "request_id": request_id,
        "context_hash": context_hash,
        "max_calls": 4,
        "parallel": 1,
        "minutes": 2,
        "max_output_tokens": 1200,
    }


def make_case(tmp_path, *, model_kind: str = "chat_completions", files: list[str] | None = None):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "README.md").write_text(
        "# C01 fixture\nExplicitly selected source; no paid model.\n",
        encoding="utf-8",
    )
    (workspace / "calculator.py").write_text(
        "def add(a, b):\n    return a - b\n",
        encoding="utf-8",
    )
    (workspace / "test_calculator.py").write_text(
        "import unittest\n"
        "from calculator import add\n"
        "class Addition(unittest.TestCase):\n"
        "    def test_add(self): self.assertEqual(add(2, 3), 5)\n",
        encoding="utf-8",
    )
    settings = Settings(tmp_path / "data", workspace, poll_interval=0.01)
    provider = ExecutionContractProvider()
    app = create_app(settings, provider)
    client = TestClient(app)
    client.__enter__()
    project, model, task = seed_case(client, model_kind=model_kind, files=files)
    return ExecutionContractCase(client, app, provider, settings, workspace, project, model, task)


def close_case(case: ExecutionContractCase):
    case.client.__exit__(None, None, None)
