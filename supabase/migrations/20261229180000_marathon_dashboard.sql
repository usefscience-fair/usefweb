-- Dashboard of the marathon (/marafon/): how many people came to the bot and how far they got.
--
-- Access: a login and a password made by scripts/marathon-password.mjs, separate from the accounts of the site.
-- The browser sends sha256(login:password); the table keeps sha256 of that, so reading the table does not let
-- anybody in. A fast hash is enough because the password is random (16 characters, about 79 bits), never chosen by hand.

create table public.marathon_access (
  login text primary key check (login ~ '^[a-z0-9_]{2,30}$'),
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz not null default now()
);
alter table public.marathon_access enable row level security;
revoke all on public.marathon_access from public, anon, authenticated;
grant all on public.marathon_access to service_role;

create function public._require_marathon_key(p_key text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.marathon_access where key_hash = encode(sha256(convert_to(left(p_key, 100), 'UTF8')), 'hex')) then
    perform public._fail('bad_key');
  end if;
end $$;

-- Only numbers, plus the ten people who brought the most friends. Days are Tashkent days.
-- "shared": somebody opened the bot by this person's link. Telegram does not tell a bot about forwarding itself.
create function public.marathon_stats(p_key text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb; today date := (now() at time zone 'Asia/Tashkent')::date;
begin
  perform public._require_marathon_key(p_key);
  with came as (
    select invited_by as id, count(*) as opened, count(subscribed_at) as friends
    from public.webinar_registrations where invited_by is not null group by 1
  ), p as (
    select r.telegram_id, r.telegram_username, r.invited_by, r.created_at, r.subscribed_at, r.completed_at, r.joined_at,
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
    'by_link', count(invited_by), 'blocked', count(blocked_at),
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
    'videos', (select coalesce(jsonb_agg(jsonb_build_object('at', v.created_at, 'sent', v.sent, 'failed', v.failed, 'waiting', v.waiting)
        order by v.id), '[]'::jsonb)
      from (select b.id, b.created_at, count(*) filter (where d.status = 'sent') as sent, count(*) filter (where d.status = 'failed') as failed,
          count(*) filter (where d.status in ('pending', 'sending')) as waiting
        from public.webinar_broadcasts b left join public.webinar_deliveries d on d.broadcast_id = b.id
        where b.status <> 'draft' group by b.id) v)
  ) into res from p;
  return res;
end $$;

-- People, newest first, 50 at a time. p_stage is where the person is now.
create function public.marathon_people(p_key text, p_stage text default null, p_search text default null, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb; q text := lower(ltrim(btrim(coalesce(p_search, '')), '@'));
begin
  perform public._require_marathon_key(p_key);
  with came as (
    select invited_by as id, count(subscribed_at)::int as friends
    from public.webinar_registrations where invited_by is not null group by 1
  ), found as (
    select r.*, coalesce(c.friends, 0) as friends
    from public.webinar_registrations r left join came c on c.id = r.telegram_id
    where (q = '' or strpos(lower(coalesce(r.telegram_username, '')), q) > 0 or r.telegram_id::text = q)
      and case p_stage
        when 'start' then r.subscribed_at is null
        when 'none' then r.subscribed_at is not null and r.completed_at is null and coalesce(c.friends, 0) = 0
        when 'some' then r.subscribed_at is not null and r.completed_at is null and c.friends > 0
        when 'done' then r.completed_at is not null and r.joined_at is null
        when 'joined' then r.joined_at is not null
        when 'blocked' then r.blocked_at is not null
        else true end
  )
  select jsonb_build_object('total', (select count(*) from found), 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', f.telegram_id::text, 'username', f.telegram_username, 'friends', f.friends,
        'by', coalesce(i.telegram_username, i.telegram_id::text), 'at', f.created_at, 'subscribed_at', f.subscribed_at,
        'completed_at', f.completed_at, 'joined_at', f.joined_at, 'blocked', f.blocked_at is not null)
      order by f.created_at desc, f.telegram_id desc)
    from (select * from found order by created_at desc, telegram_id desc limit 50 offset greatest(coalesce(p_offset, 0), 0)) f
    left join public.webinar_registrations i on i.telegram_id = f.invited_by), '[]'::jsonb)) into res;
  return res;
end $$;

revoke execute on function public._require_marathon_key(text), public.marathon_stats(text), public.marathon_people(text, text, text, int)
  from public, anon, authenticated;
grant execute on function public.marathon_stats(text), public.marathon_people(text, text, text, int) to anon, authenticated;
