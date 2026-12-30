// The online handler on a random port, with made-up ads and stand-ins for PocketBase, the geocoder and Telegram.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const http = require('http');
const zlib = require('zlib');
const { online, config, hasHouseNumber, here } = require('./online');
const { snapshot } = require('./online/snapshot');
const { DEFAULTS } = require('./online/accounts');
const L = require('./lib');

const KEY = 'test-sync-key-of-at-least-32-characters';
const fail = (status, code) => Object.assign(new Error(code), { status, code });
const NOW = '2026-12-21T10:00:00.000Z';
const ad = (id, price, more) => ({ id, title: 'iPhone 13 128GB', description: 'werkt perfect', price, priceType: 'FIXED', city: 'Gent', lat: 51.05, lon: 3.72,
  url: `https://www.2dehands.be/v/${id}`, image: `https://images.2dehands.com/${id}?rule=ecg_mp_eps$_82.jpg`, posted: '2026-12-21', firstSeen: NOW, lastSeen: NOW, ...more });
const sync = more => ({ version: 1, lastScrape: NOW, listings: [ad('m1', 400), ad('m2', 420), ad('m3', 440), ad('m4', 200, { title: 'iPhone 13 128GB scherm kapot' })],
  parts: { 'iphone-13': { at: 1, screen: 25, battery: null, backglass: null, port: null, camera: null } }, history: { m1: [{ at: NOW, price: 450, priceType: 'FIXED' }, { at: NOW, price: 400, priceType: null }] }, ...more });
const pack = data => zlib.gzipSync(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));

// The snapshots collection of PocketBase, in memory.
function pocketbase() {
  const pb = { files: new Map(), calls: [], down: false };
  pb.superuser = async (path, { method = 'GET', body } = {}) => {
    pb.calls.push(`${method} ${path}`);
    if (pb.down) throw fail(503, 'unavailable');
    if (path === '/api/files/token') return Response.json({ token: 'file-token' });
    if (path.startsWith('/api/files/')) return path.endsWith('?token=file-token') ? new Response([...pb.files.values()][0]) : new Response('', { status: 404 });
    const id = path.split('/')[5] ?? body.get('id');
    if (method !== 'POST' && !pb.files.has(id)) return new Response('{}', { status: 404 });
    if (method !== 'GET') pb.files.set(id, Buffer.from(await body.get('data').arrayBuffer()));
    return Response.json({ id, data: 'snapshot_x1.json.gz' });
  };
  return pb;
}
const HOME = { name: 'Thuis', street: 'Veldstraat', postcode: '9000', country: 'BE' };
const SETTINGS = { name: 'An', onboarded: true, homes: [], minProfit: 60, alertMinProfit: 100, templates: [{ name: 'Kort', text: 'Dag, is de {model} er nog?' }] };

// Two users, an and bob; the session token is `<id>.x.y`. Every request gets the right Host, Origin and Content-Type unless told otherwise.
async function start(t, { publicUrl, ...deps } = {}) {
  const users = Object.fromEntries(['an', 'bob'].map(id => [id, { id, email: id + '@example.com', settings: structuredClone(SETTINGS) }]));
  const pb = pocketbase(), saw = { logins: 0, finds: [], mails: [], telegram: [] };
  const accounts = {
    login: async ({ email, password }) => { saw.logins++; await null; if (password !== 'goed') throw fail(401, 'login'); return { token: email.split('@')[0] + '.x.y', user: users[email.split('@')[0]] }; },
    signup: async ({ invite }) => { if (invite !== 'code') throw fail(400, 'invite'); return { token: 'an.x.y', user: users.an }; },
    me: async token => users[token.split('.')[0]] ?? null,
    forgot: async email => { saw.mails.push(email); },
    reset: async (token, password) => { if (token !== 'ok') throw fail(400, 'token'); },
    saveSettings: async (user, settings) => { users[user.id] = { ...user, settings }; return users[user.id]; },
  };
  const states = {}, connected = ['an', 'bob'];
  accounts.superuser = async path => { // the only thing online.js asks itself: who has a connected bot
    const query = new URL('http://x' + path).searchParams;
    assert.deepStrictEqual([path.split('?')[0], query.get('filter'), query.get('fields')], ['/api/collections/telegram/records', "chat != ''", 'expand.user.id,expand.user.settings']);
    return Response.json({ items: connected.map(id => ({ expand: { user: { id, settings: users[id].settings } } })) });
  };
  const places = { find: async q => { saw.finds.push(q); return q.street === 'Nergens' ? null : { lat: 50.8467, lon: 4.3525, exact: q.street !== 'Vaag', ...q.street === 'Vaag' && { suggestions: ['Vaagstraat'] } }; } };
  const telegram = {
    status: async user => states[user.id] ?? { state: 'off' },
    connect: async (user, token) => { if (token !== 'good') throw fail(400, 'token'); states[user.id] = { state: 'waiting', bot: 'x_bot', link: 'https://t.me/x_bot?start=1', token: 'SECRET', chat: 'SECRET' }; return states[user.id]; },
    check: async user => states[user.id] = { state: 'on', bot: 'x_bot', chat: 'SECRET' },
    disconnect: async user => { delete states[user.id]; return { state: 'off' }; },
    alert: async users => { saw.telegram.push(users); },
  };
  const server = http.createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address();
  publicUrl ??= `http://localhost:${port}`;
  const snap = snapshot({ superuser: pb.superuser });
  server.on('request', online({ publicUrl, syncKey: KEY, snapshot: snap, places, telegram, ...deps, accounts: { ...accounts, ...deps.accounts } }));

  // body: an object is sent as JSON, a Buffer as it is; `open` leaves the request unfinished.
  const ask = (method, path, { body, as, open, headers } = {}) => new Promise((resolve, reject) => {
    const h = { Host: new URL(publicUrl).host, ...method !== 'GET' && { Origin: publicUrl, 'Content-Type': 'application/json' }, ...as && { Cookie: `other=1; ${publicUrl.startsWith('https:') ? '__Host-' : ''}pd_session=${as}.x.y` }, ...headers };
    for (const k in h) if (h[k] === undefined) delete h[k];
    const req = http.request({ port, host: '127.0.0.1', method, path, agent: false, setHost: false, headers: h }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c)).on('end', () => {
        const raw = Buffer.concat(chunks), text = raw.toString();
        let json; try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, raw, text, json });
        req.destroy();
      });
    }).on('error', reject);
    if (body !== undefined) req.write(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    if (open) req.flushHeaders(); else req.end();
  });
  const send = (body, headers) => ask('POST', '/app/sync', { body, headers: { Origin: undefined, 'Content-Type': 'application/gzip', Authorization: `Bearer ${KEY}`, ...headers } });
  return { ask, send, pb, saw, users, snap, states };
}
const code = async answer => { const { status, json } = await answer; return [status, json?.error]; };

