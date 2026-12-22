import { supabase, rpc, invoke } from '../app/supabase.js';
import {
  $, h, busy, toast, field, options, mountHeader, requireConfig, requireSession, safeNext,
  trackChip, regionName, initials, countdown, fmtDate, normalisePhone, prettyPhone,
} from '../app/ui.js';
import { TRACKS, REGIONS, GRADES, PROJECT_TYPES, MAX_PDF_MB } from '../app/constants.js';
import { errorText } from '../app/errors.js';

const app = $('#app');
let session, state;
let editingProfile = false;

mountHeader('kabinet', { signedIn: true });
if (requireConfig(app)) start();

async function start() {
  session = await requireSession();
  if (!session) return;
  await load();
}

let firstRender = true;
async function load() {
  try {
    state = await rpc('get_my_state');
    render();
    // the page is built after the data arrives, so jump to #jamoa / #loyiha ourselves
    if (firstRender && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
    firstRender = false;
  } catch (e) {
    app.replaceChildren(h('div', { class: 'amain' }, h('div', { class: 'notice notice--warn' }, errorText(e))));
  }
}

/** Run a mutation, then reload the cabinet. */
const act = (btn, fn, okMsg) => busy(btn, async () => { await fn(); if (okMsg) toast(okMsg); await load(); });

function render() {
  const { profile, team, settings } = state;
  const open = settings.open;
  const submitted = Boolean(team?.submission?.file_path);
  const step = (done, n, text) => h('div', { class: 'progress__step' + (done ? ' is-done' : '') }, h('i', null, done ? '✓' : n), text);

  app.replaceChildren(h('div', { class: 'amain' },
    h('p', { class: 'kicker' }, h('i', { class: 'dot' }), 'Ishtirokchi kabineti'),
    h('h1', { class: 'page-title' }, profile.full_name ? `Salom, ${profile.full_name.split(/\s+/)[1] || profile.full_name.split(/\s+/)[0]}!` : 'Xush kelibsiz!'),
    h('p', { class: 'page-lead' }, 'Ishtirok uchun uch qadam: profil, jamoa va loyiha. Hammasi 8-yanvar, 23:59 (Toshkent vaqti) gacha.'),
    h('div', { class: 'progress' },
      step(profile.complete, 1, 'Profil'),
      step(Boolean(team), 2, 'Jamoa'),
      step(submitted, 3, 'Loyiha'),
      h('div', { class: 'progress__clock' }, h('small', null, 'QABUL YAKUNIGA'), countdown(settings.deadline))),
    !open && h('div', { class: 'notice notice--warn' }, 'Arizalar qabuli yakunlangan. Ma’lumotlarni endi o‘zgartirib bo‘lmaydi.'),
    profileBlock(),
    teamBlock(),
    team && projectBlock(),
  ));
}

/* ============================== 01 · PROFILE ============================== */
function profileBlock() {
  const { profile, settings } = state;
  const showForm = (!profile.complete || editingProfile) && settings.open;
  return h('section', { class: 'block', id: 'profil' },
    h('div', { class: 'block__label' }, h('b', null, '01'), 'Profil', h('small', null, 'Telefon raqamingizni faqat tashkilotchilar ko‘radi.')),
    h('div', { class: 'block__body' }, showForm ? profileForm() : profileSummary()));
}

function accountLabel() {
  const p = state.profile;
  if (p.telegram_id) return p.telegram_username ? `Telegram: @${p.telegram_username}` : 'Telegram orqali';
  return session.user.app_metadata?.provider === 'google' ? `Google: ${session.user.email}` : session.user.email;
}

function profileSummary() {
  const p = state.profile;
  if (!p.complete) return h('div', { class: 'notice notice--warn' }, 'Profil to‘ldirilmagan.');
  const row = (k, v) => [h('dt', null, k), h('dd', null, v || '—')];
  return [
    h('div', { class: 'card__top' },
      h('h2', { class: 'h3' }, p.full_name),
      h('span', { class: 'badge badge--ok' }, 'To‘ldirilgan')),
    h('dl', { class: 'summary' },
      row('Akkaunt', accountLabel()),
      row('Telefon', prettyPhone(p.phone)),
      row('Hudud', regionName(p.region)),
      row('Maktab', p.school),
      row('Sinf', p.grade ? `${p.grade}-sinf` : '')),
    state.settings.open && h('div', { class: 'actions' },
      h('button', { class: 'btn btn--sm', type: 'button', onclick: () => { editingProfile = true; render(); $('#profil').scrollIntoView(); } }, 'Tahrirlash')),
  ];
}

function profileForm() {
  const p = state.profile;
  const name = h('input', { class: 'input', name: 'full_name', autocomplete: 'name', value: p.full_name || '', maxlength: 120, required: true });
  const phone = h('input', { class: 'input', name: 'phone', type: 'tel', autocomplete: 'tel', inputmode: 'tel', value: p.phone ? prettyPhone(p.phone) : '', placeholder: '+998 90 123-45-67', required: true });
  const region = h('select', { class: 'select', name: 'region', required: true }, options(REGIONS, p.region, 'Tanlang'));
  const school = h('input', { class: 'input', name: 'school', value: p.school || '', maxlength: 200, placeholder: 'Masalan: Toshkent sh., 110-maktab', required: true });
  const grade = h('select', { class: 'select', name: 'grade', required: true }, options(Object.fromEntries(GRADES.map(g => [g, `${g}-sinf`])), p.grade, 'Tanlang'));
  const submit = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Saqlash ', h('b', null, '+'));

  const onsubmit = e => {
    e.preventDefault();
    const bad = [];
    const fullName = name.value.trim().replace(/\s+/g, ' ');
    const phoneN = normalisePhone(phone.value);
    const mark = (el, ok, msg) => { el.setAttribute('aria-invalid', String(!ok)); if (!ok) bad.push([el, msg]); };
    mark(name, fullName.split(' ').length >= 2 && fullName.length >= 5, 'Familiya va ismingizni to‘liq yozing.');
    mark(phone, Boolean(phoneN), 'Telefon raqami to‘liq emas: +998 dan keyin 9 ta raqam bo‘lishi kerak. Masalan: +998 90 123-45-67');
    mark(region, Boolean(region.value), 'Hududni tanlang.');
    mark(school, school.value.trim().length >= 2, 'Ta’lim muassasasini yozing.');
    mark(grade, Boolean(grade.value), 'Sinfni tanlang.');
    if (bad.length) { bad[0][0].focus(); toast(bad[0][1], 'err'); return; }

    busy(submit, async () => {
      const { error } = await supabase.from('profiles').update({
        full_name: fullName, phone: phoneN, region: region.value, school: school.value.trim(), grade: Number(grade.value),
      }).eq('id', session.user.id);
      if (error) throw error;
      editingProfile = false;
      toast('Profil saqlandi.');
      const next = safeNext('');
      if (next) { location.href = next; return; }
      await load();
    });
  };

  return h('form', { novalidate: true, onsubmit },
    !p.complete && h('p', { class: 'text' }, 'Ma’lumotlar diplom va sertifikatlarga shu ko‘rinishda yoziladi. Hujjatdagidek yozing.'),
    h('p', { class: 'text' }, 'Akkaunt: ', h('b', null, accountLabel())),
    h('div', { class: 'fields' },
      field('Familiya, ism, otasining ismi', name, { full: true, hint: 'Masalan: Valiyev Ali Akmal o‘g‘li' }),
      field('Telefon', phone, { hint: 'Siz yoki ota-onangiz bilan bog‘lanish uchun' }),
      field('Hudud', region),
      field('Ta’lim muassasasi', school),
      field('Sinf', grade)),
    h('div', { class: 'actions' },
      submit,
      p.complete && h('button', { class: 'btn btn--link', type: 'button', onclick: () => { editingProfile = false; render(); } }, 'Bekor qilish')));
}

/* ============================== 02 · TEAM ============================== */
function teamBlock() {
  const { team } = state;
  return h('section', { class: 'block', id: 'jamoa' },
    h('div', { class: 'block__label' }, h('b', null, '02'), 'Jamoa',
      h('small', null, `1 dan ${state.settings.max_team_size} kishigacha. Yakka qatnashish — bir kishilik jamoa.`)),
    h('div', { class: 'block__body' }, team ? myTeam() : noTeam()));
}

function noTeam() {
  const { profile, settings, my_requests } = state;
  if (!settings.open) return h('div', { class: 'notice notice--warn' }, 'Siz jamoaga qo‘shilmagansiz, qabul esa yakunlangan.');
  const invites = my_requests.filter(r => r.kind === 'invite');
  const sent = my_requests.filter(r => r.kind === 'request');
  const locked = !profile.complete;

  // create
  const tName = h('input', { class: 'input', name: 'team_name', maxlength: 60, placeholder: 'Masalan: Kvant' });
  const tTrack = h('select', { class: 'select', name: 'track' }, options(TRACKS, null, 'Yo‘nalishni tanlang'));
  const createBtn = h('button', { class: 'btn btn--primary', type: 'submit' }, 'Jamoa yaratish ', h('b', null, '+'));
  const createForm = h('form', { novalidate: true, onsubmit: e => {
    e.preventDefault();
    const n = tName.value.trim();
    if (n.length < 2) { tName.setAttribute('aria-invalid', 'true'); tName.focus(); toast('Jamoa nomini yozing (kamida 2 belgi).', 'err'); return; }
    if (!tTrack.value) { tTrack.setAttribute('aria-invalid', 'true'); tTrack.focus(); toast('Yo‘nalishni tanlang.', 'err'); return; }
    act(createBtn, () => rpc('create_team', { p_name: n, p_track: Number(tTrack.value) }), 'Jamoa yaratildi. Endi do‘stlaringizni taklif qiling.');
  } },
    h('fieldset', { class: 'fs', disabled: locked },
      field('Jamoa nomi', tName), h('div', { style: { height: '14px' } }), field('Yo‘nalish', tTrack),
      h('div', { class: 'actions' }, createBtn)));

  // join by link/code
  const code = h('input', { class: 'input', name: 'code', placeholder: 'Havola yoki kod', autocomplete: 'off' });
  const joinForm = h('form', { novalidate: true, onsubmit: e => {
    e.preventDefault();
    const raw = code.value.trim();
    const m = raw.match(/kod=([A-Za-z0-9]+)/) || raw.match(/^([A-Za-z0-9]{6,20})$/);
    if (!m) { code.setAttribute('aria-invalid', 'true'); code.focus(); toast('Sardor yuborgan havolani yoki kodni kiriting.', 'err'); return; }
    location.href = '/taklif/?kod=' + encodeURIComponent(m[1].toUpperCase());
  } },
    field('Taklif havolasi', code, { hint: 'Sardor sizga yuborgan havolani shu yerga qo‘ying.' }),
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'submit' }, 'Davom etish')));

  return [
    locked && h('div', { class: 'notice notice--warn' }, 'Jamoa yaratish yoki qo‘shilish uchun avval profilni to‘ldiring.'),
    invites.length > 0 && [h('h3', { class: 'h4' }, 'Sizni taklif qilishdi'), h('div', null, invites.map(inviteRow))],
    h('div', { class: 'split', style: { marginTop: '22px' } },
      h('div', { class: 'card' }, h('h3', { class: 'h3' }, 'Yangi jamoa'),
        h('p', { class: 'text' }, 'Siz sardor bo‘lasiz va taklif havolasini olasiz.'), createForm),
      h('div', { class: 'card' }, h('h3', { class: 'h3' }, 'Jamoaga qo‘shilish'),
        h('p', { class: 'text' }, 'Sardordan taklif havolasini oling yoki jamoalar ro‘yxatidan so‘rov yuboring.'), joinForm,
        h('p', { class: 'text', style: { marginTop: '18px' } }, h('a', { href: '/jamoalar/' }, 'A’zo qidirayotgan jamoalar →')))),
    lookingCard(locked),
    sent.length > 0 && [h('h3', { class: 'h4' }, 'Yuborilgan so‘rovlar'), h('div', null, sent.map(sentRow))],
  ];
}

