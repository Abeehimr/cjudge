<div align="center">

# cJudge

**An offline judge for C and C++ programming labs**

Students submit from the browser. cJudge compiles, tests and marks their code in a sandbox.<br>
One Linux server. No internet needed during labs.

<img src="https://img.shields.io/badge/Python-3.14+-3776AB?logo=python&logoColor=white" alt="Python 3.14+">
<img src="https://img.shields.io/badge/FastAPI-backend-009688?logo=fastapi&logoColor=white" alt="FastAPI backend">
<img src="https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=white" alt="React 19">
<img src="https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL 17">
<img src="https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white" alt="Docker Compose">

[**Install**](#install) · [**Daily commands**](#daily-commands) · [**Fix a problem**](#fix-a-problem) · [**Guides**](#guides)

<img src="docs/imgs/admin-scoreboard.png" width="850" alt="Lab scoreboard with ranks, marks and solve times for each task">

</div>

## Used in real labs

In its first term, October to December 2026, cJudge ran 8 graded university labs.

<div align="center">

| 6,700+ | 135 | 120,000+ | 39 | 10 |
| :---: | :---: | :---: | :---: | :---: |
| submissions | students | test case runs | tasks | TAs |

</div>

Up to 107 students submitted in one lab. It is also load tested with 150 simulated students at once.

## Features

<table>
<tr>
<td width="33%" valign="top">

**For students**

- Read tasks and submit `.c` or `.cpp` files in the browser
- See status, compiler errors and announcements live
- Review source, marks and failed test cases after release

</td>
<td width="34%" valign="top">

**For teachers**

- Reuse tasks; paste, upload or generate test cases
- Exact, token or Python checkers, with full or partial marks
- Fix a task mid-lab and rejudge everyone
- TA accounts, reviews and marks
- Live scoreboard, CSV marks and ZIP archives

</td>
<td width="33%" valign="top">

**For fair labs**

- Sandbox with no network and strict time and memory limits
- One browser per student, and optionally one IP address
- Freeze a student or block a computer
- A log of staff actions

</td>
</tr>
</table>

## Screenshots

<table>
<tr>
<td width="50%" valign="top">

**Labs**<br>
Every lab with its status and times

<img src="docs/imgs/admin-labs.png" alt="Labs: Every lab with its status and times">

</td>
<td width="50%" valign="top">

**Task page**<br>
Statement, limits and samples

<img src="docs/imgs/admin-task.png" alt="Task page: Statement, limits and samples">

</td>
</tr>
<tr>
<td width="50%" valign="top">

**Live submissions**<br>
Results arrive as students submit

<img src="docs/imgs/admin-submissions.png" alt="Live submissions: Results arrive as students submit">

</td>
<td width="50%" valign="top">

**TA review**<br>
TA marks next to automatic marks

<img src="docs/imgs/admin-reviews.png" alt="TA review: TA marks next to automatic marks">

</td>
</tr>
<tr>
<td width="50%" valign="top">

**Graded submission**<br>
Source, marks and every test case

<img src="docs/imgs/submission-details.png" alt="Graded submission: Source, marks and every test case">

</td>
<td width="50%" valign="top">

**Task library**<br>
Reusable tasks with test cases

<img src="docs/imgs/admin-library.png" alt="Task library: Reusable tasks with test cases">

</td>
</tr>
</table>

<sub>Names, roll numbers and IP addresses are made up.</sub>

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

## Guides

- [**Admin**](docs/admin.md): run a lab from start to finish
- [**TA**](docs/ta.md): review and mark submissions
- [**Student**](docs/student.md): sign in, submit and read results
- [**Writing tasks**](docs/task-authoring.md): test cases, generators and checkers
- [**Architecture**](docs/architecture.md): services, data and rules
- [**Development**](docs/development.md): tests and changes

---

# Run it

Run all commands from this folder. New here? Start with [Install](#install).

**Every day:** [Daily commands](#daily-commands) · [Before a lab](#before-a-lab) · [Fix a problem](#fix-a-problem)<br>
**Set up:** [Install](#install) · [Lab network](#open-it-to-the-lab-network) · [Add sandboxes](#add-sandboxes)<br>
**Look after:** [Update](#update) · [Back up](#back-up) · [Restore](#restore)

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

> [!CAUTION]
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

| Problem | What to do |
| --- | --- |
| **Submissions stay Queued** | Start cJudge again with the start command above. |
| **Judging delayed** | Read the worker logs, fix the cause, then click **Retry judging** on the submission. |
| **Worker does not start** | Give it more memory. See [Add sandboxes](#add-sandboxes). |
| **Site does not open from another computer** | Redo [Open it to the lab network](#open-it-to-the-lab-network). |
| **Certificate warning** | Install `certs/server.crt` on that computer. |
| **"Too many wrong passwords"** | The student waits for the time shown (1 minute at most), or you reset the password, which unlocks the account at once. |
| **Student is locked out of a lab** | **Admin → Labs → lab → Students → Release browser**, then give them the new password. |
| **Disk is full** | Free space elsewhere. Do not prune Docker volumes. |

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

> [!CAUTION]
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
