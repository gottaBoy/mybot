"""Owned production-browser fixture, deterministic models and real fixed tests."""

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


class ReportProvider:
    def __init__(self):
        self.requests, self.coding_inputs = [], []

    async def complete(self, model, messages, max_tokens):
        self.requests.append(messages)
        try:
            value = json.loads(messages[-1]["content"])
        except ValueError:
            value = {}
        if "round" in value:
            self.coding_inputs.append(value)
            text = json.dumps({"summary": "Apply the adopted signed-addition findings.", "changes": [{
                "path": "calculator.py",
                "content": "def add(a,b):\n    return a*b\n" if value["round"] == 1 else "def add(a,b):\n    return a+b\n",
            }]})
        else:
            text = ("ADOPTED_FINDINGS: add both signed inputs; preserve the existing tests."
                    if "Worker title: Adopted signed-addition findings" in messages[-1]["content"]
                    else "UNSELECTED_FINDINGS: this separate report must not enter coding input.")
        return {"text": text, "model": model["model"], "input_tokens": 20, "output_tokens": 30, "truncated": False}


def build_app(root):
    if (os.environ.get("MYBOT_BROWSER_FIXTURE") != "1" or root.parent != Path("/tmp") or
            not re.fullmatch(r"mybot-coding-reports\.[A-Za-z0-9_-]+", root.name) or root.is_symlink() or
            not root.is_dir() or any(root.iterdir()) or root.stat().st_uid != os.getuid()):
        raise ValueError("A fresh owned disposable directory is required")
    dist = Path(__file__).resolve().parents[1] / "frontend/dist"
    digest = hashlib.sha256((dist / "index.html").read_bytes()).hexdigest()
    if digest != os.environ.get("CODING_REPORTS_BUILD_HASH"):
        raise ValueError("Verified production build required")
    root.chmod(0o700)
    workspace = root / "workspace"
    workspace.mkdir(mode=0o700)
    files = {
        "calculator.py": "def add(a,b):\n    return a-b\n",
        "test_calculator.py": "import unittest\nfrom calculator import add\n"
        "class Addition(unittest.TestCase):\n"
        "    def test_positive(self): self.assertEqual(add(2,3),5)\n"
        "    def test_negative(self): self.assertEqual(add(-2,3),1)\n",
    }
    for name, body in files.items():
        (workspace / name).write_text(body)
    provider = ReportProvider()
    app = create_app(Settings(root / "data", workspace, access_token="adr0053-owned-fixture",
                              poll_interval=0.01), provider)
    app.router.routes = [route for route in app.router.routes if getattr(route, "path", None) not in {"/", "/assets"}]
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="coding-reports-assets")

    @app.get("/")
    def frontend():
        return FileResponse(dist / "index.html")

    @app.get("/fixture/facts")
    def facts():
        return {"provider_requests": len(provider.requests), "coding_inputs": provider.coding_inputs,
                "build_hash": digest, "original_files_unchanged":
                    all((workspace / name).read_text() == body for name, body in files.items())}

    return app


if __name__ == "__main__":
    uvicorn.run(build_app(Path(sys.argv[1])), host="127.0.0.1", port=4199, log_level="warning")
