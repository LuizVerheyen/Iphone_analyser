// Scrapes 2dehands.be iPhone listings + mobilesentrix.eu part prices, stores them in SQL Server
// (store.js, docker-compose.yml), and serves the dashboard on http://localhost:3000. Run: node server.js
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const L = require('./lib');
const store = require('./store');
const web = require('./web');
const push = require('./online/push');

const PORT = +(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1'; // 0.0.0.0 = also reachable from phones on the home wifi
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' };
const FULL_EVERY_MIN = 60;
const QUICK_EVERY_MIN = +(process.env.ALERT_EVERY_MIN || 10);
const FULL_PAGES = 50, QUICK_PAGES = 3; // quick = only the ~90 newest ads, to alert fast without hammering 2dehands
const PARTS_MAX_AGE_H = 24;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// shortcut: everything is kept in memory as well (fine for tens of thousands of ads), query SQL directly if it grows far past that
const db = { listings: {}, parts: {}, lastScrape: null };
const ready = store.load(db);
const save = () => store.save(db);

async function scrapeListings(pages) {
  const now = new Date().toISOString();
  let fresh = 0;
  // 2dehands serves at most 50 pages of 30, i.e. the newest ~1500 iPhone ads.
  for (let page = 0; page < pages; page++) {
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

// Where the ads go after each scrape: the version with accounts on this PC (below), otherwise SYNC_URL, if set.
let site = { url: process.env.SYNC_URL, key: process.env.SYNC_KEY };

let running = false;
async function scrape(pages = FULL_PAGES) {
  if (running) return;
  running = true;
  try {
    const fresh = await scrapeListings(pages);
    await scrapeParts();
    const now = new Date().toISOString();
    if (pages === FULL_PAGES) db.lastScrape = now; // "still online" is judged against full scrapes only
    await save();
    console.log(`${now} ${pages === FULL_PAGES ? 'scrape' : 'quick scrape'} ok: ${fresh} new, ${Object.keys(db.listings).length} stored`);
    // Not awaited and never rejects. Not from daily.js, which exits right after.
    if (require.main === module) push(db, store.history, site);
  } catch (e) {
    console.error('scrape failed:', e.message);
    await save().catch(e2 => console.error('save failed:', e2.message)); // keep whatever pages did arrive
  } finally { running = false; }
}

module.exports = { scrape, db, ready };
if (require.main !== module) return; // daily.js reuses the scraper without starting the server

// No database yet (Docker still starting): exit, start-server.vbs tries again 10 s later.
ready.catch(e => { console.error('database unavailable:', e.message); process.exit(1); });
// With PocketBase in pb/ the dashboard has accounts; without it, everyone on the network sees the same page.
const PB = path.join(__dirname, 'pb'), exe = path.join(PB, 'pocketbase.exe');
const listening = () => {
  console.log(`Dashboard: http://localhost:${PORT}`);
  if (/^(127\.|localhost$|::1$)/.test(HOST)) return;
  // Every network card, Docker and WSL included: only the user knows which one is the wifi.
  for (const a of Object.values(os.networkInterfaces()).flat()) if (a.family === 'IPv4' && !a.internal && ['0.0.0.0', '::', a.address].includes(HOST)) console.log(`Op je wifi: http://${a.address}:${PORT}`);
};
async function withAccounts() {
  site = await require('./online/home').start({ exe, dir: PB, port: PORT, host: HOST });
  listening();
  push(db, store.history, site); // what the database already has, without waiting for the first scrape
}
if (fs.existsSync(exe)) ready.then(withAccounts).catch(e => { console.error('accounts unavailable:', e.message); process.exit(1); });
else ready.then(() => http.createServer(web({
  getData: () => ({ lastScrape: db.lastScrape, running, config: L.CONFIG, listings: L.evaluate(Object.values(db.listings), db.parts) }),
  history: store.history,
  startScrape: () => { if (running) return false; scrape(); },
})).listen(PORT, HOST, listening));

// Keep Windows from idle-sleeping while the server runs (works on mains power). The helper
// waits on stdin, so it exits, and releases the request, as soon as this process dies.
if (process.platform === 'win32' && process.env.KEEP_AWAKE !== '0') {
  const ps = `$p = Add-Type -PassThru -Name Power -Namespace Win32 -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
if ($p::SetThreadExecutionState([uint32]2147483649)) { 'keep-awake on' }
$null = [Console]::In.ReadToEnd()`;
  const child = require('child_process').spawn('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true });
  child.stdout.on('data', d => console.log(String(d).trim()));
  child.on('error', e => console.error('keep-awake failed:', e.message));
}

// Every minute: quick scrape every 10 min, full scrape every hour, alert on new deals,
// and from 9:00 send the daily Telegram once.
// After 9:00 with the PC off, it sends at the first check after start-up instead.
const { sendDaily, sendAlerts } = require('./daily');
const SEND_AT_HOUR = +(process.env.DAILY_HOUR || 9);
let lastRun = 0, lastFull = 0, lastSendTry = 0;
async function tick() {
  const today = new Date().toLocaleDateString('sv');
  const sendDue = new Date().getHours() >= SEND_AT_HOUR && db.lastSent !== today && Date.now() - lastSendTry > 3600e3;
  const fullDue = sendDue || Date.now() - lastFull >= FULL_EVERY_MIN * 60e3;
  if (running || !(fullDue || Date.now() - lastRun >= QUICK_EVERY_MIN * 60e3)) return;
  lastRun = Date.now();
  if (fullDue) lastFull = lastRun;
  await scrape(fullDue ? FULL_PAGES : QUICK_PAGES);
  try { await sendAlerts(db); await save(); } catch (e) { console.error('alert failed:', e.message); }
  if (!sendDue) return;
  lastSendTry = Date.now(); // on failure, retry after an hour instead of every minute
  try { await sendDaily(db); db.lastSent = today; await save(); } catch (e) { console.error('telegram failed:', e.message); }
}
ready.then(() => { tick(); setInterval(tick, 60e3); });
