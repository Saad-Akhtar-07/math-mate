-- The tutor speaks first after a checked attempt that lost marks (policy v7).
-- Such a turn has intent 'auto'. Its client_message_id is the assessment's id,
-- so the existing unique (user_id, client_message_id) rule allows at most one
-- automatic reply, and one model call, per attempt.

alter table math_mate.tutor_turns
    drop constraint if exists tutor_turns_intent_check;

alter table math_mate.tutor_turns
    add constraint tutor_turns_intent_check check (intent in
        ('message', 'hint', 'explain', 'show_step', 'auto'));

comment on column math_mate.tutor_turns.intent is
    'What opened the turn: a typed message, a help button, or auto (the tutor spoke first after a checked attempt).';
