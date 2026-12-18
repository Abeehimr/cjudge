# cJudge

Offline C/C++ lab judge. M0–M4 provide HTTPS, isolation, accounts, tasks, and labs. M5 adds durable submissions, fair asynchronous judging, a configurable sandbox pool, and an admin Isolates panel. M6 adds official marks, audited deletion/restoration, rejudge history, and atomic task corrections. M7 adds sandboxed test generation and Python checkers. M8 adds Stop now, release-gated student details, CSV sheets, verified ZIP archives, and guarded permanent deletion. M26 adds C++17 and independent generator/reference languages.

## Repository layout

Architecture references: [database schema](docs/schema.md), [Docker deployment](docs/docker.md), and [network architecture](docs/network.md). These describe the current system; future modules are tracked in [context/todo.md](context/todo.md).

User guides: [Student lab guide](docs/guides/student.md) and [TA released-results guide](docs/guides/ta.md). Both include interface screenshots and placeholders for remaining captures. The admin guide is the next documentation module.

To export both guides with screenshots, install LibreOffice and run `python3 scripts/export-guides.py`. PDFs are written to `docs/guides/pdf/`. Direct Markdown-to-PDF conversion can omit linked images; this command embeds them through intermediate HTML.

- `src/cjudge/`: backend feature packages `identity/`, `tasks/`, `labs/`, `submissions/`, and `judging/`; `api.py` assembles routes and `runner.py` provides the sandbox runner.
- `src/frontend/`: React app, package configuration, and component tests.
- `deploy/`: nginx configuration and judge entrypoint/isolate configuration.
- `tests/`, `migrations/`, `scripts/`, `context/`: backend checks, schema revisions, local operations, and requirements.

Compose, Dockerfiles, and Python package configuration stay at the repository root. Account setup commands remain `python -m cjudge.identity ...`.

## Local setup

Requires Docker Compose, OpenSSL, and Node.js for local frontend checks.

1. Copy `.env.example` to `.env`. Replace `POSTGRES_PASSWORD` with a long random alphanumeric value. Set `CJUDGE_UID` and `CJUDGE_GID` to your `id -u` and `id -g` output.
2. Run `sh scripts/create-cert.sh localhost`. For a LAN name or IP, pass its certificate subject and SAN list, for example `sh scripts/create-cert.sh cjudge.lab 'DNS:localhost,IP:127.0.0.1,DNS:cjudge.lab'`.
3. Run `docker compose build api key-init web`. On a fresh installation only, run `docker compose run --rm key-init` to create the student credential key.
4. Run `docker compose up -d db`. Once `docker compose exec -T db pg_isready -U cjudge -d cjudge` reports "accepting connections", run `docker compose run --rm api alembic upgrade head`.
5. On first setup, run `docker compose run --rm api python -m cjudge.identity create-admin` and enter an admin password twice. The admin username is `admin`.
6. Run `docker compose up -d web` and `sh scripts/smoke.sh`. Open `https://localhost:8443`; trust `certs/server.crt` in lab browsers before real use. The default certificate is self-signed.

Only localhost ports 8080 and 8443 are published by default. See LAN setup below to expose nginx; keep `api` and `db` private.

Stop services with `docker compose down`. The PostgreSQL volume survives container recreation; `docker compose down --volumes` deletes it.

## LAN setup

1. Reserve the server's IPv4 address in DHCP or use a static IP. Find the current address with `ip -4 route`; use the LAN address, not a Docker bridge address. The example below uses `192.168.0.106`; replace it with your server address.
2. Set these entries in `.env`:
   ```dotenv
   CJUDGE_BIND_ADDRESS=0.0.0.0
   CJUDGE_ALLOWED_HOSTS=localhost,127.0.0.1,192.168.0.106
   ```
   Add each Wi-Fi/Ethernet IP to `CJUDGE_ALLOWED_HOSTS`. The all-interface bind lets localhost and both LAN addresses work simultaneously; nginx and the API reject unlisted hosts. Keep the host firewall scoped to the lab networks.
3. Generate the certificate with an IP SAN:
   ```sh
   sh scripts/create-cert.sh 192.168.0.106 'DNS:localhost,IP:127.0.0.1,IP:192.168.0.106,IP:192.168.1.106'
   docker compose up -d --build --force-recreate api web
   sh scripts/smoke.sh https://192.168.0.106:8443 http://192.168.0.106:8080
   ```
   Replace the example second IP with the real Ethernet IP, or omit it when unused. Include every configured hostname/IP in the certificate SAN list. Certificate generation replaces the existing certificate/key. Keep a protected copy before replacement if you need rollback. Install only `certs/server.crt` as trusted in lab browsers/devices; never distribute `server.key`. Changed certificates require updated trust. No database migration is needed; volumes and workers remain unchanged.
4. If a host firewall is enabled, allow TCP 8080/8443 from the lab subnet. Check Docker's published-port firewall behavior; do not rely on UFW alone to restrict Docker ports. Disable Wi-Fi client isolation on the lab network if it prevents devices reaching the server. Do not add router port forwarding.
5. From another device, open each LAN address. Check student/admin login and logout, lab entry, PDFs, uploads, live announcements, and recorded student IPs. Confirm API/database ports are not published. Repeat with internet disconnected but LAN connected. Browser cookies are per hostname/IP, so changing address requires a new login and lab entry; strict-IP binding still applies.

