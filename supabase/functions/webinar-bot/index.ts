// Webhook of the Telegram bot for the closed USEF webinar. The dialogue itself is in bot.ts.
//
// Secrets (npx supabase secrets set NAME=value --remote=<ref>):
//   WEBINAR_BOT              username of the bot, without @
//   WEBINAR_BOT_TOKEN        its token from @BotFather
//   WEBINAR_BOT_SECRET       a random string; Telegram sends it back with every update
// These three are set by scripts/webinar-bot-connect.ps1. It is a bot of its own on purpose: should
// Telegram limit it for spam, the site's sign-in through @usef_app keeps working.
//   TELEGRAM_BOT_TOKEN, WEBINAR_WEBHOOK_SECRET   @usef_app, which did this job before: it only shows the way here
//   WEBINAR_GROUP_ID         numeric id of the private webinar group, e.g. -1001234567890
//   WEBINAR_CHANNELS         required channels, comma-separated, e.g. @sparkscience
//   WEBINAR_FOLDER           t.me/addlist/… with the same channels, for «Follow all in one click»; without it there is no such button
//   WEBINAR_INVITES          how many friends a person must bring, 4 if not set
//   WEBINAR_ADMINS           Telegram ids of organisers, comma-separated: /export, /post, /eslatma, /bezak, round videos
// The database calls this function once a minute with x-webinar-tick (migration …_webinar_tick.sql).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
//
// The bot must be an admin of every channel in WEBINAR_CHANNELS (to check subscriptions) and of
// the group, with "Invite users" (to make links and approve join requests). Setup: supabase/README.md.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { AVATAR_JPG, COVER_JPG, POST_JPG } from './art.ts';
import { createBot, normalizeChannel, TgError } from './bot.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const BOT = env('WEBINAR_BOT');
const TOKEN = env('WEBINAR_BOT_TOKEN');
const SECRET = env('WEBINAR_BOT_SECRET');
const OLD_TOKEN = env('TELEGRAM_BOT_TOKEN');
const OLD_SECRET = env('WEBINAR_WEBHOOK_SECRET');
const SITE = 'https://usefscience.org';
const ids = (s: string) => s.split(',').map((x) => Number(x.trim())).filter((n) => Number.isSafeInteger(n) && n !== 0);

// One call to Telegram. If it asks to wait (429) or is down for a moment, wait and repeat.
async function call(method: string, init: () => RequestInit, attempts = 3, token = TOKEN) {
  for (let attempt = 1; ; attempt++) {
    let failure: TgError;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', ...init() });
      const out = await res.json().catch(() => ({}));
      if (out.ok) return out.result;
      failure = new TgError(`${method}: ${out.description ?? res.status}`, out.error_code ?? res.status, out.parameters?.retry_after ?? 0);
    } catch {
      failure = new TgError(`${method}: no connection`, 503); // the address holds the token: never log the original error
    }
    const wait = failure.code === 429 ? failure.retryAfter : failure.code >= 500 ? attempt : Infinity;
    if (attempt >= attempts || wait > 20) throw failure;
    await new Promise((r) => setTimeout(r, wait * 1000 + Math.random() * 500));
  }
}
// Logos in the buttons work only while the owner of the bot has Telegram Premium. If Telegram refuses them, the same
// message goes without them: a decoration must not stop the first step.
const ICON = /,?"icon_custom_emoji_id":"\d+"/g;
async function plainIfRefused<R>(markup: string, go: (markup: string) => Promise<R>): Promise<R> {
  try { return await go(markup); } catch (e) {
    if (!(e instanceof TgError) || e.code !== 400 || /not modified|not found|deactivated/i.test(e.message) || markup.search(ICON) < 0) throw e;
    console.error('sent without logos', e.message);
    return go(markup.replace(ICON, ''));
  }
}
const send = (attempts?: number) => (method: string, body: Record<string, unknown>) =>
  plainIfRefused(JSON.stringify(body), (b) => call(method, () => ({ headers: { 'Content-Type': 'application/json' }, body: b }), attempts));
