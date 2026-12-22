// Fetches what the users filled in, for the owner: node online/export-users.js -> export/users-<date>.json
// Run by hand on the PC. Holds names and places, so export/ is ignored by git and the terminal only shows a count.
const fs = require('fs');
const path = require('path');
const { accounts, DEFAULTS } = require('./accounts');

// The only place that decides what leaves PocketBase: picked by name, so a new field never comes along by itself.
function pick(record) {
  const { name, onboarded, homes, minProfit, alertMinProfit } = { ...DEFAULTS, ...record.settings };
  return {
    key: record.key, name, created: record.created, onboarded,
    homes: homes.map(({ name, street, postcode, country, lat, lon, exact }) => ({ name, street, postcode, country, lat, lon, exact })),
    minProfit, alertMinProfit, telegram: Boolean(record.expand?.telegram_via_user?.chat),
  };
}

async function exportUsers({ superuser, dir }) {
  const records = [];
  for (let last = ''; ;) { // by id instead of page number: someone who signs up or leaves meanwhile shifts nothing
    const query = new URLSearchParams({ perPage: 200, sort: 'id', filter: `id > '${last}'`, expand: 'telegram_via_user',
      fields: 'id,key,created,settings,expand.telegram_via_user.chat' });
    const res = await superuser('/api/collections/users/records?' + query);
    if (!res.ok) throw new Error(`PocketBase weigert de gebruikers (${res.status})`);
    const { items } = await res.json();
    if (!items.length) break;
    records.push(...items);
    last = items.at(-1).id;
  }
  if (records.some(r => !r.key)) throw new Error('Niet elke gebruiker heeft al een sleutel: start eerst de online app opnieuw');
  records.sort((a, b) => a.created < b.created ? -1 : a.created > b.created ? 1 : 0);

  const exported = new Date().toISOString(), file = path.join(dir, `users-${exported.slice(0, 10)}.json`), temp = file + '.tmp';
  fs.mkdirSync(dir, { recursive: true });
  try { // a rename, so a half file never carries the real name
    fs.writeFileSync(temp, JSON.stringify({ version: 1, exported, users: records.map(pick) }, null, 2));
    fs.renameSync(temp, file);
  } catch (e) {
    fs.rmSync(temp, { force: true });
    throw e;
  }
  return { file, count: records.length };
}

// The superuser password travels along: https, or this PC itself.
function safeUrl(value) {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new Error('PB_URL moet met https:// beginnen (http mag alleen op localhost)');
  }
  return url.origin;
}

async function main() {
  require('../lib'); // loads the settings file
  const { PB_URL, PB_SUPERUSER_EMAIL: email, PB_SUPERUSER_PASSWORD: password } = process.env;
  const pbUrl = safeUrl(PB_URL);
  if (!email || !password) throw new Error('PB_SUPERUSER_EMAIL en PB_SUPERUSER_PASSWORD ontbreken');
  const { file, count } = await exportUsers({ superuser: accounts({ pbUrl, email, password }).superuser, dir: path.join(__dirname, '../export') });
  console.log(`${count} gebruikers opgehaald: ${path.basename(file)}`);
}

if (require.main === module) main().catch(e => { console.error('Ophalen mislukt:', e.message); process.exitCode = 1; });
module.exports = { exportUsers, safeUrl };
