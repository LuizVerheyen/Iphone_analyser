// PhoneDeals with accounts, for the web host (docs/ONLINE.md). It never scrapes: the PC sends the ads, PocketBase keeps
// them and the accounts. Run: node online.js. The handler gets everything passed in, so online.test.js needs no PocketBase.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const L = require('./lib');
const web = require('./web');
const { DEFAULTS } = require('./online/accounts');
const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip);

const MAX_FORM = 10 * 2 ** 10, MAX_SYNC = 5 * 2 ** 20;
const MAX_ANSWERS = 20;
const SESSION = 30 * 86400; // seconds, as long as PocketBase's token
const EMPTY = { revision: 0, lastScrape: null, items: [], refs: [], parts: {}, history: new Map() }; // before the first sync

const fail = (status, code, more) => Object.assign(new Error(code), { status, code }, more);
const sha = s => crypto.createHash('sha256').update(s).digest();
const addressKey = email => typeof email === 'string' ? email.trim().toLowerCase().slice(0, 255) : '';

// At most `max` turns per `time` ms for each key. Taking one throws 429 or returns a function that gives it back.
// Old turns are dropped. Keys are members, or visitors who first passed the limit for everyone together: that keeps this small.
function limiter(max, time) {
  const turns = new Map(); // key -> times, oldest first
  return key => {
    const now = Date.now();
    for (const [k, times] of turns) {
      while (times[0] <= now - time) times.shift();
      if (!times.length) turns.delete(k);
    }
    const mine = turns.get(key) ?? [];
    if (mine.length >= max) throw fail(429, 'throttle');
    mine.push(now);
    turns.set(key, mine);
    return () => { const i = mine.indexOf(now); if (i >= 0) mine.splice(i, 1); };
  };
}

// Sent from this PC itself? tailscale serve passes on requests of other devices from here too, but says so in its headers.
const here = req => /^(::1|(::ffff:)?127\.[\d.]+)$/i.test(req.socket.remoteAddress) && !Object.keys(req.headers).some(h => /^(x-forwarded-|forwarded$|tailscale-)/.test(h));