function inviteRow(r) {
  const yes = h('button', { class: 'btn btn--primary btn--sm', type: 'button' }, 'Qabul qilish');
  const no = h('button', { class: 'btn btn--sm', type: 'button' }, 'Rad etish');
  yes.onclick = () => act(yes, () => rpc('respond_request', { p_id: r.id, p_accept: true }), `«${r.team_name}» jamoasiga qo‘shildingiz.`);
  no.onclick = () => act(no, () => rpc('respond_request', { p_id: r.id, p_accept: false }), 'Taklif rad etildi.');
  return h('div', { class: 'list-row' },
    h('div', null, h('b', null, `«${r.team_name}»`), ' ', trackChip(r.track),
      h('p', null, `${r.members_count}/${state.settings.max_team_size} a’zo · ${fmtDate(r.created_at)}`),
      r.message && h('p', { class: 'card__note' }, `“${r.message}”`)),
    h('div', { class: 'actions' }, yes, no));
}

function sentRow(r) {
  const cancel = h('button', { class: 'btn btn--sm', type: 'button' }, 'Bekor qilish');
  cancel.onclick = () => act(cancel, () => rpc('cancel_request', { p_id: r.id }), 'So‘rov bekor qilindi.');
  return h('div', { class: 'list-row' },
    h('div', null, h('b', null, `«${r.team_name}»`), ' ', trackChip(r.track),
      h('p', null, `Sardor javobini kutmoqda · ${fmtDate(r.created_at)}`)),
    h('div', { class: 'actions' }, cancel));
}

