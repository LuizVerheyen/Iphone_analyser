// telegram() against a made-up Telegram and a PocketBase in memory; the last test uses the real PocketBase. api.telegram.org is never reached.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { telegram } = require('./telegram');

const TOKEN = '123456789:' + 'Fake_token-'.repeat(4).slice(0, 35), OTHER = '987654321:' + 'Other-fake_'.repeat(4).slice(0, 35);
const CHAT = 5550001234;
const NOW = Date.now(), ago = min => new Date(NOW - min * 60e3).toISOString();
const user = (id, alertMinProfit = 100) => ({ id, email: id + '@example.test', settings: { homes: [], minProfit: 60, alertMinProfit } });
const ad = (id, profit, extra) => ({
  id, title: `iPhone 13 ${id}`, url: 'https://example.com/' + id, price: 200, city: 'Gent', modelLabel: 'iPhone 13', storage: 128, damage: { broken: false }, repairParts: [],
  firstSeen: ago(60), lastSeen: ago(1), profit, sellPrice: 400, goodBuy: 300, deal: true, rides: {}, ...extra,
});
const code = (status, code) => e => e.status === status && e.code === code && clean(e.message);
const clean = s => ![TOKEN, OTHER, String(CHAT), 'api.telegram', 'SECRET'].some(x => String(s).includes(x));

// PocketBase in memory, as far as telegram.js uses it.
function pocketbase() {
  const rows = new Map(), calls = [];
  let n = 0;
  const pb = { rows, calls, down: null };
  pb.superuser = async (p, { method, json }) => {
    calls.push(method);
    if (pb.down?.(method)) return new Response('<html>SECRET', { status: 502 });
    const url = new URL(p, 'http://pb'), id = url.pathname.split('/')[5];
    if (method === 'GET') {
      const want = url.searchParams.get('filter').match(/^user='(\w+)'$/)[1];
      return Response.json({ items: [...rows.values()].filter(r => r.user === want).map(r => structuredClone(r)) });
    }
    if (method === 'POST') { const r = { id: 'r' + ++n, ...json }; rows.set(r.id, r); return Response.json(r); }
    if (!rows.has(id)) return Response.json({}, { status: 404 });
    if (method === 'DELETE') { rows.delete(id); return new Response(null, { status: 204 }); }
    return Response.json(Object.assign(rows.get(id), structuredClone(json)));
  };
  return pb;
}
// answers: method -> (body, token) => result, or [status, body]. Everything sent is in `sent`.
function bot(answers = {}) {
  const sent = [], calls = [];
  const all = { getMe: () => ({ id: 1, is_bot: true, username: 'mijn_deals_bot' }), getUpdates: () => [], sendMessage: () => ({ message_id: 1 }), ...answers };
  const fetch = async (url, options) => {
    const [, token, method] = url.match(/^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/);
    const body = JSON.parse(options.body);
    calls.push(method);
    if (method === 'sendMessage') sent.push({ token, ...body });
    const a = await all[method](body, token);
    return Array.isArray(a) && typeof a[0] === 'number' ? Response.json({ ok: false, error_code: a[0], description: 'SECRET', ...a[1] }, { status: a[0] }) : Response.json({ ok: true, result: a });
  };
  return { fetch, sent, calls, all };
}
const start = (text, chat) => ({ update_id: 1, message: { text, chat: { id: CHAT, type: 'private', ...chat } } });
// A user who is connected; `alerted` null = the first run is still to come.
function connected(pb, id, alerted = {}, token = TOKEN) { pb.rows.set('row_' + id, { id: 'row_' + id, user: id, token, bot: 'b_bot', chat: String(CHAT), code: '', alerted }); return pb.rows.get('row_' + id); }
const entry = (u, ads, lastScrape = ago(0)) => ({ user: u, listings: () => ads, lastScrape });
const make = (pb, tg) => telegram({ superuser: pb.superuser, fetch: tg.fetch, pause: 0 });
function logs(t) {
  const lines = [];
  for (const m of ['log', 'info', 'warn', 'error']) t.mock.method(console, m, (...a) => lines.push(a.join(' ')));
  return lines;
}

