-- USEF registration: profiles, teams (1–3 people), join requests / invites, project submissions.
--
-- Security model
--   * Every table has RLS on. Clients may only SELECT their own profile row and UPDATE a fixed set
--     of its columns. Everything else goes through SECURITY DEFINER functions below, which check
--     the caller (auth.uid()), the deadline and the team-size limit in one transaction.
--   * Participants are minors: phone numbers are never returned to anyone but their owner.
--     The team-finder board shows a short name, grade, region, track and a self-written note only.
--   * Organisers read everything from the Dashboard / SQL editor (service role), e.g. the
--     public.admin_export view, which is not granted to anon/authenticated.

-- ============================================================================================
-- Settings (one row)
-- ============================================================================================
create table public.settings (
  id boolean primary key default true check (id),
  registration_deadline timestamptz not null default '2027-01-03 23:59:59+05',
  max_team_size smallint not null default 3 check (max_team_size between 1 and 10),
  telegram_group_url text
);
insert into public.settings default values;

alter table public.settings enable row level security;
create policy "settings are public" on public.settings for select to anon, authenticated using (true);
revoke insert, update, delete on public.settings from anon, authenticated;
-- Grants are explicit, so the project works whether or not "Grant API access to new tables" is on.
grant select on public.settings to anon, authenticated;

create function public.registration_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select now() < registration_deadline from public.settings
$$;

-- ============================================================================================
-- Profiles
-- ============================================================================================
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text check (char_length(btrim(full_name)) between 3 and 120),
  phone text check (phone ~ '^\+998[0-9]{9}$'),
  region text check (region in ('qr','an','bu','ji','qa','nv','nm','sa','su','si','tv','fa','xo','ts')),
  school text check (char_length(btrim(school)) between 2 and 200),
  grade smallint check (grade between 9 and 11),
  telegram_id bigint unique,
  telegram_username text,
  -- team-finder ("Jamoa qidiryapman")
  looking_for_team boolean not null default false,
  looking_track smallint check (looking_track between 1 and 6),
  about text check (char_length(about) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
create policy "read own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "update own profile" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Only these columns are user-editable. telegram_id comes from the verified Telegram login only.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated; -- RLS above: own row only
grant update (full_name, phone, region, school, grade, looking_for_team, looking_track, about)
  on public.profiles to authenticated;

create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- Create the profile row with the auth user. Telegram identity is read from app_metadata, which only
-- the service role (our telegram-auth function) can set — user_metadata is client-writable.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name, telegram_id, telegram_username)
  values (
    new.id,
    nullif(left(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120), ''),
    (new.raw_app_meta_data ->> 'telegram_id')::bigint,
    new.raw_app_meta_data ->> 'telegram_username'
  );
  return new;
exception when check_violation then
  -- a too-short name from metadata must never block sign-up
  insert into public.profiles (id, telegram_id, telegram_username)
  values (new.id, (new.raw_app_meta_data ->> 'telegram_id')::bigint, new.raw_app_meta_data ->> 'telegram_username');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.profile_complete(p public.profiles) returns boolean language sql immutable as $$
  select p.full_name is not null and p.phone is not null and p.region is not null
     and p.school is not null and p.grade is not null
$$;

-- "Valiyev Ali Akmal o‘g‘li" (surname first, as on documents) -> "Ali V." : what other students see
create function public.short_name(full_name text) returns text language sql immutable as $$
  select case
    when full_name is null then null
    when position(' ' in btrim(full_name)) = 0 then btrim(full_name)
    else split_part(btrim(full_name), ' ', 2) || ' ' || left(split_part(btrim(full_name), ' ', 1), 1) || '.'
  end
$$;

-- ============================================================================================
-- Teams
-- ============================================================================================
create function public.new_invite_code() returns text language sql volatile as $$
  select upper(left(replace(gen_random_uuid()::text, '-', ''), 10))
$$;

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 60),
  track smallint not null check (track between 1 and 6),
  captain_id uuid not null references public.profiles (id),
  invite_code text not null unique default public.new_invite_code(),
  looking_for_members boolean not null default false,
  looking_note text check (char_length(looking_note) <= 500),
  created_at timestamptz not null default now()
);
create unique index teams_name_unique on public.teams (lower(btrim(name)));
create index teams_captain_idx on public.teams (captain_id);

create table public.team_members (
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id),
  unique (user_id) -- one team per student
);

create table public.join_requests (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('request', 'invite')), -- request: student -> team; invite: captain -> student
  message text check (char_length(message) <= 300),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index join_requests_one_pending on public.join_requests (team_id, user_id) where status = 'pending';
