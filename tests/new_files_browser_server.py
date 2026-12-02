"""Owned production-build fixture for explicit isolated module creation."""

import hashlib
import json
import os
from pathlib import Path
import re
import sys

import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from workbench.app import create_app
from workbench.config import Settings


TOKEN = "adr0045-owned-fixture"
PORT = 4198
TESTS = (
    "import unittest\n"
    "class Addition(unittest.TestCase):\n"
    "    def test_positive(self):\n"
    "        from helpers.addition import add\n"
    "        self.assertEqual(add(2,3),5)\n"
    "    def test_negative(self):\n"
    "        from helpers.addition import add\n"
    "        self.assertEqual(add(-2,3),1)\n"
)


class CreationProvider:
    def __init__(self):
        self.requests = []

    async def complete(self, model, messages, max_tokens):
        value = json.loads(messages[-1]["content"])
        self.requests.append(value)
        continuing = "source_checkpoint" in value
        content = (
            "def add(a,b):\n    # Continue signed addition.\n    return a+b\n" if continuing
            else "def add(a,b):\n    return a+b\n" if value["round"] > 1
            else "def add(a,b):\n    return a*b\n"
        )
        return {
            "text": json.dumps({"summary": "Create the explicit addition module.", "changes": [
                {"path": "helpers/addition.py", "content": content},
            ]}),
            "model": model["model"], "input_tokens": 20, "output_tokens": 30, "truncated": False,
        }


def build_app(root):
    if (
        os.environ.get("MYBOT_BROWSER_FIXTURE") != "1" or root.parent != Path("/tmp")
        or re.fullmatch(r"mybot-new-files\.[A-Za-z0-9_-]+", root.name) is None
        or root.is_symlink() or not root.is_dir() or any(root.iterdir())
        or root.stat().st_uid != os.getuid()
    ):
        raise ValueError("Only a fresh owned temporary browser fixture is allowed")
    dist = Path(__file__).resolve().parents[1] / "frontend/dist"
    digest = hashlib.sha256((dist / "index.html").read_bytes()).hexdigest()
    if digest != os.environ.get("NEW_FILES_BUILD_HASH"):
        raise ValueError("A verified production build is required")
    root.chmod(0o700)
    workspace = root / "workspace"
    workspace.mkdir(mode=0o700)
    (workspace / "test_addition.py").write_text(TESTS)
    (root / ".adr0045-owned").write_text(TOKEN)
    provider = CreationProvider()
    app = create_app(Settings(root / "data", workspace, access_token=TOKEN, poll_interval=0.01), provider)
    app.router.routes = [route for route in app.router.routes if getattr(route, "path", None) not in {"/", "/assets"}]
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="new-files-assets")

    @app.get("/")
    def frontend():
        return FileResponse(dist / "index.html")

    @app.get("/fixture/facts")
    def facts():
        return {
            "calls": len(provider.requests),
            "original_tests_unchanged": (workspace / "test_addition.py").read_text() == TESTS,
            "new_path_absent": not (workspace / "helpers").exists(),
            "build_hash": digest,
        }
    return app


if __name__ == "__main__":
    uvicorn.run(build_app(Path(sys.argv[1])), host="127.0.0.1", port=PORT, log_level="warning")
