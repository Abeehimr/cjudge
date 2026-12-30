# Repository Guidelines

## Project Structure

cJudge is an offline C/C++ programming lab judge.

- `src/cjudge/`: Python backend, one package per feature; `api.py` assembles routes, `runner.py` runs the sandbox.
- `src/frontend/`: React/TypeScript app and component tests.
- `tests/unit/`: pytest. `tests/gates/`: end-to-end checks run in Docker.
- `migrations/`: Alembic revisions, written by hand.
- `deploy/`: nginx and sandbox configuration. `scripts/`: certificate, smoke check, load test, guide PDFs.
- `docs/`: guides, architecture and development. `README.md`: install and operate.

## Build, Test, and Development Commands

Commands are in `docs/development.md` (tests, gates, migrations) and `README.md` (running the app).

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