test('GET /app/me: 401 without a session, otherwise the user without coordinates or secrets', async t => {
  const { ask, users, states } = await start(t);
  const none = await ask('GET', '/app/me');
  assert.deepStrictEqual([none.status, none.json], [401, { mode: 'online' }]);
  assert.strictEqual((await ask('GET', '/app/me', { as: 'nobody' })).status, 401);
  users.an.settings.homes = [{ ...HOME, lat: 51.0543, lon: 3.7174, exact: true }];
  users.an.key = 'SECRET';
  states.an = { state: 'on', bot: 'x_bot', token: 'SECRET', chat: 'SECRET', code: 'SECRET' };
  const me = await ask('GET', '/app/me', { as: 'an' });
  assert.deepStrictEqual([me.status, me.json], [200, { mode: 'online', user: { email: 'an@example.com', settings: { ...SETTINGS, homes: [{ ...HOME, exact: true }] }, telegram: { state: 'on', bot: 'x_bot' } } }]);
  assert.doesNotMatch(me.text, /51\.0543|3\.7174|SECRET/);
});

test('signup, login, logout: the cookie', async t => {
  const { ask } = await start(t, { publicUrl: 'https://deals.example' });
  const signup = await ask('POST', '/app/signup', { body: { email: 'an@example.com', password: 'x', invite: 'code' } });
  assert.strictEqual(signup.status, 201);
  assert.strictEqual(signup.json.user.email, 'an@example.com');
  assert.deepStrictEqual(signup.headers['set-cookie'], ['__Host-pd_session=an.x.y; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000; Secure']);
  assert.deepStrictEqual(await code(ask('POST', '/app/signup', { body: { invite: 'no' } })), [400, 'invite']);
  const login = await ask('POST', '/app/login', { body: { email: 'bob@example.com', password: 'goed' } });
  assert.deepStrictEqual([login.status, login.json.user.email], [200, 'bob@example.com']);
  const wrong = await ask('POST', '/app/login', { body: { email: 'bob@example.com', password: 'fout' } });
  assert.deepStrictEqual([wrong.status, wrong.json, wrong.headers['set-cookie']], [401, { error: 'login' }, undefined]);
  const out = await ask('POST', '/app/logout');
  assert.deepStrictEqual([out.status, out.headers['set-cookie']], [204, ['__Host-pd_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure']]);
  t.mock.method(console, 'error', () => {});
  const { ask: broken } = await start(t, { telegram: { status: async () => { throw fail(503, 'unavailable'); } } });
  const failed = await broken('POST', '/app/login', { body: { email: 'an@example.com', password: 'goed' } });
  assert.deepStrictEqual([failed.status, failed.headers['set-cookie']], [503, undefined]);
  assert.strictEqual((await broken('POST', '/app/signup', { body: { invite: 'code' } })).status, 201, 'a new user has no bot to ask about');
  // A cookie that another site on the parent domain planted: browsers let only this host itself set a __Host- cookie.
  const me = Cookie => ask('GET', '/app/me', { headers: { Cookie } });
  assert.strictEqual((await me('pd_session=bob.x.y; __Host-pd_session=an.x.y')).json.user.email, 'an@example.com');
  assert.strictEqual((await me('pd_session=bob.x.y')).status, 401);
  const { ask: local } = await start(t);
  assert.doesNotMatch((await local('POST', '/app/login', { body: { email: 'an@example.com', password: 'goed' } })).headers['set-cookie'][0], /Secure/);
});

test('forgot and reset', async t => {
  const { ask, saw } = await start(t);
  const forgot = email => ask('POST', '/app/forgot', { body: { email } });
  const known = await forgot('an@example.com'), unknown = await forgot('nobody@example.com');
  assert.deepStrictEqual([known.status, known.text], [202, '']);
  assert.deepStrictEqual([unknown.status, unknown.text], [202, '']);
  assert.strictEqual((await forgot(' AN@example.com ')).status, 202);
  assert.strictEqual((await forgot('an@example.com')).status, 202);
  assert.deepStrictEqual(await code(forgot('an@example.com')), [429, 'throttle']);
  assert.strictEqual(saw.mails.length, 4);
  assert.strictEqual((await ask('POST', '/app/reset', { body: { token: 'ok', password: 'x' } })).status, 204);
  assert.deepStrictEqual(await code(ask('POST', '/app/reset', { body: { token: 'no' } })), [400, 'token']);
});

test('throttle: 10 failed logins per address in 15 minutes, also when sent at the same time', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { ask, saw } = await start(t);
  const login = (email, password = 'fout') => ask('POST', '/app/login', { body: { email, password } }).then(r => r.status);
  for (let i = 0; i < 12; i++) assert.strictEqual(await login('bob@example.com', 'goed'), 200); // good ones do not count
  const all = await Promise.all(Array.from({ length: 15 }, () => login('an@example.com')));
  assert.deepStrictEqual([all.filter(s => s === 401).length, all.filter(s => s === 429).length], [10, 5]);
  assert.strictEqual(await login('AN@example.com ', 'goed'), 429);
  assert.strictEqual(await login('bob@example.com', 'goed'), 200);
  assert.strictEqual(saw.logins, 23);
  t.mock.timers.tick(15 * 60e3);
  assert.strictEqual(await login('an@example.com', 'goed'), 200);
});

test('throttle: 60 calls a minute for all visitors together, PocketBase asleep does not count as a failed login', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { ask } = await start(t, { accounts: { login: async () => { throw fail(503, 'unavailable'); } } });
  const login = email => code(ask('POST', '/app/login', { body: { email, password: 'x' } }));
  for (let i = 0; i < 60; i++) assert.deepStrictEqual(await login(i < 20 ? 'an@example.com' : i + '@example.com'), [503, 'unavailable']);
  assert.deepStrictEqual(await login('new@example.com'), [429, 'throttle']);
  assert.deepStrictEqual(await code(ask('POST', '/app/reset', { body: {} })), [429, 'throttle']);
  t.mock.timers.tick(60e3);
  assert.deepStrictEqual(await login('new@example.com'), [503, 'unavailable']);
});

