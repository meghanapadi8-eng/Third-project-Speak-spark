# SpeakSpark

Run the site and backend with Node.js 24 or later.

```powershell
node server.js
```

Open http://127.0.0.1:8000. Use the same address and port for each visit so the browser retains its progress key and recordings.

## Storage and feedback

- SQLite stores practice history, goals, and settings in `data/speakspark.sqlite`. Set `SPEAKSPARK_DB` to use a different database file or `PORT` to change the port.
- Each browser generates a private progress key. Browser data and recordings are scoped to the site address. Data saved on a different address or opened via a file URL stays in that browser origin.
- Recordings stay in IndexedDB. The server receives transcripts for scoring and saves session feedback, which can contain excerpts. The scoring rules are shared by the server and browser, allowing scoring when the server is unreachable.
- The server listens on loopback and is intended for local use. Sharing it across devices would require a deployment with HTTPS and account-based access.

## API

- `GET /api/health` checks SQLite availability.
- `POST /api/analysis` accepts a transcript and timing information and returns heuristic feedback.
- `GET /api/progress` retrieves a browser's progress and its revision.
- `PUT /api/progress` saves a progress snapshot with its expected revision. The progress routes require the browser's `X-SpeakSpark-Client` key.
