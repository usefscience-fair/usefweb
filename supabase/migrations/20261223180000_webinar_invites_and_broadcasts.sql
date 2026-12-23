-- Webinar bot, second version: subscribe → invite friends by a personal link → link to the group.
-- Plus round videos ("krujok") for everybody and a reminder every 24 hours for those not finished.
-- Everything here is for the bot only (service role); the site's API roles get nothing.

alter table public.webinar_registrations drop constraint webinar_registrations_step_check;
update public.webinar_registrations set step = 'subscribe' where step in ('name', 'grade', 'region');
alter table public.webinar_registrations
  alter column step set default 'subscribe',
  add constraint webinar_registrations_step_check check (step in ('subscribe', 'invite', 'done')),
  add column ref_code text not null unique default lower(left(replace(gen_random_uuid()::text, '-', ''), 12)),
  add column invited_by bigint references public.webinar_registrations (telegram_id) on delete set null,
  add column subscribed_at timestamptz,
  add column last_reminder_at timestamptz,
  add column reminders_off boolean not null default false,
  add column blocked_at timestamptz; -- the person stopped the bot: do not write to them
-- a separate bot takes over from @usef_app and makes its own links to the group
update public.webinar_registrations set subscribed_at = completed_at, invite_link = null where step = 'done';
create index webinar_invited_by_idx on public.webinar_registrations (invited_by) where subscribed_at is not null;
create index webinar_reminder_idx on public.webinar_registrations ((coalesce(last_reminder_at, created_at)))
  where step <> 'done' and blocked_at is null and not reminders_off;

create table public.webinar_settings (
  one boolean primary key default true check (one),
  tick_token text not null default gen_random_uuid()::text || gen_random_uuid()::text, -- proves a tick came from this database
  reminders_on boolean not null default true,
  post_text text check (char_length(post_text) <= 800),
  post_photo text -- Telegram file_id
);
insert into public.webinar_settings default values;

