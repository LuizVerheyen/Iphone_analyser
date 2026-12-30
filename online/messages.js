// The 2dehands inbox of every user who linked an own account (docs/BERICHTEN.md). Only on the version for this PC (home.js).
// The cookies are a login: no cookie, token, name, message or address with an id may reach a log or an error message.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { once } = require('events');

const LOGIN = '/identity/v2/login', COUNT = '/header/messages/message-count', API = '/messages/api';
const FRESH = 25e3, PAUSE = 15 * 60e3;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'; // as in server.js
const fail = (status, code) => Object.assign(new Error(code), { status, code });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- What 2dehands sends -> what the page gets. Unofficial, so nothing is taken for granted.
const string = v => typeof v === 'string' && v ? v : null;
const time = v => { const d = new Date(v ?? NaN); return isNaN(d) ? null : d.toISOString(); };
const objects = list => list.filter(o => o !== null && typeof o === 'object');
const goodId = id => typeof id === 'string' && /^[\w-]+(:[\w-]+)*$/.test(id) && id.length <= 100; // it goes into a URL
const FROM = { me: 'me', otherParticipant: 'them', system: 'system' };
function sender(m, other) {
  if (m.messageType === 'systemMessage') return 'system';
  if (typeof m.from === 'string' && Object.hasOwn(FROM, m.from)) return FROM[m.from];
  const ids = [other?.id, other?.userId].filter(id => id != null).map(String);
  return m.senderId == null || !ids.length ? null : ids.includes(String(m.senderId)) ? 'them' : 'me';
}
function toChat(c) {
  const other = c.otherParticipant, last = c.latestMessage ?? c.lastMessage ?? {}, unread = c.unreadMessagesCount ?? c.unreadCount;
  return { id: c.conversationId ?? c.id, listingId: string(c.itemId), title: string(c.title), name: string(other?.name) ?? string(other?.displayName),
    last: { text: string(last.text), from: sender(last, other), at: time(c.latestReceivedDate ?? c.lastMessageAt ?? last.receivedDate) },
    unread: Number.isInteger(unread) && unread > 0 ? unread : 0 };
}
const toMessage = other => m => ({ id: m.messageId == null ? null : String(m.messageId), from: sender(m, other), text: m.text, at: time(m.receivedDate) });
const result = body => body?.result?.data?.json ?? body?.result?.data;

// The names of the fields, so a change at 2dehands can be repaired. Names with a digit can be an id.
const keys = o => o !== null && typeof o === 'object' ? `{${Object.keys(Array.isArray(o) ? o[0] ?? {} : o).filter(k => /^[a-z:_-]{1,40}$/i.test(k)).slice(0, 30)}}` : typeof o;
function strange(route, status, body) {
  console.error(`2dehands ${route}: onbekend antwoord (${status})`, keys(body), keys(result(body)), keys(body?._embedded));
  return fail(503, 'tweedehands');
}

