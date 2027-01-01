// Dashboard of the Biggest Admission Marathon. Numbers come from marathon_stats() and marathon_people()
// in the database, which answer only to a login and password made by scripts/marathon-password.mjs.
import { rpc } from '../app/supabase.js';
import { $, h, busy, field, options, fmtDate, requireConfig } from '../app/ui.js';
import { errorText } from '../app/errors.js';

const NEED = 4; // friends to bring, the same as WEBINAR_INVITES of the bot
const EVERY = 60_000;
const EVENTS = { started: 'Botga kirdi', subscribed: 'Obuna bo‘ldi', done: `${NEED} do‘st keltirdi`, joined: 'Kanalga qo‘shildi' };
const STAGES = { start: 'Obuna bo‘lmagan', none: 'Hali do‘st keltirmagan', some: `1–${NEED - 1} do‘st keltirgan`, done: 'Havola olgan, kanalda emas', joined: 'Yopiq kanalda', blocked: 'Botni to‘xtatgan' };

const KEY = 'marafon-key'; // a hash of the login and the password; the password itself is not kept

const app = $('#app');
let seen = '', drawn = false, metric = 'started', range = 'days', tableOpen = false, timer, key = localStorage.getItem(KEY);

const num = n => String(n).replace(/\B(?=(\d{3})+$)/g, '\u00a0');
/** "7,3%", "42%"; never 0% for somebody or 100% for not everybody. */
export function pct(a, b) {
  if (!b) return '—';
  const v = a / b * 100;
  if (a > 0 && v < 0.1) return '<0,1%';
  if (v < 10) return String(Math.round(v * 10) / 10).replace('.', ',') + '%';
  return (a < b ? Math.min(Math.round(v), 99) : Math.round(v)) + '%';
}

const refresh = h('button', { type: 'button', onclick: () => busy(refresh, async () => { await quiet(load); await quiet(people.reload); }) }, 'Yangilash');
const stamp = h('p', { class: 'mono muted mr__stamp', 'aria-live': 'polite' });
const board = h('div');
const menu = h('nav', { class: 'ahdr__nav', 'aria-label': 'Sahifa menyusi', hidden: true }, refresh, h('button', { type: 'button', onclick: () => leave() }, 'Chiqish'));
$('#ahdr').replaceChildren(
  h('span', { class: 'ahdr__brand' }, h('img', { src: '/images/logo/usef-wordmark-white.svg', alt: 'USEF', width: 72, height: 22 }),
    h('span', { class: 'ahdr__name' }, 'Biggest Admission', h('br'), 'Marathon')), menu);
const people = peopleList();
document.addEventListener('visibilitychange', () => { if (!document.hidden && timer) load().catch(stale); });
if (requireConfig(app)) { if (key) start(); else signIn(); }

async function start() {
  try { await load(); } catch (e) {
    if (key) app.replaceChildren(h('div', { class: 'amain' }, h('div', { class: 'notice notice--warn' }, errorText(e)), h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, 'Qayta urinish'))));
    return;
  }
  open();
}

function open() {
  menu.hidden = false;
  app.replaceChildren(h('div', { class: 'amain adm mr' }, h('div', { class: 'mr__top' }, h('h1', { class: 'page-title' }, 'Marafon'), stamp), board, people.el));
  people.reload();
  // numbers follow by themselves while somebody is looking
  timer = setInterval(() => { if (!document.hidden) load().catch(stale); }, EVERY);
}

/* ============================== sign-in ============================== */
const plain = s => s.toLowerCase().replace(/[\s-]/g, '');
/** The same as keyOf() in scripts/marathon-password.mjs. */
async function keyOf(login, password) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(plain(login) + ':' + plain(password)));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function signIn(note) {
  const input = props => h('input', { class: 'input', required: true, autocapitalize: 'none', spellcheck: 'false', ...props });
  const login = input({ name: 'login', autocomplete: 'username' }), password = input({ name: 'password', type: 'password', autocomplete: 'current-password' });
  const error = h('p', { class: 'mr__error', role: 'alert' }, note), send = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Kirish');
  app.replaceChildren(h('div', { class: 'amain' }, h('form', { class: 'mr__login', onsubmit: ev => {
    ev.preventDefault();
    busy(send, async () => {
      error.textContent = '';
      key = await keyOf(login.value, password.value);
      try { await load(); } catch (e) {
        key = null;
        if (!isBadKey(e)) throw e;
        error.textContent = 'Login yoki parol noto‘g‘ri.';
        password.select();
        return;
      }
      localStorage.setItem(KEY, key);
      open();
    });
  } }, h('h1', { class: 'page-title' }, 'Marafon'), h('p', { class: 'page-lead' }, 'Bu sahifa faqat tashkilotchilar uchun.'),
    field('Login', login), field('Parol', password), error, send)));
  login.focus();
}

