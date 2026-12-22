-- Closed webinar: registrations collected by the Telegram bot (supabase/functions/webinar-bot).
-- Only the bot (service role) reads and writes this table; the site's API roles get nothing.
-- Organisers read it in the Dashboard, or with /export in the bot.
create table public.webinar_registrations (
  telegram_id bigint primary key,
  telegram_username text,
  -- where the person is in the dialogue: name → grade → region → subscribe → done
  step text not null default 'name' check (step in ('name', 'grade', 'region', 'subscribe', 'done')),
  full_name text check (char_length(btrim(full_name)) between 3 and 80),
  grade smallint check (grade between 0 and 11), -- 0 = "Boshqa" (not a school student)
  region text check (region in ('qr','an','bu','ji','qa','nv','nm','sa','su','si','tv','fa','xo','ts')),
  invite_link text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  joined_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.webinar_registrations enable row level security;
revoke all on public.webinar_registrations from anon, authenticated;
grant all on public.webinar_registrations to service_role;
