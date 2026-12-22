-- Organisers' panel (/admin/): one list of site projects and Google Form answers, scores and finalists.
--
-- Access: an e-mail in public.admins, signed in with that Google account. Nothing here is readable
-- directly; the functions below check is_admin() first. Add an organiser in the SQL editor:
--   insert into public.admins (email) values ('name@gmail.com');

create table public.admins (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  created_at timestamptz not null default now()
);

-- Applications collected by the Google Form before the site opened. Imported from its CSV on /admin/.
create table public.form_entries (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique, -- Drive file id: importing the same answers again updates them
  submitted_at timestamptz,
  emails text[] not null default '{}',
  participants text not null check (char_length(participants) between 1 and 2000),
  people smallint not null default 1 check (people between 1 and 20),
  school text,
  contact text,
  advisor text,
  title text not null,
  track smallint check (track between 1 and 6),
  track_text text,
  abstract text,
  ethics text,
  ethics_permission text,
  ai_use text,
  pdf_url text check (pdf_url ~ '^https://'),
  imported_at timestamptz not null default now()
);

create table public.reviews (
  source text not null check (source in ('site', 'form')),
  entry_id uuid not null, -- teams.id or form_entries.id
  -- criteria 1–4 of the published rubric (65 points); the poster and interview (35) are judged at the final
  c1 smallint check (c1 between 0 and 10),
  c2 smallint check (c2 between 0 and 15),
  c3 smallint check (c3 between 0 and 20),
  c4 smallint check (c4 between 0 and 20),
  status text not null default 'new' check (status in ('new', 'finalist', 'reserve', 'rejected')),
  people smallint check (people between 1 and 20), -- corrects the number of participants
  note text check (char_length(note) <= 2000),
  version int not null default 1,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (source, entry_id)
);

alter table public.admins enable row level security;
alter table public.form_entries enable row level security;
alter table public.reviews enable row level security;
revoke all on public.admins, public.form_entries, public.reviews from public, anon, authenticated;
grant all on public.admins, public.form_entries, public.reviews to service_role;

-- The address must come from a Google identity: anyone can type an e-mail into a password sign-up.
create function public._admin_email(uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select a.email from auth.identities i
  join public.admins a on a.email = lower(i.identity_data ->> 'email')
  where i.user_id = uid and i.provider = 'google'
  limit 1
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public._admin_email(auth.uid()) is not null
$$;

create function public._require_admin() returns text
language plpgsql stable security definer set search_path = '' as $$
declare who text := public._admin_email(public._require_user());
begin
  if who is null then perform public._fail('not_admin'); end if;
  return who;
end $$;

create function public.admin_data() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_admin();
  return jsonb_build_object(
    'site', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'team', t.name, 'track', t.track, 'title', s.title, 'type', s.project_type,
        'abstract', s.abstract, 'video_url', s.video_url, 'has_pdf', s.file_path is not null, 'at', s.updated_at,
        'advisor', s.advisor, 'ethics', s.ethics_involved, 'ethics_permission', s.ethics_permission, 'ai_use', s.ai_use,
        'members', (select coalesce(jsonb_agg(jsonb_build_object(
            'full_name', p.full_name, 'phone', p.phone, 'region', p.region, 'school', p.school, 'grade', p.grade,
            'telegram_username', p.telegram_username, 'captain', p.id = t.captain_id,
            'email', case when u.email not like '%@telegram.usef.invalid' then u.email end)
            order by (p.id = t.captain_id) desc, m.joined_at), '[]'::jsonb)
          from public.team_members m join public.profiles p on p.id = m.user_id join auth.users u on u.id = p.id
          where m.team_id = t.id)
      )), '[]'::jsonb)
      from public.submissions s join public.teams t on t.id = s.team_id),
    'form', (select coalesce(jsonb_agg(to_jsonb(f) - 'source_key' - 'imported_at'), '[]'::jsonb) from public.form_entries f),
    'reviews', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.reviews r),
    -- signed in but nothing submitted yet; organisers' own accounts are left out
    'unfinished', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'full_name', p.full_name, 'phone', p.phone, 'region', p.region, 'school', p.school, 'grade', p.grade,
        'telegram_username', p.telegram_username, 'team', t.name, 'at', p.created_at,
        'email', case when u.email not like '%@telegram.usef.invalid' then u.email end,
        'stage', case when not public.profile_complete(p) then 'profile' when t.id is null then 'team' else 'pdf' end
      ) order by p.created_at desc), '[]'::jsonb)
      from public.profiles p join auth.users u on u.id = p.id
      left join public.team_members m on m.user_id = p.id
      left join public.teams t on t.id = m.team_id
      left join public.submissions s on s.team_id = t.id
      where s.team_id is null and public._admin_email(p.id) is null)
  );