function leave(note) {
  clearInterval(timer); timer = null;
  localStorage.removeItem(KEY);
  key = null; seen = ''; tip.hide(); menu.hidden = true;
  board.replaceChildren(); people.clear();
  signIn(note);
}

const isBadKey = e => String(e?.message).includes('bad_key');
/** A question to the database with the key. When the password was changed, back to the form. */
async function ask(name, args) {
  const mine = key;
  try {
    const d = await rpc(name, { p_key: mine, ...args });
    if (mine !== key) throw new Error('signed_out');
    return d;
  } catch (e) {
    if (isBadKey(e) && mine === key && mine === localStorage.getItem(KEY)) leave('Parol o‘zgargan. Yangisini kiriting.');
    throw e;
  }
}

const stale = () => stamp.classList.add('is-stale');

async function load() {
  const { at, ...d } = await ask('marathon_stats');
  stamp.classList.remove('is-stale');
  stamp.textContent = 'Yangilandi: ' + fmtDate(at);
  const now = JSON.stringify(d);
  if (now === seen) return;
  seen = now;
  tip.hide();
  board.replaceChildren(...[
    !d.started && h('div', { class: 'notice' }, 'Hali hech kim yo‘q. Birinchi odam botda «Start»ni bosgach, raqamlar shu yerda paydo bo‘ladi.'),
    head(d), funnel(d),
    h('div', { class: 'mr__two' }, friends(d), h('div', { class: 'mr__stack' }, source(d), bot(d))),
    d.sources?.length > 0 && sources(d), growth(d), d.top.length > 0 && top(d)].filter(Boolean));
}

/** After the password was changed the form is already on the screen: nothing more to say. */
async function quiet(fn) {
  try { return await fn(); } catch (e) { if (key) throw e; }
}

/* ============================== blocks ============================== */
const card = (title, note, ...body) => h('section', { class: 'card mr__card' }, h('div', { class: 'mr__cardtop' }, h('h2', { class: 'mr__title' }, title), note && h('p', { class: 'mr__note' }, note)), body);
const meter = (a, b) => h('div', { class: 'meter', 'aria-hidden': 'true' }, h('i', { style: { width: (b ? a / b * 100 : 0) + '%' } }));

function head(d) {
  const today = d.days.at(-1);
  const goal = (label, n, line) => h('div', { class: 'goal' }, h('span', { class: 'goal__label' }, label),
    h('b', null, pct(n, d.started)), meter(n, d.started), h('p', null, h('strong', null, `${num(n)} kishi`), ` / ${num(d.started)}`), h('p', { class: 'muted' }, line));
  return h('section', { class: 'goals', 'aria-label': 'Asosiy raqamlar' },
    h('div', { class: 'goal goal--main' }, h('span', { class: 'goal__label' }, 'Ro‘yxatdan o‘tdi'), h('b', null, num(d.started)),
      h('p', null, h('strong', null, `Bugun +${num(today.started)}`)), h('p', null, `${num(d.subscribed)} kishi (${pct(d.subscribed, d.started)}) 4 ta kanalga obuna bo‘ldi`)),
    goal(`${NEED} do‘stini ham keltirdi`, d.done, `Obuna bo‘lganlarning ${pct(d.done, d.subscribed)}`),
    goal('Yopiq kanalda', d.joined, `Havola olganlarning ${pct(d.joined, d.done)}`));
}

