# Development

You need Python 3.14+, uv, Node.js and Docker.

## Tests

```sh
# Backend
uv sync --locked
uv run pytest -q

# One backend test
uv run pytest tests/unit/test_marks.py -q -k <name>

# Frontend
npm ci --prefix src/frontend
npm run test --prefix src/frontend

# One frontend test file
npm run test --prefix src/frontend -- Marks.test.tsx

# Type check and build
npm run build --prefix src/frontend
```

Some API tests are skipped unless `CJUDGE_TA_GATE_URL` points to a PostgreSQL server where they may create and drop databases:

```sh
CJUDGE_TA_GATE_URL='postgresql+psycopg://USER:PASSWORD@HOST:PORT/postgres' uv run pytest -q
```

Source is copied into the images, so rebuild to see changes: `docker compose up -d --build web api`.

## Gates

Gates are end-to-end checks in `tests/gates/`. **Run them on a development machine, not the lab server.**

Database gates create and delete their own database:

```sh
docker compose run --rm -v ./tests:/app/tests:ro api python tests/gates/<NAME>_gate.py
```

`<NAME>`: `identity`, `tasks`, `labs`, `submissions`, `marks`, `release`, `ta_review`, `concurrent_labs`, `authoring`.

`identity` needs the API running: `docker compose up -d api`.

Sandbox gates need the worker stopped first:

```sh
docker compose --profile judging stop worker
docker compose run --rm judge python tests/gates/sandbox_checks.py -v
docker compose run --rm judge python tests/gates/sandbox_parallel.py
docker compose run --rm judge python tests/gates/cpp17_gate.py
```

These also need the migrations mounted:

```sh
M='-v ./tests:/app/tests:ro -v ./migrations:/app/migrations:ro -v ./alembic.ini:/app/alembic.ini:ro'
CJUDGE_JUDGE_MEMORY_LIMIT=2g docker compose run --rm -e CJUDGE_SANDBOX_INSTANCES=2 $M worker python tests/gates/judging_gate.py
docker compose run --rm $M worker python tests/gates/marks_gate.py --sandbox
docker compose run --rm $M -e TMPDIR=/var/lib/cjudge-authoring worker python tests/gates/authoring_gate.py --sandbox
docker compose run --rm $M worker python tests/gates/tester_gate.py --sandbox --cpp
docker compose --profile judging up -d worker
```

### Known failing gates

The app moved on and these scripts were not updated. The app behaviour is correct.

- `submissions`: enrolls one student in two unreleased labs, which is no longer allowed.
- `judging`: the last check (Isolates live updates) sends an outdated `Host` header. Earlier checks pass.
- `authoring --sandbox`: calls the judge without a lab. It passes without `--sandbox`.

## Load test

```sh
python scripts/acceptance.py /tmp/results.json --performance-only
```

It uses a temporary Compose project and stops the running sandbox services until it finishes. Use `--performance-only`: the full run stops at the failing `submissions` gate.

## Changing things

- **Database:** write a migration in `migrations/versions/` by hand. Set `down_revision` to the current head, which filename order does not always show.
- **Python dependencies:** after editing `pyproject.toml`, regenerate what the images install:
  ```sh
  uv export --no-emit-project --no-dev --no-hashes -o requirements.txt
  ```
- **Guide PDFs:** `python3 scripts/export-guides.py` (needs LibreOffice). Output goes to `docs/pdf/`.

## Not yet checked on real hardware

- A second computer on the lab network with the internet disconnected: certificate, login, lab entry, PDF, upload, live announcements.
- Distinct client IPs for each lab computer with **Require original client IP** on.
- Browser layout, on Firefox and on small screens.
- Credentials CSV import and per-lab IP blocking.
- Performance with several labs running at once on the target server.