test('every request needs our Host, every change our Origin and JSON', async t => {
  const log = t.mock.method(console, 'error', () => {});
  const { ask } = await start(t, { publicUrl: 'https://deals.example' });
  for (const Host of ['evil.example', 'deals.example:444', 'deals.example.evil.example', 'localhost', '127.0.0.1']) {
    for (const path of ['/', '/app/me']) assert.deepStrictEqual(await code(ask('GET', path, { headers: { Host, 'X-Forwarded-Host': 'deals.example' } })), [403, 'host'], Host + path);
  }
  assert.match(log.mock.calls[0].arguments[0], /Host is "evil\.example", X-Forwarded-Host is "deals\.example", PUBLIC_URL says deals\.example/);
  await ask('GET', '/', { headers: { Host: 'x'.repeat(5000) } });
  assert.strictEqual(log.mock.callCount(), 5, 'each strange Host once, and at most five');
  assert.strictEqual((await ask('GET', '/', { headers: { Host: 'DEALS.example' } })).status, 200);
  for (const [method, path] of [['POST', '/app/login'], ['POST', '/app/logout'], ['PUT', '/app/settings'], ['POST', '/app/telegram'], ['POST', '/app/telegram/check'], ['DELETE', '/app/telegram']]) {
    for (const Origin of [undefined, 'null', 'http://deals.example', 'https://evil.example', 'https://deals.example.evil.example']) {
      assert.deepStrictEqual(await code(ask(method, path, { as: 'an', headers: { Origin } })), [403, 'origin'], `${path} ${Origin}`);
    }
    if (method !== 'DELETE') for (const type of [undefined, 'text/plain', 'application/jsonp']) {
      assert.deepStrictEqual(await code(ask(method, path, { as: 'an', headers: { 'Content-Type': type } })), [415, 'type'], `${path} ${type}`);
    }
  }
});

test('on the home network: every address of this PC, with the Origin that goes with it, and no other', async t => {
  t.mock.method(console, 'error', () => {});
  const { ask } = await start(t, { lan: true });
  for (const Host of ['192.168.4.148:3000', 'localhost:3000', '127.0.0.1:3000']) {
    assert.strictEqual((await ask('GET', '/', { headers: { Host } })).status, 200, Host);
    const out = await ask('POST', '/app/logout', { as: 'an', headers: { Host, Origin: 'http://' + Host } });
    assert.ok(out.status < 300, Host);
    assert.doesNotMatch(String(out.headers['set-cookie']), /Secure|__Host-/); // a phone would drop it over http
    for (const Origin of [undefined, 'http://evil.example', 'http://192.168.4.9:3000', 'https://' + Host]) assert.deepStrictEqual(await code(ask('POST', '/app/logout', { as: 'an', headers: { Host, Origin } })), [403, 'origin'], `${Host} ${Origin}`);
  }
  for (const Host of ['evil.example', '8.8.8.8:3000', 'evil.ts.net']) assert.deepStrictEqual(await code(ask('GET', '/', { headers: { Host } })), [403, 'host'], Host);
});

test('request bodies: size, JSON and shape', async t => {
  const { ask } = await start(t);
  const login = (body, headers) => code(ask('POST', '/app/login', { body, headers }));
  assert.deepStrictEqual(await login({ email: 'an@example.com', password: 'x'.repeat(10240) }), [413, 'size']); // chunked: counted while reading
  assert.deepStrictEqual(await code(ask('POST', '/app/login', { open: true, headers: { 'Content-Length': 10241 } })), [413, 'size']); // refused before a byte is sent
  for (const body of ['', '{', 'null', '[]', '1', '"x"']) assert.deepStrictEqual(await login(body), [400, 'json'], body);
  for (const email of [null, 5, {}, ['an@example.com'], undefined]) assert.ok([401, 500].includes((await login({ email, password: 'fout' }))[0]));
});

test('routes that do not exist here, methods, and static files', async t => {
  const { ask } = await start(t);
  for (const [method, path] of [['POST', '/app/scrape'], ['GET', '/app/scrape'], ['GET', '/app/login'], ['GET', '/app/sync'], ['GET', '/app/nope'], ['GET', '/app/'], ['PUT', '/app/data'], ['DELETE', '/app/me']]) {
    assert.deepStrictEqual(await code(ask(method, path, { as: 'an' })), [404, 'route'], method + path);
  }
  assert.strictEqual((await ask('POST', '/')).status, 405);
  assert.strictEqual((await ask('GET', '/%zz')).status, 400);
  for (const path of ['/online.js', '/package.json', '/..%2fpackage.json', '/online/accounts.js', '/docs/ONLINE.md', '/api/data']) assert.strictEqual((await ask('GET', path)).status, 404, path);
  const page = await ask('GET', '/');
  assert.deepStrictEqual([page.status, page.headers['content-type'], page.headers['cache-control']], [200, 'text/html; charset=utf-8', 'no-cache']);
});

