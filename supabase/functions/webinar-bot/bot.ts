// Dialogue logic of the webinar bot. No I/O of its own: Telegram calls and the database (functions
// webinar_* from supabase/migrations) come in as `deps`; index.ts wires the real ones.
//
// Flow: /start → subscribe to every required channel → "Tekshirish" → a post with a personal link →
// `need` friends come by that link and subscribe too → a join-request link to the private channel or group (WEBINAR_GROUP_ID).
// The group admits people only through join requests, and the bot approves a request only from an
// account that got this far and is still subscribed, so a forwarded group link lets nobody else in.
//
// tick(), once a minute: round videos for everybody and a reminder every 24 hours for the unfinished.

export interface Person {
  telegram_id: number;
  step: 'subscribe' | 'invite' | 'done';
  ref_code: string;
  invited: number; // friends who came by the personal link and subscribed
  invite_link: string | null;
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
  shareUrl: string; // the page behind «Do‘stlarga yuborish» (public/ulashish)
  username: string; // of the bot, without @
  groupId: number;
  channels: string[]; // '@name'
  need: number; // friends to invite
  admins: number[];
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const T = {
  welcome: (channels: number, need: number) =>
    '<b>Assalomu alaykum!</b>\n<b>Biggest Admission Marathon</b>’da qatnashish uchun:\n\n' +
    `1. Quyidagi ${channels} ta kanalga obuna bo‘ling\n2. «Tekshirish» tugmasini bosing\n` +
    `3. ${need} nafar do‘stingizni taklif qiling\n4. Yopiq marafon kanaliga havola oling`,
  subscribe: '<b>Quyidagi kanallarga obuna bo‘ling</b>\nSo‘ng «Tekshirish» tugmasini bosing.',
  notYet: (list: string) => `Hali obuna bo‘lmagansiz: ${list}`,
  checkFailed: 'Hozir tekshirib bo‘lmadi. Birozdan so‘ng qayta urinib ko‘ring.',
  count: (n: number, need: number) =>
    `${'🟠'.repeat(Math.min(n, need))}${'⚪️'.repeat(Math.max(need - n, 0))}  <b>${n} / ${need}</b>\nHavola olishga yana <b>${need - n} kishi</b> qoldi.`,
  countPlain: (n: number, need: number) => `Taklif qilindi: ${n} / ${need}. Havola olishga yana ${need - n} kishi qoldi.`,
  invite: (count: string, need: number) =>
    `✅ <b>Obuna tasdiqlandi!</b>\n\nEndi ${need} nafar do‘stingizni taklif qiling.\n\n` +
    '«Do‘stlarga yuborish» tugmasini bosing va do‘stlaringizni tanlang. ' +
    'Yoki quyidagi postni o‘zingiz ulashing.\n\n' +
    `${count}\n\nDo‘stingiz sizning havolangiz orqali kirib, barcha kanallarga obuna bo‘lsa, hisobga olinadi.`,
  friendCame: (count: string) => `Do‘stingiz qo‘shildi! 🎉\n\n${count}`,
  // a placeholder until the organisers send theirs with /post
  post: 'Biggest Admission Marathon!\n\nUniversitetga topshirish bo‘yicha yopiq marafon. Men qatnashaman, siz ham qo‘shiling.\n\n' +
    '1. Botga kiring\n2. Kanallarga obuna bo‘ling\n3. Do‘stlaringizni taklif qiling\n4. Yopiq kanalga havola oling',
  done: (enough: boolean) =>
    `✅ <b>${enough ? 'Hammasi tayyor!' : 'Siz ro‘yxatdasiz!'}</b>\n\n` +
    'Tugmani bosib, yopiq kanalga so‘rov yuboring — bot uni o‘zi tasdiqlaydi.\n\n' +
    'Havola faqat siz uchun: boshqa odam u orqali kira olmaydi.',
  linkLater: '✅ <b>Hammasi tayyor!</b>\n\nHozircha havola berib bo‘lmadi. Birozdan so‘ng /start yuboring — havolani shu yerda olasiz.',
  joinButton: 'Marafon kanaliga qo‘shilish',
  checkButton: 'Tekshirish',
  shareButton: 'Do‘stlarga yuborish',
  shareTitle: 'Postni yuborish',
  shareStart: 'Avval botga kiring',
  leftButton: 'Nechta qoldi?',
  postButton: 'Marafonga qo‘shilish',
  muteButton: 'Boshqa eslatmang',
  muted: 'Endi eslatma yubormaymiz. Davom etish uchun: /start',
  remindSubscribe: 'Biggest Admission Marathon’da qatnashishga oz qoldi. Kanallarga obuna bo‘ling va «Tekshirish» tugmasini bosing.',
  remindInvite: (count: string) => `Marafon kanaliga havola olishga oz qoldi!\n\n${count}\n\nPostni do‘stlaringizga yuboring.`,
  declinedNotReady: 'Marafon kanaliga kirish uchun avval botdagi shartlarni bajaring: /start',
  declinedUnsubscribed: (list: string) =>
    `Marafon kanaliga kirish uchun ${list} kanaliga obuna bo‘lishingiz kerak. Obuna bo‘ling va havolani yana bosing.`,
  stale: 'Bu tugma eskirgan.',
  // organisers
  noteAsk: (n: number) => `Bu video hozir <b>${n} kishiga</b>, keyin esa har bir yangi kelganga yuboriladi. Yuboraymi?`,
  noteStarted: (n: number) => `Yuborish boshlandi: ${n} kishi. Tugagach xabar beraman.`,
  noteDone: (sent: number, failed: number) => `✅ Video yuborildi: ${sent} kishi. Yetib bormadi: ${failed}.`,
  noteCancelled: 'Bekor qilindi.',
  noteRetired: 'Bu video endi yangi kelganlarga yuborilmaydi.',
  postSaved: '✅ Post saqlandi. Odamlar uni shunday ko‘radi:',
  postNow: 'Hozirgi post. O‘zgartirish: rasm yuboring va izohini <code>/post matn</code> deb boshlang.',
  postLong: (n: number) => `Matn juda uzun: ${n} belgi. 800 belgigacha bo‘lsin.`,
  reminders: (on: boolean) => `Eslatmalar: <b>${on ? 'yoqilgan' : 'o‘chirilgan'}</b>.\nYoqish: /eslatma_on\nO‘chirish: /eslatma_off`,
};

// What people see before they press Start and on the bot's profile page. Applied by an organiser with /bezak
// or by the service request {"do":"dress"} (index.ts). The name is left to @BotFather.
export const PROFILE = {
  description:
    'Biggest Admission Marathon — universitetga topshirish bo‘yicha yopiq marafon.\n\n' +
    'Kanallarimizga obuna bo‘ling, do‘stlaringizni taklif qiling va yopiq marafon kanaliga havola oling.\n\n' +
    'Boshlash uchun pastdagi tugmani bosing.',
  short: 'Biggest Admission Marathon: obuna bo‘ling, do‘stlarni taklif qiling va yopiq kanalga havola oling.',
  commands: [{ command: 'start', description: 'Marafon kanaliga havola olish' }],
  adminCommands: [
    { command: 'export', description: 'Ro‘yxatni yuklab olish (CSV)' },
    { command: 'post', description: 'Do‘stlarga yuboriladigan post' },
    { command: 'tekshir', description: 'Bot kanallarda adminmi — tekshirish' },
    { command: 'eslatma', description: 'Kunlik eslatmalarni yoqish yoki o‘chirish' },
  ],
};

export function normalizeChannel(s: string): string {
  const t = s.trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').replace(/\/.*$/, '');
  return '@' + t;
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// The person stopped the bot or deleted the account: writing again is pointless.
const isGone = (e: unknown) => e instanceof TgError && (e.code === 403 || (e.code === 400 && /chat not found|user is deactivated/i.test(e.message)));

export function createBot(d: Deps) {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const clock = d.clock ?? (() => Date.now());
  const sendBy = (tg: Tg) => (chat_id: number, text: string, reply_markup?: unknown) =>
    tg('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(reply_markup ? { reply_markup } : {}) });
  const send = sendBy(d.tg);
  const sendOnce = sendBy(d.tgOnce);
  const isAdmin = (id: number) => d.admins.includes(id);
  const refLink = (p: Person) => `https://t.me/${d.username}?start=${p.ref_code}`;
  const counter = (p: Person) => T.count(p.invited, d.need);

  const subscribeRows = () => [
    ...d.channels.map((c) => [{ text: c, url: `https://t.me/${c.slice(1)}` }]),
    [{ text: T.checkButton, callback_data: 'check', style: 'success' }],
  ];
  // A t.me/share link carries only text. The page opens Telegram's own window for choosing chats with
  // the whole post, picture and button included: see share().
  const inviteRows = () => [
    [{ text: T.shareButton, web_app: { url: d.shareUrl }, style: 'primary' }],
    [{ text: T.leftButton, callback_data: 'left' }],
  ];
  const keyboard = (inline_keyboard: unknown[][]) => ({ inline_keyboard });
  const muteRow = [{ text: T.muteButton, callback_data: 'mute' }];

  // Channels the user is NOT subscribed to. Throws if Telegram refuses to answer (bot not admin, typo).
  async function missingChannels(userId: number): Promise<string[]> {
    const ok = await Promise.all(d.channels.map(async (chat_id) => {
      const m = await d.tg('getChatMember', { chat_id, user_id: userId });
      return ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member);
    }));
    return d.channels.filter((_, i) => !ok[i]);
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
    return send(chatId, T.done(enough), keyboard([[{ text: T.joinButton, url: link, style: 'primary' }]]));
  }

  // The picture is decoration: if it cannot be sent, the text alone must still arrive.
  // Gives the file_id of a built-in picture.
  async function withPicture(which: 'cover' | 'post', chatId: number, text: string, markup: unknown, photo?: string | null): Promise<string | undefined> {
    try {
      if (photo) await d.tg('sendPhoto', { chat_id: chatId, photo, caption: text, parse_mode: 'HTML', reply_markup: markup });
      else return await d.sendPicture(which, chatId, text, markup);
    } catch (e) {
      if (isGone(e)) throw e;
      console.error('picture not sent', e);
      await send(chatId, text, markup);
    }
  }
  const welcome = (chatId: number) => withPicture('cover', chatId, T.welcome(d.channels.length, d.need), keyboard(subscribeRows()));

  // The post to forward. The link is in the text as well: a copied text keeps it, a button does not.
  async function postFor(p: Person) {
    const s = await d.rpc('webinar_get_settings');
    const link = refLink(p);
    return { s, text: `${esc(s?.post_text || T.post)}\n\n${link}`, markup: keyboard([[{ text: T.postButton, url: link }]]) };
  }
  async function sendPost(p: Person, chatId: number) {
    const { s, text, markup } = await postFor(p);
    return { s, builtIn: await withPicture('post', chatId, text, markup, s?.post_photo) };
  }
  // Shows an organiser the post. Inline mode can send only a picture Telegram already has, so the
  // built-in one is saved as the post's picture here. Not in sendPost: it could undo a /post made meanwhile.
  async function showPost(id: number, username: string | null) {
    const { s, builtIn } = await sendPost(await d.rpc('webinar_start', { p_id: id, p_username: username, p_code: null }), id);
    if (builtIn) await d.rpc('webinar_set_post', { p_text: s?.post_text ?? null, p_photo: builtIn });
  }
  async function postResult(p: Person) {
    const { s, text, markup } = await postFor(p);
    return s?.post_photo
      ? { type: 'photo', id: 'post', photo_file_id: s.post_photo, title: T.shareTitle, caption: text, parse_mode: 'HTML', reply_markup: markup }
      : { type: 'article', id: 'post', title: T.shareTitle, input_message_content: { message_text: text, parse_mode: 'HTML' }, reply_markup: markup };
  }
  // «Do‘stlarga yuborish»: a post ready to send, for the window that the page opens. Null: not subscribed yet.
  async function share(userId: number): Promise<string | null> {
    const p: Person | null = await d.rpc('webinar_person', { p_id: userId });
    if (!p || p.step === 'subscribe') return null;
    const ready = await d.tg('savePreparedInlineMessage', {
      user_id: userId, result: await postResult(p), allow_user_chats: true, allow_group_chats: true, allow_channel_chats: true,
    });
    return ready.id;
  }
  // The same in old versions of Telegram, or when somebody types the bot's name in a chat.
  async function onInlineQuery(q: any) {
    const p: Person | null = await d.rpc('webinar_person', { p_id: q.from.id });
    const answer = (results: unknown[], extra = {}) =>
      d.tg('answerInlineQuery', { inline_query_id: q.id, results, is_personal: true, cache_time: 5, ...extra });
    if (!p || p.step === 'subscribe') return answer([], { button: { text: T.shareStart, start_parameter: 'post' } });
    return answer([await postResult(p)]);
  }
  async function sendInvite(p: Person, chatId: number) {
    await send(chatId, T.invite(counter(p), d.need), keyboard(inviteRows()));
    return sendPost(p, chatId);
  }

  async function tellFriend(friend: Person, done: boolean) {
    try {
      if (done) await sendLink(friend, friend.telegram_id, true);
      else if (friend.step === 'invite') await send(friend.telegram_id, T.friendCame(counter(friend)), keyboard(inviteRows()));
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

  // Applies PROFILE and the photo, step by step, and reports each result with the previous text.
  async function applyProfile(organisers: number[]) {
    const old = await profileNow();
    const steps: [string, () => Promise<unknown>][] = [
      ['Tavsif', () => d.tg('setMyDescription', { description: PROFILE.description })],
      ['Qisqa tavsif', () => d.tg('setMyShortDescription', { short_description: PROFILE.short })],
      ['Buyruqlar', () => d.tg('setMyCommands', { commands: PROFILE.commands })],
      ...organisers.map((id): [string, () => Promise<unknown>] => ['Tashkilotchi buyruqlari', () => d.tg('setMyCommands', {
        commands: [...PROFILE.commands, ...PROFILE.adminCommands], scope: { type: 'chat', chat_id: id },
      })]),
      ['Rasm', () => d.setAvatar()],
      ['Do‘stlarga yuborish tugmasi', () => d.enableSharing()],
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
  async function checkRights() {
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
      ...d.channels.map((c) => line(c, c)), line(d.groupId, 'Yopiq kanal', 'can_invite_users')]);
    return lines.join('\n');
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
    if (/^\/post(\s|$)/.test(text)) {
      const body = text.slice(5).trim();
      if (body.length > 800) { await send(id, T.postLong(body.length)); return true; }
      if (body) await d.rpc('webinar_set_post', { p_text: body, p_photo: msg.photo?.at(-1)?.file_id ?? null });
      await send(id, body ? T.postSaved : T.postNow);
      await showPost(id, msg.from.username ?? null);
      return true;
    }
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
    if (p.step === 'done') return sendLink(p, id);
    if (p.step === 'invite') return sendInvite(p, id);
    // The picture greets once per /start; any other text only repeats what is left to do.
    return start || p.is_new ? welcome(id) : send(id, T.subscribe, keyboard(subscribeRows()));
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
    if (data === 'mute') {
      await d.rpc('webinar_set', { p_id: id, p_patch: { reminders_off: true } });
      return answer(T.muted, true);
    }
    if (data === 'left' && p.step === 'invite') return answer(T.countPlain(p.invited, d.need), true);
    if (data === 'check' && p.step === 'subscribe') {
      let missing: string[];
      try { missing = await missingChannels(id); } catch (e) {
        console.error('getChatMember failed', e);
        return answer(T.checkFailed, true);
      }
      if (missing.length) return answer(T.notYet(missing.join(', ')), true);
      const r = await d.rpc('webinar_subscribed', { p_id: id, p_need: d.need });
      await answer(); await settle();
      if (r.friend) await tellFriend(r.friend, r.friend_done);
      return r.me.step === 'done' ? sendLink(r.me, id, true) : sendInvite(r.me, id);
    }
    // Pressed on an old message: show where the person stands now.
    await answer();
    if (p.step === 'done') return sendLink(p, id);
    if (p.step === 'invite') return sendInvite(p, id);
    return send(id, T.subscribe, keyboard(subscribeRows()));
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
    let missing: string[];
    try { missing = await missingChannels(id); } catch (e) {
      if (e instanceof TgError && e.code === 429) throw e; // Telegram is busy: it will bring the request again
      // Cannot check right now: leave the request pending, an admin can approve it by hand.
      console.error('getChatMember failed on join request', e);
      return;
    }
    if (missing.length) return decline(T.declinedUnsubscribed(missing.join(', ')));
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
        ? sendOnce(p.telegram_id, T.remindInvite(counter(p)), keyboard([...inviteRows(), muteRow]))
        : sendOnce(p.telegram_id, T.remindSubscribe, keyboard([...subscribeRows(), muteRow])));
      for (const r of results) if (r.blocked) await d.rpc('webinar_set', { p_id: r.telegram_id, p_patch: { blocked: true } });
    }
  }

  async function handle(update: any) {
    try {
      if (update.message) return await onMessage(update.message);
      if (update.callback_query) return await onCallback(update.callback_query);
      if (update.inline_query) return await onInlineQuery(update.inline_query);
      if (update.chat_join_request) return await onJoinRequest(update.chat_join_request);
    } catch (e) {
      const id = update.message?.from?.id ?? update.callback_query?.from?.id;
      if (!id || !isGone(e)) throw e;
      await d.rpc('webinar_set', { p_id: id, p_patch: { blocked: true } }); // stopped the bot meanwhile
    }
  }
  return {
    handle, tick, share,
    // for the service request of index.ts: `look` changes nothing
    look: async () => {
      const [me, hook, s] = await Promise.all([d.tg('getMe', {}), d.tg('getWebhookInfo', {}), d.rpc('webinar_get_settings')]);
      return [await profileNow(), await checkRights(), `inline: ${!!me.supports_inline_queries}`,
        `updates: ${hook.allowed_updates ?? 'default'}`, `waiting: ${hook.pending_update_count}`,
        `last error: ${hook.last_error_message ?? '—'}`, `post photo: ${!!s.post_photo}`,
        `share: ${await share(d.admins[0]).then((id) => id ? 'ok' : 'organiser not subscribed', (e) => String(e?.message ?? e))}`].join('\n');
    },
    dress: async () => {
      const report = await applyProfile(d.admins);
      const s = await d.rpc('webinar_get_settings');
      if (!s.post_photo && d.admins[0]) await showPost(d.admins[0], (await d.rpc('webinar_person', { p_id: d.admins[0] }))?.telegram_username ?? null);
      return report;
    },
  };
}
