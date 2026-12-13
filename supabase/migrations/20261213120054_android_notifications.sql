begin;
create table public.aznime_push_preferences (
  user_id uuid primary key references public.aznime_library_owners(id) on delete cascade,
  enabled boolean not null default false,
  episodes boolean not null default true,
  following boolean not null default true,
  announcements boolean not null default true,
  updates boolean not null default true,
  followed_anime_ids text[] not null default '{}',
  updated_at timestamptz not null default now(),
  check (cardinality(followed_anime_ids) <= 500)
);
create table public.aznime_push_devices (
  installation_id uuid primary key,
  user_id uuid not null references public.aznime_push_preferences(user_id) on delete cascade,
  token text not null unique check (length(token) between 20 and 4096),
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
create index aznime_push_devices_owner on public.aznime_push_devices(user_id) where active;
create table public.aznime_telegram_links (
  telegram_id bigint primary key,
  user_id uuid not null unique references public.aznime_push_preferences(user_id) on delete cascade,
  linked_at timestamptz not null default now()
);
create table public.aznime_push_settings (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default true,
  episodes boolean not null default true,
  announcements boolean not null default true,
  updates boolean not null default true,
  feed_initialized boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.aznime_push_settings(singleton) values(true);
create table public.aznime_push_events (
  id text primary key check(length(id) between 1 and 200),
  category text not null check(category in ('episodes','announcements','updates')),
  anime_id text,
  title text not null check(length(title) between 1 and 120),
  body text not null check(length(body) between 1 and 500),
  path text not null check(path ~ '^/(anime|watch)/[a-zA-Z0-9._-]+$' or path = '/'),
  created_at timestamptz not null default now()
);
create table public.aznime_push_deliveries (
  event_id text not null references public.aznime_push_events(id) on delete cascade,
  installation_id uuid not null references public.aznime_push_devices(installation_id) on delete cascade,
  user_id uuid not null references public.aznime_push_preferences(user_id) on delete cascade,
  state text not null default 'pending' check(state in ('pending','sending','sent','failed')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key(event_id,installation_id)
);
create index aznime_push_pending on public.aznime_push_deliveries(available_at,event_id) where state in ('pending','sending');

create function public.aznime_enqueue_push(p_id text,p_category text,p_anime text,p_title text,p_body text,p_path text)
returns integer language plpgsql security invoker set search_path = '' as $$
declare inserted integer; recipients integer;
begin
 insert into public.aznime_push_events(id,category,anime_id,title,body,path)
 values(p_id,p_category,p_anime,p_title,p_body,p_path) on conflict do nothing;
 get diagnostics inserted = row_count;
 if inserted = 0 then return 0; end if;
 insert into public.aznime_push_deliveries(event_id,installation_id,user_id)
 select p_id,d.installation_id,d.user_id from public.aznime_push_devices d
 join public.aznime_push_preferences p on p.user_id = d.user_id
 join public.aznime_push_settings s on s.singleton = true
 where d.active and p.enabled and s.enabled and
 ((p_category='episodes' and s.episodes and (p.episodes or (p.following and p_anime = any(p.followed_anime_ids)))) or
 (p_category='announcements' and s.announcements and p.announcements) or
 (p_category='updates' and s.updates and p.updates));
 get diagnostics recipients = row_count;
 return recipients;
end; $$;

create function public.aznime_claim_push(p_limit integer default 30)
returns table(event_id text, installation_id uuid, token text, title text, body text, path text, category text, user_id uuid, anime_id text)
language sql security invoker set search_path = '' as $$
 with picked as (
  select d.event_id,d.installation_id from public.aznime_push_deliveries d
  join public.aznime_push_devices v on v.installation_id=d.installation_id
  join public.aznime_push_preferences p on p.user_id=v.user_id
  join public.aznime_push_events e on e.id=d.event_id
  join public.aznime_push_settings s on s.singleton=true
  where d.state in ('pending','sending') and d.available_at <= now() and d.attempts < 5
  and v.user_id=d.user_id and v.active and p.enabled and s.enabled and e.created_at > now()-interval '1 day'
  and ((e.category='episodes' and s.episodes and (p.episodes or (p.following and e.anime_id=any(p.followed_anime_ids))))
    or (e.category='announcements' and s.announcements and p.announcements)
    or (e.category='updates' and s.updates and p.updates))
  order by d.available_at,d.event_id limit greatest(1,least(p_limit,100)) for update of d skip locked
 ), claimed as (
  update public.aznime_push_deliveries d set state='sending',attempts=attempts+1,
   available_at=now()+interval '2 minutes',updated_at=now()
  from picked p where d.event_id=p.event_id and d.installation_id=p.installation_id
  returning d.event_id,d.installation_id
 ) select c.event_id,c.installation_id,v.token,e.title,e.body,e.path,e.category,v.user_id,e.anime_id
 from claimed c join public.aznime_push_devices v on v.installation_id=c.installation_id
 join public.aznime_push_events e on e.id=c.event_id;
$$;


create function public.aznime_link_telegram(p_user uuid,p_telegram bigint)
returns void language plpgsql security invoker set search_path = '' as $$
begin
 perform 1 from public.aznime_push_preferences where user_id=p_user for update;
 if not found then raise exception 'Account unavailable'; end if;
 delete from public.aznime_telegram_links where user_id=p_user;
 insert into public.aznime_telegram_links(telegram_id,user_id) values(p_telegram,p_user)
 on conflict(telegram_id) do update set user_id=excluded.user_id,linked_at=now();
end; $$;
revoke execute on function public.aznime_link_telegram(uuid,bigint) from public,anon,authenticated;
grant execute on function public.aznime_link_telegram(uuid,bigint) to service_role;

do $$ declare tab text; begin
 foreach tab in array array['aznime_push_preferences','aznime_push_devices','aznime_telegram_links','aznime_push_settings','aznime_push_events','aznime_push_deliveries'] loop
 execute format('alter table public.%I enable row level security',tab);
 execute format('revoke all on table public.%I from public, anon, authenticated',tab);
 execute format('grant select,insert,update,delete on table public.%I to service_role',tab);
 end loop;
end $$;
revoke execute on function public.aznime_enqueue_push(text,text,text,text,text,text),public.aznime_claim_push(integer) from public,anon,authenticated;
grant execute on function public.aznime_enqueue_push(text,text,text,text,text,text),public.aznime_claim_push(integer) to service_role;
commit;

