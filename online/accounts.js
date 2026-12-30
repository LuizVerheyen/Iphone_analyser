// Accounts live in PocketBase, reached over its REST API. /api is public, so setup.js closes everything there:
// all changes go through this file with the superuser. Error messages never hold an address, password or token.
const crypto = require('crypto');

const TIMEOUT = 15e3;    // PocketBase sleeps when idle and needs a few seconds to wake up
const CACHE_TIME = 60e3; // also the longest an old session can live on after a password reset outside our server
const CACHE_MAX = 200;

const fail = (status, code, message = code) => Object.assign(new Error(message), { status, code });
const down = why => fail(503, 'unavailable', `PocketBase: ${why}`);
const sha = s => crypto.createHash('sha256').update(s).digest();
const mail = v => typeof v === 'string' ? v.trim().toLowerCase() : '';
// PocketBase counts characters, but bcrypt refuses more than 72 bytes.
const goodPassword = p => typeof p === 'string' && [...p].length >= 10 && [...p].length <= 71 && Buffer.byteLength(p) <= 72;
const DEFAULTS = { name: '', onboarded: false, homes: [], minProfit: 60, alertMinProfit: 100, templates: [
  { name: 'Nog beschikbaar', text: 'Dag, is de {model} nog beschikbaar? Zo ja, wanneer kan ik hem komen ophalen?' },
  { name: 'Bod doen', text: 'Dag, ik heb interesse in de {model}. Je vraagt {prijs}. Wat is je beste prijs?' },
  { name: 'Meer info', text: 'Dag, ik heb interesse in de {model}. Ik heb nog enkele vragen:\n- Hoeveel procent is de batterijconditie?\n- Is het iCloud-slot verwijderd?\n- Zijn er defecten?\nAlvast bedankt!' },
] };
// Anything else in the record, such as the user key, stays behind.
const toUser = r => ({ id: r.id, email: r.email, settings: { ...DEFAULTS, ...r.settings } });

// The host can answer for a sleeping PocketBase with an HTML page: anything but JSON counts as no answer.
async function read(res) {
  try { return JSON.parse(await res.text()); } catch { throw down(`geen JSON (${res.status})`); }
}