test('headers: security everywhere, no-store on every /app answer, HSTS only with https', async t => {
  const { ask, send } = await start(t);
  for (const r of [await ask('GET', '/'), await ask('GET', '/app/me'), await ask('GET', '/app/me', { as: 'an' }), await ask('GET', '/app/data', { as: 'an' }), await ask('GET', '/app/history?id=m1', { as: 'an' }), await ask('GET', '/app/nope'),
    await ask('GET', '/app/me', { headers: { Host: 'evil.example' } }), await ask('POST', '/app/logout'), await send(pack(sync())), await send('x', { Authorization: 'x' })]) {
    assert.strictEqual(r.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(r.headers['referrer-policy'], 'same-origin');
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.strictEqual(r.headers['strict-transport-security'], undefined);
    if (!/html/.test(r.headers['content-type'])) assert.strictEqual(r.headers['cache-control'], 'no-store');
  }
  const { ask: secure } = await start(t, { publicUrl: 'https://deals.example' });
  assert.strictEqual((await secure('GET', '/')).headers['strict-transport-security'], 'max-age=31536000');
});

test('the policy knows every inline script and handler of the page', async t => {
  const { ask } = await start(t);
  const page = await ask('GET', '/'), scripts = page.headers['content-security-policy'].split('; ').find(d => d.startsWith('script-src '));
  const hash = s => `'sha256-${crypto.createHash('sha256').update(s).digest('base64')}'`;
  assert.ok(scripts.startsWith("script-src 'self' 'sha256-") && !scripts.includes('unsafe-inline'));
  const html = page.text.replace(/\r\n/g, '\n'), theme = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  assert.ok(scripts.includes(hash(theme)));
  for (const [, code] of html.matchAll(/ on(?:load|click)="([^"]*)"/g)) assert.ok(scripts.includes(hash(code)) && scripts.includes("'unsafe-hashes'"), code);
});

test('settings: what is refused', async t => {
  const { ask, users, saw } = await start(t);
  const put = body => code(ask('PUT', '/app/settings', { as: 'an', body }));
  assert.deepStrictEqual(await code(ask('PUT', '/app/settings', { body: SETTINGS })), [401, 'login']);
  const home = more => ({ ...SETTINGS, homes: [{ ...HOME, ...more }] });
  for (const bad of [{}, { ...SETTINGS, name: 'x'.repeat(41) }, { ...SETTINGS, name: null }, { ...SETTINGS, onboarded: 1 }, { ...SETTINGS, homes: {} }, { ...SETTINGS, homes: [null] }, { ...SETTINGS, homes: ['x'] },
    { ...SETTINGS, minProfit: -1 }, { ...SETTINGS, minProfit: 2001 }, { ...SETTINGS, minProfit: 60.5 }, { ...SETTINGS, minProfit: '60' }, { ...SETTINGS, alertMinProfit: null },
    { ...SETTINGS, homes: Array.from({ length: 6 }, (_, i) => ({ ...HOME, name: 'h' + i })) }, { ...SETTINGS, homes: [HOME, { ...HOME, name: ' Thuis ' }] },
    home({ name: ' ' }), home({ name: 'x'.repeat(31) }), home({ street: 'x' }), home({ street: 'x'.repeat(81) }), home({ street: 5 }), home({ country: 'US' }), home({ country: '__proto__' }), home({ country: undefined }),
    home({ postcode: '900' }), home({ postcode: '0900' }), home({ postcode: 9000 }), home({ postcode: '9000 AB' }), home({ country: 'NL', postcode: '1234' }), home({ country: 'FR', postcode: '7500' }), home({ country: 'DE', postcode: '1011a' })]) {
    assert.deepStrictEqual(await put(bad), [400, 'settings'], JSON.stringify(bad));
  }
  const number = await ask('PUT', '/app/settings', { as: 'an', body: { ...SETTINGS, homes: [HOME, { ...HOME, name: 'Werk', street: 'Kerkstraat 12' }] } });
  assert.deepStrictEqual([number.status, number.json], [400, { error: 'housenumber', home: 1 }]);
  assert.deepStrictEqual([saw.finds, users.an.settings], [[], SETTINGS]);
});

test('settings: message templates', async t => {
  const { ask, users, saw } = await start(t);
  const put = templates => ask('PUT', '/app/settings', { as: 'an', body: { ...SETTINGS, templates } }); // undefined is left out of the JSON
  const one = { name: 'Bod', text: 'Hallo' }, list = (n, more) => Array.from({ length: n }, () => ({ ...one, ...more }));
  // 5 x 500 euro signs are 7500 bytes: too much to store, yet a form that is small enough to be read.
  for (const bad of [null, {}, 'x', [null], ['x'], [{ name: 'Bod' }], [{ text: 'Hallo' }], list(6), list(1, { name: ' ' }), list(1, { name: 'x'.repeat(31) }), list(1, { name: 5 }),
    list(1, { text: ' \r\n ' }), list(1, { text: 'x'.repeat(501) }), list(1, { text: 5 }), list(5, { text: '€'.repeat(500) })]) {
    assert.deepStrictEqual(await code(put(bad)), [400, 'settings'], JSON.stringify(bad).slice(0, 80));
  }
  assert.deepStrictEqual(users.an.settings, SETTINGS);

  const saved = await put([{ name: '  Bod   doen ', text: ' Dag,\r\n\r\nis  {prijs} oké?\n ', extra: 1 }, { name: '😀'.repeat(30), text: '😀'.repeat(500) }]);
  const clean = [{ name: 'Bod doen', text: 'Dag,\n\nis  {prijs} oké?' }, { name: '😀'.repeat(30), text: '😀'.repeat(500) }];
  assert.deepStrictEqual([saved.status, saved.json.user.settings.templates, users.an.settings.templates], [200, clean, clean]);
  assert.deepStrictEqual((await ask('GET', '/app/me', { as: 'an' })).json.user.settings.templates, clean);
  const old = await put(undefined); // an older open tab
  assert.deepStrictEqual([old.status, old.json.user.settings.templates, users.an.settings.templates], [200, clean, clean]);
  assert.strictEqual((await put(list(5))).status, 200);
  for (const templates of [[], undefined]) assert.deepStrictEqual((await put(templates)).json.user.settings.templates, []);
  assert.deepStrictEqual(saw.finds, []);

  const examples = await put(DEFAULTS.templates); // what the page sends back for someone who never changed them
  assert.deepStrictEqual(examples.json.user.settings.templates, DEFAULTS.templates);
});

test('settings: no alerts below the minimum profit, those ads are no deals', async t => {
  const { ask } = await start(t);
  const { json } = await ask('PUT', '/app/settings', { as: 'an', body: { ...SETTINGS, minProfit: 200, alertMinProfit: 100 } });
  assert.deepStrictEqual([json.user.settings.minProfit, json.user.settings.alertMinProfit], [200, 200]);
});

test('house numbers', () => {
  for (const s of ['Kerkstraat 12', 'Kerkstraat 12a', 'Kerkstraat 12 A', 'Kerkstraat 12-14', 'Kerkstraat 12/3', 'Kerkstraat 12 bus 3', 'Kerkstraat 12, bte 3', 'Kerkstraat 12 bis', 'Kerkstraat 12.', 'Kerkstraat, 12', 'Kerkstraat12', 'Rue du 11 Novembre 5', 'Plein 1940-1945 7', '12, rue de la Loi', '12 Rue de la Loi']) assert.ok(hasHouseNumber(s), s);
  for (const s of ['Kerkstraat', 'Plein 1940-1945', 'Plein 1944', 'Rue du 11 Novembre', 'Place du 8 Mai 1945', 'Avenue 1914-18', 'Rue Albert 1er', '1 Meistraat', '2e Dwarsstraat', 'Straße des 17. Juni', 'Karel V-laan']) assert.ok(!hasHouseNumber(s), s);
  const t = performance.now();
  for (const s of ['1'.repeat(80) + '!', ('1 bus b').repeat(11) + '!', '1/'.repeat(40) + '!', 'b1'.repeat(40) + '!']) hasHouseNumber(s);
  assert.ok(performance.now() - t < 50);
});

test('settings: only new and changed homes are looked up, and nothing is saved when one is unknown', async t => {
  const { ask, users, saw } = await start(t);
  const put = homes => ask('PUT', '/app/settings', { as: 'an', body: { ...SETTINGS, homes, extra: 1 } });
  const first = await put([{ ...HOME, lat: 1, lon: 2, exact: false, extra: 1 }, { name: 'Oma', street: '  Vaag ', postcode: '1234ab', country: 'NL' }, { ...HOME, name: 'Lux', postcode: 'L-1648', country: 'LU' }]);
  assert.strictEqual(first.status, 200);
  assert.deepStrictEqual(first.json.user.settings, { ...SETTINGS, homes: [{ ...HOME, exact: true }, { name: 'Oma', street: 'Vaag', postcode: '1234 AB', country: 'NL', exact: false, suggestions: ['Vaagstraat'] }, { ...HOME, name: 'Lux', postcode: '1648', country: 'LU', exact: true }] });
  assert.deepStrictEqual(saw.finds, [{ street: 'Veldstraat', postcode: '9000', country: 'BE' }, { street: 'Vaag', postcode: '1234 AB', country: 'NL' }, { street: 'Veldstraat', postcode: '1648', country: 'LU' }]); // no name, no email
  assert.deepStrictEqual(users.an.settings.homes[0], { ...HOME, lat: 50.8467, lon: 4.3525, exact: true }); // coordinates of the browser are ignored
  assert.ok(!('suggestions' in users.an.settings.homes[1]), 'suggestions are not saved');
  assert.strictEqual((await put([{ ...HOME, name: 'Huis' }])).status, 200);
  assert.strictEqual(saw.finds.length, 3); // a new name is not a new address
  const before = users.an.settings, unknown = await put([{ ...HOME, name: 'Huis' }, { ...HOME, street: 'Nergens' }]);
  assert.deepStrictEqual([unknown.status, unknown.json, users.an.settings], [400, { error: 'address', home: 1 }, before]);
  assert.strictEqual(users.bob.settings.homes.length, 0);
});

test('settings: 10 address-changing saves per user per hour; a geocoder that is down does not count', async t => {
  let down = true;
  const { ask } = await start(t, { places: { find: async () => { if (down) throw fail(503, 'geocoder'); return { lat: 51, lon: 4, exact: true }; } } });
  let n = 0;
  const put = (as, street = 'Straat ' + 'x'.repeat(++n)) => code(ask('PUT', '/app/settings', { as, body: { ...SETTINGS, homes: [{ ...HOME, street }] } }));
  for (let i = 0; i < 11; i++) assert.deepStrictEqual(await put('an'), [503, 'geocoder']);
  down = false;
  for (let i = 0; i < 10; i++) assert.deepStrictEqual(await put('an'), [200, undefined]);
  assert.deepStrictEqual(await put('an'), [429, 'throttle']);
  assert.deepStrictEqual(await put('an', 'Straat ' + 'x'.repeat(n)), [429, 'throttle']);
  assert.deepStrictEqual(await code(ask('PUT', '/app/settings', { as: 'an', body: { ...SETTINGS, minProfit: 5 } })), [200, undefined]); // no address in it
  assert.deepStrictEqual(await put('bob'), [200, undefined]);
});

test('Telegram: connect, check, disconnect; 10 tokens per user per hour', async t => {
  const { ask } = await start(t);
  const connect = (as, token) => ask('POST', '/app/telegram', { as, body: { token } });
  const waiting = await connect('an', 'good');
  assert.deepStrictEqual([waiting.status, waiting.json.user.telegram], [200, { state: 'waiting', bot: 'x_bot', link: 'https://t.me/x_bot?start=1' }]);
  assert.doesNotMatch(waiting.text, /SECRET/);
  assert.deepStrictEqual((await ask('POST', '/app/telegram/check', { as: 'an' })).json.user.telegram, { state: 'on', bot: 'x_bot' });
  assert.deepStrictEqual((await ask('DELETE', '/app/telegram', { as: 'an', headers: { 'Content-Type': undefined } })).json.user.telegram, { state: 'off' });
  for (let i = 0; i < 9; i++) assert.deepStrictEqual(await code(connect('an', 'bad')), [400, 'token']);
  assert.deepStrictEqual(await code(connect('an', 'good')), [429, 'throttle']);
  assert.strictEqual((await connect('bob', 'good')).status, 200);
  for (const [method, path] of [['POST', '/app/telegram'], ['POST', '/app/telegram/check'], ['DELETE', '/app/telegram']]) assert.deepStrictEqual(await code(ask(method, path)), [401, 'login']);
});

// The routes on top of messages(), which has its own tests.
function inbox(more) {
  const saw = [], linked = new Set(['an']);
  const note = name => async (user, ...rest) => { saw.push([name, user.id, ...rest.filter(r => typeof r !== 'function')]); return name; };
  return { saw, linked: user => linked.has(user.id), state: user => ({ state: linked.has(user.id) ? 'linked' : 'off' }), unlink: user => { linked.delete(user.id); },
    link: async (user, exists) => { saw.push(['link', user.id, await exists()]); return { state: 'waiting' }; },
    list: note('list'), chat: note('chat'), markRead: note('markRead'), send: note('send'), start: note('start'), ...more };
}
const MESSAGES = [['POST', '/app/messages/link'], ['GET', '/app/messages/link'], ['DELETE', '/app/messages/link'], ['GET', '/app/messages'], ['GET', '/app/messages/chat?id=a'], ['POST', '/app/messages/read'], ['POST', '/app/messages/send'], ['POST', '/app/messages/start']];

test('without messages the inbox does not exist', async t => {
  const { ask } = await start(t);
  for (const [method, path] of MESSAGES) assert.deepStrictEqual(await code(ask(method, path, { as: 'an', body: method === 'POST' ? {} : undefined })), [404, 'route'], method + path);
  assert.ok(!('messages' in (await ask('GET', '/app/me', { as: 'an' })).json.user));
});

test('every answer with a user says whether 2dehands is linked, and whether the request comes from this PC', async t => {
  const { ask } = await start(t, { messages: inbox(), lan: true });
  const bob = { email: 'bob@example.com', password: 'goed' };
  for (const [as, method, path, body] of [['an', 'GET', '/app/me'], ['an', 'POST', '/app/signup', { invite: 'code' }], ['bob', 'POST', '/app/login', bob], ['an', 'PUT', '/app/settings', SETTINGS],
    ['an', 'POST', '/app/telegram', { token: 'good' }], ['bob', 'POST', '/app/telegram/check'], ['an', 'DELETE', '/app/telegram']]) {
    const r = await ask(method, path, { as, body });
    assert.deepStrictEqual(r.json.user.messages, { linked: as === 'an', here: true }, method + path);
  }
  for (const headers of [{ 'X-Forwarded-For': '100.64.0.9' }, { 'X-Forwarded-Proto': 'https' }, { Forwarded: 'for=100.64.0.9' }, { 'Tailscale-User-Login': 'x' }]) {
    assert.strictEqual((await ask('GET', '/app/me', { as: 'an', headers })).json.user.messages.here, false);
    assert.deepStrictEqual(await code(ask('POST', '/app/messages/link', { as: 'bob', headers })), [403, 'here']);
  }
});

test('here: only a loopback address', () => {
  for (const [remoteAddress, yes] of [['127.0.0.1', true], ['127.8.8.8', true], ['::1', true], ['::ffff:127.0.0.1', true], ['192.168.4.9', false], ['::ffff:192.168.4.9', false], ['100.64.0.9', false], ['fe80::1', false], ['::127.0.0.1', false], [undefined, false]]) {
    assert.strictEqual(here({ socket: { remoteAddress }, headers: {} }), yes, remoteAddress);
  }
});

test('the inbox: every route needs a session, our Origin and JSON, and works for the own user only', async t => {
  const messages = inbox(), { ask } = await start(t, { messages });
  for (const [method, path] of MESSAGES) {
    assert.deepStrictEqual(await code(ask(method, path)), [401, 'login'], method + path);
    if (method !== 'GET') assert.deepStrictEqual(await code(ask(method, path, { as: 'an', headers: { Origin: 'http://evil.example' } })), [403, 'origin']);
    if (method === 'POST') assert.deepStrictEqual(await code(ask(method, path, { as: 'an', headers: { 'Content-Type': 'text/plain' } })), [415, 'type']);
  }
  assert.deepStrictEqual(messages.saw, []);
  const link = await ask('POST', '/app/messages/link', { as: 'bob', body: {} });
  assert.deepStrictEqual([link.status, link.json], [202, { state: 'waiting' }]);
  assert.deepStrictEqual((await ask('GET', '/app/messages/link', { as: 'an' })).json, { state: 'linked' });
  const gone = await ask('DELETE', '/app/messages/link', { as: 'an', headers: { 'Content-Type': undefined } });
  assert.deepStrictEqual([gone.status, gone.json.user.email, gone.json.user.messages], [200, 'an@example.com', { linked: false, here: true }]);
  assert.strictEqual((await ask('GET', '/app/messages', { as: 'an' })).json, 'list');
  assert.strictEqual((await ask('GET', '/app/messages/chat?id=a%3Ab', { as: 'an' })).json, 'chat');
  for (const [path, body] of [['read', { id: 'a:b' }], ['send', { id: 'a:b', text: 'Hoi' }]]) {
    const r = await ask('POST', '/app/messages/' + path, { as: 'an', body });
    assert.deepStrictEqual([r.status, r.text], [204, '']);
  }
  assert.deepStrictEqual(messages.saw, [['link', 'bob', true], ['list', 'an'], ['chat', 'an', 'a:b'], ['markRead', 'an', 'a:b'], ['send', 'an', 'a:b', 'Hoi']]);
  const first = await ask('POST', '/app/messages/start', { as: 'bob', body: { listingId: 'm1', text: 'Hoi' } });
  assert.deepStrictEqual([first.status, first.json, messages.saw.at(-1)], [200, 'start', ['start', 'bob', 'm1', 'Hoi']]);
});

test('messages: 10 per minute per user; a refused text does not count, an unsure one does', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  t.mock.method(console, 'error', () => {});
  const { ask } = await start(t, { messages: inbox({ send: async (user, id, text) => { if (text !== 'ok') throw text ? fail(503, text) : fail(400, 'message'); } }) });
  const send = (text, as = 'an') => code(ask('POST', '/app/messages/send', { as, body: { id: 'a', text } }));
  for (let i = 0; i < 12; i++) assert.deepStrictEqual(await send(''), [400, 'message']);
  for (let i = 0; i < 10; i++) assert.deepStrictEqual(await send(i % 2 ? 'ok' : 'unsure'), i % 2 ? [204, undefined] : [503, 'unsure']);
  assert.deepStrictEqual(await send('ok'), [429, 'throttle']);
  assert.deepStrictEqual(await send('ok', 'bob'), [204, undefined]);
  t.mock.timers.tick(60e3);
  assert.deepStrictEqual(await send('ok'), [204, undefined]);
});

