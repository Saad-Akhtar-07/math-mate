-- Queue publication failures are distinct from provider and internal marking failures.
-- The saved submission remains retryable and no model call has been made.

alter table math_mate.assessments drop constraint assessments_error_code_check;
alter table math_mate.assessments add constraint assessments_error_code_check
    check (error_code is null or error_code in
        ('timeout', 'provider_unavailable', 'rejected', 'invalid_output', 'truncated', 'budget',
         'interrupted', 'queue_unavailable', 'storage', 'internal'));
