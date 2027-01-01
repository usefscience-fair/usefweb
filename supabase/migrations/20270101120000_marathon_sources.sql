-- Links of speakers and partners, and friends who have opened the bot but do not count yet.

-- t.me/<bot>?start=<code>. Codes are at most 11 characters, so none is ever a person's ref_code (12);
-- «post» is taken by the bot's inline mode.
create table public.webinar_sources (
  code text primary key check (code ~ '^[a-z0-9]{2,11}$' and code <> 'post'),
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
alter table public.webinar_sources enable row level security;
revoke all on public.webinar_sources from public, anon, authenticated;
grant all on public.webinar_sources to service_role;

-- No foreign key: a copy of the database is put back table by table, and a deleted link must not touch people.
alter table public.webinar_registrations add column source text;
create index webinar_waiting_idx on public.webinar_registrations (invited_by) where subscribed_at is null and invited_by is not null;

-- The link for this name; the same name gets the same link. p_code is what the name looks like in Latin letters.
create function public.webinar_source_add(p_name text, p_code text) returns text language plpgsql set search_path = '' as $$
declare base text := left(regexp_replace(lower(coalesce(p_code, '')), '[^a-z0-9]', '', 'g'), 11); c text; n int := 1;
begin
  select code into c from public.webinar_sources where lower(name) = lower(p_name);
  if found then return c; end if;
  if length(base) < 2 then base := 'havola'; end if;
  c := base;
  loop
    if c <> 'post' then
      insert into public.webinar_sources (code, name) values (c, p_name) on conflict (code) do nothing;
      if found then return c; end if;
    end if;
    n := n + 1;
    c := left(base, 11 - length(n::text)) || n;
  end loop;
end $$;
create function public.webinar_sources_list() returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'code', code) order by created_at, name), '[]') from public.webinar_sources
$$;

-- `invited`: friends who count. `waiting`: those who came by the link but do not follow every channel (not yet, or not any more).
create or replace function public.webinar_person(p_id bigint) returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(w) || jsonb_build_object(
    'invited', (select count(*) from public.webinar_registrations f where f.invited_by = w.telegram_id and f.subscribed_at is not null),
    'waiting', (select count(*) from public.webinar_registrations f where f.invited_by = w.telegram_id and f.subscribed_at is null))
  from public.webinar_registrations w where w.telegram_id = p_id
$$;

-- /start, with or without a code: a friend's or a speaker's. The first one counts, and only for somebody who has not subscribed yet.
-- A friend's link after a speaker's still counts for the friend.
create or replace function public.webinar_start(p_id bigint, p_username text, p_code text) returns jsonb
language plpgsql set search_path = '' as $$
declare friend bigint; src text; is_new boolean;
begin
  select telegram_id into friend from public.webinar_registrations where ref_code = lower(p_code) and telegram_id <> p_id;
  select code into src from public.webinar_sources where code = lower(p_code);
  insert into public.webinar_registrations (telegram_id, telegram_username, invited_by, source)
    values (p_id, p_username, friend, src) on conflict (telegram_id) do nothing;
  is_new := found;
  if is_new then
    insert into public.webinar_deliveries (broadcast_id, telegram_id)
      select id, p_id from public.webinar_broadcasts where status <> 'draft' and for_newcomers on conflict do nothing;
  else
    update public.webinar_registrations set telegram_username = p_username, blocked_at = null, updated_at = now(),
      invited_by = case when subscribed_at is null then coalesce(invited_by, friend) else invited_by end,
      source = case when subscribed_at is null and invited_by is null then coalesce(source, src) else source end
    where telegram_id = p_id;
  end if;
  return public.webinar_person(p_id) || jsonb_build_object('is_new', is_new);
end $$;