function funnel(d) {
  const steps = [['Botda «Start»ni bosdi', d.started], ['4 ta kanalga obuna bo‘ldi', d.subscribed], ['Havolasini kimdir ochdi', d.shared],
    ['Kamida 1 do‘st keltirdi', d.brought], [`${NEED} do‘st keltirdi`, d.done], ['Yopiq kanalga qo‘shildi', d.joined]];
  let lost = 0;
  steps.forEach(([, n], i) => { if (i && steps[i - 1][1] - n > (lost ? steps[lost - 1][1] - steps[lost][1] : 0)) lost = i; });
  return card('Qaysi bosqichgacha yetib bordi', lost > 0 && `Eng ko‘p to‘xtagan joy: «${steps[lost - 1][0]}»dan keyin, ${num(steps[lost - 1][1] - steps[lost][1])} kishi.`,
    h('table', { class: 'funnel' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Bosqich'), h('th', { class: 'funnel__bar', 'aria-hidden': 'true' }), ...['Kishi', 'Hammadan', 'Oldingisidan'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, steps.map(([label, n], i) => h('tr', null, h('th', { scope: 'row' }, label),
        h('td', { class: 'funnel__bar', 'aria-hidden': 'true' }, h('div', { class: 'bar' }, n > 0 && h('i', { style: { width: n / d.started * 100 + '%' } }))),
        h('td', { class: 'funnel__n' }, num(n)), h('td', null, pct(n, d.started)), h('td', null, i ? pct(n, steps[i - 1][1]) : '—'))))),
    h('p', { class: 'mr__foot' }, 'Telegram postni kim uzatganini botga aytmaydi. Shuning uchun «havolasini kimdir ochdi» — post haqiqatan ham yetib borganining belgisi.'));
}

function friends(d) {
  const rows = [...d.friends.map((n, i) => [`${i} / ${NEED}`, n]), [`${NEED} / ${NEED}`, d.done]];
  const max = Math.max(...rows.map(r => r[1]), 1);
  return card('Nechta do‘st keltirdi', `Obuna bo‘lgan ${num(d.subscribed)} kishi`,
    h('div', { class: 'cols' }, rows.map(([label, n], i) => h('div', { class: 'col' + (i === NEED ? ' is-key' : '') }, h('div', { class: 'col__plot' }, h('b', null, num(n)), n > 0 && h('i', { style: { height: `calc((100% - 24px) * ${n / max})` } })),
      h('span', null, label), h('small', null, pct(n, d.subscribed))))));
}

function source(d) {
  const by = d.by_source ?? 0, own = d.started - d.by_link - by;
  const part = (n, cls, label) => { const el = n > 0 && h('i', { class: cls, style: { flexGrow: n } }); if (el) tip(el, () => [[pct(n, d.started), label], [num(n), 'kishi']]); return el; };
  const key = (cls, label, n) => h('li', null, h('i', { class: cls }), h('span', null, label), h('b', null, num(n)), h('em', null, pct(n, d.started)));
  return card('Qayerdan keldi', null, h('div', { class: 'split-bar', 'aria-hidden': 'true' }, part(d.by_link, 'c-key', 'do‘stining havolasidan'), part(by, 'c-src', 'spiker yoki hamkor havolasidan'), part(own, 'c-rest', 'o‘zi topib keldi')),
    h('ul', { class: 'keys' }, key('c-key', 'Do‘stining havolasidan', d.by_link), by > 0 && key('c-src', 'Spiker yoki hamkor havolasidan', by), key('c-rest', 'O‘zi topib keldi', own)));
}

