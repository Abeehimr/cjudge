# cJudge

**An offline judge for C and C++ programming labs.**

Students open a browser on the lab network, read the tasks and submit code. cJudge compiles it, runs it against your test cases in a sandbox, and keeps the marks. It runs on one Linux server, and labs need no internet.

![Lab scoreboard with ranks, marks and solve times for each task](docs/imgs/admin-scoreboard.png)

## Used in real labs

In its first term, October to December 2026, cJudge ran 8 graded university labs:

- **6,700+ submissions** from **135 students**
- **120,000+ test case runs**
- **39 tasks**, with up to 107 students submitting in one lab
- **10 TAs** reviewing and marking

It is also load tested with 150 simulated students at once.

## Features

**For students**
- Read tasks and submit `.c` or `.cpp` files from the browser
- See status, compiler errors and announcements live
- Review source, marks and failed test cases after release

**For teachers**
- Reuse tasks across labs, with pasted, uploaded or generated test cases
- Score all-or-nothing or by test cases passed, with exact, token or Python checkers
- Schedule, extend, stop and reopen labs
- Fix a task mid-lab and rejudge everyone
- Give TAs their own accounts, review pages and marks
- Show a live scoreboard, export marks as CSV, archive a lab as ZIP

**For fair labs**
- Run every program in a sandbox with no network and with time and memory limits
- Tie each student to one browser, and optionally one IP address
- Freeze a student, block a computer, and keep a log of staff actions

## Screenshots

Names, roll numbers and IP addresses are made up.

**Labs**

![All labs with their status, start time and deadline](docs/imgs/admin-labs.png)

**A task**

![Task page with statement, limits and sample input and output](docs/imgs/admin-task.png)

**Submissions, live during a lab**

![Submission list with passed, partial, failed and compile error results](docs/imgs/admin-submissions.png)

**A graded submission**

![Submission with source code, marks and a result for each test case](docs/imgs/submission-details.png)

**A failed test case, after results are released**

![Failed test case comparing input, expected output and actual output](docs/imgs/WA-case.png)

**TA marks next to automatic marks**

![TA review list with automatic, TA and combined marks](docs/imgs/admin-reviews.png)

**Task library**

![Reusable tasks with their number of test cases](docs/imgs/admin-library.png)

## How it works

```mermaid
flowchart LR
    Browser -->|HTTPS| Web[nginx + React]
    Web --> API[FastAPI]
    API <--> DB[(PostgreSQL)]
    DB <--> Worker[Judge worker]
    Worker --> Sandbox[isolate sandbox]
```

A submission is saved first, then queued. A worker picks it up, compiles it, runs each test case in the sandbox and stores the result. More in [Architecture](docs/architecture.md).

---

## Contents