create index join_requests_user_idx on public.join_requests (user_id) where status = 'pending';

create table public.submissions (
  team_id uuid primary key references public.teams (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 200),
  project_type text not null check (project_type in ('research', 'engineering')),
  abstract text not null check (char_length(btrim(abstract)) between 50 and 3000),
  file_path text,
  video_url text check (video_url ~ '^https://'),
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- No direct client access: all reads and writes go through the functions below.
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.join_requests enable row level security;
alter table public.submissions enable row level security;
revoke all on public.teams, public.team_members, public.join_requests, public.submissions from anon, authenticated;

-- ============================================================================================
-- Helpers
-- ============================================================================================
create function public.my_team_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select team_id from public.team_members where user_id = auth.uid()
$$;

-- Raises a readable error code the frontend translates (see src/app/errors.js).
create function public._fail(code text) returns void language plpgsql as $$
begin raise exception using message = code, errcode = 'P0001'; end $$;

create function public._require_user() returns uuid language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then perform public._fail('not_authenticated'); end if;
  return uid;
end $$;

create function public._require_open() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.registration_open() then perform public._fail('registration_closed'); end if;
end $$;

create function public._require_complete_profile(uid uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = uid;
  if p.id is null or not public.profile_complete(p) then perform public._fail('profile_incomplete'); end if;
end $$;

-- Lock the team row and return how many members it has. Serialises joins so a team never exceeds the limit.
create function public._lock_team_count(tid uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform 1 from public.teams where id = tid for update;
  if not found then perform public._fail('team_not_found'); end if;
  select count(*) into n from public.team_members where team_id = tid;
  return n;
end $$;

-- Put a user into a team (caller has already locked the team and checked the size).
create function public._add_member(tid uuid, uid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare max_size int;
begin
  insert into public.team_members (team_id, user_id) values (tid, uid);
  -- everything else this student had pending is void now
  update public.join_requests set status = 'cancelled', decided_at = now()
    where user_id = uid and status = 'pending' and team_id <> tid;
  update public.profiles set looking_for_team = false where id = uid;
  -- a full team leaves the board and declines what is still pending
  select max_team_size into max_size from public.settings;
  if (select count(*) from public.team_members where team_id = tid) >= max_size then
    update public.teams set looking_for_members = false where id = tid;
    update public.join_requests set status = 'declined', decided_at = now()
      where team_id = tid and status = 'pending';
  end if;
end $$;

create function public._require_captain(uid uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare tid uuid;
begin
  select id into tid from public.teams where captain_id = uid;
  if tid is null then perform public._fail('not_captain'); end if;
  return tid;
end $$;

-- ============================================================================================
-- Read API
-- ============================================================================================
-- Everything the personal cabinet needs, in one call.
create function public.get_my_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public._require_user();
  p public.profiles;
  t public.teams;
  s public.settings;
  is_captain boolean := false;
begin
  select * into s from public.settings;
  select * into p from public.profiles where id = uid;
  select tm.* into t from public.teams tm join public.team_members m on m.team_id = tm.id where m.user_id = uid;
  is_captain := t.id is not null and t.captain_id = uid;

  return jsonb_build_object(
    'settings', jsonb_build_object(
      'deadline', s.registration_deadline, 'open', now() < s.registration_deadline,
      'max_team_size', s.max_team_size, 'telegram_group_url', s.telegram_group_url),
    'profile', to_jsonb(p) || jsonb_build_object('complete', p.id is not null and public.profile_complete(p)),
    'team', case when t.id is null then null else jsonb_build_object(
      'id', t.id, 'name', t.name, 'track', t.track, 'is_captain', is_captain,
      'invite_code', case when is_captain then t.invite_code end,
      'looking_for_members', t.looking_for_members, 'looking_note', t.looking_note,
      'created_at', t.created_at,
      -- teammates see each other's full name, school and Telegram username, never the phone
      'members', (select jsonb_agg(jsonb_build_object(
          'user_id', pr.id, 'full_name', pr.full_name, 'grade', pr.grade, 'region', pr.region,
          'school', pr.school, 'telegram_username', pr.telegram_username,
          'is_captain', pr.id = t.captain_id, 'is_me', pr.id = uid) order by m.joined_at)
        from public.team_members m join public.profiles pr on pr.id = m.user_id where m.team_id = t.id),
      'submission', (select to_jsonb(sb) - 'updated_by' from public.submissions sb where sb.team_id = t.id),
      -- captain sees who asked to join and whom the team invited
      'requests', case when is_captain then (select coalesce(jsonb_agg(jsonb_build_object(
          'id', r.id, 'kind', r.kind, 'message', r.message, 'created_at', r.created_at,
          'name', public.short_name(pr.full_name), 'grade', pr.grade, 'region', pr.region,
          'about', pr.about) order by r.created_at), '[]'::jsonb)
        from public.join_requests r join public.profiles pr on pr.id = r.user_id
        where r.team_id = t.id and r.status = 'pending') end
    ) end,
    -- my pending requests (sent) and invitations (received)
    'my_requests', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'kind', r.kind, 'message', r.message, 'created_at', r.created_at,
        'team_id', tm.id, 'team_name', tm.name, 'track', tm.track,
        'members_count', (select count(*) from public.team_members x where x.team_id = tm.id)
      ) order by r.created_at desc), '[]'::jsonb)
      from public.join_requests r join public.teams tm on tm.id = r.team_id
      where r.user_id = uid and r.status = 'pending')
  );
end $$;

-- Teams with free places that asked to be listed.
create function public.board_teams() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := public._require_user();
begin
  return (select coalesce(jsonb_agg(j order by (j ->> 'created_at') desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', t.id, 'name', t.name, 'track', t.track, 'note', t.looking_note, 'created_at', t.created_at,
      'members_count', (select count(*) from public.team_members m where m.team_id = t.id),
      'members', (select jsonb_agg(jsonb_build_object('name', public.short_name(pr.full_name), 'grade', pr.grade, 'region', pr.region) order by m.joined_at)
                  from public.team_members m join public.profiles pr on pr.id = m.user_id where m.team_id = t.id),
      'requested', exists (select 1 from public.join_requests r where r.team_id = t.id and r.user_id = uid and r.status = 'pending')
    ) as j
    from public.teams t
    where t.looking_for_members
      and (select count(*) from public.team_members m where m.team_id = t.id) < (select max_team_size from public.settings)
  ) q);
end $$;

-- Students without a team who asked to be listed.
create function public.board_people() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public._require_user();
  my_tid uuid := (select id from public.teams where captain_id = uid);
begin
  return (select coalesce(jsonb_agg(j order by (j ->> 'updated_at') desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', pr.id, 'name', public.short_name(pr.full_name), 'grade', pr.grade, 'region', pr.region,
      'track', pr.looking_track, 'about', pr.about, 'updated_at', pr.updated_at, 'is_me', pr.id = uid,
      'invited', my_tid is not null and exists (select 1 from public.join_requests r
                  where r.team_id = my_tid and r.user_id = pr.id and r.status = 'pending')
    ) as j
    from public.profiles pr
    where pr.looking_for_team
      and public.profile_complete(pr)
      and not exists (select 1 from public.team_members m where m.user_id = pr.id)
  ) q);
end $$;

-- Preview for the invite page (/taklif/?kod=...). Whoever has the code was given it by the captain.
create function public.team_by_code(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare t public.teams;
begin
  perform public._require_user();
  select * into t from public.teams where invite_code = upper(btrim(p_code));
  if t.id is null then return null; end if;
  return jsonb_build_object(
    'id', t.id, 'name', t.name, 'track', t.track,
    'members_count', (select count(*) from public.team_members m where m.team_id = t.id),
    'members', (select jsonb_agg(public.short_name(pr.full_name) order by m.joined_at)
                from public.team_members m join public.profiles pr on pr.id = m.user_id where m.team_id = t.id));
end $$;

-- ============================================================================================
-- Write API
-- ============================================================================================
create function public.create_team(p_name text, p_track int) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid;
begin
  perform public._require_open();
  perform public._require_complete_profile(uid);
  if public.my_team_id() is not null then perform public._fail('already_in_team'); end if;
  if exists (select 1 from public.teams where lower(btrim(name)) = lower(btrim(p_name))) then
    perform public._fail('team_name_taken');
  end if;
  insert into public.teams (name, track, captain_id) values (btrim(p_name), p_track, uid) returning id into tid;
  perform public._add_member(tid, uid);
  return tid;
end $$;

create function public.update_team(p_name text, p_track int, p_looking boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid := public._require_captain(uid); n int;
begin
  perform public._require_open();
  if exists (select 1 from public.teams where lower(btrim(name)) = lower(btrim(p_name)) and id <> tid) then
    perform public._fail('team_name_taken');
  end if;
  n := public._lock_team_count(tid);
  if p_looking and n >= (select max_team_size from public.settings) then perform public._fail('team_full'); end if;
  update public.teams set name = btrim(p_name), track = p_track, looking_for_members = p_looking,
    looking_note = nullif(btrim(coalesce(p_note, '')), '') where id = tid;
end $$;

create function public.regenerate_invite_code() returns text
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid := public._require_captain(uid); code text;
begin
  update public.teams set invite_code = public.new_invite_code() where id = tid returning invite_code into code;
  return code;
end $$;

-- Invite link: the captain shared the code, the student accepts by opening it and pressing "Join".
create function public.join_team_by_code(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid;
begin
  perform public._require_open();
  perform public._require_complete_profile(uid);
  if public.my_team_id() is not null then perform public._fail('already_in_team'); end if;
  select id into tid from public.teams where invite_code = upper(btrim(p_code));
  if tid is null then perform public._fail('invalid_code'); end if;
  if public._lock_team_count(tid) >= (select max_team_size from public.settings) then perform public._fail('team_full'); end if;
  perform public._add_member(tid, uid);
  update public.join_requests set status = 'accepted', decided_at = now()
    where team_id = tid and user_id = uid and status = 'pending';
  return tid;
end $$;

-- Student asks a listed team to take them.
create function public.request_join(p_team_id uuid, p_message text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); rid uuid;
begin
  perform public._require_open();
  perform public._require_complete_profile(uid);
  if public.my_team_id() is not null then perform public._fail('already_in_team'); end if;
  if not exists (select 1 from public.teams where id = p_team_id and looking_for_members) then
    perform public._fail('team_not_recruiting');
  end if;
  if (select count(*) from public.team_members where team_id = p_team_id) >= (select max_team_size from public.settings) then
    perform public._fail('team_full');
  end if;
  if (select count(*) from public.join_requests where user_id = uid and kind = 'request' and status = 'pending') >= 5 then
    perform public._fail('too_many_requests');
  end if;
  if exists (select 1 from public.join_requests where team_id = p_team_id and user_id = uid and status = 'pending') then
    perform public._fail('already_requested');
  end if;
  insert into public.join_requests (team_id, user_id, kind, message)
    values (p_team_id, uid, 'request', nullif(left(btrim(coalesce(p_message, '')), 300), ''))
    returning id into rid;
  return rid;
end $$;

-- Captain invites a student from the board.
create function public.invite_user(p_user_id uuid, p_message text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid := public._require_captain(uid); rid uuid;
begin
  perform public._require_open();
  if public._lock_team_count(tid) >= (select max_team_size from public.settings) then perform public._fail('team_full'); end if;
  if not exists (select 1 from public.profiles where id = p_user_id and looking_for_team)
     or exists (select 1 from public.team_members where user_id = p_user_id) then
    perform public._fail('user_not_available');
  end if;
  if (select count(*) from public.join_requests where team_id = tid and kind = 'invite' and status = 'pending') >= 10 then
    perform public._fail('too_many_requests');
  end if;
  if exists (select 1 from public.join_requests where team_id = tid and user_id = p_user_id and status = 'pending') then
    perform public._fail('already_requested');
  end if;
  insert into public.join_requests (team_id, user_id, kind, message)
    values (tid, p_user_id, 'invite', nullif(left(btrim(coalesce(p_message, '')), 300), ''))
    returning id into rid;
  return rid;
end $$;

-- Accept / decline. A request is answered by the team captain, an invite by the invited student.
create function public.respond_request(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); r public.join_requests; n int;
begin
  select * into r from public.join_requests where id = p_id and status = 'pending';
  if r.id is null then perform public._fail('request_not_found'); end if;
  if r.kind = 'request' and not exists (select 1 from public.teams where id = r.team_id and captain_id = uid) then
    perform public._fail('request_not_found');
  end if;
  if r.kind = 'invite' and r.user_id <> uid then perform public._fail('request_not_found'); end if;

  if not p_accept then
    update public.join_requests set status = 'declined', decided_at = now() where id = r.id and status = 'pending';
    if not found then perform public._fail('request_not_found'); end if;
    return;
  end if;

  perform public._require_open();
  perform public._require_complete_profile(r.user_id);
  -- lock the team first (same order as every other join path), then re-check the request
  n := public._lock_team_count(r.team_id);
  perform 1 from public.join_requests where id = r.id and status = 'pending' for update;
  if not found then perform public._fail('request_not_found'); end if;
  if exists (select 1 from public.team_members where user_id = r.user_id) then
    perform public._fail('already_in_team');
  end if;
  if n >= (select max_team_size from public.settings) then
    perform public._fail('team_full');
  end if;
  update public.join_requests set status = 'accepted', decided_at = now() where id = r.id;
  perform public._add_member(r.team_id, r.user_id);
end $$;

-- Withdraw a request I sent (student) or an invite my team sent (captain).
create function public.cancel_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user();
begin
  update public.join_requests r set status = 'cancelled', decided_at = now()
  where r.id = p_id and r.status = 'pending'
    and ((r.kind = 'request' and r.user_id = uid)
      or (r.kind = 'invite' and exists (select 1 from public.teams t where t.id = r.team_id and t.captain_id = uid)));
  if not found then perform public._fail('request_not_found'); end if;
end $$;

create function public.leave_team() returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid := public.my_team_id(); next_captain uuid;
begin
  perform public._require_open();
  if tid is null then perform public._fail('not_in_team'); end if;
  perform public._lock_team_count(tid);
  delete from public.team_members where team_id = tid and user_id = uid;
  if (select captain_id from public.teams where id = tid) = uid then
    select user_id into next_captain from public.team_members where team_id = tid order by joined_at limit 1;
    if next_captain is null then
      delete from public.teams where id = tid; -- last member: the team (and its submission) goes away
    else
      update public.teams set captain_id = next_captain where id = tid;
    end if;
  end if;
end $$;

create function public.remove_member(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid := public._require_captain(uid);
begin
  perform public._require_open();
  if p_user_id = uid then perform public._fail('cannot_remove_self'); end if;
  perform public._lock_team_count(tid);
  delete from public.team_members where team_id = tid and user_id = p_user_id;
  if not found then perform public._fail('not_in_team'); end if;
end $$;

create function public.transfer_captain(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid := public._require_captain(uid);
begin
  perform public._require_open();
  if not exists (select 1 from public.team_members where team_id = tid and user_id = p_user_id) then
    perform public._fail('not_in_team');
  end if;
  update public.teams set captain_id = p_user_id where id = tid;
end $$;

-- Any member may edit the project until the deadline. The PDF itself goes to Amazon S3 first,
-- through a short-lived upload form from the submission-file function, always under <team_id>/loyiha.pdf.
create function public.save_submission(
  p_title text, p_project_type text, p_abstract text, p_video_url text, p_file_path text
) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid := public.my_team_id();
begin
  perform public._require_open();
  if tid is null then perform public._fail('not_in_team'); end if;
  if p_file_path is not null and p_file_path <> (tid::text || '/loyiha.pdf') then
    perform public._fail('invalid_file');
  end if;
  insert into public.submissions as s (team_id, title, project_type, abstract, video_url, file_path, updated_by)
  values (tid, btrim(p_title), p_project_type, btrim(p_abstract), nullif(btrim(coalesce(p_video_url, '')), ''), p_file_path, uid)
  on conflict (team_id) do update set
    title = excluded.title, project_type = excluded.project_type, abstract = excluded.abstract,
    video_url = excluded.video_url, file_path = coalesce(excluded.file_path, s.file_path),
    updated_by = uid, updated_at = now();
end $$;

-- ============================================================================================
-- Grants: helpers stay private, the API is for signed-in users only
-- ============================================================================================
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.registration_open(),
  public.my_team_id(),
  public.get_my_state(),
  public.board_teams(),
  public.board_people(),
  public.team_by_code(text),
  public.create_team(text, int),
  public.update_team(text, int, boolean, text),
  public.regenerate_invite_code(),
  public.join_team_by_code(text),
  public.request_join(uuid, text),
  public.invite_user(uuid, text),
  public.respond_request(uuid, boolean),
  public.cancel_request(uuid),
  public.leave_team(),
  public.remove_member(uuid),
  public.transfer_captain(uuid),
  public.save_submission(text, text, text, text, text)
to authenticated;
grant execute on function public.registration_open() to anon;
grant execute on function public.profile_complete(public.profiles), public.short_name(text) to authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ============================================================================================
-- For organisers (service role / SQL editor only)
-- ============================================================================================
create view public.admin_export with (security_invoker = true) as
select
  t.name as team_name, t.track, t.created_at as team_created_at,
  (select count(*) from public.team_members x where x.team_id = t.id) as team_size,
  p.full_name, p.phone, p.region, p.school, p.grade, p.telegram_username,
  u.email, (p.id = t.captain_id) as is_captain,
  s.title as project_title, s.project_type, s.file_path, s.video_url, s.updated_at as submission_updated_at
from public.profiles p
join auth.users u on u.id = p.id
left join public.team_members m on m.user_id = p.id
left join public.teams t on t.id = m.team_id
left join public.submissions s on s.team_id = t.id
order by t.name nulls last, is_captain desc, p.full_name;
revoke all on public.admin_export from anon, authenticated;

-- Server-side code (Edge Functions with the service key) reads and writes everything.
grant all on all tables in schema public to service_role;