test('connect: only a real token, and the browser never gets it', async () => {
  const pb = pocketbase(), tg = bot(), T = make(pb, tg), u = user('u1');
  for (const bad of [undefined, null, 42, {}, '', '123456789', TOKEN + '/../x', '../' + TOKEN, TOKEN + '?a=1', TOKEN + '\nx', '12345:' + 'a'.repeat(35), '123456789:' + 'a'.repeat(29), '123456789:' + 'a'.repeat(51)]) await assert.rejects(T.connect(u, bad), code(400, 'token'), String(bad));
  assert.deepStrictEqual([tg.calls, pb.calls], [[], []], 'nothing was asked');
  for (const status of [401, 404]) { tg.all.getMe = () => [status]; await assert.rejects(T.connect(u, TOKEN), code(400, 'token')); }
  for (const a of [() => [429], () => [500], () => { throw new Error('SECRET ' + TOKEN); }, () => null, () => ({ username: 'x/../y' })]) { tg.all.getMe = a; await assert.rejects(T.connect(u, TOKEN), code(503, 'telegram')); }
  assert.strictEqual(pb.rows.size, 0);

  tg.all.getMe = bot().all.getMe;
  assert.deepStrictEqual(await T.status(u), { state: 'off' });
  const me = await T.connect(u, ` ${TOKEN}\n`), [row] = pb.rows.values();
  assert.match(row.code, /^[0-9a-f]{32}$/);
  assert.deepStrictEqual(me, { state: 'waiting', bot: 'mijn_deals_bot', link: 'https://t.me/mijn_deals_bot?start=' + row.code });
  assert.deepStrictEqual([await T.status(u), row.token, row.alerted], [me, TOKEN, null]);
  await T.connect(u, OTHER);
  assert.strictEqual(pb.rows.size, 1, 'replaces the old one');
  assert.notStrictEqual([...pb.rows.values()][0].code, row.code);
  assert.deepStrictEqual(await T.disconnect(u), { state: 'off' });
  assert.deepStrictEqual([await T.disconnect(u), pb.rows.size], [{ state: 'off' }, 0]);
});

test('check: only a private chat with exactly this code', async () => {
  const pb = pocketbase(), tg = bot(), T = make(pb, tg), u = user('u1');
  await assert.rejects(T.check(u), code(400, 'start'), 'not even waiting');
  await T.connect(u, TOKEN);
  const [row] = pb.rows.values(), good = '/start ' + row.code;
  const asked = [];
  let updates = [];
  tg.all.getUpdates = body => { asked.push(body); return updates; };
  for (const bad of [[], [start('/start')], [start(good + 'x')], [start(good.toUpperCase())], [start(row.code)], [start(good, { type: 'group' })], [start(good, { type: undefined })], [start(good, { id: '1/x' })], [null, {}, { message: null }, { message: { text: good } }]]) {
    updates = bad;
    await assert.rejects(T.check(u), code(400, 'start'));
  }
  for (const [answer, ...error] of [[[409], 400, 'webhook'], [[500], 503, 'telegram'], [{}, 503, 'telegram']]) { updates = answer; await assert.rejects(T.check(u), code(...error)); }
  assert.deepStrictEqual([row.chat, tg.sent], ['', []]);
  assert.ok(asked.every(b => b.offset < 0), 'nothing is confirmed, so a second check sees the same');

  updates = [start(good, { id: 1, type: 'group' }), start(good), start('hallo', { id: 7 })];
  assert.deepStrictEqual(await T.check(u), { state: 'on', bot: 'mijn_deals_bot' });
  assert.deepStrictEqual([row.chat, row.code, row.alerted], [String(CHAT), '', null]);
  assert.deepStrictEqual(tg.sent, [{ token: TOKEN, chat_id: String(CHAT), text: 'PhoneDeals is gekoppeld. Nieuwe deals komen hier binnen.' }]);
  assert.strictEqual((await T.check(u)).state, 'on');
  assert.strictEqual(tg.sent.length, 1, 'no second welcome');
});

