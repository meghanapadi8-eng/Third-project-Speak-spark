# SpeakSpark FastAPI backend

Run these commands from the SpeakSpark project root. Install Python 3.11 or later and Node.js 24 or later. The Node runtime executes the shared transcript-scoring rules in `analysis.js`.

```powershell
python -m venv data/fastapi-venv
.\data\fastapi-venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\data\fastapi-venv\Scripts\python.exe -B -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000. If the existing Node server is running on that port, stop it first. Use the same address and port to carry over browser progress keys and recordings. The FastAPI server uses the existing `data/speakspark.sqlite` format and location. Set `SPEAKSPARK_DB` before startup to use another database.

## Local API

| Request | Behavior |
|---|---|
| `GET /health` or `GET /api/health` | Checks SQLite availability. |
| `GET /api/progress` | Gets progress for the supplied `X-SpeakSpark-Client` key. |
| `PUT /api/progress` | Saves a snapshot with its expected revision. A stale revision returns HTTP 409. |
| `POST /api/analysis` | Scores a supplied transcript using the shared rules. This route leaves pronunciation and CEFR unassessed. |

```powershell
Invoke-RestMethod http://127.0.0.1:8000/api/health
$sample = @{ text = 'I practice speaking English with friends every week.'; seconds = 5; allowed = 60; pauses = 0 } | ConvertTo-Json
Invoke-RestMethod http://127.0.0.1:8000/api/analysis -Method Post -ContentType application/json -Body $sample
```

The health request returns `ok: true` and `database: sqlite`. The second request returns transcript-based feedback including speaking rate, observations and practice tips.

Run `.\data\fastapi-venv\Scripts\python.exe -B backend/smoke_test.py` to check the frontend routes, scoring, validation and progress isolation against a temporary database. The command prints `FastAPI smoke test passed.`.

The browser still handles recording and speech recognition. Its offline fallback and the legacy Node server still use the existing scoring engine. Keep this FastAPI server on loopback. The browser progress key supports local data isolation. Account authentication, private media storage and server-side transcription require separate integration.

## Supabase inspection

Run `database/inspect_supabase.sql` in the existing Supabase SQL Editor and share the schema metadata needed for migration. Review the results for secrets embedded in defaults or policies before sharing. The script reads table and constraint definitions, RLS settings, policies and bucket configuration.
