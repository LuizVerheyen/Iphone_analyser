// Sends the ads to the online version (docs/ONLINE.md, "Sync"). Off unless SYNC_URL is set.
const gzip = require('util').promisify(require('zlib').gzip); // in the thread pool: the body is a few MB

const MAX_AGE = 14 * 24 * 3600e3;
const TIMEOUT = 60e3;
// Only what is named here leaves this PC.
const LISTING = ['id', 'title', 'description', 'price', 'priceType', 'city', 'lat', 'lon', 'url', 'image', 'posted', 'firstSeen', 'lastSeen'];
const PART = ['at', 'screen', 'battery', 'backglass', 'port', 'camera'];
const PRICE = ['at', 'price', 'priceType'];
const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k] ?? null]));

function snapshot(db, history) {
  const listings = Object.values(db.listings).filter(l => Date.now() - Date.parse(l.lastSeen) <= MAX_AGE).map(l => pick(l, LISTING));
  const prices = listings.map(l => [l.id, history(String(l.id))]).filter(([, rows]) => rows.length > 1);
  return {
    version: 1, lastScrape: db.lastScrape ?? null, listings,
    parts: Object.fromEntries(Object.entries(db.parts).map(([slug, p]) => [slug, pick(p, PART)])),
    history: Object.fromEntries(prices.map(([id, rows]) => [id, rows.map(r => pick(r, PRICE))])),
  };
}

// The address to send to, or null: over plain http anyone on the way could read the key.
function target(url) {
  if (!URL.canParse(url)) return null;
  const u = new URL('/app/sync', url);
  return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)) ? u : null;
}

let busy = false;
// Resolves to { status, listings, parts, history } (counts) when the site has the data, otherwise to undefined. Never rejects.
module.exports = async function push(db, history, { url, key, fetch = globalThis.fetch }) {
  if (!url || busy) return; // the next scrape sends everything again
  busy = true;
  // Own texts and error codes only: messages of fetch can contain the key or the address.
  const failed = why => { console.error('sync failed:', why); };
  try {
    const to = target(url);
    if (!to) return failed('SYNC_URL moet met https:// beginnen (http:// kan alleen naar localhost of 127.0.0.1)');
    if (!/^[\x21-\x7e]{32,}$/.test(key || '')) return failed('SYNC_KEY moet minstens 32 tekens hebben, zonder spaties of accenten');
    const data = snapshot(db, history);
    const body = await gzip(JSON.stringify(data)); // turned into text before the first wait, so a new scrape cannot change it halfway
    const res = await fetch(to, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/gzip' }, body,
      redirect: 'manual', // a redirect would take the key to another address
      signal: AbortSignal.timeout(TIMEOUT),
    });
    res.body?.cancel().catch(() => {});
    if (res.status !== 204) return failed(`status ${res.status}`); // a 200 can be any web page
    return { status: res.status, listings: data.listings.length, parts: Object.keys(data.parts).length, history: Object.keys(data.history).length };
  } catch (e) {
    failed(e.name === 'TimeoutError' ? `geen antwoord binnen ${TIMEOUT / 1000} s` : e.cause?.code || e.name);
  } finally { busy = false; }
};