function accounts({ pbUrl, email, password, invite, fetch = globalThis.fetch }) {
  // Like fetch, plus `json` for a JSON body.
  async function call(path, { json, ...options } = {}) {
    const headers = new Headers(options.headers);
    if (json !== undefined) { headers.set('Content-Type', 'application/json'); options.body = JSON.stringify(json); }
    try { return await fetch(pbUrl + path, { signal: AbortSignal.timeout(TIMEOUT), ...options, headers }); }
    catch (e) { throw down(e.name === 'TimeoutError' ? 'geen antwoord op tijd' : 'niet bereikbaar'); }
  }

  let session = null; // promise of the superuser token, so calls at the same time share one login
  const signIn = () => session ??= (async () => {
    const res = await call('/api/collections/_superusers/auth-with-password', { method: 'POST', json: { identity: email, password } });
    if (!res.ok) throw down(`superuser kan niet inloggen (${res.status})`);
    return (await read(res)).token;
  })().catch(e => { session = null; throw e; });

  // The one door to PocketBase for setup.js, snapshot.js, telegram.js and export-users.js:
  // superuser(path, options) -> Response, options as in fetch plus `json`. The body must not be a stream: it can be sent twice.
  // Every answer comes back as it is, also a 4xx; without an answer it throws 503 `unavailable`.
  // PocketBase treats an expired token as a visitor. Closed routes then give 401 or 403 and public ones, sooner or later,
  // 429: a real superuser has no rate limit. None of the three has changed anything, so trying again is safe.
  async function superuser(path, options = {}) {
    for (let again = false; ; again = true) {
      const mine = signIn(), headers = new Headers(options.headers);
      headers.set('Authorization', await mine);
      const res = await call(path, { ...options, headers });
      if (again || ![401, 403, 429].includes(res.status)) return res;
      await res.body?.cancel();
      if (session === mine) session = null; // unless another call already logged in again
    }
  }
  // As superuser, because all users come from this server's one IP address and must not share a visitor's rate limit.
  const post = (action, json) => superuser('/api/collections/users/' + action, { method: 'POST', json });

  const cache = new Map(); // session token -> { user, until }, oldest first
  let changes = 0;         // an answer asked before a change must not enter the cache after it

  async function login({ email, password }) {
    if (!mail(email) || typeof password !== 'string' || !password) throw fail(401, 'login');
    const res = await post('auth-with-password', { identity: mail(email), password, identityField: 'email' });
    const body = await read(res);
    if (res.status === 400) throw fail(401, 'login');
    if (!res.ok) throw down(`inloggen gaf ${res.status}`);
    return { token: body.token, user: toUser(body.record) };
  }

  async function signup({ email, password, invite: code }) {
    if (!invite || typeof code !== 'string' || !crypto.timingSafeEqual(sha(code), sha(invite))) throw fail(400, 'invite');
    email = mail(email);
    if (email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail(400, 'email');
    if (!goodPassword(password)) throw fail(400, 'password');
    // Sent once: after a timeout the account may exist, and the next attempt then says so.
    const res = await post('records', { email, password, passwordConfirm: password, settings: DEFAULTS });
    const { data } = await read(res);
    if (res.status === 400 && data?.email) throw fail(400, data.email.code === 'validation_not_unique' ? 'exists' : 'email');
    if (res.status === 400 && data?.password) throw fail(400, 'password');
    if (!res.ok) throw down(`account maken gaf ${res.status}`);
    return login({ email, password });
  }

  // PocketBase checks the signature, the lifetime and whether the password has changed since.
  async function me(token) {
    if (typeof token !== 'string' || token.length > 2000 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
    const now = Date.now(), before = changes, hit = cache.get(token);
    if (hit?.until > now) return hit.user;
    cache.delete(token);
    const res = await call('/api/collections/users/auth-refresh', { method: 'POST', headers: { Authorization: token } });
    const body = await read(res);
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw down(`sessie controleren gaf ${res.status}`);
    const user = toUser(body.record);
    if (before === changes) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(token, { user, until: now + CACHE_TIME });
    }
    return user;
  }

  async function forgot(email) {
    const res = await post('request-password-reset', { email: mail(email) });
    if (res.status === 204) return;
    await read(res);
    if (res.status !== 400) throw down(`herstelmail gaf ${res.status}`); // 400: not an address, which is nobody's business
  }

  async function reset(token, password) {
    if (!goodPassword(password)) throw fail(400, 'password');
    if (typeof token !== 'string' || !token) throw fail(400, 'token');
    const res = await post('confirm-password-reset', { token, password, passwordConfirm: password });
    if (res.status !== 204) {
      const { data } = await read(res);
      if (res.status !== 400) throw down(`wachtwoord wijzigen gaf ${res.status}`);
      throw fail(400, data?.password && !data.token ? 'password' : 'token');
    }
    changes++;
    cache.clear(); // the old sessions of this user are no longer valid
  }

  // Replaces all settings; online.js has already validated them.
  async function saveSettings(user, settings) {
    const res = await superuser('/api/collections/users/records/' + encodeURIComponent(user.id), { method: 'PATCH', json: { settings } });
    const body = await read(res);
    if (res.status === 404) throw fail(401, 'login'); // the account was removed
    if (!res.ok) throw down(`instellingen bewaren gaf ${res.status}`);
    changes++;
    for (const [token, hit] of cache) if (hit.user.id === user.id) cache.delete(token);
    return toUser(body);
  }

  return { signup, login, me, forgot, reset, saveSettings, superuser };
}

module.exports = { accounts, DEFAULTS };
