// The real online.js and the real PocketBase as processes, with made-up ads: the seams that the other tests fake.
// Nothing here connects a bot, so nothing reaches Telegram.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const push = require('./push');
const { accounts } = require('./accounts');
const { exportUsers } = require('./export-users');
const { pocketbase, freePort, listen, stop, skip } = require('./testing');

const PUBLIC = 'https://deals.example.test';
const secret = () => crypto.randomBytes(20).toString('hex');
const ago = minutes => new Date(Date.now() - minutes * 60e3).toISOString();
const ad = (id, price) => ({ id, title: 'iPhone 13 128GB', description: 'werkt perfect', price, priceType: 'FIXED', city: 'Gent', lat: 51.05, lon: 3.72,
  url: `https://www.2dehands.be/v/${id}`, image: null, posted: ago(60).slice(0, 10), firstSeen: ago(60), lastSeen: ago(1) });
const DB = { listings: Object.fromEntries([['m1', 200], ['m2', 400], ['m3', 420], ['m4', 440]].map(([id, price]) => [id, ad(id, price)])), parts: {}, lastScrape: ago(0) };
const PRICES = [{ at: ago(60), price: 450, priceType: 'FIXED' }, { at: ago(1), price: 400, priceType: 'FIXED' }];

test('the whole online version', { skip, timeout: 60e3 }, async t => {
  const pb = await pocketbase(t);
  const invite = secret(), key = secret(), password = secret(), A = 'a@example.test', B = 'b@example.test';
  const HOME = { name: 'Thuis', street: 'Teststraat', postcode: '9000', country: 'BE' }, LONG = '𠮷'.repeat(80);

  const asked = [], geocoder = http.createServer((req, res) => {
    const { searchParams: q } = new URL('http://x' + req.url);
    asked.push(Object.fromEntries(q));
    const street = q.get('street'), features = [HOME.street, LONG].includes(street) ? [{ properties: { name: street, postcode: '9000', countrycode: 'BE' }, geometry: { coordinates: [3.7654, 51.0987] } }] : [];
    res.end(JSON.stringify({ features }));
  });
  const GEOCODER_URL = `http://127.0.0.1:${await listen(geocoder)}`;
  t.after(() => geocoder.close());

  let app, port, log = '';
  t.after(() => stop(app));
  async function start() {
    port = await freePort();
    app = spawn(process.execPath, [path.join(__dirname, '../online.js')], { env: { ...process.env, // everything online.js reads, so a settings file next to it changes nothing
      PUBLIC_URL: PUBLIC, PORT: port, PB_URL: pb.url, PB_SUPERUSER_EMAIL: pb.su.identity, PB_SUPERUSER_PASSWORD: pb.su.password, INVITE_CODE: invite, SYNC_KEY: key, GEOCODER_URL, SELL_FACTOR: '0.9', LOW_BATTERY: '85' } });
    await new Promise((resolve, reject) => {
      let mine = '';
      for (const out of [app.stdout, app.stderr]) out.on('data', d => { log += d; mine += d; if (/^ready, /m.test(mine)) resolve(); });
      app.once('exit', () => reject(new Error('online.js stopped: ' + mine)));
    });
  }
  // As the proxy of the host passes it on. fetch cannot set a Host.
  const ask = (method, p, { body, cookie, headers } = {}) => new Promise((resolve, reject) => {
    const h = { Host: 'deals.example.test', ...method !== 'GET' && { Origin: PUBLIC, 'Content-Type': 'application/json' }, ...cookie && { Cookie: cookie }, ...headers };
    if (p === '/app/sync') delete h.Origin; // the PC is no browser
    http.request({ port, host: '127.0.0.1', method, path: p, agent: false, setHost: false, headers: h }, res => {
      let text = '';
      res.setEncoding('utf8').on('data', c => text += c).on('end', () => {
        let json; try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    }).on('error', reject).end(body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)));
  });
  const session = async (p, body) => {
    const r = await ask('POST', p, { body });
    assert.ok(r.status === 200 || r.status === 201, `${p}: ${r.status} ${r.text}`);
    return { ...r, cookie: r.headers['set-cookie'][0].split(';')[0] };
  };
  const settings = async cookie => (await ask('GET', '/app/me', { cookie })).json.user.settings;
  let a, b, before;

  await t.test('sign-up and the cookie', async () => {
    await start();
    assert.deepStrictEqual((await ask('POST', '/app/signup', { body: { email: A, password, invite: 'x' } })).json, { error: 'invite' });
    a = await session('/app/signup', { email: A, password, invite });
    b = await session('/app/signup', { email: B, password, invite });
    assert.match(a.headers['set-cookie'][0], /^\S+=[\w-]+\.[\w-]+\.[\w-]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000; Secure$/);
    assert.deepStrictEqual([a.json.user.email, a.json.user.settings.onboarded, a.json.user.telegram], [A, false, { state: 'off' }]);
    assert.strictEqual((await ask('GET', '/app/data')).status, 401);
    assert.deepStrictEqual((await ask('GET', '/app/data', { cookie: a.cookie })).json.listings, []);
  });

  await t.test('what the PC pushes is what the users see', async () => {
    const fetch = (to, { method, headers, body }) => ask(method, to.pathname, { headers, body });
    t.mock.method(console, 'error', () => {});
    const send = k => push(DB, id => id === 'm2' ? PRICES : [], { url: PUBLIC, key: k, fetch });
    assert.strictEqual(await send(secret()), undefined, 'another key');
    assert.deepStrictEqual(await send(key), { status: 204, listings: 4, parts: 0, history: 1 });
    t.mock.restoreAll();
    const { json } = await ask('GET', '/app/data', { cookie: a.cookie });
    assert.deepStrictEqual(json.listings.map(l => [l.id, l.price, l.sellPrice, l.deal]), [['m1', 200, 369, true], ['m2', 400, 369, false], ['m3', 420, 369, false], ['m4', 440, 369, false]]);
    assert.strictEqual(json.lastScrape, DB.lastScrape);
    assert.deepStrictEqual((await ask('GET', '/app/history?id=m2', { cookie: b.cookie })).json, PRICES);
  });

  await t.test('settings: own places, own numbers, nothing of the other', async () => {
    const mine = { name: 'Alex', onboarded: true, homes: [HOME], minProfit: 150, alertMinProfit: 200, templates: [{ name: 'Bod', text: 'Dag,\nis {prijs} goed?' }] };
    const saved = await ask('PUT', '/app/settings', { cookie: a.cookie, body: mine });
    assert.deepStrictEqual(saved.json.user.settings, { ...mine, homes: [{ ...HOME, exact: true }] });
    assert.doesNotMatch(saved.text, /51\.09|3\.76/);
    assert.deepStrictEqual(asked, [{ street: 'Teststraat', postcode: '9000', countrycode: 'BE', limit: '10' }]);
    assert.deepStrictEqual((await ask('PUT', '/app/settings', { cookie: a.cookie, body: { ...mine, homes: [HOME, { ...HOME, name: 'Werk', street: 'Nergensstraat' }] } })).json, { error: 'address', home: 1 });

    assert.strictEqual((await ask('PUT', '/app/settings', { cookie: b.cookie, body: { name: 'Bo', onboarded: true, homes: [], minProfit: 10, alertMinProfit: 20, email: A, id: 'x' } })).status, 200);
    assert.deepStrictEqual(await settings(a.cookie), { ...mine, homes: [{ ...HOME, exact: true }] });
    const [forA, forB] = [await ask('GET', '/app/data', { cookie: a.cookie }), await ask('GET', '/app/data', { cookie: b.cookie })];
    assert.deepStrictEqual([forA.json.config.homes, forA.json.config.minProfit, forA.json.listings[0].goodBuy], [['Thuis'], 150, 219]);
    assert.ok(forA.json.listings[0].rides.Thuis.min > 0);
    assert.deepStrictEqual([forB.json.config.homes, forB.json.config.minProfit, forB.json.listings[0].rides], [[], 10, {}]);
    assert.doesNotMatch(forB.text + (await ask('GET', '/app/me', { cookie: b.cookie })).text, /Alex|Thuis|Teststraat|a@example/);

    // Past our server, with the session of B.
    const token = b.cookie.split('=')[1], id = JSON.parse(Buffer.from(a.cookie.split('.')[1], 'base64url')).id, record = `${pb.url}/api/collections/users/records/${id}`;
    assert.strictEqual((await fetch(record, { headers: { Authorization: token } })).status, 404);
    assert.strictEqual((await fetch(record, { method: 'PATCH', headers: { Authorization: token, 'Content-Type': 'application/json' }, body: '{"settings":{}}' })).status, 403);
  });

  await t.test('the settings field holds five of the largest templates and homes', async () => {
    const small = await settings(b.cookie);
    assert.strictEqual(small.templates.length, 3, 'the examples, B never sent any');
    // 500 characters each, in bytes just under the 6000 that online.js allows. Homes of 4 bytes per character.
    const templates = Array.from({ length: 5 }, (_, i) => ({ name: 'é'.repeat(29) + i, text: 'é\n'.repeat(191) + '€'.repeat(118) }));
    assert.deepStrictEqual([templates[0].text.length, Buffer.byteLength(JSON.stringify(templates))], [500, 5996]);
    const homes = Array.from({ length: 5 }, (_, i) => ({ ...HOME, name: '😀'.repeat(29) + i, street: LONG }));
    const saved = await ask('PUT', '/app/settings', { cookie: b.cookie, body: { ...small, homes, templates } });
    assert.strictEqual(saved.status, 200, saved.text);
    assert.deepStrictEqual(await settings(b.cookie), { ...small, homes: homes.map(h => ({ ...h, exact: true })), templates });
    assert.strictEqual((await ask('PUT', '/app/settings', { cookie: b.cookie, body: small })).status, 200);
  });

  await t.test('logout', async () => {
    const out = await ask('POST', '/app/logout', { cookie: a.cookie });
    assert.strictEqual(out.status, 204);
    assert.match(out.headers['set-cookie'][0], /^\S+=; .*Max-Age=0/);
    assert.strictEqual((await ask('GET', '/app/data', { cookie: out.headers['set-cookie'][0].split(';')[0] })).status, 401);
    assert.strictEqual((await ask('POST', '/app/login', { body: { email: A, password: password + 'x' } })).status, 401);
    a = await session('/app/login', { email: A, password });
    before = (await ask('GET', '/app/data', { cookie: a.cookie })).json;
  });

  await t.test('after a restart, without a new sync: the same ads, settings and sessions', async () => {
    await stop(app);
    await start();
    assert.match(log, /^ready, 4 ads loaded$/m);
    assert.deepStrictEqual((await ask('GET', '/app/data', { cookie: a.cookie })).json, before);
    assert.strictEqual((await settings(b.cookie)).name, 'Bo');
  });

  await t.test('the export', async () => { // not export-users.js itself: that writes to the real export/
    const { superuser } = accounts({ pbUrl: pb.url, email: pb.su.identity, password: pb.su.password });
    const { file, count } = await exportUsers({ superuser, dir: path.join(pb.root, 'export') });
    const text = fs.readFileSync(file, 'utf8'), { users } = JSON.parse(text);
    assert.strictEqual(count, 2);
    assert.deepStrictEqual(users.map(u => [u.name, u.homes, u.minProfit, u.telegram]), [['Alex', [{ ...HOME, lat: 51.0987, lon: 3.7654, exact: true }], 150, false], ['Bo', [], 10, false]]);
    assert.doesNotMatch(text, /@/);
  });

  await t.test('PocketBase gone: the page still opens, the rest is 503, and no log ever held a secret', async () => {
    await pb.stop();
    assert.strictEqual((await ask('GET', '/')).status, 200);
    assert.deepStrictEqual((await ask('POST', '/app/login', { body: { email: A, password } })).json, { error: 'unavailable' });
    assert.match(log, /PocketBase: niet bereikbaar/);
    for (const s of ['@', password, invite, key, pb.su.password, a.cookie.split('=')[1], b.cookie.split('=')[1], 'straat', 'Alex', '51.09']) assert.ok(!log.includes(s), 'in the log: ' + s);
  });
});
