// Dialogue logic of the webinar bot. No I/O of its own: Telegram calls and the database (functions
// webinar_* from supabase/migrations) come in as `deps`; index.ts wires the real ones.
//
// Flow: /start → subscribe to every required channel → "Tekshirish" → a post with a personal link →
// `need` friends come by that link and subscribe too → a join-request link to the private channel or group (WEBINAR_GROUP_ID).
// The group admits people only through join requests, and the bot approves a request only from an
// account that got this far and is still subscribed, so a forwarded group link lets nobody else in.
//
// tick(), once a minute: round videos for everybody and a reminder every 24 hours for the unfinished.
//
// An organiser changes the post with the button «Postni almashtirish»: the next message is the post. See post.ts.
import { fill, forFriends, lineChoices, makePost, mediaOf, placeAt, withoutMedia, wordsOf, type Media, type Post, type Ready } from './post.ts';
import { blocksOf } from './rich.ts';

export interface Person {
  telegram_id: number;
  step: 'subscribe' | 'invite' | 'done';
  ref_code: string;
  invited: number; // friends who came by the personal link and subscribed
  waiting?: number; // came by it too, but do not follow every channel
  invite_link: string | null;
  joined_at?: string | null;
  is_new?: boolean;
}
export type Tg = (method: string, body: Record<string, unknown>) => Promise<any>;
export class TgError extends Error {
  code: number;
  retryAfter: number; // seconds
  constructor(message: string, code: number, retryAfter = 0) {
    super(message);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}
export interface Deps {
  tg: Tg; // waits and repeats when Telegram is busy
  tgOnce: Tg; // a single attempt, for tick(), which slows all its messages down together
  rpc(name: string, args?: Record<string, unknown>): Promise<any>;
  sendFile(chatId: number, filename: string, content: string, caption?: string): Promise<void>;
  sendPicture(which: 'cover' | 'post', chatId: number, caption: string, reply_markup: unknown): Promise<string>; // built-in ones; gives the file_id
  setAvatar(): Promise<void>;
  enableSharing(): Promise<void>; // inline mode and its updates
  later(work: Promise<unknown>): void; // goes on after Telegram has got its answer
  username: string; // of the bot, without @
  groupId: number;
  channels: string[]; // '@name'
  icons: Record<string, string>; // '@name' → custom emoji with the channel's logo, for its button
  folder: string; // t.me/addlist/… with the same channels, '' if there is none
  need: number; // friends to invite
  admins: number[];
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const T = {
  // For participants, in English like the post; the words of steps 1 and 2 are the organisers' own.
  step1: (channels: number) => `Follow all ${channels} collaborating channels 👇`,
  notYet: (list: string) => `You haven’t followed yet: ${list}`,
  checkFailed: 'Couldn’t check right now. Please try again in a moment.',
  circles: (n: number, need: number) => `${'🟠'.repeat(Math.min(n, need))}${'⚪️'.repeat(Math.max(need - n, 0))}  <b>${n} / ${need}</b>`,
  countPlain: (n: number, need: number) => `Invited: ${n} / ${need}. ${need - n} more to go.`,
  counter: (circles: string) => `${circles} friends invited`,
  waiting: (n: number) => `${n} ${n === 1 ? 'friend' : 'friends'} opened the bot but ${n === 1 ? 'hasn’t' : 'haven’t'} followed all channels yet`,
  // the daily reminder of step 1
  fewLeft: (n: number) => `Only ${n} ${n === 1 ? 'channel' : 'channels'} left to follow 👇`,
  onlyCheck: 'You’ve followed all the channels. Tap the button to continue 👇',
  // the daily reminder: it comes alone, so it says what the friends are for
  remind: (counter: string, n: number, need: number) =>
    `<b>Invite ${need - n} ${n ? 'more ' : ''}${need - n === 1 ? 'friend' : 'friends'}</b> to get the LINK to the Marathon webinars channel.\n\n` +
    counter,
  friendCame: (counter: string) => `Your friend has joined! 🎉\n\n${counter}`,
  friendsLeft: (n: number, counter: string) => `${n} ${n === 1 ? 'friend has' : 'friends have'} left our channels and no longer ${n === 1 ? 'counts' : 'count'}.\n\n${counter}`,
  followAgain: (list: string) => `Follow ${list} again to get the LINK 👇`,
  leftUs: (list: string) => `You’ve left ${list}. Please follow again to stay in the Marathon 👇`,
  allSet: 'You’re all set ✅',
  checkLater: 'Couldn’t check the channels right now. Please send /start in a minute.',
  // until an organiser sends one
  post: 'Biggest Admission Marathon!\n\nA private online marathon about getting into top universities. I’m in, join me!\n\n' +
    '1. Open the bot\n2. Follow the channels\n3. Invite your friends\n4. Get the link to the private channel',
  done: (enough: boolean) =>
    `✅ <b>${enough ? 'All done!' : 'You’re in!'}</b>\n\n` +
    'Tap the button, then «Request to Join». You’ll be let in right away.\n\nThe link works only for you.',
  linkLater: '✅ <b>All done!</b>\n\nThe link isn’t ready yet. Send /start in a little while and you’ll get it here.',
  joinButton: 'Join the Marathon channel',
  folderButton: 'Follow all in one click',
  checkButton: '✅ Check my subscriptions', // the mark: old versions of Telegram do not paint buttons
  shareTitle: 'Share this post',
  shareStart: 'Open the bot first',
  takeButton: 'Get my invitation post',
  // right under the post
  forwardIt: (counter: string) => `☝️ <b>Forward this post above to your friends</b> and get the Link to “Biggest Admission Marathon” channel\n\n‼️ Your friends must register too and follow all channels to be counted!\n\n${counter}`,
  forwardMore: '☝️ <b>Forward this post to your friends</b>', // the person has the link already
  postButton: 'Join the Marathon',
  muteButton: 'Stop reminders',
  muted: 'No more reminders. To continue: /start',
  declinedNotReady: 'To join the Marathon channel, finish the steps in the bot first: /start',
  declinedUnsubscribed: (list: string) => `To join the Marathon channel, follow ${list} first, then tap the link again.`,
  stale: 'This button is out of date.',
  // organisers
  noteAsk: (n: number) => `Bu video hozir <b>${n} kishiga</b>, keyin esa har bir yangi kelganga yuboriladi. Yuboraymi?`,
  noteStarted: (n: number) => `Yuborish boshlandi: ${n} kishi. Tugagach xabar beraman.`,
  noteDone: (sent: number, failed: number) => `✅ Video yuborildi: ${sent} kishi. Yetib bormadi: ${failed}.`,
  noteCancelled: 'Bekor qilindi.',
  noteRetired: 'Bu video endi yangi kelganlarga yuborilmaydi.',
  panel: '<b>Siz tashkilotchisiz.</b>\nDo‘stlarga yuboriladigan postni pastdagi «Postni almashtirish» tugmasi bilan o‘zgartirasiz.',
  newPost: 'Postni almashtirish',
  cancel: 'Bekor qilish',
  postAsk:
    '<b>Yangi postni shu yerga yuboring</b>\n\n' +
    '• Rasm yoki video matni bilan bo‘lsin. Kanaldagi tayyor postni uzatsangiz ham bo‘ladi.\n' +
    '• Havola turadigan joyni bo‘sh qoldiring: har kimning shaxsiy havolasini o‘sha joyga o‘zim qo‘yaman.',
  postSee: 'Hozirgi postni ko‘rish',
  postTextNext: 'Oldim. Endi shu postning matnini yuboring.',
  postKind: 'Bu xabar post bo‘la olmaydi. Oddiy rasm, video yoki matn yuboring (fayl qilib emas).',
  postLong: (n: number, max: number) =>
    `Matn uzun: havola bilan birga ${n} belgi, Telegram esa ${max} belgigacha ruxsat beradi. Kamida ${n - max} belgini qisqartirib, qayta yuboring.`,
  postRefused: (why: string) => `Telegram bu postni qabul qilmadi: ${why}\n\nEski post o‘z joyida qoldi. Boshqasini shu yerga yuboring.`,
  postSaved:
    '✅ <b>Post almashtirildi</b>\nYuqorida odamlar oladigan ko‘rinishi, havola har kimda o‘ziniki bo‘ladi.\n\n' +
    'Odamlar uni obunadan keyin darrov oladi (keyin ham «Get my invitation post» tugmasi bilan) va do‘stlariga o‘zlari uzatadi.',
  postCancelled: 'Bekor qilindi. Post o‘zgarmadi.',
  postHint: 'Buni do‘stlarga yuboriladigan post qilish uchun avval pastdagi «Postni almashtirish» tugmasini bosing, keyin postni qayta yuboring.',
  placeNone: 'Matnda havola uchun bo‘sh joyni aniq topa olmadim. <b>Havola qaysi qatordan keyin tursin?</b>',
  placeWhich: '<b>Havola qaysi qatordan keyin tursin?</b>',
  placeButton: 'Havola joyini o‘zgartirish',
  sourcesHow: '<b>Spiker va hamkorlar uchun havolalar</b>\n/havola deb yozing va ismlarni yuboring, har birini yangi qatordan:\n\n/havola\nAli Valiyev\nZiyo Zukko School',
  reminders: (on: boolean) => `Eslatmalar: <b>${on ? 'yoqilgan' : 'o‘chirilgan'}</b>.\nYoqish: /eslatma_on\nO‘chirish: /eslatma_off`,
};

// What people see before they press Start and on the bot's profile page. Applied by an organiser with /bezak
// or by the service request {"do":"dress"} (index.ts). The name is left to @BotFather.
export const PROFILE = {
  description:
    'Biggest Admission Marathon: a private online marathon about getting into top universities.\n\n' +
    'Follow our channels, invite your friends and get the link to the Marathon webinars channel.\n\n' +
    'Tap the button below to start.',
  short: 'Biggest Admission Marathon: follow the channels, invite friends, get the link to the Marathon webinars channel.',
  commands: [
    { command: 'start', description: 'My progress' },
    { command: 'invitation', description: 'Get my invitation post' },
    { command: 'channels', description: 'Follow the channels' },
  ],
  adminCommands: [
    { command: 'export', description: 'Ro‘yxatni yuklab olish (CSV)' },
    { command: 'post', description: 'Taklifnoma postini almashtirish' },
    { command: 'havola', description: 'Spiker va hamkorlar uchun havolalar' },
    { command: 'tekshir', description: 'Bot kanallarda adminmi — tekshirish' },
    { command: 'eslatma', description: 'Kunlik eslatmalarni yoqish yoki o‘chirish' },
  ],
};

export function normalizeChannel(s: string): string {
  const t = s.trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').replace(/\/.*$/, '');
  return '@' + t;
}

// «Шахзода» → «shahzoda», «O‘g‘iloy» → «ogiloy»: the name in a link
const CYRILLIC: Record<string, string> = Object.fromEntries(
  'а=a б=b в=v г=g д=d е=e ё=yo ж=j з=z и=i й=y к=k л=l м=m н=n о=o п=p р=r с=s т=t у=u ф=f х=h ц=ts ч=ch ш=sh щ=sh ъ= ы=i ь= э=e ю=yu я=ya ў=o қ=q ғ=g ҳ=h'
    .split(' ').map((x) => x.split('=')));
const latin = (name: string) => [...name.toLowerCase().normalize('NFC')].map((c) => CYRILLIC[c] ?? c).join('').normalize('NFD').replace(/[^a-z0-9]/g, '');

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// The person stopped the bot or deleted the account: writing again is pointless.
const isGone = (e: unknown) => e instanceof TgError && (e.code === 403 || (e.code === 400 && /chat not found|user is deactivated/i.test(e.message)));

export function createBot(d: Deps) {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const clock = d.clock ?? (() => Date.now());
  const sendBy = (tg: Tg) => (chat_id: number, text: string, reply_markup?: unknown, extra = {}) =>
    tg('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(reply_markup ? { reply_markup } : {}), ...extra });
  const send = sendBy(d.tg);
  const sendOnce = sendBy(d.tgOnce);
  const isAdmin = (id: number) => d.admins.includes(id);
  const refLink = (p: Person) => `https://t.me/${d.username}?start=${p.ref_code}`;
  const circles = (p: Person) => T.counter(T.circles(p.invited, d.need));
  // with the reason why some friends are not in it
  const counter = (p: Person) => circles(p) + (p.waiting ? `\n\n${T.waiting(p.waiting)}` : '');

  const checkRow = [{ text: T.checkButton, callback_data: 'check', style: 'success' }];
  const channelRows = (list: string[]) => [...list.map((c) => [{
    text: c, url: `https://t.me/${c.slice(1)}`, ...(d.icons[c] ? { icon_custom_emoji_id: d.icons[c] } : {}),
  }]), ...(d.folder && list.length === d.channels.length ? [[{ text: T.folderButton, url: d.folder, style: 'primary' }]] : []), checkRow];
  const subscribeRows = () => channelRows(d.channels);
  const keyboard = (inline_keyboard: unknown[][]) => ({ inline_keyboard });
  const muteRow = [{ text: T.muteButton, callback_data: 'mute' }];
  const panel = { keyboard: [[{ text: T.newPost, style: 'primary' }]], resize_keyboard: true, is_persistent: true };

  // Channels the user is NOT subscribed to. Throws if Telegram refuses to answer (bot not admin, typo).
  async function missingChannels(userId: number, tg = d.tg): Promise<string[]> {
    const ok = await Promise.all(d.channels.map(async (chat_id) => {
      const m = await tg('getChatMember', { chat_id, user_id: userId }).catch((e: unknown) => {
        // no such account any more, or never seen in the channel: that is an answer, not a failure
        if (e instanceof TgError && e.code === 400 && /user not found|member not found|participant_id_invalid|user_id_invalid/i.test(e.message)) return { status: 'left' };
        throw e;
      });
      return ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member);
    }));
    return d.channels.filter((_, i) => !ok[i]);
  }

  // Before the link and before the way in: does the person still follow every channel, and do enough friends?
  // Friends who left stop counting and see step 1 again.
  // Whoever is in the marathon channel already is not asked about friends any more.
  async function recheck(p: Person): Promise<{ missing: string[]; left: number; p: Person }> {
    const missing = await missingChannels(p.telegram_id);
    if (missing.length || p.joined_at) return { missing, left: 0, p };
    const friends: number[] = await d.rpc('webinar_friends', { p_id: p.telegram_id });
    const left: number[] = [];
    for (let i = 0; i < friends.length && i - left.length < d.need; i += d.need) {
      const part = friends.slice(i, i + d.need);
      const gone = await Promise.all(part.map(async (id) => (await missingChannels(id)).length > 0));
      left.push(...part.filter((_, k) => gone[k]));
    }
    if (!left.length) return { missing, left: 0, p };
    const now: Person = await d.rpc('webinar_left', { p_id: p.telegram_id, p_left: left, p_need: d.need });
    return { missing, left: now.step === 'done' ? 0 : left.length, p: now };
  }
  const tellLeft = (n: number, p: Person) => sendWithPost(p, T.friendsLeft(n, circles(p)));
  async function giveLink(p: Person, chatId: number, enough = false) {
    let now;
    try { now = await recheck(p); } catch (e) {
      console.error('recheck failed', e);
      return send(chatId, T.checkLater);
    }
    if (now.missing.length) return send(chatId, T.followAgain(now.missing.join(', ')), keyboard(channelRows(now.missing)));
    if (now.left) return tellLeft(now.left, now.p);
    return sendLink(now.p, chatId, enough);
  }

  async function sendLink(p: Person, chatId: number, enough = false) {
    let link = p.invite_link;
    if (!link) {
      try {
        const res = await d.tg('createChatInviteLink', {
          chat_id: d.groupId, creates_join_request: true, name: `tg ${p.telegram_id}`.slice(0, 32),
        });
        link = res.invite_link as string;
      } catch (e) {
        // The bot lost its admin rights in the group, or Telegram is busy: say so instead of going silent.
        console.error('createChatInviteLink failed', e);
        return send(chatId, T.linkLater);
      }
      await d.rpc('webinar_set', { p_id: p.telegram_id, p_patch: { invite_link: link } });
    }
    // Not to be forwarded: friends have to earn their own. The link is not revoked after the entry: people find the channel by it again,
    // and nobody else is let in with it (onJoinRequest).
    return send(chatId, T.done(enough), keyboard([[{ text: T.joinButton, url: link, style: 'primary' }]]), { protect_content: true });
  }

  // The picture is decoration: if it cannot be sent, the text alone must still arrive.
  // Gives the file_id of the picture.
  async function withPicture(which: 'cover' | 'post', chatId: number, text: string, markup: unknown): Promise<string | undefined> {
    try {
      return await d.sendPicture(which, chatId, text, markup);
    } catch (e) {
      if (isGone(e)) throw e;
      console.error('picture not sent', e);
      await send(chatId, text, markup);
    }
  }
  const welcome = (chatId: number) => withPicture('cover', chatId, T.step1(d.channels.length), keyboard(subscribeRows()));

  // Telegram keeps the keyboard of a forwarded message only while every button in it is an address, so nothing else may
  // stand under the post. The link is in the text as well, for a post that is copied.
  const postMarkup = (link: string) => keyboard([[{ text: T.postButton, url: link }]]);
  const builtInPost = (link: string, media: Media | null): Ready =>
    ({ text: `${T.post}\n\n${link}`, entities: [], media, above: false, preview: { is_disabled: true } });
  async function postFor(p: Person): Promise<{ builtIn: boolean; ready: Ready; link: string }> {
    const s = await d.rpc('webinar_get_settings');
    const link = refLink(p);
    return { builtIn: !s?.post, link, ready: s?.post ? fill(s.post, link) : builtInPost(link, s?.post_photo ? { type: 'photo', id: s.post_photo } : null) };
  }
  // A picture may be lost one day, or Telegram may refuse to one person what it took from the organiser. The link must
  // arrive all the same: then the post goes without pictures, and at worst the built-in words go instead of it.
  async function anyWay<R>(ready: Ready, link: string, go: (r: Ready) => Promise<R>): Promise<R> {
    const ways = [ready, withoutMedia(ready), builtInPost(link, null)].filter((r) => r !== null);
    for (;;) {
      try { return await go(ways.shift()!); } catch (e) {
        if (!ways.length || isGone(e) || !(e instanceof TgError && e.code === 400)) throw e;
        console.error('post refused', e);
      }
    }
  }
  const SEND = { photo: 'sendPhoto', video: 'sendVideo', animation: 'sendAnimation' };
  function deliver(chat_id: number, r: Ready, link: string) {
    const to = { chat_id, reply_markup: postMarkup(link) };
    if (r.rich) return d.tg('sendRichMessage', { ...to, rich_message: r.rich });
    if (!r.media) return d.tg('sendMessage', { ...to, text: r.text, entities: r.entities, link_preview_options: r.preview });
    return d.tg(SEND[r.media.type], {
      ...to, [r.media.type]: r.media.id, caption: r.text, caption_entities: r.entities, show_caption_above_media: r.above,
    });
  }
  // The post comes right after the check, later by «Get my invitation post», and the person forwards it: only so friends get it whole, with the picture,
  // formatting and premium emoji. A t.me/share link carries plain text alone, a mini app loses the emoji.
  // The words under it say what to do: without them the post was taken for one more invitation.
  const sendWithPost = (p: Person, text: string, more: unknown[][] = [], by = send) =>
    by(p.telegram_id, text, keyboard([[{ text: T.takeButton, callback_data: 'post', style: 'primary' }], ...more]));
  // Gives the file_id of the built-in picture when it is sent for the first time.
  async function sendPost(p: Person, chatId: number): Promise<string | undefined> {
    const { builtIn, ready, link } = await postFor(p);
    if (builtIn && !ready.media) return withPicture('post', chatId, esc(ready.text), postMarkup(link));
    await anyWay(ready, link, (r) => deliver(chatId, r, link));
  }
  // Inline mode can send only a picture Telegram already has, so the built-in one is remembered here.
  async function showPost(id: number, username: string | null) {
    const p_photo = await sendPost(await d.rpc('webinar_start', { p_id: id, p_username: username, p_code: null }), id);
    if (p_photo) await d.rpc('webinar_set_post', { p_text: null, p_photo });
  }
  function inlineResult(r: Ready, link: string) {
    const base = { id: 'post', title: T.shareTitle, reply_markup: postMarkup(link) };
    if (r.rich) return { ...base, type: 'article', input_message_content: { rich_message: forFriends(r.rich) } };
    if (!r.media) return { ...base, type: 'article', input_message_content: { message_text: r.text, entities: r.entities, link_preview_options: r.preview } };
    const media = { ...base, caption: r.text, caption_entities: r.entities, show_caption_above_media: r.above };
    if (r.media.type === 'photo') return { ...media, type: 'photo', photo_file_id: r.media.id };
    if (r.media.type === 'video') return { ...media, type: 'video', video_file_id: r.media.id };
    return r.media.gif ? { ...media, type: 'gif', gif_file_id: r.media.id } : { ...media, type: 'mpeg4_gif', mpeg4_file_id: r.media.id };
  }
  const prepare = (user_id: number, result: unknown) => d.tg('savePreparedInlineMessage', {
    user_id, result, allow_user_chats: true, allow_group_chats: true, allow_channel_chats: true,
  });
  // The button under messages sent before 29 December 2026: a post ready to send, for the window
  // that public/ulashish opens. Null: not subscribed yet.
  async function share(userId: number): Promise<string | null> {
    const p: Person | null = await d.rpc('webinar_person', { p_id: userId });
    if (!p || p.step === 'subscribe') return null;
    const { ready, link } = await postFor(p);
    return (await anyWay(ready, link, (r) => prepare(userId, inlineResult(r, link)))).id;
  }
  // The same in old versions of Telegram, or when somebody types the bot's name in a chat.
  async function onInlineQuery(q: any) {
    const p: Person | null = await d.rpc('webinar_person', { p_id: q.from.id });
    const answer = (results: unknown[], extra = {}) =>
      d.tg('answerInlineQuery', { inline_query_id: q.id, results, is_personal: true, cache_time: 5, ...extra });
    if (!p || p.step === 'subscribe') return answer([], { button: { text: T.shareStart, start_parameter: 'post' } });
    const { ready, link } = await postFor(p);
    return anyWay(ready, link, (r) => answer([inlineResult(r, link)]));
  }
  const sendInvite = (p: Person) => sendWithPost(p, counter(p));

  async function givePost(p: Person) {
    await sendPost(p, p.telegram_id);
    return send(p.telegram_id, p.step === 'done' ? T.forwardMore : T.forwardIt(counter(p)));
  }
  const sendStep1 = (id: number) => send(id, T.step1(d.channels.length), keyboard(subscribeRows()));

  async function tellFriend(friend: Person, done: boolean) {
    try {
      if (done) await giveLink(friend, friend.telegram_id, true);
      else if (friend.step === 'invite') await sendWithPost(friend, T.friendCame(counter(friend)));
    } catch (e) {
      // Must not spoil the turn of the person who has just subscribed. /start shows the same any time.
      if (isGone(e)) await d.rpc('webinar_set', { p_id: friend.telegram_id, p_patch: { blocked: true } });
      else console.error('friend not told', e);
    }
  }

  async function profileNow() {
    const read = async (method: string, key: string) => {
      try { return String((await d.tg(method, {}))?.[key] ?? ''); } catch { return '?'; }
    };
    const [name, description, short] = await Promise.all([
      read('getMyName', 'name'), read('getMyDescription', 'description'), read('getMyShortDescription', 'short_description')]);
    return `Nomi: ${esc(name) || '—'}\nTavsif: ${esc(description) || '—'}\nQisqa tavsif: ${esc(short) || '—'}`;
  }

  const wordSteps = (organisers: number[]): [string, () => Promise<unknown>][] => [
    ['Tavsif', () => d.tg('setMyDescription', { description: PROFILE.description })],
    ['Qisqa tavsif', () => d.tg('setMyShortDescription', { short_description: PROFILE.short })],
    ['Buyruqlar', () => d.tg('setMyCommands', { commands: PROFILE.commands })],
    ...organisers.map((id): [string, () => Promise<unknown>] => ['Tashkilotchi buyruqlari', () => d.tg('setMyCommands', {
      commands: [...PROFILE.commands, ...PROFILE.adminCommands], scope: { type: 'chat', chat_id: id },
    })]),
  ];
  // Applies PROFILE and the photo, step by step, and reports each result with the previous text.
  async function applyProfile(organisers: number[]) {
    const old = await profileNow();
    const steps: [string, () => Promise<unknown>][] = [
      ...wordSteps(organisers),
      ['Rasm', () => d.setAvatar()],
      ['Bot nomi orqali yuborish', () => d.enableSharing()],
    ];
    const lines: string[] = [];
    for (const [label, run] of steps) {
      try { await run(); lines.push(`✅ ${label}`); } catch (e) {
        lines.push(`❌ ${label}: ${esc(e instanceof Error ? e.message : String(e))}`);
      }
    }
    return `<b>Bot bezagi</b>\n${lines.join('\n')}\n\n<b>Oldingi matnlar</b>\n${old}`;
  }

  // Without admin rights in every channel nobody can pass the subscription check: show where they are missing.
  // `also`: a channel that is not required yet. Check it here BEFORE adding it to WEBINAR_CHANNELS.
  async function checkRights(also: string[] = []) {
    const me = await d.tg('getMe', {});
    const line = async (chat_id: string | number, name: string, right?: string) => {
      try {
        const m = await d.tg('getChatMember', { chat_id, user_id: me.id });
        if (m.status !== 'administrator') return `❌ ${name}: bot admin emas`;
        return right && !m[right] ? `❌ ${name}: «Obunachi qo‘shish» huquqi yo‘q` : `✅ ${name}`;
      } catch (e) {
        console.error('rights check failed', name, e);
        return `❌ ${name}: bot admin emas`;
      }
    };
    const lines = await Promise.all([
      ...[...d.channels, ...also].map((c) => line(c, c)), line(d.groupId, 'Yopiq kanal', 'can_invite_users')]);
    return lines.join('\n');
  }

  // The message after the button «Postni almashtirish». It becomes the post at once if it is clear where the link goes.
  async function takePost(msg: any, draft: any, skip = 0) {
    const id: number = msg.from.id;
    const media = mediaOf(msg);
    if (media && msg.media_group_id) return takeAlbum(msg, media, draft, skip);
    if (!media && !msg.rich_message && typeof msg.text !== 'string') return send(id, T.postKind);
    // pictures that came before the text; one ordinary picture and an ordinary text stay an ordinary post
    const before = media ? null : draft.blocks ?? (msg.rich_message && draft.media ? [pictureBlock(draft.media)] : null);
    if (before) {
      const { text, entities } = wordsOf(msg);
      msg = { ...msg, rich_message: { ...msg.rich_message, blocks: [...before, ...(msg.rich_message?.blocks ?? blocksOf(text, entities))] } };
    }
    const { post, found } = makePost(msg, media ?? draft.media ?? null, d.username, skip);
    if (!lineChoices(post.text).length) { // no text here: it is the next message
      await d.rpc('webinar_draft_save', { p_by: id, p_draft: { wait: true, media, blocks: post.rich?.blocks } });
      return send(id, T.postTextNext);
    }
    const me: Person = await d.rpc('webinar_start', { p_id: id, p_username: msg.from.username ?? null, p_code: null });
    const last = lineChoices(post.text).at(-1)!.n;
    const { text } = fill(found ? post : { ...post, places: [placeAt(post, last)] }, refLink(me));
    const length = [...text].length, max = post.rich ? 32768 : post.media ? 1024 : 4096;
    if (length > max) return send(id, T.postLong(length, max));
    return found ? usePost(me, post) : askPlace(id, post, T.placeNone);
  }
  // Each picture of an album is a message of its own, and Telegram brings the next one only after the answer to this
  // one. So they are put aside, and the last one makes them a post a moment later. An album cannot have buttons:
  // two pictures and more become one message of the new kind.
  const pictureBlock = (m: Media) => ({ type: m.type, [m.type]: { media: m.id } });
  async function takeAlbum(msg: any, media: Media, draft: any, skip: number) {
    const id: number = msg.from.id, album: string = msg.media_group_id, n: number = msg.message_id;
    const others: any[] = draft.album === album ? draft.items.filter((i: any) => i.n !== n) : [];
    const items = [...others, { n, media, above: !!msg.show_caption_above_media, ...wordsOf(msg, skip) }].sort((a, b) => a.n - b.n);
    await d.rpc('webinar_draft_save', { p_by: id, p_draft: { wait: true, album, items } });
    const finish = async () => {
      await sleep(1500);
      const now = await d.rpc('webinar_draft', { p_by: id });
      if (now?.album !== album || now.items.length > items.length) return; // cancelled, or another picture came
      if (items.length === 1) return takePost({ ...msg, media_group_id: undefined }, {}, skip);
      const pictures = { type: 'collage', blocks: items.map((i) => pictureBlock(i.media)) };
      const said = items.find((i) => i.text);
      const words = said ? blocksOf(said.text, said.entities) : [];
      return takePost({ message_id: n, from: msg.from, rich_message: { blocks: said?.above ? [...words, pictures] : [pictures, ...words] } }, {});
    };
    d.later(finish().catch((e) => console.error('album failed', e)));
  }
  async function askPlace(id: number, post: Post, question: string) {
    await d.rpc('webinar_draft_save', { p_by: id, p_draft: { post } });
    return send(id, question, keyboard([
      ...lineChoices(post.text).map(({ n, line }) => [{ text: line, callback_data: `pl:${post.id}:${n}` }]),
      [{ text: T.cancel, callback_data: 'px' }],
    ]));
  }
  // The organiser gets the post first, exactly as people will. If Telegram refuses it, the old one stays.
  async function usePost(me: Person, post: Post) {
    const id = me.telegram_id, link = refLink(me);
    try {
      await deliver(id, fill(post, link), link);
    } catch (e) {
      if (isGone(e)) throw e;
      console.error('post refused', e);
      await d.rpc('webinar_draft_save', { p_by: id, p_draft: { wait: true } });
      return send(id, T.postRefused(esc(e instanceof Error ? e.message : String(e))));
    }
    await d.rpc('webinar_use_post', { p_by: id, p_post: post });
    return send(id, T.postSaved, keyboard([[{ text: T.placeButton, callback_data: 'pm' }]]));
  }

  // «/havola» and names, one per line: a link of its own for each speaker or partner, to see on the dashboard whom they bring.
  async function sendSources(id: number, text: string) {
    const names = text.split('\n').map((l) => l.replace(/^\s*(?:\d+\s*[.)]|[-–—•*])\s*/, '').trim()).filter(Boolean).map((l) => [...l].slice(0, 60).join(''));
    const list: { name: string; code: string }[] = [];
    for (const name of names) list.push({ name, code: await d.rpc('webinar_source_add', { p_name: name, p_code: latin(name) }) });
    if (!names.length) list.push(...await d.rpc('webinar_sources_list'));
    if (!list.length) return send(id, T.sourcesHow);
    for (let i = 0; i < list.length; i += 20) {
      await send(id, list.slice(i, i + 20).map((s) => `<b>${esc(s.name)}</b>\nhttps://t.me/${d.username}?start=${s.code}`).join('\n\n'));
    }
    if (!names.length) await send(id, T.sourcesHow);
  }

