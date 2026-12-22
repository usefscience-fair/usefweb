// Project PDFs live in a private Amazon S3 bucket, not in Supabase Storage.
//
// The browser never sees AWS keys. A signed-in student asks this function for
//   { action: 'upload' }   → a presigned POST form for <team_id>/loyiha.pdf: PDF only, up to 20 MB, valid 10 min
//   { action: 'download' } → a presigned GET link to the team's PDF, valid 5 min
//   { action: 'admin_download', team_id } → the same for any team, for organisers in public.admins only
// The team is looked up with get_my_state() under the caller's own JWT, so the same rules as the rest
// of the API apply: only members of that team, and uploads only before the deadline.
//
// Secrets: supabase secrets set S3_BUCKET=… S3_REGION=ap-southeast-2 S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=…
// SUPABASE_URL and SUPABASE_ANON_KEY are provided by the platform.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { S3Client, GetObjectCommand } from 'npm:@aws-sdk/client-s3@3';
import { createPresignedPost } from 'npm:@aws-sdk/s3-presigned-post@3';
import { getSignedUrl } from 'npm:@aws-sdk/s3-request-presigner@3';

const MAX_BYTES = 20 * 1024 * 1024; // keep in step with MAX_PDF_MB in src/app/constants.js
const BUCKET = Deno.env.get('S3_BUCKET') ?? '';
const REGION = Deno.env.get('S3_REGION') ?? '';
const ACCESS_KEY_ID = Deno.env.get('S3_ACCESS_KEY_ID') ?? '';
const SECRET_ACCESS_KEY = Deno.env.get('S3_SECRET_ACCESS_KEY') ?? '';

const s3 = BUCKET && REGION && ACCESS_KEY_ID && SECRET_ACCESS_KEY
  ? new S3Client({ region: REGION, credentials: { accessKeyId: ACCESS_KEY_ID, secretAccessKey: SECRET_ACCESS_KEY } })
  : null;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const pdfLink = (key: string) => getSignedUrl(s3!, new GetObjectCommand({
  Bucket: BUCKET,
  Key: key,
  ResponseContentType: 'application/pdf',
  ResponseContentDisposition: 'inline; filename="loyiha.pdf"',
}), { expiresIn: 300 });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!s3) return json({ error: 'storage_not_configured' }, 500);

  const authorization = req.headers.get('Authorization');
  if (!authorization) return json({ error: 'not_authenticated' }, 401);

  let action: unknown, team_id: unknown;
  try { ({ action, team_id } = await req.json()); } catch { return json({ error: 'bad_request' }, 400); }
  if (action !== 'upload' && action !== 'download' && action !== 'admin_download') return json({ error: 'bad_request' }, 400);

  // Runs as the caller: an anon key or a stale token gets "not_authenticated" / "permission denied".
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  if (action === 'admin_download') {
    if (typeof team_id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(team_id)) return json({ error: 'bad_request' }, 400);
    const { data: isAdmin, error } = await db.rpc('is_admin');
    if (error || isAdmin !== true) return json({ error: 'not_admin' }, 403);
    try { return json({ url: await pdfLink(`${team_id}/loyiha.pdf`) }); } catch (e) {
      console.error('s3', e);
      return json({ error: 'server_error' }, 500);
    }
  }

  const { data: state, error } = await db.rpc('get_my_state');
  if (error) {
    if (/not_authenticated|permission denied|JWT/i.test(error.message)) return json({ error: 'not_authenticated' }, 401);
    console.error('get_my_state', error);
    return json({ error: 'server_error' }, 500);
  }

  const team = state?.team;
  if (!team?.id) return json({ error: 'not_in_team' }, 403);
  const key = `${team.id}/loyiha.pdf`;

  try {
    if (action === 'upload') {
      if (!state.settings?.open) return json({ error: 'registration_closed' }, 403);
      const { url, fields } = await createPresignedPost(s3, {
        Bucket: BUCKET,
        Key: key,
        Fields: { 'Content-Type': 'application/pdf' },
        Conditions: [['content-length-range', 1, MAX_BYTES], ['eq', '$Content-Type', 'application/pdf']],
        Expires: 600,
      });
      return json({ url, fields, path: key });
    }

    if (!team.submission?.file_path) return json({ error: 'no_file' }, 404);
    return json({ url: await pdfLink(key) });
  } catch (e) {
    console.error('s3', e);
    return json({ error: 'server_error' }, 500);
  }
});
