// messages() against a made-up 2dehands on this PC, and edge() against a made-up Edge. The real ones are never reached.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { messages, edge } = require('./messages');
const { listen, sleep } = require('./testing');

const AN = { id: 'an' }, BOB = { id: 'bob' }, ID = 'pj39:5871xhr:2psmwk4mr', T1 = '2026-12-20T10:00:00.000Z', T2 = '2026-12-21T10:00:00.000Z', T3 = '2026-12-22T10:00:00.000Z';
const LIST = '/rpc/conversations.getConversations', CHAT = '/rpc/conversations.getMessagesForConversation', READ = '/rpc/conversations.markAsRead', COUNT = '/header/messages/message-count';
const WRITE = '/rpc/conversations.sendTextMessage', ASK = '/v/api/asq';
const rpc = data => ({ result: { data } });
const talk = (conversationId, more) => ({ conversationId, itemId: 'm1', title: 'iPhone 13', unreadMessagesCount: 1, otherParticipant: { id: 77, name: 'Piet' },
  latestMessage: { text: 'Hoi', senderId: 77, messageType: 'text' }, latestReceivedDate: T1, ...more });
const code = (status, code) => e => { assert.deepStrictEqual([e.status, e.code, e.message], [status, code, code]); return true; };
const secret = ['mp-an', 'mp-bob', 'Piet', 'Hoi', ID, 'xsrf-token', 'SECRET'];
const until = async ok => { for (let i = 0; !ok(); i++) { if (i > 500) throw new Error('waited too long'); await sleep(10); } };

