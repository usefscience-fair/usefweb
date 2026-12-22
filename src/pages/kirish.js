import { supabase } from '../app/supabase.js';
import { $, h, busy, toast, field, mountHeader, requireConfig, safeNext } from '../app/ui.js';
import { errorText } from '../app/errors.js';

const app = $('#app');
const TG_BOT = import.meta.env.VITE_TELEGRAM_BOT;

// Google refuses sign-in inside in-app browsers (Telegram, Instagram, Facebook, Android WebView)
// with "403 disallowed_useragent", so there we ask the student to open the page in a real browser.
const IN_APP = /Telegram|Instagram|FBAN|FBAV|FB_IAB|Line\/|; wv\)/i.test(navigator.userAgent);

mountHeader('kirish');
if (requireConfig(app)) start();

async function start() {
  // Back from Google: on success the session is read from the URL by the client, on failure the
  // provider's message comes back in the query or the hash.
  const back = new URLSearchParams(location.hash.slice(1) + '&' + location.search.slice(1));
  const oauthError = back.get('error_description') || back.get('error');
  const { data } = await supabase.auth.getSession();
  if (data.session) { location.replace(safeNext()); return; }
  render(await enabledProviders());
  if (oauthError) {
    history.replaceState(null, '', location.pathname + (safeNext() !== '/kabinet/' ? '?next=' + encodeURIComponent(safeNext()) : ''));
    toast('Google orqali kirib bo‘lmadi: ' + oauthError.replace(/\+/g, ' '), 'err');
  }
}

/** Which sign-in methods are switched on in Supabase, so a disabled one never shows a button. */
async function enabledProviders() {
  let google = false;
  try {
    const r = await fetch(import.meta.env.VITE_SUPABASE_URL + '/auth/v1/settings', { headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY } });
    google = Boolean((await r.json()).external?.google);
  } catch { /* offline: show nothing rather than a button that fails */ }
  return { google, telegram: Boolean(TG_BOT) };
}

function render(providers) {
  const form = h('div', { class: 'auth__inner' });
  app.replaceChildren(h('div', { class: 'auth' },
    h('section', { class: 'auth__art' },
      h('p', { class: 'mono' }, 'USEF ’27 · RO‘YXATDAN O‘TISH'),
      h('h1', null, 'Kashfiyotingizni', h('br'), 'mamlakatga', h('br'), 'ko‘rsating.'),
      h('ol', null,
        h('li', null, (providers.telegram ? 'Google yoki Telegram' : 'Google') + ' orqali kiring — akkaunt avtomatik yaratiladi.'),
        h('li', null, 'Profilni to‘ldiring: ism, maktab, sinf, telefon.'),
        h('li', null, 'Jamoa yarating yoki taklif havolasi orqali qo‘shiling. Yakka ishtirok — bir kishilik jamoa.'),
        h('li', null, 'Loyihangizni 8-yanvar, 23:59 gacha yuklang.'))),
    h('section', { class: 'auth__form' }, form)));
  signInStep(form, providers);
}

function signInStep(root, { google, telegram }) {
  const parts = [];
  if (google) parts.push(googleBlock());
  if (google && telegram) parts.push(h('div', { class: 'divider' }, 'yoki'));
  if (telegram) parts.push(telegramBlock());
  if (!parts.length) parts.push(h('div', { class: 'notice notice--warn' }, 'Kirish hali sozlanmagan. Birozdan so‘ng qayta urinib ko‘ring.'));

  root.replaceChildren(
    h('p', { class: 'kicker' }, h('i', { class: 'dot' }), 'Kirish yoki ro‘yxatdan o‘tish'),
    h('h2', { class: 'page-title' }, 'Kabinetga kirish'),
    h('p', { class: 'page-lead' }, 'Parol kerak emas. Akkauntingiz bo‘lmasa, u avtomatik yaratiladi.'),
    ...parts,
    ...(google && telegram ? [h('p', { class: 'hint' }, 'Har safar bir xil usulda kiring: Google va Telegram — bu ikki alohida akkaunt.')] : []),
    h('p', { class: 'legal' },
      'Davom etish orqali siz kiritgan ma’lumotlar faqat USEF tanlovini tashkil etish uchun ishlatilishiga rozilik bildirasiz. ',
      '18 yoshga to‘lmagan bo‘lsangiz, ota-onangiz yoki vasiyingiz bundan xabardor bo‘lishi kerak. ',
      h('a', { href: '/maxfiylik/' }, 'Maxfiylik siyosati')));
}

function googleBlock() {
  if (IN_APP) {
    return h('div', { class: 'notice notice--warn' },
      'Google ilova ichidagi brauzerda kirishga ruxsat bermaydi. Sahifani Chrome yoki Safari’da oching ',
      '(⋮ yoki «…» → «Brauzerda ochish»)', TG_BOT ? ' yoki Telegram orqali kiring.' : '.');
  }
  const btn = h('button', { class: 'btn btn--primary btn--google', type: 'button' },
    googleIcon(),
    'Google orqali kirish');
  btn.addEventListener('click', () => busy(btn, async () => {
    const back = location.origin + '/kirish/' + (safeNext() !== '/kabinet/' ? '?next=' + encodeURIComponent(safeNext()) : '');
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: back, queryParams: { prompt: 'select_account' } },
    });
    if (error) throw error;
    await new Promise(() => {}); // the browser is leaving for Google; keep the button busy
  }));
  return btn;
}

function googleIcon() {
  const i = h('span', { class: 'gicon', 'aria-hidden': 'true' });
  i.innerHTML = '<svg viewBox="0 0 18 18" width="18" height="18">' +
      '<path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/>' +
      '<path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/>' +
      '<path fill="#FBBC05" d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/>' +
      '<path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/>' + '</svg>';
  return i;
}

function telegramBlock() {
  const slot = h('div', { class: 'tg-slot' });
  window.onTelegramAuth = user => signInWithTelegram(user);
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://telegram.org/js/telegram-widget.js?22';
  s.dataset.telegramLogin = TG_BOT;
  s.dataset.size = 'large';
  s.dataset.lang = 'uz';
  s.dataset.radius = '23';
  s.dataset.onauth = 'onTelegramAuth(user)';
  s.dataset.requestAccess = 'write';
  slot.append(s);
  return slot;
}

async function signInWithTelegram(user) {
  try {
    const { data, error } = await supabase.functions.invoke('telegram-auth', { body: user });
    if (error) {
      let code = '';
      try { code = (await error.context.json()).error; } catch { /* not json */ }
      throw new Error(code || error.message);
    }
    const { error: vErr } = await supabase.auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' });
    if (vErr) throw vErr;
    location.replace(safeNext());
  } catch (e) {
    toast(errorText(e), 'err');
  }
}
