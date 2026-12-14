create table public.aznime_app_maintenance (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  message text not null default '' check (char_length(message) <= 300),
  updated_at timestamptz not null default now()
);
alter table public.aznime_app_maintenance enable row level security;
revoke all on public.aznime_app_maintenance from public, anon, authenticated;
grant select, update on public.aznime_app_maintenance to service_role;
insert into public.aznime_app_maintenance (singleton) values (true);
