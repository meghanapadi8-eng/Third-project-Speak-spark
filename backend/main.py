"""Local FastAPI entry point for the existing SpeakSpark website."""

from contextlib import closing
from datetime import datetime
import json
import logging
import math
import os
from pathlib import Path
import re
import sqlite3
import subprocess

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from starlette.concurrency import run_in_threadpool


ROOT = Path(__file__).resolve().parent.parent
DATABASE = Path(os.getenv("SPEAKSPARK_DB", str(ROOT / "data" / "speakspark.sqlite")))
LOGGER = logging.getLogger(__name__)
app = FastAPI(title="SpeakSpark", version="1.0")


def database(operation):
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    try:
        with closing(sqlite3.connect(DATABASE, timeout=5)) as connection, connection:
            connection.execute("""
                CREATE TABLE IF NOT EXISTS progress (
                    client TEXT PRIMARY KEY,
                    revision INTEGER NOT NULL,
                    document TEXT NOT NULL CHECK(json_valid(document)),
                    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            """)
            return operation(connection)
    except sqlite3.Error as error:
        LOGGER.exception("SpeakSpark database operation failed")
        raise HTTPException(503, "Progress storage is temporarily unavailable.") from error


class AnalysisInput(BaseModel):
    model_config = ConfigDict(strict=True, allow_inf_nan=False)
    text: str = Field(max_length=50_000)
    seconds: float = Field(gt=0)
    allowed: float = Field(gt=0)
    pauses: int = Field(ge=0)
    confidence: float | None = Field(default=None, ge=0, le=1)
    topic: dict | None = None

    @field_validator("text")
    @classmethod
    def validate_text(cls, value):
        if len(re.findall(r"[a-z]+(?:['’][a-z]+)?", value, re.I)) < 5:
            raise ValueError("Minimum of five words required.")
        return value

    @field_validator("topic")
    @classmethod
    def validate_topic(cls, value):
        if value is None:
            return value
        vocabulary = value.get("vocabulary")
        if (
            not isinstance(value.get("title"), str)
            or not isinstance(value.get("focus"), str)
            or not isinstance(vocabulary, list)
            or len(vocabulary) > 12
            or any(not isinstance(pair, list) or not pair or not isinstance(pair[0], str)
                   for pair in vocabulary)
        ):
            raise ValueError("Invalid topic.")
        return value


def valid_session(session):
    if not isinstance(session, dict) or not isinstance(session.get("feedback"), dict):
        return False
    feedback = session["feedback"]
    try:
        datetime.fromisoformat(session["date"].replace("Z", "+00:00"))
        band = feedback["band"]
        seconds = feedback["seconds"]
        return (
            isinstance(session["id"], str)
            and isinstance(session["topic"], str)
            and session["mode"] in ("voice", "video")
            and type(band) in (int, float) and 0 <= band <= 9
            and type(seconds) in (int, float) and math.isfinite(seconds)
            and all(isinstance(feedback[key], list) for key in ("usedVocabulary", "tips", "scored"))
        )
    except (AttributeError, KeyError, OverflowError, TypeError, ValueError):
        return False


class ProgressInput(BaseModel):
    model_config = ConfigDict(strict=True)
    revision: int = Field(ge=0, le=2**53 - 1)
    state: dict

    @field_validator("state")
    @classmethod
    def validate_state(cls, value):
        recent = value.get("recent")
        sessions = value.get("sessions")
        if (
            type(value.get("version")) is not int or value["version"] != 1
            or type(value.get("spun")) is not bool
            or not isinstance(recent, list) or len(recent) > 12
            or any(not isinstance(item, str) or len(item) > 30 for item in recent)
            or not isinstance(value.get("settings"), dict)
            or not isinstance(value.get("goals"), dict)
            or not isinstance(sessions, list) or len(sessions) > 10_000
            or not all(valid_session(session) for session in sessions)
        ):
            raise ValueError("Invalid progress data.")
        return value


