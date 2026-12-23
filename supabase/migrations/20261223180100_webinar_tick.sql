-- Once a minute, and only if there is something to send, wake the bot (functions/webinar-bot, header x-webinar-tick).
create extension if not exists pg_cron;
create extension if not exists pg_net;

create function public.webinar_tick() returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.webinar_broadcasts where status = 'sending')
     or exists (select 1 from public.webinar_deliveries where status in ('pending', 'sending'))
     or (public.webinar_reminder_due(now()) and exists (select 1 from public.webinar_registrations
          where step <> 'done' and blocked_at is null and not reminders_off
            and coalesce(last_reminder_at, created_at) <= now() - interval '24 hours')) then
    perform net.http_post(
      url := 'https://ibyfxlsrqbmrkyrywxab.supabase.co/functions/v1/webinar-bot',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webinar-tick', (select tick_token from public.webinar_settings)),
      body := '{}'::jsonb);
  end if;
end $$;
revoke all on function public.webinar_tick() from public, anon, authenticated;

select cron.schedule('webinar-tick', '* * * * *', 'select public.webinar_tick()');
