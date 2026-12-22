// Our own logic with a fake PocketBase, then everything against the real one from pb/ (skipped when it is not there).
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { accounts } = require('./accounts');
const { setup } = require('./setup');
const { exportUsers, safeUrl } = require('./export-users');

const PASSWORD = 'lang genoeg 1', INVITE = 'kom-binnen';
const code = (status, code) => e => e.status === status && e.code === code;
const json = (status, body) => new Response(JSON.stringify(body), { status });
const DEFAULTS = { name: '', onboarded: false, homes: [], minProfit: 60, alertMinProfit: 100 };
const record = { id: 'u1', email: 'a@example.test', settings: DEFAULTS };

// answers: { 'part of the path': (body, token) => Response }. The superuser login works unless it is overruled.
function fake(answers) {
  const calls = [];
  let logins = 0;
  const fetch = async (url, options) => {
    const p = new URL(url).pathname, token = options.headers.get('authorization'), body = options.body && JSON.parse(options.body);
    calls.push({ p, token, body, method: options.method });
    const found = Object.entries(answers).find(([k]) => p.includes(k));
    if (found) return found[1](body, token);
    if (p.includes('_superusers/auth-with-password')) return json(200, { token: 'su' + ++logins });
    throw new Error('unexpected ' + p);
  };
  return { calls, count: part => calls.filter(c => c.p.includes(part)).length,
    acc: accounts({ pbUrl: 'http://pb.test', email: 'su@example.test', password: 'geheim', invite: INVITE, fetch }) };
}

test('signup checks the invite code first, then address and password, and asks PocketBase only when all is well', async () => {
  const { acc, calls } = fake({});
  for (const invite of ['fout', '', undefined, 5, INVITE + ' ']) await assert.rejects(acc.signup({ email: 'x', password: 'x', invite }), code(400, 'invite'));
  for (const email of ['x', '', undefined, 'a b@example.test', 'a@b', `${'a'.repeat(250)}@example.test`]) await assert.rejects(acc.signup({ email, password: 'x', invite: INVITE }), code(400, 'email'));
  for (const password of ['123456789', 'x'.repeat(72), '\u{1F600}'.repeat(40), undefined, ['1234567890']]) await assert.rejects(acc.signup({ email: 'a@b.test', password, invite: INVITE }), code(400, 'password'));
  assert.strictEqual(calls.length, 0);
  const open = accounts({ pbUrl: 'http://pb.test', invite: '', fetch: () => assert.fail() });
  await assert.rejects(open.signup({ email: 'a@b.test', password: PASSWORD, invite: '' }), code(400, 'invite'), 'no code configured: nobody gets in');
});

test('signup normalises the address, starts with the default settings and tells a taken address apart', async () => {
  const ok = fake({ '/users/records': () => json(200, record), '/users/auth-with-password': () => json(200, { token: 't.t.t', record }) });
  assert.deepStrictEqual(await ok.acc.signup({ email: ' A@Example.TEST ', password: PASSWORD, invite: INVITE }), { token: 't.t.t', user: record });
  assert.deepStrictEqual(ok.calls.find(c => c.p.endsWith('records')).body, { email: 'a@example.test', password: PASSWORD, passwordConfirm: PASSWORD, settings: DEFAULTS });
  const refuse = data => fake({ '/users/records': () => json(400, { data }) }).acc.signup({ email: 'a@example.test', password: PASSWORD, invite: INVITE });
  await assert.rejects(refuse({ email: { code: 'validation_not_unique' } }), code(400, 'exists'));
  await assert.rejects(refuse({ email: { code: 'validation_is_email' } }), code(400, 'email'));
  await assert.rejects(refuse({ password: { code: 'x' } }), code(400, 'password'));
});

test('signup is sent once, even when the answer never comes', async () => {
  const f = fake({ '/users/records': () => { throw new Error('socket'); } });
  await assert.rejects(f.acc.signup({ email: 'a@example.test', password: PASSWORD, invite: INVITE }), code(503, 'unavailable'));
  assert.strictEqual(f.count('users/records'), 1);
});

test('one superuser login for many calls, and one more when the token has expired', async () => {
  for (const status of [401, 403, 429]) {
    const f = fake({ '/api/x': (_, token) => token === 'su1' ? json(status, {}) : json(200, {}) });
    const all = await Promise.all(Array.from({ length: 20 }, () => f.acc.superuser('/api/x')));
    assert.ok(all.every(r => r.status === 200));
    assert.strictEqual(f.count('_superusers'), 2);
  }
  const never = fake({ '/api/x': () => json(403, {}) });
  assert.strictEqual((await never.acc.superuser('/api/x')).status, 403, 'a real refusal comes back after one retry');
  assert.strictEqual(never.count('/api/x'), 2);
});

