-- The post for friends exactly as an organiser sent it to the bot: text with formatting, picture or video, and the
-- place of the personal link (functions/webinar-bot/post.ts). Null: the built-in post, whose picture is post_photo.
alter table public.webinar_settings add column post jsonb;

-- What an organiser is in the middle of: the button was pressed and the post has not come yet, or it has come and
-- the place for the link is being chosen.
create table public.webinar_drafts (
  telegram_id bigint primary key,
  draft jsonb not null,
  saved_at timestamptz not null default now()
);
alter table public.webinar_drafts enable row level security;
revoke all on public.webinar_drafts from anon, authenticated;
grant all on public.webinar_drafts to service_role;

-- Forgotten after an hour, so a message sent the next day is not taken for the post.
create function public.webinar_draft(p_by bigint) returns jsonb language sql stable set search_path = '' as $$
  select draft from public.webinar_drafts where telegram_id = p_by and saved_at > now() - interval '1 hour'
$$;
create function public.webinar_draft_save(p_by bigint, p_draft jsonb) returns void language sql set search_path = '' as $$
  insert into public.webinar_drafts (telegram_id, draft) values (p_by, p_draft)
  on conflict (telegram_id) do update set draft = excluded.draft, saved_at = now()
$$;
create function public.webinar_use_post(p_by bigint, p_post jsonb) returns void language sql set search_path = '' as $$
  update public.webinar_settings set post = p_post where one;
  delete from public.webinar_drafts where telegram_id = p_by;
$$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('webinar_draft', 'webinar_draft_save', 'webinar_use_post') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
