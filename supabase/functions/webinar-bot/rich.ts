// Posts from Telegram's new editor («rich messages»): blocks with nested text instead of one text with entities, and
// several pictures in one message. Here the text of a block becomes the same text + entities an ordinary message has,
// and back, so that post.ts treats both alike. Pure functions, no I/O.
// Offsets count UTF-16 units, as they do in Telegram and in JS strings.

export interface Entity { type: string; offset: number; length: number; url?: string; [more: string]: unknown }
export interface Rich { blocks: any[]; is_rtl?: boolean }
// A piece of text in the tree: owner[key]. `list` holds its block, so that a paragraph can be put after it.
export interface Field { owner: any; key: string; block: any; list: any[]; start: number; text: string; entities: Entity[] }

// Spaces and the invisible characters people keep an empty line with.
export const isBlank = (s: string) => /^(?:\s|\u2800|\u3164|\u200B|\u200C|\u200D|\u2060)*$/.test(s);
export function linesOf(text: string) {
  let at = 0;
  return text.split('\n').map((line) => { const found = { at, line }; at += line.length + 1; return found; });
}

const FILES = new Set(['photo', 'video', 'animation', 'audio', 'document', 'voice_note']);
const KNOWN = new Set([...FILES, 'heading', 'paragraph', 'pre', 'footer', 'divider', 'mathematical_expression', 'anchor', 'list', 'blockquote',
  'expandable_blockquote', 'pullquote', 'collage', 'slideshow', 'table', 'details', 'map', 'buttons']);
// Telegram finds these in any text by itself.
const FOUND = new Set(['mention', 'hashtag', 'cashtag', 'bot_command', 'bank_card_number', 'ton_address']);
const ADDRESS: Record<string, string> = { url: 'url', email_address: 'email_address', phone_number: 'phone_number' };
const STAND_IN = '\uFFFC'; // in the text, for what has none: a formula, an anchor, a button

const bare = (address: string) => address.toLowerCase().replace(/^(?:https?:\/\/|mailto:|tel:)/, '').replace(/\/$/, '').replace(/[\s()-]/g, '');
// A press on such a button goes to the bot that sent the post, and that is not us any more.
const isOurs = (button: any) => !!(button?.url || button?.copy_text);

export function flat(rich: unknown): { text: string; entities: Entity[] } {
  let text = '';
  const entities: Entity[] = [];
  (function walk(t: any): void {
    if (t == null) return;
    if (typeof t === 'string') { text += t; return; }
    if (Array.isArray(t)) return t.forEach(walk);
    const { type, text: inner, ...more } = t;
    const offset = text.length, n = entities.length;
    const add = (entity: Record<string, unknown>) => { // before the ones inside it
      if (text.length > offset) entities.splice(n, 0, { ...entity, offset, length: text.length - offset } as Entity);
    };
    if (type === 'custom_emoji') {
      text += t.alternative_text ?? '';
      return add({ type, custom_emoji_id: t.custom_emoji_id });
    }
    if (type === 'button' && !isOurs(t.button)) return;
    if (inner === undefined) {
      text += STAND_IN;
      return add({ type: 'node', node: t });
    }
    walk(inner);
    const found = FOUND.has(type) || (ADDRESS[type] && bare(text.slice(offset)) === bare(String(t[ADDRESS[type]])));
    if (!found) add({ type: type === 'url' ? 'text_link' : type, ...more });
  })(rich);
  return { text, entities };
}

// Back into the nested form. Formatting that overlaps is split, there is no other way to write it as a tree.
export function nest(text: string, entities: Entity[]): unknown {
  const sorted = entities.map((e, i) => ({ e, i })).sort((a, b) => a.e.offset - b.e.offset || b.e.length - a.e.length || a.i - b.i).map(({ e }) => e);
  const part = (from: number, to: number, list: Entity[]): unknown => {
    const parts: unknown[] = [];
    for (let at = from; at < to;) {
      const k = list.findIndex((e) => e.offset <= at && e.offset + e.length > at);
      if (k < 0) {
        const next = Math.min(to, ...list.filter((e) => e.offset > at).map((e) => e.offset));
        parts.push(text.slice(at, next));
        at = next;
        continue;
      }
      const { type, offset, length, ...more } = list[k];
      const stop = Math.min(to, offset + length);
      if (type === 'node') parts.push(more.node);
      else if (type === 'custom_emoji') parts.push({ type, ...more, alternative_text: text.slice(at, stop) });
      else parts.push({ type: type === 'text_link' ? 'url' : type, text: part(at, stop, list.filter((_, i) => i !== k)), ...more });
      at = stop;
    }
    return parts.length > 1 ? parts : parts[0] ?? '';
  };
  return part(0, text.length, sorted);
}

