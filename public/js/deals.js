// Deals view: header with counters, explanation and the card grid.
import { data, state, selectors } from './state.js';
import { esc, httpsUrl, photoImg, eur, eurSigned, plural, today, dayLabel, PART, modelName, storage, askingPrice } from './format.js';
import { icon, mapHref, node, photoFallback, setText, skeleton, wide } from './ui.js';
import { appear, spring, stagger, stop, countUp, reduced } from './anim.js';
import { noResults } from './filters.js';
import { openDetail, isBid, maxLabel, risks } from './detail.js';
import { account, contacted } from './inbox.js';

const PAGE = 60;
const cards = new Map(); // listing id -> { el, parts }: the card on screen and the HTML it was made from
let root, grid, shown = PAGE, filterKey = '', helpHtml = '', emptyHtml = '', bestId = null;
const $ = name => root.querySelector(`[data-el="${name}"]`);

export function mount(el) {
  root = el;
  root.innerHTML = `
    <header class="deals-head">
      <h2 class="deals-total"><span class="num" data-el="deals">…</span> <span data-el="dealsWord">goede deals</span></h2>
      <button type="button" class="btn btn--primary" data-el="best" hidden>Bekijk de beste deal ${icon('arrow-right', 'i--sm')}</button>
      <dl class="deals-stats">${[['avg', 'Gemiddelde winst'], ['max', 'Hoogste winst'], ['bids', 'Biedkansen'], ['fresh', 'Nieuw vandaag']].map(([k, label]) =>
        `<div><dt>${label}</dt><dd class="num" data-el="${k}">…</dd></div>`).join('')}</dl>
    </header>
    <details class="disclosure deals-help"><summary>Hoe lees je een kaart?${icon('chevron-down')}</summary><dl data-el="help"></dl></details>
    <div data-el="empty" hidden></div>
    <div class="deals-grid" data-el="grid">${`<div class="card deal-card">${skeleton('deal-media')}<div class="deal-body">${skeleton('deal-sk deal-sk--big')}${skeleton('deal-sk', 3)}</div></div>`.repeat(8)}</div>
    <div class="deals-more"><button type="button" class="btn" data-el="more" hidden></button></div>`;
  grid = $('grid');
  photoFallback(grid);
  let still;
  addEventListener('scroll', () => { // no card hover while scrolling: every card that passes under the mouse would drop frames
    grid.classList.add('is-scrolling');
    clearTimeout(still);
    still = setTimeout(() => grid.classList.remove('is-scrolling'), 250);
  }, { passive: true });
  const syncAll = () => { for (const id of cards.keys()) { const l = selectors.byId(id); if (l) sync(l); } };
  wide.addEventListener('change', syncAll); // the map links
  document.addEventListener('inbox', syncAll); // contacted
  // The card is a real link to the ad, so Ctrl and middle click work by themselves; a plain click opens the panel.
  grid.addEventListener('click', e => {
    const a = e.target.closest('.deal-open');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openDetail(a.closest('.deal-card').dataset.id, { from: a });
  });
  root.querySelector('summary').onclick = e => { // opened by hand: the toggle event comes a frame too late to start the text at the beginning
    const box = e.currentTarget.parentElement;
    e.preventDefault();
    box.open = !box.open;
    if (box.open) appear($('help'));
  };
  $('best').onclick = e => openDetail(bestId, { from: e.currentTarget });
  $('more').onclick = () => {
    const next = shown;
    shown += PAGE;
    renderGrid();
    grid.children[next]?.querySelector('.deal-open').focus({ preventScroll: true });
  };
}
export function show() {}
export function hide() {}
export function update() {
  renderHead();
  renderHelp();
  renderGrid();
}

function renderHead() {
  const live = selectors.live(), deals = live.filter(l => l.deal);
  const best = deals.reduce((m, l) => l.profit > (m?.profit ?? -Infinity) ? l : m, null);
  const orNone = n => n == null ? 'geen' : eur(n);
  countUp($('deals'), deals.length);
  setText($('dealsWord'), deals.length === 1 ? 'goede deal' : 'goede deals');
  countUp($('avg'), best && deals.reduce((sum, l) => sum + l.profit, 0) / deals.length, orNone);
  countUp($('max'), best && best.profit, orNone);
  countUp($('bids'), live.filter(l => l.bidChance).length);
  countUp($('fresh'), live.filter(l => l.posted === today()).length);
  bestId = best?.id;
  $('best').hidden = !best;
}