const tg = send(), tgOnce = send(1);
async function sendFile(chatId: number, filename: string, content: string, caption?: string) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', caption);
  form.append('document', new Blob([content], { type: 'text/csv' }), filename);
  await call('sendDocument', () => ({ body: form }));
}

const jpg = (b64: string) => new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' });
const upload = (method: string, form: FormData) => call(method, () => ({ body: form }));
// Telegram keeps an uploaded picture under a file_id; reuse it while this instance is warm.
const pictures = { cover: { file: COVER_JPG, id: '' }, post: { file: POST_JPG, id: '' } };
async function sendPicture(which: 'cover' | 'post', chatId: number, caption: string, reply_markup: unknown) {
  const picture = pictures[which];
  const sent = await plainIfRefused(JSON.stringify(reply_markup), (markup) => {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    form.append('reply_markup', markup);
    if (picture.id) form.append('photo', picture.id); else form.append('photo', jpg(picture.file), 'marathon.jpg');
    return upload('sendPhoto', form);
  });
  return picture.id = sent.photo?.at(-1)?.file_id ?? '';
}
// Sending the post by the bot's name typed in a chat works through inline mode: switch it on and ask Telegram for its queries.
async function enableSharing() {
  await tg('setMySettings', { supports_inline_queries: true });
  const now = await tg('getWebhookInfo', {});
  await tg('setWebhook', {
    url: now.url, secret_token: SECRET, max_connections: now.max_connections,
    allowed_updates: ['message', 'callback_query', 'chat_join_request', 'inline_query', 'chat_member'],
  });
}
async function setAvatar() {
  const form = new FormData();
  form.append('photo', JSON.stringify({ type: 'static', photo: 'attach://avatar' }));
  form.append('avatar', jpg(AVATAR_JPG), 'avatar.jpg');
  await upload('setMyProfilePhoto', form);
}

const sb = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await sb.rpc(name, args);
  if (error) throw error;
  return data;
}

// Who opened the page: Telegram signs the data with the bot's token. Null if it is not from Telegram or older than a day.
async function whoOpened(initData: string): Promise<number | null> {
  const data = new URLSearchParams(initData);
  const hash = data.get('hash') ?? '';
  if (!/^[0-9a-f]{64}$/.test(hash) || !(Number(data.get('auth_date')) > Date.now() / 1000 - 86400)) return null;
  data.delete('hash');
  const bytes = (s: string) => new TextEncoder().encode(s);
  const key = (raw: BufferSource, use: KeyUsage) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, [use]);
  const secret = await crypto.subtle.sign('HMAC', await key(bytes('WebAppData'), 'sign'), bytes(TOKEN));
  const lines = [...data].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const signature = Uint8Array.from(hash.match(/../g)!, (h) => parseInt(h, 16));
  if (!await crypto.subtle.verify('HMAC', await key(secret, 'verify'), signature, bytes(lines))) return null;
  return JSON.parse(data.get('user') ?? '{}').id ?? null;
}
// The page usefscience.org/ulashish/ asks for the person's post.
async function sharePage(req: Request) {
  const headers = { 'Access-Control-Allow-Origin': SITE };
  try {
    const user = await whoOpened(await req.text());
    if (!user) return new Response('forbidden', { status: 403, headers });
    return Response.json({ id: await bot.share(user) }, { headers });
  } catch (e) {
    console.error('share failed', e);
    return new Response('busy', { status: 503, headers });
  }
}

