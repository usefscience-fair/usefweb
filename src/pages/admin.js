import { rpc, invoke } from '../app/supabase.js';
import { $, h, busy, toast, field, options, mountHeader, requireConfig, requireSession, trackChip, regionName, prettyPhone, normalisePhone, fmtDate } from '../app/ui.js';
import { errorText } from '../app/errors.js';
import { TRACKS, REGIONS, GRADES, PROJECT_TYPES } from '../app/constants.js';
import { toCsv } from '../app/csv.js';
import { readFormCsv, phonesIn } from '../app/form-import.js';

const SEATS = 100; // participants invited to the final
const STATUSES = { new: 'Ko‘rilmagan', finalist: 'Finalist', reserve: 'Zaxira', rejected: 'O‘tmadi' };
const BADGE = { new: 'badge--muted', finalist: 'badge--ok', reserve: 'badge--accent', rejected: '' };
const STAGES = { profile: 'Profil to‘ldirilmagan', team: 'Jamoasi yo‘q', pdf: 'PDF topshirilmagan' };
// Criteria 1–4 from the "Mezonlar" section of the home page. The other 35 points are given at the final.
const CRITERIA = {
  research: [
    ['Tadqiqot savolining aniqligi, maqsadi va ilmiy ahamiyati', 10],
    ['Tadqiqot dizayni va metodologiyasi', 15],
    ['Ma’lumotlarni yig‘ish, tahlil va talqin qilish', 20],
    ['Ijodkorlik, yangilik va ehtimoliy ta’sir', 20],
  ],
  engineering: [
    ['Muhandislik muammosi va ehtiyojning aniqligi', 10],
    ['Muqobil yechimlar, loyihalash va metodologiya', 15],
    ['Prototip, sinov va natijalarni tekshirish', 20],
    ['Ijodkorlik, yangilik va ehtimoliy ta’sir', 20],
  ],
};
const NO_REVIEW = { c1: null, c2: null, c3: null, c4: null, status: 'new', people: null, note: '', version: 0 };

const app = $('#app');
let entries = [], unfinished = [], tab = 'projects';
const filter = { q: '', track: '', status: '', source: '', region: '', grade: '', sort: 'score' };

mountHeader('admin', { signedIn: true });
if (requireConfig(app)) start();

async function start() {
  if (!(await requireSession())) return;
  try {
    if (!(await rpc('is_admin'))) { denied(); return; }
    await load();
  } catch (e) {
    app.replaceChildren(h('div', { class: 'amain' }, h('div', { class: 'notice notice--warn' }, errorText(e))));
  }
}

function denied() {
  app.replaceChildren(h('div', { class: 'amain' },
    h('h1', { class: 'page-title' }, 'Ruxsat yo‘q'),
    h('p', { class: 'page-lead' }, 'Bu sahifa faqat tashkilotchilar uchun. Ro‘yxatga qo‘shilgan Google akkaunt bilan kiring.')));
}

/** The site stores true / false, the form the chosen words. */
const yesNo = v => typeof v === 'boolean' ? (v ? 'Ha' : 'Yo‘q') : v;

async function load() {
  const d = await rpc('admin_data');
  const reviews = new Map(d.reviews.map(r => [r.source + r.entry_id, r]));
  const base = (source, x) => ({ source, id: x.id, at: x.at || x.submitted_at, title: x.title || '(nomsiz)', track: x.track,
    advisor: x.advisor, ethics: yesNo(x.ethics), permission: yesNo(x.ethics_permission), ai: x.ai_use, abstract: x.abstract, review: reviews.get(source + x.id) || NO_REVIEW });
  entries = [
    ...d.site.map(x => ({ ...base('site', x), type: x.type, team: x.team, members: x.members, video: x.video_url, hasPdf: x.has_pdf,
      names: x.members.map(m => m.full_name).join(', '), count: x.members.length,
      regions: x.members.map(m => m.region), grades: x.members.map(m => m.grade),
      emails: x.members.map(m => m.email).filter(Boolean), phones: x.members.map(m => m.phone).filter(Boolean) })),
    ...d.form.map(x => ({ ...base('form', x), type: x.track === 4 ? 'engineering' : 'research', form: x, hasPdf: Boolean(x.pdf_url),
      names: x.participants, count: x.people, regions: [], grades: [Number(x.school?.match(/(?<!\d)(9|10|11)(?!\d)/)?.[1])].filter(Boolean),
      emails: x.emails, phones: phonesIn(x.contact).map(normalisePhone).filter(Boolean) })),
  ];
  markDuplicates();
  unfinished = d.unfinished;
  render();
}

