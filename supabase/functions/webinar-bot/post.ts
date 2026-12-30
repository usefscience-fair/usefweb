// The post that people send to their friends: what an organiser sent to the bot, with its formatting, and the
// places where everybody's own link goes. Pure functions, no I/O. A post from Telegram's new editor is a tree of
// blocks (`rich`, see rich.ts); its `text` is all the words of the tree, an empty line between two blocks.
// Offsets count UTF-16 units, as they do in Telegram and in JS strings.
import { fieldsOf, hasFiles, isBlank, linesOf, nest, rebuild, toSend, withoutFiles, type Entity, type Field, type Rich } from './rich.ts';

export interface Media { type: 'photo' | 'video' | 'animation'; id: string; gif?: boolean }
// `cut` characters at `at` give way to before + link + after. `under`: the link is a new paragraph under that block.
export interface Place { at: number; cut: number; before: string; after: string; under?: true }
export interface Ready {
  text: string;
  entities: Entity[];
  media: Media | null;
  above: boolean; // the text stands above the picture
  preview: unknown; // link_preview_options, for a text without a picture
  rich?: Rich; // a post of the new kind is all here, `text` only repeats its words
}
export interface Post extends Ready {
  id: number; // of the organiser's message: a button under an older post must not touch a newer one
  own: Place[]; // links to the bot that the text had already; they become personal too
  places: Place[]; // the empty place
}

// Telegram finds these in any text by itself.
const FOUND = new Set(['mention', 'hashtag', 'cashtag', 'bot_command', 'url', 'email', 'phone_number', 'bank_card_number', 'ton_address']);
// Inside these a link would not open as a link.
const SOLID = new Set(['text_link', 'text_mention', 'code', 'pre', 'custom_emoji', 'date_time', 'email_address', 'phone_number', 'anchor_link', 'reference_link', 'node']);
const PERSONAL = 'tg://personal'; // stands for the address of a hidden link until fill() puts the person's own there

const WORD = 'link(?!ed|s|lar)|havola(?!lar)|s?silka(?!lar)|ссылк(?!и)|линк(?!и)'; // one link, not «useful links»
const NAMED = new RegExp(WORD, 'iu');
// An explicit mark: [link], {shaxsiy havola}, <link here>, empty brackets. In round brackets only the bare words
// count, people write real remarks there too.
const MARK = new RegExp([
  `[\\[{<][^\\[\\]{}<>\\n]{0,24}(?:${WORD})[^\\[\\]{}<>\\n]{0,24}[\\]}>]`,
  '\\( *(?:(?:shu|bu) yerga |shaxsiy |refer+al |personal |your )?(?:link|havola|ssilka|silka|ссылка|линк)(?: here| shu yerga| shu yerda)? *\\)',
  '\\[ *\\]|\\{ *\\}|\\( *\\)|< *>',
].join('|'), 'giu');
// ______ anywhere, or «Havola: ...»
const DASHED = /[[(]?_{3,}[\])]?|(?<=[:：][^\S\n]*)(?:\.{3,}|…+)(?=[^\S\n]*(?:\n|$))/gu;
// a line with nothing but the word itself: «👉 link»
const BARE = /^([^\p{L}\p{N}]*)(link|havola|ssilka|silka|ссылка|линк)([^\p{L}\p{N}:：]*)$/iu;
const SHADE = '[\\uFE0F\\u{1F3FB}-\\u{1F3FF}]*$'; // of the emoji before it
const POINTS = new RegExp(`(?:👉|➡|🔗|📎|→|▶)${SHADE}`, 'u');
const ASIDE = new RegExp(`(?:[:：=–—-]|👉|➡|🔗|📎|→|▶)${SHADE}`, 'u'); // the link continues such a line
const BELOW = new RegExp(`(?:👇|⬇|⤵|🔽|↓)${SHADE}`, 'u'); // the link goes under such a line
// «Register now through:», «Ro‘yxatdan o‘tish uchun 👇»: the call with at most three words after it
const Q = `‘’ʻʼ'\`´`;
const CALL = new RegExp(`(?<![\\p{L}\\p{N}])(?:register|registration|sign[ -]?up|join|apply|enrol+|ro[${Q}]?yxat\\p{L}*|qo[${Q}]?shil\\p{L}*|(?:за)?регистр\\p{L}*|присоедин\\p{L}*|запи[сш]\\p{L}*)` +
  `(?:[^\\p{L}\\p{N}]+[\\p{L}\\p{N}${Q}]+){0,3}[^\\p{L}\\p{N}]*$`, 'iu');