test('messages: a first message counts for the same 10, unless its text is refused or there is a chat already', async t => {
  t.mock.method(console, 'error', () => {});
  const { ask } = await start(t, { messages: inbox({ start: async (user, id, text) => { if (text !== 'ok') throw fail({ message: 400, exists: 409 }[text] ?? 503, text); return { id: null }; } }) });
  const first = (text, as = 'an') => code(ask('POST', '/app/messages/start', { as, body: { listingId: 'm1', text } }));
  for (let i = 0; i < 6; i++) assert.deepStrictEqual([await first('message'), await first('exists')], [[400, 'message'], [409, 'exists']]);
  assert.strictEqual((await ask('POST', '/app/messages/send', { as: 'an', body: { id: 'a', text: 'ok' } })).status, 204);
  for (let i = 0; i < 9; i++) assert.deepStrictEqual(await first(['ok', 'unsure', 'refused'][i % 3]), [[200, undefined], [503, 'unsure'], [503, 'refused']][i % 3]);
  assert.deepStrictEqual(await first('ok'), [429, 'throttle']);
  assert.strictEqual((await ask('POST', '/app/messages/send', { as: 'an', body: { id: 'a', text: 'ok' } })).status, 429);
  assert.deepStrictEqual(await first('ok', 'bob'), [200, undefined]);
});

