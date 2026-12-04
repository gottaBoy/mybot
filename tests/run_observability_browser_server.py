"""Owned deterministic HTTP/SQLite fixture for the Run usage read surface."""

import hashlib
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


class ObservationProvider(FakeProvider):
    async def complete(self, model, messages, max_tokens):
        value = await super().complete(model, messages, max_tokens)
        index = len(self.requests) - 1
        value.update(input_tokens=[100, 0, None][index], output_tokens=[20, 0, 5][index])
        if index == 0:
            value["diagnostics"] = {
                "native_input_tokens": 20, "cache_read_tokens": 70, "cache_write_tokens": 10,
                "cache_tokens_are_input_subset": True,
            }
        return value


def build_app(root):
    if (
        os.environ.get("MYBOT_BROWSER_FIXTURE") != "1" or root.parent != Path("/tmp")
        or re.fullmatch(r"mybot-run-observation\.[A-Za-z0-9_-]+", root.name) is None
        or root.is_symlink() or not root.is_dir() or any(root.iterdir())
        or root.stat().st_uid != os.getuid()
    ):
        raise ValueError("A fresh owned disposable fixture is required")
    dist = Path(__file__).resolve().parents[1] / "frontend/dist"
    digest = hashlib.sha256((dist / "index.html").read_bytes()).hexdigest()
    if digest != os.environ.get("OBSERVATION_BUILD_HASH"):
        raise ValueError("Verified production build required")
    root.chmod(0o700)
    workspace = root / "workspace"
    workspace.mkdir(mode=0o700)
    (workspace / "README.md").write_text("Owned deterministic usage fixture.\n")
    provider = ObservationProvider()
    app = create_app(Settings(
        root / "data", workspace, access_token="adr0051-owned-fixture", poll_interval=0.01,
    ), provider)
    app.router.routes = [route for route in app.router.routes if getattr(route, "path", None) not in {"/", "/assets"}]
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="observation-assets")

    @app.get("/")
    def frontend():
        return FileResponse(dist / "index.html")

    @app.get("/fixture/facts")
    def facts():
        return {"provider_requests": len(provider.requests), "build_hash": digest}

    return app


if __name__ == "__main__":
    uvicorn.run(build_app(Path(sys.argv[1])), host="127.0.0.1", port=4199, log_level="warning")
