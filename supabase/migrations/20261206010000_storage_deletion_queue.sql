-- Deleting an account cascades through student_responses to solution_files,
-- which would forget which private Storage objects belonged to that user.
-- Each deleted row's key is queued here until cleanup has removed the object.
-- Cleanup's own deletions (state 'deleting') run after the object is already
-- gone, so they are not queued.
create table math_mate.storage_deletions (
    object_key text primary key,
    bucket text not null,
    queued_at timestamptz not null default now()
);
create index storage_deletions_queued_idx on math_mate.storage_deletions(queued_at);

create function math_mate.queue_storage_deletion() returns trigger
language plpgsql set search_path = pg_catalog, math_mate as $$
begin
    if old.state <> 'deleting' then
        insert into math_mate.storage_deletions(object_key, bucket)
        values (old.object_key, old.bucket)
        on conflict (object_key) do nothing;
    end if;
    return null;
end;
$$;
create trigger solution_files_queue_storage_deletion after delete on math_mate.solution_files
    for each row execute function math_mate.queue_storage_deletion();

alter table math_mate.storage_deletions enable row level security;
revoke all on math_mate.storage_deletions from public, anon, authenticated;
revoke all on function math_mate.queue_storage_deletion() from public;

comment on table math_mate.storage_deletions is
    'Storage object keys whose solution_files row was deleted by a cascade (for example account deletion), awaiting object removal by cleanup.';