function renderHelp() {
  const { sellFactor, minProfit } = data.config, min = eur(minProfit);
  const html = [
    ['Winst', 'Verkoop − reparatie − vraagprijs. Alleen bij een vaste prijs.'],
    ['Verkoop', `De bedragen na de pijl: de middelste vraagprijs van werkende toestellen van hetzelfde model, maal ${sellFactor.toLocaleString('nl-BE')}.`],
    ['Goede deal', 'Groene rand: de vraagprijs is niet hoger dan "koop max" en er is geen risico gevonden.'],
    ['Koop max', `Verkoop − reparatie − ${min} minimumwinst. Betaal niet meer dan dit. Je vindt het als je de kaart opent.`],
    ['Bied max en biedkans', 'Bij "bieden vanaf" weet je de eindprijs niet, dus tonen we geen winst. Bied niet meer dan dit bedrag. Een biedkans is een startbod dat er nog onder ligt.'],
    ['Defect gegokt', 'De advertentie zegt niet wat er kapot is, dus we rekenen met een scherm.'],
    ['Verdacht goedkoop', 'Werkend toestel onder de helft van de verkoopwaarde: oplichting, namaak of lokbod?'],
    ['Rijtijd', 'Een schatting op basis van de afstand in vogelvlucht, vanaf elk van je adressen. Het dichtste staat bovenaan.'],
    ...(account() ? [['Gecontacteerd', 'Je stuurde de verkoper al een bericht via 2dehands.']] : []),
  ].map(([term, text]) => `<div><dt>${term}</dt><dd>${esc(text)}</dd></div>`).join('');
  if (html !== helpHtml) $('help').innerHTML = helpHtml = html;
}

// One row for each home, the closest first.
function rideRows({ rides }) {
  const known = Object.entries(rides).filter(([, r]) => r).sort(([, a], [, b]) => a.min - b.min);
  const row = html => `<span>${icon('car', 'i--sm')}${html}</span>`;
  if (!known.length) return Object.keys(rides).length ? row('Rijtijd onbekend') : '';
  return known.map(([home, r]) => row(`<span>${r.min} min · ${r.km} km <span class="muted">vanaf ${esc(home)}</span></span>`)).join('');
}

