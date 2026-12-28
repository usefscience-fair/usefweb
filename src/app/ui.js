import './cursors.js';
import { supabase, configured } from './supabase.js';
import { errorText } from './errors.js';
import { TRACKS, REGIONS } from './constants.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/**
 * Tiny DOM builder. Strings always become text nodes, so user content can never inject HTML.
 * h('button', { class: 'btn', onclick: fn, disabled: true }, 'Text', child, [more])
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) { if (p.startsWith('--')) el.style.setProperty(p, x); else el.style[p] = x; }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

let toastTimer;
export function toast(msg, kind = 'ok') {
  let el = $('#toast');
  if (!el) el = h('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
  // an open modal dialog covers everything outside it
  const host = $('dialog[open]') || document.body;
  if (el.parentNode !== host) host.append(el);
  el.textContent = msg;
  el.className = `toast toast--${kind} is-on`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), kind === 'err' ? 6000 : 3500);
}

/** Run an async action from a button: disable it meanwhile, show the error as a toast. */
export async function busy(btn, fn) {
  if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
  try { return await fn(); }
  catch (e) { toast(errorText(e), 'err'); return undefined; }
  finally { if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); } }
}

/** Only same-site paths are allowed as ?next= targets. */
export function safeNext(fallback = '/kabinet/') {
  const next = new URLSearchParams(location.search).get('next');
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : fallback;
}

export function mountHeader(active, { signedIn = false } = {}) {
  const link = (href, text, key) => h('a', { href, 'aria-current': active === key ? 'page' : null }, text);
  const hdr = $('#ahdr');
  hdr.replaceChildren(
    h('a', { class: 'ahdr__brand', href: '/', 'aria-label': 'USEF — bosh sahifa' },
      h('img', { src: '/images/logo/usef-wordmark-white.svg', alt: '', width: 72, height: 22 }),
      h('span', { class: 'ahdr__name' }, 'Uzbekistan Science', h('br'), '& Engineering Fair')),
    h('nav', { class: 'ahdr__nav', 'aria-label': 'Kabinet menyusi' },
      signedIn && link('/kabinet/', 'Kabinet', 'kabinet'),
      signedIn && link('/jamoalar/', 'Jamoa qidirish', 'jamoalar'),
      signedIn
        ? h('button', { type: 'button', onclick: signOut }, 'Chiqish')
        : link('/', 'Bosh sahifa', 'home')),
  );
}

export async function signOut() {
  await supabase.auth.signOut();
  location.href = '/';
}

/** Stop early with a clear message when the site was built without Supabase keys. */
export function requireConfig(root) {
  if (configured) return true;
  root.replaceChildren(h('div', { class: 'amain' }, h('div', { class: 'notice notice--warn' },
    h('b', null, 'Supabase sozlanmagan. '),
    '.env.local faylida VITE_SUPABASE_URL va VITE_SUPABASE_ANON_KEY ni ko‘rsating (.env.example ga qarang).')));
  return false;
}

/** Returns the session, or sends the visitor to the login page and returns null. */
export async function requireSession() {
  const { data } = await supabase.auth.getSession();
  if (data.session) return data.session;
  location.replace('/kirish/?next=' + encodeURIComponent(location.pathname + location.search));
  return null;
}

export const trackChip = n => TRACKS[n]
  ? h('span', { class: 'chip', style: { '--c': TRACKS[n].color } }, h('i'), TRACKS[n].name)
  : null;

export const regionName = code => REGIONS[code] || '';

export const initials = name => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

export function options(map, selected, placeholder) {
  return [
    placeholder && h('option', { value: '', disabled: true, selected: selected == null || selected === '' }, placeholder),
    ...Object.entries(map).map(([v, label]) =>
      h('option', { value: v, selected: String(selected) === String(v) }, typeof label === 'object' ? label.name : label)),
  ];
}

export function field(label, control, { hint, full } = {}) {
  return h('label', { class: 'field' + (full ? ' field--full' : '') },
    h('span', { class: 'field__label' }, label), control, hint && h('small', { class: 'field__hint' }, hint));
}

export function countdown(deadline) {
  const el = h('span', { class: 'mono' });
  const pad = n => String(n).padStart(2, '0');
  const tick = () => {
    let ms = new Date(deadline) - Date.now();
    if (ms <= 0) { el.textContent = 'QABUL YAKUNLANDI'; return; }
    const d = Math.floor(ms / 864e5); ms -= d * 864e5;
    const hh = Math.floor(ms / 36e5); ms -= hh * 36e5;
    const m = Math.floor(ms / 6e4);
    el.textContent = `${d} KUN ${pad(hh)}:${pad(m)}`;
  };
  tick(); setInterval(tick, 30000);
  return el;
}

/** "16.12, 20:52" in Tashkent time. Built by hand: browsers disagree on uz-UZ (Chrome gives "12-16"). */
export function fmtDate(iso) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Tashkent' })
    .formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return `${p.day}.${p.month}, ${p.hour}:${p.minute}`;
}

/** Normalise "90 123-45-67", "998901234567", "+998 90 ..." → "+998901234567"; null if invalid. */
export function normalisePhone(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 9) return '+998' + d;
  if (d.length === 12 && d.startsWith('998')) return '+' + d;
  return null;
}
export const prettyPhone = p => p ? p.replace(/^\+998(\d{2})(\d{3})(\d{2})(\d{2})$/, '+998 $1 $2-$3-$4') : '';