test('check: a revoked token goes off, an unreachable PocketBase is not Telegram', async () => {
  const pb = pocketbase(), T = make(pb, bot({ getUpdates: () => [401] })), u = user('u1');
  await T.connect(u, TOKEN);
  await assert.rejects(T.check(u), code(400, 'token'));
  assert.deepStrictEqual(await T.status(u), { state: 'off' });
  pb.down = () => true;
  await assert.rejects(T.status(u), code(503, 'unavailable'));
  const cut = telegram({ superuser: async () => new Response(new ReadableStream({ pull: c => c.error(new Error('cut off')) })) });
  await assert.rejects(cut.status(u), code(503, 'unavailable'));
});

test('alert: the first run is silent, then at most 5, best first, each once', async () => {
  const pb = pocketbase(), tg = bot(), T = make(pb, tg), u = user('u1'), row = connected(pb, 'u1', null);
  const old = [ad('old', 150), ad('low', 99), ad('no', 300, { deal: false })];
  await T.alert([entry(u, old, null)]);
  await T.alert([entry(u, [])]);
  assert.strictEqual(row.alerted, null, 'nothing known yet, so not the first run');
  await T.alert([entry(u, old)]);
  assert.deepStrictEqual([row.alerted, tg.sent], [{ old: true }, []]);

  const ads = [...old, ...[101, 107, 103, 106, 102, 105, 104].map(p => ad('n' + p, p)), ad('gone', 500, { lastSeen: ago(16) }), ad('edge', 90, { lastSeen: ago(14) })];
  await T.alert([entry(u, ads)]);
  assert.deepStrictEqual(Object.keys(row.alerted), ['old', 'n107', 'n106', 'n105', 'n104', 'n103']);
  const [m] = tg.sent;
  assert.deepStrictEqual([m.chat_id, m.parse_mode, m.disable_web_page_preview], [String(CHAT), 'HTML', true]);
  assert.match(m.text, /^📱 <b>5 nieuwe iPhone-deals<\/b>\n\n1\. .*n107/);
  assert.match(m.text, /📍 Gent$/, 'no loose dot without homes');
  await T.alert([entry(u, ads)]);
  assert.match(tg.sent[1].text, /2 nieuwe/);
  await T.alert([entry(u, ads)]);
  assert.strictEqual(tg.sent.length, 2);
  await T.alert([entry(u, [...ads, ad('one', 100)])]);
  assert.match(tg.sent[2].text, /<b>Nieuwe iPhone-deal<\/b>/);
});

test('alert: forgets ads that left the snapshot, not ads that are only offline', async () => {
  const pb = pocketbase(), tg = bot(), T = make(pb, tg), row = connected(pb, 'u1', { away: true, offline: true });
  await T.alert([entry(user('u1'), [ad('offline', 200, { lastSeen: ago(600) })])]);
  assert.deepStrictEqual(row.alerted, { offline: true });
  pb.calls.length = 0;
  await T.alert([entry(user('u1'), [ad('offline', 200)])]);
  await T.alert([entry(user('u1'), [])]);
  assert.deepStrictEqual([pb.calls, tg.sent, row.alerted], [['GET', 'GET'], [], { offline: true }], 'nothing changed, nothing written');
});

test('alert: a name with HTML in it does not break the message', async () => {
  const pb = pocketbase(), tg = bot(), T = make(pb, tg);
  connected(pb, 'u1');
  await T.alert([entry(user('u1'), [ad('n', 200, { title: 'a <b> & c', rides: { 'Thuis <3 & werk': { km: 5, min: 9 }, 'x<y': null } })])]);
  assert.match(tg.sent[0].text, /📍 Gent · Thuis &lt;3 &amp; werk 9 min \(5 km\) · x&lt;y \?$/);
});

