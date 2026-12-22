// Sends what is in the database to the online version once, without scraping. Run: node online/push-once.js
require('../lib'); // loads the settings; first, because store.js reads them when it is loaded
const store = require('../store');
const push = require('./push');

async function main() {
  const { SYNC_URL: url, SYNC_KEY: key } = process.env;
  if (!url) return console.log('SYNC_URL is leeg: sync staat uit, niets verstuurd');
  const db = { listings: {}, parts: {}, lastScrape: null };
  try {
    await store.load(db);
    const sent = await push(db, store.history, { url, key }); // logs its own failure
    if (sent) console.log(`sync ok: status ${sent.status}, ${sent.listings} listings, ${sent.parts} parts, ${sent.history} histories`);
    else process.exitCode = 1;
  } finally { await store.close(); }
}
main().catch(e => { console.error('database unavailable:', e.message); process.exitCode = 1; });