async def read_model(request, model, max_bytes, error_message):
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        raise HTTPException(415, "Expected application/json.")
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > max_bytes:
            raise HTTPException(413, "Request is too large.")
        payload.extend(chunk)
    try:
        data = json.loads(payload)
        # Reject NaN and infinity, including in nested progress fields.
        json.dumps(data, allow_nan=False)
        return model.model_validate(data)
    except (ValueError, RecursionError) as error:
        raise HTTPException(422, error_message) from error


def browser_key(request):
    key = request.headers.get("x-speakspark-client", "")
    if not re.fullmatch(r"[a-f0-9]{64}", key):
        raise HTTPException(401, "A browser progress key is required.")
    return key


@app.exception_handler(HTTPException)
async def api_error(request, error):
    return JSONResponse({"error": error.detail}, status_code=error.status_code, headers=error.headers)


@app.middleware("http")
async def response_headers(request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/health")
@app.get("/api/health")
def health():
    database(lambda connection: connection.execute("SELECT 1").fetchone())
    return {"ok": True, "database": "sqlite"}


@app.get("/api/progress")
def progress(request: Request):
    client = browser_key(request)
    row = database(lambda connection: connection.execute(
        "SELECT revision, document FROM progress WHERE client = ?", (client,)
    ).fetchone())
    return {"revision": row[0], "state": json.loads(row[1])} if row else {"revision": 0, "state": None}


@app.put("/api/progress")
async def save_progress(request: Request):
    client = browser_key(request)
    data = await read_model(request, ProgressInput, 8 * 1024 * 1024, "Invalid progress data.")
    document = json.dumps(data.state, ensure_ascii=True, allow_nan=False)

    def save(connection):
        return connection.execute("""
            INSERT INTO progress(client, revision, document)
            SELECT ?, 1, ? WHERE ? = 0 OR EXISTS (SELECT 1 FROM progress WHERE client = ?)
            ON CONFLICT(client) DO UPDATE SET
                revision = progress.revision + 1,
                document = excluded.document,
                updated_at = CURRENT_TIMESTAMP
            WHERE progress.revision = ?
            RETURNING revision
        """, (client, document, data.revision, client, data.revision)).fetchone()

    row = await run_in_threadpool(database, save)
    if row is None:
        raise HTTPException(409, "Progress changed in another tab.")
    return {"revision": row[0]}


def analyze(data):
    try:
        result = subprocess.run(
            ["node", str(ROOT / "backend" / "score.cjs")],
            input=data.model_dump_json(),
            encoding="utf-8",
            capture_output=True,
            check=True,
            timeout=5,
        )
        return json.loads(result.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as error:
        LOGGER.warning("Speech scoring unavailable (%s)", type(error).__name__)
        raise HTTPException(503, "Speech scoring is temporarily unavailable.") from error


@app.post("/api/analysis")
async def analysis(request: Request):
    data = await read_model(request, AnalysisInput, 300_000, "Invalid speaking response.")
    return await run_in_threadpool(analyze, data)


@app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
def home():
    return FileResponse(ROOT / "index.html", headers={"Cache-Control": "no-cache"})


@app.api_route("/{asset}", methods=["GET", "HEAD"], include_in_schema=False)
def frontend(asset: str):
    redirects = {
        "home": "/#home", "learn": "/#learn", "learn.html": "/#learn",
        "practice": "/#practice", "progress": "/#progress",
        "targets": "/#targets", "history": "/#history",
    }
    if asset in redirects:
        return RedirectResponse(redirects[asset], status_code=302, headers={"Cache-Control": "no-cache"})
    if asset not in {"index.html", "style.css", "app.js", "analysis.js", "learn.css", "learn-data.js", "learn.js",
                     "grammar-data.js", "grammar.js", "ielts-data.js", "ielts.js"}:
        raise HTTPException(404, "Not found.")
    return FileResponse(ROOT / asset, headers={"Cache-Control": "no-cache"})