/** The same person applied through the form and on the site, or twice: same e-mail or phone. */
function markDuplicates() {
  const seen = new Map();
  for (const e of entries) for (const k of new Set([...e.emails.map(x => x.toLowerCase()), ...e.phones])) seen.set(k, [...(seen.get(k) || []), e]);
  for (const e of entries) e.twins = [];
  for (const group of seen.values()) for (const e of group) e.twins = [...new Set([...e.twins, ...group.filter(x => x !== e)])];
}

const total = r => [r.c1, r.c2, r.c3, r.c4].some(c => c == null) ? null : r.c1 + r.c2 + r.c3 + r.c4;
const people = e => e.review.people ?? e.count;

function visible() {
  const q = filter.q.trim().toLowerCase();
  return entries.filter(e =>
    (!q || [e.title, e.team, e.names, e.form?.school, ...e.emails, ...e.phones, ...(e.members || []).map(m => m.school)].join(' ').toLowerCase().includes(q)) &&
    (!filter.track || String(e.track) === filter.track) &&
    (!filter.status || (filter.status === 'twins' ? e.twins.length : e.review.status === filter.status)) &&
    (!filter.source || e.source === filter.source) &&
    (!filter.region || e.regions.includes(filter.region)) &&
    (!filter.grade || e.grades.includes(Number(filter.grade))))
    .sort((a, b) => filter.sort === 'score' ? (total(b.review) ?? -1) - (total(a.review) ?? -1) || new Date(a.at) - new Date(b.at)
      : new Date(b.at) - new Date(a.at));
}

function render() {
  const by = s => entries.filter(e => e.review.status === s);
  const seats = by('finalist').reduce((n, e) => n + people(e), 0);
  const stat = (n, label, cls = '') => h('div', { class: 'stat ' + cls }, h('b', null, n), h('span', null, label));
  const tabBtn = (key, label, n) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === key),
    onclick: () => { tab = key; render(); } }, label, h('em', null, n));

  app.replaceChildren(h('div', { class: 'amain adm' },
    h('div', { class: 'card__top' },
      h('h1', { class: 'page-title' }, 'Saralash'),
      h('div', { class: 'actions' }, importButton(), h('button', { class: 'btn btn--sm', type: 'button', onclick: exportCsv }, 'Excel'))),
    h('div', { class: 'stats' },
      stat(`${seats} / ${SEATS}`, 'finalchi ishtirokchi', seats > SEATS ? 'stat--over' : ''),
      stat(by('finalist').length, 'finalist loyiha'),
      stat(by('reserve').length, 'zaxira'),
      stat(entries.filter(e => total(e.review) === null).length, 'baholanmagan')),
    seats > SEATS && h('div', { class: 'notice notice--warn' }, `Finalda ${SEATS} ta joy bor, ${seats - SEATS} kishi ortiqcha tanlangan.`),
    h('div', { class: 'tabbar', role: 'tablist' },
      tabBtn('projects', 'Loyihalar', entries.length), tabBtn('unfinished', 'Tugatmaganlar', unfinished.length)),
    tab === 'projects' ? projects() : unfinishedList()));
}

