# USEF site

Vite multi-page site: landing (`/`) plus the participant area on Supabase, with project PDFs in
Amazon S3 and sign-in e-mails sent through Amazon SES:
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

- **URL Configuration**: Site URL = production domain; Redirect URLs = `https://<domain>/**` and `http://localhost:5173/**`.
- **SMTP**: Amazon SES, see "AWS" below. The built-in sender only mails project members and is limited to a few e-mails per hour — registration will not work without this.
- **Email Templates** → *Magic Link* and *Confirm signup*: paste `supabase/templates/magic_link.html` (it shows the 6-digit `{{ .Token }}` code and the link).
- **Rate limits**: with custom SMTP Supabase still caps "emails sent per hour" (30 by default). Raise it to about 500 before registration opens.

Telegram login: create a bot in @BotFather, run `/setdomain` with the production domain (the widget does not work on localhost), put the bot username in `VITE_TELEGRAM_BOT`. Leave it empty to show e-mail sign-in only.

Vercel → Project → Settings → Environment Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_TELEGRAM_BOT`.

## AWS (S3 for PDFs, SES for e-mail)

Use one region for both, e.g. `eu-central-1` (Frankfurt). Replace `CHANGE-ME-BUCKET` and
`CHANGE-ME-DOMAIN` in the files under `aws/` first. The bucket name must be globally unique.

**S3: project PDFs.** The browser uploads straight to S3 with a one-time form that the
`submission-file` function signs (PDF only, up to 20 MB, only into the student's own team folder,
only before the deadline). The bucket stays private; AWS keys live only in Supabase secrets.

```
aws s3api create-bucket --bucket CHANGE-ME-BUCKET --region eu-central-1 --create-bucket-configuration LocationConstraint=eu-central-1
aws s3api put-public-access-block --bucket CHANGE-ME-BUCKET --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-cors --bucket CHANGE-ME-BUCKET --cors-configuration file://aws/s3-cors.json
aws s3api put-bucket-policy --bucket CHANGE-ME-BUCKET --policy file://aws/bucket-policy.json
aws iam create-user --user-name usef-submissions
aws iam put-user-policy --user-name usef-submissions --policy-name team-pdfs --policy-document file://aws/iam-policy.json
aws iam create-access-key --user-name usef-submissions
npx supabase secrets set S3_BUCKET=CHANGE-ME-BUCKET S3_REGION=eu-central-1 S3_ACCESS_KEY_ID=<AccessKeyId> S3_SECRET_ACCESS_KEY=<SecretAccessKey>
```

`aws/s3-cors.json` lists the origins allowed to upload. Vercel preview URLs are not in it, so PDF
upload works only on the production domain and on localhost.

**SES: sign-in e-mails** (console, region as above):

1. *Identities → Create identity → Domain*: the site's domain. Add the three DKIM CNAME records to
   DNS, plus a DMARC record: TXT `_dmarc` = `v=DMARC1; p=none;`.
2. *Account dashboard → Request production access*: text in `aws/ses-production-access.md`.
   Until it is approved SES only mails addresses verified in the console. Ask early.
3. *SMTP settings → Create SMTP credentials*. These are a separate username/password, not the
   S3 access key.
4. Supabase → Authentication → Emails → SMTP: host `email-smtp.eu-central-1.amazonaws.com`,
   port `587`, the SMTP username/password, sender `noreply@<domain>`, name `USEF`.

## Running the contest (SQL editor)

```sql
-- deadline, team size, Telegram group link shown on /jamoalar/
update public.settings set registration_deadline = '2027-01-03 23:59:59+05',
  max_team_size = 3, telegram_group_url = 'https://t.me/...';

-- everyone with teams and projects (phones included — organisers only)
select * from public.admin_export;
```

Project PDFs are in the S3 bucket as `<team_id>/loyiha.pdf` (`file_path` in `admin_export`).
Download them all with `aws s3 sync s3://<bucket> ./pdfs`.

All writes go through the SQL functions in the migration; they enforce one team per student,
the team-size limit, the deadline and who may do what. Clients cannot touch the tables directly.

`_v1…_v4` folders are earlier static versions (not deployed).