test('alert: one failure stops nobody else, marks nothing and logs no secret', async t => {
  const lines = logs(t), pb = pocketbase(), T1 = '111111111:' + 'a'.repeat(35);
  let answer = () => { throw new TypeError(`fetch failed https://api.telegram.org/bot${TOKEN}`); };
  const tg = bot({ sendMessage: (b, token) => token === T1 ? answer() : {} }), T = make(pb, tg);
  const bad = connected(pb, 'u1', {}, T1), good = connected(pb, 'u2'), users = ads => [entry(user('u1'), ads), entry(user('u2'), ads)];
  await T.alert(users([ad('a', 200)]));
  answer = () => [400];
  await T.alert(users([ad('a', 200), ad('b', 200)]));
  assert.deepStrictEqual([bad.alerted, good.alerted], [{}, { a: true, b: true }]);
  await T.alert([{ user: user('u1'), lastScrape: ago(0), listings: () => { throw new TypeError('SECRET'); } }, entry(user('u2'), [ad('c', 200)])]);
  assert.deepStrictEqual(good.alerted, { c: true });
  answer = () => ({});
  await T.alert(users([ad('a', 200), ad('c', 200)]));
  assert.deepStrictEqual(bad.alerted, { a: true, c: true }, 'still reported once it works');
  assert.deepStrictEqual(lines, ['telegram alert failed: Telegram: sendMessage gaf geen antwoord', 'telegram alert failed: Telegram: sendMessage gaf 400', 'telegram alert failed: TypeError']);
  assert.ok(lines.every(clean));
});

test('alert: blocked or revoked goes off, 429 waits as long as asked', async t => {
  const pb = pocketbase(), T = [], u = user('u1');
  for (const status of [401, 403]) {
    connected(pb, 'u1');
    await make(pb, bot({ sendMessage: () => [status] })).alert([entry(u, [ad('a', 200)])]);
    assert.strictEqual(pb.rows.size, 0, String(status));
  }
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const row = connected(pb, 'u1'), other = connected(pb, 'u2', {}, OTHER);
  const tg = bot({ sendMessage: (b, token) => token === TOKEN && tg.sent.filter(m => m.token === TOKEN).length === 1 ? [429, { parameters: { retry_after: 30 } }] : {} }), X = make(pb, tg);
  const run = () => X.alert([entry(u, [ad('a', 200)]), entry(user('u2'), [ad('a', 200)])]), count = () => tg.sent.filter(m => m.token === TOKEN).length;
  await run();
  assert.deepStrictEqual([row.alerted, other.alerted], [{}, { a: true }]);
  t.mock.timers.tick(29e3); await run();
  assert.strictEqual(count(), 1);
  t.mock.timers.tick(2e3); await run();
  assert.deepStrictEqual([count(), row.alerted], [2, { a: true }]);
});

test('alert: what PocketBase did not take is not sent again', async t => {
  const lines = logs(t), pb = pocketbase(), tg = bot(), T = make(pb, tg), row = connected(pb, 'u1');
  pb.down = method => method === 'PATCH';
  await T.alert([entry(user('u1'), [ad('a', 200)])]);
  await T.alert([entry(user('u1'), [ad('a', 200)])]);
  assert.deepStrictEqual([tg.sent.length, row.alerted, lines.length], [1, {}, 2]);
  pb.down = null;
  await T.alert([entry(user('u1'), [ad('a', 200)])]);
  assert.deepStrictEqual([tg.sent.length, row.alerted], [1, { a: true }], 'saved in the first quiet round after');
  await T.alert([entry(user('u1'), [ad('a', 200), ad('b', 200)])]);
  assert.deepStrictEqual([tg.sent.length, row.alerted], [2, { a: true, b: true }]);
  assert.ok(lines.every(clean));
});