create table public.webinar_broadcasts (
  id bigint generated always as identity primary key,
  file_id text not null,
  created_by bigint not null,
  status text not null default 'draft' check (status in ('draft', 'sending', 'finished')),
  for_newcomers boolean not null default true, -- people who come later get it too
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create table public.webinar_deliveries (
  broadcast_id bigint not null references public.webinar_broadcasts (id) on delete cascade,
  telegram_id bigint not null references public.webinar_registrations (telegram_id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  claimed_at timestamptz,
  primary key (broadcast_id, telegram_id)
);
create index webinar_deliveries_open_idx on public.webinar_deliveries (broadcast_id, telegram_id) where status in ('pending', 'sending');
create index webinar_deliveries_person_idx on public.webinar_deliveries (telegram_id);

alter table public.webinar_settings enable row level security;
alter table public.webinar_broadcasts enable row level security;
alter table public.webinar_deliveries enable row level security;
revoke all on public.webinar_settings, public.webinar_broadcasts, public.webinar_deliveries from anon, authenticated;
grant all on public.webinar_settings, public.webinar_broadcasts, public.webinar_deliveries to service_role;

-- Where the person stands: their row plus how many invited friends have subscribed.
create function public.webinar_person(p_id bigint) returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(w) || jsonb_build_object('invited',
    (select count(*) from public.webinar_registrations f where f.invited_by = w.telegram_id and f.subscribed_at is not null))
  from public.webinar_registrations w where w.telegram_id = p_id
$$;

-- /start, with or without a friend's code. The first friend counts, and only for somebody who has not subscribed yet.
create function public.webinar_start(p_id bigint, p_username text, p_code text) returns jsonb
language plpgsql set search_path = '' as $$
declare friend bigint; is_new boolean;
begin
  select telegram_id into friend from public.webinar_registrations where ref_code = lower(p_code) and telegram_id <> p_id;
  insert into public.webinar_registrations (telegram_id, telegram_username, invited_by)
    values (p_id, p_username, friend) on conflict (telegram_id) do nothing;
  is_new := found;
  if is_new then
    insert into public.webinar_deliveries (broadcast_id, telegram_id)
      select id, p_id from public.webinar_broadcasts where status <> 'draft' and for_newcomers on conflict do nothing;
  else
    update public.webinar_registrations set telegram_username = p_username, blocked_at = null, updated_at = now(),
      invited_by = case when subscribed_at is null then coalesce(invited_by, friend) else invited_by end
    where telegram_id = p_id;
  end if;
  return public.webinar_person(p_id) || jsonb_build_object('is_new', is_new);
end $$;

-- 'invite' → 'done' once enough friends have subscribed. True only for the call that made the change.
create function public.webinar_promote(p_id bigint, p_need int) returns boolean
language plpgsql set search_path = '' as $$
begin
  -- the lock makes friends who confirm at the same moment count one after another
  perform 1 from public.webinar_registrations where telegram_id = p_id for update;
  update public.webinar_registrations set step = 'done', completed_at = now(), updated_at = now()
   where telegram_id = p_id and step = 'invite'
     and (select count(*) from public.webinar_registrations f where f.invited_by = p_id and f.subscribed_at is not null) >= p_need;
  return found;
end $$;

-- The person is subscribed to every channel. Tells who invited them, so the bot can report the new count.
create function public.webinar_subscribed(p_id bigint, p_need int) returns jsonb
language plpgsql set search_path = '' as $$
declare friend bigint; first_time boolean; friend_done boolean := false;
begin
  update public.webinar_registrations set step = 'invite', subscribed_at = now(), updated_at = now()
   where telegram_id = p_id and step = 'subscribe' returning invited_by into friend;
  first_time := found;
  perform public.webinar_promote(p_id, p_need);
  if first_time and friend is not null then friend_done := public.webinar_promote(friend, p_need); end if;
  return jsonb_build_object('me', public.webinar_person(p_id),
    'friend', case when first_time and friend is not null then public.webinar_person(friend) end, 'friend_done', friend_done);
end $$;

create function public.webinar_set(p_id bigint, p_patch jsonb) returns void language sql set search_path = '' as $$
  update public.webinar_registrations set
    invite_link = coalesce(p_patch ->> 'invite_link', invite_link),
    joined_at = coalesce((p_patch ->> 'joined_at')::timestamptz, joined_at),
    blocked_at = case when p_patch ? 'blocked' then case when (p_patch ->> 'blocked')::boolean then now() end else blocked_at end,
    reminders_off = coalesce((p_patch ->> 'reminders_off')::boolean, reminders_off),
    updated_at = now()
  where telegram_id = p_id
$$;

create function public.webinar_get_settings() returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(s) from public.webinar_settings s
$$;
create function public.webinar_set_post(p_text text, p_photo text) returns void language sql set search_path = '' as $$
  update public.webinar_settings set post_text = p_text, post_photo = p_photo where one
$$;
create function public.webinar_set_reminders(p_on boolean) returns void language sql set search_path = '' as $$
  update public.webinar_settings set reminders_on = p_on where one
$$;

-- Round videos: a draft first, then an organiser confirms and the list of recipients is fixed.
create function public.webinar_note_draft(p_file text, p_by bigint) returns jsonb language plpgsql set search_path = '' as $$
declare n bigint;
begin
  insert into public.webinar_broadcasts (file_id, created_by) values (p_file, p_by) returning id into n;
  return jsonb_build_object('id', n, 'people', (select count(*) from public.webinar_registrations where blocked_at is null));
end $$;
create function public.webinar_note_start(p_id bigint) returns int language plpgsql set search_path = '' as $$
declare n int;
begin
  -- newcomers wait a moment, so nobody falls between "everybody now" and "everybody later"
  lock table public.webinar_registrations in share row exclusive mode;
  update public.webinar_broadcasts set status = 'sending' where id = p_id and status = 'draft';
  if not found then return null; end if; -- pressed twice, or cancelled
  insert into public.webinar_deliveries (broadcast_id, telegram_id)
    select p_id, telegram_id from public.webinar_registrations where blocked_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
create function public.webinar_note_cancel(p_id bigint) returns boolean language plpgsql set search_path = '' as $$
begin delete from public.webinar_broadcasts where id = p_id and status = 'draft'; return found; end $$;

create function public.webinar_note_retire(p_id bigint) returns void language sql set search_path = '' as $$
  update public.webinar_broadcasts set for_newcomers = false where id = p_id
$$;

-- Takes the next recipients. Those taken but not reported for 10 minutes (a crash) are taken again.
create function public.webinar_note_claim(p_limit int) returns jsonb language sql set search_path = '' as $$
  with next as (
    select d.broadcast_id, d.telegram_id from public.webinar_deliveries d
    where d.status = 'pending' or (d.status = 'sending' and d.claimed_at < now() - interval '10 minutes')
    order by d.broadcast_id, d.telegram_id limit p_limit for update skip locked
  ), taken as (
    update public.webinar_deliveries d set status = 'sending', claimed_at = now() from next n
    where d.broadcast_id = n.broadcast_id and d.telegram_id = n.telegram_id returning d.broadcast_id, d.telegram_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('broadcast_id', t.broadcast_id, 'telegram_id', t.telegram_id, 'file_id', b.file_id)), '[]')
  from taken t join public.webinar_broadcasts b on b.id = t.broadcast_id
$$;
create function public.webinar_note_result(p_results jsonb) returns void language plpgsql set search_path = '' as $$
begin
  update public.webinar_deliveries d set status = r.status
    from jsonb_to_recordset(p_results) as r(broadcast_id bigint, telegram_id bigint, status text, blocked boolean)
   where d.broadcast_id = r.broadcast_id and d.telegram_id = r.telegram_id;
  update public.webinar_registrations w set blocked_at = now()
    from jsonb_to_recordset(p_results) as r(telegram_id bigint, blocked boolean) where r.blocked and w.telegram_id = r.telegram_id;
end $$;
-- Videos that have just reached everybody, with the totals for the organiser. Each is returned once.
create function public.webinar_note_finished() returns jsonb language sql set search_path = '' as $$
  with f as (
    update public.webinar_broadcasts b set status = 'finished', finished_at = now()
    where b.status = 'sending' and not exists (select 1 from public.webinar_deliveries d
      where d.broadcast_id = b.id and d.status in ('pending', 'sending')) returning b.id, b.created_by
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'created_by', f.created_by,
    'sent', (select count(*) from public.webinar_deliveries d where d.broadcast_id = f.id and d.status = 'sent'),
    'failed', (select count(*) from public.webinar_deliveries d where d.broadcast_id = f.id and d.status = 'failed'))), '[]') from f
