import { rpc } from '../app/supabase.js';
import { $, h, busy, toast, mountHeader, requireConfig, requireSession, trackChip } from '../app/ui.js';
import { errorText } from '../app/errors.js';

const app = $('#app');
const code = (new URLSearchParams(location.search).get('kod') || '').trim().toUpperCase();

mountHeader('taklif', { signedIn: true });
if (requireConfig(app)) start();

async function start() {
  if (!(await requireSession())) return;
  if (!/^[A-Z0-9]{6,20}$/.test(code)) return show(invalid());
  try {
    const [state, team] = await Promise.all([rpc('get_my_state'), rpc('team_by_code', { p_code: code })]);
    show(team ? invitation(state, team) : invalid());
  } catch (e) {
    show(h('div', { class: 'notice notice--warn' }, errorText(e)));
  }
}

function show(...content) {
  app.replaceChildren(h('div', { class: 'amain', style: { maxWidth: '720px' } },
    h('p', { class: 'kicker' }, h('i', { class: 'dot' }), 'Jamoaga taklif'), content));
}

const invalid = () => [
  h('h1', { class: 'page-title' }, 'Havola ishlamayapti'),
  h('p', { class: 'page-lead' }, 'Havola noto‘g‘ri yoki sardor uni yangilagan. Sardordan yangi havola so‘rang.'),
  h('div', { class: 'actions' }, h('a', { class: 'btn', href: '/kabinet/' }, 'Kabinetga o‘tish')),
];

function invitation(state, team) {
  const { profile, settings } = state;
  const max = settings.max_team_size;
  const head = [
    h('h1', { class: 'page-title' }, `«${team.name}» jamoasi sizni taklif qilmoqda`),
    h('div', { class: 'card', style: { marginTop: '28px' } },
      h('div', { class: 'card__meta', style: { marginTop: 0 } }, trackChip(team.track), h('span', { class: 'chip' }, `${team.members_count}/${max} a’zo`)),
      h('p', { class: 'text' }, 'A’zolar: ', (team.members || []).join(', '))),
  ];
  const back = h('a', { class: 'btn btn--link', href: '/kabinet/' }, 'Kabinetga qaytish');

  if (state.team?.id === team.id) return [...head, h('div', { class: 'notice' }, 'Siz allaqachon shu jamoadasiz.'), h('div', { class: 'actions' }, back)];
  if (state.team) return [...head, h('div', { class: 'notice notice--warn' }, `Siz «${state.team.name}» jamoasidasiz. Bu jamoaga o‘tish uchun avval kabinetda joriy jamoadan chiqing.`), h('div', { class: 'actions' }, back)];
  if (!settings.open) return [...head, h('div', { class: 'notice notice--warn' }, 'Arizalar qabuli yakunlangan.')];
  if (team.members_count >= max) return [...head, h('div', { class: 'notice notice--warn' }, 'Jamoada bo‘sh joy qolmagan.'), h('div', { class: 'actions' }, back)];
  if (!profile.complete) {
    const next = encodeURIComponent(location.pathname + location.search);
    return [...head,
      h('div', { class: 'notice' }, 'Qo‘shilishdan oldin profilingizni to‘ldiring — keyin shu sahifaga qaytasiz.'),
      h('div', { class: 'actions' }, h('a', { class: 'btn btn--primary', href: `/kabinet/?next=${next}` }, 'Profilni to‘ldirish ', h('b', null, '+')))];
  }

  const join = h('button', { class: 'btn btn--primary', type: 'button' }, 'Jamoaga qo‘shilish ', h('b', null, '+'));
  join.onclick = () => busy(join, async () => {
    await rpc('join_team_by_code', { p_code: code });
    toast('Jamoaga qo‘shildingiz!');
    location.href = '/kabinet/#jamoa';
  });
  return [...head, h('div', { class: 'actions' }, join, back)];
}