const NOT_CALL = /(?<!\p{L})(?:how|qanday|как|sana|дата|дат[ыу]|dates?|fee|price|narxi?|цена)(?!\p{L})|deadline|muddat|срок|дедлайн|talab|shart|requirement|требован|услови/iu;
const BULLET = /^\s*(?:\d{1,2}[.)]|\d\uFE0F?\u20E3|[-–—•·*▪◦●○■□✔✓➖])/u;
const marker = (line: string) => line.match(/^\s*([^\p{L}\p{N}\s]+)/u)?.[1];

const trimEnd = (s: string) => s.replace(/(?:\s|\u2800|\u3164|\u200B|\u2060)+$/, '');
const spot = (at: number, cut: number): Place => ({ at, cut, before: '', after: '' });

export function mediaOf(msg: any): Media | null {
  // an animation has `document` set too, a live photo has `photo`
  if (msg.animation) return { type: 'animation', id: msg.animation.file_id, gif: msg.animation.mime_type === 'image/gif' };
  if (msg.video) return { type: 'video', id: msg.video.file_id };
  if (msg.photo?.length) return { type: 'photo', id: msg.photo.at(-1).file_id };
  return null;
}

// The link after line number n: on the same line if it ends with «:» or 👉, otherwise under it.
export function placeAfter(text: string, n: number): Place {
  const lines = linesOf(text);
  const { at: start, line } = lines[n];
  const words = trimEnd(line);
  const at = start + words.length;
  let next = n + 1;
  while (next < lines.length && isBlank(lines[next].line)) next++;
  const gap = next < lines.length && next - n > 2; // two empty lines or more were left for the link: it takes them
  return {
    at, cut: (gap ? lines[next].at : start + line.length) - at,
    before: ASIDE.test(words) ? ' ' : gap && !BELOW.test(words) ? '\n\n' : '\n',
    after: gap ? '\n\n' : '',
  };
}

// The same in a tree of blocks. What goes under the last line of a block goes into the empty paragraph left for it, or
// into a new one.
function placeInBlocks(fields: Field[], text: string, n: number): Place {
  const at = linesOf(text)[n].at;
  const f = fields.findLast((x) => x.start <= at)!;
  const line = f.text.slice(0, at - f.start).split('\n').length - 1;
  const inside = placeAfter(f.text, line);
  const place = { ...inside, at: inside.at + f.start };
  if (inside.before === ' ' || line < linesOf(f.text).length - 1) return place;
  const next = f.list.slice(f.list.indexOf(f.block) + 1);
  const empty: Field[] = [];
  for (const block of next) {
    const field = fields.find((x) => x.owner === block);
    if (block.type !== 'paragraph' || !field || !isBlank(field.text)) break;
    empty.push(field);
  }
  const gap = empty[(empty.length - 1) >> 1];
  if (gap) return spot(gap.start, gap.text.length);
  return f.owner === f.block && f.key === 'text' ? { ...place, cut: 0, under: true } : place;
}
// After the line that the organiser has chosen.
export const placeAt = (post: Post, n: number): Place =>
  post.rich ? placeInBlocks(fieldsOf(post.rich.blocks), post.text, n) : placeAfter(post.text, n);