To return to local-only access, restore `CJUDGE_BIND_ADDRESS=127.0.0.1`, `CJUDGE_ALLOWED_HOSTS=localhost,127.0.0.1`, and the prior certificate (or generate a new localhost certificate), then recreate API/web. If DHCP changes a server IP, update the host list, certificate, and client trust before the next lab.

## Checks

- Backend: `uv sync --locked && uv run pytest -q`
- Frontend: `npm ci --prefix src/frontend && npm run test --prefix src/frontend && npm run build --prefix src/frontend`
- Compose: `docker compose config --quiet && docker compose up -d --build web && sh scripts/smoke.sh`
- Identity gate: `docker compose run --rm -v ./tests:/app/tests:ro api python tests/identity_gate.py`
- Task gate: `docker compose run --rm -v ./tests:/app/tests:ro api python tests/tasks_gate.py`
- Lab gate: `docker compose run --rm -v ./tests:/app/tests:ro api python tests/labs_gate.py`
- Submission admission gate: `docker compose run --rm -v ./tests:/app/tests:ro api python tests/submissions_gate.py`
- Marks/rejudge gate: `docker compose run --rm -v ./tests:/app/tests:ro api python tests/marks_gate.py`

Compose has no periodic health probes. Run `sh scripts/smoke.sh` when you want a readiness check.

The source of truth for product behavior and implementation modules is in `context/`.

## Pages and navigation

Admin navigation has **Labs**, **Students**, **Task Library**, and **Isolates**. Open a lab for **Overview**, **Students**, **Tasks**, and **Submissions**. Overview contains schedule/start controls, PDFs, announcements, and compiler feedback. Open a roster student for binding/IP and freeze/release controls with their submission history. Open an assigned task for its pinned revision and task submissions.

Students open a lab overview, then a task page to read and submit together. **Submissions** lists their own lab attempts. Lists show newest submissions first; filters and pagination remain in the URL. There is no global submission page.

Refresh or bookmark a nested URL, such as `/admin/labs/<lab-id>/students/<student-id>` or `/labs/<lab-id>/tasks/<revision-id>`. Login returns to the requested page; valid browser bindings resume without another **Enter lab**. Unsaved forms and selected files trigger navigation warnings. Unconfirmed uploads retain the same file/key while navigating within the lab, but files must be selected again after a reload. No new database migration is needed for this navigation update; rebuild API/web images and run `docker compose up -d web`.

## M2 accounts

Student accounts are global: each roll number keeps one password across labs. Admin can add students manually or import UTF-8 CSV with `roll_number,name` headers, up to 1 MiB/1,000 rows. Existing roll numbers keep their name/password; name mismatches are reported. Admin can search accounts, select up to 200 across searches, print/download selected credentials as CSV, and reset selected passwords together. New/reset student passwords have six lowercase letters/digits; existing passwords stay valid until reset. Students cannot change passwords. Enroll global accounts from Admin → Labs.

In **Admin → Students**, filter Active, Inactive, or All. **Remove account** requires a reason: unused accounts are deleted, while accounts with retained lab records become inactive. Inactive accounts cannot log in or be enrolled; their roll numbers, submissions, marks, and audits remain. **Reactivate** issues a new password in the credential sheet. CSV imports reject inactive roll numbers. Apply migration `20261008_accounts` before starting the updated API; stop API and worker, run `docker compose run --rm api alembic upgrade head`, then restart them and rebuild web.

Admin password is hash-only. Student passwords are hashed for login and separately encrypted for admin reprints. Keep the `credential_keys` Docker volume with database backups; losing it makes existing student passwords unrecoverable. The API mounts that volume read-only. `key-init` refuses to overwrite an existing key. Never copy the key, password sheets, or `.env` into Git. To reset the admin password, run `docker compose run --rm api python -m cjudge.identity reset-admin`; existing admin sessions are revoked.

Before upgrading another installation, check for an existing student roll `ADMIN` and resolve that identifier collision.

The shared login form accepts `admin` or a student roll number; `ADMIN` is reserved and cannot be imported or created as a student. The UI uses a light theme with blue actions, yellow notices, and red errors/frozen states.

Sessions last eight hours. Logout and password resets revoke sessions. Login is rate-limited per account, while nginx allows a shared lab IP burst. Credential responses are not cached. No public registration exists.

## M3 task library

After updating an existing installation, run `docker compose build api web`, then `docker compose run --rm api alembic upgrade head` and `docker compose up -d web`. Under **Admin → Task Library**, create a draft, add pasted cases or a ZIP of flat `N.in`/`N.out` pairs, review settings/cases, and publish a revision. Task statements are optional Markdown; HTML and embedded images do not render. Case downloads remain admin-only; lab students see statements and public resource limits.

**M21 task transfer:** Import a whole-task ZIP on Task Library to create a new draft, or open a published revision and select **Export task ZIP**. This ZIP has `manifest.json` and `cases/N.in`/`cases/N.out` pairs; it differs from the flat cases-only ZIP above. It includes settings, statement, checker source, restrictions and cases. Review imported drafts before publishing. See [task ZIP format and authoring workflow](context/lab-task-authoring/SKILL.md). Rebuild API/web for this change; no migration is needed.

ZIPs are limited to 17 MiB compressed, 16 MiB expanded, 100 paired cases, and 1 MiB per input/answer. Exact checking compares bytes, optionally ignoring one final LF/CRLF. Token checking splits ASCII whitespace, with optional case and finite-number tolerances. `src/cjudge/tasks/grading.py` defines both comparison and rational scoring for M5. Published revisions retain their original configuration and cases. Draft edits use version checks and may return 409; reload before retrying.

