-- Make the student-visible mark durable before slower learner-memory projections.
-- Existing assessments are already finalized; newly marked rows explicitly move
-- through pending -> completed in the backend.

alter table math_mate.assessments
    add column finalization_status text not null default 'completed',
    add column finalization_run_count smallint not null default 0,
    add column finalization_error text,
    add column finalized_at timestamptz;

alter table math_mate.assessments
    add constraint assessments_finalization_status_check
        check (finalization_status in ('pending', 'processing', 'completed', 'failed')),
    add constraint assessments_finalization_run_count_check
        check (finalization_run_count between 0 and 10),
    add constraint assessments_finalization_error_check
        check (finalization_error is null or finalization_error in ('internal', 'timeout'));

update math_mate.assessments
set finalized_at = coalesce(completed_at, updated_at)
where status in ('completed', 'unreadable', 'needs_review');

create index assessments_finalization_pending_idx
    on math_mate.assessments(updated_at)
    where status = 'completed' and finalization_status in ('pending', 'failed');

comment on column math_mate.assessments.finalization_status is
    'Durable learner-memory and tutor-state projection after the authoritative mark is committed.';
