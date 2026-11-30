"""Run from the project root using the backend's Python environment."""

import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def check_backend(base):
    def request(path, method="GET", data=None, client=None):
        headers = {}
        if data is not None:
            headers["Content-Type"] = "application/json"
        if client is not None:
            headers["X-SpeakSpark-Client"] = client
        body = None if data is None else json.dumps(data).encode()
        try:
            with urlopen(Request(base + path, body, headers, method=method), timeout=3) as response:
                content = response.read()
                if response.headers.get_content_type() == "application/json":
                    content = json.loads(content)
                return response.status, content
        except HTTPError as error:
            with error:
                return error.code, json.load(error)

    for attempt in range(60):
        try:
            assert request("/api/health") == (200, {"ok": True, "database": "sqlite"})
            break
        except URLError:
            if attempt == 59:
                raise
            time.sleep(0.1)

    status, page = request("/")
    assert status == 200 and b"SpeakSpark" in page
    for asset in ("/style.css", "/analysis.js", "/app.js"):
        assert request(asset)[0] == 200
    assert request("/server.js")[0] == 404
    assert request("/api/progress")[0] == 401
    client = secrets.token_hex(32)
    state = {"version": 1, "spun": False, "recent": [], "sessions": [], "goals": {}, "settings": {}}
    assert request("/api/progress", "PUT", {"revision": 1, "state": state}, client)[0] == 409
    snapshot = {"revision": 0, "state": state}
    assert request("/api/progress", "PUT", snapshot, client) == (200, {"revision": 1})
    assert request("/api/progress", "PUT", snapshot, client)[0] == 409
    assert request("/api/progress", client=client) == (200, {"revision": 1, "state": state})
    assert request("/api/progress", client=secrets.token_hex(32)) == (200, {"revision": 0, "state": None})
    sample = {"text": "I practice speaking English with friends every week.",
              "seconds": 5, "allowed": 60, "pauses": 0, "confidence": 0.99}
    status, feedback = request("/api/analysis", "POST", sample)
    assert status == 200 and feedback["rate"] == 96
    assert feedback["scored"][3] is None and feedback["cefr"] == "Not assessed"
    assert request("/api/analysis", "POST", dict(sample, seconds=0))[0] == 422
    assert request("/api/analysis", "POST", dict(sample, text="x" * 300_000))[0] == 413


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        environment = dict(os.environ, SPEAKSPARK_DB=str(Path(directory) / "smoke.sqlite"))
        server = subprocess.Popen(
            [sys.executable, "-B", "-m", "uvicorn", "backend.main:app",
             "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"],
            env=environment,
        )
        try:
            check_backend(f"http://127.0.0.1:{port}")
        finally:
            server.terminate()
            server.wait(timeout=10)
    print("FastAPI smoke test passed.")
