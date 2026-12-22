// The request handler on a random port, with made-up data and a temporary project folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const web = require('./web');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonedeals-'));
const put = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
for (const [file, text] of Object.entries({
  'secret.json': 'SECRET', '.secret': 'SECRET', 'public/.secret': 'SECRET', 'public/.hidden/a.js': 'SECRET',
  'public/index.html': 'home', 'public/css/base.css': 'css', 'public/js/main.js': 'js', 'app.ico': 'ico',
  'node_modules/motion/dist/motion.js': 'motion', 'node_modules/maplibre-gl/package.json': 'SECRET',
  'node_modules/maplibre-gl/dist/maplibre-gl.mjs': 'map', 'node_modules/maplibre-gl/dist/maplibre-gl.css': 'mapcss',
  'node_modules/maplibre-gl/dist/maplibre-gl.mjs.map': 'SECRET', 'node_modules/maplibre-gl/dist/sub/x.mjs': 'SECRET', 'node_modules/maplibre-gl/x.mjs': 'SECRET',
})) put(file, text);

const DATA = {
  lastScrape: '2026-12-21T10:00:00.000Z', running: false, listings: [{ id: 'm1', title: 'iPhone 13 é', rides: { Gent: { km: 5, min: 9 } } }],
  config: { homes: { Gent: { lat: 51.0543, lon: 3.7174 }, Thuis: { lat: 50.1234, lon: 4.5678 } }, minProfit: 60, sellFactor: 0.9, alertMinProfit: 100, vat: 1.21, lowBattery: 85 },
};
const HISTORY = { m1: [{ at: '2026-12-20T10:00:00.000Z', price: 200, priceType: 'FIXED' }, { at: '2026-12-21T10:00:00.000Z', price: 180, priceType: 'FIXED' }] };

// Starts a handler and returns a raw client: fetch() would tidy up "..", unzip and refuse a Host header.
async function start(t, deps = {}) {
  const server = http.createServer(web({ root, getData: () => DATA, history: id => HISTORY[id] || [], startScrape: () => {}, ...deps }));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const { port } = server.address();
  return (url, { method = 'GET', ...headers } = {}) => new Promise((resolve, reject) => {
    http.request({ port, host: '127.0.0.1', path: url, method, agent: false, setHost: false, headers: { Host: `localhost:${port}`, ...headers } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c)).on('end', () => { const raw = Buffer.concat(chunks); resolve({ status: res.statusCode, headers: res.headers, raw, body: raw.toString() }); });
    }).on('error', reject).end();
  });
}
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('GET /app/data: names of the homes, never their coordinates', async t => {
  const get = await start(t);
  const res = await get('/app/data');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.headers['content-type'], 'application/json');
  assert.deepStrictEqual(JSON.parse(res.body), { ...DATA, config: { homes: ['Gent', 'Thuis'], minProfit: 60, sellFactor: 0.9, alertMinProfit: 100 } });
  assert.doesNotMatch(res.body, /51\.0543|3\.7174|50\.1234|4\.5678/);
});

test('GET /app/data: gzip only when the client accepts it', async t => {
  const get = await start(t);
  const plain = await get('/app/data');
  assert.strictEqual(plain.headers['content-encoding'], undefined);
  const zipped = await get('/app/data', { 'Accept-Encoding': 'gzip, deflate, br' });
  assert.strictEqual(zipped.headers['content-encoding'], 'gzip');
  assert.strictEqual(zipped.headers.vary, 'Accept-Encoding');
  assert.strictEqual(zlib.gunzipSync(zipped.raw).toString(), plain.body);
  assert.strictEqual((await get('/app/data', { 'Accept-Encoding': 'gzip;q=0, br' })).headers['content-encoding'], undefined);
});

test('GET /app/history', async t => {
  const get = await start(t);
  assert.deepStrictEqual(JSON.parse((await get('/app/history?id=m1')).body), HISTORY.m1);
  assert.strictEqual((await get('/app/history?id=nope')).body, '[]');
  assert.strictEqual((await get('/app/history')).body, '[]');
});

test('GET /app/me tells the page it needs no login; the routes for accounts and the old /api do not exist here', async t => {
  let started = 0;
  const get = await start(t, { startScrape: () => { started++; } });
  assert.deepStrictEqual(JSON.parse((await get('/app/me')).body), { mode: 'local' });
  for (const [method, url] of [['POST', '/app/signup'], ['POST', '/app/login'], ['POST', '/app/logout'], ['POST', '/app/forgot'], ['POST', '/app/reset'], ['POST', '/app/sync'], ['PUT', '/app/settings'],
    ['GET', '/api/data'], ['GET', '/api/history?id=m1'], ['POST', '/api/scrape']]) {
    assert.strictEqual((await get(url, { method })).status, 404, url);
  }
  assert.strictEqual(started, 0);
});