test('a failed superuser login is unavailable and is tried again at the next call', async () => {
  let up = false;
  const f = fake({ _superusers: () => up ? json(200, { token: 'su' }) : new Response('<h1>starting</h1>', { status: 502 }), '/api/x': () => json(200, {}) });
  await assert.rejects(f.acc.superuser('/api/x'), code(503, 'unavailable'));
  up = true;
  assert.strictEqual((await f.acc.superuser('/api/x')).status, 200);
});

test('login: wrong password and strange input look the same, a sleeping PocketBase does not', async () => {
  const answer = res => fake({ '/users/auth-with-password': () => res }).acc.login({ email: 'a@example.test', password: 'x' });
  await assert.rejects(answer(json(400, { data: {} })), code(401, 'login'));
  await assert.rejects(answer(new Response('<h1>wait</h1>', { status: 200 })), code(503, 'unavailable'));
  await assert.rejects(answer(json(500, {})), code(503, 'unavailable'));
  for (const bad of [{}, { email: 5, password: 'x' }, { email: 'a@b.test', password: ['x'] }]) await assert.rejects(fake({}).acc.login(bad), code(401, 'login'));
});

test('me: cached for 60 s, null only when PocketBase refuses the token', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  let res = () => json(200, { token: 'n', record });
  const f = fake({ 'auth-refresh': () => res(), 'records/u1': body => json(200, { ...record, ...body }) });
  assert.deepStrictEqual(await f.acc.me('a.b.c'), record);
  await f.acc.me('a.b.c');
  assert.strictEqual(f.count('auth-refresh'), 1);
  t.mock.timers.tick(60e3);
  await f.acc.me('a.b.c');
  assert.strictEqual(f.count('auth-refresh'), 2);

  await f.acc.saveSettings(record, { homes: [], minProfit: 100 });
  await f.acc.me('a.b.c');
  assert.strictEqual(f.count('auth-refresh'), 3, 'saving settings drops the entry');

  for (const bad of [undefined, '', 'abc', 'a.b.c\r\nX: y', 'a.b.' + 'c'.repeat(3000)]) assert.strictEqual(await f.acc.me(bad), null);
  assert.strictEqual(f.count('auth-refresh'), 3, 'nonsense never reaches PocketBase');
  res = () => json(401, {});
  assert.strictEqual(await f.acc.me('d.e.f'), null);
  for (const r of [() => json(429, {}), () => json(500, {}), () => new Response('<h1>', { status: 401 }), () => { throw new Error('down'); }]) {
    res = r;
    await assert.rejects(f.acc.me('d.e.f'), code(503, 'unavailable'));
  }
});

test('me: an answer from before a change does not enter the cache', async () => {
  let release;
  const f = fake({ 'auth-refresh': () => new Promise(r => release = () => r(json(200, { record }))), 'records/u1': () => json(200, record) });
  const early = f.acc.me('a.b.c');
  await f.acc.saveSettings(record, {});
  release(); await early;
  const late = f.acc.me('a.b.c');
  release(); await late;
  assert.strictEqual(f.count('auth-refresh'), 2);
});

test('me: the cache stays small', async () => {
  const f = fake({ 'auth-refresh': () => json(200, { record }) });
  for (let i = 0; i <= 200; i++) await f.acc.me(`a.b.${i}`);
  await f.acc.me('a.b.200');
  assert.strictEqual(f.count('auth-refresh'), 201);
  await f.acc.me('a.b.0');
  assert.strictEqual(f.count('auth-refresh'), 202, 'the oldest made room');
});

test('forgot never tells anything; reset tells token and password apart', async () => {
  for (const res of [new Response(null, { status: 204 }), json(400, { data: { email: {} } })]) {
    assert.strictEqual(await fake({ 'request-password-reset': () => res }).acc.forgot('a@example.test'), undefined);
  }
  await assert.rejects(fake({ 'request-password-reset': () => json(500, {}) }).acc.forgot('a@example.test'), code(503, 'unavailable'));
  const reset = data => fake({ 'confirm-password-reset': () => json(400, { data }) }).acc.reset('a.b.c', PASSWORD);
  await assert.rejects(reset({ token: {}, password: {} }), code(400, 'token'));
  await assert.rejects(reset({ password: {} }), code(400, 'password'));
  await assert.rejects(fake({}).acc.reset('a.b.c', 'kort'), code(400, 'password'));
  await assert.rejects(fake({}).acc.reset(undefined, PASSWORD), code(400, 'token'));
});

