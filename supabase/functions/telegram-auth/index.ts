// Sign in with the Telegram Login Widget.
//
// The widget hands the browser a signed payload. We check the signature with the bot token
// (https://core.telegram.org/widgets/login#checking-authorization), find or create the Supabase
// user for that Telegram id, and return a one-time magic-link token hash. The browser exchanges
// it with supabase.auth.verifyOtp({ token_hash, type: 'magiclink' }) for a normal session.
//
// Secrets:  supabase secrets set TELEGRAM_BOT_TOKEN=123:ABC
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
import { createClient } from 'npm:@supabase/supabase-js@2';

const BOT_TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
const MAX_AGE_SECONDS = 60 * 60; // a widget payload older than an hour is rejected

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function verify(data: Record<string, string>): Promise<boolean> {
  const { hash, ...fields } = data;
  if (!hash || !BOT_TOKEN) return false;
  const checkString = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const secret = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(BOT_TOKEN));
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(checkString)));
  // constant-time compare
  if (sig.length !== hash.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!BOT_TOKEN) return json({ error: 'telegram_not_configured' }, 500);

  let payload: Record<string, unknown>;
  try { payload = await req.json(); } catch { return json({ error: 'bad_request' }, 400); }

  // Only the widget's own fields take part in the signature; values are strings in the check string.
  const allowed = ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date', 'hash'];
  const data: Record<string, string> = {};
  for (const k of allowed) if (payload[k] !== undefined && payload[k] !== null) data[k] = String(payload[k]);

  if (!(await verify(data))) return json({ error: 'invalid_signature' }, 401);
  const age = Date.now() / 1000 - Number(data.auth_date);
  if (!(age >= -60 && age < MAX_AGE_SECONDS)) return json({ error: 'expired' }, 401);
  if (!/^\d+$/.test(data.id)) return json({ error: 'bad_request' }, 400);

  const telegramId = data.id;
  const username = data.username ?? null;
  const fullName = [data.first_name, data.last_name].filter(Boolean).join(' ').trim();
  // Synthetic address: never mailed, only used as the account key for the magic-link exchange.
  const email = `tg${telegramId}@telegram.usef.invalid`;

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: existing, error: findErr } = await admin
    .from('profiles').select('id').eq('telegram_id', telegramId).maybeSingle();
  if (findErr) return json({ error: 'server_error' }, 500);

  if (!existing) {
    const { error } = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      app_metadata: { telegram_id: Number(telegramId), telegram_username: username },
      user_metadata: { full_name: fullName },
    });
    // "already registered" means a previous attempt created the user; carry on to sign in.
    if (error && !/already/i.test(error.message)) return json({ error: 'server_error' }, 500);
  }

  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  if (linkErr || !link?.properties?.hashed_token) return json({ error: 'server_error' }, 500);

  // Supabase Auth inserts the user first and adds app_metadata afterwards, so the sign-up trigger
  // does not see the Telegram id. Write it here; this also repairs accounts created without it.
  // A failure must not block the sign-in: the next one tries again.
  const { error: saveErr } = await admin.from('profiles')
    .update({ telegram_id: telegramId, telegram_username: username }).eq('id', link.user.id);
  if (saveErr) console.error('telegram id not saved', saveErr.message);

  return json({ token_hash: link.properties.hashed_token });
});
