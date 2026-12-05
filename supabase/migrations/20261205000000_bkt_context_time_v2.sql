-- bkt-context-time-v2 replaces v1 as the active learner model. No table changes:
-- states and audit rows are keyed by model version, so v1 rows stay untouched and
-- reproducible. Run `python -m backend.scripts.rebuild_context_bkt_states --apply`
-- once after deploying so existing accounts get v2 states from their evidence.

comment on table math_mate.bkt_states is
    'Versioned per-user BKT skill states. The version named by the backend CONTEXT_MODEL_VERSION (bkt-context-time-v2 since 2026-12-05) is the active learner model.';