  // Organisers' messages. Returns false if this is an ordinary message.
  async function onAdmin(msg: any, text: string): Promise<boolean> {
    const id: number = msg.from.id;
    if (msg.video_note) {
      const { id: note, people } = await d.rpc('webinar_note_draft', { p_file: msg.video_note.file_id, p_by: id });
      await send(id, T.noteAsk(people), keyboard([[
        { text: 'Ha, yuborilsin', callback_data: `by:${note}`, style: 'success' }, { text: 'Yo‘q', callback_data: `bn:${note}` }]]));
      return true;
    }
    if (text === '/export') { await exportCsv(id); return true; }
    if (text === '/tekshir') { await send(id, await checkRights()); return true; }
    if (text === '/bezak') { await send(id, await applyProfile([id])); return true; }
    if (/^\/eslatma(_on|_off)?$/.test(text)) {
      if (text !== '/eslatma') await d.rpc('webinar_set_reminders', { p_on: text === '/eslatma_on' });
      await send(id, T.reminders((await d.rpc('webinar_get_settings')).reminders_on));
      return true;
    }
    const names = text.match(/^\/havola(?:\s+([\s\S]+))?$/);
    if (names) { await sendSources(id, names[1] ?? ''); return true; }
    if (text === T.newPost || text === '/post') {
      await d.rpc('webinar_draft_save', { p_by: id, p_draft: { wait: true } });
      await send(id, T.postAsk, keyboard([[{ text: T.postSee, callback_data: 'pv' }], [{ text: T.cancel, callback_data: 'px' }]]));
      return true;
    }
    const command = String(msg.text ?? msg.caption ?? '').match(/^\s*\/post\s+/); // «/post matn»: the same without the button
    if (command) { await takePost(msg, {}, command[0].length); return true; }
    if (text.startsWith('/')) return false;
    const draft = await d.rpc('webinar_draft', { p_by: id });
    if (draft?.wait) { await takePost(msg, draft); return true; }
    if (msg.media_group_id && !text) return true; // the rest of an album
    if (msg.forward_origin || msg.rich_message || mediaOf(msg)) { await send(id, T.postHint, panel); return true; }
    return false;
  }