// The card as four blocks (photo, flags, text, actions), so a changed price does not reload the photo.
function parts(l) {
  const d = l.damage, bid = isBid(l), url = httpsUrl(l.url);
  const flags = [contacted(l.id) && `${icon('check', 'i--sm')}Gecontacteerd`, l.deal && 'Goede deal', l.bidChance && 'Biedkans', Date.now() - Date.parse(l.firstSeen) < 864e5 && 'Nieuw'].filter(Boolean);
  const amount = bid ? maxLabel(l) : eurSigned(l.profit);
  const tone = bid || !l.profit ? '' : l.profit > 0 ? 'profit' : 'bad';
  const tags = risks(l).map(r => `<span class="tag ${r.tone}">${icon(r.icon, 'i--sm')}${r.label}</span>`).join('')
    + (d.broken ? l.repairParts.map(p => `<span class="tag num">${PART[p.part]} ${eur(p.cost)}</span>`).join('') : `<span class="tag">${icon('check', 'i--sm')}Werkt</span>`);
  return [
    `${icon('phone')}${photoImg(l.image, 85, 'loading="lazy"')}`,
    flags.map(f => `<span>${f}</span>`).join(''),
    `<p class="deal-profit"><span>${bid ? 'Bied max' : 'Winst'}</span><b class="num ${tone} ${/\d/.test(amount) ? '' : 'is-text'}">${amount}</b></p>
     <h3 class="deal-name"><a class="deal-open" href="${esc(url || `#/deals?ad=${encodeURIComponent(l.id)}`)}" target="_blank" rel="noopener" aria-haspopup="dialog">${esc(modelName(l))} <span class="muted">${storage(l)}</span></a></h3>
     ${l.model ? '' : `<p class="deal-title muted">${esc(l.title)}</p>`}
     <p class="deal-price num"><span><span class="sr">Vraagprijs: </span>${askingPrice(l)}</span>${icon('arrow-right', 'i--sm')}<span class="muted"><span class="sr">Verkoop: </span>${l.sellPrice == null ? 'verkoop onbekend' : eur(l.sellPrice)}</span></p>
     <div class="deal-tags">${tags}</div>
     <div class="deal-meta num">${rideRows(l)}
       <span class="muted">${icon('pin', 'i--sm')}<span>${esc(l.city || 'Plaats onbekend')} · ${dayLabel(l.posted)}</span></span></div>`,
    (url ? `<a class="btn btn--icon" href="${esc(url)}" target="_blank" rel="noopener" aria-label="Open advertentie" data-tip="Open advertentie">${icon('external')}</a>` : '')
    + (l.lat && l.lon ? `<a class="btn btn--icon" href="${mapHref(l.id)}" aria-label="Toon op kaart" data-tip="Toon op kaart">${icon('map')}</a>` : ''),
  ];
}

// Only blocks whose HTML really changed are touched. Returns the card's element.
function sync(l) {
  let card = cards.get(l.id);
  if (!card) {
    card = { el: node(`<article class="card deal-card" data-id="${esc(l.id)}"><div class="deal-media"></div><div class="deal-flags"></div><div class="deal-body"></div><div class="deal-actions"></div></article>`), parts: [] };
    cards.set(l.id, card);
  }
  card.el.classList.toggle('is-deal', l.deal);
  const next = parts(l);
  next.forEach((html, i) => {
    if (html === card.parts[i]) return;
    const host = card.el.children[i], focused = host.contains(document.activeElement);
    host.innerHTML = html;
    if (focused) host.querySelector('a')?.focus({ preventScroll: true });
  });
  card.parts = next;
  return card.el;
}

function renderGrid() {
  const key = JSON.stringify(state), filtered = key !== filterKey;
  if (filtered) { filterKey = key; shown = PAGE; }
  const list = selectors.filtered(), page = list.slice(0, shown);
  const wanted = new Set(page.map(l => l.id));
  const animate = grid.offsetParent !== null && !document.hidden && !reduced();
  const focus = grid.contains(document.activeElement) ? document.activeElement : null;
  if (!cards.size) grid.replaceChildren(); // skeletons

  // Where the cards on screen are now, running animations included.
  const before = new Map();
  if (animate) {
    const o = grid.getBoundingClientRect();
    for (const [id, { el }] of cards) {
      const r = el.getBoundingClientRect();
      if (r.bottom > 0 && r.top < innerHeight) before.set(id, { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height });
    }
  }
  for (const [id, { el }] of cards) {
    if (wanted.has(id)) continue;
    cards.delete(id);
    if (before.has(id)) fadeOut(el, before.get(id)); else el.remove();
  }

  // Move only what is out of place: moving a node costs it the focus.
  const fresh = new Set(page.filter(l => !cards.has(l.id)).map(l => l.id));
  let at = grid.firstElementChild;
  for (const l of page) {
    const el = sync(l);
    if (el === at) at = at.nextElementSibling; else grid.insertBefore(el, at);
  }
  if (focus?.isConnected && focus !== document.activeElement && !focus.closest('[inert]')) focus.focus({ preventScroll: true });

  const empty = $('empty'), clearing = list.length > 0 && empty.contains(document.activeElement); // its button is about to go
  empty.hidden = list.length > 0;
  if (!list.length) { const html = noResults(); if (html !== emptyHtml) empty.innerHTML = emptyHtml = html; }
  if (clearing) grid.querySelector('.deal-open').focus({ preventScroll: true });
  $('more').hidden = list.length <= shown;
  setText($('more'), `Meer tonen (${plural(list.length - shown, 'advertentie', 'advertenties')} over)`);
  if (!animate) return;

  const top = grid.getBoundingClientRect().top;
  const entering = [], moving = [];
  for (const { id } of page) { // measure everything first, then animate
    const { el } = cards.get(id), x = el.offsetLeft, y = el.offsetTop, was = before.get(id);
    if (top + y > innerHeight || top + y + el.offsetHeight < 0) continue;
    if (was) { if (Math.abs(was.x - x) + Math.abs(was.y - y) > 4) moving.push([el, was.x - x, was.y - y]); }
    else if (fresh.has(id) || filtered) entering.push(el);
  }
  for (const [el, dx, dy] of moving) {
    settle(el);
    spring(el, { transform: [`translate(${dx}px, ${dy}px)`, 'translate(0px, 0px)'] }, { clear: true });
  }
  stagger(entering);
}

// Ends a running animation without leaving its half-way styles behind.
function settle(el) {
  stop(el);
  el.style.transform = el.style.opacity = '';
}
function fadeOut(el, { x, y, w, h }) {
  settle(el);
  el.inert = true;
  Object.assign(el.style, { position: 'absolute', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  grid.append(el);
  spring(el, { opacity: [1, 0] }, { type: undefined, duration: 0.15 }).then(() => el.remove());
}