test('POST /app/scrape: cooldown, and refused while a scrape runs', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  let started = 0, running = true;
  const get = await start(t, { startScrape: () => { if (running) return false; started++; } });
  const post = async () => (await get('/app/scrape', { method: 'POST' })).status;
  assert.strictEqual(await post(), 429); // running
  running = false;
  assert.strictEqual(await post(), 202); // a refused one starts no cooldown
  t.mock.timers.tick(2 * 60e3 - 1);
  assert.strictEqual(await post(), 429);
  t.mock.timers.tick(1);
  assert.strictEqual(await post(), 202);
  assert.strictEqual(started, 2);
  assert.strictEqual((await get('/app/scrape')).status, 404); // GET never starts one
  assert.strictEqual(started, 2);
});

test('static files: content type, revalidation', async t => {
  const get = await start(t);
  for (const [url, body, type] of [
    ['/', 'home', 'text/html; charset=utf-8'], ['/?ad=m1', 'home', 'text/html; charset=utf-8'], ['/index.html', 'home', 'text/html; charset=utf-8'],
    ['/css/base.css', 'css', 'text/css; charset=utf-8'], ['/js/main.js', 'js', 'text/javascript; charset=utf-8'], ['/app.ico', 'ico', 'image/x-icon'],
    ['/vendor/motion.js', 'motion', 'text/javascript; charset=utf-8'], ['/vendor/maplibre/maplibre-gl.mjs', 'map', 'text/javascript; charset=utf-8'],
    ['/vendor/maplibre/maplibre-gl.css', 'mapcss', 'text/css; charset=utf-8'],
  ]) {
    const res = await get(url);
    assert.deepStrictEqual([res.status, res.body, res.headers['content-type'], res.headers['cache-control']], [200, body, type, 'no-cache'], url);
    const again = await get(url, { 'If-None-Match': res.headers.etag });
    assert.deepStrictEqual([again.status, again.body], [304, ''], url);
  }
  assert.strictEqual((await get('/', { method: 'HEAD' })).status, 200);
  assert.strictEqual((await get('/', { method: 'DELETE' })).status, 405);
});

test('the installed packages contain the files the page loads', () => {
  for (const f of ['motion/dist/motion.js', 'maplibre-gl/dist/maplibre-gl.mjs', 'maplibre-gl/dist/maplibre-gl-worker.mjs', 'maplibre-gl/dist/maplibre-gl.css']) {
    assert.ok(fs.existsSync(path.join(__dirname, 'node_modules', f)), f);
  }
});

test('nothing outside the served places leaks', async t => {
  const get = await start(t);
  for (const url of [
    '/secret.json', '/../secret.json', '/css/../../secret.json', '/%2e%2e/secret.json', '/..%2fsecret.json', '/css/..%2f..%2fsecret.json', '/%252e%252e/secret.json',
    '/..\\secret.json', '/..%5csecret.json', '/css%5c..%5c..%5csecret.json', '//secret.json', '/.secret', '/%2esecret', '/../.secret', '/..%2f.secret', '/.hidden/a.js', '/css/..%2f.secret',
    '/index.html::$DATA', '/index.html%00.js', '/' + encodeURIComponent(path.join(root, 'secret.json')), '/css', '/css/', '/nope.js', '/index.html/x', '/node_modules/motion/dist/motion.js',
    '/vendor/maplibre/', '/vendor/maplibre/../package.json', '/vendor/maplibre/..%2fpackage.json', '/vendor/maplibre/..%2fx.mjs', '/vendor/maplibre/..%5cx.mjs', '/vendor/maplibre/%2e%2e/x.mjs',
    '/vendor/maplibre/sub/x.mjs', '/vendor/maplibre/sub%2fx.mjs', '/vendor/maplibre/sub%5cx.mjs', '/vendor/maplibre/maplibre-gl.mjs.map', '/vendor/maplibre/.x.mjs',
  ]) {
    const res = await get(url);
    assert.deepStrictEqual([res.status, res.body], [404, ''], url);
  }
  for (const url of ['/%zz', '/%', '/%E0%A4%A', '/app/history?id=%zz']) assert.strictEqual((await get(url)).status, 400, url);
});

