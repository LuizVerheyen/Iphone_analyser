// Scrapes 2dehands.be iPhone listings + mobilesentrix.eu part prices, stores them in data.json,
// and serves the dashboard on http://localhost:3000. Run: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const PORT = +(process.env.PORT || 3000);
const DATA = path.join(__dirname, 'data.json');
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
const SCRAPE_EVERY_MIN = 60;
const PARTS_MAX_AGE_H = 24;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// shortcut: one JSON file holds everything, move to SQLite if it grows past ~50 MB
let db = fs.existsSync(DATA) ? JSON.parse(fs.readFileSync(DATA, 'utf8')) : { listings: {}, parts: {}, lastScrape: null };
function save() { // write-then-rename so a crash mid-write never corrupts the store
  fs.writeFileSync(DATA + '.tmp', JSON.stringify(db));
  fs.renameSync(DATA + '.tmp', DATA);
}

async function scrapeListings() {
  const now = new Date().toISOString();
  let fresh = 0;
  // 2dehands serves at most 50 pages of 30, i.e. the newest ~1500 iPhone ads.
  for (let page = 0; page < 50; page++) {
    const url = `https://www.2dehands.be/lrp/api/search?l1CategoryId=820&l2CategoryIds=1953&limit=30&offset=${page * 30}&sortBy=SORT_INDEX&sortOrder=DECREASING`;
    const res = await fetch(url, { headers: UA });
    if (!res.ok) throw new Error(`2dehands ${res.status} on page ${page}`);
    const { listings } = await res.json();
    if (!listings.length) break;
    for (const l of listings) {
      const old = db.listings[l.itemId];
      if (!old) fresh++;
      db.listings[l.itemId] = {
        id: l.itemId,
        title: l.title,
        description: l.description || '',
        price: (l.priceInfo?.priceCents || 0) / 100,
        priceType: l.priceInfo?.priceType,
        city: l.location?.cityName,
        lat: l.location?.latitude,
        lon: l.location?.longitude,
        url: 'https://www.2dehands.be' + l.vipUrl,
        image: l.pictures?.[0]?.mediumUrl || (l.imageUrls?.[0] ? 'https:' + l.imageUrls[0] : null),
        posted: old?.posted || L.parsePostDate(l.date),
        firstSeen: old?.firstSeen || now,
        lastSeen: now,
      };
    }
    await sleep(800);
  }
  return fresh;
}

async function scrapeParts() {
  const slugs = new Set(Object.values(db.listings).map(l => L.parseModel(l.title).model).filter(Boolean).map(L.partsSlug));
  for (const slug of slugs) {
    const cached = db.parts[slug];
    if (cached && Date.now() - cached.at < PARTS_MAX_AGE_H * 3600e3) continue;
    const res = await fetch(`https://www.mobilesentrix.eu/replacement-parts/apple/iphone-parts/${slug}`, { headers: UA });
    const products = res.ok ? L.parsePartsHtml(await res.text()) : [];
    db.parts[slug] = { at: Date.now(), ...L.pickParts(products) };
    await sleep(1000);
  }
}

let running = false;
async function scrape() {
  if (running) return;
  running = true;
  try {
    const fresh = await scrapeListings();
    await scrapeParts();
    db.lastScrape = new Date().toISOString();
    save();
    console.log(`${db.lastScrape} scrape ok: ${fresh} new, ${Object.keys(db.listings).length} stored`);
  } catch (e) {
    save(); // keep whatever pages did arrive
    console.error('scrape failed:', e.message);
  } finally { running = false; }
}

module.exports = { scrape, db };
if (require.main !== module) return; // daily.js reuses the scraper without starting the server

http.createServer((req, res) => {
  if (req.url === '/api/data') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ lastScrape: db.lastScrape, running, config: L.CONFIG, listings: L.evaluate(Object.values(db.listings), db.parts) }));
  }
  if (req.url === '/api/scrape' && req.method === 'POST') { scrape(); res.writeHead(202); return res.end(); }
  if (req.url === '/app.ico') { res.writeHead(200, { 'Content-Type': 'image/x-icon' }); return res.end(fs.readFileSync(path.join(__dirname, 'app.ico'))); }
  if (req.url === '/' || req.url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
  }
  res.writeHead(404); res.end();
}).listen(PORT, '127.0.0.1', () => console.log(`Dashboard: http://localhost:${PORT}`));

// Every minute: scrape when an hour has passed, and from 9:00 send the daily Telegram once.
// After 9:00 with the PC off, it sends at the first check after start-up instead.
const { sendDaily } = require('./daily');
const SEND_AT_HOUR = +(process.env.DAILY_HOUR || 9);
let lastRun = 0, lastSendTry = 0;
async function tick() {
  const today = new Date().toLocaleDateString('sv');
  const sendDue = new Date().getHours() >= SEND_AT_HOUR && db.lastSent !== today && Date.now() - lastSendTry > 3600e3;
  if (running || !(sendDue || Date.now() - lastRun >= SCRAPE_EVERY_MIN * 60e3)) return;
  lastRun = Date.now();
  await scrape();
  if (!sendDue) return;
  lastSendTry = Date.now(); // on failure, retry after an hour instead of every minute
  try { await sendDaily(db); db.lastSent = today; save(); } catch (e) { console.error('telegram failed:', e.message); }
}
tick();
setInterval(tick, 60e3);
