create index if not exists aznime_push_events_recent on public.aznime_push_events (created_at desc, category);
