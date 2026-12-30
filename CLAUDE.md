# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Structure

cJudge is an offline C/C++ programming lab judge.

- `src/cjudge/`: Python backend, one package per feature; `api.py` assembles routes, `runner.py` runs the sandbox.
- `src/frontend/`: React/TypeScript app and component tests.
- `tests/unit/`: pytest. `tests/gates/`: end-to-end checks run in Docker.
- `migrations/`: Alembic revisions, written by hand.
- `deploy/`: nginx and sandbox configuration. `scripts/`: certificate, smoke check, load test, guide PDFs.
- `docs/`: guides, architecture and development. `README.md`: install and operate.

## Commands

`docs/development.md` lists tests, single-test runs and gates; `README.md` covers running the app. Pitfalls:

- API tests that need PostgreSQL are **skipped** unless `CJUDGE_TA_GATE_URL` is set. A green run may not have covered them.
- No linter or formatter. `npm run build --prefix src/frontend` is the type check.
- No hot reload. Source is copied into the images, so rebuild to see changes. `tests/` is not in the API image, so gates mount it.
- Sandbox gates conflict with the runtime worker; stop it first. Never run gates on a server with a live lab.
- The Compose project name comes from the folder name, and the data volumes from the project name. Moving `compose.yaml` or renaming the folder makes existing data seem to vanish.
- `requirements.txt` is what the images install, and is generated from `pyproject.toml`.
- Migrations are handwritten; chain `down_revision` from the current head, which filename order does not always show.

## Architecture

Services (`compose.yaml`): nginx `web` (serves the React build, proxies `/api`), `api` (FastAPI, four Uvicorn processes), `db` (PostgreSQL), and `worker` (profile `judging`, privileged, runs isolate). The `judge` service only runs the sandbox isolation checks.

**Backend layering.** Each feature package's `__init__.py` holds its SQLAlchemy Core table definitions and domain functions (no ORM). Functions take an open `sa.Connection`, so the caller owns the transaction. `api.py` files hold the routes. `src/cjudge/api.py` registers routers, and import order matters for the CSV export routes. Lab-scoped writes lock the lab row first (`labs.find`, `shared=True` for non-admin changes), then job rows; keep that order to avoid deadlocks. Admin edits use a `version` column and return 409 when stale.

**Judging.** PostgreSQL is the queue (`judging/queue.py`): leased attempts, advisory-lock claim serialization, round-robin across students, and fencing so a stale worker cannot publish a result. No transaction spans sandbox execution. `judging/worker.py` runs one process per isolate box and also serves generation (`authoring/`) and admin tester (`tester/`) jobs at lower priority. `runner.py` is the only path that compiles or executes submitted code. Infrastructure failures raise `SandboxError` and must never become a student score.

**Evidence and marks.** Accepted submissions and task revisions are immutable. Deletion, rejudge and correction state is stored separately (`submissions/review.py`), and a correction batch switches official marks only once all its members resolve. Marks are exact fractions, stored as numerator and denominator, and the maximum belongs to the lab assignment, not the task revision.

**Files.** Test cases, PDFs, sources, authoring artifacts and exports live in Docker volumes; the database stores their keys. A new volume or artifact path needs matching ownership in the Dockerfiles (UID 10001) and mounts in `compose.yaml`.

**Live updates.** `events.py` sends `pg_notify`, and each API process fans it out over SSE as a "refresh" signal with no data. Do not rely on in-process state across API processes.

**Client IP and limits.** The student IP comes from nginx's `X-Real-IP` (Uvicorn runs with `--no-proxy-headers`). Upload size limits, SSE paths and timeouts are set per location in `deploy/nginx.conf`, so new large-body or streaming routes need changes there. The CSP is `default-src 'self'` and labs run offline, so do not load external assets.

**Format compatibility.** Task ZIPs and lab archives are versioned. New versions must keep older task imports and older archive receipt verification working.

## Coding Style & Naming Conventions

Use four-space indentation and conventional Python naming: `snake_case` for modules and functions, `PascalCase` for classes, and `UPPER_SNAKE_CASE` for constants. Add type annotations to new function interfaces, following the existing entry point.

Keep modules focused and place application logic inside `src/cjudge/`. Declare dependencies in `pyproject.toml`. No formatter or linter is currently enforced.

## Testing Guidelines

Backend uses pytest in `tests/unit/`; frontend uses Vitest in `src/frontend/src/*.test.tsx`. Real-database and sandbox gates are in `tests/gates/`. No coverage threshold is set. Run the gates for the area you changed.

Prioritize grading correctness, deadline boundaries, authorization, and worker recovery. Sandbox integration tests should document required Linux tooling.

## Commit & Pull Request Guidelines

Use imperative, descriptive commit subjects. No stricter convention is established.

Pull requests should explain the problem, resulting behavior, and validation performed. Include screenshots for UI changes and document configuration or migration requirements.

Work on one feature at a time, on its own branch, in small tested commits. Stop for review before merging. Apply Ponytail and Caveman skills, and consult security-best-practices for new Python/TypeScript code.

## Security & Configuration

Never execute submitted student programs outside the sandbox. Keep credentials, student submissions, hidden test data, and local environment files out of commits. Files live in Docker volumes, not the database; back up both (see `README.md`).
