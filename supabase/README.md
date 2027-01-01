# Supabase

This directory holds the local configuration for your Supabase project, along with the migrations, functions, and seed data you add over time. Commit it to version control, but leave out local CLI state such as `.temp/` and any file with secrets, like `functions/.env`.

Run `supabase --help` to see what the CLI can do, or read the [local development guide](https://supabase.com/docs/guides/local-development).

[Supabase](https://supabase.com) is an open source Postgres development platform.

## Webinar bot (`functions/webinar-bot`)

Entry to the closed webinar: subscription to every required channel → a post with a personal link →
4 friends (`WEBINAR_INVITES`) come by that link and subscribe too → a join-request link to the private
group. The group admits people only through join requests, and the bot approves a request only from an
account that got this far and is still subscribed, so a forwarded group link is useless.
Data: `public.webinar_*` (service role only).

Organisers (`WEBINAR_ADMINS`) write to the bot in private:
- a round video: after a confirmation it goes to everybody, and later to every newcomer;
- the button «Postni almashtirish» (appears after `/start`; the same as `/post`), then the post itself: pictures or a video with
  a text, or a text alone, formatting included, also a post from Telegram's own rich text editor. The personal link goes into the
  empty place of the text (`Register now through:`, `Havola:` with nothing after it, `[link]`, `____`, two empty lines, a link to
  the bot…; rules in `functions/webinar-bot/post.ts`); if the place is not clear, the bot asks after which line to put it. Under
  the post there is only the button «Marafonga qo‘shilish» with the same personal link: a friend comes
  to the bot by it. Telegram drops the whole keyboard of a forwarded message if any button in it is not a plain link.
  An album cannot have buttons, so two pictures and more go out as one rich message (`functions/webinar-bot/rich.ts`);
  old versions of Telegram may ask to update instead of showing it;
- `/eslatma_on`, `/eslatma_off`: reminders every 24 hours (10:00–21:00 Tashkent) to those not finished.
  **Switch them off when the webinar is over;**
- `/havola` and names, one per line: a link of its own for each speaker or partner (`t.me/<bot>?start=<code>`, table
  `webinar_sources`); `/havola` alone lists them. The dashboard shows whom each link brought directly;
- `/tekshir`: is the bot still an admin of every channel and of the group;
- `/export`: CSV of everybody; `/bezak`: applies the bot's description, commands and photo (the name: @BotFather).
  Without a chat: POST with `x-webinar-tick` and `{"do":"dress"}`, or `{"do":"look"}` to only read the profile and rights,
  or `{"do":"words"}` to set only the description and the list of commands.

Participants read English, like the post; organisers read Uzbek. A person sees two short messages: the channels with «Check my subscriptions»,
then the post with the counter under it. Under the channels `WEBINAR_FOLDER` (`t.me/addlist/…`) gives «Follow all in one click»: when a channel
in `WEBINAR_CHANNELS` changes, change it in the folder too. Each channel has its own button with its logo: `WEBINAR_CHANNELS` is `@name=<custom emoji id>,…`. The logos are the emoji set
`marathon_logos_by_<bot>` (pictures in `design/bot/logos`); Telegram shows them only while the owner of the bot has Premium, without it the buttons
come plain. The link is given, and the join request approved, only while the person and at least `WEBINAR_INVITES` friends still follow every channel (`recheck` in `bot.ts`).
The message with the link cannot be forwarded, and nobody but its owner is let in by it.
Friends who left stop counting and see step 1 again. The counter says how many friends opened the bot but do not follow every channel
(a number, no names). The daily reminder of step 1 lists only the channels that are left. Whoever is already in the marathon channel is not removed. Whoever leaves a
channel gets one message asking to follow it again, at most once an hour (`chat_member` updates; `{"do":"updates"}` asks Telegram for them). The post is what
the person forwards: only a forwarded post keeps the picture, formatting, premium emoji and its button. It comes right after
the check, later by «Get my invitation post»; without the words under it people took it for one more invitation. The menu has the same at any moment: `/invitation` (the post), `/channels`.
For some hours of 29 December 2026 the button was a `t.me/share/url` link with plain text, and `usefscience.org/m/?k=<code>` (`public/m/`)
stood in it; the page stays for those messages.

Messages sent before 29 December 2026 have an older button with the same name, so what it needs stays: it opens `public/ulashish/` inside Telegram, which shows Telegram's window for choosing
chats with the post ready, picture included. Old Telegram versions use the bot's inline mode instead; `/bezak` switches it on, run it
after connecting another bot (and change the bot's name in that page). `post.jpg` and the text `T.post` go out only until an organiser sends a post.

Videos and reminders are sent by a cron job in the database (`webinar-tick`, once a minute), about 15 a
second: 10,000 people take about 11 minutes. Order of release: migrations first, then the function.

1. The bot is an **admin** of every required channel and of the private channel or group (with "Invite users").
   `WEBINAR_GROUP_ID`: in a group, send `/id` to the bot; for a channel, copy the link of a post,
   `t.me/c/<number>/1` → `-100<number>`. `/id` in private gives your own id.
2. The bot is separate from @usef_app (the site's sign-in), so a spam limit cannot break the site.
   Its token: `scripts/webinar-bot-connect.ps1`, which also sets the webhook.
3. Settings and deploy:
   ```
   npx supabase db push
   npx supabase secrets set WEBINAR_GROUP_ID=-100… WEBINAR_CHANNELS=@one,@two,@three,@four WEBINAR_ADMINS=<id>,<id>
   npx supabase functions deploy webinar-bot --no-verify-jwt
   ```
4. Revoke the group's other invite links, otherwise people can still come in around the bot.

## Dashboard of the marathon (`/marafon/`)

Page `marafon/index.html` + `src/pages/marafon.js`; numbers come from `marathon_stats()` and `marathon_people()`
(migration `20261229180000_marathon_dashboard.sql`).

- **Access:** a login and a random password, separate from the accounts of the site. Make one, or replace a forgotten one:
  `node scripts/marathon-password.mjs`. For one person: `node scripts/marathon-password.mjs aziza`; to close it: add `--off`.
  The password is shown once, only its hash is stored. A new password signs out everybody who used the old one.
- "Registered" is everybody who pressed Start. A friend counts when they came by the link and joined all the channels.
- Telegram does not tell a bot who forwarded a post, so the page shows how many people had their link opened by somebody.
- "In the closed channel" counts people the bot let in; those who left later are still counted.
