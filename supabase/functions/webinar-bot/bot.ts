// Dialogue logic of the webinar bot. No I/O of its own: Telegram calls and the database come in
// as `deps`, so the same code runs in the edge function (index.ts) and in the tests (bot.test.ts).
//
// Flow: /start → subscribe to the required channels → "Tekshirish" → a join-request link to the private group. The group admits people only through join requests,
// and the bot approves a request only from a Telegram account that passed the check here and is still subscribed,
// so a forwarded link lets nobody else in.

// The bot used to ask name, grade and region first; such unfinished rows are treated as 'subscribe'.
export type Step = 'name' | 'grade' | 'region' | 'subscribe' | 'done';
export interface Registration {
  telegram_id: number;
  telegram_username?: string | null;
  step: Step;
  invite_link?: string | null;
  created_at?: string;
  completed_at?: string | null;
  joined_at?: string | null;
}
export interface Db {
  get(id: number): Promise<Registration | null>;
  save(row: Partial<Registration> & { telegram_id: number }): Promise<void>;
  all(): Promise<Registration[]>;
}
export type Tg = (method: string, body: Record<string, unknown>) => Promise<any>;
export interface Deps {
  tg: Tg;
  sendFile(chatId: number, filename: string, content: string, caption?: string): Promise<void>;
  sendCover(chatId: number, caption: string, reply_markup: unknown): Promise<void>; // the welcome picture
  setAvatar(): Promise<void>;
  db: Db;
  groupId: number;
  channels: string[]; // '@name'
  admins: number[];
  now?: () => Date;
}

const T = {
  welcome:
    '<b>Assalomu alaykum!</b>\nUSEF yopiq vebinariga qo‘shilish uchun:\n\n' +
    '1. Quyidagi kanallarga obuna bo‘ling\n2. «Tekshirish» tugmasini bosing\n3. Guruhga shaxsiy havola oling',
  subscribe: '<b>Quyidagi kanallarga obuna bo‘ling</b>\nSo‘ng «Tekshirish» tugmasini bosing.',
  notYet: (list: string) => `Hali obuna bo‘lmagansiz: ${list}`,
  checkFailed: 'Hozir tekshirib bo‘lmadi. Birozdan so‘ng qayta urinib ko‘ring.',
  done:
    '✅ <b>Obuna tasdiqlandi!</b>\n\n' +
    'Tugmani bosib, guruhga so‘rov yuboring — bot uni o‘zi tasdiqlaydi.\n\n' +
    'Havola faqat siz uchun: boshqa odam u orqali kira olmaydi.',
  linkLater:
    '✅ <b>Obuna tasdiqlandi!</b>\n\nGuruh havolasi hali tayyor emas. Birozdan so‘ng /start yuboring — havolani shu yerda olasiz.',
  joinButton: 'Guruhga qo‘shilish',
  checkButton: 'Tekshirish',
  declinedNotRegistered: 'Guruhga kirish uchun avval botda obunani tasdiqlang: /start',
  declinedUnsubscribed: (list: string) =>
    `Guruhga kirish uchun ${list} kanaliga obuna bo‘lishingiz kerak. Obuna bo‘ling va havolani yana bosing.`,
  stale: 'Bu tugma eskirgan.',
};

// What people see before they press Start and on the bot's profile page. The same bot signs people in
// on usefscience.org, so the name stays general. Applied by an organiser with /bezak.
export const PROFILE = {
  name: 'USEF',
  description:
    'USEF yopiq vebinariga kirish boti.\n\n' +
    'Kanallarimizga obuna bo‘ling va vebinar guruhiga shaxsiy havola oling.\n\n' +
    'Boshlash uchun pastdagi tugmani bosing.',
  short: 'USEF yopiq vebinari: kanallarga obuna bo‘ling va guruhga shaxsiy havola oling.',
  commands: [{ command: 'start', description: 'Vebinar guruhiga havola olish' }],
  adminCommands: [{ command: 'export', description: 'Ro‘yxatni yuklab olish (CSV)' }],
};