The `task_files` volume contains protected case sets and must be backed up with PostgreSQL. Losing it makes published tests unavailable. Replacing draft cases can leave unreferenced files after interrupted transactions; keep the volume until archive/cleanup support arrives.

## M4 labs

Upgrade with `docker compose build api web`, `docker compose run --rm api alembic upgrade head`, then `docker compose up -d web`.

Under **Admin → Labs**, create a lab, assign ordered published revisions, enroll students, and upload lab PDFs. Schedule a future start or choose **Start now**. At least one task/student is required; PDFs may be omitted only when every task has a Markdown statement. Overlapping lab windows are rejected. Task assignments and enrollment removals close at start; late additions remain available.

Before start, Admin → Lab → Students supports individual removal, selected-row removal, and **Remove roster CSV**. Select-all affects visible filtered rows; the selected count includes hidden selections. CSV uses `roll_number` or `roll_number,name`, up to 1 MiB/1,000 rows; names are ignored and the preview displays current account names. Confirm before removal. Unknown/unenrolled/duplicate rolls reject the entire preview; stale lab versions require a new preview. Removal preserves global accounts and other labs. A scheduled lab must retain one student. After start, use cancellation instead.

Students select their assigned lab and explicitly **Enter lab** after start. This binds the browser; missing cookies require admin release even at the same IP. Release revokes all that student's sessions. Strict IP matching defaults off; otherwise IP changes are allowed and flagged. Browser binding remains required after the lab ends.

Test announcements and PDF replacement with a student tab open: SSE refreshes materials and deadlines. Previous PDFs remain admin-only. Test **Freeze/Unfreeze**, browser release, whole-lab extension, and pre-release reopening; reasons are audited. Browser release resets the global student password, revokes all sessions, and shows the new credential to admin. Freeze blocks new submissions while materials stay readable.

Lab overviews show the latest announcement and collapse older messages. Frozen enrollment rows use muted yellow. Admin and released-student submission details shade testcase verdicts: AC green, WA/RE red, and TLE/MLE/OLE yellow.

Archived labs disappear from student lists and deny saved URLs, PDFs, submissions, scoreboard, and live events. Existing student views close after the archive event. Admins retain archive review and export access. Apply this M18 update by rebuilding API/web; no database migration is required.

**Early results feedback** on the admin lab overview is off by default. When enabled, students see passed/total and submission marks out of maximum for their own official partial-scoring runs before release; pending work has no result, and results under rejudge are provisional. Partial passes have an amber status. All-or-nothing tasks remain opaque. This setting does not change scoreboard visibility or reveal source/testcases. Apply migration `20261009_early_feedback` before starting updated API/worker images.

Lab time, PDF, problem/correction, and result changes automatically post announcements, including supplied reasons. Individual deletion/restoration, rejudge/retry, freeze, and binding-release notices reach only the affected student; admins see their audience. Deleted student submissions remain listed with their reason and exclusion from marks; source and judging details remain release-gated. This update adds migration `20261006_notices`: rebuild API/web/worker, stop API/worker, migrate, then restart.

Back up `lab_files` with PostgreSQL. PDFs have immutable UUID paths, up to 10 active files of 20 MiB each. Interrupted transactions may leave unreferenced files; retain the volume until cleanup support arrives. API owns this volume as UID/GID 10001; if an older image initialized it as root, run `docker compose run --rm --user root api chown 10001:10001 /var/lib/cjudge-labs` before use.

## M1 sandbox checks

Requires rootful Docker on Linux with cgroup v2 and kernel 5.19+. Docker Desktop and rootless Docker are not validated.

```sh
docker compose build judge
docker compose run --rm judge
```

The default command runs the M1 isolation gate and exits nonzero on failure. It needs no web/API/database services. The `sandbox` Compose profile keeps the runner out of ordinary M0 startup. Image builds require internet; runs use `network_mode: none`.

The gate checks C11/libm compilation, compile errors, crashes, CPU/wall/memory/output limits, storage/inode exhaustion, blocked forks/network access, hidden files/environment, Python profiles, clean cases, and cleanup after controller failure.

### Permissions and deployment