// Every text of the post in reading order. Together, with an empty line between them, they are the text of the post.
export function fieldsOf(blocks: any[]): Field[] {
  const collect = (list: any[]): Omit<Field, 'start' | 'text' | 'entities'>[] => list.flatMap((block) => {
    const field = (owner: any, key: string) => (owner?.[key] == null ? [] : [{ owner, key, block, list }]);
    return [
      ...field(block, 'text'), ...field(block, 'summary'), ...(block.type === 'table' ? field(block, 'caption') : []),
      ...collect(block.blocks ?? []), ...(block.items ?? []).flatMap((item: any) => collect(item.blocks ?? [])),
      ...(block.cells ?? []).flat().flatMap((cell: any) => field(cell, 'text')),
      ...(block.type === 'table' ? [] : [...field(block.caption, 'text'), ...field(block.caption, 'credit')]), ...field(block, 'credit'),
    ];
  });
  let start = 0;
  return collect(blocks).map((f) => ({ ...f, ...flat(f.owner[f.key]) }))
    .filter((f) => f.block.type === 'paragraph' || !isBlank(f.text)) // only an empty paragraph is a place, not an empty caption
    .map((f) => { const field = { ...f, start }; start += f.text.length + 2; return field; });
}

// The tree rebuilt; `change` may give another object, or a text, in place of any object in it.
export function rebuild(tree: any, change: (node: any) => any): any {
  if (Array.isArray(tree)) return tree.map((x) => rebuild(x, change));
  if (!tree || typeof tree !== 'object') return tree;
  const node = change(tree);
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, rebuild(v, change)]));
}

// What a bot receives and what it may send are written differently.
export function toSend(blocks: any[]): any[] {
  return blocks.filter((b) => KNOWN.has(b?.type)).flatMap((b) => {
    const { type } = b, out = { ...b };
    if (b.blocks) {
      out.blocks = toSend(b.blocks);
      delete out.text; // an expandable quote has the same words once more, for old bots
    }
    if (b.items) out.items = b.items.map(({ label: _, ...item }: any) => ({ ...item, blocks: toSend(item.blocks ?? []) }));
    if (b.buttons) out.buttons = b.buttons.filter(isOurs);
    if (FILES.has(type)) {
      const file = Array.isArray(b[type]) ? b[type].at(-1) : b[type]; // a picture comes in all its sizes, the largest is the last
      const media = file?.file_id ?? file?.media;
      if (!media) return [];
      out[type] = { type, media, ...(b.has_spoiler || file.has_spoiler ? { has_spoiler: true } : {}) };
      for (const k of ['has_spoiler', 'need_autoplay', 'is_looped']) delete out[k];
    }
    const empty = ((type === 'collage' || type === 'slideshow') && !out.blocks?.length) || (type === 'buttons' && !out.buttons.length);
    return empty ? [] : [out];
  });
}

const paragraph = (text: unknown) => ({ type: 'paragraph', text });
const QUOTES = new Set(['blockquote', 'expandable_blockquote', 'pre']);
// An ordinary text as blocks. An empty line begins a new paragraph; two and more are a place left empty, and stay one.
export function blocksOf(text: string, entities: Entity[]): any[] {
  const piece = (from: number, to: number) => nest(text.slice(from, to), entities.flatMap((e) => {
    const start = Math.max(e.offset, from), stop = Math.min(e.offset + e.length, to);
    return stop > start && !QUOTES.has(e.type) ? [{ ...e, offset: start - from, length: stop - start }] : [];
  }));
  const paragraphs = (from: number, to: number) => {
    const out: any[] = [];
    let start = -1, stop = 0, empty = from ? -1 : 0; // the text after a quote begins with the end of its last line
    const close = () => { if (start >= 0) out.push(paragraph(piece(start, stop))); start = -1; };
    for (const { at, line } of linesOf(text.slice(from, to))) {
      if (isBlank(line)) { close(); empty++; continue; }
      if (start < 0) { if (empty > 1) out.push(paragraph('')); start = from + at; }
      stop = from + at + line.length;
      empty = 0;
    }
    close();
    return out;
  };
  const blocks: any[] = [];
  let at = 0;
  for (const e of entities.filter((x) => QUOTES.has(x.type)).sort((a, b) => a.offset - b.offset)) {
    const stop = e.offset + e.length;
    if (e.offset < at) continue;
    blocks.push(...paragraphs(at, e.offset), e.type === 'pre'
      ? { type: 'pre', text: piece(e.offset, stop), ...(e.language ? { language: e.language } : {}) }
      : { type: e.type, blocks: paragraphs(e.offset, stop) });
    at = stop;
  }
  return [...blocks, ...paragraphs(at, text.length)];
}

const isPicture = (b: any) => FILES.has(b.type) || b.type === 'collage' || b.type === 'slideshow';
export const hasFiles = (blocks: any[]): boolean => blocks.some((b) => isPicture(b) || hasFiles(b.blocks ?? []) || (b.items ?? []).some((i: any) => hasFiles(i.blocks ?? [])));
// Words under a picture stay: the link may be among them.
export const withoutFiles = (blocks: any[]): any[] => blocks.flatMap((b) => isPicture(b)
  ? [b.caption?.text, b.caption?.credit].filter((t) => t != null && !isBlank(flat(t).text)).map(paragraph)
  : [{ ...b, ...(b.blocks ? { blocks: withoutFiles(b.blocks) } : {}), ...(b.items ? { items: b.items.map((i: any) => ({ ...i, blocks: withoutFiles(i.blocks ?? []) })) } : {}) }]);
