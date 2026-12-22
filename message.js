// The Telegram message with deals, shared by daily.js (this PC) and online/telegram.js.
const PART = { screen: 'scherm', battery: 'batterij', backglass: 'achterglas', port: 'laadpoort', camera: 'camera' };
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

module.exports = function message(deals, header) {
  const today = new Date().toLocaleDateString('nl-BE', { day: 'numeric', month: 'long' });
  if (!deals.length) return `📱 iPhone-deals ${today}\nVandaag geen goede deals gevonden.`;
  return `📱 <b>${header || `Top ${deals.length} iPhone-deals – ${today}`}</b>\n\n` + deals.map((l, i) => {
    const storage = l.storage ? ` ${l.storage >= 1024 ? '1 TB' : l.storage + ' GB'}` : '';
    const isNew = Date.now() - Date.parse(l.firstSeen) < 24 * 3600e3 ? '🆕 ' : '';
    const repair = l.damage.broken
      ? `🔧 Reparatie nodig: ${l.repairParts.map(p => `${PART[p.part]} €${Math.round(p.cost)}`).join(' + ')}${l.damage.guessed ? ' (gok: defect niet gespecificeerd)' : ''}`
      : '✅ Werkt, geen reparatie nodig';
    // Online, a home's name is typed by the user: unescaped, Telegram would refuse every message with it.
    const ride = h => l.rides[h] ? `${esc(h)} ${l.rides[h].min} min (${l.rides[h].km} km)` : `${esc(h)} ?`;
    return `${i + 1}. ${isNew}<a href="${esc(l.url)}">${esc(l.modelLabel + storage)}</a> – €${Math.round(l.price)}\n`
      + `<i>${esc(l.title)}</i>\n`
      + `💶 Winst ±€${l.profit} (verkoop ±€${l.sellPrice}, koop max €${l.goodBuy})\n`
      + `${repair}\n`
      + `📍 ${[esc(l.city || '?'), ...Object.keys(l.rides).map(ride)].join(' · ')}`;
  }).join('\n\n');
};