Only the standalone `judge` and runtime `worker` receive `SYS_ADMIN`, `SYS_RESOURCE`, `NET_ADMIN` (to bring up the sandbox's loopback interface), and an unconfined **outer** seccomp profile; isolate applies its own syscall restrictions inside each sandbox. Neither is privileged, publishes ports, or mounts the Docker socket. The standalone gate has no application credentials/network; the runtime worker accesses PostgreSQL through an internal network. Submitted programs receive neither database credentials nor artifact mounts. Both root filesystems are read-only, with no swap.

The entrypoint mounts the container's private cgroup v2 namespace, moves itself into `manager`, and enables CPU/memory/PID controllers. It never mounts the host cgroup tree. Inner programs use distinct UID/GIDs starting at 60000 with no capabilities. Compilation may spawn 32 processes; other profiles allow one. Run one worker container; scale its internal pool. Stop it before running standalone isolation/judging gates, which reuse the same UID range.

Use `docker compose run`, not `exec`: moving the container's main process enables controller delegation, but Docker cannot insert an exec process into the now-internal cgroup. No host configuration is changed by setup. If mounts or controller delegation fail, fix the host policy; there is no unsandboxed fallback. See [upstream isolate installation guidance](https://www.ucw.cz/isolate/isolate.1.html).

Host crash collectors are outside container limits. If `cat /proc/sys/kernel/core_pattern` starts with `|`, configure the host collector to discard sandbox core dumps before accepting real submissions. For systemd-coredump, `Storage=none` and `ProcessSizeMax=0` disable dump storage/processing host-wide; apply that policy only on the dedicated judge host. `--core=0` alone does not disable a piped host collector. See [coredump.conf(5)](https://www.man7.org/linux/man-pages/man5/coredump.conf.5.html).

### Runner contract

Worker-only functions live in `src/cjudge/runner.py`: `compile_c(source)` returns an executable on success; `execute(executable, stdin, limits)` runs one fresh case; `run_python(script, profile, files)` isolates checker/generator code. Python authoring protocols remain M7 work. Inputs are bytes and supplied filenames must be plain basenames.

`Result` includes verdict, bounded full stdout, first 64 KiB of stderr, CPU/wall seconds, and peak memory in KiB. `stdout_preview` returns the first 64 KiB. `OK` means execution succeeded; AC/WA comparison is defined in M3 and wired to judging in M5. Student failures map to CE/RE/TLE/MLE/OLE. Checker and infrastructure failures raise `SandboxError`, never a student score. MLE requires a confirmed cgroup OOM kill; allocation failure without OOM is handled by the program and may produce RE.

Defaults follow `context/technical-requirements.md`. Temporary storage is 64 MiB (128 MiB for compilation), capped at 1,024 inodes. Stderr is capped at 1 MiB; compiler stdout at 1 MiB; checker stdout at 64 KiB. Source is capped at 64 KiB, stdin at 10 MiB, and staged files at 16 MiB. Checking uses full permitted output before preview truncation. Each worker owns a locked sandbox; writable state and cgroups are removed after every run.

## M5 submissions and sandbox pool

Upgrade with `docker compose build api web worker`, then `docker compose run --rm api alembic upgrade head` and `docker compose --profile judging up -d web worker`. Database migrations must finish before starting workers. If an older image initialized the new volume as root, run `docker compose run --rm --user root api chown 10001:10001 /var/lib/cjudge-submissions` once.

Set `.env` values `CJUDGE_SANDBOX_INSTANCES=2` and `CJUDGE_JUDGE_MEMORY_LIMIT=2g` for two workers. Defaults are one worker and 1 GiB. Allow at least 768 MiB per instance and leave CPU/RAM headroom for other services; startup rejects insufficient memory. Recreate both API and worker after changing the count: `docker compose --profile judging up -d --force-recreate api worker`. Do not scale worker containers with `--scale`.

Students enter a running lab, open a task page, and upload one nonempty `.c` file up to 64 KiB. Cooldown is 30 seconds across tasks; at most three submissions may be pending. An unconfirmed upload retains its idempotency key for **Retry upload**, including after closure. Accepted records and IP remain immutable. MAC displays as unavailable until a trusted LAN integration exists.

Workers compile once and run every case independently. Students see opaque status and configured compiler feedback by default; optional early results feedback exposes partial-task counts and marks. Hidden cases remain protected. Admin → Labs shows submissions, protected source downloads, and audited retries for delayed judging. Three infrastructure attempts exhaust the automatic budget; unresolved faults never become student zeros. Admin → Isolates shows configured/healthy/working counts, heartbeats, current work, and sanitized faults. Startup checks prove each sandbox works; 10-second busy and 30-second idle heartbeats establish liveness. SSE refreshes views; no recurring sandbox or HTTP health probes run.

Back up `submission_files` together with PostgreSQL and task/lab volumes. Workers mount source/task volumes read-only. Remove unreferenced source artifacts with `docker compose run --rm api python -m cjudge.submissions.files`; its database lock prevents racing accepted uploads. It never removes referenced evidence.

Run the end-to-end gate with the runtime worker stopped:

```sh
CJUDGE_JUDGE_MEMORY_LIMIT=2g docker compose run --rm -e CJUDGE_SANDBOX_INSTANCES=2 \
  -v ./tests:/app/tests:ro -v ./migrations:/app/migrations:ro \
  -v ./alembic.ini:/app/alembic.ini:ro worker python -u tests/judging_gate.py
```

The gate uses a disposable database and temporary artifacts. It checks all verdicts, recovery after killing a worker, deadline admission, secrecy, feedback policy, and admin SSE revocation. On September 30, 2026, Ryzen 5 7430U (6 cores/12 threads), 15 GiB RAM, Linux/cgroup v2, two workers capped at 2 GiB: 150 integer-sum submissions with ten cases each uploaded in 1.30 seconds and finished in 17.83 seconds. This simple fixture is not the full M9 performance acceptance test; timeout-heavy behavior is tested separately for correctness.

## M6 marks and corrections

Apply `alembic upgrade head` with API/worker stopped after rebuilding their images, then restart both. Migration `20261001_marks` backfills official results and adds mutable review/batch state separately from immutable submission evidence.

Admin lab overview and student/task pages show official best marks, rounded half-up to two decimals. Totals sum displayed task marks. Pending work keeps prior marks provisional; students with no active submissions receive 0.00. Student/task attempt lists default to best-first, with pending and deleted records last; the lab-wide list stays newest-first.

Open a submission to delete/restore it with a reason, rejudge it, retry delayed work, or inspect retained runs and case inputs. Rejudges preserve earlier official results until success and do not consume upload slots. Network flags compare all retained lab evidence; missing MACs are ignored and differences are not proof of a PC switch. Trusted MAC capture remains planned.

For corrections, publish a revision in the task library, then select it on the assigned task page. New uploads use that revision; old task URLs still open the current task, and previously accepted upload retries retain their original revision/key. Existing active submissions form a correction batch. Official results switch together after active members resolve; infrastructure faults block publication until repaired/retried. Deleting a member removes it from the publication gate; restoring it adds it back or queues current-revision judging after publication. Post-release corrections require a warning and reason and never reopen a lab. M8 student detail reads require release, reveal, ownership and a valid binding.

For real sandbox rejudging, stop the runtime worker and run:

```sh
docker compose stop worker
docker compose run --rm -v ./tests:/app/tests:ro -v ./migrations:/app/migrations:ro \
  -v ./alembic.ini:/app/alembic.ini:ro worker python tests/marks_gate.py --sandbox
docker compose up -d worker
```

The gate uses a disposable database and temporary artifacts. It covers migration backfill, exact marks/ties, deletion/restoration, CSRF/role separation, fault recovery, superseded workers, correction races and publication, and real isolate execution.

## M7 Python authoring

Rebuild API/web/worker, stop API/worker, run `docker compose run --rm api alembic upgrade head`, then restart services. Migration `20261002_authoring` adds durable generation jobs. Back up the new `authoring_files` volume with PostgreSQL; both API and worker images initialize its owner to UID 10001, mode 700.

Admin → Task Library → draft: select Python checker and save source. `read_input()`, `read_output()`, `read_answer()` return bytes; call `accept()` or `reject()`. Print output, exceptions, missing verdicts, and resource failures block judging instead of awarding zero. Review shows the retained checker source; publication freezes it.

In Generate cases, choose Python/C11/C++17 for the generator and C11/C++17 for the reference, paste sources, choose starting seed/count, and start generation. Each invocation receives seed in `argv[1]`; Python `random` is seeded automatically. Generator stdout is reference stdin; reference stdout is the answer. Keep author programs deterministic. Sources/configuration, seeds, SHA-256 hashes, diagnostics, and checkpoints are retained. Sources are bounded to 64 KiB, inputs/answers to 1 MiB each, combined cases to 16 MiB.

Review generated input/answer previews, then Apply reviewed cases to append to existing draft cases. Publish separately. Editing the draft during generation prevents applying stale results; discard and generate again. One unresolved job per task; failed jobs support retry/discard. Existing manually reviewed cases remain publishable while generation runs. Applied/discarded evidence stays retained; automatic authoring-file cleanup is not implemented.

Generation shares configured sandboxes at lowest priority and yields after each case. Isolates shows Generating work and lease health. Crashes resume checkpoints; three infrastructure faults require admin retry, while confirmed teacher errors fail immediately.

Run the module gate with runtime workers stopped:

```sh
docker compose stop worker
docker compose run --rm -v ./tests:/app/tests:ro -v ./migrations:/app/migrations:ro \
  -v ./alembic.ini:/app/alembic.ini:ro worker python tests/authoring_gate.py --sandbox
docker compose up -d worker
```

The disposable gate verifies real byte helpers/AC/WA/faults, full student output, reproducible Python/C seeds, reference failures, authorization/CSRF, staged apply/publication, lease fencing, bounded retries, and live worker kill/restart recovery. `api python tests/authoring_gate.py` runs its database/API checks without isolate.


## M8 stop, release and exports

Rebuild API/web/worker, stop API/worker, run `docker compose run --rm api alembic upgrade head`, then restart services. M8 adds migrations through `20261005_delete` and protected `export_files` (API UID 10001, mode 700); back it up with PostgreSQL and other artifact volumes.

On a running lab overview, **Stop now** requires confirmation and a reason. It closes new uploads at server time; accepted uploads keep judging. Reopen is allowed only before first release.

After the lab ends, resolve active judging/rejudge/correction jobs before **Release results**. Retry infrastructure faults or exclude attempts with an audited soft deletion. Reused scheduled tests require acknowledgment, including visible post-release corrections. **Hide results** blocks student source/details without undoing past disclosure; first release permanently prevents reopening.

Students open their own submissions from task/lab history while reveal is enabled. Detail pages show escaped source, official marks, retained grading runs and failed-case input/expected/stdout/stderr previews (64 KiB each, labeled when truncated). Binding, ownership and visibility are checked on every read. Network metadata and infrastructure diagnostics remain admin-only.

**Download final CSV** uses official marks and safe spreadsheet cells; XLSX and scoreboards are deferred. **Archive lab** freezes lab/grading edits. **Generate lab ZIP** is separate and includes retained/deleted evidence, PDF versions, revision tests/configurations, marks and audits. `manifest.json` format version 1 records entry sizes/hashes; `snapshot.json` stores byte streams as Base64 objects. Verify the downloaded ZIP against the displayed SHA-256 and keep a saved copy. ZIPs are not server backups and import is unsupported.

Permanent deletion requires an archived lab, a current verified export, saved-copy acknowledgment, typed lab title and audit reason. It preserves global accounts/shared tasks and deletion audits. File failures leave retry records: send authenticated, CSRF-protected `POST /api/admin/labs/<lab-id>/cleanup` to retry. Unreferenced export ZIPs after interrupted/uncertain commits remain protected; M9 will define retention/capacity operations.

```sh
docker compose run --rm -v ./tests:/app/tests:ro api python tests/release_gate.py
```

The disposable M8 gate checks fresh/existing migration paths, stop/version races, upload recovery, release/reuse rules, student binding/ownership/secrecy, retained runs, previews, CSV safety, ZIP hashes/completeness, deletion protections and cleanup recovery. It does not execute student programs.

## M9 acceptance and operations

Automated acceptance passed on October 1, 2026: API p95 33.594 ms overall, at most 36.682 ms per endpoint; 150 representative uploads finished in 63.620 seconds; five light tasks each finished below one second. All module gates passed. Configuration, fixture hashes, timeout measurements, and remaining manual checks are recorded in [context/acceptance-results.json](context/acceptance-results.json).

The API image runs four Uvicorn processes to use multiple CPU cores. Each process keeps the existing 5+5 database connection pool: at most 40 pooled API connections plus four event listeners. PostgreSQL's 200-connection budget also covers the maximum 32 sandbox workers. Password hashing remains bounded to four concurrent operations per API process.

Build current API/web/worker/key-init images before testing. Run backend/frontend checks first, then:

```sh
python scripts/acceptance.py /tmp/cjudge-m9-results.json
```

After module gates have passed, use `--performance-only` to repeat measurements without rerunning those gates. The report explicitly marks module gates as not rerun.

For matched mixed-load comparisons, run each command separately; both use 150 read clients, 150 SSE streams, and 150 upload threads paced over 60 seconds:

```sh
python scripts/acceptance.py /tmp/cjudge-single.json --performance-only --mixed --mixed-labs 1
python scripts/acceptance.py /tmp/cjudge-three.json --performance-only --mixed --mixed-labs 3
```

Mixed-load gates require read p95 ≤300 ms, upload acceptance p95 ≤1 second, all submissions judged correctly, and completion within five minutes. Reports also retain p99, queue/judging times, client schedule lag, resource peaks, and sampled PostgreSQL waits without query text. See [the October 15 report](context/performance-recheck-2026-10-15.md).

Forced process/host termination may prevent cleanup. The report records the disposable project name. Remove only that `cjudge-m9-*` project with `docker compose -p <test-project> -f compose.yaml -f deploy/acceptance.yaml --profile judging --profile setup down --volumes`, then restart normal workers with `docker compose --profile judging up -d worker`. Never run volume deletion against the normal project.

The command temporarily stops running sandbox services to prevent isolate-box conflicts, uses a uniquely named Compose project with fresh volumes, and restores those services on exit. The normal web/API/database stay available. It uses the existing trusted localhost certificate and current sandbox count/memory limit. Database and artifact volumes from the normal project are never mounted. Acceptance containers use internal networks with no external routing or published ports. The host reaches nginx directly through its internal bridge address over verified HTTPS, with localhost Host/Origin. Normal operation needs no internet, but installation/builds may.

The gate runs identity/task/lab/submission/release checks and real isolate, judging, marks, and authoring gates before performance measurement. It uses 170 seeded test sessions/bindings, five deterministic tasks, and ten cases/task. Setup/login is excluded from latency measurement. After populating histories, 150 concurrent clients each issue one request/second for 120 measured requests following warm-up; the four endpoints are lab snapshot, filtered task history, lab history, and individual status. Overall and per-endpoint p95 must be below 300 ms. Five light-load programs must each finish within 30 seconds. A fresh 150-upload burst spans 60 seconds and must finish within five minutes of first acceptance. Fifteen infinite-loop programs measure timeout-heavy behavior separately. All C execution remains inside isolate. JSON results contain no credentials or source code.

Restart checks retain accepted work and grading results; SSE is opened and reconnected through nginx. Module gates verify killed-worker recovery, stale-result fencing, disk-write rollback, missing artifacts, and audited admin actions. A real second-device browser check with WAN disconnected remains a manual release prerequisite: verify certificate trust, login/logout, entry, PDF download, upload, and live announcements while LAN stays connected. Container egress isolation does not establish Wi-Fi reachability or browser trust.

Before each lab, check server time (`timedatectl status`), disk space (`df -h`), Docker volume usage (`docker system df -v`), and Isolates. Reserve the server's DHCP address. Inspect certificate expiry with `openssl x509 -in certs/server.crt -noout -enddate`; renew before expiry using the LAN SAN command, recreate web, and distribute updated public trust. Never share private keys.

Keep at least 20% disk headroom. Estimate storage from attempts and retained rejudges, not student count alone: budget at least 2 MiB per ten-case run for source/diagnostics and database overhead, then add test revisions, PDFs, generation artifacts, ZIP copies, and PostgreSQL WAL. Large checker diagnostics and retained versions need extra allowance. Review capacity before another lab; no automatic cleanup runs.

On storage failure, free space without deleting retained evidence, check volume permissions, restore missing files from a consistent backup if available, and retry delayed jobs from admin. Never convert infrastructure failures to zero marks. Restart worker to recover leases; inspect sanitized Isolates faults and container logs. Stop API/worker before migrations; run migrations before restarting them. Do not run sandbox gates beside runtime workers.

For a consistent manual server backup, stop API/worker writes, dump PostgreSQL, and preserve matching `credential_keys`, `task_files`, `lab_files`, `submission_files`, `authoring_files`, and `export_files` volumes with ownership/permissions intact. Store backups outside the repository and protect credentials/student evidence. Restore the dump and matching artifacts together into a disposable deployment and verify before using them. Automated backup/restore remains out of scope; a lab ZIP alone is insufficient.

The lab admin preserves verified downloaded ZIPs before permanent deletion. Retain teacher authoring evidence and files referenced by database records. Do not blindly prune Docker volumes or protected files. After an interrupted export, unreferenced ZIPs may remain; identify them against export receipts while writes are stopped and preserve them until their status is reviewed. No scheduled retention policy or automatic orphan deletion is implemented.

## M10 Lab Scoreboard

Each admin lab has a **Scoreboard** page. **Visible to participants** defaults off; enabling it reveals live marks/times before release. Participants open only their own submission links; source and case details retain existing release gates. Frozen students still count. Ranking uses total marks descending, then the sum of elapsed acceptance times of positive-score counted tasks ascending, without failed-attempt penalties. Boxes use muted partial/judging/solved/first-solve shades; pending work is provisional.

Update an existing installation:

```sh
docker compose --profile judging stop api worker
docker compose build api web worker
docker compose run --rm api alembic upgrade head
docker compose --profile judging up -d web worker
```

Backend checks: `uv run pytest -q`. Frontend checks: `npm run test --prefix src/frontend` and `npm run build --prefix src/frontend`. The expanded database gate is `tests/marks_gate.py`; it creates/drops its own database and does not execute submitted code:

```sh
docker compose run --rm -e CJUDGE_ALLOWED_HOSTS=localhost,127.0.0.1 -v ./tests:/app/tests:ro api python tests/marks_gate.py
```

## M15 Lab Cancellation

Admin → Lab → Students can cancel or reinstate one student's participation with a reason until archive. Cancellation keeps enrollment, submissions, and lab access, but closes new uploads and removes marks from rankings, first-solve awards, and final CSV. The student sees a private reason; the scoreboard shows an unranked, red-shaded row without scores. Reinstatement does not unfreeze the student or reopen the lab. Pending current-revision judging must finish before released results or final export count again.

## M20 Lab-Owned Marks

Apply migration `20261011_lab_marks` before starting the updated API and worker images. In Admin → Lab → Tasks, set automatic marks when assigning a published revision. Open a task to change its maximum with a reason until archive; official marks update from retained outcomes without a rejudge. Run `tests/marks_gate.py` and `tests/release_gate.py` in disposable databases to check scoring, correction publication, release, and archive behavior.

## M23 TA Accounts and Lab Operations

Admin → TAs creates named TA accounts with admin-set passwords. Assign active TAs from a lab's TAs page. Admin lab/TA pages show account status, current penalties and recent activity in tables; freezes use muted yellow, cancellations red, and reversals green. TAs use the same login form, then search assigned labs by student roll or name. Student pages show binding, penalties, automatic marks and submissions before release; each submission list row and separate detail page shows its question name. Accepted-case streams stay hidden. Archived labs remain readable but actions are locked. Freezing/cancellation can be reversed by the acting TA or an admin; denials appear beside the controls. Browser release rotates the student's global password and ends their sessions. Password reveal opens on one click for the selected student and is audited. Student result visibility is unchanged.

Apply migrations `20261013_ta_accounts` and `20261013_ta_labs` before starting the updated API. The M23 gate creates and drops its own database on a disposable PostgreSQL server:

```sh
CJUDGE_TA_GATE_URL='postgresql+psycopg://USER:PASSWORD@HOST:PORT/postgres' uv run pytest -q tests/test_ta_gate.py
```

## M24 TA Review Marks

Apply migration `20261013_ta_reviews` before restarting the API. Admin → Lab → Tasks sets automatic and TA maxima when adding tasks (TA defaults to `0.00`, disabled); after first release, only positive TA maximum changes remain available. TA → Assigned labs → Student supports claim, suggested marks scaled from settled automatic results, one Save marks action, finalize, release, and original-reviewer reopen. Blank fields are skipped; saving filled marks completes those tasks. Admin → Lab → TA Reviews shows remaining work, automatic/TA/combined totals, claim transfer, reopen, and Needs recheck acknowledgement. Saved marks count immediately and remain provisional until finalization. The final CSV and archive v3 include TA evidence; student marks and scoreboard remain automatic-only.

## M25 Optional Source Restrictions

Apply migration `20261014_source_restrictions` before restarting API and worker images. Admin → Tasks accepts up to 100 distinct entries: case-sensitive ASCII identifiers or the symbols `+`, `-`, `*`, `/`, one per line, on each draft. Publishing fixes the list for that revision; an empty list skips scanning. The judge and admin tester scan submitted C source before compilation. Symbols also block compound and unary uses (including pointer `*`); comments, literals, and header names are ignored. The first banned identifier or symbol gives **Restricted source**, its name and line, zero automatic marks, and no execution. Students see the list on the task page and the rejection reason even when compiler feedback is disabled. The scanner reads direct source tokens; macro expansion and token pasting can bypass this teaching rule. New archives use format v4 and preserve older receipt verification.

Run the disposable database gate with `docker compose run --rm -v ./tests:/app/tests:ro api python tests/ta_review_gate.py`. Run API contract tests with the project development dependencies and a disposable PostgreSQL server. See [TA guide](docs/guides/ta.md).

## M26 C++17 Support

Rebuild API/web/worker/judge images, stop API/worker, apply migration `20261014_cpp17`, then restart services. Existing records and tasks default to C11. In Task Library → Edit draft, select C11, C++17, or both under **Permitted languages** and publish. Student uploads select the compiler by extension: `.c` or `.cpp`; source remains limited to 64 KiB. Tester ZIPs may mix both only when permitted. Language appears in submission/tester details and remains fixed through retries and rejudging. Corrections cannot remove a language used by any retained submission, including deleted/cancelled evidence.

Generators independently support Python/C11/C++17; references support C11/C++17. GCC/g++ run inside isolate with the existing compiler limits (CPU 10 s, wall 30 s, 512 MiB). Workers verify both compiler/execution profiles before reporting healthy at startup. Task exports now use ZIP v2; v1 imports remain C11. Lab archives use v5 with correct source extensions and preserve v1–v4 receipt verification. The self-contained [task-authoring skill](context/lab-task-authoring/SKILL.md) covers both languages, the complete import ZIP format, and generated build/test packages with reference and wrong solutions.

## M30 Lab Task Revisions

Admin → Lab → Tasks shows the assigned revision number. Open a task and use **Task revision**: before start, **Change revision** updates the assignment without rejudging or changing task order/marks; after start, **Change revision and rejudge** requires a reason and starts the existing correction batch. Publish the desired revision in Task Library first. Active corrections and archived labs lock revision changes. No migration is needed; rebuild web to deploy this control.

Run `docker compose run --rm judge python tests/cpp17_gate.py` for real isolated C++17 checks, and `docker compose run --rm -v ./migrations:/app/migrations:ro -v ./alembic.ini:/app/alembic.ini:ro worker python tests/tester_gate.py --sandbox --cpp` for its disposable-database tester gate. API contracts are `tests/test_cpp17_api.py` with development dependencies and `CJUDGE_TA_GATE_URL` pointing to PostgreSQL where temporary databases may be created.


## M31 Staff Marks

Admin lab/student/task marks boxes and assigned-TA student marks show automatic and TA marks with maxima, automatic/TA/combined totals, and the final reviewer or current assigned TA. Missing TA marks say **Not marked**. Unfinished reviews, pending judging, and **Needs recheck** remain visible; cancelled participation has no totals. Labs without TA marking keep the simpler table. Student results and scoreboard stay automatic-only.

No migration is needed; rebuild API and web to deploy. Review with a TA-enabled lab: compare unmarked, saved-zero, unfinished, and finalized reviews; reopen/transfer a review; change a TA maximum; trigger a recheck; verify cancelled totals and best-submission links. API tests in `tests/test_ta_review_api.py` use `CJUDGE_TA_GATE_URL` and create/drop only temporary databases.


## M32 Replace a Task Draft from ZIP

Task Library → open an existing task → **Edit draft** → **Replace draft from task ZIP**. Save or clear unsaved edits first, select a task ZIP, then confirm replacement of all draft settings and cases. Review the imported draft and publish explicitly. Published revisions, lab assignments, and marks stay unchanged; use the lab revision controls separately to adopt a published replacement.

Use the same ZIP v1/v2 format as task import/export: `manifest.json` and consecutive `cases/N.in` / `cases/N.out` pairs, up to 17 MiB uploaded. Optional settings omitted from the ZIP reset to defaults. **Replace cases from ZIP** still accepts only flat case pairs and changes cases alone. Stale drafts return a conflict; reload before retrying. Older generated cases cannot apply after replacement.

No migration is needed; rebuild API and web when deploying. API coverage is in `tests/test_task_replace_api.py`, using development dependencies and `CJUDGE_TA_GATE_URL` for disposable PostgreSQL databases.

## Credentials CSV and per-lab IP blocks (M34–M35)

- **Admin → Labs → lab → Students → Import roster or credentials CSV:** upload the CSV exported from Students directly. Only `roll_number` and `name` are required; additional columns are ignored. Existing passwords are preserved.
- **Admin → Labs → lab → Overview → Blocked student IPs:** enter one IPv4 or IPv6 address per line and save. Clear the list and save to unblock. Changes work during running labs and apply to subsequent student requests and live connection revalidation. Blocks use the IP observed by cJudge; a shared proxy address may represent several PCs.

For an existing installation, rebuild the API, web and worker images, stop API/worker, run `docker compose run --rm api alembic upgrade head`, then restart with `docker compose --profile judging up -d web worker`. Migration `20261126_blocked_ips` defaults existing labs to no blocked IPs.

### M36 network monitoring

Run the database upgrade and rebuild the API and web images before use. Enable **Require original client IP** before starting a lab. Confirm that two lab PCs show distinct addresses in the roster. A shared proxy can hide changes.

The open lab page sends a small check every 10 seconds. **Lab → Students → Network** filters the roster. Open a student for the incident timeline. A verified IP change signs the student out and locks that lab. **Unlock access** requires an admin reason and keeps the original IP, browser and password. To change PCs, unlock first, then release the browser and provide the new password.

Gaps of 30 seconds or more appear in history. Review alerts cover two minutes without contact or three gaps within 15 minutes. Five gaps starting within 30 seconds suggest a shared outage. Submissions within 60 seconds of reconnection carry a warning. These indicators do not change marks. Closing or suspending a tab can cause gaps. cJudge cannot observe alternate addresses that never reach it.

For the disposable load test, run `python scripts/acceptance.py --performance-only --mixed --mixed-labs 1 --keep-live --heartbeats`. Omit `--heartbeats` for comparison. Both runs share host resources with any active services.
