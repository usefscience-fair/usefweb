# USEF site

Vite multi-page site: landing (`/`) plus the participant area on Supabase, with project PDFs in
Amazon S3. Students sign in with Google or Telegram; the site sends no e-mail of its own:
`/kirish/` sign-in · `/kabinet/` profile, team, project · `/jamoalar/` team finder · `/taklif/?kod=…` invite link.

```
npm install
cp .env.example .env.local   # fill in Supabase URL + anon key
npm run dev                  # http://localhost:5173
npm run build                # → dist/
```

## Supabase: one-time setup

```
npx supabase login
npx supabase link --project-ref <ref>
npx supabase db push                                  # supabase/migrations/*
npx supabase functions deploy telegram-auth --no-verify-jwt
npx supabase functions deploy submission-file           # S3 links for PDFs, see "AWS" below
npx supabase secrets set TELEGRAM_BOT_TOKEN=<token from @BotFather>
```

Dashboard → Authentication:

- **URL Configuration**: Site URL = `https://usefscience.org`; Redirect URLs =
  `https://usefscience.org/**`, `https://www.usefscience.org/**`, `https://usef-eight.vercel.app/**`
  (Vercel's own address, kept as a fallback) and `http://localhost:5173/**`.
- **Sign In / Providers → Google**: switch on, paste the Client ID and Client Secret (below).
  Leave the **Email** provider switched on: Telegram sign-in uses it internally (a magic-link token
  that is never mailed).

**Google sign-in** (Google Cloud Console, signed in as the USEF Google account):

1. Create a project `USEF`. *Google Auth Platform → Branding*: app name `USEF`, support e-mail,
   authorised domains `ibyfxlsrqbmrkyrywxab.supabase.co` and `usefscience.org`.
2. *Clients → Create client → Web application*.
   Authorised JavaScript origins: `https://usefscience.org`, `https://www.usefscience.org`,
   `https://usef-eight.vercel.app`, `http://localhost:5173`.
   Authorised redirect URI: `https://ibyfxlsrqbmrkyrywxab.supabase.co/auth/v1/callback`.
3. *Audience → Publish app*. In "Testing" mode only the listed test users can sign in and every
   student gets an error.

Google blocks sign-in inside in-app browsers (Telegram, Instagram). The sign-in page detects them
and asks the student to open the page in Chrome/Safari or to use Telegram instead.

A student who signs in once with Google and once with Telegram gets two separate accounts; the page
says so. Telegram accounts have a placeholder address `tg<id>@telegram.usef.invalid`, so reminders
by e-mail reach only Google users.

**Telegram login**: create a bot in @BotFather, run `/setdomain` with `usefscience.org` (the widget does not work on localhost), put the bot username in `VITE_TELEGRAM_BOT` and the token in
`npx supabase secrets set TELEGRAM_BOT_TOKEN=…`. The live site uses `usef_app`. Leave `VITE_TELEGRAM_BOT` empty to show Google only; Vercel applies a change on the next push.

Vercel → Project → Settings → Environment Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_TELEGRAM_BOT`.

## AWS (S3 for PDFs)

Bucket `usefscience-loyihalar`, region `ap-southeast-2` (Sydney): AWS lets this Free plan account use no other.

**S3: project PDFs.** The browser uploads straight to S3 with a one-time form that the
`submission-file` function signs (PDF only, up to 20 MB, only into the student's own team folder,
only before the deadline). The bucket stays private; AWS keys live only in Supabase secrets.

1. In the AWS console open CloudShell, upload `aws/setup-s3.sh` (Actions → Upload file) and run
   `bash setup-s3.sh`. It makes the bucket and a user limited to it, and prints an access key once.
2. Here run `powershell -ExecutionPolicy Bypass -File scripts\s3-connect.ps1` and enter that key.
   It tries a real upload first and saves the key in Supabase only if that works.

`ORIGINS` in `aws/setup-s3.sh` lists the addresses allowed to upload; run the script again after
changing it. Vercel preview URLs are not in it, so PDF upload works only on the production domain
and on localhost.

`aws/ses-production-access.md` is kept from the time sign-in used e-mail codes through Amazon SES;
it is not needed while sign-in is Google + Telegram.

## Organisers' panel (/admin/)

All projects in one list, those from the site and those from the Google Form: scores for criteria 1–4 (65 points),
finalist / reserve / rejected, a count of finalists out of 100 people, students who have not finished, export for Excel.

Only Google accounts listed in `public.admins` get in. Add one in the SQL editor (lower case):

```sql
insert into public.admins (email) values ('name@gmail.com');
```

Google Form answers: in the responses sheet choose File → Download → CSV, then "Formadan yuklash (CSV)" in the panel.
Repeat it any time: answers already imported are updated and keep their scores. PDFs from the form stay in Google Drive,
so organisers need access to the form's Drive folder. Never commit the CSV: this repository is public.

## Running the contest (SQL editor)

```sql
-- deadline, team size, Telegram group link shown on /jamoalar/
update public.settings set registration_deadline = '2027-01-08 23:59:59+05',
  max_team_size = 3, telegram_group_url = 'https://t.me/...';

-- everyone with teams and projects (phones included — organisers only)
select * from public.admin_export;
```

Project PDFs are in the S3 bucket as `<team_id>/loyiha.pdf` (`file_path` in `admin_export`).
Download them all with `aws s3 sync s3://usefscience-loyihalar ./pdfs`.

All writes go through the SQL functions in the migration; they enforce one team per student,
the team-size limit, the deadline and who may do what. Clients cannot touch the tables directly.

`_v1…_v4` folders are earlier static versions (not deployed).
