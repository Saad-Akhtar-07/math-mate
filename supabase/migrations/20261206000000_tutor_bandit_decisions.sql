-- Phase 2 of docs/tutoring-policy-plan.md. The rules choose the help level; a
-- bandit chooses between two equal-help approaches at that level (1-4). Each row
-- is one bandit choice with the chance it had of being chosen, so approaches can
-- be compared fairly and the scoreboard rebuilt from these rows alone.
--
-- Rows are never deleted or rewritten. The only later change is closing a row
-- once: with a score from the student's next attempt (Listener) or next Marker
-- result, or without a score when there is nothing reliable to score.

create table math_mate.tutor_bandit_decisions (
    id uuid primary key default gen_random_uuid(),
    turn_id uuid not null unique references math_mate.tutor_turns(id) on delete cascade,
    session_id uuid not null references math_mate.tutor_sessions(id) on delete cascade,
    user_id uuid not null references math_mate.users(id) on delete cascade,
    -- The Marker result and the mistake the help was about; null before a first Marker result.
    assessment_id uuid references math_mate.assessments(id) on delete set null,
    mistake_index smallint check (mistake_index >= 0),
    mistake_type text check (mistake_type in ('conceptual', 'method', 'calculation', 'notation', 'reading')),
    skill_category text not null check (skill_category in ('too_early', 'weak', 'developing', 'strong')),
    level smallint not null check (level between 1 and 4),
    approach_default text not null check (length(approach_default) between 1 and 40),
    approach_alternative text not null check (length(approach_alternative) between 1 and 40),
    chosen text not null,
    -- Exactly the chance used for the draw; every approach keeps at least 20%.
    chance numeric(5, 4) not null check (chance between 0.2 and 0.8),
    bandit_version text not null check (length(bandit_version) between 1 and 100),
    policy_version text not null check (length(policy_version) between 1 and 100),
    data_source text not null check (data_source in ('real', 'simulated', 'test')),
    score numeric(2, 1) check (score in (0, 0.5, 1)),
    score_source text check (score_source in ('listener', 'marker')),
    closed_at timestamptz,
    created_at timestamptz not null default now(),
    check (approach_default <> approach_alternative),
    check (chosen in (approach_default, approach_alternative)),
    check ((score is null) = (score_source is null)),
    check (score is null or closed_at is not null)
);

-- A session has at most one decision waiting for its score.
create unique index tutor_bandit_decisions_one_open_idx
    on math_mate.tutor_bandit_decisions(session_id) where closed_at is null;
-- The scoreboard: scored rows of one bandit version and data source.
create index tutor_bandit_decisions_scoreboard_idx
    on math_mate.tutor_bandit_decisions(bandit_version, data_source, level) where score is not null;

alter table math_mate.tutor_bandit_decisions enable row level security;
revoke all on math_mate.tutor_bandit_decisions from public, anon, authenticated;

comment on table math_mate.tutor_bandit_decisions is
    'One bandit choice between two equal-help tutoring approaches, its chance and its later score; no student text.';
comment on column math_mate.tutor_bandit_decisions.chance is
    'Probability the chosen approach had of being chosen, as used for the draw; for inverse-probability weighting.';
comment on column math_mate.tutor_bandit_decisions.data_source is
    'real (students), simulated (Phase 3 AI-played students) or test (fake AI or team test accounts; never scored on).';
comment on column math_mate.tutor_bandit_decisions.closed_at is
    'When the decision stopped waiting: scored, or closed without a score. Null means still open.';
