// Answers of the "USEF 2027" Google Form → rows for admin_import_form().
// The form repeats the same 13 questions in Russian, Uzbek and English; each answer fills one block.
import { parseCsv } from './csv.js';

const TRACK_WORDS = [
  [1, /matem|math|матем/i],
  [5, /informat|kompyuter|computer|информат|robot/i],
  [4, /muhandis|engineer|инженер/i],
  [3, /biolog|биолог/i],
  [6, /ijtimoiy|social|социал/i],
  [2, /fizika|physics|физик|kimyo|chemis|хими/i],
];

export const phonesIn = text => [...String(text || '').matchAll(/\+?\d[\d\s().-]{7,}\d/g)]
  .map(m => m[0].replace(/\D/g, ''))
  .map(d => d.length === 9 ? '998' + d : d)
  .filter(d => d.length === 12 && d.startsWith('998'));

/** "Ali Valiyev, Vali Aliyev" → 2. Only a first guess; organisers can correct it on the card. */
export function countPeople(names) {
  const parts = String(names).split(/[,;\n/&]|\s(?:va|and|и)\s/i).filter(p => /\p{L}{2,}/u.test(p));
  return Math.min(Math.max(parts.length, 1), 20);
}

/** Google writes the time in the sheet's own format: 21.12.2026 14:05:33, 12/21/2026 14:05:33 or 2026-12-21 14:05:33. */
function parseTime(text, dayFirst) {
  const m = text.trim().match(/^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})[,\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?/i);
  if (!m) return null;
  let [, a, b, c, hh, mm, ss = '00', half] = m;
  const [y, mo, d] = a.length === 4 ? [a, b, c] : text.includes('.') || dayFirst ? [c, b, a] : [c, a, b];
  if (half) hh = String(hh % 12 + (/p/i.test(half) ? 12 : 0));
  const p = n => String(n).padStart(2, '0');
  const iso = `${y}-${p(mo)}-${p(d)}T${p(hh)}:${mm}:${ss}+05:00`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

export function readFormCsv(text) {
  const [head, ...rows] = parseCsv(text);
  const starts = (head || []).flatMap((q, i) => (/^\s*1\.\s/.test(q) ? [i] : []));
  const ok = starts.length && starts.every(i => /^\s*6\.\s/.test(head[i + 5] || '') && /^\s*12\.\s/.test(head[i + 11] || ''));
  if (!ok) throw new Error('invalid_import');
  const dayFirst = rows.some(r => Number(r[0].split('/')[0]) > 12);
  const out = [], skipped = [];
  rows.forEach((r, n) => {
    const at = starts.find(i => (r[i] || '').trim());
    const q = k => (r[at + k - 1] || '').trim();
    const url = at === undefined ? '' : q(12).match(/https:\/\/\S+?(?=[\s,]|$)/)?.[0] || '';
    const file = url.match(/(?:[?&]id=|\/d\/)([\w-]{20,})/)?.[1];
    if (!file) { skipped.push(n + 2); return; } // row number as in the sheet
    out.push({
      source_key: file,
      submitted_at: parseTime(r[0], dayFirst),
      emails: [...new Set([r[1], q(3)].map(e => (e || '').trim().toLowerCase()).filter(e => e.includes('@')))],
      participants: q(1).slice(0, 2000), people: countPeople(q(1)),
      school: q(2), contact: q(4), advisor: q(5),
      title: q(6), track: TRACK_WORDS.find(([, re]) => re.test(q(7)))?.[0] ?? null, track_text: q(7), abstract: q(8),
      ethics: q(9), ethics_permission: q(10), ai_use: q(11), pdf_url: url,
    });
  });
  // the same file twice would break the import; the later answer wins
  return { rows: [...new Map(out.map(x => [x.source_key, x])).values()], skipped };
}
