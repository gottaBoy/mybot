"""Owned production fixture. Real HTTP/SQLite/tests, deterministic model text."""

import hashlib
import json
import os
from pathlib import Path
import re
import sys

import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from tests.test_workbench import FakeProvider
from workbench.app import create_app
from workbench.config import Settings
from workbench.provider import ProviderError


class WorkProvider(FakeProvider):
    async def complete(self, model, messages, max_tokens):
        if model["model"] == "unknown-fixture":
            self.requests.append((model["model"], messages))
            raise ProviderError("provider_timeout_outcome_unknown")
        if model["model"] == "question-fixture":
            self.requests.append((model["model"], messages))
            return {"text": json.dumps({"type": "question", "question": "Should negative values be rejected?",
                                        "reason": "The selected requirement needs clarification."}),
                    "model": model["model"], "input_tokens": 20, "output_tokens": 10, "truncated": False}
        if model["model"] == "coding-fixture":
            self.requests.append((model["model"], messages))
            return {"text": json.dumps({"summary": "Correct signed addition.", "changes": [{
                "path": "calculator.py", "content": "def add(a,b):\n    return a+b\n",
            }]}), "model": model["model"], "input_tokens": 20, "output_tokens": 30, "truncated": False}
        return await super().complete(model, messages, max_tokens)


def build_app(root):
    if (os.environ.get("MYBOT_BROWSER_FIXTURE") != "1" or root.parent != Path("/tmp") or
            not re.fullmatch(r"mybot-task-work\.[A-Za-z0-9_-]+", root.name) or root.is_symlink() or
            not root.is_dir() or any(root.iterdir()) or root.stat().st_uid != os.getuid()):
        raise ValueError("A fresh owned disposable directory is required")
    dist = Path(__file__).resolve().parents[1] / "frontend/dist"
    digest = hashlib.sha256((dist / "index.html").read_bytes()).hexdigest()
    if digest != os.environ.get("TASK_WORK_BUILD_HASH"):
        raise ValueError("Verified production build required")
    root.chmod(0o700)
    workspace = root / "workspace"
    workspace.mkdir(mode=0o700)
    files = {
        "README.md": "Owned Task work fixture.\n",
        "calculator.py": "def add(a,b):\n    return a-b\n",
        "test_calculator.py": "import unittest\nfrom calculator import add\n"
        "class Addition(unittest.TestCase):\n"
        "    def test_positive(self): self.assertEqual(add(2,3),5)\n"
        "    def test_negative(self): self.assertEqual(add(-2,3),1)\n",
    }
    for name, body in files.items():
        (workspace / name).write_text(body)
    provider = WorkProvider()
    app = create_app(Settings(root / "data", workspace, access_token="adr0052-owned-fixture",
                              poll_interval=0.01), provider)
    app.router.routes = [route for route in app.router.routes if getattr(route, "path", None) not in {"/", "/assets"}]
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="task-work-assets")

    @app.get("/")
    def frontend():
        return FileResponse(dist / "index.html")

    @app.get("/fixture/facts")
    def facts():
        return {"provider_requests": len(provider.requests), "build_hash": digest,
                "original_files_unchanged": all((workspace / name).read_text() == body for name, body in files.items())}

    return app


if __name__ == "__main__":
    uvicorn.run(build_app(Path(sys.argv[1])), host="127.0.0.1", port=4199, log_level="warning")
