# Architecture

## Services

Defined in [`compose.yaml`](../compose.yaml).

| Service | Job | Profile |
| --- | --- | --- |
| `web` | nginx: serves the React app, proxies `/api`. The only service with open ports | default |
| `api` | FastAPI, four processes | default |
| `db` | PostgreSQL: all records and the job queue | default |
| `worker` | Compiles and runs programs inside `isolate` | `judging` |
| `judge` | One-off sandbox safety check | `sandbox` |
| `key-init` | Creates the password key once | `setup` |

`worker` reaches only `db`, over an internal network. `worker` and `judge` need rootful Linux with extra capabilities so `isolate` can build inner sandboxes.

## Data

Records are in PostgreSQL. Files are in Docker volumes, and the database stores their keys.

| Volume | Holds |
| --- | --- |
| `postgres_data` | Database |
| `credential_keys` | Key that encrypts student passwords. Without it they cannot be recovered |
| `task_files` | Test cases |
| `lab_files` | PDFs |
| `submission_files` | Student source |
| `authoring_files` | Generators, reference solutions |
| `export_files` | Lab ZIPs |

The schema is defined by the migrations in [`migrations/versions/`](../migrations/versions).

## Code

- `src/cjudge/<feature>/__init__.py`: tables (SQLAlchemy Core) and rules. `api.py`: routes.
- `src/cjudge/runner.py`: the only code that compiles or runs submitted programs.
- `src/cjudge/judging/`: queue and worker.
- `src/frontend/`: React and TypeScript.
- `deploy/`: nginx and sandbox configuration.

## Rules that must stay true

**Judging**

- The queue uses leases. A stale worker cannot publish a result.
- A sandbox or checker failure is retried three times, then waits for the admin. It is never a student zero.
- Rotation between students keeps one student from filling the queue.
- No database transaction stays open while a program runs.

**Submissions**

- Accepted only if the upload completes before the server deadline.
- One `.c` (C11) or `.cpp` (C++17) file, up to 64 KiB.
- 30 seconds between submissions, at most 3 pending.

**Marks**

- Partial scoring: maximum × passed / total. All-or-nothing: maximum only if every case passes. Compile error: zero.
- The best active submission counts. Ties go to the earliest.
- Exact fractions internally; two decimals, half-up, on screen.
- A correction changes official marks only when every affected submission is judged.

**Access**

- Students see only their own data. Source and test details appear only after release.
- Writes need a CSRF token. The client IP comes from nginx's `X-Real-IP`.

**Default limits per test case**

| Limit | Value |
| --- | --- |
| CPU / wall time | 2 s / 6 s |
| Memory / stack | 256 MiB / 8 MiB |
| Output | 10 MiB (first 64 KiB kept) |
| Compilation | 10 s CPU, 30 s wall, 512 MiB |

Student programs get one process and no network.

**Source restrictions** reject listed words or operators before compiling. They are a teaching rule, not security: macros can get around them.