function lookingCard(locked) {
  const p = state.profile;
  const on = h('input', { type: 'checkbox', checked: p.looking_for_team });
  const track = h('select', { class: 'select' }, options(TRACKS, p.looking_track, 'Istalgan yo‘nalish'));
  const about = h('textarea', { class: 'textarea', maxlength: 500, rows: 4, placeholder: 'Nimaga qiziqasiz, nimani bilasiz, qanday jamoa izlayapsiz. Telefon va manzil yozmang.' }, p.about || '');
  const save = h('button', { class: 'btn', type: 'submit' }, 'Saqlash');
  const sync = () => { track.disabled = about.disabled = !on.checked; };
  on.addEventListener('change', sync); sync();

  return h('div', { class: 'card', style: { marginTop: '16px' } },
    h('form', { novalidate: true, onsubmit: e => {
      e.preventDefault();
      act(save, async () => {
        const { error } = await supabase.from('profiles').update({
          looking_for_team: on.checked,
          looking_track: track.value ? Number(track.value) : null,
          about: about.value.trim() || null,
        }).eq('id', session.user.id);
        if (error) throw error;
      }, on.checked ? 'Siz «Jamoa qidiryapman» ro‘yxatidasiz.' : 'Ro‘yxatdan olib tashlandingiz.');
    } },
      h('fieldset', { class: 'fs', disabled: locked },
        h('label', { class: 'switch' }, on, h('span', { class: 'switch__ui', 'aria-hidden': 'true' }),
          h('span', null, h('b', null, 'Jamoa qidiryapman'),
            h('small', null, 'Sardorlar sizni ro‘yxatda ko‘rib, taklif yuborishi mumkin. Boshqalarga faqat ismingiz, sinf, hudud va shu matn ko‘rinadi.'))),
        h('div', { class: 'fields' }, field('Qiziqqan yo‘nalish', track), field('O‘zingiz haqingizda', about, { full: true })),
        h('div', { class: 'actions' }, save, h('a', { class: 'btn btn--link', href: '/jamoalar/?tab=people' }, 'Ro‘yxatni ko‘rish')))));
}

