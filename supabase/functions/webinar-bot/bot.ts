// Dialogue logic of the webinar bot. No I/O of its own: Telegram calls and the database come in
// as `deps`, so the same code runs in the edge function (index.ts) and in the tests (bot.test.ts).
//
// Flow: /start → full name → grade → region → subscribe to the required channels → "Tekshirish"
// → a join-request link to the private group. The group admits people only through join requests,
// and the bot approves a request only from a registered Telegram account that is still subscribed,
// so a forwarded link lets nobody else in.

export type Step = 'name' | 'grade' | 'region' | 'subscribe' | 'done';
export interface Registration {
  telegram_id: number;
  telegram_username?: string | null;
  step: Step;
  full_name?: string | null;
  grade?: number | null;
  region?: string | null;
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
  db: Db;
  groupId: number;
  channels: string[]; // '@name'
  admins: number[];
  now?: () => Date;
}

// Codes match public.profiles.region and src/app/constants.js
export const REGIONS: [string, string][] = [
  ['ts', 'Toshkent shahri'], ['tv', 'Toshkent viloyati'], ['an', 'Andijon'], ['bu', 'Buxoro'],
  ['fa', 'Farg‘ona'], ['ji', 'Jizzax'], ['nm', 'Namangan'], ['nv', 'Navoiy'],
  ['qa', 'Qashqadaryo'], ['qr', 'Qoraqalpog‘iston'], ['sa', 'Samarqand'], ['si', 'Sirdaryo'],
  ['su', 'Surxondaryo'], ['xo', 'Xorazm'],
];
const REGION_NAME = Object.fromEntries(REGIONS);
const GRADES = [7, 8, 9, 10, 11];
const gradeLabel = (g: number) => (g === 0 ? 'Boshqa' : `${g}-sinf`);

const T = {
  welcome:
    'Assalomu alaykum! Bu — USEF yopiq vebinariga ro‘yxatdan o‘tish boti.\n\n' +
    'Uch savolga javob bering, kanalga obuna bo‘ling — va vebinar guruhiga havola olasiz.\n\n' +
    'Ism va familiyangizni yozing (masalan: <i>Aziz Karimov</i>).',
  badName: 'Ism va familiyani to‘liq, faqat harflar bilan yozing. Masalan: <i>Aziz Karimov</i>',
  askName: 'Ism va familiyangizni yozing (masalan: <i>Aziz Karimov</i>).',
  askGrade: 'Nechanchi sinfda o‘qiysiz?',
  askRegion: 'Qaysi hududdansiz?',
  subscribe: (n: number) =>
    `Deyarli tayyor! Vebinar guruhiga kirish uchun ${n > 1 ? 'quyidagi kanallarga' : 'quyidagi kanalga'} obuna bo‘ling, ` +
    'so‘ng «Tekshirish» tugmasini bosing.',
  notYet: (list: string) => `Hali obuna bo‘lmagansiz: ${list}`,
  checkFailed: 'Hozir tekshirib bo‘lmadi. Birozdan so‘ng qayta urinib ko‘ring.',
  done:
    'Tayyor! ✅\n\nTugmani bosib guruhga qo‘shilish so‘rovini yuboring — bot uni avtomatik tasdiqlaydi.\n\n' +
    'Havola faqat siz uchun: boshqa odam u orqali kira olmaydi.\nMa’lumotlarni o‘zgartirish: /qayta',
  linkLater:
    'Ro‘yxatdan o‘tdingiz! ✅\n\nGuruh havolasi hali tayyor emas. Birozdan so‘ng /start yuboring — havolani shu yerda olasiz.',
  joinButton: 'Guruhga qo‘shilish',
  checkButton: '✅ Tekshirish',
  declinedNotRegistered: 'Guruhga kirish uchun avval botda ro‘yxatdan o‘ting va kanalga obuna bo‘ling: /start',
  declinedUnsubscribed: (list: string) =>
    `Guruhga kirish uchun ${list} kanaliga obuna bo‘lishingiz kerak. Obuna bo‘ling va havolani yana bosing.`,
  stale: 'Bu tugma eskirgan.',
};

