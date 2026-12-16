import { rpc } from '../app/supabase.js';
import { $, h, busy, toast, options, mountHeader, requireConfig, requireSession, trackChip, regionName, initials, fmtDate } from '../app/ui.js';
import { TRACKS, REGIONS } from '../app/constants.js';
import { errorText } from '../app/errors.js';

const app = $('#app');
let state, teams = [], people = [];
const view = {
  tab: new URLSearchParams(location.search).get('tab') === 'people' ? 'people' : 'teams',
  track: null,
  region: '',
};

mountHeader('jamoalar', { signedIn: true });
if (requireConfig(app)) start();

async function start() {
  if (!(await requireSession())) return;
  await load();
}

async function load() {
  try {
    [state, teams, people] = await Promise.all([rpc('get_my_state'), rpc('board_teams'), rpc('board_people')]);
    render();
  } catch (e) {
    app.replaceChildren(h('div', { class: 'amain' }, h('div', { class: 'notice notice--warn' }, errorText(e))));
  }
}

function setTab(tab) {
  view.tab = tab;
  history.replaceState(null, '', tab === 'people' ? '?tab=people' : location.pathname);
  render();
}

function render() {
  const { profile, team, settings } = state;
  const max = settings.max_team_size;
  const isCaptainWithRoom = team?.is_captain && team.members.length < max;

  const tab = (key, label, n) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(view.tab === key), onclick: () => setTab(key) }, label, h('em', null, n));
  const trackFilter = h('div', { class: 'filters', role: 'group', 'aria-label': 'Yo‘nalish bo‘yicha saralash' },
    h('button', { type: 'button', class: 'chip', 'aria-pressed': String(view.track === null), onclick: () => { view.track = null; render(); } }, 'Hammasi'),
    Object.entries(TRACKS).map(([k, t]) => h('button', {
      type: 'button', class: 'chip', style: { '--c': t.color }, 'aria-pressed': String(view.track === Number(k)),
      onclick: () => { view.track = Number(k); render(); },
    }, h('i'), t.name)),
    h('select', { class: 'select', 'aria-label': 'Hudud', onchange: e => { view.region = e.target.value; render(); } },
      h('option', { value: '', selected: !view.region }, 'Barcha hududlar'), options(REGIONS, view.region)));

  // status line: what the visitor can do here
  let status;
  if (!settings.open) status = h('div', { class: 'notice notice--warn' }, 'Arizalar qabuli yakunlangan.');
  else if (!profile.complete) status = h('div', { class: 'notice notice--warn' }, 'So‘rov yuborish uchun avval ', h('a', { href: '/kabinet/?next=/jamoalar/' }, 'profilni to‘ldiring'), '.');
  else if (team && !team.is_captain) status = h('div', { class: 'notice' }, `Siz «${team.name}» jamoasidasiz. Bu sahifa faqat ko‘rish uchun.`);
  else if (team?.is_captain && !isCaptainWithRoom) status = h('div', { class: 'notice' }, 'Jamoangiz to‘lgan.');
  else if (team?.is_captain) status = h('div', { class: 'notice' }, 'Siz sardorsiz: «O‘quvchilar» bo‘limidan jamoangizga taklif yuborishingiz mumkin.');
  else status = h('div', { class: 'notice' },
    profile.looking_for_team ? 'Siz «Jamoa qidiryapman» ro‘yxatidasiz. ' : 'Sardorlar sizni topishi uchun ',
    h('a', { href: '/kabinet/#jamoa' }, profile.looking_for_team ? 'E’lonni tahrirlash' : 'kabinetda «Jamoa qidiryapman»ni yoqing'), '.');

  const byFilters = x => (view.track === null || x.track === view.track)
    && (!view.region || (x.region ? x.region === view.region : x.members?.some(m => m.region === view.region)));
  const list = view.tab === 'teams' ? teams.filter(byFilters) : people.filter(byFilters);
  const canRequest = settings.open && profile.complete && !team;

  app.replaceChildren(h('div', { class: 'amain' },
    h('p', { class: 'kicker' }, h('i', { class: 'dot' }), 'Jamoa qidirish'),
    h('h1', { class: 'page-title' }, 'Jamoadosh toping'),
    h('p', { class: 'page-lead' }, 'Bu yerda a’zo qidirayotgan jamoalar va jamoa qidirayotgan o‘quvchilar. Aloqa ma’lumotlari ko‘rsatilmaydi: so‘rov qabul qilingach, kabinetda bir-biringizni ko‘rasiz.'),
    settings.telegram_group_url && h('p', { class: 'text' }, 'Shuningdek: ', h('a', { href: settings.telegram_group_url, target: '_blank', rel: 'noopener' }, 'USEF Telegram guruhi'), '.'),
    h('div', { style: { marginTop: '22px' } }, status),
    h('div', { class: 'tabbar', role: 'tablist' },
      tab('teams', 'A’zo qidirayotgan jamoalar', teams.length),
      tab('people', 'Jamoa qidirayotgan o‘quvchilar', people.length)),
    trackFilter,
    list.length
      ? h('div', { class: 'cards' }, list.map(x => view.tab === 'teams' ? teamCard(x, canRequest, max) : personCard(x, isCaptainWithRoom && settings.open)))
      : h('div', { class: 'empty' }, h('b', null, 'Hozircha hech kim yo‘q'),
        view.tab === 'teams' ? 'Birinchi bo‘ling: jamoa yarating va kabinetda «A’zo qidiryapmiz»ni yoqing.' : 'Kabinetda «Jamoa qidiryapman»ni yoqsangiz, shu yerda ko‘rinasiz.'),
  ));
}

