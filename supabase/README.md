# Supabase

This directory holds the local configuration for your Supabase project, along with the migrations, functions, and seed data you add over time. Commit it to version control, but leave out local CLI state such as `.temp/` and any file with secrets, like `functions/.env`.

Run `supabase --help` to see what the CLI can do, or read the [local development guide](https://supabase.com/docs/guides/local-development).

[Supabase](https://supabase.com) is an open source Postgres development platform.

## Webinar bot (`functions/webinar-bot`)

Entry to the closed webinar, no questions asked: subscription to the required
channels → a join-request link to the private group. The group admits people only through join
requests, and the bot approves a request only from an account that passed the check in the bot and is still subscribed,
so a forwarded link is useless. Data: `public.webinar_registrations` (service role only);
`/export` in the bot sends admins a CSV.

1. The bot is an **admin** of every required channel and of the group (with "Invite users").
   In the group, send `/id` to the bot: it answers with the group id and your own id.
2. Secrets and deploy:
   ```
   npx supabase db push
   npx supabase secrets set WEBINAR_GROUP_ID=-100… WEBINAR_CHANNELS=@usefscience,@sparkscience WEBINAR_ADMINS=<id>,<id> WEBINAR_WEBHOOK_SECRET=<random>
   npx supabase functions deploy webinar-bot --no-verify-jwt
   ```
   `TELEGRAM_BOT_TOKEN` is shared with `telegram-auth`.
3. Point the bot at the function (once):
   ```
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook" \
     -d url=https://<ref>.supabase.co/functions/v1/webinar-bot \
     -d secret_token=<WEBINAR_WEBHOOK_SECRET> \
     -d 'allowed_updates=["message","callback_query","chat_join_request"]'
   ```
4. Revoke the group's other invite links, otherwise people can still come in around the bot.
