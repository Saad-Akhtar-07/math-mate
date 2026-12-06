# Math Mate schema

The checked-in SQL files in `supabase/migrations/` are the schema source of truth. Math Mate uses one Supabase PostgreSQL database. The React app never receives PostgreSQL or Supabase secret credentials.

## Identity and ownership

Supabase Auth owns email addresses, password hashes, email verification, password recovery and login sessions. `math_mate.users` is the application profile table. A production row uses the verified `auth.users.id` UUID as both `users.id` and `users.auth_user_id`.

FastAPI verifies the Supabase access JWT and derives `user_id` from its `sub` claim. The browser never chooses an owner ID. Drafts, tutor sessions, learning events, mastery and AI usage all use `user_id`. Private tables remain in the server-only `math_mate` schema and are not exposed through the Supabase Data API.

The migration `20261118000000_supabase_auth_users.sql` intentionally removes all pre-launch guest activity, renames the ownership model from learners to users, and drops custom browser sessions. It does not delete `questions` or `question_parts`. Run `python -m backend.scripts.reset_user_data --apply` before applying that migration so private solution images are removed from Storage while their object keys still exist.

## Question bank

`math_mate.questions` holds one row per curated source question. Stable source IDs are preserved, and complete nested question and collection documents remain in JSONB. `math_mate.question_parts` projects stable answerable leaf IDs for foreign keys. Source JSON under `data/` remains authoritative and `backend/scripts/import_questions.py` performs repeatable upserts.

## Solution photos

`solution_files` rows are durable Storage intents: `pending` before the object is written, `ready` once attached, `deleting` while cleanup removes the object. A removed draft page sets `response_attachments.removed_at`; later pages move up one slot so positions stay 1 to n. Straight after a page is removed or a primary visual is replaced, the API deletes that draft's unused objects in the background, then sweeps a small batch of everything else that is removable. A file is removable when no active attachment or submission uses it and it is `deleting`, older than 24 hours, or `ready` with `updated_at` no later than its latest removal. Uploading the same photo again stamps `updated_at` with `clock_timestamp()`, so a re-added page is never deleted underneath the upload. Deleting a file row removes its attachment rows by cascade, so removing an already-gone page returns the draft unchanged.

`storage_deletions` (migration `20261206010000_storage_deletion_queue.sql`) records the bucket and key of any `solution_files` row deleted by a cascade, such as account deletion, so cleanup can still remove the object. Rows deleted by cleanup itself are in state `deleting` and are not queued.

## Visual answers

`student_responses.visual_answer` stores the student's current structured graph or diagram overlay. It contains versioned vector objects, never image bytes. The matching rendered preview and any photographed working remain private `solution_files`; attachment roles distinguish the single primary visual answer from supporting pages. The primary attachment also records `visual_source`: an uploaded photo is authoritative in photo mode, while a fresh canvas rendering must match canvas mode.

The canvas keeps a drawing small enough to save: freehand strokes are simplified, marks stay inside the plotting area, and it stops adding marks before the 120-object and 100,000-character limits. A circle drawn on a graph also records `radius_x` and `radius_y` in axis units, and the Marker's evidence states whether coordinates are graph axis units or diagram view-box units. While a photo is the answer, `objects` is empty and any earlier drawing is kept in `canvas_draft`, which is never marked.

Submitting freezes the text, visual JSON, question projection, attachment roles and visual source in `response_submissions` and `submission_attachments`. The Marker receives that immutable attempt. `unreadable`, `off_topic` and `needs_review` results have no marks and create no learning evidence.

## Assessment jobs

`assessments` is both the durable marking-job record and the result source of truth. The API commits a `pending` row before it publishes only that row's UUID to the task broker. A worker atomically changes `pending` to `processing`, so duplicate delivery cannot make a second AI request. It releases the database connection during the model call, then commits the validated mark, feedback and the tutoring-context snapshot in a short transaction. The browser polls one owner-scoped assessment row and displays the mark only after that authoritative transaction commits; it never presents a result that might fail to save.

For a marked result, `finalization_status` then moves through `pending` to `completed` in a second transaction that writes learner evidence, BKT projections and tutor-session state. That transaction is idempotent and locks the assessment, while existing unique evidence keys prevent double counting. Celery acknowledges the job only after finalization. A finalization retry sees the already-completed assessment and cannot make another model call. If a learner messages the tutor during the short gap, the tutor first completes or waits for finalization so it never reads stale BKT memory. Unreadable and needs-review results produce no learning evidence and are final immediately.

Redis/Celery is transport, not a second database and not a result store. A broker publication failure records `queue_unavailable`, makes the unchanged attempt retryable and does not silently run a paid call inside the API process. A claimed job that outlives the worker time limit becomes visibly retryable after three minutes. A queued job that no worker has claimed becomes retryable after `MATH_MATE_ASSESSMENT_QUEUE_TIMEOUT_SECONDS` (10 minutes by default in Celery mode, three minutes inline), and a worker never claims a job after it has been reported as interrupted. A job that never reached the model (`run_count = 0`) is retryable even for visual answers. The compatibility `wait=true` path may mark inline for controlled debugging, while the Docker architecture uses queued execution.

Migration `20261130000000_assessment_queue_error.sql` adds the safe queue-failure state. Migration `20261130010000_assessment_finalization.sql` adds the durable projection state and recovery index. No table or student data is duplicated.