const NAME_RE = /^[\p{L}‘’'`ʻʼ-]+(?: [\p{L}‘’'`ʻʼ-]+)+$/u;
export function cleanName(text: string): string | null {
  const s = text.replace(/\s+/g, ' ').trim();
  if (s.length < 3 || s.length > 80 || !NAME_RE.test(s)) return null;
  return s;
}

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

  const gradeKeyboard = () => ({
    inline_keyboard: [
      GRADES.map((g) => ({ text: String(g), callback_data: `g:${g}` })),
      [{ text: 'Boshqa', callback_data: 'g:0' }],
    ],
  });
  const regionKeyboard = () => {
    const rows: { text: string; callback_data: string }[][] = [];
    REGIONS.forEach(([code, name], i) => {
      if (i % 2 === 0) rows.push([]);
      rows[rows.length - 1].push({ text: name, callback_data: `r:${code}` });
    });
    return { inline_keyboard: rows };
  };
  const subscribeKeyboard = () => ({
    inline_keyboard: [
      ...d.channels.map((c) => [{ text: c, url: `https://t.me/${c.slice(1)}` }]),
      [{ text: T.checkButton, callback_data: 'check' }],
    ],
  });
  const linkKeyboard = (url: string) => ({ inline_keyboard: [[{ text: T.joinButton, url }]] });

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

  async function prompt(row: Registration, chatId: number) {
    if (row.step === 'name') return send(chatId, T.askName);
    if (row.step === 'grade') return send(chatId, T.askGrade, gradeKeyboard());
    if (row.step === 'region') return send(chatId, T.askRegion, regionKeyboard());
    if (row.step === 'subscribe') return send(chatId, T.subscribe(d.channels.length), subscribeKeyboard());
    return sendLink(row, chatId);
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
    if (text === '/start' || text.startsWith('/start ') || text === '/qayta') {
      if (row?.step === 'done' && text !== '/qayta') return sendLink(row, id);
      await d.db.save({ telegram_id: id, telegram_username: msg.from.username ?? null, step: 'name' });
      return send(id, row && text === '/qayta' ? T.askName : T.welcome);
    }
    if (!row) {
      await d.db.save({ telegram_id: id, telegram_username: msg.from.username ?? null, step: 'name' });
      return send(id, T.welcome);
    }

    if (row.step === 'name') {
      const name = cleanName(text);
      if (!name) return send(id, T.badName);
      await d.db.save({ telegram_id: id, full_name: name, step: 'grade' });
      return send(id, T.askGrade, gradeKeyboard());
    }
    return prompt(row, id);
  }

  async function onCallback(cb: any) {
    const id: number = cb.from.id;
    const data: string = cb.data ?? '';
    const chatId: number = cb.message?.chat?.id ?? id;
    const msgId: number | undefined = cb.message?.message_id;
    const row = await d.db.get(id);
    const answer = (text?: string, show_alert = false) =>
      d.tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text, show_alert } : {}) });
    // Replace the question with the chosen answer, so old buttons cannot be pressed again.
    const settle = (text: string) =>
      msgId ? d.tg('editMessageText', { chat_id: chatId, message_id: msgId, text }).catch(() => {}) : Promise.resolve();

    if (data.startsWith('g:') && row?.step === 'grade') {
      const g = Number(data.slice(2));
      if (!(g === 0 || GRADES.includes(g))) return answer(T.stale);
      await d.db.save({ telegram_id: id, grade: g, step: 'region' });
      await answer();
      await settle(`${T.askGrade} — ${gradeLabel(g)}`);
      return send(chatId, T.askRegion, regionKeyboard());
    }
    if (data.startsWith('r:') && row?.step === 'region') {
      const code = data.slice(2);
      if (!REGION_NAME[code]) return answer(T.stale);
      await d.db.save({ telegram_id: id, region: code, step: 'subscribe' });
      await answer();
      await settle(`${T.askRegion} — ${REGION_NAME[code]}`);
      return send(chatId, T.subscribe(d.channels.length), subscribeKeyboard());
    }
    if (data === 'check' && row?.step === 'subscribe') {
      let missing: string[];
      try { missing = await missingChannels(id); } catch (e) {
        console.error('getChatMember failed', e);
        return answer(T.checkFailed, true);
      }
      if (missing.length) return answer(T.notYet(missing.join(', ')), true);
      await d.db.save({ telegram_id: id, step: 'done', completed_at: now().toISOString() });
      await answer();
      await settle(T.subscribe(d.channels.length));
      return sendLink({ ...row, step: 'done' }, chatId);
    }
    if (data === 'check' && row?.step === 'done') {
      await answer();
      return sendLink(row, chatId);
    }
    return answer(T.stale);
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
    const head = ['telegram_id', 'username', 'ism_familiya', 'sinf', 'hudud', 'holat', 'royxatdan_otgan', 'guruhga_kirgan'];
    const lines = rows.map((r) => [
      r.telegram_id, r.telegram_username ? '@' + r.telegram_username : '', r.full_name,
      r.grade == null ? '' : gradeLabel(r.grade), r.region ? REGION_NAME[r.region] : '', r.step,
      r.completed_at ?? '', r.joined_at ?? '',
    ].map(csvCell).join(','));
    const done = rows.filter((r) => r.step === 'done').length;
    const joined = rows.filter((r) => r.joined_at).length;
    // BOM so Excel opens the Uzbek letters correctly
    await d.sendFile(chatId, 'vebinar.csv', '\uFEFF' + [head.join(','), ...lines].join('\n'),
      `Jami: ${rows.length} · to‘liq ro‘yxatdan o‘tgan: ${done} · guruhda: ${joined}`);
  }

  return async function handle(update: any) {
    if (update.message) return onMessage(update.message);
    if (update.callback_query) return onCallback(update.callback_query);
    if (update.chat_join_request) return onJoinRequest(update.chat_join_request);
  };
}