-- Only numbers, plus the ten people who brought the most friends. Days are Tashkent days.
-- "shared": somebody opened the bot by this person's link. Telegram does not tell a bot about forwarding itself.
create or replace function public.marathon_stats(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb; today date := (now() at time zone 'Asia/Tashkent')::date;
begin
  perform public._require_marathon_key(p_key);
  with came as (
    select invited_by as id, count(*) as opened, count(subscribed_at) as friends
    from public.webinar_registrations where invited_by is not null group by 1
  ), p as (
    select r.telegram_id, r.telegram_username, r.invited_by, r.source, r.created_at, r.subscribed_at, r.completed_at, r.joined_at,
      r.blocked_at, r.reminders_off, coalesce(c.opened, 0) as opened, coalesce(c.friends, 0)::int as friends
    from public.webinar_registrations r left join came c on c.id = r.telegram_id
  ), ev as (
    select 'started' as k, created_at as at from p
    union all select 'subscribed', subscribed_at from p where subscribed_at is not null
    union all select 'done', completed_at from p where completed_at is not null
    union all select 'joined', joined_at from p where joined_at is not null
  ), per_day as (
    select (at at time zone 'Asia/Tashkent')::date as d, count(*) filter (where k = 'started') as s,
      count(*) filter (where k = 'subscribed') as b, count(*) filter (where k = 'done') as o, count(*) filter (where k = 'joined') as j
    from ev group by 1
  ), per_hour as (
    select date_trunc('hour', at) as h, count(*) filter (where k = 'started') as s,
      count(*) filter (where k = 'subscribed') as b, count(*) filter (where k = 'done') as o, count(*) filter (where k = 'joined') as j
    from ev where at >= date_trunc('hour', now()) - interval '23 hours' group by 1
  )
  select jsonb_build_object(
    'at', now(),
    'started', count(*), 'subscribed', count(subscribed_at),
    'shared', count(*) filter (where subscribed_at is not null and opened > 0),
    'brought', count(*) filter (where friends > 0),
    'done', count(completed_at), 'joined', count(joined_at),
    'by_link', count(invited_by), 'by_source', count(*) filter (where source is not null and invited_by is null), 'blocked', count(blocked_at),
    'muted', count(*) filter (where reminders_off and blocked_at is null and completed_at is null),
    -- still inviting: 0, 1, 2 and 3 friends
    'friends', (select jsonb_agg((select count(*) from p x where x.subscribed_at is not null and x.completed_at is null
        and least(x.friends, 3) = n) order by n) from generate_series(0, 3) n),
    'days', (select jsonb_agg(jsonb_build_object('at', to_char(g, 'YYYY-MM-DD'), 'started', coalesce(s, 0), 'subscribed', coalesce(b, 0),
        'done', coalesce(o, 0), 'joined', coalesce(j, 0)) order by g)
      from generate_series(coalesce((select min(d) from per_day), today)::timestamp, today::timestamp, interval '1 day') g
      left join per_day on d = g::date),
    'hours', (select jsonb_agg(jsonb_build_object('at', g, 'started', coalesce(s, 0), 'subscribed', coalesce(b, 0),
        'done', coalesce(o, 0), 'joined', coalesce(j, 0)) order by g)
      from generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') g
      left join per_hour on h = g),
    'top', (select coalesce(jsonb_agg(jsonb_build_object('id', t.telegram_id::text, 'username', t.telegram_username, 'friends', t.friends)
        order by t.friends desc, t.telegram_id), '[]'::jsonb)
      from (select telegram_id, telegram_username, friends from p where friends > 0 order by friends desc, telegram_id limit 10) t),
    -- links of speakers and partners: whom each of them brought directly
    'sources', (select coalesce(jsonb_agg(to_jsonb(s) order by s.started desc, s.name), '[]'::jsonb)
      from (select x.name, count(y.telegram_id) as started, count(y.subscribed_at) as subscribed, count(y.completed_at) as done, count(y.joined_at) as joined
        from public.webinar_sources x left join p y on y.source = x.code group by x.code, x.name) s),
    'videos', (select coalesce(jsonb_agg(jsonb_build_object('at', v.created_at, 'sent', v.sent, 'failed', v.failed, 'waiting', v.waiting)
        order by v.id), '[]'::jsonb)
      from (select b.id, b.created_at, count(*) filter (where d.status = 'sent') as sent, count(*) filter (where d.status = 'failed') as failed,
          count(*) filter (where d.status in ('pending', 'sending')) as waiting
        from public.webinar_broadcasts b left join public.webinar_deliveries d on d.broadcast_id = b.id
        where b.status <> 'draft' group by b.id) v)
  ) into res from p;
  return res;
end $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('webinar_source_add', 'webinar_sources_list') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
