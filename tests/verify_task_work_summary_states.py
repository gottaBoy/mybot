"""Additional deterministic P1 state checks, independently runnable without pytest."""

from pathlib import Path
import tempfile

from fastapi.testclient import TestClient

from test_workbench import fixture, post, seed, run_body, wait_status
from test_task_plans import plan_case, create
from test_task_plan_revisions import revision_body, revise
from test_coding import coding_case, prepared, execute


def summary(client, task):
    result = client.get(f"/api/tasks/{task['id']}/work-summary")
    assert result.status_code == 200, result.text
    return result.json()


def verify():
    checks = []
    with tempfile.TemporaryDirectory(prefix="mybot-work-summary-states.") as directory:
        root = Path(directory)
        plan_root = root / "plan"
        plan_root.mkdir()
        app_fixture = fixture.__wrapped__(plan_root)
        generator = plan_case.__wrapped__(app_fixture)
        case = next(generator)
        try:
            client, app, provider, _, _, model, parent, _ = case
            receipt = create(case)
            children = receipt["result"]["plan"]["items"]
            first, second = [item["task"] for item in children]
            first_summary, second_summary, parent_summary = (
                summary(client, first), summary(client, second), summary(client, parent),
            )
            assert first_summary["progress"] == "not_started"
            assert second_summary["progress"] == "prerequisite"
            assert second_summary["recommended_action"]["kind"] == "plan"
            assert len(parent_summary["children"]) == 2 and parent_summary["children"][1]["ready"] is False
            checks.append("Actual published plan retains ready and blocked children with exact prerequisite navigation")
            body = revision_body(case)
            body["items"][0]["acceptance"] = "New explicit source requirement"
            revise(case, body)
            retired = summary(client, first)
            assert retired["progress"] == "retired" and retired["recommended_action"]["kind"] == "plan"
            checks.append("A real immutable plan revision marks the old Task retired instead of offering new execution")
            assert not provider.requests
        finally:
            generator.close()
        research_root = root / "research"
        research_root.mkdir()
        app, provider, _ = fixture.__wrapped__(research_root)
        client = TestClient(app)
        try:
            _, model, task = seed(client)
            run = post(client, f"/api/tasks/{task['id']}/runs", run_body(model)).json()
            assert summary(client, task)["progress"] == "active"
            app.state.store.finish_run(run["id"], "paused")
            assert summary(client, task)["progress"] == "paused"
            app.state.store.finish_run(run["id"], "failed", "known_fixture_failure")
            assert summary(client, task)["progress"] == "failed"
            checks.append("Actual recorded queued, paused and known failed states remain separate and perform zero model requests")
            assert not provider.requests
        finally:
            client.close()
        code_root = root / "coding"
        code_root.mkdir()
        generator = coding_case.__wrapped__(code_root)
        case = next(generator)
        try:
            client, app, provider, workspace, _, task, config = case
            before = {path.name: path.read_bytes() for path in workspace.iterdir()}
            config["max_rounds"] = 1
            job = prepared(case)
            run_id = execute(case, job).json()["run_id"]
            detail = wait_status(client, run_id, {"succeeded", "failed"})
            assert detail["run"]["status"] == "failed"
            value = summary(client, task)
            assert value["progress"] == "coding_failed"
            assert value["recommended_action"] == {"kind": "review", "run_id": run_id, "target": None}
            assert len(provider.requests) == 1
            assert {path.name: path.read_bytes() for path in workspace.iterdir()} == before
            checks.append("Actual confined final test failure offers exact retained results and never claims a passed delivery")
        finally:
            generator.close()
    return {"checks": checks, "passed": len(checks), "external_provider_requests": 0}


if __name__ == "__main__":
    import json
    print(json.dumps(verify(), ensure_ascii=True))