test('an error answers 500 and the server keeps running', async t => {
  t.mock.method(console, 'error', () => {});
  const get = await start(t, { getData: () => { throw new Error('boom'); } });
  assert.strictEqual((await get('/app/data')).status, 500);
  const open = t.mock.method(require('fs/promises'), 'open', async () => { throw Object.assign(new Error('locked'), { code: 'EACCES' }); });
  assert.strictEqual((await get('/')).status, 500);
  open.mock.restore();
  assert.strictEqual((await get('/')).status, 200);
});

test('static files: a visitor who leaves or never reads holds no whole file, and a name that is too long is 404', async t => {
  const errors = t.mock.method(console, 'error', () => {}), big = 'node_modules/maplibre-gl/dist/big.mjs';
  put(big, 'x'.repeat(20e6));
  const answers = [], serve = web({ root, getData: () => DATA, history: () => [], startScrape: () => {} });
  const server = http.createServer((req, res) => { answers.push(res); serve(req, res); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { port } = server.address(), url = `http://localhost:${port}/vendor/maplibre/big.mjs`;
  const res = await new Promise((resolve, reject) => http.get(url, resolve).on('error', reject)); // headers only, the body stays unread
  assert.strictEqual(res.headers['content-length'], '20000000');
  await new Promise(r => setTimeout(r, 200));
  assert.ok(answers[0].writableLength < 1e6, 'waiting in memory: ' + answers[0].writableLength);
  const closed = new Promise(r => answers[0].once('close', r));
  res.destroy();
  await closed;
  assert.strictEqual((await (await fetch(url)).text()).length, 20e6);
  assert.strictEqual(errors.mock.callCount(), 0);

  const get = await start(t), stat = t.mock.method(require('fs/promises'), 'stat', async () => { throw Object.assign(new Error('too long'), { code: 'ENAMETOOLONG' }); }); // what Linux does
  assert.strictEqual((await get('/' + 'a'.repeat(300))).status, 404);
  stat.mock.restore();
});

test('Host header: only this PC and private addresses', async t => {
  const get = await start(t);
  const status = async Host => (await get('/app/data', { Host })).status;
  const me = os.hostname();
  for (const h of ['localhost', 'LOCALHOST:3000', '127.0.0.1:3000', '[::1]:3000', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.20:3000', '[fd12::1]:3000', '[fe80::1]', me, me.toUpperCase() + ':3000', me + '.local:3000',
    me + '.tailabc123.ts.net', me + '.tailabc123.ts.net:443', me.toUpperCase() + '.TAILABC123.TS.NET']) {
    assert.strictEqual(await status(h), 200, h);
  }
  for (const h of ['evil.com', '10.evil.com', '192.168.1.5.nip.io', 'localhost.evil.com', 'localhost:3000.evil.com', 'evil.com:3000', '8.8.8.8', '172.32.0.1', '0.0.0.0', '[2001:db8::1]', '[::ffff:8.8.8.8]', '[localhost]:3000:1', '@localhost', '',
    'other.tailabc123.ts.net', me + '.ts.net', me + '..ts.net', me + '.a.b.ts.net', me + '.tailabc123.ts.net.evil.com', 'x' + me + '.tailabc123.ts.net']) {
    assert.strictEqual(await status(h), 403, h);
  }
  assert.strictEqual((await get('/', { Host: 'evil.com' })).status, 403);
  assert.strictEqual((await get('/app/scrape', { method: 'POST', Host: 'evil.com' })).status, 403);
});

test('Origin header: another site cannot start a scrape', async t => {
  let started = 0;
  const get = await start(t, { startScrape: () => { started++; } });
  const post = async Origin => (await get('/app/scrape', { method: 'POST', Host: '192.168.1.20:3000', Origin })).status;
  for (const o of ['http://evil.com', 'null', '', 'http://192.168.1.20', 'http://192.168.1.20:3001', 'http://192.168.1.20:3000.evil.com', 'https://192.168.1.20:3000']) assert.strictEqual(await post(o), 403, o);
  assert.strictEqual(started, 0);
  assert.strictEqual(await post('http://192.168.1.20:3000'), 202);
  assert.strictEqual(started, 1);
});

test('Origin header over tailscale serve: https, and only our own name', async t => {
  const get = await start(t);
  const Host = os.hostname().toLowerCase() + '.tailabc123.ts.net';
  const post = async Origin => (await get('/app/scrape', { method: 'POST', Host, Origin })).status;
  for (const o of ['https://other.tailabc123.ts.net', 'https://evil.com', 'http://' + Host, 'https://' + Host + '.evil.com']) assert.strictEqual(await post(o), 403, o);
  assert.strictEqual(await post('https://' + Host), 202);
});