function myTeam() {
  const { team, settings } = state;
  const max = settings.max_team_size;
  const full = team.members.length >= max;
  const open = settings.open;

  const memberRow = m => {
    const actions = [];
    if (team.is_captain && !m.is_me && open) {
      const promote = h('button', { class: 'btn btn--sm', type: 'button' }, 'Sardor qilish');
      promote.onclick = () => confirm(`${m.full_name} jamoa sardori bo‘ladi. Siz oddiy a’zo bo‘lib qolasiz. Davom etasizmi?`)
        && act(promote, () => rpc('transfer_captain', { p_user_id: m.user_id }), 'Sardor almashtirildi.');
      const kick = h('button', { class: 'btn btn--sm btn--danger', type: 'button' }, 'Chiqarish');
      kick.onclick = () => confirm(`${m.full_name} jamoadan chiqarilsinmi?`)
        && act(kick, () => rpc('remove_member', { p_user_id: m.user_id }), 'A’zo chiqarildi.');
      actions.push(promote, kick);
    }
    return h('li', { class: 'member' },
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(m.full_name)),
      h('div', { class: 'member__info' },
        h('div', { class: 'member__name' }, m.full_name, m.is_me && h('span', { class: 'muted' }, '(siz)'),
          m.is_captain && h('span', { class: 'badge badge--accent' }, 'Sardor')),
        h('div', { class: 'member__sub' },
          [m.school, m.grade && `${m.grade}-sinf`, regionName(m.region)].filter(Boolean).join(' · '),
          m.telegram_username && [' · ', h('a', { href: `https://t.me/${m.telegram_username}`, target: '_blank', rel: 'noopener' }, '@' + m.telegram_username)])),
      h('div', { class: 'member__actions' }, actions));
  };
  const emptySlots = Array.from({ length: Math.max(0, max - team.members.length) }, () =>
    h('li', { class: 'member member--empty' }, h('span', { class: 'avatar' }, '+'), h('div', null, 'Bo‘sh o‘rin')));

  const leave = h('button', { class: 'btn btn--sm btn--danger', type: 'button' }, 'Jamoadan chiqish');
  leave.onclick = () => {
    const alone = team.members.length === 1;
    const msg = alone
      ? 'Siz jamoadagi yagona a’zosiz. Chiqsangiz, jamoa va yuklangan loyiha o‘chiriladi. Davom etasizmi?'
      : team.is_captain ? 'Jamoadan chiqsangiz, sardorlik keyingi a’zoga o‘tadi. Davom etasizmi?' : 'Jamoadan chiqasizmi?';
    if (confirm(msg)) act(leave, () => rpc('leave_team'), 'Siz jamoadan chiqdingiz.');
  };

  return [
    h('div', { class: 'card__top' },
      h('div', null, h('h2', { class: 'h3' }, `«${team.name}»`),
        h('div', { class: 'card__meta' }, trackChip(team.track),
          h('span', { class: 'chip' }, `${team.members.length}/${max} a’zo`),
          team.is_captain && h('span', { class: 'badge badge--accent' }, 'Siz sardorsiz'),
          team.looking_for_members && h('span', { class: 'badge' }, 'Ro‘yxatda: a’zo qidirmoqda')))),
    h('ul', { class: 'members' }, team.members.map(memberRow), emptySlots),
    team.is_captain && open && captainTools(full),
    !team.is_captain && h('p', { class: 'text', style: { marginTop: '18px' } }, 'Jamoa nomi, yo‘nalishi va a’zolarni sardor boshqaradi.'),
    open && h('div', { class: 'actions' }, leave),
  ];
}