function readBody(req, max) {
  return new Promise((resolve, reject) => {
    if (+req.headers['content-length'] > max) return reject(fail(413, 'size'));
    let chunks = [], size = 0;
    req.on('data', c => {
      size += c.length;
      if (size <= max) return chunks.push(c);
      chunks = [];
      req.pause();
      reject(fail(413, 'size'));
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    const gone = () => reject(fail(400, 'body')); // the sender hung up
    if (req.destroyed) gone(); else req.on('close', gone);
  });
}
async function readForm(req) {
  let form;
  try { form = JSON.parse(await readBody(req, MAX_FORM)); } catch (e) { throw e.status ? e : fail(400, 'json'); }
  if (form === null || typeof form !== 'object' || Array.isArray(form)) throw fail(400, 'json');
  return form;
}

const POSTCODE = { BE: /^[1-9]\d{3}$/, NL: /^[1-9]\d{3} [A-Z]{2}$/, LU: /^\d{4}$/, FR: /^\d{5}$/, DE: /^\d{5}$/ };
// "12", "12a", "12-14", "12/3", "12 bis", "12 bus 3" at the end, or "12, rue ..." at the start. A year is part of the name: "Plein 1940-1945".
const NUMBER = /\d+\s?([a-z]|bis|ter)?(\s?[-/]\s?\d*[a-z]?|,?\s?(bus|bte|bo[iî]te|box)\.?\s?\w+){0,2}$/i;
const NUMBER_FIRST = /^\d+\s?([a-z]|bis|ter)?,?\s+(rue|avenue|av\.?|boulevard|bd\.?|chemin|place|impasse|route|all[ée]e|chauss[ée]e|quai|square)\s/i;
const YEAR = /(^|\s)(1[5-9]|20)\d\d(\s?-\s?((1[5-9]|20)\d\d|\d\d))?$/;
function hasHouseNumber(street) {
  const s = street.replace(/[\s.,]+$/, '');
  return NUMBER_FIRST.test(s) || (NUMBER.test(s) && !YEAR.test(s));
}

// Known fields only, or 400. Lengths count characters, not UTF-16 units.
function checkSettings({ name, onboarded, homes, minProfit, alertMinProfit, templates }) {
  const need = (ok, code = 'settings', more) => { if (!ok) throw fail(400, code, more); };
  const text = (v, min, max) => {
    need(typeof v === 'string');
    v = v.trim().replace(/\s+/g, ' ');
    need([...v].length >= min && [...v].length <= max);
    return v;
  };
  const amount = v => Number.isInteger(v) && v >= 0 && v <= 2000;
  need(typeof onboarded === 'boolean' && Array.isArray(homes) && homes.length <= 5 && amount(minProfit) && amount(alertMinProfit));
  const clean = homes.map((h, i) => {
    need(h !== null && typeof h === 'object' && typeof h.country === 'string' && Object.hasOwn(POSTCODE, h.country));
    const home = { name: text(h.name, 1, 30), street: text(h.street, 2, 80), postcode: text(h.postcode, 1, 10).toUpperCase(), country: h.country };
    if (home.country === 'NL') home.postcode = home.postcode.replace(/^(\d{4})([A-Z]{2})$/, '$1 $2');
    if (home.country === 'LU') home.postcode = home.postcode.replace(/^L-?/, '');
    need(POSTCODE[home.country].test(home.postcode));
    need(!hasHouseNumber(home.street), 'housenumber', { home: i });
    return home;
  });
  need(new Set(clean.map(h => h.name)).size === clean.length);
  if (templates !== undefined) { // left out by an older open tab: the route keeps the stored ones
    need(Array.isArray(templates) && templates.length <= 5);
    templates = templates.map(t => {
      need(t !== null && typeof t === 'object' && typeof t.text === 'string');
      const lines = t.text.replace(/\r\n/g, '\n').trim(); // not text(): the line breaks stay
      need(lines && [...lines].length <= 500);
      return { name: text(t.name, 1, 30), text: lines };
    });
    need(Buffer.byteLength(JSON.stringify(templates)) <= 6000); // the settings field in PocketBase holds 10000, homes included
  }
  return { name: text(name, 0, 40), onboarded, homes: clean, minProfit, templates,
    alertMinProfit: Math.max(minProfit, alertMinProfit) }; // below minProfit an ad is no deal, so there is nothing to report
}

// The policy allows the inline scripts and on...="" handlers of index.html by their hash, so a changed page needs a restart and no edit here.
// Inline styles stay allowed: the views use style="" everywhere.
function policy(root) {
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8').replace(/\r\n?/g, '\n'); // browsers hash the text with \n
  const SCRIPT = /<script\b(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g;
  const handlers = [...html.replace(SCRIPT, '').matchAll(/\son\w+="([^"]*)"/g)];
  const inline = [...html.matchAll(SCRIPT), ...handlers].map(m => ` 'sha256-${sha(m[1]).toString('base64')}'`).join('') + (handlers.length ? " 'unsafe-hashes'" : ''); // the name is worse than it is: only handlers with these hashes
  return ["default-src 'none'", `script-src 'self'${inline}`, "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com',
    "img-src 'self' https: data: blob:", "connect-src 'self' https://tiles.openfreemap.org", "worker-src 'self' blob:", // map tiles and MapLibre's worker
    "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
}

// lan: on the home network, reached by any name or address of this PC instead of publicUrl alone (online/home.js).
// accounts, snapshot, places, telegram and messages: see online/. Without messages the 2dehands inbox does not exist.
// ready() -> false until PocketBase has been set up.
function online({ publicUrl, syncKey, accounts, snapshot, places, telegram, messages, lan = false, ready = () => true, root = __dirname }) {
  const { host, protocol } = new URL(publicUrl), https = protocol === 'https:'; // the proxy ends the HTTPS, so only this address knows
  const HEADERS = {
    'Cache-Control': 'no-store', // serve() replaces it for files
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': policy(root),
    'Referrer-Policy': 'same-origin', // not no-referrer: that can turn the Origin header into "null"
    ...https && { 'Strict-Transport-Security': 'max-age=31536000' },
  };
  // __Host-: another site on the same parent domain, as every site on the host's temporary domain is, cannot plant its own session.
  const COOKIE = https ? '__Host-pd_session' : 'pd_session', session = new RegExp(`(?:^|;)\\s*${COOKIE}=([\\w.-]+)\\s*(?:;|$)`);
  const strangeHosts = new Set();
  const key = sha(syncKey);
  const everyone = limiter(60, 60e3), failedLogins = limiter(10, 15 * 60e3), mails = limiter(3, 3600e3); // visitors
  const lookups = limiter(10, 3600e3), tokens = limiter(10, 3600e3), sends = limiter(10, 60e3); // members
  const answers = new Map(); // user id -> { key, body: promise of the gzip }, least recently used first
  let calculating = Promise.resolve(); // one answer at a time: each takes a few MB until it is packed

  const data = () => snapshot.get() ?? EMPTY;
  const awake = () => { if (!ready()) throw fail(503, 'unavailable'); };
  const setSession = (res, token, age = SESSION) => res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${https ? '; Secure' : ''}`);

  // What the browser may know of a user: picked by name, so coordinates, keys and tokens cannot slip through.
  async function me(req, user, connection) {
    const { name, onboarded, homes, minProfit, alertMinProfit, templates } = user.settings;
    const settings = { name, onboarded, homes: homes.map(({ name, street, postcode, country, exact }) => ({ name, street, postcode, country, exact })), minProfit, alertMinProfit, templates };
    const { state, bot, link } = connection ?? await telegram.status(user);
    return { mode: 'online', user: { email: user.email, settings, telegram: { state, bot, link }, messages: messages && { linked: messages.linked(user), here: here(req) } } };
  }

  async function visitor(req) {
    const token = session.exec(req.headers.cookie)?.[1];
    if (!token) return null; // also while PocketBase sleeps: the page can show the login form
    awake();
    return accounts.me(token);
  }
  async function member(req) {
    const user = await visitor(req);
    if (!user) throw fail(401, 'login');
    return user;
  }
  async function form(req) { // of someone who is not logged in
    awake();
    everyone('');
    return readForm(req);
  }

  // Coordinates for new and changed homes; the others keep what they have. Gives nothing back unless every home is found.
  async function locate(homes, user) {
    const known = homes.map(h => user.settings.homes.find(o => o.street === h.street && o.postcode === h.postcode && o.country === h.country));
    const undo = known.includes(undefined) && lookups(user.id);
    const found = [], suggestions = [];
    for (const [i, home] of homes.entries()) {
      const { street, postcode, country } = home;
      const spot = known[i] ?? await places.find({ street, postcode, country }).catch(e => { undo(); throw e; });
      if (!spot) throw fail(400, 'address', { home: i });
      found.push({ ...home, lat: spot.lat, lon: spot.lon, exact: spot.exact });
      suggestions.push(spot.suggestions);
    }
    return { found, suggestions };
  }

  const evaluate = ({ items, refs, parts }, { homes, minProfit }) => L.appraise(items, refs, parts,
    { homes: Object.fromEntries(homes.map(h => [h.name, { lat: h.lat, lon: h.lon }])), minProfit, sellFactor: L.CONFIG.sellFactor });

  async function calculate(now, settings) {
    const config = { homes: Object.fromEntries(settings.homes.map(h => [h.name, true])), minProfit: settings.minProfit, sellFactor: L.CONFIG.sellFactor, alertMinProfit: settings.alertMinProfit };
    return gzip(JSON.stringify(web.answer({ lastScrape: now.lastScrape, running: false, config, listings: evaluate(now, settings) })));
  }
  function answerFor({ id, settings }) {
    const now = data(), key = JSON.stringify([now.revision, settings]);
    let hit = answers.get(id);
    answers.delete(id);
    if (hit?.key !== key) {
      hit = { key, body: calculating.then(() => calculate(now, settings)) };
      calculating = hit.body.catch(() => {});
      hit.body.catch(() => { if (answers.get(id) === hit) answers.delete(id); });
    }
    answers.set(id, hit);
    if (answers.size > MAX_ANSWERS) answers.delete(answers.keys().next().value);
    return hit.body;
  }

  // New deals to everyone with a connected bot. telegram.alert() evaluates for one user at a time and skips a run while it is busy.
  async function alerts() {
    // shortcut: the first 500 connected users, ask for more pages when there are ever more
    const query = new URLSearchParams({ perPage: 500, skipTotal: 1, filter: "chat != ''", expand: 'user', fields: 'expand.user.id,expand.user.settings' }); // never the token
    const res = await accounts.superuser('/api/collections/telegram/records?' + query);
    if (!res.ok) throw fail(503, 'unavailable');
    const users = (await res.json()).items.map(r => r.expand?.user).filter(Boolean).map(u => ({ id: u.id, settings: { ...DEFAULTS, ...u.settings } }));
    const now = data();
    await telegram.alert(users.map(({ id, settings }) => ({ user: { id, settings }, lastScrape: now.lastScrape, listings: () => evaluate(now, settings) })));
  }

  const routes = {
    'GET /app/me': async (req, res) => {
      const user = await visitor(req);
      return user ? web.json(req, res, await me(req, user)) : web.json(req, res, { mode: 'online' }, 401);
    },
    'POST /app/signup': async (req, res) => {
      const { email, password, invite } = await form(req);
      const { token, user } = await accounts.signup({ email, password, invite });
      setSession(res, token);
      return web.json(req, res, await me(req, user, { state: 'off' }), 201);
    },
    'POST /app/login': async (req, res) => {
      const { email, password } = await form(req);
      const undo = failedLogins(addressKey(email)); // counted before the answer, or guesses sent at the same time all get through
      const { token, user } = await accounts.login({ email, password }).catch(e => { if (e.status !== 401) undo(); throw e; });
      undo();
      const answer = await me(req, user); // first: no session along with a 503
      setSession(res, token);
      return web.json(req, res, answer);
    },
    'POST /app/logout': async (req, res) => {
      setSession(res, '', 0);
      res.writeHead(204).end();
    },
    'POST /app/forgot': async (req, res) => {
      const { email } = await form(req);
      const undo = mails(addressKey(email));
      await accounts.forgot(email).catch(e => { undo(); throw e; });
      res.writeHead(202).end();
    },
    'POST /app/reset': async (req, res) => {
      const { token, password } = await form(req);
      await accounts.reset(token, password);
      res.writeHead(204).end();
    },
    'PUT /app/settings': async (req, res) => {
      const user = await member(req), settings = checkSettings(await readForm(req));
      const { found, suggestions } = await locate(settings.homes, user);
      settings.homes = found;
      settings.templates ??= user.settings.templates;
      const answer = await me(req, await accounts.saveSettings(user, settings));
      answer.user.settings.homes.forEach((h, i) => { h.suggestions = suggestions[i]; }); // only in this answer, never saved
      return web.json(req, res, answer);
    },
    'POST /app/telegram': async (req, res) => {
      const user = await member(req), { token } = await readForm(req);
      tokens(user.id);
      return web.json(req, res, await me(req, user, await telegram.connect(user, token)));
    },
    'POST /app/telegram/check': async (req, res) => {
      const user = await member(req);
      return web.json(req, res, await me(req, user, await telegram.check(user)));
    },
    'DELETE /app/telegram': async (req, res) => {
      const user = await member(req);
      return web.json(req, res, await me(req, user, await telegram.disconnect(user)));
    },
    'GET /app/data': async (req, res) => {
      const body = await answerFor(await member(req)), headers = { 'Content-Type': 'application/json', Vary: 'Accept-Encoding' };
      if (web.takesGzip(req)) return res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip' }).end(body);
      res.writeHead(200, headers).end(await gunzip(body));
    },
    'GET /app/history': async (req, res, url) => {
      await member(req);
      return web.json(req, res, data().history.get(url.searchParams.get('id')) ?? []);
    },
    'POST /app/sync': async (req, res) => {
      const given = /^Bearer (.+)$/.exec(req.headers.authorization)?.[1] ?? '';
      if (!crypto.timingSafeEqual(sha(given), key)) throw fail(401, 'key');
      awake();
      await snapshot.receive(await readBody(req, MAX_SYNC));
      answers.clear(); // made from the old ads
      res.writeHead(204).end();
      alerts().catch(e => console.error('alerts failed:', e.status ? e.code : e.name)); // the PC does not wait for this
    },
  };

  if (messages) Object.assign(routes, {
    'POST /app/messages/link': async (req, res) => {
      const user = await member(req);
      if (!here(req)) throw fail(403, 'here'); // the window opens on this PC
      return web.json(req, res, await messages.link(user, () => visitor(req).then(Boolean, () => true)), 202);
    },
    'GET /app/messages/link': async (req, res) => web.json(req, res, messages.state(await member(req))),
    'DELETE /app/messages/link': async (req, res) => {
      const user = await member(req);
      messages.unlink(user);
      return web.json(req, res, await me(req, user));
    },
    'GET /app/messages': async (req, res) => web.json(req, res, await messages.list(await member(req))),
    'GET /app/messages/chat': async (req, res, url) => web.json(req, res, await messages.chat(await member(req), url.searchParams.get('id'))),
    'POST /app/messages/read': async (req, res) => {
      const user = await member(req), { id } = await readForm(req);
      await messages.markRead(user, id);
      res.writeHead(204).end();
    },
    'POST /app/messages/send': async (req, res) => {
      const user = await member(req), { id, text } = await readForm(req), undo = sends(user.id);
      await messages.send(user, id, text).catch(e => { if (e.code === 'message') undo(); throw e; });
      res.writeHead(204).end();
    },
    'POST /app/messages/start': async (req, res) => {
      const user = await member(req), { listingId, text } = await readForm(req), undo = sends(user.id);
      return web.json(req, res, await messages.start(user, listingId, text).catch(e => { if (e.code === 'message' || e.code === 'exists') undo(); throw e; }));
    },
  });

  return web.guard(async (req, res) => {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    const get = req.method === 'GET' || req.method === 'HEAD';
    if (!get) res.setHeader('Connection', 'close'); // an answer before the body was read must not wait for the rest of it
    const given = (req.headers.host || '').toLowerCase();
    if (lan ? !web.allowedHost(given) : given !== host) {
      if (strangeHosts.size < 5 && !strangeHosts.has(given)) { // the owner has no other way to see what the proxy passes on
        strangeHosts.add(given);
        console.error(`refused (403): Host is ${JSON.stringify(given.slice(0, 100))}, X-Forwarded-Host is ${JSON.stringify(req.headers['x-forwarded-host']?.slice(0, 100))}, PUBLIC_URL says ${host}`);
      }
      throw fail(403, 'host');
    }
    const at = web.address(req);
    if (!at) throw fail(400, 'address');
    const { url, p } = at;
    if (!p.startsWith('/app/')) {
      if (!get) throw fail(405, 'method');
      return web.serve(req, res, root, p);
    }
    const run = routes[`${get ? 'GET' : req.method} ${p}`];
    if (!run) throw fail(404, 'route');
    if (!get && p !== '/app/sync') {
      if (req.headers.origin !== (lan ? web.ownOrigin(given) : publicUrl)) throw fail(403, 'origin');
      if (req.method !== 'DELETE' && !/^application\/json\s*(;|$)/i.test(req.headers['content-type'])) throw fail(415, 'type');
    }
    return run(req, res, url);
  });
}

// Environment -> settings, or an error that names every variable to fix, never its value.
function config(env) {
  const wrong = [];
  const check = (name, ok, text) => { if (!ok) wrong.push(`${name} ${text}`); return env[name]; };
  const origin = v => URL.canParse(v) && new URL(v).origin === v && (v.startsWith('https://') || ['localhost', '127.0.0.1'].includes(new URL(v).hostname));
  const ORIGIN = 'moet een https-adres zijn zonder pad of schuine streep op het einde (http:// kan alleen voor localhost of 127.0.0.1)';
  const publicUrl = check('PUBLIC_URL', origin(env.PUBLIC_URL), ORIGIN);
  const c = {
    publicUrl,
    port: +check('PORT', /^\d{1,5}$/.test(env.PORT) && +env.PORT > 0 && +env.PORT < 65536, 'moet een poortnummer zijn'),
    pbUrl: check('PB_URL', !env.PB_URL || origin(env.PB_URL), ORIGIN) || publicUrl,
    email: check('PB_SUPERUSER_EMAIL', env.PB_SUPERUSER_EMAIL, 'ontbreekt'),
    password: check('PB_SUPERUSER_PASSWORD', env.PB_SUPERUSER_PASSWORD, 'ontbreekt'),
    invite: check('INVITE_CODE', /^\S.{10,}\S$/.test(env.INVITE_CODE || ''), 'moet minstens 12 tekens hebben, zonder spatie aan het begin of einde'),
    syncKey: check('SYNC_KEY', /^[\x21-\x7e]{32,}$/.test(env.SYNC_KEY || ''), 'moet minstens 32 tekens hebben, zonder spaties of accenten'),
  };
  if (wrong.length) throw new Error('Instellingen kloppen niet:\n- ' + wrong.join('\n- '));
  return c;
}

// Resolves when PocketBase is set up and the ads are loaded.
async function serve({ publicUrl, port, pbUrl, email, password, invite, syncKey }, { host, lan, messages } = {}) {
  const accounts = require('./online/accounts').accounts({ pbUrl, email, password, invite }), { superuser } = accounts;
  const snapshot = require('./online/snapshot').snapshot({ superuser });
  const places = require('./online/places').places({ url: process.env.GEOCODER_URL });
  const telegram = require('./online/telegram').telegram({ superuser });
  const { setup } = require('./online/setup');
  let ready = false;
  const server = http.createServer(online({ publicUrl, syncKey, accounts, snapshot, places, telegram, messages, lan, ready: () => ready }));
  server.listen(port, host, () => console.log(`PhoneDeals online: ${publicUrl}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => {
    server.close(() => process.exit());
    setTimeout(() => process.exit(), 5e3).unref(); // a request that hangs must not hold up a new deploy
  });

  // PocketBase may still be asleep: the page is served meanwhile, the rest answers 503.
  let last;
  for (let wait = 2e3; !ready; wait = Math.min(wait * 2, 60e3)) {
    try {
      await setup(superuser, { publicUrl });
      await snapshot.load();
      ready = true;
      console.log(`ready, ${snapshot.get()?.items.length ?? 0} ads loaded`);
    } catch (e) {
      if (e.message !== last) console.error('not ready, trying again:', last = e.message);
      await new Promise(resolve => setTimeout(resolve, wait));
    }
  }
}

module.exports = { online, serve, config, hasHouseNumber, here };
if (require.main === module) (async () => serve(config(process.env)))().catch(e => { console.error(e.message); process.exit(1); });