function projects() {
  const list = h('div', { class: 'rows' });
  const draw = () => {
    const found = visible();
    list.replaceChildren(...(found.length ? found.map(row) : [h('div', { class: 'empty' }, entries.length ? 'Filtrga mos loyiha yo‘q.' : 'Hali loyihalar yo‘q.')]));
  };
  const pick = (key, map, all) => {
    const s = h('select', { class: 'select', 'aria-label': all }, h('option', { value: '' }, all), options(map, filter[key] || null));
    s.addEventListener('change', () => { filter[key] = s.value; draw(); });
    return s;
  };
  const q = h('input', { class: 'input', type: 'search', placeholder: 'Nomi, ism, maktab, telefon…', 'aria-label': 'Qidirish', value: filter.q });
  q.addEventListener('input', () => { filter.q = q.value; draw(); });
  const sort = h('select', { class: 'select', 'aria-label': 'Tartib' }, options({ score: 'Ball bo‘yicha', date: 'Yangilari avval' }, filter.sort));
  sort.addEventListener('change', () => { filter.sort = sort.value; draw(); });
  draw();
  return [h('div', { class: 'filters' }, q,
    pick('status', { ...STATUSES, twins: 'Takrorlar' }, 'Barcha holatlar'), pick('track', TRACKS, 'Barcha yo‘nalishlar'),
    pick('source', { site: 'Sayt', form: 'Google Forms' }, 'Sayt va forma'),
    pick('region', REGIONS, 'Barcha hududlar'), pick('grade', Object.fromEntries(GRADES.map(g => [g, `${g}-sinf`])), 'Barcha sinflar'), sort), list];
}

function row(e) {
  const score = total(e.review);
  return h('button', { class: 'row', type: 'button', onclick: () => openCard(e) },
    h('span', { class: 'row__score mono' }, score ?? '—'),
    h('span', { class: 'row__main' }, h('b', null, e.title), h('small', null, e.team ? `${e.team} · ${e.names}` : e.names)),
    h('span', { class: 'row__tags' }, trackChip(e.track),
      e.twins.length > 0 && h('span', { class: 'badge badge--accent' }, 'Takror'),
      !e.hasPdf && h('span', { class: 'badge badge--muted' }, 'PDF yo‘q'),
      h('span', { class: 'badge ' + BADGE[e.review.status] }, STATUSES[e.review.status])));
}

const contacts = p => [prettyPhone(p.phone), p.email, p.telegram_username && '@' + p.telegram_username].filter(Boolean).join(' · ');
function unfinishedList() {
  if (!unfinished.length) return h('div', { class: 'empty', style: { marginTop: '24px' } }, 'Hamma loyihasini topshirgan.');
  return h('div', { class: 'rows', style: { marginTop: '24px' } }, unfinished.map(p => h('div', { class: 'row row--static' },
    h('span', { class: 'row__main' }, h('b', null, p.full_name || p.email || '—'),
      h('small', null, [p.team, regionName(p.region), p.school, contacts(p)].filter(Boolean).join(' · '))),
    h('span', { class: 'row__tags' }, h('span', { class: 'badge badge--muted' }, STAGES[p.stage])))));
}