test('sync, then data and history: the numbers of evaluate() with the settings of this user', async t => {
  const { ask, send, users, pb } = await start(t);
  const empty = await ask('GET', '/app/data', { as: 'an' });
  assert.deepStrictEqual(empty.json, { lastScrape: null, running: false, listings: [], config: { homes: [], minProfit: 60, sellFactor: L.CONFIG.sellFactor, alertMinProfit: 100 } });
  const ok = await send(pack(sync()));
  assert.deepStrictEqual([ok.status, ok.text], [204, '']);

  users.an.settings = { ...SETTINGS, homes: [{ ...HOME, lat: 50.8467, lon: 4.3525, exact: true }], minProfit: 150, alertMinProfit: 180 };
  const an = await ask('GET', '/app/data', { as: 'an' });
  const cfg = { homes: { Thuis: { lat: 50.8467, lon: 4.3525 } }, minProfit: 150, sellFactor: L.CONFIG.sellFactor };
  assert.deepStrictEqual(an.json, { lastScrape: NOW, running: false, listings: L.evaluate(sync().listings, sync().parts, cfg), config: { homes: ['Thuis'], minProfit: 150, sellFactor: L.CONFIG.sellFactor, alertMinProfit: 180 } });
  assert.doesNotMatch(an.text, /50\.8467|4\.3525/);
  const bob = await ask('GET', '/app/data', { as: 'bob' });
  assert.deepStrictEqual([bob.json.config.minProfit, bob.json.listings[0].rides], [60, {}]);
  assert.strictEqual((await ask('GET', '/app/data', { as: 'an' })).text, an.text);
  const zipped = await ask('GET', '/app/data', { as: 'an', headers: { 'Accept-Encoding': 'gzip' } });
  assert.deepStrictEqual([zipped.headers['content-encoding'], zlib.gunzipSync(zipped.raw).toString()], ['gzip', an.text]);

  users.an.settings = { ...users.an.settings, minProfit: 10 };
  assert.strictEqual((await ask('GET', '/app/data', { as: 'an' })).json.config.minProfit, 10); // new settings
  await send(pack(sync({ listings: [ad('m9', 100)] })));
  assert.deepStrictEqual((await ask('GET', '/app/data', { as: 'an' })).json.listings.map(l => l.id), ['m9']); // new ads
  assert.strictEqual(pb.files.size, 1);

  assert.deepStrictEqual((await ask('GET', '/app/history?id=m1', { as: 'an' })).json, sync().history.m1);
  for (const id of ['?id=nope', '?id=__proto__', '?id=constructor', '']) assert.deepStrictEqual((await ask('GET', '/app/history' + id, { as: 'an' })).json, []);
  for (const path of ['/app/data', '/app/history?id=m1']) assert.deepStrictEqual(await code(ask('GET', path)), [401, 'login']);
});

