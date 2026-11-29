"""Disposable real-SDK Pi tools fixture, never used by the product server."""

from contextlib import closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys

import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from test_pi_tool_provider import tool_server
from workbench.app import create_app
from workbench.config import Settings
from workbench.pi_tool_provider import PiToolStepProvider, pi_tools_available
from workbench.provider import ProviderError


TOKEN = "astryx-browser-fixture"
MODEL = "mybot-pi-tools"
TIMEOUT_MODEL = "mybot-pi-tools-timeout"
UNKNOWN_MODEL = "mybot-pi-tools-unknown"
SOURCE_FILE = "src/selected.py"
SOURCE = "# PI_BROWSER_SELECTED_SENTINEL\nselected_answer = 42\n"
README = "# Pi tools acceptance\nExplicit selected files; no implicit file selection.\n"
REPORT = (
    "Pi tool research report\n\n"
    "The explicitly selected source defines selected_answer as 42. "
    "The frozen read and literal search agree. No tests were executed.\n\n"
    "Remaining validation requires human review."
)
TABLES = ("projects", "tasks", "models", "runs", "calls", "artifacts", "events", "pi_tool_jobs")


def digest(value):
    return hashlib.sha256(value).hexdigest()


def validate_root(root, port, token):
    if (
        root.parent != Path("/tmp")
        or not re.fullmatch(r"mybot-astryx-workbench\.[A-Za-z0-9_-]+", root.name)
        or root.is_symlink() or root.resolve() != root
        or not secrets.compare_digest(token, TOKEN)
        or not 1024 <= port <= 65535 or port in {4180, 5173}
    ):
        raise ValueError("Only a fresh disposable loopback fixture and fixed token are admitted")
    if root.exists():
        if not root.is_dir() or root.stat().st_uid != os.getuid() or any(root.iterdir()):
            raise ValueError("The Pi tools fixture root must be newly empty")


def reply(body, _index):
    """Only the owned mock sees source/tool arguments; public status uses digests."""
    model = body.get("model")
    if model == TIMEOUT_MODEL:
        return {"delay": 14, "text": "Late fixture text after the ten-second deadline"}
    if model == UNKNOWN_MODEL:
        return {"disconnect": True}
    if model != MODEL:
        return {"status": 400}
    messages = body.get("messages", [])
    tools = [message for message in messages if message.get("role") == "tool"]
    if not tools:
        return {"text": "Intermediate analysis is not a report.", "calls": [
            {"id": "fixture-read", "name": "read_selected_file", "arguments": {"path": SOURCE_FILE}},
            {"id": "fixture-search", "name": "search_selected_text",
             "arguments": {"query": "selected_answer", "max_matches": 3}},
        ]}
    if (
        len(tools) != 2
        or tools[0].get("tool_call_id") != "fixture-read"
        or "PI_BROWSER_SELECTED_SENTINEL" not in tools[0].get("content", "")
        or tools[1].get("tool_call_id") != "fixture-search"
        or '"count":1' not in tools[1].get("content", "")
    ):
        return {"status": 400}
    return {"text": REPORT}


class FixtureTextProvider:
    async def complete(self, *_args, **_kwargs):
        raise ProviderError("pi_tools_browser_text_execution_denied")


class FixtureStepProvider:
    def __init__(self, endpoint):
        self.endpoint = endpoint
        self.native = PiToolStepProvider()

    async def step(self, model, messages, max_tokens):
        if (
            model.get("kind") != "pi_sdk" or model.get("endpoint") != self.endpoint
            or model.get("model") not in {MODEL, TIMEOUT_MODEL, UNKNOWN_MODEL}
            or model.get("key_env", "")
        ):
            raise ProviderError("pi_tools_browser_destination_denied")
        return await self.native.step(model, messages, max_tokens)


@contextmanager
def make_fixture(root, port, token, production=False):
    validate_root(root, port, token)
    if not pi_tools_available():
        raise RuntimeError("The actual pinned Pi step runtime is required; no fallback")
    root.mkdir(mode=0o700, exist_ok=True)
    root.chmod(0o700)
    workspace = root / "workspace"
    (workspace / "src").mkdir(parents=True, mode=0o700)
    for path, content in {SOURCE_FILE: SOURCE, "README.md": README}.items():
        source = workspace / path
        source.write_text(content, encoding="utf-8")
        source.chmod(0o400)
    initial = {
        path: digest((workspace / path).read_bytes()) for path in (SOURCE_FILE, "README.md")
    }
    with tool_server(reply) as mock:
        app = create_app(
            Settings(root / "data", workspace, poll_interval=0.01, access_token=TOKEN),
            FixtureTextProvider(),
        )
        app.state.engine.pi_tools.provider = FixtureStepProvider(mock.endpoint)
        if production:
            dist = Path(__file__).resolve().parents[1] / "frontend/dist"
            if not (dist / "index.html").is_file():
                raise RuntimeError("Build the frontend before requesting a production fixture")
            app.router.routes = [
                route for route in app.router.routes if getattr(route, "path", None) not in {"/", "/assets"}
            ]
            app.mount("/assets", StaticFiles(directory=dist / "assets"), name="fixture-built-assets")

            @app.get("/")
            def built_frontend():
                return FileResponse(dist / "index.html")

        @app.get("/fixture/pi-tools-status")
        def fixture_status():
            requests = []
            for item in list(mock.calls):
                body = item["body"]
                messages = body.get("messages", [])
                tool_results = [message for message in messages if message.get("role") == "tool"]
                requests.append({
                    "model": body.get("model"), "path": item["path"],
                    "max_tokens": body.get("max_tokens"), "stream": body.get("stream"),
                    "message_roles": [message.get("role") for message in messages],
                    "tool_names": [tool.get("function", {}).get("name") for tool in body.get("tools", [])],
                    "tool_result_count": len(tool_results),
                    "tool_result_ids": [message.get("tool_call_id") for message in tool_results],
                    "selected_body_in_results": any(
                        "PI_BROWSER_SELECTED_SENTINEL" in message.get("content", "")
                        for message in tool_results
                    ),
                    "selected_body_in_initial_messages": any(
                        "PI_BROWSER_SELECTED_SENTINEL" in message.get("content", "")
                        for message in messages if message.get("role") in {"user", "system"}
                    ),
                    "messages_sha256": digest(json.dumps(
                        messages, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                    ).encode("utf-8")),
                    "authorization_present": "authorization" in item["headers"],
                })
            with closing(sqlite3.connect(
                app.state.store.path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10,
            )) as db:
                db.execute("PRAGMA query_only=ON")
                db.execute("BEGIN")
                counts = {table: db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0] for table in TABLES}
            return {
                "fixture": True,
                "frontend_build": "production" if production else "development",
                "runtime": "Actual pinned Pi SDK; owned localhost SSE model fixture",
                "endpoint": mock.endpoint, "calls": len(requests), "requests": requests, "counts": counts,
                "initial_hashes": initial,
                "current_hashes": {path: digest((workspace / path).read_bytes()) for path in initial},
                "fixture_writes": [],
            }

        yield app


def main(arguments):
    if len(arguments) != 3:
        raise ValueError("Usage: pi_tools_browser_server.py FRESH_TMP_ROOT PORT astryx-browser-fixture")
    root, port, token = Path(arguments[0]), int(arguments[1]), arguments[2]
    with make_fixture(root, port, token, production=os.environ.get("PI_TOOLS_BROWSER_PRODUCTION") == "1") as app:
        uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main(sys.argv[1:])