/* ============================== project card ============================== */
function openCard(e) {
  const r = e.review;
  let dirty = false;
  const scores = [1, 2, 3, 4].map(n => h('input', { class: 'input', type: 'number', min: 0, max: CRITERIA.research[n - 1][1], step: 1, inputmode: 'numeric', value: r['c' + n] == null ? '' : String(r['c' + n]) }));
  const labels = scores.map(() => h('span'));
  const sum = h('b', { class: 'mono' });
  const count = h('input', { class: 'input', type: 'number', min: 1, max: 20, step: 1, value: String(people(e)) });
  const note = h('textarea', { class: 'textarea', maxlength: 2000, rows: 3 }, r.note || '');
  const status = Object.entries(STATUSES).map(([v, label]) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'status', value: v, checked: r.status === v }), h('span', null, label)));
  const save = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Saqlash');
  const read = el => el.value.trim() === '' ? null : Number(el.value);
  const sync = () => { const v = scores.map(read); sum.textContent = v.includes(null) ? '— / 65' : `${v.reduce((a, b) => a + b, 0)} / 65`; };
  const setType = t => CRITERIA[t].forEach(([text, max], i) => { labels[i].textContent = `${text} (0–${max})`; });
  setType(e.type || 'research'); sync();

  const form = h('form', { class: 'review', novalidate: true, oninput: () => { dirty = true; sync(); }, onsubmit: ev => {
    ev.preventDefault();
    const bad = [...scores, count].find(el => !el.checkValidity());
    if (bad || read(count) === null) { (bad || count).focus(); toast('Ball yoki ishtirokchilar soni noto‘g‘ri.', 'err'); return; }
    busy(save, async () => {
      const n = read(count);
      e.review = await rpc('admin_save_review', { p_source: e.source, p_id: e.id, p_version: r.version,
        p_c1: read(scores[0]), p_c2: read(scores[1]), p_c3: read(scores[2]), p_c4: read(scores[3]),
        p_status: $('input[name=status]:checked', form).value, p_people: n === e.count ? null : n, p_note: note.value });
      dirty = false; dlg.close(); toast('Saqlandi.');
    });
  } },
    h('div', { class: 'card__top' }, h('h3', { class: 'h3' }, 'Baho'), sum),
    e.source === 'form' && field('Mezonlar turi', typeSelect()),
    scores.map((el, i) => h('label', { class: 'score' }, labels[i], el)),
    h('p', { class: 'field__hint' }, 'Poster va suhbat (35 ball) finalda baholanadi.'),
    h('div', { class: 'h4' }, 'Qaror'), h('div', { class: 'radios' }, status),
    h('div', { class: 'fields' }, field('Ishtirokchilar soni', count), field('Izoh (faqat tashkilotchilar ko‘radi)', note, { full: true })),
    r.updated_by && h('p', { class: 'field__hint' }, `Oxirgi o‘zgarish: ${r.updated_by}, ${fmtDate(r.updated_at)}`),
    h('div', { class: 'actions' }, save));

  function typeSelect() {
    const s = h('select', { class: 'select' }, options(PROJECT_TYPES, e.type));
    s.addEventListener('change', ev => { ev.stopPropagation(); setType(s.value); });
    s.addEventListener('input', ev => ev.stopPropagation()); // only changes the wording, nothing to save
    return s;
  }

  const dlg = h('dialog', { class: 'panel', 'aria-label': e.title });
  const leave = () => { if (!dirty || confirm('Baho saqlanmadi. Yopilsinmi?')) dlg.close(); };
  dlg.append(h('div', { class: 'panel__in' },
    h('button', { class: 'btn btn--sm panel__close', type: 'button', onclick: leave }, 'Yopish'),
    details(e), form));
  dlg.addEventListener('cancel', ev => { ev.preventDefault(); leave(); });
  dlg.addEventListener('close', () => { const y = scrollY; dlg.remove(); render(); scrollTo(0, y); });
  document.body.append(dlg);
  dlg.showModal();
}