test('one calculation per user until something changes, for at most 20 users', async t => {
  const appraise = t.mock.method(L, 'appraise'), id = i => 'u' + i;
  const { ask, send } = await start(t, { accounts: { me: async token => ({ id: token.split('.')[0], email: 'x@example.com', settings: SETTINGS }) } });
  await send(pack(sync()));
  appraise.mock.resetCalls();
  await Promise.all(Array.from({ length: 5 }, () => ask('GET', '/app/data', { as: id(0) })));
  assert.strictEqual(appraise.mock.callCount(), 1);
  for (let i = 1; i <= 20; i++) await ask('GET', '/app/data', { as: id(i) });
  assert.strictEqual(appraise.mock.callCount(), 21);
  await ask('GET', '/app/data', { as: id(20) });
  assert.strictEqual(appraise.mock.callCount(), 21);
  await ask('GET', '/app/data', { as: id(0) }); // the oldest had to make room
  assert.strictEqual(appraise.mock.callCount(), 22);
});

test('sync: afterwards every connected user is evaluated with the own settings, and a failure there is not the PC\'s', async t => {
  const { send, saw, users } = await start(t);
  users.an.settings = { ...SETTINGS, minProfit: 10, homes: [{ ...HOME, lat: 50.8467, lon: 4.3525, exact: true }] };
  users.bob.settings = {}; // older than the settings: the defaults
  assert.strictEqual((await send(pack(sync()))).status, 204);
  while (!saw.telegram.length) await new Promise(r => setTimeout(r, 5));
  const [an, bob] = saw.telegram[0];
  assert.deepStrictEqual([an.user, an.lastScrape, bob.user], [{ id: 'an', settings: users.an.settings }, NOW, { id: 'bob', settings: DEFAULTS }]);
  const cfg = { homes: { Thuis: { lat: 50.8467, lon: 4.3525 } }, minProfit: 10, sellFactor: L.CONFIG.sellFactor };
  assert.deepStrictEqual(JSON.parse(JSON.stringify(an.listings())), L.evaluate(sync().listings, sync().parts, cfg));
  assert.strictEqual(bob.listings()[0].goodBuy, an.listings()[0].goodBuy - 50);

  const log = t.mock.method(console, 'error', () => {});
  const broken = await start(t, { telegram: { alert: async () => { throw new Error('bot123:SECRET'); } } });
  assert.strictEqual((await broken.send(pack(sync()))).status, 204);
  while (!log.mock.callCount()) await new Promise(r => setTimeout(r, 5));
  assert.deepStrictEqual(log.mock.calls[0].arguments, ['alerts failed:', 'Error']);
});

test('sync: the key comes first, before a byte of the body', async t => {
  const { ask, send, snap } = await start(t);
  for (const Authorization of [undefined, KEY, 'Bearer ', 'Bearer ' + KEY + 'x', 'Bearer ' + KEY.slice(0, -1), 'Basic ' + KEY]) assert.deepStrictEqual(await code(send(pack(sync()), { Authorization })), [401, 'key'], Authorization);
  const waiting = await ask('POST', '/app/sync', { open: true, headers: { Authorization: 'Bearer no', 'Content-Length': 1000 } });
  assert.deepStrictEqual([waiting.status, waiting.headers.connection], [401, 'close']);
  assert.strictEqual(snap.get(), null);
});

test('sync: too large packed or unpacked', async t => {
  const { ask, send, snap } = await start(t);
  assert.deepStrictEqual(await code(ask('POST', '/app/sync', { open: true, headers: { Authorization: 'Bearer ' + KEY, 'Content-Length': 5 * 2 ** 20 + 1 } })), [413, 'size']);
  assert.deepStrictEqual(await code(send(crypto.randomBytes(5 * 2 ** 20 + 1))), [413, 'size']);
  const bomb = pack(Buffer.alloc(300 * 2 ** 20, ' ')); // 300 KB that unpacks to 300 MB
  global.gc?.();
  const before = process.memoryUsage().rss;
  assert.deepStrictEqual(await code(send(bomb)), [413, 'size']);
  assert.ok(process.memoryUsage().rss - before < 120 * 2 ** 20, 'unpacked too far');
  assert.strictEqual(snap.get(), null);
});

test('sync: data that is not valid is refused and the old ads stay', async t => {
  const { send, snap } = await start(t);
  await send(pack(sync()));
  const good = snap.get(), one = more => sync({ listings: [ad('m1', 1, more)] });
  for (const bad of ['no gzip', pack('{'), pack('null'), pack([]), pack(sync({ version: 2 })), pack(sync({ lastScrape: 'yesterday' })), pack(sync({ lastScrape: undefined })), pack(sync({ listings: {} })), pack(sync({ parts: [] })), pack(sync({ history: null })),
    pack(sync({ listings: [null] })), pack(one({ id: 5 })), pack(one({ id: 'a b' })), pack(one({ id: 'x'.repeat(33) })), pack(one({ title: null })), pack(one({ price: '5' })), pack(one({ price: -1 })), pack(one({ firstSeen: null })), pack(one({ lastSeen: '2026-13-45T00:00:00Z' })),
    pack(sync({ parts: { 'a/b': {} } })), pack(sync({ parts: { x: null } })), pack(sync({ history: { m1: {} } })), pack(sync({ history: { m1: [{ at: NOW, price: null }] } })), pack(sync()).subarray(0, 100)]) {
    assert.deepStrictEqual(await code(send(bad)), [400, 'data']);
  }
  assert.strictEqual(snap.get(), good);
});

