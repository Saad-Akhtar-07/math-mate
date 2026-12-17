# Math Mate backend

Run the commands below from the repository root. Server credentials stay in the root `.env`; configuration resolves that path independently of the working directory.

## Layout

```text
backend/
  app/
    main.py                  FastAPI assembly, middleware and connection-pool lifecycle
    api/
      router.py              One place that assembles all HTTP route modules
      dependencies.py        Supabase JWT authentication and private-response headers
      routes/                HTTP endpoints and request validation
    core/config.py           Environment configuration and project-root paths
    db/connection.py         PostgreSQL connections and API connection pool
    middleware/              Upload request-size limits
    repositories/            Shared queries for draft and submitted image metadata
    schemas/                 Validated request models
    services/                Questions, drafts, submissions, uploads, Storage, marking jobs,
                             tutor turns and learner memory (transactions and ownership)
    tasks/                   Small Celery entry points for queued marking jobs
    celery_app.py            Queue and worker safety settings
    tutoring/                Pure marking and tutoring logic: part context, mark-scheme rules,
                             Marker, Observer, policy, Composer, leak guard, learner model,
                             catalogue/ (all 150 outcomes, skill aliases, and misconceptions for Topics 1-9)
    ai/                      The only code that calls a model: gateway (budget ledger, no
                             retries), DeepSeek and fake providers, prices, versioned prompts
  scripts/                   Administrative command-line tools
  tests/                     Unit tests, opt-in database tests and opt-in live AI gates (tests/live)
```

Routes delegate to services. Services own transaction boundaries so a draft update or submission snapshot commits as one operation. Shared image queries live in `repositories/`; private Storage access and compression stay in separate service modules. Administrative tools import these packages normally and run with `python -m`.

Each layer imports only the layers below it: routes → services → tutoring → ai. `tutoring/` never opens a database connection, and services never hold a connection during a model call.

## AI marking and tutoring

`MATH_MATE_AI_PROVIDER` defaults to `off`. Set it to `fake` for free local development: marking, streamed tutor replies and learner memory all work with deterministic responses. Set `deepseek` only when paid calls are intended, and keep the daily caps in `.env` small. Read the paid-AI budget rules in `AGENTS.md` before any live request.

`MATH_MATE_AUTO_GUIDANCE` (default `on`) lets the tutor speak first after a checked attempt that lost marks, at the help level the policy picks for that student. It makes at most one extra tutor reply per attempt and never gives a worked step or the solution unasked. Apply migration `20261216000000_tutor_auto_guidance.sql` first; set it to `off` to go back to help only on request.

`MATH_MATE_BANDIT` (default `off`) switches on the tutoring bandit, which chooses between two equal-help teaching approaches and learns from the student's next attempt. It makes no AI calls. Turns with the fake provider, and team accounts listed in `MATH_MATE_BANDIT_TEST_USERS`, are logged as test data and never learned from. See `docs/tutoring-policy-plan.md`, Phase 2.

```powershell
.\.venv\Scripts\python.exe -m backend.scripts.evaluate_marker          # replay recorded outputs (free)
.\.venv\Scripts\python.exe -m backend.scripts.evaluate_marker --fake   # check the pipeline (free)
```

Live gates G1–G3 in `tests/live/` each make one bounded request. They skip unless `MATH_MATE_LIVE_AI_TEST=1` and `MATH_MATE_AI_PROVIDER=deepseek` are set, and they must only be run after the owner approves that batch.

## Start the API

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload --host 127.0.0.1 --port 8000
```

Render uses `backend/` as its working directory and starts `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Existing environment settings and API URLs continue to apply.

## Local production-shaped stack

Docker Compose runs one built backend image in two roles: `api` receives HTTP requests and `worker` marks queued assessments. Redis is only the task broker. Supabase PostgreSQL remains the sole database and the authoritative source for job status and results; no student data is copied into another database. Tutor chat remains on the API because its reply streams over the open HTTP connection.