/** Links made with /havola in the bot. */
function sources(d) {
  return card('Spiker va hamkorlar havolalari', 'Har kimning havolasidan to‘g‘ridan-to‘g‘ri kelganlar.',
    h('div', { class: 'scroll' }, h('table', { class: 'plain plain--names' },
      h('thead', null, h('tr', null, ['Kim', 'Kirdi', 'Obuna', `${NEED} do‘st`, 'Kanalda'].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', null, d.sources.map(s => h('tr', null, h('th', { scope: 'row' }, s.name), Object.keys(EVENTS).map(k => h('td', null, num(s[k])))))))));
}

function bot(d) {
  const line = (label, n, more) => h('li', null, h('span', null, label), h('b', null, num(n)), h('em', null, more));
  return card('Bot xabarlari', null, h('ul', { class: 'keys keys--plain' },
    line('Botni to‘xtatgan', d.blocked, pct(d.blocked, d.started)), line('Eslatmani o‘chirgan', d.muted, pct(d.muted, d.started)),
    d.videos.map((v, i) => line([`${i + 1}-krujok yetib bordi`, h('small', null, [v.waiting && `navbatda ${num(v.waiting)}`, v.failed && `yetmadi ${num(v.failed)}`].filter(Boolean).join(' · '))], v.sent, pct(v.sent, v.sent + v.failed + v.waiting)))),
    !d.videos.length && h('p', { class: 'mr__foot' }, 'Krujoklar hali yuborilmagan.'));
}

function growth(d) {
  const label = r => range === 'hours' ? fmtDate(r.at).slice(-5) : r.at.slice(8) + '.' + r.at.slice(5, 7);
  const body = h('div');
  const group = (map, get, set, name) => h('div', { class: 'seg', role: 'group', 'aria-label': name }, Object.entries(map).map(([k, t]) =>
    h('button', { type: 'button', 'data-k': k, 'aria-pressed': String(get() === k), onclick: e => { set(k); for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); draw(); } }, t)));
  function draw() {
    tip.hide();
    const rows = range === 'hours' ? d.hours : d.days.slice(-30);
    const most = Math.max(...rows.map(r => r[metric])), step = nice(most / 3), max = Math.max(step * Math.ceil(most / step), step);
    const every = Math.ceil(rows.length / 8);
    const cols = rows.map((r, i) => {
      const last = i === rows.length - 1;
      const col = h('div', { class: 'gcol' + (last ? ' is-now' : '') }, h('i', { style: { height: r[metric] / max * 100 + '%' } }), (rows.length - 1 - i) % every === 0 && h('span', null, label(r)));
      tip(col, () => [[label(r) + (last ? (range === 'hours' ? ', shu soat' : ', bugun') : '')], ...Object.entries(EVENTS).map(([k, t]) => [num(r[k]), t, k === metric])]);
      return col;
    });
    const total = rows.reduce((a, r) => a + r[metric], 0);
    body.replaceChildren(
      h('p', { class: 'growth__sum' }, h('b', null, num(total)), ` kishi ${EVENTS[metric].toLowerCase()}, ${range === 'hours' ? 'oxirgi 24 soatda' : rows.length > 1 ? `${rows.length} kunda` : 'bugun'}`),
      h('div', { class: 'growth', 'aria-hidden': 'true' },
        h('div', { class: 'growth__grid' }, Array.from({ length: max / step + 1 }, (_, i) => h('span', { style: { bottom: i * step / max * 100 + '%' } }, h('em', null, num(i * step))))),
        h('div', { class: 'growth__cols' }, cols)),
      h('details', { class: 'mr__table', open: tableOpen, ontoggle: e => { tableOpen = e.currentTarget.open; } }, h('summary', null, 'Jadval'),
        h('div', { class: 'scroll' }, h('table', { class: 'plain' }, h('thead', null, h('tr', null, [range === 'hours' ? 'Soat' : 'Kun', ...Object.values(EVENTS)].map(t => h('th', { scope: 'col' }, t)))),
          h('tbody', null, [...rows].reverse().map(r => h('tr', null, h('th', { scope: 'row' }, label(r)), Object.keys(EVENTS).map(k => h('td', null, num(r[k]))))))))));
  }
  draw();
  return h('section', { class: 'card mr__card' }, h('div', { class: 'mr__cardtop mr__cardtop--row' }, h('h2', { class: 'mr__title' }, 'O‘sish'),
    group({ days: '30 kun', hours: '24 soat' }, () => range, k => { range = k; }, 'Davr')), group(EVENTS, () => metric, k => { metric = k; }, 'Ko‘rsatkich'), body);
}
/** 1, 2, 5, 10, 20, 50… not below 1: people are whole. */
export function nice(v) {
  if (v <= 1) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].find(m => m * p >= v) * p;
}

function top(d) {
  const max = d.top[0].friends;
  return card('Eng ko‘p do‘st keltirganlar', null, h('ol', { class: 'top' }, d.top.map(t => h('li', null, h('span', { class: 'top__name' }, who(t.username, t.id)),
    h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: { width: t.friends / max * 100 + '%' } })), h('b', null, num(t.friends))))));
}

