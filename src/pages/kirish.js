import { supabase } from '../app/supabase.js';
import { $, h, busy, toast, field, mountHeader, requireConfig, safeNext } from '../app/ui.js';
import { errorText } from '../app/errors.js';

const app = $('#app');
const TG_BOT = import.meta.env.VITE_TELEGRAM_BOT;
const RESEND_SECONDS = 60;

mountHeader('kirish');
if (requireConfig(app)) start();

async function start() {
  const { data } = await supabase.auth.getSession();
  if (data.session) { location.replace(safeNext()); return; }
  render();
}

function render() {
  const form = h('div', { class: 'auth__inner' });
  app.replaceChildren(h('div', { class: 'auth' },
    h('section', { class: 'auth__art' },
      h('p', { class: 'mono' }, 'USEF ’27 · RO‘YXATDAN O‘TISH'),
      h('h1', null, 'Kashfiyotingizni', h('br'), 'mamlakatga', h('br'), 'ko‘rsating.'),
      h('ol', null,
        h('li', null, 'Telegram yoki email orqali kiring — akkaunt avtomatik yaratiladi.'),
        h('li', null, 'Profilni to‘ldiring: ism, maktab, sinf, telefon.'),
        h('li', null, 'Jamoa yarating yoki taklif havolasi orqali qo‘shiling. Yakka ishtirok — bir kishilik jamoa.'),
        h('li', null, 'Loyihangizni 8-yanvar, 23:59 gacha yuklang.'))),
    h('section', { class: 'auth__form' }, form)));
  emailStep(form);
}

function telegramBlock() {
  if (!TG_BOT) return null;
  const slot = h('div', { class: 'tg-slot' });
  window.onTelegramAuth = user => signInWithTelegram(user);
  const s = document.createElement('script');
  s.async = true;
  s.src = 'https://telegram.org/js/telegram-widget.js?22';
  s.dataset.telegramLogin = TG_BOT;
  s.dataset.size = 'large';
  s.dataset.radius = '23';
  s.dataset.onauth = 'onTelegramAuth(user)';
  s.dataset.requestAccess = 'write';
  slot.append(s);
  return [slot, h('div', { class: 'divider' }, 'yoki email orqali')];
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

function emailStep(root, presetEmail = '') {
  const email = h('input', { class: 'input', type: 'email', name: 'email', autocomplete: 'email', inputmode: 'email', required: true, value: presetEmail, placeholder: 'ism@example.com' });
  const submit = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Kod yuborish ', h('b', null, '+'));
  const form = h('form', { novalidate: true, onsubmit: e => {
    e.preventDefault();
    const v = email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { email.setAttribute('aria-invalid', 'true'); toast('Email manzilini tekshiring.', 'err'); email.focus(); return; }
    email.removeAttribute('aria-invalid');
    busy(submit, async () => {
      await sendCode(v);
      codeStep(root, v);
    });
  } },
    field('Email', email),
    submit);

  root.replaceChildren(
    h('p', { class: 'kicker' }, h('i', { class: 'dot' }), 'Kirish yoki ro‘yxatdan o‘tish'),
    h('h2', { class: 'page-title' }, 'Kabinetga kirish'),
    h('p', { class: 'page-lead' }, 'Parol kerak emas. Akkauntingiz bo‘lmasa, u avtomatik yaratiladi.'),
    ...(telegramBlock() || []),
    form,
    h('p', { class: 'legal' },
      'Davom etish orqali siz kiritgan ma’lumotlar faqat USEF tanlovini tashkil etish uchun ishlatilishiga rozilik bildirasiz. ',
      '18 yoshga to‘lmagan bo‘lsangiz, ota-onangiz yoki vasiyingiz bundan xabardor bo‘lishi kerak.'));
  if (!TG_BOT) email.focus();
}

async function sendCode(email) {
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true, emailRedirectTo: location.origin + safeNext() },
  });
  if (error) throw error;
}

function codeStep(root, email) {
  const code = h('input', { class: 'input input--code', name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]*', maxlength: 10, required: true, placeholder: '••••••' });
  const submit = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Kirish ', h('b', null, '+'));
  const resend = h('button', { class: 'btn btn--link', type: 'button' });
  let left = RESEND_SECONDS, timer;
  const tick = () => {
    resend.disabled = left > 0;
    resend.textContent = left > 0 ? `Kodni qayta yuborish (${left} s)` : 'Kodni qayta yuborish';
    if (left-- <= 0) clearInterval(timer);
  };
  const restartTimer = () => { left = RESEND_SECONDS; clearInterval(timer); tick(); timer = setInterval(tick, 1000); };
  resend.addEventListener('click', () => busy(resend, async () => { await sendCode(email); toast('Yangi kod yuborildi.'); restartTimer(); }));
  restartTimer();

  const form = h('form', { novalidate: true, onsubmit: e => {
    e.preventDefault();
    const token = code.value.replace(/\D/g, '');
    if (token.length < 6) { code.setAttribute('aria-invalid', 'true'); toast('Xatdagi kodni kiriting.', 'err'); code.focus(); return; }
    busy(submit, async () => {
      const { error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
      if (error) { code.setAttribute('aria-invalid', 'true'); throw error; }
      clearInterval(timer);
      location.replace(safeNext());
    });
  } },
    field('Xatdagi kod', code, { hint: 'Xat kelmasa, «Spam» papkasini tekshiring.' }),
    submit);

  root.replaceChildren(
    h('p', { class: 'kicker' }, h('i', { class: 'dot' }), 'Kod yuborildi'),
    h('h2', { class: 'page-title' }, 'Pochtangizni tekshiring'),
    h('p', { class: 'page-lead' }, h('b', null, email), ' manziliga kod yuborildi. Uni kiriting yoki xatdagi tugmani bosing.'),
    form,
    h('div', { class: 'actions' }, resend,
      h('button', { class: 'btn btn--link', type: 'button', onclick: () => { clearInterval(timer); emailStep(root, email); } }, 'Boshqa email')));
  code.focus();
}