function messageForm(btnLabel, onSend) {
  const msg = h('textarea', { class: 'textarea', rows: 3, maxlength: 300, placeholder: 'Qisqa xabar (ixtiyoriy): nimani bilasiz, nima uchun shu jamoa. Telefon yozmang.' });
  const send = h('button', { class: 'btn btn--primary btn--sm', type: 'submit' }, btnLabel);
  const form = h('form', { novalidate: true, style: { marginTop: '14px' }, onsubmit: e => { e.preventDefault(); busy(send, () => onSend(msg.value.trim() || null)); } },
    msg, h('div', { class: 'actions' }, send, h('button', { class: 'btn btn--link', type: 'button', onclick: () => form.remove() }, 'Bekor qilish')));
  return form;
}

function teamCard(t, canRequest, max) {
  const card = h('article', { class: 'card' });
  let action = null;
  if (t.requested) action = h('span', { class: 'badge' }, 'So‘rov yuborilgan');
  else if (canRequest) {
    action = h('button', { class: 'btn btn--sm', type: 'button' }, 'Qo‘shilish so‘rovi');
    action.onclick = () => {
      if ($('form', card)) return;
      card.append(messageForm('Yuborish', async message => {
        await rpc('request_join', { p_team_id: t.id, p_message: message });
        toast('So‘rov yuborildi. Sardor javobini kabinetingizda ko‘rasiz.');
        await load();
      }));
      $('textarea', card).focus();
    };
  }
  card.append(
    h('div', { class: 'card__top' }, h('h2', { class: 'h3' }, `«${t.name}»`), h('span', { class: 'chip' }, `${t.members_count}/${max}`)),
    h('div', { class: 'card__meta' }, trackChip(t.track)),
    t.note && h('p', { class: 'card__note' }, t.note),
    h('ul', { class: 'members' }, (t.members || []).map(m => h('li', { class: 'member' },
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(m.name)),
      h('div', { class: 'member__info' }, h('div', { class: 'member__name' }, m.name),
        h('div', { class: 'member__sub' }, [m.grade && `${m.grade}-sinf`, regionName(m.region)].filter(Boolean).join(' · ')))))),
    action && h('div', { class: 'actions' }, action));
  return card;
}

function personCard(p, canInvite) {
  const card = h('article', { class: 'card' });
  let action = null;
  if (p.is_me) action = h('span', { class: 'badge badge--muted' }, 'Bu siz');
  else if (p.invited) action = h('span', { class: 'badge' }, 'Taklif yuborilgan');
  else if (canInvite) {
    action = h('button', { class: 'btn btn--sm', type: 'button' }, 'Jamoaga taklif qilish');
    action.onclick = () => {
      if ($('form', card)) return;
      card.append(messageForm('Taklif yuborish', async message => {
        await rpc('invite_user', { p_user_id: p.id, p_message: message });
        toast('Taklif yuborildi. O‘quvchi uni kabinetida ko‘radi.');
        await load();
      }));
      $('textarea', card).focus();
    };
  }
  card.append(
    h('div', { class: 'card__top' },
      h('div', { style: { display: 'flex', gap: '14px', alignItems: 'center' } },
        h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(p.name)),
        h('div', null, h('h2', { class: 'h3' }, p.name),
          h('div', { class: 'member__sub' }, [p.grade && `${p.grade}-sinf`, regionName(p.region)].filter(Boolean).join(' · '))))),
    h('div', { class: 'card__meta' }, p.track ? trackChip(p.track) : h('span', { class: 'chip' }, 'Istalgan yo‘nalish'),
      h('span', { class: 'chip' }, fmtDate(p.updated_at))),
    p.about && h('p', { class: 'card__note' }, p.about),
    action && h('div', { class: 'actions' }, action));
  return card;
}