test('sync: known fields only, bad links and unknown values become null', async t => {
  const { ask, send, snap } = await start(t);
  const raw = JSON.stringify(sync({ listings: [ad('__proto__', 300, { extra: 'x', url: 'javascript:alert(1)', image: 'http://images.2dehands.com/x', posted: null, priceType: '<b>', city: '', lat: 0, lon: 0, description: null, damage: 'x' })] }))
    .replace('"parts":{', '"parts":{"iphone-12":{"at":1,"screen":"5"},').replace('"history":{', '"history":{"__proto__":[{"at":"2026-12-21T10:00:00.000Z","price":1,"priceType":null,"polluted":true}],');
  assert.strictEqual((await send(pack(raw))).status, 204);
  assert.strictEqual({}.polluted, undefined);
  const { items: [l], parts } = snap.get();
  assert.deepStrictEqual(l, { id: '__proto__', title: 'iPhone 13 128GB', description: '', price: 300, priceType: null, city: null, lat: null, lon: null, url: null, image: null,
    posted: '2026-12-21', firstSeen: NOW, lastSeen: NOW, model: '13', storage: 128, damage: L.detectDamage('', '') });
  assert.deepStrictEqual({ ...parts['iphone-12'] }, { at: 1, screen: null, battery: null, backglass: null, port: null, camera: null });
  assert.strictEqual(parts.constructor, undefined);
  assert.strictEqual((await ask('GET', '/app/history?id=__proto__', { as: 'an' })).json.length, 1);
  for (const [url, kept] of [['https://www.2dehands.be/a', true], ['https://2dehands.be/a', true], ['https://evil2dehands.be/a', false], ['https://2dehands.be.evil.example/a', false], ['http://www.2dehands.be/a', false],
    ['https://www.2dehands.be@evil.example/a', false], ['https://x:y@www.2dehands.be/a', false], ['//www.2dehands.be/a', false], [5, false]]) {
    await send(pack(sync({ listings: [ad('m1', 1, { url })] })));
    assert.strictEqual(snap.get().items[0].url, kept ? url : null, url);
  }
});

test('the stored ads survive a restart, one record, and a newer sync wins from a slow start', async t => {
  const { send, pb, snap } = await start(t);
  await send(pack(sync()));
  await send(pack(sync({ listings: [ad('m7', 50)] })));
  assert.deepStrictEqual([...pb.files.keys()], ['phonedealsdata1']);
  const next = snapshot({ superuser: pb.superuser });
  await next.load();
  assert.deepStrictEqual(next.get().items, snap.get().items);
  await Promise.all([next.load(), next.receive(pack(sync({ listings: [] })))]);
  assert.deepStrictEqual(next.get().items, []);

  const none = snapshot({ superuser: pocketbase().superuser });
  await none.load();
  assert.strictEqual(none.get(), null);
  t.mock.method(console, 'error', () => {});
  pb.files.set('phonedealsdata1', Buffer.from('damaged'));
  const damaged = snapshot({ superuser: pb.superuser });
  await damaged.load(); // no reason to stay down: the next sync replaces it
  assert.strictEqual(damaged.get(), null);
  pb.down = true;
  await assert.rejects(damaged.load(), { status: 503 });
  assert.deepStrictEqual(await code(send(pack(sync({ listings: [ad('m8', 50)] })))), [503, 'unavailable']);
  assert.strictEqual(snap.get().items[0].id, 'm8'); // shown, although it could not be stored
});

test('a web page instead of an answer of PocketBase is a failure: nothing counts as stored or as empty', async t => {
  t.mock.method(console, 'error', () => {});
  const { ask, send, pb } = await start(t);
  await send(pack(sync()));
  const page = which => ({ superuser: (path, options) => path.includes(which) ? Promise.resolve(new Response('<html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })) : pb.superuser(path, options) });
  await assert.rejects(snapshot(page('/records/')).receive(pack(sync())), { status: 503 });
  for (const which of ['/records/', '/files/token', '/files/snapshots/']) await assert.rejects(snapshot(page(which)).load(), { status: 503 }, which);
  assert.strictEqual((await ask('GET', '/')).status, 200);
});

test('while PocketBase sleeps: files and the login screen work, the rest is 503', async t => {
  const { ask, send } = await start(t, { ready: () => false });
  assert.strictEqual((await ask('GET', '/')).status, 200);
  assert.strictEqual((await ask('GET', '/app/me')).status, 401);
  assert.strictEqual((await ask('POST', '/app/logout')).status, 204);
  for (const r of [ask('GET', '/app/me', { as: 'an' }), ask('GET', '/app/data', { as: 'an' }), ask('POST', '/app/login', { body: {} }), ask('PUT', '/app/settings', { as: 'an', body: SETTINGS }), send(pack(sync()))]) {
    assert.deepStrictEqual(await code(r), [503, 'unavailable']);
  }
});

test('an unexpected error answers 500 without details', async t => {
  t.mock.method(console, 'error', () => {});
  const { ask } = await start(t, { accounts: { me: async () => { throw new Error('secret detail'); } } });
  const r = await ask('GET', '/app/data', { as: 'an' });
  assert.deepStrictEqual([r.status, r.json], [500, { error: 'server' }]);
});

test('config: names every wrong variable, never a value', () => {
  const good = { PUBLIC_URL: 'https://deals.example', PORT: '3000', PB_SUPERUSER_EMAIL: 'a@example.com', PB_SUPERUSER_PASSWORD: 'x', INVITE_CODE: 'twelve chars', SYNC_KEY: KEY };
  assert.deepStrictEqual(config(good), { publicUrl: 'https://deals.example', port: 3000, pbUrl: 'https://deals.example', email: 'a@example.com', password: 'x', invite: 'twelve chars', syncKey: KEY });
  assert.strictEqual(config({ ...good, PB_URL: 'http://127.0.0.1:8090' }).pbUrl, 'http://127.0.0.1:8090');
  for (const [name, value] of [['PUBLIC_URL', 'https://deals.example/'], ['PUBLIC_URL', 'http://deals.example'], ['PUBLIC_URL', undefined], ['PORT', undefined], ['PORT', '70000'], ['PB_URL', 'http://pb.example'], ['PB_SUPERUSER_EMAIL', ''],
    ['PB_SUPERUSER_PASSWORD', undefined], ['INVITE_CODE', ''], ['INVITE_CODE', 'elevenchars'], ['INVITE_CODE', ' twelve chars'], ['SYNC_KEY', 'shortsecret'], ['SYNC_KEY', undefined]]) {
    assert.throws(() => config({ ...good, [name]: value }), e => e.message.includes(name) && !(value && e.message.includes(value)), `${name} ${value}`);
  }
  assert.throws(() => config({}), /PUBLIC_URL[\s\S]*PORT[\s\S]*SYNC_KEY/);
});
