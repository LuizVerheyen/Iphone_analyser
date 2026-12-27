// Analytics view. Nodes are made once in mount() and patched after that, so focus, open tables and scroll survive an update.
import { state, data, selectors, setFilter, TABS } from './state.js';
import { esc, eur, eurSigned, num, plural, dayLabel, isoDay, periodStart, modelName, storage } from './format.js';
import { icon, mapHref, node, setText, skeleton, toast } from './ui.js';
import { spring, countUp } from './anim.js';
import { noResults, activeFilters } from './filters.js';

const BIN = 50, INNER = 10, LOW = -250;        // bins of € 50 from -250 to 250, plus one open bin on each side
const DAYS = 30, MIN_ADS = 3, MIN_PRICE = 50, TOP_CITIES = 10, TOP_DEALS = 5;
const BANDS = ['loss', 'zero', 'low', 'good', 'top'];
const DASH = '–';
const ads = n => plural(n, 'advertentie', 'advertenties');

let root, parts, model = '', filterModel = '', atToday = false;

/* Pure calculations */
const bandOf = (p, c) => p < 0 ? 'loss' : p === 0 ? 'zero' : p < c.minProfit ? 'low' : p < c.alertMinProfit ? 'good' : 'top';
const bandNames = c => ({ loss: 'Verlies', zero: eur(0), low: `Winst onder ${eur(c.minProfit)}`, good: `${eur(c.minProfit)} tot ${eur(c.alertMinProfit)}`, top: `Vanaf ${eur(c.alertMinProfit)}` });
const binOf = p => Math.max(0, Math.min(INNER + 1, Math.floor((p - LOW) / BIN) + 1));
const edge = i => LOW + (i - 1) * BIN;         // lower edge of bin i
const binName = i => i === 0 ? `Onder ${eur(LOW)}` : i === INNER + 1 ? `Vanaf ${eur(edge(i))}` : `${eur(edge(i))} tot ${eur(edge(i + 1))}`;
const byProfit = (a, b) => b.profit - a.profit || String(a.id).localeCompare(String(b.id));
function median(list) {
  const s = [...list].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function niceStep(range) {
  const raw = Math.max(1, range / 4), p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map(m => m * p).find(s => s >= raw);
}
function scale(min, max) {
  const step = niceStep(max - min), lo = Math.floor(min / step) * step, hi = Math.max(lo + step, Math.ceil(max / step) * step), ticks = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  return { ticks, at: v => (v - lo) / (hi - lo) * 100, lo };
}
// Monday of the week, in UTC so that daylight saving cannot move a day.
function weekOf(day) {
  const d = new Date(`${day}T00:00Z`);
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  return d.toISOString().slice(0, 10);
}
const nextWeek = w => new Date(Date.parse(w) + 7 * 864e5).toISOString().slice(0, 10);
const shortDay = day => new Date(day).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const priced = l => l.model && !l.damage.broken && l.price >= MIN_PRICE && l.priceType !== 'MIN_BID' && l.priceType !== 'FAST_BID';

/* DOM helpers */
const setHtml = (el, html) => { if (el._html !== html) { el._html = html; el.innerHTML = html; } };
// The tooltip repeats the name of the mark, so the empty aria-describedby keeps it from being read twice.
function label(el, text) {
  if (el.dataset.tip === text) return;
  el.dataset.tip = text;
  el.setAttribute('aria-label', text);
  el.setAttribute('aria-describedby', '');
}
// Sets the length in % and lets the bar grow or shrink from its old length.
const lengths = new WeakMap();
function grow(el, to, axis = 'Y') {
  const from = lengths.get(el) ?? 0;
  if (from === to) return;
  lengths.set(el, to);
  el.style[axis === 'Y' ? 'height' : 'width'] = `${to}%`;
  if (to) spring(el, { transform: [`scale${axis}(${from / to})`, `scale${axis}(1)`] }, { clear: true });
}
// Reuses the row of an item that stays; focus follows it when rows move.
function keyed(host, items, make, patch) {
  const old = new Map([...host.children].map(e => [e.dataset.key, e])), focused = host.contains(document.activeElement) ? document.activeElement : null;
  const rows = items.map(item => {
    const row = old.get(item.key) ?? make(item);
    row.dataset.key = item.key;
    patch(row, item);
    return row;
  });
  if (rows.length === host.children.length && rows.every((r, i) => r === host.children[i])) return;
  host.replaceChildren(...rows);
  if (focused) (focused.isConnected ? focused : host.querySelector('a, button'))?.focus({ preventScroll: true });
}
// One tab stop per chart; arrows, Home and End walk over the marks.
function roving(host) {
  const marks = () => [...host.querySelectorAll('[data-mark]')];
  let next = null; // where focus is going, so a held key does not lose steps
  host.addEventListener('focusin', e => { if (e.target.matches('[data-mark]')) for (const m of marks()) m.tabIndex = m === e.target ? 0 : -1; });
  host.addEventListener('keydown', e => {
    const list = marks(), i = list.indexOf(next ?? e.target);
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: list.length - 1 }[e.key];
    if (i < 0 || !list[to] || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (!next) requestAnimationFrame(() => { next.focus({ preventScroll: true }); next = null; });
    next = list[to];
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // focus follows after the scroll event, which hides the tooltip
  });
}
const grid = (axis, ticks, at, format) => {
  setHtml(axis, ticks.map(v => `<span style="bottom:${at(v)}%">${format(v)}</span>`).join(''));
  setHtml(axis.nextElementSibling.querySelector('.st-grid'), ticks.map(v => `<i style="bottom:${at(v)}%"></i>`).join(''));
};
function table(part, head, rows) {
  setHtml(part.table, `<table class="table"><thead><tr>${head.map((h, i) => `<th scope="col"${i ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${
    rows.map(r => `<tr>${r.map((c, i) => i ? `<td class="r">${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`).join('')}</tr>`).join('')}</tbody></table>`);
}
// Shows the chart, or one sentence when there is nothing honest to draw.
function message(part, text) {
  part.message.hidden = !text && part !== parts.trend; // the trend always has a line of its own there
  part.content.hidden = !!text;
  if (part.toggle) part.toggle.hidden = !!text;
  if (text) setText(part.message, text);
}

const plot = (name, marks) => `<div class="st-plot"><div class="st-y num" aria-hidden="true"></div><div class="st-area" role="group" aria-label="${name}"><div class="st-grid" aria-hidden="true"></div>${marks}</div><div class="st-x num" aria-hidden="true"></div></div>`;
function card(key, title, chart, { extra = '', withTable = true } = {}) {
  const el = node(`<section class="card st-card st-card--${key}" aria-labelledby="st-${key}">
    <div class="st-head"><h2 id="st-${key}">${title}</h2>${extra}${withTable ? `<button type="button" class="btn btn--ghost st-toggle" aria-pressed="false" aria-label="Tabel: ${title}">${icon('table', 'i--sm')}Tabel</button>` : ''}</div>
    <p class="st-note muted num"></p>
    <p class="st-message" hidden></p>
    <div class="st-content"><div class="st-chart">${chart}</div>${withTable ? `<div class="table-wrap st-table" role="region" tabindex="0" aria-label="Tabel: ${title}" hidden></div>` : ''}</div></section>`);
  const part = { el, note: el.querySelector('.st-note'), message: el.querySelector('.st-message'), content: el.querySelector('.st-content'), chart: el.querySelector('.st-chart'), table: el.querySelector('.st-table'), toggle: el.querySelector('.st-toggle'), y: el.querySelector('.st-y'), area: el.querySelector('.st-area'), x: el.querySelector('.st-x') };
  if (part.toggle) part.toggle.onclick = () => {
    const on = part.toggle.getAttribute('aria-pressed') !== 'true';
    part.toggle.setAttribute('aria-pressed', on);
    part.table.hidden = !on;
    part.chart.hidden = on;
    if (key === 'days' && !on) scrollToToday();
  };
  if (part.area) roving(part.area);
  return part;
}

export function mount(el) {
  const tile = (key, name) => `<div class="card st-tile" data-tile="${key}"><span class="st-tile-name">${name}</span><b class="st-tile-value"></b><span class="st-tile-base muted num"></span></div>`;
  const marks = (n, tag, attrs) => Array.from({ length: n }, (_, i) => `<${tag} data-mark class="st-col" tabindex="${i === n - 1 ? 0 : -1}" ${attrs}><span class="st-bar"></span></${tag}>`).join('');
  parts = {
    dist: card('dist', 'Winstverdeling', `${plot('Winstverdeling', `<div class="st-axis0" aria-hidden="true"></div>${marks(INNER + 2, 'div', 'role="img"')}`)}<ul class="st-legend"></ul>`),
    days: card('days', 'Nieuwe advertenties per dag', `<div class="st-scroll">${plot('Nieuwe advertenties per dag, kies een dag om te filteren', marks(DAYS, 'button', 'type="button"'))}</div>`),
    trend: card('trend', 'Vraagprijs per model', plot('Mediaan van de vraagprijs per week', '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="st-line"/></svg><div class="st-points"></div>'),
      { extra: `<label class="field st-model"><span class="sr">Model voor deze grafiek</span><span class="field-box"><select></select>${icon('chevron-down', 'i--sm field-caret')}</span></label>` }),
    region: card('region', 'Regio', '<ol class="st-cities"></ol><div class="st-x st-x--cities num" aria-hidden="true"></div>'),
    top: card('top', 'Meest winstgevende deals', '<ol class="st-deals"></ol>', { withTable: false }),
  };
  root = node(`<div class="st" hidden><p class="st-scope muted num"></p><div class="st-empty card" hidden></div>
    <div class="st-tiles">${tile('deals', 'Goede deals')}${tile('average', 'Gemiddelde winst')}${tile('highest', 'Hoogste winst')}${tile('live', 'Live advertenties')}</div><div class="st-cards"></div></div>`);
  root.lastElementChild.append(...Object.values(parts).map(p => p.el));
  parts.days.scroll = root.querySelector('.st-scroll');
  new ResizeObserver(() => scrollToToday(true)).observe(parts.days.scroll);
  parts.trend.select = root.querySelector('.st-model select');
  for (const bar of parts.dist.el.querySelectorAll('.st-bar')) bar.innerHTML = BANDS.map(b => `<i class="st-${b}" hidden></i>`).join('');

  parts.days.area.addEventListener('click', e => {
    const day = e.target.closest('[data-day]');
    if (day && day.getAttribute('aria-disabled') !== 'true') setFilter({ day: state.day === day.dataset.day ? null : day.dataset.day });
  });
  parts.trend.select.onchange = () => { model = parts.trend.select.value; renderTrend(); };
  parts.top.el.addEventListener('click', async e => {
    const row = e.target.closest('button[data-id]');
    if (!row) return;
    try { (await import('./detail.js')).openDetail(row.dataset.id, { from: row }); }
    catch (err) { console.error(err); toast('Het detailvenster laadt niet. Herlaad de pagina.'); }
  });
  el.append(node(`<div class="st-loading"><div class="st-tiles">${skeleton('st-sk-tile', 4)}</div><div class="st-cards">${skeleton('st-sk-card', 2)}</div></div>`), root);
}

export function update() {
  root.previousElementSibling?.remove(); // skeleton
  root.hidden = false;
  const list = selectors.filtered(), deals = list.filter(l => l.deal).sort(byProfit);
  const tab = TABS.find(([v]) => v === state.view)[1], narrowed = activeFilters().some(f => !f.off);
  setText(root.querySelector('.st-scope'), `Tab “${tab}”${narrowed ? ' met je filters' : ''}: ${num(list.length)} van ${num(selectors.live().length)} live advertenties.${
    state.view === 'all' ? '' : ' Kies “Alles” voor de hele markt.'} Alleen de vraagprijs per model gebruikt alle bewaarde advertenties.`);

  const empty = root.querySelector('.st-empty');
  empty.hidden = list.length > 0;
  setHtml(empty, list.length ? '' : noResults());
  root.querySelector('.st-tiles').hidden = parts.dist.el.hidden = parts.region.el.hidden = parts.top.el.hidden = !list.length;
  if (list.length) {
    renderTiles(list, deals);
    renderDistribution(list);
    renderRegion(list, deals);
    renderTop(deals);
  }
  renderDays(selectors.tab()); // without the day filter, so the other days stay to compare with
  if (state.model && state.model !== filterModel) model = state.model; // a new model filter wins over the choice made here
  filterModel = state.model;
  renderTrend();
}
export function show() {}
export function hide() {}

// On small screens the days are wider than the card: start at today, once. Runs when the size changes, so also when the view appears.
function scrollToToday(first = false) {
  const s = parts.days.scroll;
  if ((first && atToday) || s.scrollWidth <= s.clientWidth) return;
  atToday = true;
  s.scrollLeft = s.scrollWidth;
}

function renderTiles(list, deals) {
  const live = selectors.live().length;
  const set = (key, value, format, base) => {
    const tile = root.querySelector(`[data-tile="${key}"]`);
    countUp(tile.children[1], value, v => value == null ? DASH : format(v));
    setText(tile.children[2], base);
  };
  const whole = v => num(Math.round(v)), money = v => eurSigned(Math.round(v));
  set('deals', deals.length, whole, `van ${ads(list.length)} in deze selectie`);
  set('average', deals.length ? deals.reduce((s, l) => s + l.profit, 0) / deals.length : null, money, deals.length ? `n = ${plural(deals.length, 'goede deal', 'goede deals')}` : 'geen goede deals in deze selectie');
  set('highest', deals[0]?.profit ?? null, money, deals.length ? `${modelName(deals[0])}, uit ${plural(deals.length, 'goede deal', 'goede deals')}` : 'geen goede deals in deze selectie');
  set('live', list.length, whole, `in deze selectie, ${num(live)} live in totaal`);
}

function renderDistribution(list) {
  const part = parts.dist, config = data.config, names = bandNames(config);
  const known = list.filter(l => l.profit != null), missing = list.length - known.length, odd = known.filter(l => l.suspicious).length;
  setText(part.note, `n = ${ads(known.length)} met een berekende winst. ${missing ? `${num(missing)} zonder berekende winst (zoals biedingen) ${missing === 1 ? 'staat' : 'staan'} er niet in.` : 'Er ontbreekt er geen.'}${
    odd ? ` ${num(odd)} ${odd === 1 ? 'is' : 'zijn'} verdacht goedkoop: die winst is onzeker.` : ''}`);
  message(part, known.length ? '' : `Geen van de ${ads(list.length)} heeft een berekende winst. Bij een bieding is de eindprijs nog niet bekend.`);
  if (!known.length) return;

  const bins = Array.from({ length: INNER + 2 }, () => Object.fromEntries(BANDS.map(b => [b, 0])));
  for (const l of known) bins[binOf(l.profit)][bandOf(l.profit, config)]++;
  const totals = bins.map(b => BANDS.reduce((s, k) => s + b[k], 0));
  const { ticks, at } = scale(0, Math.max(...totals));
  grid(part.y, ticks, at, num);
  const split = bins.map(b => { const used = BANDS.filter(k => b[k]); return used.length > 1 ? used.map(k => `${names[k]}: ${num(b[k])}`).join(', ') : ''; });
  part.area.querySelectorAll('.st-col').forEach((col, i) => {
    label(col, `${binName(i)}: ${ads(totals[i])}${split[i] && ` (${split[i]})`}`);
    const bar = col.firstElementChild;
    BANDS.forEach((k, j) => { bar.children[j].hidden = !bins[i][k]; bar.children[j].style.flexGrow = bins[i][k]; });
    grow(bar, at(totals[i]));
  });
  setHtml(part.x, bins.map((_, i) => i && i % 2 === 0 ? `<span style="left:${i / bins.length * 100}%">${eur(edge(i))}</span>` : '').join(''));
  setHtml(part.el.querySelector('.st-legend'), BANDS.filter(b => !(b === 'low' && !config.minProfit) && !(b === 'good' && config.minProfit >= config.alertMinProfit)).map(b => `<li><i class="st-${b}"></i>${esc(names[b])}</li>`).join(''));
  table(part, ['Winst', 'Advertenties', 'Verdeling'], bins.map((_, i) => [binName(i), num(totals[i]), split[i] || DASH]));
}

function renderDays(list) {
  const part = parts.days, days = [];
  for (let i = DAYS - 1; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(isoDay(d)); }
  const first = data.listings.reduce((a, l) => l.posted < a ? l.posted : a, '9999'); // before this day we know nothing, which is not zero
  const since = state.period ? periodStart(+state.period) : days[0];
  const why = d => d < since ? 'buiten je periode' : d < first ? 'geen gegevens' : ''; // no count for this day
  const count = Object.fromEntries(days.map(d => [d, 0]));
  for (const l of list) if (l.posted in count) count[l.posted]++;
  const total = days.reduce((s, d) => s + count[d], 0);
  setText(part.note, `n = ${ads(total)} van ${state.period === '1' ? 'vandaag' : `de laatste ${state.period || DAYS} dagen`} die nu nog online staan, op plaatsingsdatum. Klik op een dag om te filteren${state.day ? '; die dagfilter telt hier zelf niet mee' : ''}.${first > since && first !== '9999' ? ` Geen gegevens van vóór ${shortDay(first)}.` : ''}`);
  message(part, total ? '' : 'Geen advertenties om te tellen met deze filters.');
  if (!total) return;
  const { ticks, at } = scale(0, Math.max(...Object.values(count)));
  grid(part.y, ticks, at, num);
  part.area.classList.toggle('has-sel', !!state.day);
  part.area.querySelectorAll('.st-col').forEach((col, i) => {
    const day = days[i], none = why(day);
    col.dataset.day = day;
    label(col, `${dayLabel(day)}: ${none || `${num(count[day])} ${count[day] === 1 ? 'nieuwe advertentie' : 'nieuwe advertenties'}`}`);
    col.setAttribute('aria-pressed', day === state.day);
    if (none) col.setAttribute('aria-disabled', 'true'); else col.removeAttribute('aria-disabled');
    grow(col.firstElementChild, at(count[day]));
  });
  setHtml(part.x, days.map((d, i) => i % 5 === 4 ? `<span style="left:${(i + .5) / DAYS * 100}%">${dayLabel(d)}</span>` : '').join(''));
  table(part, ['Dag', 'Nieuwe advertenties'], days.map(d => [dayLabel(d), why(d) || num(count[d])]).reverse());
}

function renderTrend() {
  const part = parts.trend, all = data.listings.filter(priced);
  const amount = {};
  for (const l of all) amount[l.model] = (amount[l.model] ?? 0) + 1;
  const models = [...new Map(data.listings.filter(l => l.model).map(l => [l.model, l.modelLabel]))].sort(([a], [b]) => parseFloat(b) - parseFloat(a) || a.localeCompare(b));
  if (!models.some(([m]) => m === model)) model = Object.keys(amount).sort((a, b) => amount[b] - amount[a] || a.localeCompare(b))[0] ?? models[0]?.[0] ?? '';
  setHtml(part.select, models.map(([m, name]) => `<option value="${esc(m)}">${esc(name)} (${num(amount[m] ?? 0)})</option>`).join(''));
  if (part.select.value !== model) part.select.value = model;

  const mine = all.filter(l => l.model === model), prices = {};
  for (const l of mine) (prices[weekOf(l.posted)] ??= []).push(l.price);
  const now = weekOf(isoDay(new Date())), start = all.reduce((a, l) => l.posted < a ? l.posted : a, isoDay(new Date()));
  const weeks = [];
  for (let w = weekOf(start); w <= now; w = nextWeek(w)) weeks.push({ week: w, n: prices[w]?.length ?? 0, value: prices[w]?.length >= MIN_ADS ? median(prices[w]) : null });
  const usable = weeks.filter(w => w.value != null);
  setText(part.note, `Mediaan van de vraagprijzen in advertenties, geen verkoopprijzen. n = ${ads(mine.length)}: werkende toestellen vanaf ${eur(MIN_PRICE)}, zonder biedingen, alle opslagmaten samen. Alle bewaarde advertenties tellen mee, ook die al offline zijn, op plaatsingsweek; je filters niet. De gegevens beginnen in december 2026.`);
  message(part, usable.length >= 2 ? '' : `Nog te weinig gegevens voor een trend: ${plural(usable.length, 'week', 'weken')} met minstens ${MIN_ADS} advertenties, en er zijn er 2 nodig.`);
  if (usable.length < 2) return;

  const { ticks, at, lo } = scale(Math.min(...usable.map(w => w.value)), Math.max(...usable.map(w => w.value)));
  grid(part.y, ticks, at, eur);
  const x = i => (i + .5) / weeks.length * 100;
  const name = w => `Week van ${shortDay(w.week)}${w.week === now ? ' (loopt nog)' : ''}`;

  // A week without enough ads breaks the line; a week on its own is only a dot.
  let d = '', open = false;
  weeks.forEach((w, i) => { d += w.value == null ? '' : `${open ? 'L' : 'M'}${x(i)} ${100 - at(w.value)} `; open = w.value != null; });
  const line = part.area.querySelector('path'), before = line.getAttribute('d') ?? '', shape = s => s.replace(/([ML][\d.e-]+) [\d.e-]+/g, '$1');
  const points = part.area.querySelector('.st-points');
  if (points.children.length !== weeks.length) {
    points.innerHTML = weeks.map((_, i) => `<div data-mark class="st-week" role="img" tabindex="${i === weeks.length - 1 ? 0 : -1}" style="left:${i / weeks.length * 100}%;width:${100 / weeks.length}%"><i class="st-dot"></i></div>`).join('');
  }
  if (before !== d) {
    line.setAttribute('d', d);
    const morph = shape(before) === shape(d);
    if (morph) spring(line, { d: [`path("${before.trim()}")`, `path("${d.trim()}")`] }, { clear: true });
    const height = part.area.offsetHeight;
    weeks.forEach((w, i) => {
      const dot = points.children[i].firstElementChild, from = parseFloat(dot.style.bottom);
      dot.hidden = w.value == null;
      if (w.value == null) return;
      dot.style.bottom = `${at(w.value)}%`;
      if (morph && from !== at(w.value)) spring(dot, { transform: [`translate(-50%, 50%) translateY(${(at(w.value) - from) / 100 * height}px)`, 'translate(-50%, 50%) translateY(0px)'] }, { clear: true });
    });
  }
  weeks.forEach((w, i) => label(points.children[i], `${name(w)}: ${w.value == null ? `${ads(w.n)}, te weinig voor een mediaan` : `mediaan ${eur(w.value)}, n = ${num(w.n)}`}`));
  setHtml(part.x, weeks.map((w, i) => (weeks.length - 1 - i) % Math.ceil(weeks.length / 5) === 0 ? `<span style="left:${x(i)}%">${shortDay(w.week)}</span>` : '').join(''));
  setText(part.message, lo > 0 ? `De as begint bij ${eur(lo)}. Weken met minder dan ${MIN_ADS} advertenties blijven leeg.` : `Weken met minder dan ${MIN_ADS} advertenties blijven leeg.`);
  table(part, ['Week', 'Mediaan vraagprijs', 'Advertenties'], weeks.map(w => [name(w), w.value == null ? 'te weinig' : eur(w.value), num(w.n)]).reverse());
}

function renderRegion(list, deals) {
  const part = parts.region, perCity = {};
  for (const l of deals) { const city = l.city?.trim(); if (city) perCity[city] = (perCity[city] ?? 0) + 1; }
  const unit = Object.values(perCity).some(n => n > 1) ? 'deals' : 'ads'; // one deal per city ranks nothing
  // The same goes for a tab with only good deals, so there the count is over every tab.
  const wider = unit === 'ads' && state.view === 'deals';
  if (wider) list = selectors.tab('all').filter(l => !state.day || l.posted === state.day);
  const cities = new Map();
  for (const l of list) {
    const city = l.city?.trim();
    if (!city) continue;
    const c = cities.get(city) ?? cities.set(city, { key: city, ads: 0, deals: 0, best: null }).get(city);
    c.ads++;
    if (l.deal) c.deals++;
    if (!c.best || rank(l) > rank(c.best)) c.best = l;
  }
  const count = n => unit === 'deals' ? plural(n, 'goede deal', 'goede deals') : ads(n);
  const rows = [...cities.values()].filter(c => c[unit]).sort((a, b) => b[unit] - a[unit] || b.ads - a.ads || a.key.localeCompare(b.key));
  const top = rows.slice(0, TOP_CITIES), n = rows.reduce((s, c) => s + c[unit], 0);
  const title = unit === 'deals' ? 'Plaatsen met de meeste goede deals' : 'Plaatsen met de meeste advertenties';
  setText(part.el.querySelector('h2'), title);
  for (const el of [part.toggle, part.table]) el.setAttribute('aria-label', `Tabel: ${title}`);
  setText(part.note, `n = ${count(n)} in ${plural(rows.length, 'plaats', 'plaatsen')}${rows.length > TOP_CITIES ? `; dit zijn er ${TOP_CITIES}, bij gelijke stand eerst de plaats met de meeste advertenties` : ''}.${
    unit === 'ads' ? ` Geen enkele plaats heeft twee goede deals, dus dit telt ${wider ? 'alle advertenties met je filters, uit alle tabs' : 'alle advertenties in deze selectie'}.` : ''} Een plaats opent haar beste advertentie op de kaart.`);
  message(part, top.length ? '' : 'Geen van deze advertenties vermeldt een plaats.');
  if (!top.length) return;
  const { ticks, at } = scale(0, top[0][unit]);
  part.el.classList.toggle('st-neutral', unit === 'ads');
  keyed(part.el.querySelector('.st-cities'), top, () => node('<li><a><span class="st-city"></span><span class="st-track"><span class="st-bar"></span></span></a></li>'), (row, c) => {
    const a = row.firstElementChild, href = mapHref(c.best.id);
    if (a.getAttribute('href') !== href) a.setAttribute('href', href);
    setText(a.firstElementChild, c.key);
    label(a, `${c.key}: ${count(c[unit])}${unit === 'deals' ? ` op ${ads(c.ads)} in deze selectie` : ''}. Toon ${c.best.deal ? 'de beste deal' : 'een advertentie'} op de kaart`);
    grow(a.querySelector('.st-bar'), at(c[unit]), 'X');
  });
  setHtml(part.el.querySelector('.st-x'), ticks.map(v => `<span style="left:${at(v)}%">${num(v)}</span>`).join(''));
  table(part, ['Plaats', 'Goede deals', 'Advertenties'], top.map(c => [c.key, num(c.deals), num(c.ads)]));
}
// Best ad of a city: something the map can show first, then a good deal, then the highest profit.
const rank = l => (l.lat && l.lon ? 1e7 : 0) + (l.deal ? 1e6 : 0) + (l.profit ?? -1e5);

function renderTop(deals) {
  const part = parts.top, top = deals.slice(0, TOP_DEALS).map(l => ({ key: String(l.id), l }));
  setText(part.note, `${deals.length > TOP_DEALS ? `De ${TOP_DEALS} hoogste van n = ` : 'n = '}${plural(deals.length, 'goede deal', 'goede deals')}. Winst is verkoopwaarde min reparatie min vraagprijs.`);
  message(part, top.length ? '' : 'Geen goede deals in deze selectie.');
  keyed(part.el.querySelector('.st-deals'), top, ({ key }) => node(`<li><button type="button" data-id="${esc(key)}"></button></li>`), (row, { l }) => setHtml(row.firstElementChild,
    `<span class="st-deal-name"><b>${esc(modelName(l))} ${esc(storage(l))}</b><span class="muted">${esc(l.city || 'Plaats onbekend')}, ${esc(dayLabel(l.posted))}</span></span>
     <span class="st-deal-price num muted"><span class="sr">Vraagprijs </span>${eur(l.price)} <span aria-hidden="true">→</span><span class="sr">, verkoopwaarde</span> ${eur(l.sellPrice)}</span>
     <b class="st-deal-profit num profit"><span class="sr">Winst </span>${eurSigned(l.profit)}</b>`));
}
