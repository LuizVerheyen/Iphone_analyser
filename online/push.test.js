// push() against a local server that unpacks what it receives, with made-up ads.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const zlib = require('zlib');
const push = require('./push');

const KEY = 'test-key-'.repeat(5);
const ago = days => new Date(Date.now() - days * 24 * 3600e3).toISOString();
const ad = (id, days, extra) => ({
  id, title: `iPhone 13 ${id}`, description: 'écran cassé', price: 150, priceType: 'FIXED', city: 'Gent', lat: 51.05, lon: 3.72,
  url: `https://example.com/${id}`, image: null, posted: '2026-12-01', firstSeen: ago(days + 1), lastSeen: ago(days), ...extra,
});
const row = (price, extra) => ({ at: ago(1), price, priceType: 'FIXED', ...extra });
const PART = { at: 1, screen: 30.25, battery: null, backglass: 12.1, port: 9, camera: null };
const DB = {
  listings: { m1: ad('m1', 0, { note: 'SECRET' }), m2: ad('m2', 13.9, { priceType: undefined }), m3: ad('m3', 14.1) },
  parts: { 'iphone-13': { ...PART, note: 'SECRET' } }, lastScrape: ago(0),
  alerted: { SECRET: true }, lastSent: 'SECRET', homes: { SECRET: { lat: 1, lon: 2 } }, config: { note: 'SECRET' },
};
const ROWS = { m1: [row(200, { note: 'SECRET' }), row(150)], m2: [row(150)], m3: [row(200), row(150)] };
const history = id => ROWS[id] || [];

async function start(t, answer = (req, res) => res.writeHead(204).end()) {
  const got = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c)).on('end', () => { got.push({ method: req.method, url: req.url, headers: req.headers, raw: Buffer.concat(chunks) }); answer(req, res); });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { got, url: `http://127.0.0.1:${server.address().port}` };
}
// Everything push() writes to the log.
function logs(t) {
  const lines = [];
  for (const m of ['log', 'info', 'warn', 'error']) t.mock.method(console, m, (...a) => lines.push(a.join(' ')));
  return lines;
}

test('sends the agreed shape and nothing else', async t => {
  const lines = logs(t), { got, url } = await start(t);
  assert.deepStrictEqual(await push(DB, history, { url: url + '/', key: KEY }), { status: 204, listings: 2, parts: 1, history: 1 });
  assert.strictEqual(got.length, 1);
  const { method, url: path, headers, raw } = got[0];
  assert.deepStrictEqual([method, path, headers.authorization, headers['content-type']], ['POST', '/app/sync', `Bearer ${KEY}`, 'application/gzip']);
  const text = zlib.gunzipSync(raw).toString();
  const { note, ...m1 } = DB.listings.m1;
  assert.deepStrictEqual(JSON.parse(text), {
    version: 1, lastScrape: DB.lastScrape, listings: [m1, { ...DB.listings.m2, priceType: null }],
    parts: { 'iphone-13': PART }, history: { m1: ROWS.m1.map(({ at, price, priceType }) => ({ at, price, priceType })) },
  });
  assert.doesNotMatch(text, /SECRET/);
  assert.deepStrictEqual(lines, []);
});

test('off without SYNC_URL: silent and nothing sent', async t => {
  const lines = logs(t), fetch = t.mock.fn();
  for (const url of [undefined, '']) assert.strictEqual(await push(DB, history, { url, key: KEY, fetch }), undefined);
  assert.strictEqual(fetch.mock.callCount(), 0);
  assert.deepStrictEqual(lines, []);
});

test('refuses unsafe addresses and bad keys with one line', async t => {
  const lines = logs(t), fetch = t.mock.fn();
  const refused = async (url, key, why) => {
    lines.length = 0;
    assert.strictEqual(await push(DB, history, { url, key, fetch }), undefined);
    assert.strictEqual(lines.length, 1, url);
    assert.match(lines[0], why);
    if (key) assert.ok(!lines[0].includes(key));
  };
  for (const url of ['http://example.com', 'http://localhost.example.com', 'http://127.0.0.1.example.com', 'http://localhost@example.com', 'http://192.168.1.5', 'ftp://localhost', 'example.com', ' ']) await refused(url, KEY, /SYNC_URL/);
  for (const key of [undefined, '', 'k'.repeat(31), KEY + '\nx', KEY + 'é']) await refused('https://example.com', key, /SYNC_KEY/);
  assert.strictEqual(fetch.mock.callCount(), 0);

  fetch.mock.mockImplementation(async () => new Response(null, { status: 204 }));
  for (const url of ['https://example.com', 'http://localhost:3000']) assert.strictEqual((await push(DB, history, { url, key: 'k'.repeat(32), fetch })).status, 204, url);
});

test('a redirect is not followed', async t => {
  const lines = logs(t), other = await start(t);
  const { url } = await start(t, (req, res) => res.writeHead(307, { Location: other.url + '/app/sync' }).end());
  assert.strictEqual(await push(DB, history, { url, key: KEY }), undefined);
  assert.strictEqual(other.got.length, 0);
  assert.deepStrictEqual(lines, ['sync failed: status 307']);
});

test('one at a time: a second push is dropped', async t => {
  let release;
  const lines = logs(t), { got, url } = await start(t, (req, res) => { release = () => res.writeHead(204).end(); });
  const first = push(DB, history, { url, key: KEY });
  assert.strictEqual(await push(DB, history, { url, key: KEY }), undefined);
  while (!release) await new Promise(r => setTimeout(r, 5));
  assert.strictEqual(await push(DB, history, { url, key: KEY }), undefined);
  release();
  assert.strictEqual((await first).status, 204);
  assert.strictEqual(got.length, 1);
  assert.deepStrictEqual(lines, []);
});

test('failures: one line without key, address or answer, and the next push works', async t => {
  const lines = logs(t), { url } = await start(t);
  const fails = async (options, line, db = DB) => {
    lines.length = 0;
    assert.strictEqual(await push(db, history, { url, key: KEY, ...options }), undefined);
    assert.deepStrictEqual(lines, [line]);
    assert.strictEqual((await push(DB, history, { url, key: KEY })).status, 204);
  };
  for (const status of [200, 401, 500]) {
    const echo = await start(t, (req, res) => res.writeHead(status).end(req.headers.authorization));
    await fails({ url: echo.url }, `sync failed: status ${status}`);
  }
  const closed = http.createServer();
  await new Promise(r => closed.listen(0, '127.0.0.1', r));
  const { port } = closed.address();
  await new Promise(r => closed.close(r));
  await fails({ url: `http://127.0.0.1:${port}` }, 'sync failed: ECONNREFUSED');
  await fails({ fetch: () => { throw new Error(`${KEY} ${url}`); } }, 'sync failed: Error');
  await fails({}, 'sync failed: TypeError', {}); // even a broken db object is contained

  // A site that never answers; the real limit is 60 s.
  const hang = await start(t, () => {}), timeout = AbortSignal.timeout;
  const limit = t.mock.method(AbortSignal, 'timeout', () => timeout.call(AbortSignal, 50), { times: 1 });
  await fails({ url: hang.url }, 'sync failed: geen antwoord binnen 60 s');
  assert.deepStrictEqual(limit.mock.calls[0].arguments, [60e3]);
});