// The empty place in the text. Nothing if there is none, or if several look alike: then the organiser chooses.
export function findPlaces(text: string, marksOnly = false, after = (n: number) => placeAfter(text, n)): Place[] {
  const all = (re: RegExp) => [...text.matchAll(re)].map((m) => spot(m.index!, m[0].length));
  const marks = all(MARK);
  if (marks.length || marksOnly) return marks;
  const dashed = all(DASHED);
  if (dashed.length === 1) return dashed;
  const lines = linesOf(text);
  const bare = lines.flatMap(({ at, line }) => {
    const m = line.match(BARE);
    return m ? [spot(at + m[1].length, m[2].length)] : [];
  });
  if (bare.length === 1) return bare;

  const written = lines.map(({ line }, n) => ({ n, words: trimEnd(line) })).filter(({ words }) => words);
  const listUnder = (n: number) => {
    const [a, b] = written.filter((x) => x.n > n).map((x) => x.words);
    return !!a && (BULLET.test(a) || (!!b && !!marker(a) && marker(a) === marker(b)));
  };
  // lines with nothing under them
  const open = written.filter(({ n }) => n === lines.length - 1 || isBlank(lines[n + 1].line));
  const candidates = [
    open.filter(({ words }) => NAMED.test(words) && (ASIDE.test(words) || BELOW.test(words))), // «Havola:»
    // «Register now through:», even if the text goes on right under it
    written.filter(({ n, words }) => (ASIDE.test(words) || BELOW.test(words)) && CALL.test(words) && !NOT_CALL.test(words) && !listUnder(n)),
    open.filter(({ words }) => POINTS.test(words)), // «Ro‘yxatdan o‘tish 👉»
    open.filter(({ n }) => placeAfter(text, n).after), // two empty lines or more
    open.filter(({ words }) => BELOW.test(words)),
    open.filter(({ n, words }) => n === lines.length - 1 && ASIDE.test(words)), // the text stops at «:»
  ].find((list) => list.length);
  return candidates?.length === 1 ? [after(candidates[0].n)] : [];
}

// Lines to choose from when the place was not found. The number is for placeAfter().
export function lineChoices(text: string): { n: number; line: string }[] {
  return linesOf(text).flatMap(({ line: whole }, n) => {
    const line = whole.replaceAll('\uFFFC', '');
    if (isBlank(line)) return [];
    const letters = [...line.trim()];
    return [{ n, line: letters.length > 32 ? letters.slice(0, 31).join('') + '…' : letters.join('') }];
  }).slice(-50);
}

// The words of an ordinary message. `skip`: characters of a command before them.
export function wordsOf(msg: any, skip = 0): { text: string; entities: Entity[] } {
  const entities = (msg.entities ?? msg.caption_entities ?? []).map((e: Entity) => {
    const offset = Math.max(e.offset - skip, 0);
    return { ...e, offset, length: e.offset + e.length - skip - offset };
  }).filter((e: Entity) => e.length > 0 && !FOUND.has(e.type));
  return { text: String(msg.text ?? msg.caption ?? '').slice(skip), entities };
}

// What the organiser sent. `found`: it is clear where the link goes.
export function makePost(msg: any, media: Media | null, bot: string, skip = 0): { post: Post; found: boolean } {
  const address = `(?:https?://)?(?:www\\.)?(?:t|telegram)\\.me/${bot}(?!\\w)(?:/?\\?start=[\\w-]*)?`;
  const toBot = new RegExp(`^${address}`, 'i');
  let hidden = false;
  // addresses of the bot behind words and buttons
  const personal = (tree: any) => rebuild(tree, (x) => {
    if (typeof x.url !== 'string' || !toBot.test(x.url)) return x;
    hidden = true;
    return { ...x, url: PERSONAL };
  });
  // «@bot» opens the bot without the code, and the friend would not be counted: it leads by the personal link too
  const named = (text: string, entities: Entity[]) => {
    const names = [...text.matchAll(new RegExp(`@${bot}(?!\\w)`, 'gi'))].map((m) => ({ type: 'text_link', offset: m.index!, length: m[0].length, url: PERSONAL }));
    const free = names.filter(({ offset, length }) => !entities.some((e) => SOLID.has(e.type) && e.offset < offset + length && e.offset + e.length > offset));
    return [...entities, ...free];
  };
  const ownIn = (text: string) => [...text.matchAll(new RegExp(address, 'gi'))].map((m) => spot(m.index!, m[0].length));

  if (msg.rich_message) {
    let blocks = toSend(msg.rich_message.blocks ?? []);
    for (const f of fieldsOf(blocks)) f.owner[f.key] = nest(f.text, f.entities); // found addresses are plain text now
    blocks = personal(blocks);
    for (const f of fieldsOf(blocks)) f.owner[f.key] = nest(f.text, named(f.text, f.entities));
    const fields = fieldsOf(blocks);
    const text = fields.map((f) => f.text).join('\n\n');
    const own = ownIn(text), places = findPlaces(text, own.length > 0, (n) => placeInBlocks(fields, text, n));
    const rich = { blocks, ...(msg.rich_message.is_rtl ? { is_rtl: true } : {}) };
    return {
      post: { id: msg.message_id, text, entities: [], media: null, above: false, preview: null, rich, own, places },
      found: !!own.length || !!places.length || hidden,
    };
  }

  const { text, entities: given } = wordsOf(msg, skip);
  const entities = named(text, personal(given));
  const own = ownIn(text), places = findPlaces(text, own.length > 0);

  // a text alone keeps the preview of its own link, but does not get one of the bot
  const shown = (msg.entities ?? []).map((e: Entity) => (e.type === 'text_link' ? e.url : e.type === 'url' ? msg.text.slice(e.offset, e.offset + e.length) : ''))
    .find((url: string) => url && !toBot.test(url));
  const preview = msg.link_preview_options ??
    (shown ? { url: /^[a-z][\w+.-]*:/i.test(shown) ? shown : `https://${shown}` } : { is_disabled: true });
  return {
    post: { id: msg.message_id, text, entities, media, above: !!msg.show_caption_above_media, preview, own, places },
    found: !!own.length || !!places.length || hidden,
  };
}

