// The daily Telegram message. server.js calls sendDaily() every morning at 9:00.
// Manual: node daily.js          -> scrape + send
//         node daily.js --dry    -> scrape + print the message, send nothing
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const TOP = +(process.env.DAILY_TOP || 5);
const ENV = path.join(__dirname, '.env');
const PART = { screen: 'scherm', battery: 'batterij', backglass: 'achterglas', port: 'laadpoort', camera: 'camera' };
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function message(deals) {
  const today = new Date().toLocaleDateString('nl-BE', { day: 'numeric', month: 'long' });
  if (!deals.length) return `📱 iPhone-deals ${today}\nVandaag geen goede deals gevonden.`;
  return `📱 <b>Top ${deals.length} iPhone-deals – ${today}</b>\n\n` + deals.map((l, i) => {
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

async function sendDaily(db, dry) {
  const live = Date.parse(db.lastScrape) - 15 * 60e3; // only ads still online in this scrape
  const deals = L.evaluate(Object.values(db.listings), db.parts)
    .filter(l => l.deal && Date.parse(l.lastSeen) > live)
    .sort((a, b) => b.profit - a.profit)
    .slice(0, TOP);
  const text = message(deals);
  if (dry) return console.log(text);
  await telegram('sendMessage', { chat_id: await chatId(), text, parse_mode: 'HTML', disable_web_page_preview: true });
  console.log(`${new Date().toISOString()} sent ${deals.length} deals`);
}

module.exports = { sendDaily };
if (require.main === module) {
  const { scrape, db } = require('./server');
  scrape().then(() => sendDaily(db, process.argv.includes('--dry'))).catch(e => { console.error(e.message); process.exit(1); });
}