const who = (username, id) => username ? h('a', { href: 'https://t.me/' + encodeURIComponent(username), target: '_blank', rel: 'noopener noreferrer' }, '@' + username) : `ID ${id}`;

function peopleList() {
  const list = h('div', { class: 'rows' }), count = h('em'), more = h('button', { class: 'btn', type: 'button', hidden: true }, 'Yana ko‘rsatish');
  const stage = h('select', { class: 'select', 'aria-label': 'Bosqich' }, h('option', { value: '' }, 'Barcha bosqichlar'), options(STAGES, null));
  const q = h('input', { class: 'input', type: 'search', placeholder: '@username yoki ID', 'aria-label': 'Qidirish' });
  let turn = 0, shown = 0, timer;
  async function get(from) {
    const mine = ++turn;
    const d = await ask('marathon_people', { p_stage: stage.value || null, p_search: q.value, p_offset: from });
    if (mine !== turn) return; // a newer question is on its way
    if (!from) list.replaceChildren();
    list.append(...d.rows.map(row));
    shown = from + d.rows.length;
    if (!shown) list.append(h('div', { class: 'empty' }, stage.value || q.value ? 'Bunday odam topilmadi.' : 'Hali hech kim yo‘q.'));
    count.textContent = num(d.total);
    more.hidden = !d.rows.length || shown >= d.total;
  }
  const again = () => busy(null, () => quiet(() => get(0)));
  stage.addEventListener('change', again);
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(again, 300); });
  more.addEventListener('click', () => busy(more, () => quiet(() => get(shown))));
  return { el: h('section', { class: 'mr__people' }, h('h2', { class: 'mr__title' }, 'Odamlar ', count), h('div', { class: 'filters' }, q, stage), list, h('div', { class: 'actions' }, more)), reload: again, clear: () => { turn++; q.value = stage.value = ''; count.textContent = ''; list.replaceChildren(); more.hidden = true; } };
}

function row(p) {
  const [text, cls] = p.joined_at ? [STAGES.joined, 'badge--ok'] : p.completed_at ? ['Havola olgan', 'badge--accent'] : p.subscribed_at ? [`${p.friends} / ${NEED} do‘st`, ''] : [STAGES.start, 'badge--muted'];
  return h('div', { class: 'row row--static' }, h('span', { class: 'row__main' }, h('b', null, who(p.username, p.id)),
    h('small', null, [fmtDate(p.at), p.by && `taklif qildi: ${/^\d+$/.test(p.by) ? 'ID ' : '@'}${p.by}`, p.completed_at && p.friends > NEED && `${p.friends} do‘st keltirgan`].filter(Boolean).join(' · '))),
    h('span', { class: 'row__tags' }, p.blocked && h('span', { class: 'badge badge--muted' }, STAGES.blocked), h('span', { class: 'badge ' + cls }, text)));
}

/* ============================== tooltip ============================== */
/** tip(el, () => [[title], [value, label, strong]…]) */
function tip(el, lines) {
  const box = tip.box ||= document.body.appendChild(h('div', { class: 'tip', 'aria-hidden': 'true' }));
  el.addEventListener('pointerenter', () => {
    tip.hide(); tip.on = el; el.classList.add('is-hover');
    box.replaceChildren(...lines().map(([a, b, strong]) => h('p', { class: b ? (strong ? 'is-strong' : '') : 'tip__title' }, h('b', null, a), b && ` ${b}`)));
    box.classList.add('is-on');
    const r = el.getBoundingClientRect(), w = box.offsetWidth, t = box.offsetHeight;
    box.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    box.style.top = (r.top - t - 8 > 70 ? r.top - t - 8 : r.bottom + 8) + 'px';
  });
  el.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') tip.hide(); });
}
tip.hide = () => { tip.on?.classList.remove('is-hover'); tip.box?.classList.remove('is-on'); };
addEventListener('scroll', () => tip.hide(), { passive: true });
document.addEventListener('pointerdown', e => { if (tip.on && !tip.on.contains(e.target)) tip.hide(); });