// answers: path without /messages/api -> [status, body] or a function (req, body) that gives it; null = no answer at all.
// an and bob are linked. `windows[i].finish(cookie)` is a user who logs in, or closes the window with null.
async function start(t, answers = {}, options = {}) {
  const calls = [], log = t.mock.method(console, 'error', () => {});
  const all = { [LIST]: [200, rpc([talk(ID)])], [CHAT]: [200, rpc({ messages: [] })], [READ]: [200, rpc(null)], [WRITE]: [200, rpc({ id: 'x1' })], [ASK]: [200, { success: true }],
    '/': (req, body, n = calls.length) => [200, `<html>{"a":1,"xsrfToken":"xsrf-token-${n}"}</html>`], [COUNT]: [401, {}], ...answers };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const url = new URL('http://x' + req.url), at = url.pathname.replace(/^\/messages\/api/, '');
    calls.push({ at, method: req.method, headers: req.headers, input: url.searchParams.get('input') && JSON.parse(url.searchParams.get('input')), body: body && JSON.parse(body), query: url.search });
    const a = typeof all[at] === 'function' ? await all[at](req, body) : all[at] ?? [404, {}];
    if (a) res.writeHead(a[0], a[2]).end(typeof a[1] === 'string' ? a[1] : JSON.stringify(a[1]));
  });
  const base = `http://127.0.0.1:${await listen(server)}`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phonedeals-test-')), file = path.join(dir, '2dehands.json');
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  fs.writeFileSync(file, JSON.stringify({ an: { cookie: 'MpSession=mp-an' }, bob: { cookie: 'MpSession=mp-bob' } }));
  const clock = { now: 1e12 }, windows = [];
  const login = async ({ url, signal, check }) => {
    const w = { url, signal, check };
    w.done = new Promise((resolve, reject) => { w.finish = resolve; w.fail = reject; signal.addEventListener('abort', () => resolve(null)); });
    windows.push(w);
    return w;
  };
  const make = more => messages({ file, base, login, now: () => clock.now, ...options, ...more });
  const paths = () => calls.splice(0).map(c => c.at);
  t.after(() => { for (const c of log.mock.calls) for (const s of secret) assert.ok(!String(c.arguments).includes(s), `in the log: ${c.arguments}`); });
  return { m: make(), make, all, calls, paths, clock, windows, dir, file, log, base, stored: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('the list: newest first, own, other and system, the sum of unread, and what a browser would send', async t => {
  const { m, calls, base } = await start(t, { [LIST]: [200, rpc([
    talk('a:1', { latestMessage: { text: 'Hoi', senderId: '77' } }),
    talk('b:2', { latestReceivedDate: T3, latestMessage: { text: 'Ok', senderId: 5 }, unreadMessagesCount: 0 }),
    { id: 'c:3', lastMessageAt: T2, unreadCount: 2, otherParticipant: { userId: 5, displayName: 'Anna' }, lastMessage: { text: 'Pakket', senderId: -1, messageType: 'systemMessage' } },
    { id: 'd:4', title: 5, unreadCount: '3' }, null, { id: '../x' },
  ])] });
  assert.deepStrictEqual(await m.list(AN), { unread: 3, chats: [
    { id: 'b:2', listingId: 'm1', title: 'iPhone 13', name: 'Piet', last: { text: 'Ok', from: 'me', at: T3 }, unread: 0 },
    { id: 'c:3', listingId: null, title: null, name: 'Anna', last: { text: 'Pakket', from: 'system', at: T2 }, unread: 2 },
    { id: 'a:1', listingId: 'm1', title: 'iPhone 13', name: 'Piet', last: { text: 'Hoi', from: 'them', at: T1 }, unread: 1 },
    { id: 'd:4', listingId: null, title: null, name: null, last: { text: null, from: null, at: null }, unread: 0 },
  ] });
  const [{ headers: h, input }] = calls;
  assert.deepStrictEqual(input, { json: { limit: 50, offset: 0 } });
  assert.deepStrictEqual([h.cookie, h.origin, h.referer, h['x-requested-with'], h['user-agent']], ['MpSession=mp-an', base, base + '/', 'XMLHttpRequest', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)']);
});

test('a chat: oldest first, the last 150, nothing without text; also in data.json and in the old route', async t => {
  const rows = [{ messageId: 2, text: 'Ja\nhoor', receivedDate: T2, from: 'me' }, { messageId: 'x1', text: 'Nog te koop?', receivedDate: T1, from: 'otherParticipant' }, { text: ' ', from: 'me' }, { messageId: 'x4', from: 'me' }, { messageId: 'x3', text: 'Betaald', receivedDate: T3, from: 'system' }];
  const want = { messages: [{ id: 'x1', from: 'them', text: 'Nog te koop?', at: T1 }, { id: '2', from: 'me', text: 'Ja\nhoor', at: T2 }, { id: 'x3', from: 'system', text: 'Betaald', at: T3 }] };
  const { make, all, calls, paths } = await start(t, { [CHAT]: [200, rpc({ messages: rows })] });
  assert.deepStrictEqual(await make().chat(AN, ID), want);
  assert.deepStrictEqual(calls[0].input, { json: { conversationId: ID } });
  all[CHAT] = [200, rpc({ json: { messages: rows } })];
  all[LIST] = [200, rpc({ json: [talk(ID)] })];
  assert.deepStrictEqual(await make().chat(AN, ID), want);
  assert.strictEqual((await make().list(AN)).chats[0].id, ID);

  paths();
  all[CHAT] = all[LIST] = [404, 'gone'];
  all['/conversations/'] = [200, { _embedded: { 'mc:conversations': [{ ...talk(undefined), id: ID }] } }];
  all[`/conversations/${encodeURIComponent(ID)}/messages/`] = [200, { _embedded: { otherParticipant: { id: 77 }, 'mc:message': [{ senderId: 77, text: 'Hoi', receivedDate: T1 }, { senderId: 1, text: 'Hallo', receivedDate: T2 }] } }]; // no `from` here
  assert.strictEqual((await make().list(AN)).chats[0].id, ID);
  assert.deepStrictEqual((await make().chat(AN, ID)).messages.map(x => [x.id, x.from]), [[null, 'them'], [null, 'me']]);
  assert.deepStrictEqual(calls.map(c => c.query).filter(q => !q.startsWith('?input')), ['?offset=0&limit=50', '?offset=0&limit=150&expand=actions,mc:messages:0:150']);

  all[CHAT] = [200, rpc({ messages: Array.from({ length: 200 }, (_, i) => ({ messageId: i, text: 'x', receivedDate: new Date(1e12 + i).toISOString(), from: 'odd' })) })];
  const { messages: long } = await make().chat(AN, ID);
  assert.deepStrictEqual([long.length, long[0].id, long[149].id, long[0].from], [150, '50', '199', null]);
  all[LIST] = [200, rpc([])];
  assert.deepStrictEqual(await make().list(AN), { unread: 0, chats: [] });
});

test('an answer nobody can read: tweedehands, and only names of fields in the log', async t => {
  const { m, all, log } = await start(t);
  for (const a of [[200, '<html>SECRET'], [200, 'null'], [200, { result: { data: { SECRET1: 1, items: 'SECRET' } } }], [200, rpc([{ title: 'SECRET' }])], [500, 'SECRET'], [302, '', { Location: '/SECRET' }]]) {
    all[LIST] = a;
    await assert.rejects(m.list(AN), code(503, 'tweedehands'));
  }
  assert.ok(log.mock.calls.some(c => /getConversations.*\(200\).*\{result\} \{items\}/.test(c.arguments.join(' '))));
  all[CHAT] = [200, rpc({ messages: {} })];
  await assert.rejects(m.chat(AN, ID), code(503, 'tweedehands'));
});

test('25 seconds, shared requests, and a new list makes the chats fresh', async t => {
  const { m, paths, clock } = await start(t);
  await Promise.all([m.list(AN), m.list(AN), m.list(AN)]);
  await m.chat(AN, ID);
  clock.now += 24.9e3;
  await m.list(AN); await m.chat(AN, ID);
  assert.deepStrictEqual(paths(), [LIST, CHAT]);
  clock.now += 100;
  await m.list(AN);
  await m.chat(AN, ID);
  assert.deepStrictEqual(paths(), [LIST, CHAT]);
  await m.list(BOB); // never the answer of someone else
  assert.deepStrictEqual(paths(), [LIST]);
});

test('every user has an own session and own answers', async t => {
  const { m, calls } = await start(t, { [LIST]: req => [200, rpc([talk(ID, { title: req.headers.cookie })])], [CHAT]: req => [200, rpc({ messages: [{ text: req.headers.cookie, from: 'me' }] })] });
  const seen = await Promise.all([AN, BOB, AN, BOB].map(async u => [(await m.list(u)).chats[0].title, (await m.chat(u, ID)).messages[0].text]));
  assert.deepStrictEqual(seen, ['an', 'bob', 'an', 'bob'].map(n => ['MpSession=mp-' + n, 'MpSession=mp-' + n]));
  m.unlink(AN);
  await assert.rejects(m.list(AN), code(409, 'unlinked'));
  assert.deepStrictEqual([m.linked(AN), m.linked(BOB)], [false, true]);
  calls.length = 0;
  for (const p of [m.chat(AN, ID), m.markRead(AN, ID), m.send(AN, ID, 'x'), m.start(AN, 'm2', 'Hoi'), m.list({ id: '__proto__' }), m.list({ id: 'constructor' })]) await assert.rejects(p, code(409, 'unlinked'));
  assert.strictEqual(calls.length, 0);
});

test('401: expired and forgotten, also on disk; nobody else notices', async t => {
  const { m, make, all, stored } = await start(t, { [LIST]: [401, {}] });
  await assert.rejects(m.list(AN), code(409, 'expired'));
  await assert.rejects(m.list(AN), code(409, 'unlinked'));
  assert.deepStrictEqual([m.linked(AN), m.state(AN), stored()], [false, { state: 'off' }, { bob: { cookie: 'MpSession=mp-bob' } }]);
  all['/'] = [401, ''];
  await assert.rejects(make().send(BOB, ID, 'x'), code(409, 'expired'));
});

test('403: one question tells expired from blocked; blocked and 429 are a pause of 15 minutes', async t => {
  const { m, all, paths, clock, windows } = await start(t, { [LIST]: [403, 'SECRET'], [CHAT]: [403, ''] });
  for (const p of await Promise.allSettled([m.list(AN), m.chat(AN, ID)])) assert.ok(['expired', 'unlinked'].includes(p.reason.code));
  assert.ok(!m.linked(AN));
  assert.strictEqual(paths().filter(p => p === COUNT).length, 1);
  for (const count of [[200, {}], [403, {}], [500, {}]]) {
    all[COUNT] = count;
    all[LIST] = [403, ''];
    await assert.rejects(m.list(BOB), code(503, 'blocked'));
    assert.deepStrictEqual(paths(), [LIST, COUNT]);
    all[LIST] = [200, rpc([])];
    clock.now += 15 * 60e3 - 1;
    for (const p of [m.list(BOB), m.chat(BOB, ID), m.markRead(BOB, ID), m.send(BOB, ID, 'x'), m.start(BOB, 'm2', 'Hoi'), m.link(BOB)]) await assert.rejects(p, code(503, 'blocked'));
    assert.deepStrictEqual([paths(), windows.length], [[], 0]);
    clock.now += 1;
    await m.list(BOB);
    clock.now += 25e3;
    paths();
  }
  all[LIST] = [429, ''];
  await assert.rejects(m.list(BOB), code(503, 'blocked'));
  m.unlink(BOB); // no way around it
  await assert.rejects(m.link(BOB), code(503, 'blocked'));
  assert.deepStrictEqual([paths(), windows.length], [[LIST], 0]);
});

test('writing: a fresh xsrf token every time, the right addresses, and the list is asked again', async t => {
  const { m, calls, paths } = await start(t);
  await m.list(AN); await m.chat(AN, ID);
  calls.length = 0;
  await m.send(AN, ID, '  Hoi\ndaar ');
  await m.markRead(AN, ID);
  assert.deepStrictEqual(calls.map(c => [c.method, c.at, c.headers['x-mp-xsrf'], c.body]), [
    ['GET', '/', undefined, ''], ['POST', WRITE, 'xsrf-token-1', { json: { conversationId: ID, text: 'Hoi\ndaar', checkRudeLanguage: true } }], ['GET', '/', undefined, ''], ['POST', READ, 'xsrf-token-3', { json: { conversationId: ID } }]]);
  assert.match(calls[1].headers['content-type'], /^application\/json/);
  paths();
  await m.list(AN); await m.chat(AN, ID);
  assert.deepStrictEqual(paths(), [LIST, CHAT]);
});

test('no xsrf token: nothing is sent', async t => {
  const { m, all, paths } = await start(t, {}, { timeout: 100 });
  for (const page of [[200, '<html>'], [500, '"xsrfToken":"x"'], [302, ''], () => null]) {
    all['/'] = page;
    await assert.rejects(m.send(AN, ID, 'x'), code(503, 'tweedehands'));
    await assert.rejects(m.markRead(AN, ID), code(503, 'tweedehands'));
    assert.deepStrictEqual(paths(), ['/', '/']);
  }
});

test('no clear answer to a message: unsure, and never a second one; a clear no: not sent', async t => {
  const { m, all, paths } = await start(t, {}, { timeout: 100 });
  for (const answer of [() => null, req => { req.destroy(); return null; }, [502, ''], [302, ''], [200, '<html>'], [200, { other: 1 }]]) {
    all[WRITE] = answer;
    await assert.rejects(m.send(AN, ID, 'Hoi'), code(503, 'unsure'));
    await sleep(120);
    assert.deepStrictEqual(paths(), ['/', WRITE]);
  }
  all[WRITE] = [400, 'SECRET'];
  await assert.rejects(m.send(AN, ID, 'Hoi'), code(503, 'refused'));
  all[WRITE] = [200, rpc({ id: 'x1' })];
  await m.send(AN, ID, 'Hoi');
  paths();
  all[LIST] = () => null;
  await assert.rejects(m.list(AN), code(503, 'tweedehands'));
  assert.deepStrictEqual(paths(), [LIST]);
});

test('ids and texts that are refused before anything is asked', async t => {
  const { m, calls } = await start(t);
  for (const id of [undefined, null, 5, {}, [ID], '', '.', '..', 'a/b', '../x', 'a%2fb', 'a b', 'a?b', 'a\n', ':', 'a:', 'a::b', 'x'.repeat(101)]) for (const p of [m.chat(AN, id), m.markRead(AN, id), m.send(AN, id, 'x')]) await assert.rejects(p, code(400, 'message'), String(id));
  for (const text of [undefined, null, 5, ['x'], '', ' \n ', 'x'.repeat(2001)]) await assert.rejects(m.send(AN, ID, text), code(400, 'message'));
  assert.strictEqual(calls.length, 0);
  await m.send(AN, ID, ' ' + '😀'.repeat(2000) + ' ');
});

test('the first message about an ad: one request like their own page, then the new chat or null', async t => {
  const { m, all, calls, paths } = await start(t);
  all[ASK] = () => { all[LIST] = [200, rpc([talk(ID), talk('new:1', { itemId: 'm2' })])]; return [201, { success: true }]; };
  await m.list(AN);
  calls.length = 0;
  assert.deepStrictEqual(await m.start(AN, 'm2', '  Hoi\ndaar '), { id: 'new:1' });
  assert.deepStrictEqual(calls.map(c => [c.method, c.at, c.headers['x-mp-xsrf'], c.body]), [['GET', LIST, undefined, ''], ['GET', '/', undefined, ''], ['POST', ASK, 'xsrf-token-2', { itemId: 'm2', message: 'Hoi\ndaar' }], ['GET', LIST, undefined, '']]);
  assert.match(calls[2].headers['content-type'], /^application\/json/);
  paths();
  assert.strictEqual((await m.list(AN)).chats.length, 2);
  assert.deepStrictEqual(paths(), [], 'the list that was just asked');

  all[ASK] = [200, { success: true }];
  assert.deepStrictEqual(await m.start(AN, 'a3', 'Hoi'), { id: null });
  assert.deepStrictEqual(paths(), [LIST, '/', ASK, LIST]);
  await assert.rejects(m.start(AN, 'a3', 'Hoi'), code(409, 'exists')); // sent, but not in the list yet
  assert.deepStrictEqual(paths(), []);
});

test('a first message that was sent is never an error, whatever the list says afterwards', async t => {
  const { make, all, paths, file } = await start(t, {}, { timeout: 100 });
  const before = fs.readFileSync(file);
  for (const after of [[500, ''], [200, '<html>'], () => null, [429, ''], [401, ''], [403, ''], [202, '', { 'x-amzn-waf-action': 'challenge' }]]) {
    fs.writeFileSync(file, before);
    all[LIST] = [200, rpc([])];
    all[ASK] = () => { all[LIST] = after; return [200, { success: true }]; };
    assert.deepStrictEqual(await make().start(AN, 'm2', 'Hoi'), { id: null });
    assert.deepStrictEqual(paths().slice(0, 4), [LIST, '/', ASK, LIST]);
  }
});

test('there is a chat about this ad already: exists, seen in a fresh list, and nothing is sent', async t => {
  const { m, all, paths } = await start(t, { [LIST]: [200, rpc([])] });
  await m.list(AN);
  all[LIST] = [200, rpc([talk(ID)])];
  await assert.rejects(m.start(AN, 'm1', 'Hoi'), code(409, 'exists'));
  assert.deepStrictEqual(paths(), [LIST, LIST]);
  for (const [answer, e] of [[[500, ''], code(503, 'tweedehands')], [[401, ''], code(409, 'expired')]]) {
    all[LIST] = answer;
    await assert.rejects(m.start(AN, 'm2', 'Hoi'), e);
    assert.deepStrictEqual(paths(), [LIST]);
  }
  assert.ok(!m.linked(AN));
  all[LIST] = [429, ''];
  await assert.rejects(m.start(BOB, 'm2', 'Hoi'), code(503, 'blocked'));
  assert.deepStrictEqual(paths(), [LIST]);
});

test('a double click sends one first message; another ad and another user go through', async t => {
  const { m, calls } = await start(t);
  const all = await Promise.allSettled([m.start(AN, 'm2', 'Hoi'), m.start(AN, 'm2', 'Hoi'), m.start(AN, 'm3', 'Hoi'), m.start(BOB, 'm2', 'Hoi')]);
  assert.deepStrictEqual(all.map(r => r.value ?? r.reason.code), [{ id: null }, 'exists', { id: null }, { id: null }]);
  assert.deepStrictEqual(calls.filter(c => c.method === 'POST').map(c => c.headers.cookie.slice(-3) + c.body.itemId).sort(), ['-anm2', '-anm3', 'bobm2']);
});

test('a first message without a clear yes: refused or unsure, never sent again by itself, and the user can', async t => {
  const { m, all, paths, log } = await start(t, {}, { timeout: 100 });
  const cases = [['refused', [200, { success: false, error: 'SECRET' }], [400, 'SECRET'], [404, ''], [422, { success: true }]],
    ['unsure', () => null, req => { req.destroy(); return null; }, [502, ''], [500, { success: false }], [500, { success: true }], [302, { success: true }], [204, ''], [200, '<html>'], [200, 'null'], [200, {}], [200, { success: 'true' }], [200, { success: 0 }]]];
  for (const [want, ...answers] of cases) for (const answer of answers) {
    all[ASK] = answer;
    await assert.rejects(m.start(AN, 'm2', 'Hoi'), code(503, want), String(answer));
    await sleep(want === 'unsure' ? 120 : 0);
    assert.deepStrictEqual(paths(), [LIST, '/', ASK]);
  }
  assert.deepStrictEqual(log.mock.calls.map(c => c.arguments.join(' ')), [200, 400, 404, 422].map(s => `2dehands asq: geweigerd (${s})`));
  await m.list(AN);
  assert.deepStrictEqual(paths(), [LIST], 'it may have arrived, so the list is not the old one');
  all['/'] = [200, '<html>'];
  await assert.rejects(m.start(AN, 'm2', 'Hoi'), code(503, 'tweedehands'));
  assert.deepStrictEqual(paths(), [LIST, '/']);
  all['/'] = [200, '"xsrfToken":"x"'];
  all[ASK] = [200, { success: true }];
  assert.deepStrictEqual(await m.start(AN, 'm2', 'Hoi'), { id: null });
  assert.deepStrictEqual(paths(), [LIST, '/', ASK, LIST]);
});

test('a first message with an expired session or during a block: one attempt', async t => {
  const { make, all, paths, file } = await start(t);
  const before = fs.readFileSync(file);
  for (const [answer, count, e, extra] of [[[401, ''], [401, ''], code(409, 'expired'), []], [[403, ''], [401, ''], code(409, 'expired'), [COUNT]], [[403, ''], [200, {}], code(503, 'blocked'), [COUNT]], [[429, ''], [200, {}], code(503, 'blocked'), []]]) {
    fs.writeFileSync(file, before);
    all[ASK] = answer;
    all[COUNT] = count;
    await assert.rejects(make().start(AN, 'm2', 'Hoi'), e);
    assert.deepStrictEqual(paths(), [LIST, '/', ASK, ...extra]);
  }
});

test('their bot check on any answer: blocked, and a pause without another request', async t => {
  const { make, all, paths, clock } = await start(t);
  for (const [i, at] of [LIST, '/', ASK].entries()) for (const status of [200, 202, 403, 405]) {
    const m = make(), usual = all[at];
    all[at] = [status, { success: true }, { 'x-amzn-waf-action': status === 405 ? 'captcha' : 'challenge' }];
    await assert.rejects(m.start(AN, 'm2', 'Hoi'), code(503, 'blocked'));
    assert.deepStrictEqual(paths(), [LIST, '/', ASK].slice(0, i + 1));
    all[at] = usual;
    clock.now += 15 * 60e3 - 1;
    await assert.rejects(m.list(AN), code(503, 'blocked'));
    assert.deepStrictEqual([paths(), m.linked(AN)], [[], true]);
    clock.now += 1;
    await m.list(AN);
    paths();
  }
});

test('ads and texts that are refused before anything is asked', async t => {
  const { m, calls } = await start(t);
  for (const id of [undefined, null, 5, {}, ['m2'], '', 'm', '2', 'x2', 'M2', 'm2 ', 'm2\n', 'm2a', '../m2', 'm' + '1'.repeat(21)]) await assert.rejects(m.start(AN, id, 'Hoi'), code(400, 'message'), String(id));
  for (const text of [undefined, null, 5, ['Hoi'], '', ' \n ', ' x ', '😀', 'x'.repeat(2001)]) await assert.rejects(m.start(AN, 'm2', text), code(400, 'message'));
  assert.strictEqual(calls.length, 0);
  await m.start(AN, 'm2', 'Ok');
  await m.start(AN, 'a' + '1'.repeat(20), ' ' + '😀'.repeat(2000) + ' ');
});

test('unlinked or linked again during a request: the old session changes and shows nothing', async t => {
  let release;
  const slow = answer => () => new Promise(r => { release = () => r(answer); });
  const { m, all, paths, windows, stored } = await start(t, { [LIST]: slow([200, rpc([talk(ID)])]) });
  const relink = async cookie => { await m.link(AN); windows.at(-1).finish(cookie); await until(() => m.state(AN).state === 'linked'); };
  let asked = m.list(AN);
  await until(() => release);
  m.unlink(AN);
  await relink('MpSession=mp-an2');
  release();
  await assert.rejects(asked, code(409, 'unlinked'));
  all[LIST] = [200, rpc([])];
  assert.deepStrictEqual((await m.list(AN)).chats, [], 'not the answer of the old session');

  for (const [at, answer] of [[CHAT, [401, '']], [COUNT, [401, '']]]) { // a late no is about the old session
    release = null;
    all[CHAT] = [403, ''];
    all[at] = slow(answer);
    asked = m.chat(AN, ID);
    await until(() => release);
    await relink('MpSession=mp-an3');
    release();
    await assert.rejects(asked, code(409, 'unlinked'));
    assert.deepStrictEqual([m.linked(AN), stored().an.cookie], [true, 'MpSession=mp-an3']);
  }
  release = null;
  paths();
  all['/'] = slow([200, '"xsrfToken":"x"']);
  asked = m.send(AN, ID, 'x');
  await until(() => release);
  m.unlink(AN);
  release();
  await assert.rejects(asked, code(409, 'unlinked'));
  assert.deepStrictEqual([paths(), m.linked(AN), stored().an], [['/'], false, undefined]);
});

test('linking: one window, confirmed by 2dehands, kept over a restart', async t => {
  const { m, make, all, windows, stored, base, paths, dir } = await start(t);
  m.unlink(AN);
  assert.deepStrictEqual(m.state(AN), { state: 'off' });
  assert.deepStrictEqual(await Promise.all([m.link(AN), m.link(AN)]), [{ state: 'waiting' }, { state: 'waiting' }]);
  await m.link(AN);
  await assert.rejects(m.link(BOB), code(409, 'busy'));
  assert.deepStrictEqual([windows.length, windows[0].url, m.state(AN), m.state(BOB)], [1, base + '/identity/v2/login', { state: 'waiting' }, { state: 'linked' }]);
  assert.strictEqual(await windows[0].check('MpSession=new'), false);
  all[COUNT] = [500, ''];
  assert.strictEqual(await windows[0].check('MpSession=new'), null);
  all[COUNT] = [200, {}];
  assert.strictEqual(await windows[0].check('MpSession=new'), true);
  assert.deepStrictEqual(paths(), [COUNT, COUNT, COUNT]);
  windows[0].finish('MpSession=new');
  await until(() => m.linked(AN));
  assert.deepStrictEqual([m.state(AN), windows[0].signal.aborted, stored().an], [{ state: 'linked' }, true, { cookie: 'MpSession=new' }]);
  assert.deepStrictEqual(fs.readdirSync(dir), ['2dehands.json']);
  const next = make();
  assert.deepStrictEqual([next.linked(AN), next.linked(BOB)], [true, true]);
  await m.link(BOB); // free again
});

test('linking that ends without a login: closed, timeout, stopped, blocked, no Edge, account gone', async t => {
  const { m, make, windows, all, stored, log, dir } = await start(t, {}, { linkTime: 60 });
  m.unlink(AN);
  await m.link(AN);
  windows[0].finish(null);
  await until(() => m.state(AN).state === 'closed');
  await m.link(AN);
  assert.deepStrictEqual(m.state(AN), { state: 'waiting' });
  await until(() => m.state(AN).state === 'timeout');
  assert.ok(windows[1].signal.aborted);
  await sleep(5);
  assert.deepStrictEqual(m.state(AN), { state: 'timeout' });

  await m.link(AN);
  m.unlink(AN);
  windows[2].finish('MpSession=late');
  await sleep(5);
  assert.deepStrictEqual([windows[2].signal.aborted, m.state(AN), stored().an], [true, { state: 'off' }, undefined]);

  let answer; // stopped during the last question
  await m.link(AN, () => new Promise(r => { answer = r; }));
  windows[3].finish('MpSession=late');
  await until(() => answer);
  m.unlink(AN);
  answer(true);
  await sleep(5);
  assert.deepStrictEqual([m.linked(AN), stored().an], [false, undefined]);
  await m.link(AN, async () => false); // the account was deleted
  windows[4].finish('MpSession=late');
  await until(() => m.state(AN).state === 'closed');
  assert.strictEqual(stored().an, undefined);

  await m.link(AN);
  all[COUNT] = [403, ''];
  await assert.rejects(windows[5].check('MpSession=x').catch(e => { windows[5].fail(e); throw e; }), code(503, 'blocked'));
  await until(() => m.state(AN).state === 'blocked');
  await assert.rejects(m.link(AN), code(503, 'blocked'));
  assert.ok(log.mock.calls.some(c => c.arguments.join(' ') === '2dehands login failed: blocked'));

  const without = make({ login: edge({ exe: () => undefined, dir }) });
  for (let i = 0; i < 2; i++) await assert.rejects(without.link(BOB), code(503, 'browser'));
  assert.deepStrictEqual(without.state(BOB), { state: 'linked' });
});

test('a damaged file: everyone links again, the app starts; no file: the same without a word', async t => {
  const { make, file, log } = await start(t);
  for (const text of ['{', 'null', '[]', '5', '{"an":null,"bob":{"cookie":5}}']) {
    fs.writeFileSync(file, text);
    assert.strictEqual(make().linked(AN), false);
  }
  const before = log.mock.callCount();
  fs.rmSync(file);
  const m = make();
  assert.deepStrictEqual([m.linked(AN), log.mock.callCount()], [false, before]);
});

test('a cookie that is no valid header does not end up in an error', async t => {
  const { make, file } = await start(t);
  fs.writeFileSync(file, JSON.stringify({ an: { cookie: 'a=SECRET\nx' } }));
  await assert.rejects(make().list(AN), code(503, 'tweedehands'));
});

// As much of Edge as edge() uses: the port file, a websocket and four methods. The mode is in the page's address.
const FAKE = String.raw`
const crypto = require('crypto'), fs = require('fs'), http = require('http'), dir = process.argv.find(a => a.startsWith('--user-data-dir=')).slice(16), mode = process.argv.at(-1).split('#')[1];
let n = 0;
const cookies = () => [{ name: 'a', value: String(n > 2 ? 2 : 1), domain: '.shop.test' }, { name: 'own', value: '1', domain: 'www.shop.test' }, { name: 'bare', value: 'x', domain: 'shop.test' }, { name: 'evil', value: 'x', domain: '.evilshop.test' }, { name: 'sub', value: 'x', domain: '.a.www.shop.test' }];
const answer = { 'Target.getTargets': () => ({ targetInfos: ++n > 2 && mode === 'pages' ? [{ type: 'service_worker' }] : [{ type: 'page' }] }), 'Storage.getCookies': () => { if (n > 2 && mode === 'exit') process.exit(); return { cookies: cookies() }; }, 'Browser.close': () => { if (mode !== 'stuck') process.exit(); } };
const server = http.createServer().on('upgrade', (req, s) => {
  s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  s.on('error', () => {}).on('data', d => {
    if ((d[0] & 15) !== 1) return s.end();
    const { id, method } = JSON.parse(d.subarray(6, 6 + (d[1] & 127)).map((b, i) => b ^ d[2 + i % 4]));
    const out = Buffer.from(JSON.stringify({ id, result: answer[method]() }));
    s.write(Buffer.concat([Buffer.from([129, 126, out.length >> 8, out.length & 255]), out]));
  });
}).listen(0, '127.0.0.1', () => fs.writeFileSync(dir + '/DevToolsActivePort', server.address().port + '\n/devtools/browser/x-1'));`;

test('the login window: cookies for this host only, asked when they change; afterwards window and profile are gone', { timeout: 60e3 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phonedeals-test-')), exits = process.listenerCount('exit');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const login = edge({ exe: () => process.execPath, args: ['-e', FAKE, '--'], dir, poll: 20 }), asked = [];
  const open = (mode, check, stop = new AbortController()) => login({ url: 'http://www.shop.test/login#' + mode, signal: stop.signal, check });
  let w = await open('ok', async cookie => { asked.push(cookie); return asked.length === 1 ? null : cookie.includes('a=2'); });
  assert.strictEqual(fs.readdirSync(dir).length, 1);
  assert.strictEqual(await w.done, 'a=2; own=1');
  assert.deepStrictEqual([...new Set(asked)].slice(-1), ['a=2; own=1']);
  assert.ok(asked.length <= 3);
  await w.gone;
  for (const mode of ['exit', 'pages']) {
    w = await open(mode, async () => false);
    assert.strictEqual(await w.done, null, mode);
    await w.gone;
  }
  w = await open('ok', async () => { throw Object.assign(new Error('blocked'), { code: 'blocked' }); });
  await assert.rejects(w.done, { code: 'blocked' });
  await w.gone;
  const stop = new AbortController();
  w = await open('stuck', async () => false, stop); // does not listen: ended by us
  await until(() => fs.existsSync(path.join(dir, fs.readdirSync(dir)[0], 'DevToolsActivePort')));
  stop.abort();
  assert.strictEqual(await w.done, null);
  await w.gone;
  assert.deepStrictEqual(fs.readdirSync(dir), []);

  fs.mkdirSync(path.join(dir, 'phonedeals-2dehands-old/Default'), { recursive: true }); // left behind by a hard stop
  fs.mkdirSync(path.join(dir, 'other'));
  const broken = edge({ exe: () => path.join(dir, 'nothing.exe'), dir });
  await until(() => fs.readdirSync(dir).length === 1);
  await assert.rejects(broken({ url: 'http://x', signal: stop.signal }), { status: 503, code: 'browser' });
  assert.deepStrictEqual(fs.readdirSync(dir), ['other']);
  assert.strictEqual(process.listenerCount('exit'), exits + 2);
});
