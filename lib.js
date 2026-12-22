// Pure logic: parse listings, detect damage, price repairs, value phones.
// The only I/O is reading .env once, so every entry point (server, daily, tests) shares one config.
try { process.loadEnvFile(require('path').join(__dirname, '.env')); } catch { /* no .env: defaults below */ }
const env = (k, d) => process.env[k] || d;

// "Naam:lat,lon;Naam2:lat,lon" -> { Naam: {lat, lon}, ... }
function parseHomes(s) {
  const homes = {};
  for (const part of s.split(';').filter(Boolean)) {
    const [name, coords] = part.split(':');
    const [lat, lon] = (coords || '').split(',').map(Number);
    if (!name || !isFinite(lat) || !isFinite(lon)) throw new Error(`HOMES: "${part}" is not "Naam:lat,lon"`);
    homes[name.trim()] = { lat, lon };
  }
  return homes;
}

const CONFIG = {
  homes: parseHomes(env('HOMES', 'Brussel:50.8467,4.3525;Gent:51.0543,3.7174')),
  minProfit: +env('MIN_PROFIT', 60),   // € you want to earn per flip; drives the "good buy price"
  sellFactor: +env('SELL_FACTOR', 0.9), // asking prices on 2dehands are ~10% above what phones really sell for
  vat: 1.21,                            // mobilesentrix prices are ex. VAT
  lowBattery: +env('LOW_BATTERY', 85),  // battery health % below which we budget a new battery
  alertMinProfit: +env('ALERT_MIN_PROFIT', 100), // € from which a new deal gets an instant message
};

const norm = s => (s || '').toLowerCase().replace(/pro-?max/g, 'pro max').replace(/\bi ?phon?e?\b/g, 'iphone').replace(/\s+/g, ' ');

// "Iphone 17promax 512 gb" -> { model: '17 pro max', storage: 512 }
function parseModel(title) {
  const t = norm(title);
  if (/\biphone ?air\b/.test(t)) return { model: '17 air', storage: parseStorage(t) };
  const m = t.match(/iphone ?-? ?(se|xs|xr|x|duo|\d{1,2}[es]?)(?!\d)(?: ?(pro max|pro|plus|max|mini|air|e\b))?/);
  if (!m) return { model: null, storage: parseStorage(t) };
  let model = m[1] + (m[2] ? (m[2] === 'e' ? '' : ' ') + m[2] : '');
  if (m[1] === '10') model = 'x' + (m[2] ? ' ' + m[2] : '');
  if (m[1] === 'se') model = /2022|\bse ?3\b|3(e|de|rd|ème)/.test(t) ? 'se 2022' : 'se 2020';
  return { model, storage: parseStorage(t) };
}
function parseStorage(t) {
  const m = norm(t).match(/\b(64|128|256|512|1)\s?(gb|go|tb|to)\b/);
  if (!m) return null;
  return /t/.test(m[2]) ? 1024 : +m[1];
}

// Model key -> mobilesentrix.eu category slug
function partsSlug(model) {
  if (model === '16e') return 'iphone-16-e';
  return 'iphone-' + model.replace(/ /g, '-');
}
const modelLabel = m => m ? 'iPhone ' + m.split(' ').map(w => /^(x|xs|xr|se)$/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(' ') : '?';

// Words (NL/FR/EN) that mean the phone has a problem.
const BROKEN = /d[eé]fe[ck]t|kapot|gebroken|gebarsten?|\bbarst|beschadigd|werkt niet|start niet|niet werkend|voor onderdelen|cass[ée]|fissur|hors service|\bhs\b|pour pi[eè]ces|ne fonctionne|ne s.allume|ne charge|broken|cracked|for parts|faulty/;
const PARTS = {
  screen: /scherm|display|[ée]cran|screen|\blcd|oled|touch/,
  // battery only when its condition is the complaint, not when health is just mentioned
  battery: /(batterij|battery|batterie|accu)\s?(is\s|à\s|a\s)?(kapot|defect|slecht|zwak|vervangen|service|onderhoud|bad|weak|dead|replace|hs|faible|morte|changer)/,
  backglass: /achterkant|achterglas|back ?glass|achterzijde|\bdos\b|arri[eè]re/,
  port: /oplaad|laadpoort|charging|ne charge|charge pas|lightning|usb-?c poort/,
  camera: /camera|cam[ée]ra/,
};
const NEGATED = /\b(geen|zonder|nooit|niets|no|not|nothing|pas de|pas d'|aucun|aucune|sans|jamais|rien)(\s+[\w']+){1,3}/g;