  async function onMessage(msg: any) {
    if (!msg.from) return;
    const id: number = msg.from.id;
    const text = String(msg.text ?? msg.caption ?? '').trim();
    // Setup helper: tells the chat id (for WEBINAR_GROUP_ID) and your own id (for WEBINAR_ADMINS).
    if (/^\/id(@\w+)?$/.test(text)) {
      return d.tg('sendMessage', { chat_id: msg.chat.id, text: `chat id: ${msg.chat.id}\nsizning id: ${id}` });
    }
    if (msg.chat?.type !== 'private') return;
    if (isAdmin(id) && await onAdmin(msg, text)) return;
    if (typeof msg.text !== 'string') return;

    const start = text.match(/^\/start(?:\s+([A-Za-z0-9]{1,64}))?$/);
    const p: Person = await d.rpc('webinar_start', { p_id: id, p_username: msg.from.username ?? null, p_code: start?.[1] ?? null });
    // The button under one's own post is for friends: the owner gets no answer, and the /start Telegram wrote is removed.
    if (start?.[1]?.toLowerCase() === p.ref_code && p.step !== 'subscribe') {
      return d.tg('deleteMessage', { chat_id: id, message_id: msg.message_id }).catch(() => {});
    }
    if (start && isAdmin(id)) await send(id, T.panel, panel);
    // the menu: anything that was lost in the chat can be got again
    if (text === '/channels' || text === '/kanallar') return sendStep1(id);
    if ((text === '/invitation' || text === '/taklifnoma') && p.step !== 'subscribe') return givePost(p);
    if (p.step === 'done') return giveLink(p, id);
    if (p.step === 'invite') return sendInvite(p);
    // The picture greets once per /start; any other text only repeats what is left to do.
    return start || p.is_new ? welcome(id) : sendStep1(id);
  }