After validation, the worker commits the authoritative mark in a short transaction so targeted status polling can show it promptly. The same task then finalizes learning events, BKT projections and tutor state in an idempotent transaction before acknowledging the queue message. Finalization retries never call the model again, and tutor requests wait at the finalization barrier rather than reading stale memory.

Before the first start, fill the root `.env` and apply checked-in migrations from the host:

```powershell
.\.venv\Scripts\python.exe -m backend.scripts.migrate
.\.venv\Scripts\python.exe -m backend.scripts.migrate --apply
docker compose up --build -d
docker compose ps
docker compose logs -f api worker
```

The browser still calls `http://127.0.0.1:8000`; Docker publishes the same port, so the frontend API URL does not change. For free local testing, set `MATH_MATE_AI_PROVIDER=fake` before starting the stack. A configured paid key is never sufficient reason to run a live AI check.

The default local connection budget is explicit: the API pool uses `MATH_MATE_DB_POOL_SIZE` connections (3 unless `.env` sets it) and each of the `MATH_MATE_WORKER_CONCURRENCY` worker processes (2 by default) uses at most 1. The Supabase pooler allows 15 connections in total, shared by every teammate and hosted copy using the project, so keep 2 for development and raise it (8 suits a class) only when one backend is running. A worker that cannot connect at startup tries again on each job instead of needing a restart. Marking jobs mostly wait on the model, so worker processes are cheap (about 50 MB each) and are what lets a class submit at once without queueing; a synthetic 30-student burst took a median 50 s to mark with 2 processes and 11 s with 10. Keep `API replicas × API pool + worker concurrency × worker pool` within the Supabase plan's pooler allowance. Stop the stack without deleting the Redis volume with:

```powershell
docker compose down
```

The same image can later run as separate API and worker services on AWS. Redis can move to a managed broker without changing the HTTP API or Supabase schema; the message contains only an assessment UUID, and duplicate delivery is safe because a worker atomically claims only a pending row.

## Administrative tools

```powershell
.\.venv\Scripts\python.exe -m backend.scripts.check_db
.\.venv\Scripts\python.exe -m backend.scripts.check_auth_config
.\.venv\Scripts\python.exe -m backend.scripts.check_auth_schema
.\.venv\Scripts\python.exe -m backend.scripts.import_questions
.\.venv\Scripts\python.exe -m backend.scripts.migrate
.\.venv\Scripts\python.exe -m backend.scripts.reset_user_data
.\.venv\Scripts\python.exe -m backend.scripts.setup_storage
.\.venv\Scripts\python.exe -m backend.scripts.cleanup_storage
.\.venv\Scripts\python.exe -m backend.scripts.sync_outcomes
```

`tests/test_question_files.py` is the acceptance gate for every JSON question file below `data/`. It checks file names, topic placement, IDs, outcome codes, controlled skills, marks, mark-scheme entries, prompt blocks and response types, and names the exact part and rule when something is wrong. Run it after adding an extracted paper.

`sync_outcomes` regenerates `app/tutoring/catalogue/outcomes.json` from the official outcomes in `frontend/src/data/syllabus.js`, keeping skill aliases. Run it with `--apply` after changing syllabus outcomes.

Supabase PostgreSQL is the only database. The API, tests, migrations and imports all use the `SUPABASE_DB_*` settings.

Import, migration and cleanup commands default to validation or a read-only plan. Add `--apply` to write reviewed changes. Storage setup checks the private bucket by default; `--apply` creates it if needed. SQL migrations remain in `supabase/migrations/`, and curated question JSON remains in `data/` at the repository root.

See [the database schema guide](../docs/schema.md) for schema decisions, authentication ownership and migration steps.

## Checks

```powershell
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest backend/tests
```

Image and Storage unit tests run locally. Database integration tests skip unless `MATH_MATE_TEST_DB=1`; they use the configured database with rollback-only transactions and a fake object store. Use a development database for these checks.

```powershell
$env:MATH_MATE_TEST_DB = '1'
.\.venv\Scripts\python.exe -m pytest backend/tests
```