// Returns { broken, parts: ['screen', ...], guessed, faceId, locked }
function detectDamage(title, description) {
  const text = norm(title + ' ' + description).replace(NEGATED, ' ');
  const locked = /icloud ?lock|activation lock|gebonden aan icloud|bloqu[ée] icloud|(inloggegevens|apple ?id) (kwijt|vergeten)/.test(text);
  const faceId = /face ?id (werkt niet|defect|kapot|ne fonctionne|not working|hs)|zonder face ?id|sans face ?id|no face ?id|face ?id ?(x|❌)/.test(norm(title + ' ' + description));
  const broken = BROKEN.test(text) || faceId || locked;
  const parts = broken ? Object.keys(PARTS).filter(p => PARTS[p].test(text)) : [];
  const bh = text.match(/(?:batterij|battery|batterie|accu|bat)[^\d%]{0,20}(\d{2,3}) ?%/);
  if (bh && +bh[1] < CONFIG.lowBattery && !parts.includes('battery')) parts.push('battery');
  // Broken but no part named: assume the screen, the most common fault.
  const guessed = broken && !faceId && parts.length === 0;
  if (guessed) parts.push('screen');
  return { broken: broken || parts.length > 0, parts, guessed, faceId, locked };
}

// From one mobilesentrix category page's [{title, price}] pick a sensible part price per type (incl. VAT).
function pickParts(products) {
  const ok = p => !/used|genuine|service pack|refurb|core|spot welding|10 pack|pack\)/i.test(p.title);
  const min = list => list.length ? Math.round(Math.min(...list.map(p => p.price)) * CONFIG.vat * 100) / 100 : null;
  const screens = products.filter(p => /^(oled|lcd) assembly/i.test(p.title) && ok(p));
  const oled = screens.filter(p => /oled/i.test(p.title));
  return {
    screen: min(oled.length ? oled : screens), // OLED phones get an OLED, not a cheap LCD
    battery: min(products.filter(p => /^replacement battery for/i.test(p.title) && ok(p))),
    backglass: min(products.filter(p => /^back glass/i.test(p.title) && ok(p))),
    port: min(products.filter(p => /^charging port flex/i.test(p.title) && ok(p))),
    camera: min(products.filter(p => /^back camera/i.test(p.title) && ok(p))),
  };
}

