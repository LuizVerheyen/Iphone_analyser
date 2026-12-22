// Telegram messages. server.js calls sendAlerts() after every scrape and sendDaily() each morning.
// Manual: node daily.js          -> scrape + send
//         node daily.js --dry    -> scrape + print the message, send nothing
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const message = require('./message');

const TOP = +(process.env.DAILY_TOP || 5);
const ENV = path.join(__dirname, '.env');

async function telegram(method, body) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN ontbreekt in .env');
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description}`);
  return json.result;
}

async function chatId() {
  if (process.env.TELEGRAM_CHAT_ID) return process.env.TELEGRAM_CHAT_ID;
  // First run: take the chat of whoever last messaged the bot (that should be you) and remember it.
  const updates = await telegram('getUpdates');
  const chat = updates.reverse().find(u => u.message)?.message.chat;
  if (!chat) throw new Error('Stuur eerst een bericht (bv. /start) naar je bot in Telegram en probeer opnieuw.');
  fs.appendFileSync(ENV, `\nTELEGRAM_CHAT_ID=${chat.id}\n`);
  process.env.TELEGRAM_CHAT_ID = String(chat.id);
  return chat.id;
}

// Everything evaluated, limited to ads still online at the last full scrape or seen since.
function online(db) {
  const live = Date.parse(db.lastScrape) - 15 * 60e3;
  return L.evaluate(Object.values(db.listings), db.parts).filter(l => Date.parse(l.lastSeen) > live);
}

async function send(text) {
  await telegram('sendMessage', { chat_id: await chatId(), text, parse_mode: 'HTML', disable_web_page_preview: true });
}

async function sendDaily(db, dry) {
  const deals = online(db).filter(l => l.deal).sort((a, b) => b.profit - a.profit).slice(0, TOP);
  const text = message(deals);
  if (dry) return console.log(text);
  await send(text);
  console.log(`${new Date().toISOString()} sent ${deals.length} deals`);
}

// Instant message for deals not reported before. The very first run only remembers what is
// already online, so switching this on does not flood the phone with old ads.
async function sendAlerts(db) {
  if (!db.lastScrape) return;
  const min = L.CONFIG.alertMinProfit;
  if (!db.alerted) {
    db.alerted = Object.fromEntries(L.pickAlerts(online(db), {}, min).map(l => [l.id, true]));
    return console.log(`alerts on: ${Object.keys(db.alerted).length} existing deals skipped`);
  }
  const deals = L.pickAlerts(online(db), db.alerted, min).slice(0, 5); // the rest follows next round
  if (!deals.length) return;
  await send(message(deals, deals.length === 1 ? 'Nieuwe iPhone-deal' : `${deals.length} nieuwe iPhone-deals`));
  for (const l of deals) db.alerted[l.id] = true; // only after a successful send
  console.log(`${new Date().toISOString()} alerted ${deals.length} deals`);
}

module.exports = { sendDaily, sendAlerts };
if (require.main === module) {
  const { scrape, db, ready } = require('./server');
  ready.then(() => scrape()).then(() => sendDaily(db, process.argv.includes('--dry')))
    .then(() => process.exit(0), e => { console.error(e.message); process.exit(1); }); // exit also closes the SQL connection
}
