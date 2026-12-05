"""Independent read-only access check for the report handoff catalog."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from workbench.app import create_app
from workbench.config import Settings
from workbench.devices import DEVICE_COOKIE


class NeverProvider:
    async def complete(self, *args):
        raise AssertionError("Catalog access cannot call a model")


def main():
    with TemporaryDirectory(prefix="mybot-report-access-") as temporary:
        root = Path(temporary)
        workspace = root / "workspace"
        workspace.mkdir()
        app = create_app(Settings(root / "data", workspace, access_token="owned-catalog-check-" + "x" * 32), NeverProvider())
        with TestClient(app) as client:
            route = "/api/tasks/unavailable/coding/reports"
            assert client.get(route).status_code == 401
            headers = {"X-Workbench-Request": "1"}
            assert client.post("/api/auth", json={"token": "owned-catalog-check-" + "x" * 32}, headers=headers).status_code == 200
            project = client.post("/api/projects", json={"name": "Owned catalog check", "directory": "."}, headers=headers).json()
            task = client.post("/api/tasks", json={
                "project_id": project["id"], "title": "Catalog access", "goal": "Observe reports without execution",
            }, headers=headers).json()
            route = f"/api/tasks/{task['id']}/coding/reports"
            with app.state.store.transaction() as db:
                before = {name: db.execute(f"SELECT count(*) FROM {name}").fetchone()[0]
                          for name in ("runs", "agents", "calls", "artifacts", "events", "coding_jobs")}
            with patch("workbench.coding.snapshot_files", side_effect=AssertionError("GET must not read files")), patch.object(
                app.state.engine.coding.runner, "probe", side_effect=AssertionError("GET must not probe tests"),
            ):
                response = client.get(route)
                assert response.status_code == 200, response.text
                assert response.json()["total"] == 0 and response.json()["items"] == []
                assert client.get(route, headers={"sec-fetch-site": "cross-site"}).status_code == 403
                client.cookies.set(DEVICE_COOKIE, "invalid-device-does-not-inherit-owner")
                assert client.get(route).status_code == 403
            with app.state.store.transaction() as db:
                after = {name: db.execute(f"SELECT count(*) FROM {name}").fetchone()[0] for name in before}
            assert before == after
        print(json.dumps({"access_checks": 4, "read_only_records": True, "model_or_test_requests": 0}))


if __name__ == "__main__":
    main()
