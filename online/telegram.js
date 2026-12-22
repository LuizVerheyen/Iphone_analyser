// Every user has an own Telegram bot; new deals go to them through it. One record per connection in the collection `telegram`.
// The token is part of Telegram's URL: no URL, token, chat id or error of fetch may reach a log or an error message.
const crypto = require('crypto');
const L = require('../lib');
const message = require('../message');

const TIMEOUT = 10e3;
const PATH = '/api/collections/telegram/records';
const fail = (status, code, message = code) => Object.assign(new Error(message), { status, code });

// What the browser may know.
const view = r => !r ? { state: 'off' }
  : r.chat ? { state: 'on', bot: r.bot }
  : { state: 'waiting', bot: r.bot, link: `https://t.me/${r.bot}?start=${r.code}` };

// pause: ms between two users in an alert run. Only the tests change it.
function telegram({ superuser, fetch = globalThis.fetch, pause = 200 }) {
  // -> { ok, status, result, retry }. status 0: no usable answer.
  async function call(token, method, body = {}) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT),
      });
      const json = JSON.parse(await res.text());
      return { ok: res.ok && json.ok === true, status: res.status, result: json.result, retry: json.parameters?.retry_after };
    } catch { return { ok: false, status: 0 }; }
  }

  // -> the answer, or null when the record is gone.
  async function records(method, path, json) {
    const res = await superuser(PATH + path, { method, json });
    if (res.ok && res.status === 204) return null;
    if (res.status === 404 && ['PATCH', 'DELETE'].includes(method)) { await res.body?.cancel(); return null; }
    const body = await res.text().catch(() => ''); // cut off halfway
    if (!res.ok) throw fail(503, 'unavailable', `PocketBase: ${method} telegram gaf ${res.status}`);
    try { return JSON.parse(body); } catch { throw fail(503, 'unavailable', `PocketBase: geen JSON (${res.status})`); }
  }
  const find = async user => (await records('GET', '?perPage=1&skipTotal=1&filter=' + encodeURIComponent(`user='${user.id}'`))).items[0] ?? null;
  const remove = record => records('DELETE', '/' + record.id);

  const status = async user => view(await find(user));

  // A new connection is always a new record. An alert run still busy with the old one then changes nothing here.
  async function connect(user, token) {
    token = typeof token === 'string' ? token.trim() : '';
    if (!/^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(token)) throw fail(400, 'token'); // it goes into a URL
    const me = await call(token, 'getMe'), bot = String(me.result?.username ?? '');
    if ([401, 404].includes(me.status)) throw fail(400, 'token');
    if (!me.ok || !/^\w{3,40}$/.test(bot)) throw fail(503, 'telegram');
    await disconnect(user);
    return view(await records('POST', '', {
      user: user.id, token, bot, chat: '', code: crypto.randomBytes(16).toString('hex'), alerted: null,
    }));
  }

  async function disconnect(user) {
    const record = await find(user);
    if (record) await remove(record);
    return view(null);
  }

  async function check(user) {
    const record = await find(user);
    if (!record) throw fail(400, 'start');
    if (record.chat) return view(record);
    // The newest 100. Without offset Telegram gives the oldest, and a positive offset would drop what was read,
    // so that a second check no longer finds it. Telegram does forget everything older than these 100.
    const updates = await call(record.token, 'getUpdates', { offset: -100, limit: 100 });
    if (updates.status === 409) throw fail(400, 'webhook'); // another program reads this bot
    if (updates.status === 401) { await remove(record); throw fail(400, 'token'); } // revoked in the meantime
    if (!updates.ok || !Array.isArray(updates.result)) throw fail(503, 'telegram');
    const chat = updates.result.findLast(u => u?.message?.text === `/start ${record.code}`
      && u.message.chat?.type === 'private' && Number.isSafeInteger(u.message.chat.id))?.message.chat.id;
    if (!chat) throw fail(400, 'start');
    const saved = await records('PATCH', '/' + record.id, { chat: String(chat), code: '' });
    if (!saved) throw fail(400, 'start'); // disconnected or connected again in another window
    // Connected, even when this message does not arrive.
    await call(record.token, 'sendMessage', { chat_id: String(chat), text: 'PhoneDeals is gekoppeld. Nieuwe deals komen hier binnen.' });
    return view(saved);
  }

  const until = new Map();   // record id -> no messages before this time (429)
  const unsaved = new Map(); // record id -> `alerted` that PocketBase did not take, so nobody gets the same deals every round

  async function save(record, alerted) {
    unsaved.set(record.id, alerted);
    await records('PATCH', '/' + record.id, { alerted });
    unsaved.delete(record.id);
  }

  // The rules of sendAlerts() in daily.js. Resolves to true when something was sent to Telegram.
  async function report({ user, listings, lastScrape }) {
    if (!lastScrape) return;
    const record = await find(user);
    if (!record?.chat || until.get(record.id) > Date.now()) return;
    until.delete(record.id);
    const ads = listings();
    if (!ads.length) return; // forgetting everything now would report it all again after the next sync
    const live = Date.parse(lastScrape) - 15 * 60e3;
    const pick = known => L.pickAlerts(ads.filter(l => Date.parse(l.lastSeen) > live), known, user.settings.alertMinProfit);

    const before = unsaved.get(record.id) ?? record.alerted;
    if (!before) return save(record, Object.fromEntries(pick({}).map(l => [l.id, true]))); // the first run is silent
    const alerted = Object.fromEntries(ads.filter(l => before[l.id]).map(l => [l.id, true]));
    const deals = pick(alerted).slice(0, 5); // the rest follows next round
    if (deals.length) {
      const sent = await call(record.token, 'sendMessage', {
        chat_id: record.chat, text: message(deals, deals.length === 1 ? 'Nieuwe iPhone-deal' : `${deals.length} nieuwe iPhone-deals`),
        parse_mode: 'HTML', disable_web_page_preview: true,
      });
      if ([401, 403].includes(sent.status)) { await remove(record); return true; } // revoked or blocked: off
      if (sent.status === 429) { until.set(record.id, Date.now() + (sent.retry > 0 ? sent.retry : 60) * 1000); return true; }
      if (!sent.ok) throw fail(503, 'telegram', `Telegram: sendMessage gaf ${sent.status || 'geen antwoord'}`);
      for (const l of deals) alerted[l.id] = true; // only after a successful send
    }
    if (deals.length || unsaved.has(record.id) || Object.keys(alerted).length < Object.keys(before).length) await save(record, alerted);
    return deals.length > 0;
  }

  // users: [{ user, listings, lastScrape }]. user = { id, settings }. listings() -> ALL ads of the snapshot, evaluated with
  // this user's settings (not only those still online: the rest would be forgotten and reported twice); it is only called
  // for users with a connected bot. lastScrape = the snapshot's. Never rejects. A call during a run does nothing: the next sync brings everything again.
  let running = false;
  async function alert(users) {
    if (running) return;
    running = true;
    try {
      for (const one of users) {
        try { if (await report(one)) await new Promise(r => setTimeout(r, pause)); }
        // Only our own errors have a status, and their texts are safe to show.
        catch (e) { console.error('telegram alert failed:', e.status ? e.message : e.name); }
      }
    } finally { running = false; }
  }

  return { connect, check, disconnect, status, alert };
}

module.exports = { telegram };