function insert(text: string, entities: Entity[], places: Place[], link: string) {
  // from the end, so that the offsets of the earlier places stay true
  for (const { at, cut, before, after } of [...places].sort((a, b) => b.at - a.at)) {
    const end = at + cut;
    // glued to a word or an emoji the link would lose its code
    const apart = (side: string, next: string | undefined, fine: RegExp) => side || (next && !fine.test(next) ? ' ' : '');
    const put = apart(before, text[at - 1], /[\s([{«"“]/) + link + apart(after, text[end], /[\s.,!?;:)\]}»"”]/);
    const grow = put.length - cut;
    entities = entities.flatMap((e) => {
      const stop = e.offset + e.length;
      if (stop <= at) return [e];
      if (e.offset >= end) return [{ ...e, offset: e.offset + grow }];
      if (SOLID.has(e.type) || (stop <= end && isBlank(text.slice(at, stop)))) { // stays on its words before the link and after
        return [{ ...e, length: at - e.offset }, { ...e, offset: at + put.length, length: stop - end }].filter((x) => x.length > 0);
      }
      const offset = Math.min(e.offset, at); // bold or a quote around the place goes around the link
      return [{ ...e, offset, length: Math.max(stop, end) + grow - offset }];
    });
    text = text.slice(0, at) + put + text.slice(end);
  }
  return { text, entities };
}

// The post with somebody's own link in it.
export function fill(post: Post, link: string): Ready {
  const places = [...post.own, ...post.places];
  const linked = (tree: any) => rebuild(tree, (x) => (x.url === PERSONAL ? { ...x, url: link } : x));
  if (!post.rich) {
    return { ...insert(post.text, linked(post.entities), places, link), media: post.media, above: post.above, preview: post.preview };
  }
  const rich: Rich = linked(post.rich);
  for (const f of fieldsOf(rich.blocks)) {
    const here = places.filter((p) => p.at >= f.start && p.at <= f.start + f.text.length);
    const inside = here.filter((p) => !p.under).map((p) => ({ ...p, at: p.at - f.start }));
    if (inside.length) {
      const { text, entities } = insert(f.text, f.entities, inside, link);
      f.owner[f.key] = nest(text, entities);
      if (f.block.type === 'pre') { f.block.type = 'paragraph'; delete f.block.language; } // a link in code does not open
    }
    if (here.length > inside.length) f.list.splice(f.list.indexOf(f.block) + 1, 0, { type: 'paragraph', text: link });
  }
  return { text: fieldsOf(rich.blocks).map((f) => f.text).join('\n\n'), entities: [], media: null, above: false, preview: null, rich };
}

// The same without pictures, for the day Telegram loses them. Null if there were none.
export function withoutMedia(r: Ready): Ready | null {
  if (r.rich) return hasFiles(r.rich.blocks) ? { ...r, rich: { ...r.rich, blocks: withoutFiles(r.rich.blocks) } } : null;
  return r.media ? { ...r, media: null, preview: { is_disabled: true } } : null;
}
// For a message that a person sends from the bot: Telegram allows premium emoji only in the bot's own messages.
export const forFriends = (rich: Rich): Rich => rebuild(rich, (x) => (x.type === 'custom_emoji' ? x.alternative_text : x));