const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function normalizeChannel(s: string): string {
  const t = s.trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '').replace(/\/.*$/, '');
  return '@' + t;
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function createBot(d: Deps) {
  const now = d.now ?? (() => new Date());
  const send = (chat_id: number, text: string, reply_markup?: unknown) =>
    d.tg('sendMessage', { chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(reply_markup ? { reply_markup } : {}) });

  const subscribeKeyboard = () => ({
    inline_keyboard: [
      ...d.channels.map((c) => [{ text: c, url: `https://t.me/${c.slice(1)}` }]),
      [{ text: T.checkButton, callback_data: 'check', style: 'success' }],
    ],
  });
  const linkKeyboard = (url: string) => ({ inline_keyboard: [[{ text: T.joinButton, url, style: 'primary' }]] });

  // Channels the user is NOT subscribed to. Throws if Telegram refuses to answer (bot not admin, typo).
  async function missingChannels(userId: number): Promise<string[]> {
    const missing: string[] = [];
    for (const chat_id of d.channels) {
      const m = await d.tg('getChatMember', { chat_id, user_id: userId });
      const ok = ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member);
      if (!ok) missing.push(chat_id);
    }
    return missing;
  }

  async function sendLink(row: Registration, chatId: number) {
    let link = row.invite_link;
    if (!link) {
      try {
        const res = await d.tg('createChatInviteLink', {
          chat_id: d.groupId, creates_join_request: true, name: `tg ${row.telegram_id}`.slice(0, 32),
        });
        link = res.invite_link as string;
      } catch (e) {
        // Group not set yet, or the bot lost its admin rights there: say so instead of going silent.
        console.error('createChatInviteLink failed', e);
        return send(chatId, T.linkLater);
      }
      await d.db.save({ telegram_id: row.telegram_id, invite_link: link });
    }
    return send(chatId, T.done, linkKeyboard(link));
  }

  // The picture is decoration: if it cannot be sent, the text alone must still arrive.
  async function welcome(chatId: number) {
    try { await d.sendCover(chatId, T.welcome, subscribeKeyboard()); } catch (e) {
      console.error('sendCover failed', e);
      await send(chatId, T.welcome, subscribeKeyboard());
    }
  }

  // Applies PROFILE and the photo, step by step, and reports each result with the previous text.
  async function applyProfile(chatId: number) {
    const before = async (method: string, key: string) => {
      try { return String((await d.tg(method, {}))?.[key] ?? ''); } catch { return ''; }
    };
    const old = {
      name: await before('getMyName', 'name'),
      description: await before('getMyDescription', 'description'),
      short: await before('getMyShortDescription', 'short_description'),
    };
    const steps: [string, () => Promise<unknown>][] = [
      ['Nomi', () => d.tg('setMyName', { name: PROFILE.name })],
      ['Tavsif', () => d.tg('setMyDescription', { description: PROFILE.description })],
      ['Qisqa tavsif', () => d.tg('setMyShortDescription', { short_description: PROFILE.short })],
      ['Buyruqlar', () => d.tg('setMyCommands', { commands: PROFILE.commands })],
      ['Tashkilotchi buyruqlari', () => d.tg('setMyCommands', {
        commands: [...PROFILE.commands, ...PROFILE.adminCommands], scope: { type: 'chat', chat_id: chatId },
      })],
      ['Rasm', () => d.setAvatar()],
    ];
    const lines: string[] = [];
    for (const [label, run] of steps) {
      try { await run(); lines.push(`✅ ${label}`); } catch (e) {
        lines.push(`❌ ${label}: ${esc(e instanceof Error ? e.message : String(e))}`);
      }
    }
    return send(chatId, `<b>Bot bezagi</b>\n${lines.join('\n')}\n\n<b>Oldingi matnlar</b>\n` +
      `Nomi: ${esc(old.name) || '—'}\nTavsif: ${esc(old.description) || '—'}\nQisqa tavsif: ${esc(old.short) || '—'}`);
  }

  async function onMessage(msg: any) {
    if (!msg.from || typeof msg.text !== 'string') return;
    // Setup helper: tells the chat id (for WEBINAR_GROUP_ID) and your own id (for WEBINAR_ADMINS).
    if (/^\/id(@\w+)?$/.test(msg.text.trim())) {
      return d.tg('sendMessage', { chat_id: msg.chat.id, text: `chat id: ${msg.chat.id}\nsizning id: ${msg.from.id}` });
    }
    if (msg.chat?.type !== 'private') return;
    const id: number = msg.from.id;
    const text: string = msg.text.trim();
    const row = await d.db.get(id);

    if (text === '/export' || text.startsWith('/export@')) {
      if (d.admins.includes(id)) return exportCsv(id);
    }
    if (text === '/bezak' && d.admins.includes(id)) return applyProfile(id);
    if (row?.step === 'done') return sendLink(row, id);
    await d.db.save({ telegram_id: id, telegram_username: msg.from.username ?? null, step: 'subscribe' });
    // The picture greets once per /start; any other text only repeats what is left to do.
    if (!row || /^\/start(\s|$)/.test(text)) return welcome(id);
    return send(id, T.subscribe, subscribeKeyboard());
  }

  async function onCallback(cb: any) {
    const id: number = cb.from.id;
    const data: string = cb.data ?? '';
    const chatId: number = cb.message?.chat?.id ?? id;
    const msgId: number | undefined = cb.message?.message_id;
    const row = await d.db.get(id);
    const answer = (text?: string, show_alert = false) =>
      d.tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text, show_alert } : {}) });
    // Take the buttons away once they did their job. Works for the picture and for plain text.
    const settle = () => msgId
      ? d.tg('editMessageReplyMarkup', { chat_id: chatId, message_id: msgId, reply_markup: { inline_keyboard: [] } }).catch(() => {})
      : Promise.resolve();

    if (data === 'check' && row?.step === 'done') {
      await answer();
      return sendLink(row, chatId);
    }
    if (data === 'check') {
      let missing: string[];
      try { missing = await missingChannels(id); } catch (e) {
        console.error('getChatMember failed', e);
        return answer(T.checkFailed, true);
      }
      if (missing.length) return answer(T.notYet(missing.join(', ')), true);
      const done = { telegram_id: id, telegram_username: cb.from.username ?? null, step: 'done' as const, completed_at: now().toISOString() };
      await d.db.save(done);
      await answer();
      await settle();
      return sendLink({ ...row, ...done }, chatId);
    }
    // Buttons of the old questions (grade, region): show what is needed now.
    await answer(T.stale);
    if (row?.step === 'done') return sendLink(row, chatId);
    return send(chatId, T.subscribe, subscribeKeyboard());
  }

  async function onJoinRequest(req: any) {
    if (req.chat?.id !== d.groupId) return;
    const id: number = req.from.id;
    const dm: number = req.user_chat_id ?? id;
    const row = await d.db.get(id);
    const decline = (text: string) =>
      d.tg('declineChatJoinRequest', { chat_id: d.groupId, user_id: id })
        .then(() => d.tg('sendMessage', { chat_id: dm, text }).catch(() => {}));

    if (row?.step !== 'done') return decline(T.declinedNotRegistered);
    let missing: string[];
    try { missing = await missingChannels(id); } catch (e) {
      // Cannot check right now: leave the request pending, an admin can approve it by hand.
      console.error('getChatMember failed on join request', e);
      return;
    }
    if (missing.length) return decline(T.declinedUnsubscribed(missing.join(', ')));
    await d.tg('approveChatJoinRequest', { chat_id: d.groupId, user_id: id });
    await d.db.save({ telegram_id: id, joined_at: now().toISOString() });
  }

  async function exportCsv(chatId: number) {
    const rows = await d.db.all();
    const head = ['telegram_id', 'username', 'holat', 'obuna_tasdiqlangan', 'guruhga_kirgan'];
    const lines = rows.map((r) => [
      r.telegram_id, r.telegram_username ? '@' + r.telegram_username : '', r.step === 'done' ? 'tayyor' : 'obuna kutilmoqda',
      r.completed_at ?? '', r.joined_at ?? '',
    ].map(csvCell).join(','));
    const done = rows.filter((r) => r.step === 'done').length;
    const joined = rows.filter((r) => r.joined_at).length;
    // BOM so Excel opens the Uzbek letters correctly
    await d.sendFile(chatId, 'vebinar.csv', '\uFEFF' + [head.join(','), ...lines].join('\n'),
      `Jami: ${rows.length} · obunasi tasdiqlangan: ${done} · guruhda: ${joined}`);
  }

  return async function handle(update: any) {
    if (update.message) return onMessage(update.message);
    if (update.callback_query) return onCallback(update.callback_query);
    if (update.chat_join_request) return onJoinRequest(update.chat_join_request);
  };
}
