# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

AGENTS.md (imported above) holds the workflow, style and security rules. Its status summary is out of date: submissions, judging, marks, release, TA tools, C++17 and network monitoring are all implemented. `context/todo.md` is the module checklist, and `README.md` has setup, operations and per-module upgrade notes.

## Commands

Single tests:

```sh
uv run pytest tests/test_marks.py -q -k <name>
npm run test --prefix src/frontend -- Marks.test.tsx -t "<name>"
```

- Several API tests (TA, C++17, IP blocks, source restrictions, task replace) are **skipped** unless `CJUDGE_TA_GATE_URL=postgresql+psycopg://USER:PASSWORD@HOST:PORT/postgres` points at a server where they may create and drop temporary databases.
- No linter or formatter. `npm run build --prefix src/frontend` is the type check.
- There is no hot-reload dev stack. Source is copied into the images, so rebuild (`docker compose up -d --build web api`) to see changes. `tests/` is not in the API image, so gates mount it.
- Gates that run real code use the `worker` image and need the runtime worker stopped (`docker compose stop worker`) to avoid isolate box conflicts. Several also need `migrations/` and `alembic.ini` mounted. Exact invocations are in `README.md`.
- `requirements.txt` is what the images install. After changing dependencies, regenerate it: `uv export --no-emit-project --no-dev --no-hashes -o requirements.txt`.
- Migrations are handwritten (no autogenerate) in `migrations/versions/`. Chain `down_revision` from the current head, which filename order does not always show. Stop `api` and `worker`, then run `docker compose run --rm api alembic upgrade head`.

## Architecture

Services (`compose.yaml`): nginx `web` (serves the React build, proxies `/api`), `api` (FastAPI, four Uvicorn processes), `db` (PostgreSQL), and `worker` (profile `judging`, privileged, runs isolate). The `judge` service only runs the sandbox isolation checks.

**Backend layering.** Each feature package's `__init__.py` holds its SQLAlchemy Core table definitions and domain functions (no ORM). Functions take an open `sa.Connection`, so the caller owns the transaction. `api.py` files hold the routes. `src/cjudge/api.py` registers routers, and import order matters for the CSV export routes. Lab-scoped writes lock the lab row first (`labs.find`, `shared=True` for non-admin changes), then job rows; keep that order to avoid deadlocks. Admin edits use a `version` column and return 409 when stale.

**Judging.** PostgreSQL is the queue (`judging/queue.py`): leased attempts, advisory-lock claim serialization, round-robin across students, and fencing so a stale worker cannot publish a result. No transaction spans sandbox execution. `judging/worker.py` runs one process per isolate box and also serves generation (`authoring/`) and admin tester (`tester/`) jobs at lower priority. `runner.py` is the only path that compiles or executes submitted code. Infrastructure failures raise `SandboxError` and must never become a student score.

**Evidence and marks.** Accepted submissions and task revisions are immutable. Deletion, rejudge and correction state is stored separately (`submissions/review.py`), and a correction batch switches official marks only once all its members resolve. Marks are exact fractions, stored as numerator and denominator, and the maximum belongs to the lab assignment, not the task revision.

**Files.** Test cases, PDFs, sources, authoring artifacts and exports live in Docker volumes; the database stores their keys. A new volume or artifact path needs matching ownership in the Dockerfiles (UID 10001) and mounts in `compose.yaml`.

**Live updates.** `events.py` sends `pg_notify`, and each API process fans it out over SSE as a "refresh" signal with no data. Do not rely on in-process state across API processes.

**Client IP and limits.** The student IP comes from nginx's `X-Real-IP` (Uvicorn runs with `--no-proxy-headers`). Upload size limits, SSE paths and timeouts are set per location in `deploy/nginx.conf`, so new large-body or streaming routes need changes there. The CSP is `default-src 'self'` and labs run offline, so do not load external assets.

**Format compatibility.** Task ZIPs and lab archives are versioned. New versions must keep older task imports and older archive receipt verification working.

`docs/schema.md` stops at revision `20261013_ta_labs`; trust `migrations/` for later schema.