// file: { "<user id>": { cookie } }. login: see edge(). now, timeout and linkTime: only the tests change them.
function messages({ file, base = 'https://www.2dehands.be', login = edge(), now = Date.now, timeout = 15e3, linkTime = 10 * 60e3 }) {
  // user id -> { cookie, kept }. An answer is kept with the session it was asked with, so it cannot outlive an unlink.
  const sessions = new Map(), paused = new Map(); // the pause is per user: linking again is no way around it
  try {
    for (const [id, s] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) if (string(s?.cookie)) sessions.set(id, { cookie: s.cookie, kept: new Map() });
  } catch (e) { if (e.code !== 'ENOENT') console.error('2dehands.json is niet leesbaar: iedereen moet opnieuw verbinden'); }

  function save() {
    fs.writeFileSync(file + '.tmp', JSON.stringify(Object.fromEntries([...sessions].map(([id, { cookie }]) => [id, { cookie }]))), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
  const current = (user, session) => sessions.get(user.id) === session;
  const mine = user => { const s = sessions.get(user.id); if (!s) throw fail(409, 'unlinked'); return s; };
  const free = id => { if (paused.get(id) > now()) throw fail(503, 'blocked'); paused.delete(id); };
  const pause = id => { paused.set(id, now() + PAUSE); return fail(503, 'blocked'); };

  // -> { status, text, bot }. status 0: no answer. text null: cut off halfway. bot: their bot check instead of an answer. Never throws: an error of fetch can quote a cookie.
  async function request(cookie, path, { body, headers } = {}) {
    try {
      const res = await fetch(base + path, {
        method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(timeout),
        headers: { Cookie: cookie, Origin: base, Referer: base + '/', 'X-Requested-With': 'XMLHttpRequest', 'User-Agent': UA, Accept: 'application/json', ...body && { 'Content-Type': 'application/json' }, ...headers },
      });
      return { status: res.status, text: await res.text().catch(() => null), bot: res.headers.has('x-amzn-waf-action') };
    } catch { return { status: 0, text: null }; }
  }

  // request() for a linked user, with the answers that say something about the session or about us.
  async function ask(user, session, path, options) {
    free(user.id);
    if (!current(user, session)) throw fail(409, 'unlinked'); // meanwhile
    const res = await request(session.cookie, path, options);
    if (res.status === 429 || res.bot) throw pause(user.id);
    let expired = res.status === 401;
    if (res.status === 403) {
      session.probe ??= request(session.cookie, COUNT).finally(() => { session.probe = null; });
      expired = (await session.probe).status === 401;
      if (!expired) throw pause(user.id);
    }
    if (!expired) return res;
    if (!current(user, session)) throw fail(409, 'unlinked');
    sessions.delete(user.id);
    save();
    throw fail(409, 'expired');
  }

  // One request at a time for the same thing, and its answer counts for 25 s.
  async function kept(user, key, make) {
    const session = mine(user);
    for (const [k, hit] of session.kept) if (hit.until <= now()) session.kept.delete(k);
    let hit = session.kept.get(key);
    if (!hit) {
      hit = { until: Infinity, answer: make(session) };
      session.kept.set(key, hit);
      hit.answer.then(() => { hit.until = now() + FRESH; }, () => { if (session.kept.get(key) === hit) session.kept.delete(key); });
    }
    const answer = await hit.answer;
    if (!current(user, session)) throw fail(409, 'unlinked');
    return answer;
  }

  // The rows that pick() finds in the current route or, when that is gone, in the one before it.
  async function read(user, session, name, input, old, pick) {
    let res = await ask(user, session, `${API}/rpc/${name}?input=${encodeURIComponent(JSON.stringify({ json: input }))}`);
    if (res.status === 404) res = await ask(user, session, API + old);
    if (res.status !== 200) throw fail(503, 'tweedehands');
    let body;
    try { body = JSON.parse(res.text); } catch { /* strange */ }
    const rows = pick(body);
    if (!Array.isArray(rows)) throw strange(name, res.status, body);
    return { rows: objects(rows), body, status: res.status };
  }

  const list = user => kept(user, 'list', async session => {
    const name = 'conversations.getConversations';
    const { rows, body, status } = await read(user, session, name, { limit: 50, offset: 0 }, '/conversations/?offset=0&limit=50', b => Array.isArray(result(b)) ? result(b) : b?._embedded?.['mc:conversations']);
    const chats = rows.map(toChat).filter(c => goodId(c.id)).sort((a, b) => (b.last.at ?? '').localeCompare(a.last.at ?? '')).slice(0, 50);
    if (rows.length && !chats.length) throw strange(name, status, body);
    for (const key of session.kept.keys()) if (key !== 'list') session.kept.delete(key); // or a chat that changed would still show its old messages
    return { unread: chats.reduce((n, c) => n + c.unread, 0), chats };
  });

  async function chat(user, id) {
    if (!goodId(id)) throw fail(400, 'message');
    return kept(user, 'chat ' + id, async session => {
      const { rows, body } = await read(user, session, 'conversations.getMessagesForConversation', { conversationId: id },
        `/conversations/${encodeURIComponent(id)}/messages/?offset=0&limit=150&expand=actions,mc:messages:0:150`, b => result(b)?.messages ?? b?._embedded?.['mc:message'] ?? b?._embedded?.['mc:messages']);
      const all = rows.filter(m => typeof m.text === 'string' && m.text.trim()).map(toMessage(body._embedded?.otherParticipant));
      if (all.every(m => m.at)) all.sort((a, b) => a.at.localeCompare(b.at));
      return { messages: all.slice(-150) };
    });
  }

  async function write(user, session, path, body) {
    const page = await ask(user, session, '/', { headers: { Accept: 'text/html' } });
    const token = page.status === 200 && /"xsrfToken"\s*:\s*"([\x21\x23-\x5b\x5d-\x7e]+)"/.exec(page.text)?.[1];
    if (!token) throw fail(503, 'tweedehands');
    return ask(user, session, path, { body, headers: { 'x-mp-xsrf': token } });
  }
  function forget(session, id) { // what this write changes
    session.kept.delete('list');
    session.kept.delete('chat ' + id);
  }

  async function markRead(user, id) {
    if (!goodId(id)) throw fail(400, 'message');
    const session = mine(user), { status } = await write(user, session, API + '/rpc/conversations.markAsRead', { json: { conversationId: id } });
    if (status < 200 || status > 299) throw fail(503, 'tweedehands');
    forget(session, id);
  }

  // Sent once. Only a clear yes or no of 2dehands counts: after anything else the message may have arrived.
  async function send(user, id, text) {
    text = typeof text === 'string' ? text.trim() : '';
    if (!goodId(id) || !text || [...text].length > 2000) throw fail(400, 'message');
    const session = mine(user), { status, text: answer } = await write(user, session, API + '/rpc/conversations.sendTextMessage', { json: { conversationId: id, text, checkRudeLanguage: true } }); // the check of their own page
    forget(session, id);
    if (status >= 400 && status < 500) {
      console.error(`2dehands sendTextMessage: geweigerd (${status})`);
      throw fail(503, 'refused');
    }
    let sure = status >= 200 && status < 300;
    try { sure &&= JSON.parse(answer)?.result !== undefined; } catch { sure = false; } // a web page
    if (!sure) throw fail(503, 'unsure');
  }

  // The first message to the seller of an ad: sent once, like send(), and never when there is a chat about this ad.
  async function start(user, listingId, text) {
    text = typeof text === 'string' ? text.trim() : '';
    const length = [...text].length;
    if (typeof listingId !== 'string' || !/^[am]\d{1,20}$/.test(listingId) || length < 2 || length > 2000) throw fail(400, 'message');
    const session = mine(user), started = session.started ??= new Set();
    const find = async () => { session.kept.delete('list'); return (await list(user)).chats.find(c => c.listingId === listingId); };
    if (started.has(listingId)) throw fail(409, 'exists');
    started.add(listingId); // before any await, or a double click sends two. After a yes it stays: the chat can be late in the list
    try {
      if (await find()) throw fail(409, 'exists');
      const { status, text: answer } = await write(user, session, '/v/api/asq', { itemId: listingId, message: text });
      session.kept.delete('list');
      const ok = status >= 200 && status < 300;
      let success;
      try { success = JSON.parse(answer)?.success; } catch { /* a web page */ }
      if ((status >= 400 && status < 500) || (ok && success === false)) {
        console.error(`2dehands asq: geweigerd (${status})`);
        throw fail(503, 'refused');
      }
      if (!ok || success !== true) throw fail(503, 'unsure');
    } catch (e) { started.delete(listingId); throw e; }
    return { id: (await find().catch(() => null))?.id ?? null }; // it was sent, so nothing here is an error
  }

  // ---- Linking: one login window at a time on this PC.
  let linking = null;         // { id, stop: AbortController, started: promise, timer }
  const ended = new Map();    // user id -> how the last window ended without a login
  function end(it, how) {
    if (linking !== it) return;
    linking = null;
    clearTimeout(it.timer);
    it.stop.abort();
    if (how) ended.set(it.id, how);
  }

  // Do these cookies belong to a login? null: no answer, so ask again.
  async function confirm(id, cookie) {
    free(id);
    const { status } = await request(cookie, COUNT);
    if (status === 403 || status === 429) throw pause(id);
    return status === 200 ? true : status === 401 ? false : null;
  }
  async function open(it, exists) {
    let done;
    try { ({ done } = await login({ url: base + LOGIN, signal: it.stop.signal, check: cookie => confirm(it.id, cookie) })); }
    catch (e) { end(it); throw e; }
    done.then(async cookie => {
      if (!cookie || !await exists()) return end(it, 'closed');
      if (linking !== it) return; // stopped meanwhile
      sessions.set(it.id, { cookie, kept: new Map() });
      try { save(); } catch (e) { sessions.delete(it.id); throw e; }
      end(it);
    }).catch(e => { console.error('2dehands login failed:', e.code ?? e.name); end(it, e.code === 'blocked' ? 'blocked' : 'closed'); });
  }

  // exists() -> is there still an account to link to, by the time the login is done?
  async function link(user, exists = async () => true) {
    free(user.id);
    if (linking && linking.id !== user.id) throw fail(409, 'busy');
    if (!linking) {
      const it = linking = { id: user.id, stop: new AbortController() }; // before any await, or two requests open two windows
      ended.delete(user.id);
      it.timer = setTimeout(() => end(it, 'timeout'), linkTime);
      it.timer.unref();
      it.started = open(it, exists);
    }
    await linking.started;
    return { state: 'waiting' };
  }
  const state = ({ id }) => ({ state: linking?.id === id ? 'waiting' : sessions.has(id) ? 'linked' : ended.get(id) ?? 'off' });

  function unlink({ id }) {
    if (linking?.id === id) end(linking);
    ended.delete(id);
    sessions.delete(id);
    save();
  }

  return { linked: user => sessions.has(user.id), link, state, unlink, list, chat, markRead, send, start };
}

// ---- The login window: Edge with an empty profile that is deleted afterwards, read through its DevTools port.
const PREFIX = 'phonedeals-2dehands-';
function findEdge() {
  const { 'ProgramFiles(x86)': x86, ProgramFiles, LOCALAPPDATA } = process.env;
  return [x86, ProgramFiles, LOCALAPPDATA].filter(Boolean).map(dir => path.join(dir, 'Microsoft/Edge/Application/msedge.exe')).find(exe => fs.existsSync(exe));
}

// The cookies whose domain covers this host, as one header.
function cookieHeader(cookies, host) {
  return cookies.filter(c => (c.domain === host || (c.domain.startsWith('.') && ('.' + host).endsWith(c.domain))) && /^[\x20-\x7e]+$/.test(c.name + c.value))
    .map(c => `${c.name}=${c.value}`).join('; ');
}

// The Edge that uses this profile -> call(method) -> result, or null once it is gone.
async function devtools(profile) {
  const [, port, address] = /^(\d+)\r?\n(\/devtools\/browser\/[\w-]+)/.exec(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8'));
  const ws = new WebSocket(`ws://127.0.0.1:${port}${address}`), waiting = new Map();
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = ws.onclose = () => reject(new Error('devtools')); });
  ws.onmessage = ({ data }) => { const { id, result } = JSON.parse(data); waiting.get(id)?.(result ?? null); waiting.delete(id); };
  ws.onclose = () => { for (const resolve of waiting.values()) resolve(null); waiting.clear(); };
  let n = 0;
  return method => new Promise(resolve => {
    if (ws.readyState !== WebSocket.OPEN) return resolve(null);
    waiting.set(++n, resolve);
    ws.send(JSON.stringify({ id: n, method }));
  });
}

// -> login({ url, signal, check }) -> { done, gone }, or 503 `browser` when there is no Edge. done: the cookies that check()
// confirmed, or null when the window was closed or stopped by the signal. gone: the window and its profile no longer exist.
// Only the tests change exe, args, dir and poll.
function edge({ exe = findEdge, args = [], dir = os.tmpdir(), poll = 2e3 } = {}) {
  const windows = new Map(); // profile -> child
  const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }; // Edge holds its files a moment longer

  // Never by a remembered process id: that can be the user's own Edge by now.
  async function close(profile, child) {
    const call = await Promise.race([devtools(profile).catch(() => null), sleep(3e3)]);
    if (call) await Promise.race([call('Browser.close'), sleep(3e3)]);
    if (child && child.exitCode === null && child.signalCode === null) {
      await once(child, 'exit', { signal: AbortSignal.timeout(call ? 5e3 : 0) }).catch(() => {});
      child.kill();
    }
    await fs.promises.rm(profile, REMOVE).catch(e => console.error('2dehands login: profiel niet verwijderd,', e.code)); // the next start tries again
    windows.delete(profile);
  }
  try { for (const name of fs.readdirSync(dir)) if (name.startsWith(PREFIX)) close(path.join(dir, name)); } catch { /* no reason to stay down */ } // after a hard stop
  process.on('exit', () => {
    for (const [profile, child] of windows) { child.kill(); try { fs.rmSync(profile, REMOVE); } catch { /* the next start */ } }
  });

  async function watch(profile, child, { url, signal, check }) {
    let call, seen = false, asked, last = -Infinity;
    // Edge can hand over to another process of its own, so an exit says little until the port has had time to appear.
    for (let left = Infinity; !call; left--) {
      if (signal.aborted || !left) return null;
      if (left === Infinity && child.exitCode !== null) left = 25;
      call = await devtools(profile).catch(() => sleep(200));
    }
    for (; !signal.aborted; await sleep(poll)) {
      const pages = (await call('Target.getTargets'))?.targetInfos.filter(t => t.type === 'page').length, jar = await call('Storage.getCookies');
      if (!jar || (seen && !pages)) return null; // closed
      seen ||= pages > 0;
      const cookie = cookieHeader(jar.cookies, new URL(url).hostname);
      if (!cookie || cookie === asked || performance.now() - last < 3 * poll) continue; // a login page changes its cookies all the time
      const good = await check(cookie);
      if (good) return cookie;
      last = performance.now();
      asked = good === false ? cookie : undefined;
    }
    return null;
  }

  return async function login({ url, signal, check }) {
    const program = exe();
    if (!program) throw fail(503, 'browser');
    const profile = fs.mkdtempSync(path.join(dir, PREFIX));
    // With an address bar, so the user can see where the password goes. No windowsHide: this window must be seen.
    const child = spawn(program, [...args, `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-sync', '--new-window', url], { stdio: 'ignore' });
    child.on('error', () => {}); // also after the start, when it cannot be stopped
    windows.set(profile, child);
    try { await once(child, 'spawn'); } catch { await close(profile); throw fail(503, 'browser'); }
    const stopped = new Promise(resolve => { if (signal.aborted) resolve(null); signal.addEventListener('abort', () => resolve(null), { once: true }); });
    const done = Promise.race([watch(profile, child, { url, signal, check }), stopped]);
    return { done, gone: done.catch(() => {}).then(() => close(profile, child)) };
  };
}

module.exports = { messages, edge };
