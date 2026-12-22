// Webhook of the Telegram bot for the closed USEF webinar. The dialogue itself is in bot.ts.
//
// Secrets (npx supabase secrets set NAME=value --remote=<ref>):
//   TELEGRAM_BOT_TOKEN       token from @BotFather (the same bot as the site's Telegram login)
//   WEBINAR_WEBHOOK_SECRET   a random string; Telegram sends it back with every update
//   WEBINAR_GROUP_ID         numeric id of the private webinar group, e.g. -1001234567890
//   WEBINAR_CHANNELS         required channels, comma-separated, e.g. @sparkscience
//   WEBINAR_ADMINS           Telegram ids that may use /export, comma-separated
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
//
// The bot must be an admin of every channel in WEBINAR_CHANNELS (to check subscriptions) and of
// the group, with "Invite users" (to make links and approve join requests). Setup: supabase/README.md.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createBot, normalizeChannel, type Registration } from './bot.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const TOKEN = env('TELEGRAM_BOT_TOKEN');
const SECRET = env('WEBINAR_WEBHOOK_SECRET');
const ids = (s: string) => s.split(',').map((x) => Number(x.trim())).filter((n) => Number.isSafeInteger(n) && n !== 0);

const api = `https://api.telegram.org/bot${TOKEN}`;
async function tg(method: string, body: Record<string, unknown>) {
  const res = await fetch(`${api}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!out.ok) throw new Error(`${method}: ${out.description ?? res.status}`);
  return out.result;
}
async function sendFile(chatId: number, filename: string, content: string, caption?: string) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', caption);
  form.append('document', new Blob([content], { type: 'text/csv' }), filename);
  const res = await fetch(`${api}/sendDocument`, { method: 'POST', body: form });
  const out = await res.json().catch(() => ({}));
  if (!out.ok) throw new Error(`sendDocument: ${out.description ?? res.status}`);
}

const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});
const table = () => sb.from('webinar_registrations');
const db = {
  async get(id: number) {
    const { data, error } = await table().select('*').eq('telegram_id', id).maybeSingle();
    if (error) throw error;
    return data as Registration | null;
  },
  async save(row: Partial<Registration> & { telegram_id: number }) {
    const { error } = await table().upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'telegram_id' });
    if (error) throw error;
  },
  async all() {
    const { data, error } = await table().select('*').order('created_at');
    if (error) throw error;
    return data as Registration[];
  },
};

// Constant-time comparison, so the secret cannot be guessed from response times.
function sameSecret(got: string): boolean {
  if (!SECRET || got.length !== SECRET.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ SECRET.charCodeAt(i);
  return diff === 0;
}

const handle = createBot({
  tg, sendFile, db,
  groupId: Number(env('WEBINAR_GROUP_ID')),
  channels: env('WEBINAR_CHANNELS').split(',').filter((s) => s.trim()).map(normalizeChannel),
  admins: ids(env('WEBINAR_ADMINS')),
});

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  // Only Telegram knows the secret (it was passed to setWebhook).
  if (!sameSecret(req.headers.get('x-telegram-bot-api-secret-token') ?? '')) {
    return new Response('forbidden', { status: 403 });
  }
  let update: unknown;
  try { update = await req.json(); } catch { return new Response('bad request', { status: 400 }); }
  try {
    await handle(update);
  } catch (e) {
    // Answer 200 anyway: a non-200 makes Telegram resend the same update again and again.
    console.error('update failed', e, JSON.stringify(update).slice(0, 500));
  }
  return new Response('ok');
});
