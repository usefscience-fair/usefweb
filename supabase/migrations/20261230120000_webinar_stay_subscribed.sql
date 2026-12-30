-- Friends count only while they follow the channels. The bot asks Telegram before it gives the link and before it lets
-- somebody in, and reports here who has left. Those people start again from step 1.

create function public.webinar_friends(p_id bigint) returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(telegram_id order by subscribed_at), '[]') from public.webinar_registrations
  where invited_by = p_id and subscribed_at is not null
$$;

-- Too few friends are left: 'done' goes back to 'invite', unless the person is in the channel already.
create function public.webinar_left(p_id bigint, p_left jsonb, p_need int) returns jsonb
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.webinar_registrations where telegram_id = p_id for update; -- as in webinar_promote
  update public.webinar_registrations set step = 'subscribe', subscribed_at = null, updated_at = now(),
      completed_at = case when joined_at is not null then completed_at end
   where invited_by = p_id and telegram_id in (select value::bigint from jsonb_array_elements_text(p_left));
  update public.webinar_registrations set step = 'invite', completed_at = null, updated_at = now()
   where telegram_id = p_id and step = 'done' and joined_at is null
     and (select count(*) from public.webinar_registrations f where f.invited_by = p_id and f.subscribed_at is not null) < p_need;
  return public.webinar_person(p_id);
end $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('webinar_friends', 'webinar_left') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