// Constant-time comparison, so the secret cannot be guessed from response times.
function sameSecret(got: string, want: string): boolean {
  if (!want || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

// WEBINAR_CHANNELS: "@name=5368…,@name", the number is the custom emoji with the channel's logo
const CHANNELS = env('WEBINAR_CHANNELS').split(',').filter((s) => s.trim()).map((s) => {
  const [name, icon = ''] = s.split('=');
  return [normalizeChannel(name), icon.trim()];
});

const bot = createBot({
  tg, tgOnce, rpc, sendFile, sendPicture, setAvatar, enableSharing,
  later: (work) => EdgeRuntime.waitUntil(work),
  username: BOT,
  need: Number(env('WEBINAR_INVITES') || 4),
  groupId: Number(env('WEBINAR_GROUP_ID')),
  channels: CHANNELS.map(([name]) => name),
  folder: env('WEBINAR_FOLDER').trim(),
  icons: Object.fromEntries(CHANNELS.filter(([, icon]) => icon)),
  admins: ids(env('WEBINAR_ADMINS')),
});

// What @usef_app answers now. Join requests are left to the new bot.
async function oldBot(update: any) {
  const old = (method: string, body: Record<string, unknown>) =>
    call(method, () => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), 3, OLD_TOKEN);
  const cb = update.callback_query;
  if (cb) await old('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
  const chat = (cb?.message ?? update.message)?.chat;
  if (chat?.type !== 'private') return;
  if (update.message?.text === '/bezak' && ids(env('WEBINAR_ADMINS')).includes(chat.id)) {
    await old('setMyDescription', { description: 'usefscience.org saytiga Telegram orqali kirish boti.' });
    await old('setMyShortDescription', { short_description: 'usefscience.org saytiga Telegram orqali kirish boti.' });
    await old('setMyCommands', { commands: [] });
    await old('deleteMyCommands', { scope: { type: 'chat', chat_id: chat.id } });
    return old('sendMessage', { chat_id: chat.id, text: '✅ Tavsif yangilandi.' });
  }
  return old('sendMessage', {
    chat_id: chat.id, text: 'Marafonga qo‘shilish uchun yangi botimizga o‘ting.',
    reply_markup: { inline_keyboard: [[{ text: '@' + BOT, url: `https://t.me/${BOT}` }]] },
  });
}

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  if (new URL(req.url).searchParams.has('share')) return sharePage(req);
  const tickToken = req.headers.get('x-webinar-tick');
  if (tickToken) {
    const s = await rpc('webinar_get_settings');
    if (!sameSecret(tickToken, s?.tick_token ?? '')) return new Response('forbidden', { status: 403 });
    // {"do":"look"} shows the bot's profile and rights, {"do":"dress"} applies the profile: /tekshir and /bezak without a chat
    const { do: what, also } = (await req.json().catch(() => null)) ?? {};
    // {"do":"look","also":"@name"} checks a channel before it goes into WEBINAR_CHANNELS
    if (what === 'look') return new Response(await bot.look(also));
    if (what === 'dress') return new Response(await bot.dress());
    if (what === 'words') return new Response(await bot.words()); // only the description and the list of commands
    if (what === 'updates') { await enableSharing(); return new Response('ok'); } // which updates Telegram sends here
    if (what === 'photo') return new Response(await bot.photo()); // design/bot/post.jpg into the organiser's post
    // answer at once, the sending goes on in the background
    EdgeRuntime.waitUntil(bot.tick().catch((e) => console.error('tick failed', e)));
    return new Response('ok', { status: 202 });
  }
  // Only Telegram knows the secrets (they were passed to setWebhook).
  const got = req.headers.get('x-telegram-bot-api-secret-token') ?? '';
  const isOld = sameSecret(got, OLD_SECRET);
  if (!isOld && !sameSecret(got, SECRET)) {
    return new Response('forbidden', { status: 403 });
  }
  let update: unknown;
  try { update = await req.json(); } catch { return new Response('bad request', { status: 400 }); }
  try {
    await (isOld ? oldBot(update) : bot.handle(update));
  } catch (e) {
    console.error('update failed', e);
    // Telegram is overloaded: ask it to bring this update again. Any other error would only repeat itself.
    if (e instanceof TgError && (e.code === 429 || e.code >= 500)) return new Response('busy', { status: 503 });
  }
  return new Response('ok');
});
