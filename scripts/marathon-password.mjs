// Makes a login and a new password for the marathon dashboard (/marafon/) and shows them once, in this window.
//   node scripts/marathon-password.mjs           login "marafon"
//   node scripts/marathon-password.mjs aziza     a separate login for one person
//   node scripts/marathon-password.mjs aziza --off     that person can no longer get in
// Run it again for a new password: the old one stops at once. The database keeps only a hash, so nobody can look it up.
import { createHash, randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PROJECT = 'ibyfxlsrqbmrkyrywxab';
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // without i, l, o, 0, 1
const sha = s => createHash('sha256').update(s).digest('hex');
const plain = s => s.toLowerCase().replace(/[\s-]/g, '');

export const newPassword = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');
/** The same as keyOf() in src/pages/marafon.js. */
export const keyOf = (login, password) => sha(plain(login) + ':' + plain(password));
export const accessSql = (login, key) => `insert into public.marathon_access (login, key_hash) values ('${plain(login)}', '${sha(key)}')
  on conflict (login) do update set key_hash = excluded.key_hash, updated_at = now()`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const login = plain(process.argv[2] || 'marafon'), off = process.argv.includes('--off');
  if (!/^[a-z0-9_]{2,30}$/.test(login)) { console.error('Login: 2-30 Latin letters, digits or _'); process.exit(1); }
  const password = newPassword();
  const sql = off ? `delete from public.marathon_access where login = '${login}'` : accessSql(login, keyOf(login, password));
  try {
    // --yes: the person running this script has just asked for this one change of the login table
    execFileSync(process.execPath, ['node_modules/supabase/dist/supabase.js', 'db', 'query', '--agent=no', '--output-format=json', '--yes', `--remote=${PROJECT}`, sql], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  } catch (e) { console.error(`${e.stdout || ''}\n${e.stderr || e.message}\nNot saved.`); process.exit(1); }
  console.log(off ? `\n  ${login}: closed\n` : `\n  Login:  ${login}\n  Parol:  ${password}\n`);
}
