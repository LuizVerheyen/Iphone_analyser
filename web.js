// HTTP side of the dashboard: API, static files and the checks that replace a login on the home network.
// Everything it needs is passed in, so web.test.js runs it without database or scraper.
// online.js, the version with accounts, uses the helpers exported at the bottom.
const fs = require('fs/promises');
const net = require('net');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const gzip = require('util').promisify(require('zlib').gzip);

const COOLDOWN = 2 * 60e3; // between manual scrapes, to stay polite to 2dehands
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

const LAN = new net.BlockList();
for (const [ip, bits] of [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]]) LAN.addSubnet(ip, bits);
for (const [ip, bits] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]]) LAN.addSubnet(ip, bits, 'ipv6');
const ME = os.hostname().toLowerCase();
const NAMES = ['localhost', ME, ME + '.local'];

// `tailscale serve` passes on the Host the phone used: <this PC>.<tailnet>.ts.net. Other ts.net names can belong to anyone.
const isTailnet = host => host.startsWith(ME + '.') && /^[a-z0-9-]+\.ts\.net(?::\d+)?$/.test(host.slice(ME.length + 1));

// Any other name can be a website that points its own domain at this PC (DNS rebinding).
function allowedHost(host) {
  const m = /^(?:\[([^\]]+)\]|([^:]+))(?::\d+)?$/.exec(host);
  if (!m) return false;
  const name = m[1] || m[2], v = net.isIP(name);
  return v ? LAN.check(name, 'ipv' + v) : NAMES.includes(name) || isTailnet(name);
}

// The Origin a browser sends for our own page. tailscale serve ends the HTTPS, so this server only sees http.
const ownOrigin = host => (isTailnet(host) ? 'https://' : 'http://') + host;

// URL path -> file on disk, or null. Only these places are ever served: the project root holds .env and data.json.
function fileFor(root, p) {
  if (p === '/') p = '/index.html';
  if (p === '/app.ico') return path.join(root, 'app.ico');
  if (p === '/vendor/motion.js') return path.join(root, 'node_modules/motion/dist/motion.js');
  const lib = /^\/vendor\/maplibre\/([\w-][\w.-]*\.(?:mjs|css))$/.exec(p);
  if (lib) return path.join(root, 'node_modules/maplibre-gl/dist', lib[1]);
  // Every segment starts with a letter, digit, _ or -: no "..", dotfiles, backslashes, drive letters or NTFS streams.
  return /^(\/[\w-][\w.-]*)+$/.test(p) ? path.join(root, 'public', p) : null;
}

const takesGzip = req => /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i.test(req.headers['accept-encoding']);

async function json(req, res, data, status = 200) {
  let body = JSON.stringify(data);
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' };
  if (takesGzip(req)) {
    body = await gzip(body); // in the thread pool: /app/data is a few MB
    headers['Content-Encoding'] = 'gzip';
  }
  res.writeHead(status, headers).end(body);
}

// A GET that is not one of the app's own routes.
async function serve(req, res, root, p) {
  const file = fileFor(root, p);
  if (!file) return res.writeHead(404).end();
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile()) return res.writeHead(404).end();
    const etag = `"${stat.size}-${stat.mtimeMs}"`;
    const headers = { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag };
    if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
    const body = (await fs.open(file)).createReadStream(); // streamed: visitors who never read the answer must not each hold a whole file in memory
    res.writeHead(200, { ...headers, 'Content-Length': stat.size });
    await pipeline(body, res).catch(e => { if (!/^ERR_STREAM/.test(e.code)) throw e; }); // the visitor left
  } catch (e) {
    if (!['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(e.code)) throw e;
    res.writeHead(404).end();
  }
}

// Request address -> { url, p: decoded path }, or null when it is malformed.
function address(req) {
  try {
    const url = new URL('http://x' + req.url);
    decodeURIComponent(url.search);
    return { url, p: decodeURIComponent(url.pathname) };
  } catch { return null; }
}

// What the page gets. Only the names of the homes: their coordinates stay on the server.
const answer = ({ config: { homes, minProfit, sellFactor, alertMinProfit }, ...data }) => ({ ...data, config: { homes: Object.keys(homes), minProfit, sellFactor, alertMinProfit } });

// One failing request must not take the server down. An error with a status and a code is an answer, not a failure.
const guard = handle => (req, res) => handle(req, res).catch(e => {
  if (!e.status || e.status >= 500) console.error('request failed:', req.method, e.message);
  if (res.headersSent) return res.end();
  res.writeHead(e.status || 500, { 'Content-Type': 'application/json' }).end(JSON.stringify(e.status ? { error: e.code, home: e.home } : { error: 'server' }));
});

// getData() -> { lastScrape, running, config, listings }; history(id) -> [{ at, price, priceType }];
// startScrape() -> false when a scrape is already running.
module.exports = ({ getData, history, startScrape, root = __dirname }) => {
  let lastManual = -Infinity;

  async function handle(req, res) {
    const host = (req.headers.host || '').toLowerCase();
    if (!allowedHost(host)) return res.writeHead(403).end();

    const at = address(req);
    if (!at) return res.writeHead(400).end();
    const { url, p } = at;

    if (req.method === 'POST') {
      const { origin } = req.headers; // browsers always send it with a POST; another site must not start scrapes
      if (origin !== undefined && origin.toLowerCase() !== ownOrigin(host)) return res.writeHead(403).end();
      if (p !== '/app/scrape') return res.writeHead(404).end();
      if (Date.now() - lastManual < COOLDOWN || startScrape() === false) return res.writeHead(429).end();
      lastManual = Date.now();
      return res.writeHead(202).end();
    }
    if (p === '/app/settings') return res.writeHead(404).end(); // like the other account routes: online only
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();

    if (p === '/app/me') return json(req, res, { mode: 'local' });
    if (p === '/app/data') return json(req, res, answer(getData()));
    if (p === '/app/history') return json(req, res, history(url.searchParams.get('id')));
    return serve(req, res, root, p);
  }

  return guard(handle);
};
Object.assign(module.exports, { address, allowedHost, answer, guard, json, ownOrigin, serve, takesGzip });