Run all commands from this folder. New here? Start with [Install](#install).

**Use it**
- [Daily commands](#daily-commands)
- [Before a lab](#before-a-lab)
- [Fix a problem](#fix-a-problem)

**Set it up**
- [Install](#install)
- [Open it to the lab network](#open-it-to-the-lab-network)
- [Add sandboxes](#add-sandboxes)

**Look after it**
- [Update](#update)
- [Back up](#back-up)
- [Restore](#restore)

**Guides:** [Admin](docs/admin.md) · [TA](docs/ta.md) · [Student](docs/student.md) · [Writing tasks](docs/task-authoring.md) · [Architecture](docs/architecture.md) · [Development](docs/development.md)

---

## Daily commands

```sh
# Start
docker compose --profile judging up -d

# Stop (keeps all data)
docker compose --profile judging down

# Show what is running
docker compose --profile judging ps

# Check the site works
sh scripts/smoke.sh

# Watch logs (Ctrl+C to leave)
docker compose --profile judging logs -f api worker web

# Restart the judge
docker compose --profile judging restart worker

# Change the admin password
docker compose run --rm api python -m cjudge.identity reset-admin
```

> **Never add `-v` or `--volumes` to `down`.** It deletes all accounts, labs and marks.

## Before a lab

```sh
# Site works
sh scripts/smoke.sh

# Server clock is right (deadlines use it)
timedatectl status

# At least 20% of the disk is free
df -h

# Certificate has not expired
openssl x509 -in certs/server.crt -noout -enddate
```

Then submit a test program from a lab computer, and check **Admin → Isolates** is healthy.

## Fix a problem

**Submissions stay Queued**
Start cJudge again with the start command above.

**Judging delayed**
Read the worker logs, fix the cause, then click **Retry judging** on the submission.

**Worker does not start**
Give it more memory. See [Add sandboxes](#add-sandboxes).

**Site does not open from another computer**
Redo [Open it to the lab network](#open-it-to-the-lab-network).

**Certificate warning**
Install `certs/server.crt` on that computer.

**"Too many wrong passwords"**
The student waits for the time shown (1 minute at most), or you reset the password, which unlocks the account at once.

**Student is locked out of a lab**
**Admin → Labs → lab → Students → Release browser**, then give them the new password.

**Disk is full**
Free space elsewhere. Do not prune Docker volumes.

---

## Install

Needs Linux, Docker with Compose, OpenSSL and curl. Do this once.

**1. Create the settings file**

```sh
cp .env.example .env
```

Edit `.env`:

- `POSTGRES_PASSWORD`: a long random string of letters and digits
- `CJUDGE_UID`: the output of `id -u`
- `CJUDGE_GID`: the output of `id -g`

**2. Build**

```sh
# HTTPS certificate
sh scripts/create-cert.sh localhost

# Images
docker compose --profile judging --profile setup build

# Key that encrypts student passwords
docker compose run --rm key-init
```

**3. Set up the database**

```sh
docker compose up -d db

# Repeat until it says "accepting connections"
docker compose exec -T db pg_isready -h 127.0.0.1 -U cjudge -d cjudge

# Create the tables
docker compose run --rm api alembic upgrade head

# Choose the admin password
docker compose run --rm api python -m cjudge.identity create-admin
```

**4. Start**

```sh
docker compose --profile judging up -d
```

Open <https://localhost:8443> and sign in as `admin`.

## Open it to the lab network

Replace `<SERVER_IP>` with the server's address. Find it with `ip -4 route`.

**1. Edit `.env`**

```dotenv
CJUDGE_BIND_ADDRESS=0.0.0.0
CJUDGE_ALLOWED_HOSTS=localhost,127.0.0.1,<SERVER_IP>
```

**2. Apply it**

```sh
# New certificate (replaces the old one)
sh scripts/create-cert.sh <SERVER_IP> 'DNS:localhost,IP:127.0.0.1,IP:<SERVER_IP>'

# Restart with the new settings
docker compose --profile judging up -d --force-recreate web api worker

# Check
sh scripts/smoke.sh https://<SERVER_IP>:8443 http://<SERVER_IP>:8080
```

**3. Set up the network**

- Reserve the server's address in the router, so it does not change.
- Allow TCP 8080 and 8443 from the lab network only.
- Install `certs/server.crt` as trusted on each lab computer.
- Never share `certs/server.key`.

## Add sandboxes

More sandboxes judge more programs at once. Allow at least 768 MiB for each.

Edit `.env`:

```dotenv
CJUDGE_SANDBOX_INSTANCES=2
CJUDGE_JUDGE_MEMORY_LIMIT=2g
```

```sh
docker compose --profile judging up -d --force-recreate api worker
```

---

## Update

Not during a lab. [Back up](#back-up) and get the new code first.

```sh
docker compose --profile judging --profile setup build
docker compose --profile judging stop api worker
docker compose run --rm api alembic upgrade head
docker compose --profile judging up -d
sh scripts/smoke.sh
```

## Back up

Not during a lab: the site pauses while this runs.

```sh
# Backup folder
B="$PWD/backups/$(date +%Y%m%d-%H%M)"
mkdir -p "$B" && chmod 700 backups "$B"

# Pause the site
docker compose --profile judging stop api worker

# Save the database, files and settings
docker compose exec -T db pg_dump -U cjudge -Fc cjudge > "$B/database.dump"
docker compose run --rm --no-deps -T --user root -v "$B:/backup" api \
  tar -C /var/lib -czf /backup/files.tar.gz cjudge cjudge-tasks cjudge-labs cjudge-submissions cjudge-authoring cjudge-exports
cp .env "$B/env"

# Resume
docker compose --profile judging start api worker
```

Copy the folder to another disk. It holds passwords and student work, so keep it private.

A lab ZIP from the admin page is not a backup.

## Restore

> **This deletes all current data.**

On a new server, first copy `env` from the backup to `.env`, then do Install step 2 without `key-init`.

```sh
# Backup folder
B="$PWD/backups/<FOLDER>"

# Delete current data
docker compose --profile judging --profile setup down --volumes

# Start an empty database
docker compose up -d db

# Repeat until it says "accepting connections"
docker compose exec -T db pg_isready -h 127.0.0.1 -U cjudge -d cjudge

# Load the database
docker compose exec -T db pg_restore -U cjudge -d cjudge --exit-on-error < "$B/database.dump"

# Load the password key
docker compose run --rm --no-deps -T -v "$B:/backup:ro" key-init \
  tar -C /var/lib -xzf /backup/files.tar.gz cjudge

# Load the files
docker compose run --rm --no-deps -T --user root -v "$B:/backup:ro" api \
  tar -C /var/lib -xzf /backup/files.tar.gz cjudge-tasks cjudge-labs cjudge-submissions cjudge-authoring cjudge-exports

# Start
docker compose --profile judging up -d
```