end $$;

-- p_version is the version the organiser was looking at (0 = not reviewed yet), so two people
-- working on one project cannot silently overwrite each other.
create function public.admin_save_review(
  p_source text, p_id uuid, p_version int, p_c1 int, p_c2 int, p_c3 int, p_c4 int,
  p_status text, p_people int, p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare who text := public._require_admin(); r public.reviews;
begin
  if not (case p_source
      when 'site' then exists (select 1 from public.submissions where team_id = p_id)
      when 'form' then exists (select 1 from public.form_entries where id = p_id)
      else false end) then
    perform public._fail('entry_not_found');
  end if;
  if p_version = 0 then
    insert into public.reviews as x (source, entry_id, c1, c2, c3, c4, status, people, note, updated_by)
    values (p_source, p_id, p_c1, p_c2, p_c3, p_c4, p_status, p_people, nullif(btrim(p_note), ''), who)
    on conflict do nothing returning x.* into r;
  else
    update public.reviews x set c1 = p_c1, c2 = p_c2, c3 = p_c3, c4 = p_c4, status = p_status, people = p_people,
      note = nullif(btrim(p_note), ''), version = x.version + 1, updated_by = who, updated_at = now()
    where x.source = p_source and x.entry_id = p_id and x.version = p_version
    returning x.* into r;
  end if;
  if r.entry_id is null then perform public._fail('review_changed'); end if;
  return to_jsonb(r);
end $$;

create function public.admin_import_form(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare total int; added int;
begin
  perform public._require_admin();
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 2000 then
    perform public._fail('invalid_import');
  end if;
  with up as (
    insert into public.form_entries as f (source_key, submitted_at, emails, participants, people, school, contact, advisor,
      title, track, track_text, abstract, ethics, ethics_permission, ai_use, pdf_url)
    select x.source_key, x.submitted_at, coalesce(x.emails, '{}'), x.participants, x.people, x.school, x.contact, x.advisor,
      x.title, x.track, x.track_text, x.abstract, x.ethics, x.ethics_permission, x.ai_use, x.pdf_url
    from jsonb_to_recordset(p_rows) as x(source_key text, submitted_at timestamptz, emails text[], participants text, people int,
      school text, contact text, advisor text, title text, track int, track_text text, abstract text, ethics text,
      ethics_permission text, ai_use text, pdf_url text)
    on conflict (source_key) do update set
      submitted_at = excluded.submitted_at, emails = excluded.emails, participants = excluded.participants,
      people = excluded.people, school = excluded.school, contact = excluded.contact, advisor = excluded.advisor,
      title = excluded.title, track = excluded.track, track_text = excluded.track_text, abstract = excluded.abstract,
      ethics = excluded.ethics, ethics_permission = excluded.ethics_permission, ai_use = excluded.ai_use,
      pdf_url = excluded.pdf_url, imported_at = now()
    returning (f.xmax = 0) as is_new
  )
  select count(*), count(*) filter (where is_new) into total, added from up;
  return jsonb_build_object('total', total, 'added', added);
end $$;

revoke execute on function public._admin_email(uuid), public.is_admin(), public._require_admin(), public.admin_data(),
  public.admin_save_review(text, uuid, int, int, int, int, int, text, int, text), public.admin_import_form(jsonb)
  from public, anon, authenticated;
grant execute on function public.is_admin(), public.admin_data(),
  public.admin_save_review(text, uuid, int, int, int, int, int, text, int, text), public.admin_import_form(jsonb)
  to authenticated;