  async function onCallback(cb: any) {
    const id: number = cb.from.id;
    const data: string = cb.data ?? '';
    const msgId: number | undefined = cb.message?.message_id;
    // The answer only stops the spinner on the button; an expired one must not stop the work itself.
    const answer = (text?: string, show_alert = false) =>
      d.tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text, show_alert } : {}) })
        .catch((e: unknown) => console.error('answerCallbackQuery failed', e));
    // Take the buttons away once they did their job. Works for the picture and for plain text.
    const settle = () => msgId
      ? d.tg('editMessageReplyMarkup', { chat_id: id, message_id: msgId, reply_markup: { inline_keyboard: [] } }).catch(() => {})
      : Promise.resolve();
    // Step 1 leaves the chat once it is done, so that only the next step is in sight. Telegram deletes nothing older than 48 hours.
    const remove = () => msgId ? d.tg('deleteMessage', { chat_id: id, message_id: msgId }).catch(settle) : Promise.resolve();

    const showChannels = (list: string[]) =>
      d.tg('editMessageReplyMarkup', { chat_id: id, message_id: msgId, reply_markup: keyboard(channelRows(list)) }).catch(() => {}); // the same already

    const note = data.match(/^b([ynx]):(\d+)$/);
    if (note) {
      if (!isAdmin(id)) return answer(T.stale);
      const p_id = Number(note[2]);
      await answer(); await settle();
      if (note[1] === 'x') { await d.rpc('webinar_note_retire', { p_id }); return send(id, T.noteRetired); }
      if (note[1] === 'n') return (await d.rpc('webinar_note_cancel', { p_id })) ? send(id, T.noteCancelled) : undefined;
      const people = await d.rpc('webinar_note_start', { p_id });
      return people == null ? undefined : send(id, T.noteStarted(people)); // null: pressed twice
    }

    const p: Person = await d.rpc('webinar_start', { p_id: id, p_username: cb.from.username ?? null, p_code: null });
    const own = data.match(/^p(?:([vmx])|l:(\d+):(\d+))$/);
    if (own) {
      if (!isAdmin(id)) return answer(T.stale);
      if (own[1] === 'v') { await answer(); return sendPost(p, id); }
      if (own[1] === 'x') {
        await answer(); await settle();
        await d.rpc('webinar_draft_save', { p_by: id, p_draft: {} });
        return send(id, T.postCancelled);
      }
      if (own[1] === 'm') {
        const { post } = await d.rpc('webinar_get_settings');
        if (!post) return answer(T.stale, true);
        await answer();
        return askPlace(id, post, T.placeWhich);
      }
      const draft = await d.rpc('webinar_draft', { p_by: id });
      if (draft?.post?.id !== Number(own[2])) return answer(T.stale, true); // another post came, or an hour has passed
      await answer(); await settle();
      return usePost(p, { ...draft.post, places: [placeAt(draft.post, Number(own[3]))] });
    }
    if (data === 'mute') {
      await d.rpc('webinar_set', { p_id: id, p_patch: { reminders_off: true } });
      return answer(T.muted, true);
    }
    if (data === 'left' && p.step === 'invite') return answer(T.countPlain(p.invited, d.need), true);
    if (data === 'post' && p.step !== 'subscribe') { await answer(); return givePost(p); }
    if (data === 'check') {
      let missing: string[];
      try { missing = await missingChannels(id); } catch (e) {
        console.error('getChatMember failed', e);
        return answer(T.checkFailed, true);
      }
      if (missing.length) {
        await answer(T.notYet(missing.join(', ')), true);
        if (msgId) await showChannels(missing); // only the missing ones stay
        return;
      }
      if (p.step !== 'subscribe') { // the list from the menu, or a call back
        await answer(p.joined_at ? T.allSet : undefined); await remove();
        if (p.joined_at) return;
        return p.step === 'done' ? giveLink(p, id) : sendInvite(p);
      }
      const r = await d.rpc('webinar_subscribed', { p_id: id, p_need: d.need });
      await answer(); await remove();
      if (r.friend) await tellFriend(r.friend, r.friend_done);
      return r.me.step === 'done' ? giveLink(r.me, id, true) : givePost(r.me);
    }
    // Pressed on an old message: show where the person stands now.
    await answer();
    if (p.step === 'done') return giveLink(p, id);
    if (p.step === 'invite') return sendInvite(p);
    return sendStep1(id);
  }

  // Somebody has left a channel: ask them back. Nobody is thrown out of the marathon channel for it.
  async function onChatMember(m: any) {
    const name = '@' + String(m.chat?.username ?? '').toLowerCase();
    if (m.new_chat_member?.status !== 'left' || !d.channels.some((c) => c.toLowerCase() === name)) return;
    const id: number = m.new_chat_member.user.id;
    const p: Person | null = await d.rpc('webinar_person', { p_id: id });
    if (!p || p.step === 'subscribe') return;
    const callBack = async () => {
      await sleep(5000); // several channels are left at once with a folder: one message for all of them
      if (!await d.rpc('webinar_call_back', { p_id: id })) return;
      const missing = await missingChannels(id);
      if (!missing.length) return;
      try { await send(id, T.leftUs(missing.join(', ')), keyboard(channelRows(missing))); } catch (e) {
        if (!isGone(e)) throw e;
        await d.rpc('webinar_set', { p_id: id, p_patch: { blocked: true } });
      }
    };
    d.later(callBack().catch((e) => console.error('call back failed', e)));
  }

  async function onJoinRequest(req: any) {
    if (req.chat?.id !== d.groupId) return;
    const id: number = req.from.id;
    const dm: number = req.user_chat_id ?? id;
    const p: Person | null = await d.rpc('webinar_person', { p_id: id });
    const decline = (text: string) =>
      d.tg('declineChatJoinRequest', { chat_id: d.groupId, user_id: id })
        .then(() => d.tg('sendMessage', { chat_id: dm, text }).catch(() => {}));

    if (p?.step !== 'done') return decline(T.declinedNotReady);
    let now;
    try { now = await recheck(p); } catch (e) {
      if (e instanceof TgError && e.code === 429) throw e; // Telegram is busy: it will bring the request again
      // Cannot check right now: leave the request pending, an admin can approve it by hand.
      console.error('getChatMember failed on join request', e);
      return;
    }
    if (now.missing.length) return decline(T.declinedUnsubscribed(now.missing.join(', ')));
    if (now.left) {
      await d.tg('declineChatJoinRequest', { chat_id: d.groupId, user_id: id });
      return tellLeft(now.left, now.p);
    }
    await d.tg('approveChatJoinRequest', { chat_id: d.groupId, user_id: id });
    await d.rpc('webinar_set', { p_id: id, p_patch: { joined_at: new Date(clock()).toISOString() } });
  }

  async function exportCsv(chatId: number) {
    const rows: any[] = [];
    for (let after = 0; ;) {
      const part = await d.rpc('webinar_export', { p_after: after, p_limit: 5000 });
      rows.push(...part);
      if (part.length < 5000) break;
      after = part.at(-1).telegram_id;
    }
    const head = ['telegram_id', 'username', 'holat', 'taklif_qilgan', 'kim_taklif_qilgan', 'boshlagan', 'obuna_bolgan', 'havola_olgan', 'kanalga_kirgan', 'botni_toxtatgan'];
    const state = { subscribe: 'obuna kutilmoqda', invite: 'do‘st taklif qilmoqda', done: 'tayyor' } as Record<string, string>;
    const lines = rows.map((r) => [
      r.telegram_id, r.telegram_username ? '@' + r.telegram_username : '', state[r.step], r.invited, r.invited_by,
      r.created_at, r.subscribed_at, r.completed_at, r.joined_at, r.blocked ? 'ha' : '',
    ].map(csvCell).join(','));
    const n = (f: (r: any) => unknown) => rows.filter(f).length;
    // BOM so Excel opens the Uzbek letters correctly
    await d.sendFile(chatId, 'marafon.csv', '\uFEFF' + [head.join(','), ...lines].join('\n'),
      `Jami: ${rows.length} · obuna: ${n((r) => r.subscribed_at)} · havola olgan: ${n((r) => r.step === 'done')} · yopiq kanalda: ${n((r) => r.joined_at)}`);
  }

  // Background sending. Stays below Telegram's ~30 messages a second, so people who are talking to the
  // bot at the same moment still get answers. Works for `budget` ms; the next tick continues.
  async function tick(budget = 40_000, perSecond = 15) {
    const until = clock() + budget;
    let pausedUntil = 0;
    async function run<J extends { telegram_id: number }>(jobs: J[], one: (j: J) => Promise<unknown>) {
      const tail = new Map<number, Promise<unknown>>(); // one person's messages keep their order
      return Promise.all(jobs.map(async (j, i) => {
        await sleep(i * 1000 / perSecond);
        const before = tail.get(j.telegram_id);
        const work = (async () => {
          await before;
          for (let attempt = 1; ; attempt++) {
            while (clock() < pausedUntil) await sleep(pausedUntil - clock());
            try { await one(j); return { ...j, status: 'sent', blocked: false }; } catch (e) {
              if (e instanceof TgError && e.code === 429 && attempt < 4) {
                pausedUntil = Math.max(pausedUntil, clock() + e.retryAfter * 1000);
                continue;
              }
              if (!isGone(e)) console.error('background message failed', e);
              // still told to wait: back to the queue, not lost
              const later = e instanceof TgError && e.code === 429;
              return { ...j, status: later ? 'pending' : 'failed', blocked: isGone(e) };
            }
          }
        })();
        tail.set(j.telegram_id, work);
        return work;
      }));
    }

    while (clock() < until) {
      const jobs = await d.rpc('webinar_note_claim', { p_limit: 30 });
      if (!jobs.length) break;
      const results = await run(jobs as { telegram_id: number; broadcast_id: number; file_id: string }[],
        (j) => d.tgOnce('sendVideoNote', { chat_id: j.telegram_id, video_note: j.file_id }));
      await d.rpc('webinar_note_result', { p_results: results });
    }
    for (const f of await d.rpc('webinar_note_finished')) {
      await send(f.created_by, T.noteDone(f.sent, f.failed), keyboard([[{ text: 'Yangilarga yuborilmasin', callback_data: `bx:${f.id}` }]]))
        .catch((e: unknown) => console.error('report failed', e));
    }
    while (clock() < until) {
      const people: Person[] = await d.rpc('webinar_reminder_claim', { p_limit: 30 });
      if (!people.length) break;
      const results = await run(people, (p) => p.step === 'invite'
        ? sendWithPost(p, T.remind(counter(p), p.invited, d.need), [muteRow], sendOnce)
        : remindStep1(p.telegram_id));
      for (const r of results) if (r.blocked) await d.rpc('webinar_set', { p_id: r.telegram_id, p_patch: { blocked: true } });
    }
  }

  // Only the channels that are left. If Telegram cannot tell, all of them; if it asks to wait, tick() repeats it later.
  async function remindStep1(id: number) {
    const missing = await missingChannels(id, d.tgOnce).catch((e: unknown) => {
      if (e instanceof TgError && e.code === 429) throw e;
      console.error('reminder without a check', e);
      return d.channels;
    });
    const text = !missing.length ? T.onlyCheck : missing.length < d.channels.length ? T.fewLeft(missing.length) : T.step1(missing.length);
    return sendOnce(id, text, keyboard([...channelRows(missing), muteRow]));
  }

  async function handle(update: any) {
    try {
      if (update.message) return await onMessage(update.message);
      if (update.callback_query) return await onCallback(update.callback_query);
      if (update.inline_query) return await onInlineQuery(update.inline_query);
      if (update.chat_join_request) return await onJoinRequest(update.chat_join_request);
      if (update.chat_member) return await onChatMember(update.chat_member);
    } catch (e) {
      const id = update.message?.from?.id ?? update.callback_query?.from?.id;
      if (!id || !isGone(e)) throw e;
      await d.rpc('webinar_set', { p_id: id, p_patch: { blocked: true } }); // stopped the bot meanwhile
    }
  }
  return {
    handle, tick, share,
    // for the service request of index.ts: `look` changes nothing
    look: async (also?: string) => {
      const [me, hook, s] = await Promise.all([d.tg('getMe', {}), d.tg('getWebhookInfo', {}), d.rpc('webinar_get_settings')]);
      return [await profileNow(), await checkRights(also ? [also] : []), `inline: ${!!me.supports_inline_queries}`,
        `updates: ${hook.allowed_updates ?? 'default'}`, `waiting: ${hook.pending_update_count}`,
        `last error: ${hook.last_error_message ?? '—'}`, `post: ${s.post ? 'from an organiser' : 'built-in'}`, `post photo: ${!!s.post_photo}`,
        `share: ${await share(d.admins[0]).then((id) => id ? 'ok' : 'organiser not subscribed', (e) => String(e?.message ?? e))}`].join('\n');
    },
    words: async () => {
      for (const [, run] of wordSteps(d.admins)) await run();
      return 'ok';
    },
    // Puts the built-in picture into the organiser's post in place of its first one; everything else stays as it is.
    // The first organiser gets the result, and if Telegram refuses it, the old post stays.
    photo: async () => {
      const id = d.admins[0];
      const [s, me] = await Promise.all([d.rpc('webinar_get_settings'), d.rpc('webinar_person', { p_id: id })]);
      if (!me) return 'the organiser has not started the bot';
      const post = structuredClone(s.post);
      const old = post?.rich?.blocks.find((b: any) => b.type === 'photo') ?? null;
      if (!old && post?.media?.type !== 'photo') return 'no picture in the post';
      const file = await d.sendPicture('post', id, '', keyboard([]));
      if (!file) return 'no file_id';
      if (old) old.photo.media = file; else post.media.id = file;
      await usePost(me, post);
      return 'ok';
    },
    dress: async () => {
      const report = await applyProfile(d.admins);
      const s = await d.rpc('webinar_get_settings');
      if (!s.post && !s.post_photo && d.admins[0]) await showPost(d.admins[0], (await d.rpc('webinar_person', { p_id: d.admins[0] }))?.telegram_username ?? null);
      return report;
    },
  };
}