function captainTools(full) {
  const { team, settings } = state;
  const link = `${location.origin}/taklif/?kod=${team.invite_code}`;
  const requests = team.requests.filter(r => r.kind === 'request');
  const invites = team.requests.filter(r => r.kind === 'invite');

  const linkInput = h('input', { class: 'input', readonly: true, value: link, 'aria-label': 'Taklif havolasi', onfocus: e => e.target.select() });
  const copyBtn = h('button', { class: 'btn btn--primary', type: 'button' }, 'Nusxa olish');
  copyBtn.onclick = async () => {
    try { await navigator.clipboard.writeText(link); toast('Havola nusxalandi.'); }
    catch { linkInput.select(); toast('Havolani belgilab, nusxa oling.'); }
  };
  const regen = h('button', { class: 'btn btn--sm', type: 'button' }, 'Yangi havola');
  regen.onclick = () => confirm('Eski havola ishlamay qoladi. Yangi havola yaratilsinmi?')
    && act(regen, () => rpc('regenerate_invite_code'), 'Yangi havola yaratildi.');
  const shareText = `USEF tanlovida «${team.name}» jamoamizga qo‘shil:`;

  // settings
  const name = h('input', { class: 'input', value: team.name, maxlength: 60 });
  const track = h('select', { class: 'select' }, options(TRACKS, team.track));
  const looking = h('input', { type: 'checkbox', checked: team.looking_for_members && !full, disabled: full });
  const note = h('textarea', { class: 'textarea', rows: 3, maxlength: 500, placeholder: 'Kimni qidiryapsiz? Masalan: Python biladigan, 10–11-sinf o‘quvchisi. Telefon yozmang.' }, team.looking_note || '');
  const save = h('button', { class: 'btn', type: 'submit' }, 'Saqlash');

  return [
    !full && [
      h('h3', { class: 'h4' }, 'Taklif havolasi'),
      h('p', { class: 'text' }, 'Havolani faqat jamoangizga qo‘shmoqchi bo‘lgan odamlarga yuboring: uni ochgan har kim bo‘sh o‘ringa qo‘shila oladi.'),
      h('div', { class: 'copy' }, linkInput, copyBtn),
      h('div', { class: 'actions' },
        h('a', { class: 'btn btn--sm', href: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(shareText)}`, target: '_blank', rel: 'noopener' }, 'Telegram orqali yuborish'),
        regen),
    ],
    requests.length > 0 && [
      h('h3', { class: 'h4' }, `Qo‘shilish so‘rovlari (${requests.length})`),
      h('div', null, requests.map(r => {
        const yes = h('button', { class: 'btn btn--primary btn--sm', type: 'button', disabled: full }, 'Qabul qilish');
        const no = h('button', { class: 'btn btn--sm', type: 'button' }, 'Rad etish');
        yes.onclick = () => act(yes, () => rpc('respond_request', { p_id: r.id, p_accept: true }), `${r.name} jamoaga qo‘shildi.`);
        no.onclick = () => act(no, () => rpc('respond_request', { p_id: r.id, p_accept: false }), 'So‘rov rad etildi.');
        return h('div', { class: 'list-row' },
          h('div', null, h('b', null, r.name), h('p', null, [r.grade && `${r.grade}-sinf`, regionName(r.region), fmtDate(r.created_at)].filter(Boolean).join(' · ')),
            r.message && h('p', { class: 'card__note' }, `“${r.message}”`),
            r.about && h('p', { class: 'card__note muted' }, r.about)),
          h('div', { class: 'actions' }, yes, no));
      })),
    ],
    invites.length > 0 && [
      h('h3', { class: 'h4' }, 'Yuborilgan takliflar'),
      h('div', null, invites.map(r => {
        const cancel = h('button', { class: 'btn btn--sm', type: 'button' }, 'Bekor qilish');
        cancel.onclick = () => act(cancel, () => rpc('cancel_request', { p_id: r.id }), 'Taklif bekor qilindi.');
        return h('div', { class: 'list-row' },
          h('div', null, h('b', null, r.name), h('p', null, `Javob kutilmoqda · ${fmtDate(r.created_at)}`)),
          h('div', { class: 'actions' }, cancel));
      })),
    ],
    h('h3', { class: 'h4' }, 'Jamoa sozlamalari'),
    h('form', { class: 'card', novalidate: true, onsubmit: e => {
      e.preventDefault();
      if (name.value.trim().length < 2) { name.setAttribute('aria-invalid', 'true'); name.focus(); return; }
      act(save, () => rpc('update_team', {
        p_name: name.value.trim(), p_track: Number(track.value), p_looking: looking.checked, p_note: note.value.trim() || null,
      }), 'Saqlandi.');
    } },
      h('div', { class: 'fields', style: { marginTop: 0 } }, field('Jamoa nomi', name), field('Yo‘nalish', track)),
      h('label', { class: 'switch', style: { marginTop: '22px' } }, looking, h('span', { class: 'switch__ui', 'aria-hidden': 'true' }),
        h('span', null, h('b', null, 'A’zo qidiryapmiz'),
          h('small', null, full ? 'Jamoa to‘lgan.' : 'Jamoa «Jamoa qidirish» sahifasida ko‘rinadi va o‘quvchilar so‘rov yubora oladi.'))),
      h('div', { class: 'fields' }, field('Kimni qidiryapsiz', note, { full: true })),
      h('div', { class: 'actions' }, save, h('a', { class: 'btn btn--link', href: '/jamoalar/?tab=people' }, 'Jamoa qidirayotgan o‘quvchilar →'))),
  ];
}

/* ============================== 03 · PROJECT ============================== */
/** PDF goes straight from the browser to S3 with a one-time form from the submission-file function. */
async function uploadPdf(f) {
  const { url, fields, path } = await invoke('submission-file', { action: 'upload' });
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', f); // must be last: S3 ignores fields after the file
  const res = await fetch(url, { method: 'POST', body: form });
  if (!res.ok) {
    const xml = await res.text().catch(() => '');
    throw new Error(/EntityTooLarge/.test(xml) ? 'file_too_large' : /AccessDenied|Policy|condition/i.test(xml) ? 'invalid_file' : 'upload_failed');
  }
  return path;
}

function projectBlock() {
  const { team, settings } = state;
  const s = team.submission;
  const status = s?.file_path ? h('span', { class: 'badge badge--ok' }, 'Topshirildi')
    : s ? h('span', { class: 'badge badge--accent' }, 'PDF yuklanmagan') : h('span', { class: 'badge badge--muted' }, 'Topshirilmagan');

  const title = h('input', { class: 'input', value: s?.title || '', maxlength: 200 });
  const typeRadios = Object.entries(PROJECT_TYPES).map(([v, label]) =>
    h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'ptype', value: v, checked: s?.project_type === v }), h('span', null, label)));
  const counter = h('span', { class: 'counter' });
  const abstract = h('textarea', { class: 'textarea', rows: 8, maxlength: 3000, placeholder: 'Muammo yoki tadqiqot savoli, usul, natijalar va xulosa.' }, s?.abstract || '');
  const count = () => { const n = abstract.value.trim().length; counter.textContent = `${n} / 3000`; counter.style.color = n && n < 50 ? '#b3261e' : ''; };
  abstract.addEventListener('input', count); count();
  const file = h('input', { type: 'file', accept: 'application/pdf,.pdf' });
  const video = h('input', { class: 'input', type: 'url', value: s?.video_url || '', placeholder: 'https://youtu.be/…', inputmode: 'url' });
  const advisor = h('input', { class: 'input', value: s?.advisor || '', maxlength: 300 });
  const yesNo = (name, value) => [['yes', 'Ha', true], ['no', 'Yo‘q', false]].map(([v, label, b]) =>
    h('label', { class: 'radio' }, h('input', { type: 'radio', name, value: v, checked: value === b }), h('span', null, label)));
  const picked = radios => { const v = radios.map(l => $('input', l)).find(i => i.checked)?.value; return v ? v === 'yes' : null; };
  const ethics = yesNo('ethics', s?.ethics_involved);
  const permission = yesNo('permission', s?.ethics_permission);
  const permissionField = h('div', { class: 'field field--full' },
    h('span', { class: 'field__label' }, 'Ishni boshlashdan oldin tashkilotchilardan ruxsat oldingizmi?'),
    h('div', { class: 'radios', role: 'radiogroup', 'aria-label': 'Ruxsat' }, permission));
  const showPermission = () => { permissionField.hidden = picked(ethics) !== true; };
  ethics.forEach(l => l.addEventListener('change', showPermission)); showPermission();
  const ai = h('textarea', { class: 'textarea', rows: 3, maxlength: 1000, style: { minHeight: '90px' }, placeholder: 'Masalan: matndagi xatolarni tekshirish uchun' }, s?.ai_use || '');
  const rules = h('input', { type: 'checkbox', checked: Boolean(s?.rules_confirmed_at) });
  const save = h('button', { class: 'btn btn--primary', type: 'submit' }, s ? 'Yangilash ' : 'Topshirish ', h('b', null, '+'));

  const download = s?.file_path && h('button', { class: 'btn btn--link', type: 'button', onclick: e => {
    // Open the tab inside the click, before the network call, or pop-up blockers stop it.
    const tab = window.open('', '_blank');
    busy(e.currentTarget, async () => {
      try {
        const { url } = await invoke('submission-file', { action: 'download' });
        if (tab) { tab.opener = null; tab.location.replace(url); } else location.assign(url);
      } catch (err) { tab?.close(); throw err; }
    });
  } }, 'Yuklangan PDF ni ochish');

  const onsubmit = e => {
    e.preventDefault();
    const type = typeRadios.map(l => $('input', l)).find(i => i.checked)?.value;
    const f = file.files[0];
    const problems = [];
    if (title.value.trim().length < 3) problems.push([title, 'Loyiha nomini yozing.']);
    if (!type) problems.push([typeRadios[0].querySelector('input'), 'Loyiha turini tanlang.']);
    if (abstract.value.trim().length < 50) problems.push([abstract, 'Annotatsiya kamida 50 belgi bo‘lsin.']);
    if (video.value.trim() && !/^https:\/\/\S+$/.test(video.value.trim())) problems.push([video, 'Video havolasi https:// bilan boshlansin.']);
    if (f && !(f.type === 'application/pdf' || /\.pdf$/i.test(f.name))) problems.push([file, 'Faqat PDF fayl yuklang.']);
    if (f && f.size > MAX_PDF_MB * 1024 * 1024) problems.push([file, `Fayl ${MAX_PDF_MB} MB dan oshmasin.`]);
    if (!f && !s?.file_path) problems.push([file, 'Loyiha ishini PDF shaklida yuklang.']);
    if (picked(ethics) === null) problems.push([$('input', ethics[0]), 'Insonlar, hayvonlar yoki xavfli moddalar haqidagi savolga javob bering.']);
    else if (picked(ethics) && picked(permission) === null) problems.push([$('input', permission[0]), 'Ruxsat olganingizni belgilang.']);
    if (!ai.value.trim()) problems.push([ai, 'Sun’iy intellekt haqida yozing. Foydalanmagan bo‘lsangiz, «Yo‘q» deb yozing.']);
    if (!rules.checked) problems.push([rules, 'Loyiha qoidalarga mosligini tasdiqlang.']);
    for (const el of [title, abstract, video, ai]) el.removeAttribute('aria-invalid');
    if (problems.length) {
      problems.forEach(([el]) => el.setAttribute('aria-invalid', 'true'));
      problems[0][0].focus(); toast(problems[0][1], 'err'); return;
    }

    act(save, async () => {
      let path = null;
      if (f) path = await uploadPdf(f);
      await rpc('save_submission', {
        p_title: title.value.trim(), p_project_type: type, p_abstract: abstract.value.trim(),
        p_video_url: video.value.trim() || null, p_file_path: path,
        p_advisor: advisor.value.trim() || null, p_ethics_involved: picked(ethics),
        p_ethics_permission: picked(ethics) ? picked(permission) : null, p_ai_use: ai.value.trim(), p_rules_confirmed: rules.checked,
      });
    }, 'Loyiha saqlandi.');
  };

  return h('section', { class: 'block', id: 'loyiha' },
    h('div', { class: 'block__label' }, h('b', null, '03'), 'Loyiha',
      h('small', null, 'Har qaysi a’zo tahrirlay oladi. Muddat tugaguncha o‘zgartirish mumkin.')),
    h('div', { class: 'block__body' },
      h('div', { class: 'card__top' }, h('h2', { class: 'h3' }, s?.title || 'Loyiha ishi'), status),
      s && h('p', { class: 'text' }, `Oxirgi o‘zgarish: ${fmtDate(s.updated_at)}`),
      h('form', { novalidate: true, onsubmit },
        h('fieldset', { class: 'fs', disabled: !settings.open },
          h('div', { class: 'fields' },
            field('Loyiha nomi', title, { full: true }),
            h('div', { class: 'field field--full' }, h('span', { class: 'field__label' }, 'Loyiha turi'), h('div', { class: 'radios', role: 'radiogroup' }, typeRadios)),
            h('label', { class: 'field field--full' }, h('span', { class: 'field__label' }, 'Annotatsiya ', counter), abstract),
            h('div', { class: 'field field--full' }, h('span', { class: 'field__label' }, `Loyiha ishi (PDF, ${MAX_PDF_MB} MB gacha)`),
              h('div', { class: 'file' }, file, s?.file_path && h('span', { class: 'file__current' }, '✓ yuklangan · ', download)),
              h('small', { class: 'field__hint' }, 'PDF ichida ism, maktab va telefon raqamini yozmang: ular profilingizda bor. ',
                s?.file_path ? 'Yangi fayl tanlasangiz, eskisi almashtiriladi.' : 'Talablar «Ishtirok tartibi» bo‘limida.')),
            field('Video (ixtiyoriy)', video, { full: true, hint: 'YouTube yoki Google Drive havolasi (hammaga ochiq bo‘lsin).' }),
            field('Ilmiy rahbar (ixtiyoriy)', advisor, { full: true, hint: 'O‘qituvchi yoki kuratorning F.I.Sh. va aloqa ma’lumoti.' }),
            h('div', { class: 'field field--full' },
              h('span', { class: 'field__label' }, 'Loyihada insonlar (so‘rovnoma, test), hayvonlar yoki xavfli moddalar ishtirok etdimi?'),
              h('div', { class: 'radios', role: 'radiogroup', 'aria-label': 'Insonlar, hayvonlar yoki xavfli moddalar' }, ethics)),
            permissionField,
            field('Sun’iy intellektdan foydalandingizmi? Nima uchun?', ai, { full: true, hint: 'Foydalanmagan bo‘lsangiz, «Yo‘q» deb yozing.' })),
          h('label', { class: 'switch', style: { marginTop: '22px' } }, rules, h('span', { class: 'switch__ui', 'aria-hidden': 'true' }),
            h('span', null, h('b', null, 'Tasdiqlayman'),
              h('small', null, 'Ish o‘zim (o‘zimiz) tomonidan bajarilgan, ma’lumotlar haqiqiy va yarmarka qoidalariga roziman.'))),
          h('div', { class: 'actions' }, save)))));
}