$$;

-- Who is due a reminder now: 24 hours since the last one (or since /start), 10:00–21:00 in Tashkent.
create function public.webinar_reminder_due(p_now timestamptz) returns boolean language sql stable set search_path = '' as $$
  select (select reminders_on from public.webinar_settings)
     and extract(hour from p_now at time zone 'Asia/Tashkent') between 10 and 20
$$;
create function public.webinar_reminder_claim(p_limit int, p_now timestamptz default now()) returns jsonb language sql set search_path = '' as $$
  with next as (
    select telegram_id from public.webinar_registrations
    where step <> 'done' and blocked_at is null and not reminders_off
      and coalesce(last_reminder_at, created_at) <= p_now - interval '24 hours' and public.webinar_reminder_due(p_now)
    order by coalesce(last_reminder_at, created_at) limit p_limit for update skip locked
  ), taken as (
    update public.webinar_registrations w set last_reminder_at = p_now from next n where w.telegram_id = n.telegram_id returning w.telegram_id
  )
  select coalesce(jsonb_agg(public.webinar_person(telegram_id)), '[]') from taken
$$;

create function public.webinar_export(p_after bigint, p_limit int) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x.telegram_id), '[]') from (
    select w.telegram_id, w.telegram_username, w.step, w.invited_by, w.created_at, w.subscribed_at, w.completed_at, w.joined_at,
      w.blocked_at is not null as blocked,
      (select count(*) from public.webinar_registrations f where f.invited_by = w.telegram_id and f.subscribed_at is not null) as invited
    from public.webinar_registrations w where w.telegram_id > p_after order by w.telegram_id limit p_limit) x
$$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'webinar\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
