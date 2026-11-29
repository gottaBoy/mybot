import asyncio
from pathlib import Path
import tempfile

from fastapi.testclient import TestClient
import pytest

from pi_tools_browser_server import (
    MODEL, SOURCE, SOURCE_FILE, TOKEN, FixtureStepProvider, make_fixture, reply, validate_root,
)
from workbench.provider import ProviderError


@pytest.mark.parametrize("port,token", [
    (4180, TOKEN), (5173, TOKEN), (80, TOKEN), (4198, "wrong"),
])
def test_pi_tools_fixture_refuses_main_ports_or_incorrect_token_before_writes(port, token):
    with tempfile.TemporaryDirectory(prefix="mybot-astryx-workbench.", dir="/tmp") as directory:
        root = Path(directory)
        with pytest.raises(ValueError):
            validate_root(root, port, token)
        assert list(root.iterdir()) == []


def test_pi_tools_fixture_status_is_read_only_and_starts_without_product_work():
    with tempfile.TemporaryDirectory(prefix="mybot-astryx-workbench.", dir="/tmp") as directory:
        root = Path(directory)
        with make_fixture(root, 4198, TOKEN) as app, TestClient(app) as client:
            before = client.get("/fixture/pi-tools-status").json()
            assert before == client.get("/fixture/pi-tools-status").json()
            assert before["calls"] == 0 and set(before["counts"].values()) == {0}
            assert before["initial_hashes"] == before["current_hashes"]
            assert client.get("/api/bootstrap").status_code == 401
            assert client.post("/fixture/pi-tools-status").status_code == 405
            source = root / "workspace" / SOURCE_FILE
            assert source.read_text() == SOURCE and not source.stat().st_mode & 0o222
        with pytest.raises(ValueError, match="newly empty"):
            validate_root(root, 4198, TOKEN)


def test_pi_tools_fixture_denies_external_steps_and_requires_both_native_results():
    provider = FixtureStepProvider("http://127.0.0.1:9999/explicit/v1")
    with pytest.raises(ProviderError, match="destination_denied"):
        asyncio.run(provider.step({
            "kind": "pi_sdk", "endpoint": "https://external.invalid/v1",
            "model": MODEL, "key_env": "",
        }, [], 1800))
    first = reply({"model": MODEL, "messages": [{"role": "user", "content": "{}"}]}, 0)
    assert [call["name"] for call in first["calls"]] == [
        "read_selected_file", "search_selected_text",
    ]
    assert reply({"model": MODEL, "messages": [
        {"role": "tool", "tool_call_id": "fixture-read", "content": SOURCE},
    ]}, 1) == {"status": 400}