function details(e) {
  const line = (k, v) => v && [h('dt', null, k), h('dd', null, v)];
  const f = e.form;
  return h('div', null,
    h('div', { class: 'card__meta' }, trackChip(e.track), h('span', { class: 'badge' }, e.source === 'site' ? 'Sayt' : 'Google Forms'), e.at && h('span', { class: 'muted' }, fmtDate(e.at))),
    h('h2', { class: 'h3' }, e.title),
    e.twins.length > 0 && h('div', { class: 'notice notice--warn' }, 'Shu email yoki telefon bilan yana ariza bor: ', e.twins.map(t => `«${t.title}» (${t.source === 'site' ? 'sayt' : 'forma'})`).join(', ')),
    h('p', { class: 'card__note', style: { marginTop: '12px' } }, e.abstract),
    h('div', { class: 'actions' },
      e.hasPdf && (f ? h('a', { class: 'btn btn--primary', href: f.pdf_url, target: '_blank', rel: 'noopener noreferrer' }, 'PDF ni ochish') : sitePdf(e)),
      e.video && h('a', { class: 'btn', href: e.video, target: '_blank', rel: 'noopener noreferrer' }, 'Video')),
    f ? h('dl', { class: 'summary' },
        line('Ishtirokchilar', f.participants), line('Sinf va maktab', f.school), line('Telefon va Telegram', f.contact),
        line('Email', f.emails.join(', ')), line('Yo‘nalish', f.track_text))
      : [h('div', { class: 'h4' }, `Jamoa: ${e.team} · ${PROJECT_TYPES[e.type]}`), e.members.map(m => h('div', { class: 'who' },
          h('b', null, m.full_name), m.captain && h('span', { class: 'badge' }, 'Sardor'),
          h('small', null, [m.grade && `${m.grade}-sinf`, m.school, regionName(m.region), contacts(m)].filter(Boolean).join(' · '))))],
    h('dl', { class: 'summary' }, line('Ilmiy rahbar', e.advisor), line('Insonlar, hayvonlar, xavfli moddalar', e.ethics),
      line('Ruxsat', e.permission), line('Sun’iy intellekt', e.ai)));
}

function sitePdf(e) {
  return h('button', { class: 'btn btn--primary', type: 'button', onclick: ev => {
    const win = window.open('', '_blank'); // inside the click, or pop-up blockers stop it
    busy(ev.currentTarget, async () => {
      try {
        const { url } = await invoke('submission-file', { action: 'admin_download', team_id: e.id });
        if (win) { win.opener = null; win.location.replace(url); } else location.assign(url);
      } catch (err) { win?.close(); throw err; }
    });
  } }, 'PDF ni ochish');
}

/* ============================== import / export ============================== */
function importButton() {
  const input = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true });
  const btn = h('button', { class: 'btn btn--sm', type: 'button', onclick: () => input.click() }, 'Formadan yuklash (CSV)');
  input.addEventListener('change', () => busy(btn, async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    const { rows, skipped } = readFormCsv(await f.text());
    if (!rows.length) throw new Error('invalid_import');
    const { total: all, added } = await rpc('admin_import_form', { p_rows: rows });
    await load();
    toast(`Yuklandi: ${all} ta, yangisi ${added} ta.` + (skipped.length ? ` Fayl havolasi yo‘q qatorlar: ${skipped.join(', ')}.` : ''), skipped.length ? 'err' : 'ok');
  }));
  return [input, btn];
}

function exportCsv() {
  const rows = visible().map(e => [STATUSES[e.review.status], total(e.review), e.review.c1, e.review.c2, e.review.c3, e.review.c4,
    e.source === 'site' ? 'Sayt' : 'Google Forms', e.title, TRACKS[e.track]?.name || e.form?.track_text, e.team, people(e), e.names,
    e.form ? e.form.school : e.members.map(m => `${m.grade}-sinf, ${m.school}`).join('; '), [...new Set(e.regions.map(regionName))].join(', '),
    e.form ? e.form.contact : e.phones.map(prettyPhone).join(', '), e.emails.join(', '), e.advisor, e.ethics, e.permission, e.ai, e.form?.pdf_url, e.review.note]);
  const head = ['Holat', 'Ball (65)', 'Mezon 1', 'Mezon 2', 'Mezon 3', 'Mezon 4', 'Manba', 'Loyiha', 'Yo‘nalish', 'Jamoa', 'Ishtirokchilar soni',
    'Ishtirokchilar', 'Sinf va maktab', 'Hudud', 'Telefon', 'Email', 'Ilmiy rahbar', 'Insonlar, hayvonlar, xavfli moddalar', 'Ruxsat', 'Sun’iy intellekt', 'PDF', 'Izoh'];
  const url = URL.createObjectURL(new Blob([toCsv([head, ...rows])], { type: 'text/csv;charset=utf-8' }));
  h('a', { href: url, download: 'usef-saralash.csv' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
