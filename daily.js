// Telegram messages. server.js calls sendAlerts() after every scrape and sendDaily() each morning.
// Manual: node daily.js          -> scrape + send
//         node daily.js --dry    -> scrape + print the message, send nothing
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const TOP = +(process.env.DAILY_TOP || 5);
const ENV = path.join(__dirname, '.env');
const PART = { screen: 'scherm', battery: 'batterij', backglass: 'achterglas', port: 'laadpoort', camera: 'camera' };
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function message(deals, header) {
  const today = new Date().toLocaleDateString('nl-BE', { day: 'numeric', month: 'long' });
  if (!deals.length) return `📱 iPhone-deals ${today}\nVandaag geen goede deals gevonden.`;
  return `📱 <b>${header || `Top ${deals.length} iPhone-deals – ${today}`}</b>\n\n` + deals.map((l, i) => {
    const storage = l.storage ? ` ${l.storage >= 1024 ? '1 TB' : l.storage + ' GB'}` : '';
    const isNew = Date.now() - Date.parse(l.firstSeen) < 24 * 3600e3 ? '🆕 ' : '';
    const repair = l.damage.broken
      ? `🔧 Reparatie nodig: ${l.repairParts.map(p => `${PART[p.part]} €${Math.round(p.cost)}`).join(' + ')}${l.damage.guessed ? ' (gok: defect niet gespecificeerd)' : ''}`
      : '✅ Werkt, geen reparatie nodig';
    const ride = h => l.rides[h] ? `${h} ${l.rides[h].min} min (${l.rides[h].km} km)` : `${h} ?`;
    return `${i + 1}. ${isNew}<a href="${esc(l.url)}">${esc(l.modelLabel + storage)}</a> – €${Math.round(l.price)}${l.priceType === 'MIN_BID' ? ' (bieden vanaf)' : ''}\n`
      + `<i>${esc(l.title)}</i>\n`
      + `💶 Winst ±€${l.profit} (verkoop ±€${l.sellPrice}, koop max €${l.goodBuy})\n`
      + `${repair}\n`
      + `📍 ${esc(l.city || '?')} · ${Object.keys(l.rides).map(ride).join(' · ')}`;
  }).join('\n\n');
}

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
  const min = +(process.env.ALERT_MIN_PROFIT || 100);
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
