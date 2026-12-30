// Text and number formatting. No DOM and no state, so everything here can be tested in Node.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Scraped links and images: https or nothing. The result still needs esc() inside an attribute.
export const httpsUrl = u => /^https:\/\//i.test(u ?? '') ? String(u) : '';
// The photo of an ad, '' without one. 2dehands serves fixed widths: 82 = 147px (the address we store), 83 = 358, 84 = 498, 85 = 726, 86 = 1024.
// The stored address stays in src: photoFallback() in ui.js goes back to it when the larger one does not load.
export function photoImg(url, size, attrs = '') {
  const src = httpsUrl(url), base = /^([^\s,]+\?rule=ecg_mp_eps\$_)82\.jpg$/.exec(src)?.[1];
  return src && `<img ${attrs} ${base && size ? `srcset="${esc(`${base}${size}.jpg`)}"` : ''} src="${esc(src)}" alt="">`;
}

const money = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const whole = new Intl.NumberFormat('nl-BE', { maximumFractionDigits: 0 });
export const eur = n => n == null ? 'onbekend' : money.format(n);
export const eurSigned = n => n == null ? 'onbekend' : (n > 0 ? '+' : '') + money.format(n);
export const num = n => n == null ? 'onbekend' : whole.format(n);
export const pct = x => x == null ? 'onbekend' : `${whole.format(x * 100)}%`;
export const plural = (n, one, many) => `${whole.format(n)} ${n === 1 ? one : many}`;

export const isoDay = d => d.toLocaleDateString('sv');
export const today = () => isoDay(new Date());
// First day of the last n days. Today counts, so n = 1 is today.
export function periodStart(n, now = new Date()) {
  const d = new Date(now);
  d.setDate(d.getDate() - (n - 1));
  return isoDay(d);
}
// Typed or pasted text -> a number of days as digits, '' = no limit: "7,5" is 7.
export const wholeDays = t => (/\d+/.exec(t)?.[0] ?? '').replace(/^0+/, '').slice(0, 3);
export function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  return m < 1 ? 'zonet' : m < 60 ? `${m} min geleden` : m < 1440 ? `${Math.round(m / 60)} u geleden` : `${Math.round(m / 1440)} d geleden`;
}
export function dayLabel(day) {
  const diff = Math.round((Date.parse(today()) - Date.parse(day)) / 864e5);
  return diff === 0 ? 'vandaag' : diff === 1 ? 'gisteren' : new Date(day).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' });
}

// A stored list of ids, [] when it is missing or damaged.
export function idList(json) {
  try { const list = JSON.parse(json); return Array.isArray(list) ? list.map(String) : []; } catch { return []; }
}

export const PART = { screen: 'Scherm', battery: 'Batterij', backglass: 'Achterglas', port: 'Laadpoort', camera: 'Camera' };
export const modelName = l => l.model ? l.modelLabel : 'Model onbekend';
export const storage = l => !l.storage ? '' : l.storage >= 1024 ? '1 TB' : `${l.storage} GB`;
export const isBid = l => l.priceType === 'MIN_BID' || l.priceType === 'FAST_BID';
export const askingPrice = l => l.price > 0 ? (l.priceType === 'MIN_BID' ? 'Bieden vanaf ' : '') + eur(l.price)
  : { FAST_BID: 'Bieden', FREE: 'Gratis' }[l.priceType] ?? 'Prijs onbekend';
// Profit / money put in. null when the profit is unknown.
export const margin = l => l.profit == null ? null : l.profit / (l.price + l.repairCost);
// The placeholders of a message template. What the ad does not say stays a placeholder: never "€ 0" or "onbekend" to a seller.
export function fillTemplate(text, l) {
  const values = { '{model}': l.model ? `${modelName(l)} ${storage(l)}`.trim() : '', '{prijs}': l.price > 0 && !isBid(l) ? eur(l.price) : '' };
  return text.replace(/\{(model|prijs)\}/gi, p => values[p.toLowerCase()] || p);
}
export const leftovers = text => [...new Set((text.match(/\{(model|prijs)\}/gi) ?? []).map(p => p.toLowerCase()))];
// Shortest known ride from any home: { home, km, min }, or null.
export const bestRide = l => Object.entries(l.rides).reduce((best, [home, r]) => r && !(best?.min <= r.min) ? { home, ...r } : best, null);