test('the export goes over https, or stays on this PC', () => {
  assert.strictEqual(safeUrl('https://deals.example.test/'), 'https://deals.example.test');
  assert.strictEqual(safeUrl('http://127.0.0.1:8090'), 'http://127.0.0.1:8090');
  for (const bad of [undefined, '', 'deals.example.test', 'http://deals.example.test', 'http://localhost.example.test', 'ftp://localhost']) assert.throws(() => safeUrl(bad), /https/);
});

test('an export that cannot be written leaves nothing behind', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phonedeals-export-'));
  try {
    const blocked = path.join(dir, `users-${new Date().toISOString().slice(0, 10)}.json`);
    fs.mkdirSync(path.join(blocked, 'x'), { recursive: true }); // a folder in the way: the rename fails
    let page = 0;
    const superuser = async () => json(200, { items: page++ ? [] : [{ id: 'u1', key: 'k', created: '2026', settings: null }] });
    await assert.rejects(exportUsers({ superuser, dir }));
    assert.deepStrictEqual(fs.readdirSync(dir), [path.basename(blocked)]);
    page = 0;
    const keyless = async () => json(200, { items: page++ ? [] : [{ id: 'u1', key: '' }] });
    await assert.rejects(exportUsers({ superuser: keyless, dir }), /sleutel/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- the real PocketBase ----

const EXE = path.join(__dirname, '../pb', process.platform === 'win32' ? 'pocketbase.exe' : 'pocketbase');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));

// Just enough SMTP to receive a mail.
function smtp(mails) {
  return net.createServer(socket => {
    let text = '', data = false;
    socket.on('error', () => {});
    socket.write('220 test\r\n');
    socket.on('data', chunk => {
      text += chunk;
      for (;;) {
        const end = text.indexOf(data ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const part = text.slice(0, end);
        text = text.slice(end + (data ? 5 : 2));
        if (data) { mails.push(part.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))); data = false; socket.write('250 ok\r\n'); }
        else if (/^DATA/i.test(part)) { data = true; socket.write('354 go\r\n'); }
        else if (/^QUIT/i.test(part)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
}

test('against the real PocketBase', { skip: !fs.existsSync(EXE) && 'pb/pocketbase(.exe) ontbreekt', timeout: 120e3 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonedeals-pb-')), dir = path.join(root, 'data'); // PocketBase also writes next to its data folder
  const su = { identity: 'su@example.test', password: crypto.randomBytes(20).toString('hex') };
  const mails = [], mailServer = smtp(mails), mailPort = await listen(mailServer);
  const probe = net.createServer(), port = await listen(probe);
  await new Promise(r => probe.close(r));
  const URL_ = `http://127.0.0.1:${port}`, PUBLIC = 'https://deals.example.test';
  let child;
  t.after(async () => {
    mailServer.close();
    if (child && child.exitCode === null) { const gone = new Promise(r => child.once('exit', r)); child.kill(); await gone; }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  assert.strictEqual(spawnSync(EXE, ['superuser', 'upsert', su.identity, su.password, '--dir', dir]).status, 0);
  child = spawn(EXE, ['serve', '--http', `127.0.0.1:${port}`, '--dir', dir], { stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(URL_ + '/api/health'); break; } catch (e) { if (i > 100) throw e; await sleep(100); } }

  // The attacker: straight to /api, as visitor or with an own token.
  const direct = async (method, p, body, token) => {
    const res = await fetch(URL_ + p, { method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: token }) }, body: body && JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, body: (() => { try { return JSON.parse(text); } catch { return null; } })() };
  };
  const refused = async (statuses, ...args) => { const r = await direct(...args); assert.ok(statuses.includes(r.status), `${args[0]} ${args[1]} gaf ${r.status}: ${r.text}`); };
  const USERS = '/api/collections/users', RECORDS = USERS + '/records';
  const make = () => accounts({ pbUrl: URL_, ...{ email: su.identity, password: su.password }, invite: INVITE });
  const acc = make();
  const ask = async (...args) => (await acc.superuser(...args)).json();
  const writes = [];
  const spy = (p, o) => { if (o.method !== 'GET') writes.push(`${o.method} ${p}`); return acc.superuser(p, o); };

  const old = { email: 'oud@example.test', password: PASSWORD, passwordConfirm: PASSWORD, name: 'Oud' };
  let oldToken, oldId, a, b;
  const A = { email: 'a@example.test', password: PASSWORD }, B = { email: 'b@example.test', password: PASSWORD };

  await t.test('setup closes an open PocketBase and the second time changes nothing', async () => {
    assert.strictEqual((await direct('POST', RECORDS, old)).status, 200, 'without setup anyone can sign up');
    ({ token: oldToken, record: { id: oldId } } = (await direct('POST', USERS + '/auth-with-password', { identity: old.email, password: PASSWORD })).body);
    const mail = { smtp: { enabled: true, host: '127.0.0.1', port: mailPort, tls: false, username: '' }, meta: { senderName: 'Test', senderAddress: 'app@example.test' } };
    assert.strictEqual((await acc.superuser('/api/settings', { method: 'PATCH', json: mail })).status, 200);
    const before = await ask('/api/settings');

    await setup(spy, { publicUrl: PUBLIC });
    assert.deepStrictEqual(writes, ['PATCH ' + USERS, 'POST /api/collections', 'POST /api/collections', `PATCH ${RECORDS}/${oldId}`, 'PATCH /api/settings']);
    const state = async () => [await ask(USERS), await ask('/api/collections/snapshots'), await ask('/api/settings'), await ask('/api/collections/telegram'), await ask(RECORDS)];
    const first = await state();
    assert.deepStrictEqual(first[2].smtp, before.smtp);
    assert.strictEqual(first[2].meta.senderAddress, 'app@example.test');
    assert.strictEqual(first[0].authToken.duration, 30 * 86400);
    for (const rule of ['listRule', 'createRule', 'updateRule', 'deleteRule', 'manageRule']) assert.strictEqual(first[0][rule], null);
    for (const rule of ['listRule', 'viewRule', 'createRule', 'updateRule', 'deleteRule']) assert.deepStrictEqual([first[1][rule], first[3][rule]], [null, null]);

    writes.length = 0;
    await setup(spy, { publicUrl: PUBLIC });
    assert.deepStrictEqual(writes, []);
    assert.deepStrictEqual(await state(), first);
  });

  await t.test('existing users keep their data and their session', async () => {
    const user = await acc.me(oldToken);
    assert.strictEqual(user.email, old.email);
    assert.deepStrictEqual(user.settings, DEFAULTS);
    const { name, key } = await ask(`${RECORDS}/${oldId}`);
    assert.strictEqual(name, 'Oud');
    assert.match(key, /^[a-z0-9]{20}$/, 'a user from before the key gets one');
  });

  await t.test('signup, login, me and settings', async () => {
    a = await acc.signup({ ...A, email: ' A@Example.test ', invite: INVITE });
    b = await acc.signup({ ...B, invite: INVITE });
    assert.deepStrictEqual(a.user, { id: a.user.id, email: A.email, settings: DEFAULTS });
    await assert.rejects(acc.signup({ ...A, invite: INVITE }), code(400, 'exists'));
    await assert.rejects(acc.signup({ ...A, email: 'a@-.x', invite: INVITE }), code(400, 'email'));
    assert.deepStrictEqual((await acc.login(A)).user, a.user);
    await assert.rejects(acc.login({ ...A, password: 'fout fout fout' }), code(401, 'login'));
    await assert.rejects(acc.login({ email: 'niemand@example.test', password: PASSWORD }), code(401, 'login'));
    assert.deepStrictEqual(await acc.me(a.token), a.user);
    const wanted = { name: 'Alex', onboarded: true, homes: [{ name: 'Thuis', street: 'Teststraat', postcode: '9000', country: 'BE', lat: 51.05, lon: 3.72, exact: true }], minProfit: 90, alertMinProfit: 120 };
    assert.deepStrictEqual((await acc.saveSettings(a.user, wanted)).settings, wanted);
    assert.deepStrictEqual((await acc.me(a.token)).settings, wanted);
    assert.deepStrictEqual((await acc.me(b.token)).settings, DEFAULTS);
    assert.deepStrictEqual(Object.keys(await acc.me(a.token)), ['id', 'email', 'settings'], 'no key in me');
    const { exp } = JSON.parse(Buffer.from(a.token.split('.')[1], 'base64url'));
    assert.ok(Math.abs(exp - Date.now() / 1000 - 30 * 86400) < 60);
  });

  await t.test('setup later on leaves sessions valid', async () => {
    await acc.superuser(USERS, { method: 'PATCH', json: { updateRule: '', authToken: { duration: 1000 } } }); // something to repair
    writes.length = 0;
    await setup(spy, { publicUrl: PUBLIC });
    assert.deepStrictEqual(writes, ['PATCH ' + USERS]);
    assert.strictEqual((await make().me(a.token)).id, a.user.id); // a new instance has no cache
  });

  await t.test('me refuses forged tokens', async () => {
    const [head, , sign] = a.token.split('.');
    const claims = { ...JSON.parse(Buffer.from(a.token.split('.')[1], 'base64url')), id: b.user.id };
    assert.strictEqual(await acc.me([head, Buffer.from(JSON.stringify(claims)).toString('base64url'), sign].join('.')), null);
    assert.strictEqual(await acc.me([Buffer.from('{"alg":"none"}').toString('base64url'), a.token.split('.')[1], 'x'].join('.')), null);
    const { token } = await ask('/api/collections/_superusers/auth-with-password', { method: 'POST', json: su });
    assert.strictEqual(await acc.me(token), null, 'a superuser is not a user');
  });

  await t.test('straight against /api: users', async () => {
    const mine = `${RECORDS}/${a.user.id}`, other = `${RECORDS}/${b.user.id}`, sign = { email: 'c@example.test', password: PASSWORD, passwordConfirm: PASSWORD };
    for (const token of [undefined, a.token]) {
      await refused([403], 'POST', RECORDS, sign, token);
      await refused([403], 'GET', RECORDS, undefined, token);
      await refused([403], 'GET', RECORDS + '?filter=(email~%22b%22)', undefined, token);
      await refused([404], 'GET', other, undefined, token);
      for (const target of [mine, other]) {
        await refused([403], 'PATCH', target, { settings: { homes: [], minProfit: 0 } }, token);
        await refused([403], 'PATCH', target, { password: PASSWORD + 'x', passwordConfirm: PASSWORD + 'x', oldPassword: PASSWORD }, token);
        await refused([403], 'DELETE', target, undefined, token);
      }
      await refused([403], 'POST', USERS + '/auth-with-oauth2', { provider: 'google', code: 'x', codeVerifier: 'x', redirectURL: 'http://x.test' }, token);
      await refused([403], 'POST', USERS + '/request-otp', { email: A.email }, token);
      await refused([400, 403], 'POST', USERS + '/auth-with-otp', { otpId: 'x', password: 'x' }, token);
      await refused([401, 403], 'POST', `${USERS}/impersonate/${b.user.id}`, {}, token);
      await refused([403], 'POST', '/api/batch', { requests: [{ method: 'POST', url: RECORDS, body: sign }] }, token);
      for (const p of ['/api/collections', USERS, '/api/settings', '/api/logs', '/api/backups', '/api/crons']) await refused([401, 403], 'GET', p, undefined, token);
      await refused([401, 403], 'PATCH', USERS, { createRule: '' }, token);
      for (const p of ['_superusers', '_externalAuths', '_mfas', '_otps', '_authOrigins']) {
        const r = await direct('GET', `/api/collections/${p}/records`, undefined, token);
        assert.ok(r.status === 403 || r.status === 200 && r.body.totalItems === 0, `${p} gaf ${r.status}: ${r.text}`);
      }
    }
    await refused([404], 'GET', mine);
    assert.strictEqual((await direct('GET', mine, undefined, a.token)).body.email, A.email, 'your own record is yours to read');
    assert.deepStrictEqual((await direct('GET', USERS + '/auth-methods')).body.oauth2.providers, []);
    assert.strictEqual((await ask(RECORDS)).totalItems, 3, 'nobody was added or removed');
  });

  await t.test('straight against /api: the key and the settings with coordinates', async () => {
    const { key } = await ask(`${RECORDS}/${a.user.id}`), other = await ask(`${RECORDS}/${b.user.id}`);
    assert.match(key, /^[a-z0-9]{20}$/);
    assert.notStrictEqual(key, other.key);
    for (const [method, p] of [['GET', `${RECORDS}/${a.user.id}?fields=*,key`], ['POST', USERS + '/auth-refresh']]) {
      const own = await direct(method, p, undefined, a.token);
      assert.strictEqual(own.status, 200);
      assert.ok(!own.text.includes(key) && !own.text.includes('"key"'), 'your own key stays hidden');
    }
    for (const token of [undefined, b.token]) {
      const r = await direct('GET', `${RECORDS}/${a.user.id}?fields=*,key,settings`, undefined, token);
      assert.strictEqual(r.status, 404);
      assert.ok(!r.text.includes('51.05'));
      await refused([403], 'GET', `${RECORDS}?filter=${encodeURIComponent("key ~ 'a' || settings.homes ~ '51'")}`, undefined, token);
      for (const id of [a.user.id, b.user.id]) await refused([403], 'PATCH', `${RECORDS}/${id}`, { key: 'x'.repeat(20) }, token);
      await refused([403], 'POST', RECORDS, { email: 'd@example.test', password: PASSWORD, passwordConfirm: PASSWORD, key }, token);
    }
    assert.strictEqual((await ask(`${RECORDS}/${a.user.id}`)).key, key);
  });

  const BOTS = '/api/collections/telegram/records';
  await t.test('straight against /api: telegram', async () => {
    const add = user => acc.superuser(BOTS, { method: 'POST', json: { user, token: '123:geheim', bot: 'testbot', code: 'c0de' } });
    const saved = await (await add(a.user.id)).json();
    assert.deepStrictEqual([saved.token, saved.bot, saved.chat, saved.alerted], ['123:geheim', 'testbot', '', null]);
    assert.strictEqual((await ask(`${BOTS}/${saved.id}`)).alerted, null, 'the first run is still to come');
    assert.strictEqual((await add(a.user.id)).status, 400, 'one record per user');
    assert.strictEqual((await add('')).status, 400);
    const ids = Array.from({ length: 5000 }, (_, i) => 'm' + (2400000000 + i));
    assert.deepStrictEqual((await ask(`${BOTS}/${saved.id}`, { method: 'PATCH', json: { alerted: ids, chat: '987654' } })).alerted, ids);

    for (const token of [undefined, a.token, b.token]) {
      await refused([403], 'GET', BOTS, undefined, token);
      await refused([403], 'POST', BOTS, { user: b.user.id, token: 'x' }, token);
      for (const method of ['GET', 'PATCH', 'DELETE']) await refused([403], method, `${BOTS}/${saved.id}`, method === 'PATCH' ? { chat: '1' } : undefined, token);
      await refused([403], 'GET', `${BOTS}?filter=(chat~'9')&expand=user`, undefined, token);
    }
    const own = await direct('GET', `${RECORDS}/${a.user.id}?expand=telegram_via_user&fields=*,expand.*`, undefined, a.token);
    assert.strictEqual(own.status, 200);
    assert.doesNotMatch(own.text, /geheim|987654|c0de|testbot/, 'not through the back door of your own record either');
  });

  await t.test('the export holds the agreed fields and nothing else', async () => {
    const out = path.join(root, 'export'), extra = [];
    // More than one page of 200, made directly: signing up 205 people only tests bcrypt.
    for (let i = 0; i < 205; i += 41) extra.push(...await Promise.all(Array.from({ length: 41 }, (_, j) =>
      ask(RECORDS, { method: 'POST', json: { email: `veel${i + j}@example.test`, password: PASSWORD, passwordConfirm: PASSWORD } }))));
    const { file, count } = await exportUsers({ superuser: acc.superuser, dir: out });
    assert.strictEqual(count, 208);
    assert.deepStrictEqual(fs.readdirSync(out), [path.basename(file)]);
    const text = fs.readFileSync(file, 'utf8'), { version, users, ...rest } = JSON.parse(text);
    assert.deepStrictEqual([version, Object.keys(rest), users.length, new Set(users.map(u => u.key)).size], [1, ['exported'], 208, 208]);
    const { key, created } = await ask(`${RECORDS}/${a.user.id}`);
    assert.deepStrictEqual(users.find(u => u.key === key), { key, name: 'Alex', created, onboarded: true,
      homes: [{ name: 'Thuis', street: 'Teststraat', postcode: '9000', country: 'BE', lat: 51.05, lon: 3.72, exact: true }], minProfit: 90, alertMinProfit: 120, telegram: true });
    assert.deepStrictEqual(Object.keys(users[0]), ['key', 'name', 'created', 'onboarded', 'homes', 'minProfit', 'alertMinProfit', 'telegram']);
    assert.strictEqual(users.filter(u => u.telegram).length, 1);
    for (const secret of ['@', 'geheim', '987654', 'c0de', 'testbot', a.token, oldId, a.user.id, b.user.id, ...extra.map(u => u.id)]) assert.ok(!text.includes(secret));

    // Halfway through the pages PocketBase stops: the previous file stays and nothing half appears.
    let calls = 0;
    const breaks = (...args) => ++calls > 1 ? Promise.reject(new Error('weg')) : acc.superuser(...args);
    await assert.rejects(exportUsers({ superuser: breaks, dir: out }), /weg/);
    await assert.rejects(exportUsers({ superuser: breaks, dir: path.join(root, 'nieuw') }), /weg/);
    assert.ok(!fs.existsSync(path.join(root, 'nieuw')));
    assert.deepStrictEqual(fs.readdirSync(out), [path.basename(file)]);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), text);
    for (const u of extra) await acc.superuser(`${RECORDS}/${u.id}`, { method: 'DELETE' });
  });

  await t.test('deleting a user deletes the telegram record', async () => {
    const c = await acc.signup({ email: 'c@example.test', password: PASSWORD, invite: INVITE });
    assert.strictEqual((await acc.superuser(BOTS, { method: 'POST', json: { user: c.user.id, token: 'x' } })).status, 200);
    assert.strictEqual((await ask(BOTS)).totalItems, 2);
    assert.strictEqual((await acc.superuser(`${RECORDS}/${c.user.id}`, { method: 'DELETE' })).status, 204);
    assert.strictEqual((await ask(BOTS)).totalItems, 1);
    await assert.rejects(acc.saveSettings(c.user, DEFAULTS), code(401, 'login'));
  });

  await t.test('straight against /api: snapshots', async () => {
    const SNAPS = '/api/collections/snapshots/records', form = new FormData();
    form.set('kind', 'data');
    form.set('data', new Blob(['geheim'], { type: 'application/gzip' }), 'data.gz');
    const saved = await acc.superuser(SNAPS, { method: 'POST', body: form });
    assert.strictEqual(saved.status, 200);
    const { id, data } = await saved.json(), file = `/api/files/snapshots/${id}/${data}`;
    for (const token of [undefined, a.token]) {
      await refused([403], 'GET', SNAPS, undefined, token);
      await refused([403], 'POST', SNAPS, { kind: 'x' }, token);
      for (const method of ['GET', 'PATCH', 'DELETE']) await refused([403], method, `${SNAPS}/${id}`, method === 'PATCH' ? { kind: 'x' } : undefined, token);
      await refused([403, 404], 'GET', file, undefined, token);
    }
    await refused([401], 'POST', '/api/files/token');
    const mine = (await direct('POST', '/api/files/token', undefined, a.token)).body.token;
    await refused([403, 404], 'GET', `${file}?token=${mine}`);
    const { token } = await ask('/api/files/token', { method: 'POST' });
    assert.strictEqual((await direct('GET', `${file}?token=${token}`)).text, 'geheim', 'the superuser does get it');
  });

  await t.test('straight against /api: live updates', async () => {
    const stop = new AbortController(), mine = `users/${a.user.id}`;
    // Everything one listener receives after subscribing. Subscribing itself always succeeds, so only the events count.
    async function listener(token, subscriptions) {
      const res = await fetch(URL_ + '/api/realtime', { signal: stop.signal }), out = { text: '' };
      (async () => { for await (const chunk of res.body) out.text += Buffer.from(chunk); })().catch(() => {});
      while (!/"clientId":"\w+"/.test(out.text)) await sleep(20);
      const [, clientId] = /"clientId":"(\w+)"/.exec(out.text);
      out.text = '';
      assert.strictEqual((await direct('POST', '/api/realtime', { clientId, subscriptions }, token)).status, 204);
      return out;
    }
    try {
      const all = ['users/*', mine, 'telegram/*', 'snapshots/*'];
      const guest = await listener(undefined, all), other = await listener(b.token, all), self = await listener(a.token, all);
      const { key, settings } = await ask(`${RECORDS}/${a.user.id}`), { items: [bot] } = await ask(BOTS), { items: [snap] } = await ask('/api/collections/snapshots/records');
      await acc.superuser(`${BOTS}/${bot.id}`, { method: 'PATCH', json: { code: 'nieuw' } });
      await acc.superuser('/api/collections/snapshots/records/' + snap.id, { method: 'PATCH', json: { kind: 'nieuw' } });
      await acc.saveSettings(a.user, settings);
      for (let i = 0; i < 50 && !self.text; i++) await sleep(100);
      await sleep(300);
      assert.match(self.text, /51\.05/, 'your own record does come through, so silence means refused');
      assert.ok(!self.text.includes(key) && !/geheim|testbot|nieuw/.test(self.text));
      assert.deepStrictEqual([guest.text, other.text], ['', '']);
    } finally { stop.abort(); }
  });

  await t.test('an email change cannot be finished', async () => {
    mails.length = 0;
    await direct('POST', USERS + '/request-email-change', { newEmail: 'nieuw@example.test' }, a.token);
    await direct('POST', USERS + '/request-verification', { email: A.email });
    for (let i = 0; i < 50 && mails.length < 2; i++) await sleep(100);
    assert.strictEqual(mails.length, 2);
    for (const m of mails) assert.doesNotMatch(m, /eyJ/, 'no token in the mail');
  });

  await t.test('forgotten password: mail, reset, old session refused', async () => {
    mails.length = 0;
    assert.strictEqual(await acc.forgot('niemand@example.test'), undefined);
    assert.strictEqual(await acc.forgot('geen adres'), undefined);
    assert.strictEqual(await acc.forgot(A.email.toUpperCase()), undefined);
    for (let i = 0; i < 50 && !mails.length; i++) await sleep(100);
    await sleep(200);
    assert.strictEqual(mails.length, 1);
    assert.match(mails[0], /Nieuw wachtwoord voor PhoneDeals/);
    const token = /https:\/\/deals\.example\.test\/#\/nieuw-wachtwoord\?token=([\w.-]+)"/.exec(mails[0])[1];
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
    assert.ok(Math.abs(exp - Date.now() / 1000 - 3600) < 60);
    assert.strictEqual(await acc.me(token), null, 'a reset token is not a session');

    const second = make(), changed = { ...A, password: 'een nieuw wachtwoord' };
    assert.ok(await acc.me(a.token));
    await assert.rejects(acc.reset(token, 'kort'), code(400, 'password'));
    await assert.rejects(acc.reset('a.b.c', changed.password), code(400, 'token'));
    await acc.reset(token, changed.password);
    assert.strictEqual(await acc.me(a.token), null, 'the old session is over');
    assert.strictEqual(await second.me(a.token), null);
    await assert.rejects(acc.reset(token, 'nog een wachtwoord'), code(400, 'token'), 'the link works once');
    await assert.rejects(acc.login(A), code(401, 'login'));
    a = await acc.login(changed);
    assert.strictEqual(a.user.settings.minProfit, 90);
    assert.ok(await acc.me(b.token), 'others stay logged in');
  });

  await t.test('guessing on /api is slowed down, our server is not', async () => {
    const tally = async (n, f) => { const out = {}; for (let i = 0; i < n; i++) { const s = await f(i); out[s] = (out[s] || 0) + 1; } return out; };
    const guess = await tally(30, async i => (await direct('POST', USERS + '/auth-with-password', { identity: B.email, password: 'gok ' + i })).status);
    assert.ok(guess[400] <= 10 && guess[429] >= 20, JSON.stringify(guess));
    const flood = await tally(400, async () => (await direct('GET', '/api/health')).status);
    assert.ok(flood[429] >= 50, JSON.stringify(flood));
    const flood2 = await tally(150, async () => (await direct('POST', USERS + '/auth-refresh', undefined, 'a.b.c')).status);
    assert.ok(flood2[429] >= 40, JSON.stringify(flood2));

    // From the same address, with every visitor's limit used up:
    const logins = await tally(40, () => acc.login(B).then(() => 'ok', e => e.code));
    const checks = await tally(400, async () => (await direct('POST', USERS + '/auth-refresh', undefined, b.token)).status);
    t.diagnostic(`directe gokken ${JSON.stringify(guess)}, bezoekers ${JSON.stringify(flood)}, valse sessies ${JSON.stringify(flood2)}; via onze server: logins ${JSON.stringify(logins)}, sessiecontroles ${JSON.stringify(checks)}`);
    assert.deepStrictEqual([logins, checks], [{ ok: 40 }, { 200: 400 }]);

    // The superuser token is revoked while visitors are limited: PocketBase answers 429 and we log in again.
    const { items: [me] } = await ask('/api/collections/_superusers/records');
    await acc.superuser('/api/collections/_superusers/records/' + me.id, { method: 'PATCH', json: { password: su.password, passwordConfirm: su.password } });
    assert.strictEqual((await acc.login(B)).user.id, b.user.id);
  });
});