// Parse mobilesentrix category HTML into [{title, price}] (price ex. VAT).
function parsePartsHtml(html) {
  const re = /class="ne-product-name"><a href="[^"]*" title="([^"]*)"[\s\S]*?data-base-price = "([0-9.]+)"/g;
  return [...html.matchAll(re)].map(m => ({ title: m[1].replace(/&amp;/g, '&'), price: +m[2] }));
}

// 2dehands date: "Vandaag" | "Gisteren" | "6 dec 26" -> "YYYY-MM-DD"
const MONTHS = { jan: 0, feb: 1, mrt: 2, mar: 2, apr: 3, mei: 4, jun: 5, jul: 6, aug: 7, sep: 8, okt: 9, nov: 10, dec: 11 };
function parsePostDate(s, now = new Date()) {
  const d = new Date(now);
  if (/vandaag/i.test(s)) return iso(d);
  if (/eergisteren/i.test(s)) { d.setDate(d.getDate() - 2); return iso(d); }
  if (/gisteren/i.test(s)) { d.setDate(d.getDate() - 1); return iso(d); }
  const m = (s || '').toLowerCase().match(/(\d{1,2}) ([a-z]{3})\.? '?(\d{2})/);
  if (!m || !(m[2] in MONTHS)) return iso(d);
  return iso(new Date(2000 + +m[3], MONTHS[m[2]], +m[1]));
}
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Straight-line km, then a road factor and average speed for a ride estimate.
function ride(from, lat, lon) {
  if (!lat || !lon) return null;
  const R = 6371, r = x => x * Math.PI / 180;
  const a = Math.sin(r(lat - from.lat) / 2) ** 2 + Math.cos(r(from.lat)) * Math.cos(r(lat)) * Math.sin(r(lon - from.lon) / 2) ** 2;
  // shortcut: crow-flies x1.3 at 70 km/h, swap for a routing API if you need exact times
  const km = Math.round(2 * R * Math.asin(Math.sqrt(a)) * 1.3);
  return { km, min: Math.round(km / 70 * 60 + 5) };
}

const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

// What an ad says, or null when it is not a phone for sale.
const readAd = l => NOT_A_PHONE.test(l.title) ? null : { ...l, ...parseModel(l.title), damage: detectDamage(l.title, l.description) };

// The asking prices each ad is compared with: { price, n } per item, or null. With readAd() this is nearly all the work
// and the same for every user, so online/snapshot.js does it once per snapshot.
function references(items) {
  // Resale value = median asking price of working phones of the same model (+storage when enough samples).
  const pool = {};
  for (const l of items) if (l.model && !l.damage.broken && l.price >= 50) {
    (pool[l.model] ||= []).push(l.price);
    (pool[l.model + '|' + l.storage] ||= []).push(l.price);
  }
  for (const k in pool) pool[k] = pool[k].length >= 3 ? { price: median(pool[k]), n: pool[k].length } : null;
  return items.map(l => pool[l.model + '|' + l.storage] || pool[l.model] || null);
}

// Enrich the ads with repair cost, sell price, profit and deal flag. cfg: { homes, minProfit, sellFactor }.
function appraise(items, refs, partsByModel, cfg) {
  return items.map((l, i) => {
    const ref = refs[i];
    const sellPrice = ref ? Math.round(ref.price * cfg.sellFactor) : null;
    const parts = partsByModel[l.model ? partsSlug(l.model) : ''] || null;
    const costs = l.damage.parts.map(p => parts ? parts[p] : null);
    const repairCost = costs.includes(null) ? null : Math.round(costs.reduce((a, b) => a + b, 0));
    const bid = l.priceType === 'MIN_BID'; // a starting bid is not what you will pay: no profit, never "cheap"
    const suspicious = !bid && !l.damage.broken && sellPrice != null && l.price > 0 && l.price < sellPrice * 0.5;
    const risky = l.damage.faceId || l.damage.locked || suspicious;
    const goodBuy = sellPrice != null && repairCost != null && !risky ? Math.max(0, sellPrice - repairCost - cfg.minProfit) : null;
    const profit = !bid && sellPrice != null && repairCost != null && l.price > 0 && !l.damage.locked ? sellPrice - repairCost - l.price : null;
    const within = goodBuy != null && l.price > 0 && l.price <= goodBuy;
    return {
      ...l, modelLabel: modelLabel(l.model), sellPrice, sellBasis: ref ? ref.n : 0, repairCost,
      repairParts: l.damage.parts.map((p, i) => ({ part: p, cost: costs[i] })), goodBuy, profit,
      suspicious, deal: !bid && within, bidChance: bid && within,
      rides: Object.fromEntries(Object.entries(cfg.homes).map(([k, h]) => [k, ride(h, l.lat, l.lon)])),
    };
  });
}
function evaluate(listings, partsByModel, cfg = CONFIG) {
  const items = listings.map(readAd).filter(Boolean);
  return appraise(items, references(items), partsByModel, cfg);
}

// Ads that are not a phone for sale: wanted ads, buyers, accessories, loose parts, fakes.
const NOT_A_PHONE = /\b(gezocht|zoek|zoekt|opzoek|op zoek|recherche|cherche|wanted|ruil|verkoop je|wij kopen|we kopen|inkoop|rachat|j'ach[eè]te|hoesje|hoes|case|coque|decoded|cover|screenprotector|protection|lader|chargeur|chinois|replica|kopie|copie|clone|dummy|fake|namaak|imitation)\b|^(ecran|écran|vitre|scherm|batterij|batterie|achterkant|camera|tempered|gehard glas|verre tremp[ée])(?![a-z])|\b(voor|pour|for) (een |un |une )?iphone/i;

// Deals worth an instant message: enough profit and not reported before.
const pickAlerts = (items, alerted, minProfit) => items.filter(l => l.deal && l.profit >= minProfit && !alerted[l.id]).sort((a, b) => b.profit - a.profit);

module.exports = { pickAlerts, CONFIG, parseHomes, parseModel, partsSlug, detectDamage, pickParts, parsePartsHtml, parsePostDate, ride, readAd, references, appraise, evaluate, median };