## Learner memory and model evaluation

`learning_events` is the append-only evidence record. `bkt-context-time-v2` is the active learner model, read by the tutoring policy and by the student's dashboard projection (skill levels, focus area and suggested question). A new user has no `bkt_states` rows; the first reliable Marker attempt begins that outcome at the versioned `P(L0) = 0.5` prior, and each later marked attempt updates the user's own state online. Ordinary tutor chat never changes skill mastery.

The student's all-topics summary (`GET /api/v1/me/overview`) is a read-only projection as well: per-topic totals from the latest check of each part, topic levels from trusted `bkt_states`, the calendar days with saved work or a check (grouped by the browser's UTC offset, for the practice streak), and catalogue misconceptions observed in `learning_events` more often than they were resolved. It stores nothing and returns no answer text.

`bkt_states` holds rebuildable projections keyed by user, outcome and model version. `bkt-shadow-v1` remains the standard research baseline: it accepts only independently completed, marked outcome observations. The active contextual model updates from three contexts already established when an assessment is created: `independent`, `assisted`, and `after_solution`. A score of `1` is correct and any lower score is incorrect. Unmarked work does not enter either model.

The contextual model uses one pooled, explicitly unfitted parameter set for all skills. Independent and assisted attempts have separate guess, slip and learning probabilities. A shown solution deliberately skips the correct/incorrect Bayesian observation—the repeated answer is not proof of mastery—but applies a small learning transition because an explanation can still teach. In v2 that transition applies once per user, outcome and question part; repeat after-solution submissions leave mastery unchanged. Before each interaction, the model applies a mastered-to-unmastered forgetting transition selected by elapsed time: 0–15, 16–30, 31–60, or over 60 days. These boundaries and probabilities belong to the model version; future tuning must create a new version rather than rewriting old results.

On its first new interaction for an outcome, the contextual model replays earlier append-only attempt events in chronological order. Historical evidence weight maps to the existing contexts: `1.0` independent, `0.5` assisted and `0.25` after solution. Replay initializes state only; it never manufactures retrospective forecasts. This avoids giving the weighted evaluation baseline a historical advantage while still ensuring that every scored forecast was genuinely made before its result was known.

`bkt_updates` is the audit trail for contextual transitions. It records the context, observed result, whether that result was used as mastery evidence, elapsed days, forgetting bucket and probability, and mastery before and after each stage. It contains no student answer text. When the tutor or the dashboard reads a profile, elapsed-time forgetting is projected from the stored state without writing a new event. Confidence is based on diagnostic Marker observations; every reader trusts a state only from two observations, so one attempt neither changes the starting help level nor gives the student a skill level.

`user_outcome_state` is the old weighted projection. It is still rebuilt after Marker attempts solely so the existing experiments remain reproducible; no runtime tutoring component reads it. `learner_model_predictions` holds forecasts for independent marked attempts, recording the weighted baseline and each BKT version before the result. Rows with `bkt_evidence_count_before = 0` measure cold start; larger counts measure personalized follow-up behaviour. Brier score and log loss compare versions offline.

`python -m backend.scripts.rebuild_context_bkt_states --apply` rebuilds active contextual states for existing accounts from `learning_events`. It does not create rows for users without attempts and does not manufacture past predictions or update-audit rows. Migration `20261205000000_bkt_context_time_v2.sql` only updates the table comment; run the rebuild once after deploying v2.

## Tutoring bandit decisions

`tutor_bandit_decisions` (migration `20261206000000_tutor_bandit_decisions.sql`) logs Phase 2 of `docs/tutoring-policy-plan.md`. The policy rules choose the help level; when `MATH_MATE_BANDIT=on`, a bandit chooses between two equal-help approaches at levels 1–4. Each row records the turn, session and user, the Marker result and mistake index the help was about, the level, the BKT skill category and mistake type, both approaches, the one chosen and the exact chance it had (`chance`, kept between 0.2 and 0.8 for inverse-probability weighting), and the bandit and policy versions. It contains no student text.

A row stays open until the student's next turn or next Marker result closes it, once: with a score of 0, 0.5 or 1 (`score_source` `listener` or `marker`), or without a score when nothing reliable can be scored. A partial unique index allows at most one open row per session. The tutor closes the previous row and logs the new one in the same statement that saves the reply, so the bandit adds no round trip. Marker scoring happens during assessment finalization, inside the transaction that advances the tutor session. Rows are otherwise never changed.

`data_source` separates `real` students, Phase 3 `simulated` students and `test` traffic: the fake AI provider, and team accounts listed in the server-only `MATH_MATE_BANDIT_TEST_USERS`. The scoreboard is rebuilt on each turn from scored `real` rows of the current `bandit_version`. Test rows are never learned from. With the switch off, no rows are written and turns keep the `policy-v4` label, but an already-open row is still scored.

## Applying changes

Create a new numbered SQL migration for every schema change. Do not edit an applied migration or change the remote schema only through the dashboard.

```powershell
python -m backend.scripts.migrate
python -m backend.scripts.migrate --apply
python -m backend.scripts.import_questions --apply
```

Database integration tests use rollback-only transactions and the fake AI provider. Routine tests must never contact a paid model.
