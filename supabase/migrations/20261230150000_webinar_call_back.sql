-- Somebody who has left a channel is asked to come back, at most once an hour.
alter table public.webinar_registrations add column called_back_at timestamptz;

-- True for one caller only: leaving a shared folder brings an update for every channel in it.
create function public.webinar_call_back(p_id bigint) returns boolean language plpgsql set search_path = '' as $$
begin
  update public.webinar_registrations set called_back_at = now()
   where telegram_id = p_id and subscribed_at is not null and blocked_at is null
     and (called_back_at is null or called_back_at < now() - interval '1 hour');
  return found;
end $$;
revoke all on function public.webinar_call_back(bigint) from public, anon, authenticated;
grant execute on function public.webinar_call_back(bigint) to service_role;
