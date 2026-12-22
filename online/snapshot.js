// The ads the PC sends (docs/ONLINE.md, "Sync"): checked, kept in memory and stored in PocketBase as the gzip that came in.
// The PC is trusted, but the text of an ad is written by a stranger: known fields only, each with its own check.
const zlib = require('zlib');
const gunzip = require('util').promisify(zlib.gunzip);
const { readAd, references } = require('../lib');

const MAX_UNPACKED = 40 * 2 ** 20;
const RECORDS = '/api/collections/snapshots/records';
const RECORD = 'phonedealsdata1'; // a fixed id (always 15 characters), so there can never be a second copy

const fail = (status, code, message = code) => Object.assign(new Error(message), { status, code });
const down = why => fail(503, 'unavailable', `PocketBase: ${why}`);
const need = ok => { if (!ok) throw fail(400, 'data'); };
const pause = () => new Promise(resolve => setImmediate(resolve));

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isId = v => typeof v === 'string' && /^[\w-]{1,32}$/.test(v);
const isTime = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v) && !isNaN(Date.parse(v));
const isDay = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v));
const isAmount = v => Number.isFinite(v) && v >= 0;
const text = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
const priceType = v => typeof v === 'string' && /^[A-Z_]{1,32}$/.test(v) ? v : null;
function link(v, host = /./) {
  const u = typeof v === 'string' && v.length <= 1000 && URL.canParse(v) ? new URL(v) : null;
  return u?.protocol === 'https:' && !u.username && !u.password && host.test(u.hostname) ? u.href : null;
}

// What the page cannot do without must be right. Anything else that is wrong counts as unknown.
function listing(l) {
  need(isObject(l) && isId(l.id) && typeof l.title === 'string' && isAmount(l.price) && isTime(l.firstSeen) && isTime(l.lastSeen));
  const placed = Number.isFinite(l.lat) && Number.isFinite(l.lon) && l.lat && l.lon && Math.abs(l.lat) <= 90 && Math.abs(l.lon) <= 180; // 0,0 = place unknown
  return {
    id: l.id, title: text(l.title, 400), description: text(l.description, 20000), price: l.price, priceType: priceType(l.priceType),
    city: text(l.city, 100) || null, lat: placed ? l.lat : null, lon: placed ? l.lon : null,
    url: link(l.url, /(^|\.)2dehands\.be$/), image: link(l.image),
    posted: isDay(l.posted) ? l.posted : l.firstSeen.slice(0, 10), firstSeen: l.firstSeen, lastSeen: l.lastSeen,
  };
}

// gzip -> { lastScrape, items, refs, parts, history }: everything that is the same for every user.
async function read(buffer) {
  let raw;
  try { raw = JSON.parse(await gunzip(buffer, { maxOutputLength: MAX_UNPACKED })); } // stops as soon as the limit is passed
  catch (e) { throw e.code === 'ERR_BUFFER_TOO_LARGE' ? fail(413, 'size') : fail(400, 'data'); }
  need(isObject(raw) && raw.version === 1 && (raw.lastScrape === null || isTime(raw.lastScrape)) && Array.isArray(raw.listings) && isObject(raw.parts) && isObject(raw.history));

  const parts = Object.create(null), history = new Map(), items = []; // no prototype: slugs and ids come from outside
  for (const [slug, p] of Object.entries(raw.parts)) {
    need(/^[a-z0-9-]{1,64}$/.test(slug) && isObject(p));
    parts[slug] = { at: isAmount(p.at) ? p.at : null };
    for (const k of ['screen', 'battery', 'backglass', 'port', 'camera']) parts[slug][k] = isAmount(p[k]) ? p[k] : null;
  }
  for (const [id, rows] of Object.entries(raw.history)) {
    need(isId(id) && Array.isArray(rows));
    history.set(id, rows.map(r => { need(isObject(r) && isTime(r.at) && isAmount(r.price)); return { at: r.at, price: r.price, priceType: priceType(r.priceType) }; }));
  }
  for (const [i, l] of raw.listings.entries()) {
    if (i % 200 === 199) await pause(); // reading titles and damage is the slow part: let other requests through
    const item = readAd(listing(l));
    if (item) items.push(item);
  }
  return { lastScrape: raw.lastScrape, items, refs: references(items), parts, history };
}

function snapshot({ superuser }) {
  let current = null, revision = 0, queue = Promise.resolve();
  const use = data => { current = { ...data, revision: ++revision }; };

  // PocketBase deletes the old file when a record gets a new one.
  async function store(buffer) {
    const form = id => {
      const f = new FormData();
      if (id) f.set('id', id);
      f.set('kind', 'latest');
      f.set('data', new Blob([buffer], { type: 'application/gzip' }), 'snapshot.json.gz');
      return f;
    };
    let res = await superuser(`${RECORDS}/${RECORD}`, { method: 'PATCH', body: form() });
    if (res.status === 404) {
      await res.body?.cancel();
      res = await superuser(RECORDS, { method: 'POST', body: form(RECORD) });
    }
    const saved = await res.json().catch(() => null); // the host can answer 200 with a web page while PocketBase sleeps
    if (!res.ok || saved?.id !== RECORD) throw down(`advertenties bewaren gaf ${res.status}`);
  }

  // One at a time, so two syncs never take memory together and the last one wins everywhere.
  // Shown before it is stored: when storing fails the PC hears so and sends everything again after its next scrape.
  function receive(buffer) {
    const job = queue.then(async () => { use(await read(buffer)); await store(buffer); });
    queue = job.catch(() => {});
    return job;
  }

  async function load() {
    const ask = async (path, options) => {
      const res = await superuser(path, options);
      const page = /^text\/html/.test(res.headers.get('content-type')); // from the host, not from PocketBase
      if (res.ok && !page) return res;
      await res.body?.cancel();
      if (res.status === 404) return null;
      throw down(`advertenties laden gaf ${res.status}`);
    };
    const record = await ask(`${RECORDS}/${RECORD}`);
    const file = record && (await record.json()).data;
    if (!file) return; // nothing sent yet
    const { token } = await (await ask('/api/files/token', { method: 'POST' })).json(); // the file is protected
    const res = await ask(`/api/files/snapshots/${RECORD}/${encodeURIComponent(file)}?token=${encodeURIComponent(token)}`);
    if (!res) return;
    const buffer = Buffer.from(await res.arrayBuffer());
    try {
      const data = await read(buffer);
      if (!current) use(data); // a sync that came in meanwhile is newer
    } catch (e) {
      if (!e.status) throw e;
      console.error('stored ads cannot be read, waiting for the next sync:', e.code);
    }
  }

  return { load, receive, get: () => current };
}

module.exports = { snapshot };