test('alert: one run at a time, and a new connection meanwhile stays untouched', async () => {
  const pb = pocketbase(), u = user('u1'), waiting = user('u2');
  let release;
  const tg = bot({ sendMessage: () => new Promise(r => { release = () => r([403]); }) }), T = make(pb, tg);
  connected(pb, 'u1');
  let evaluated = 0;
  await T.connect(waiting, OTHER);
  const run = T.alert([entry(u, [ad('a', 200)]), { user: waiting, lastScrape: ago(0), listings: () => { evaluated++; return []; } }, { user: user('u3'), lastScrape: ago(0), listings: () => { evaluated++; return []; } }]);
  while (!release) await new Promise(r => setImmediate(r));
  await T.alert([entry(u, [ad('a', 200)])]);
  assert.strictEqual(tg.sent.length, 1);
  const me = await T.connect(u, TOKEN);
  release();
  await run;
  assert.deepStrictEqual(await T.status(u), me, 'the 403 was about the old connection');
  assert.strictEqual(evaluated, 0, 'only connected users cost work');
});

// ---- the real PocketBase ----

const EXE = path.join(__dirname, '../pb', process.platform === 'win32' ? 'pocketbase.exe' : 'pocketbase');
test('storage in the real PocketBase', { skip: !fs.existsSync(EXE) && 'pb/pocketbase(.exe) ontbreekt', timeout: 60e3 }, async t => {
  const { accounts } = require('./accounts'), { setup } = require('./setup');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonedeals-tg-')), dir = path.join(root, 'data');
  const email = 'su@example.test', password = crypto.randomBytes(20).toString('hex');
  const probe = net.createServer();
  const port = await new Promise(r => probe.listen(0, '127.0.0.1', () => r(probe.address().port)));
  await new Promise(r => probe.close(r));
  const pbUrl = `http://127.0.0.1:${port}`;
  let child;
  t.after(async () => {
    if (child && child.exitCode === null) { const gone = new Promise(r => child.once('exit', r)); child.kill(); await gone; }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  assert.strictEqual(spawnSync(EXE, ['superuser', 'upsert', email, password, '--dir', dir]).status, 0);
  child = spawn(EXE, ['serve', '--http', `127.0.0.1:${port}`, '--dir', dir], { stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(pbUrl + '/api/health'); break; } catch (e) { if (i > 100) throw e; await new Promise(r => setTimeout(r, 100)); } }

  const { superuser } = accounts({ pbUrl, email, password, invite: 'x' });
  await setup(superuser, { publicUrl: 'https://deals.example.test' });
  const made = await superuser('/api/collections/users/records', { method: 'POST', json: { email: 'a@example.test', password, passwordConfirm: password } });
  const u = { ...user('x'), id: (await made.json()).id };
  const rows = async () => (await (await superuser('/api/collections/telegram/records')).json()).items;

  const tg = bot(), T = telegram({ superuser, fetch: tg.fetch, pause: 0 });
  await T.connect(u, OTHER);
  const me = await T.connect(u, TOKEN);
  assert.strictEqual(me.state, 'waiting');
  tg.all.getUpdates = () => [start('/start ' + me.link.split('=')[1])];
  assert.strictEqual((await T.check(u)).state, 'on');
  let [row, ...more] = await rows();
  assert.deepStrictEqual([more, row.token, row.chat, row.code, row.alerted], [[], TOKEN, String(CHAT), '', null]);
  await T.alert([entry(u, [ad('old', 200)])]);
  await T.alert([entry(u, [ad('old', 200), ad('new', 200)])]);
  assert.strictEqual(tg.sent.length, 2, 'the welcome and one deal');
  assert.deepStrictEqual((await rows())[0].alerted, { old: true, new: true });
  await T.connect(u, TOKEN);
  await T.check(u).catch(() => {});
  assert.deepStrictEqual(await T.disconnect(u), { state: 'off' });
  assert.deepStrictEqual(await rows(), []);

  // A first run without any deal is a first run too: {} must not come back as null.
  const again = await T.connect(u, TOKEN);
  tg.all.getUpdates = () => [start('/start ' + again.link.split('=')[1])];
  await T.check(u);
  await T.alert([entry(u, [ad('low', 1)])]);
  assert.deepStrictEqual((await rows())[0].alerted, {});
});
