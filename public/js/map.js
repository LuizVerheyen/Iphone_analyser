// Map view: ads as WebGL circles, a list of what is in view, a hover preview and controls.
// The list never depends on the map: without WebGL, tiles or the library it shows every result.
import { data, state, selectors, setFilter, isLive } from './state.js';
import { esc, photoImg, eur, eurSigned, num, pct, plural, dayLabel, PART, modelName, storage, askingPrice, margin, bestRide } from './format.js';
import { icon, node, skeleton, createSheet, emptyState, errorState, photoFallback, setText, stylesheet, wide } from './ui.js';
import { appear, reduced, spring } from './anim.js';
import { theme } from './theme.js';
import { noResults, activeFilters } from './filters.js';
import { openDetail, isBid, maxLabel, risks, contactedTag } from './detail.js';
import { contacted } from './inbox.js';
import { TILES, MAX_ZOOM, feature, isRisk, maxProfit, radiusOf, mapStyle, themePaint, riskImage } from './map-style.js';

const PAGE = 60;
const PULSE_EVERY = 4000, PULSE_MS = 1300;
const BELGIUM = [[2.55, 49.5], [6.4, 51.5]];
const hover = matchMedia('(hover: hover)'), coarse = matchMedia('(pointer: coarse)');
const located = l => Boolean(l?.lat && l.lon); // 2dehands sends 0,0 when it does not know the place

let root, stage, panel, rows, sheet, lib;
let map = null, ready = false, visible = false, placed = false; // placed: the camera had its first position
let list = [], shown = PAGE, keepList = false;                  // keepList: the camera moves for a selection, not to look around
let ads = collection([]), adsKey = '[]', onMap = ads, focusKey = '[]';
let selected = null, hovered = null, target = null;             // ids; target = { id, zoom } still to move to
let stack = null;                                               // open list of ads on one spot: { box, rows, title, popup }
let beat, leaving;
const parts = {}, $ = name => parts[name];                      // every [data-el]; the list can live outside root, in a sheet
function collection(features) { return { type: 'FeatureCollection', features }; }

export function mount(el) {
  root = el;
  const control = (name, label, i) => `<button type="button" class="btn btn--ghost btn--icon" data-el="${name}" aria-label="${label}" data-tip="${label}">${icon(i)}</button>`;
  root.innerHTML = `<div class="map-view">
    <div class="map-stage">
      <div class="map-canvas" data-el="canvas"></div>
      <div class="map-fail" data-el="fail" hidden></div>
      <div class="map-controls" data-el="controls" hidden>
        <div class="glass">${control('in', 'Inzoomen', 'plus')}${control('out', 'Uitzoomen', 'minus')}</div>
        <div class="glass">${control('fit', 'Toon alle resultaten', 'reset')}${control('full', 'Volledig scherm', 'expand')}${control('legendToggle', 'Legende', 'layers')}</div>
      </div>
      <section class="map-legend glass" id="mapLegend" aria-label="Legende" data-el="legend" hidden></section>
      <div class="map-notes" role="status">
        <p class="map-note glass" data-el="hiddenNote" hidden><span></span><button type="button" class="btn">Filters wissen</button></p>
        <p class="map-note glass" data-el="tilesNote" hidden><span>De achtergrondkaart laadt niet. De advertenties staan wel juist.</span><button type="button" class="btn">Opnieuw</button></p>
        <p class="map-note map-note--empty glass" data-el="emptyNote" hidden><span>Geen advertenties gevonden.</span><button type="button" class="btn"></button></p>
      </div>
      <button type="button" class="btn map-open-list" data-el="openList" aria-haspopup="dialog">${icon('list', 'i--sm')}Lijst<span class="badge" data-el="badge">0</span></button>
      <div class="map-preview glass" data-el="preview" aria-hidden="true" hidden></div>
    </div>
    <section class="map-list" data-el="panel" aria-labelledby="mapListTitle">
      <header><h2 id="mapListTitle">In beeld</h2><span class="muted num" data-el="count"></span></header>
      <div class="map-scroll" data-el="scroll">
        <div data-el="empty" hidden></div>
        <ul class="map-rows" data-el="rows">${`<li>${skeleton('map-row-sk')}</li>`.repeat(6)}</ul>
        <button type="button" class="btn map-more" data-el="more" hidden></button>
      </div>
    </section>
  </div>`;
  for (const part of root.querySelectorAll('[data-el]')) parts[part.dataset.el] = part;
  stage = root.querySelector('.map-stage');
  panel = $('panel');
  rows = $('rows');

  bindRows(rows);
  photoFallback($('preview'));
  $('more').onclick = () => { shown += PAGE; renderList(); };
  panel.addEventListener('click', e => { if (e.target.closest('[data-fit]')) fitAll(); });
  $('in').onclick = () => map.zoomIn();
  $('out').onclick = () => map.zoomOut();
  $('fit').onclick = () => fitAll();
  $('full').onclick = () => setFull(!full);
  $('legendToggle').onclick = () => showLegend($('legend').hidden);
  $('legendToggle').setAttribute('aria-controls', 'mapLegend');
  showLegend(false);
  $('hiddenNote').querySelector('button').onclick = () => {
    const l = selectors.byId(selected);
    const view = l && !selectors.inTab([l], state.view).length ? { view: 'all' } : {};
    setFilter({ ...view, newToday: false, model: '', period: '', maxMin: '', q: '', minProfit: '', maxPrice: '', day: null });
  };
  $('tilesNote').querySelector('button').onclick = () => { $('tilesNote').hidden = true; map.getSource('base').setUrl(TILES); };
  $('openList').onclick = e => openSheet('In beeld', panel, e.currentTarget);
  wide.addEventListener('change', placeList);
  placeList();

  document.addEventListener('detail:open', e => { if (visible) select(String(e.detail.id)); });
  document.addEventListener('detail:close', () => {
    const l = selectors.byId(selected);
    // On a small screen the sheet covered the offer to clear the filters: keep the ad and the note, a tap on the map ends it.
    if (!visible) return;
    if (wide.matches || !l || !isLive(l) || list.includes(l)) return select(address('toon'), { move: false });
    target = { id: selected, zoom: 0, covered: false };
    aim();
  });
  document.addEventListener('inbox', () => { // contacted: only the rows and the preview, the markers do not show it
    for (const row of [rows, stack?.rows].flatMap(ul => [...ul?.querySelectorAll('.map-row') ?? []])) {
      const l = selectors.byId(row.dataset.id);
      if (l) fillRow(row, l);
    }
    if (!$('preview').hidden) showPreview(hovered);
  });
  document.addEventListener('themechange', () => { if (ready) themePaint(map, theme()); });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) setFull(false); });
  document.addEventListener('keydown', e => { // the browser handles Esc in real full screen; an open panel goes first
    if (e.key !== 'Escape' || e.defaultPrevented || !visible || document.querySelector('dialog[open]')) return;
    if (stack) closeStack(true); else if (!$('legend').hidden) showLegend(false); else setFull(false);
  });
  start();
}

export function update() {
  list = selectors.filtered();
  // Sorted by id: another sort order is no reason to cluster again. Same ads, same key, no setData.
  const max = maxProfit(selectors.live());
  const features = list.filter(located).map(l => feature(l, data.config, max)).sort((a, b) => a.properties.id < b.properties.id ? -1 : 1);
  const key = JSON.stringify(features);
  if (key !== adsKey) { adsKey = key; ads = collection(features); }
  draw();
  renderList();
  if (stack) renderStack();
  renderLegend(max);
  renderNotes();
  aim();
}

export function show() {
  visible = true;
  map?.resize();
  const ad = address('ad');
  select(ad ?? address('toon'), { zoom: 11, covered: ad !== null });
  draw();
  aim();
  clearInterval(beat);
  beat = setInterval(pulse, PULSE_EVERY);
}

export function hide() {
  visible = false;
  clearInterval(beat);
  clearTimeout(leaving);
  map?.stop();
  setHover(null);
  closeStack();
  sheet?.el.close();
  setFull(false);
}

// The address says which ad belongs on the map: ?ad= has its panel open, ?toon= is only shown.
const address = name => new URLSearchParams(location.hash.split('?')[1]).get(name);

/* ---------- Map ---------- */

async function start() {
  try {
    [lib] = await Promise.all([import('/vendor/maplibre/maplibre-gl.mjs'), stylesheet('/vendor/maplibre/maplibre-gl.css')]);
    createMap();
  } catch (e) {
    console.error(e);
    map = null;
    const noGl = lib && !document.createElement('canvas').getContext('webgl2');
    $('fail').innerHTML = errorState({
      title: noGl ? 'Je browser kan de kaart niet tekenen' : 'De kaart laadt niet',
      text: `${noGl ? 'WebGL staat uit of wordt niet ondersteund.' : 'Herlaad de pagina om het opnieuw te proberen.'} De lijst met advertenties werkt gewoon.`,
      button: { label: 'Pagina herladen', attr: 'data-reload' },
    });
    $('fail').hidden = false;
    root.firstElementChild.classList.add('is-failed');
    if (data) renderList();
  }
}

function createMap() {
  map = new lib.Map({
    container: $('canvas'), style: mapStyle(theme(), ads, collection([])), bounds: BELGIUM,
    minZoom: 5, maxZoom: MAX_ZOOM, maxPitch: 0, dragRotate: false, pitchWithRotate: false, touchPitch: false, renderWorldCopies: false,
    attributionControl: { compact: false },
    locale: { 'Map.Title': 'Kaart met advertenties. Alle advertenties staan ook in de lijst.', 'Popup.Close': 'Lijst sluiten' },
  });
  onMap = ads;
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  $('controls').hidden = false;
  // Also after a lost WebGL context: MapLibre then builds the style again from its own copy.
  map.on('style.load', () => {
    if (!map.hasImage('risk')) map.addImage('risk', riskImage(), { pixelRatio: 2 });
    ready = true;
    draw();
    aim();
    if (data) renderList();
  });
  map.on('webglcontextlost', () => { ready = false; });
  map.on('error', e => { if (e.sourceId === 'base') $('tilesNote').hidden = false; else console.error(e.error); });
  map.on('sourcedata', e => { if (e.sourceId === 'base' && e.tile) $('tilesNote').hidden = true; });
  map.on('movestart', () => { clearTimeout(leaving); setHover(null); });
  map.on('moveend', () => {
    if (!ready || !data || !visible) return;
    if (!keepList) { shown = PAGE; $('scroll').scrollTop = 0; }
    keepList = false;
    renderList();
  });
  map.on('mousemove', e => {
    if (!hover.matches || map.isMoving() || e.originalEvent.buttons) return;
    const hit = at(e.point);
    map.getCanvas().style.cursor = hit ? 'pointer' : '';
    clearTimeout(leaving);
    if (hit?.properties.id) setHover(hit.properties.id, true);
    else if (hovered) leaving = setTimeout(setHover, 80, null);
  });
  map.on('mouseout', () => { clearTimeout(leaving); leaving = setTimeout(setHover, 80, null); });
  map.on('click', e => {
    const hit = at(e.point);
    closeStack();
    if (hit?.properties.id) openDetail(hit.properties.id, { from: map.getCanvas() });
    else if (hit) openCluster(hit.properties);
    else if (address('ad') === null) select(null);
  });
}

// What is under the pointer: the nearest ad, else a cluster. A small ring is easier to hit with some room around it.
function at({ x, y }) {
  if (!ready) return null;
  const pad = coarse.matches ? 12 : 3;
  const found = map.queryRenderedFeatures([[x - pad, y - pad], [x + pad, y + pad]], { layers: ['focus-dot', 'focus-risk', 'ads-dot', 'ads-risk', 'cluster'] });
  const away = f => { const p = map.project(f.geometry.coordinates); return (p.x - x) ** 2 + (p.y - y) ** 2; };
  return found.sort((a, b) => ('id' in b.properties) - ('id' in a.properties) || away(a) - away(b))[0] ?? null;
}

// Brings the sources up to date. Does nothing when the same data is already there.
function draw() {
  if (!ready) return;
  if (onMap !== ads) { onMap = ads; map.getSource('ads').setData(ads); }
  const max = data ? maxProfit(selectors.live()) : 0;
  const features = [...new Set([selected, hovered])].map(id => id && selectors.byId(id)).filter(located)
    .map(l => { const f = feature(l, data.config, max); f.properties.selected = l.id === selected; return f; });
  const key = JSON.stringify(features);
  if (key !== focusKey) { focusKey = key; map.getSource('focus').setData(collection(features)); }
}

/* ---------- Camera ---------- */

function fitAll(duration = 600) {
  if (!map) return;
  let box = new lib.LngLatBounds();
  for (const f of ads.features) box.extend(f.geometry.coordinates);
  if (box.isEmpty()) box = BELGIUM;
  // Room for the controls: beside them, or on a small screen below them when that shows the ads larger.
  const { clientHeight: h } = $('canvas'), { offsetWidth, offsetHeight } = $('controls'), side = wide.matches ? 64 : 32;
  const beside = { left: offsetWidth + 50, right: side, top: Math.min(64, h / 8), bottom: wide.matches ? 64 : 96 };
  const below = { ...beside, left: side, top: offsetHeight + 40 };
  const zoom = padding => map.cameraForBounds(box, { padding, maxZoom: 12 })?.zoom ?? 0;
  const under = !wide.matches && h - below.top - below.bottom > 60 && zoom(below) > zoom(beside);
  map.fitBounds(box, { padding: under ? below : beside, maxZoom: 12, duration });
}

// Moves to the selected ad once map, data and size are all there. Later updates never move the camera.
function aim() {
  if (!ready || !data || !visible) return;
  const l = target && selectors.byId(target.id), first = !placed;
  if (first) { placed = true; if (!located(l)) fitAll(0); }
  if (located(l)) {
    keepList = !first;
    map.easeTo({ center: [l.lon, l.lat], zoom: Math.max(map.getZoom(), target.zoom), offset: target.covered ? besidePanel() : [0, 0], duration: first ? 0 : 500 });
  }
  target = null;
}
// The detail panel covers the right side of a wide screen and the lower half of a small one (see .sheet in base.css).
function besidePanel() {
  const r = stage.getBoundingClientRect();
  return wide.matches ? [-Math.max(0, r.right - (innerWidth - 440)) / 2, 0] : [0, -Math.max(0, r.bottom - innerHeight * .45) / 2];
}

/* ---------- Selection and hover ---------- */

function select(id, { move = true, zoom = 0, covered = true } = {}) {
  if (id === selected) return;
  selected = id;
  if (move && id) target = { id, zoom, covered };
  markRows();
  draw();
  if (!data) return;
  renderNotes();
  aim();
}

function setHover(id, preview = false) {
  if (id !== hovered) {
    hovered = id;
    draw();
    markRows();
    if (preview) reveal(rows.querySelector(`[data-id="${CSS.escape(id)}"]`));
  }
  if (preview) showPreview(id); else $('preview').hidden = true;
}

function markRows() {
  for (const el of document.querySelectorAll('.map-row')) {
    el.classList.toggle('is-hot', el.dataset.id === hovered);
    if (el.dataset.id === selected) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
  }
}
// Scrolls inside the list only, never the page.
function reveal(row) {
  const box = $('scroll');
  if (!row) return;
  const r = row.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (r.top < b.top) box.scrollTop -= b.top - r.top; else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
}

function condition(l) {
  if (!l.damage.broken && !l.damage.parts.length) return 'Werkt';
  const parts = l.damage.parts.map(p => PART[p]).join(', ');
  return l.damage.broken ? `Kapot${parts && `: ${parts.toLowerCase()}`}` : `Werkt, ${parts.toLowerCase()} zwak`;
}
const winTone = l => isRisk(l) || !l.profit ? '' : l.profit > 0 ? 'profit' : 'bad';
const photo = (l, size) => `${icon('phone')}${photoImg(l.image, size, 'loading="lazy"')}`;
const place = l => { const ride = bestRide(l); return `${ride ? `${ride.min} min · ${ride.km} km · ` : ''}${esc(l.city || 'Plaats onbekend')}`; };

let previewHtml = '';
function showPreview(id) {
  const card = $('preview'), l = selectors.byId(id);
  if (!l) return;
  const bid = isBid(l), m = margin(l);
  const html = `<div class="map-photo">${photo(l, 83)}</div><div>
    <p class="map-preview-win"><b class="num ${winTone(l)}">${bid ? 'Bod' : l.profit == null ? 'Winst onbekend' : eurSigned(l.profit)}</b>${bid ? `<span class="muted num">bied max ${maxLabel(l)}</span>` : m == null ? '' : `<span class="muted num">winst · marge ${pct(m)}</span>`}</p>
    <h3>${esc(modelName(l))} <span class="muted">${storage(l)}</span></h3>
    <p class="num">${askingPrice(l)} ${icon('arrow-right', 'i--sm')} ${l.sellPrice == null ? 'verkoop onbekend' : `verkoop ${eur(l.sellPrice)}`}</p>
    <p>${condition(l)}</p>${contacted(l.id) ? `<p>${contactedTag}</p>` : ''}
    ${risks(l).map(r => `<p class="map-risk ${r.tone}">${icon(r.icon, 'i--sm')}${r.label}</p>`).join('')}
    <p class="muted num">${place(l)}<br>${dayLabel(l.posted)}</p></div>`;
  if (html !== previewHtml) card.innerHTML = previewHtml = html;
  if (card.hidden) { card.hidden = false; spring(card, { opacity: [0, 1] }, { clear: true }); } // its transform is its place
  // Beside the marker, on the side with room, and always completely inside the map.
  const p = map.project([l.lon, l.lat]), gap = 34, { clientWidth: W, clientHeight: H } = stage, w = card.offsetWidth, h = card.offsetHeight;
  const x = p.x + gap + w <= W - 8 ? p.x + gap : p.x - gap - w >= 64 ? p.x - gap - w : Math.max(8, W - w - 8);
  card.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.max(8, Math.min(p.y - h / 2, H - h - 8)))}px)`;
}

/* ---------- List ---------- */

const rowHtml = l => {
  const bid = isBid(l), risk = risks(l).filter(r => r.icon !== 'info');
  return `<span class="map-photo">${photo(l)}</span>
    <span class="map-row-text"><b>${esc(modelName(l))} <span class="muted">${storage(l)}</span></b><span class="num">${askingPrice(l)}</span><span class="muted num">${place(l)}</span>
      ${risk.map(r => `<span class="map-risk ${r.tone}">${icon(r.icon, 'i--sm')}${r.label}</span>`).join('')}</span>
    <span class="map-row-win num">${bid ? `<span class="muted">bied max</span><b>${maxLabel(l)}</b>` : l.profit == null ? '<span class="muted">winst onbekend</span>' : `<span class="muted">winst</span><b class="${winTone(l)}">${eurSigned(l.profit)}</b>`}</span>${contacted(l.id) ? contactedTag : ''}`;
};
const drawn = new WeakMap(); // row -> its HTML, so only changed rows are touched
function fillRow(row, l) {
  const html = rowHtml(l);
  if (drawn.get(row) !== html) { drawn.set(row, html); row.innerHTML = html; }
}

function fillRows(ul, items) {
  const focus = ul.contains(document.activeElement) ? document.activeElement : null;
  const keep = new Set(items.map(l => l.id)), old = new Map();
  for (const li of [...ul.children]) { // skeletons have no id and go too
    const { id } = li.firstElementChild.dataset;
    if (keep.has(id)) old.set(id, li); else li.remove();
  }
  let next = ul.firstElementChild;
  for (const l of items) {
    const li = old.get(l.id) ?? node(`<li><button type="button" class="map-row" data-id="${esc(l.id)}"></button></li>`);
    fillRow(li.firstElementChild, l);
    if (li === next) next = next.nextElementSibling; else ul.insertBefore(li, next); // moving a row costs it the focus
  }
  if (focus?.isConnected && focus !== document.activeElement) focus.focus({ preventScroll: true });
  markRows();
}
function bindRows(ul, highlight = true) {
  const row = e => e.target.closest?.('.map-row');
  ul.addEventListener('click', e => { if (row(e)) openDetail(row(e).dataset.id, { from: row(e) }); });
  photoFallback(ul);
  if (!highlight) return;
  for (const on of ['pointerover', 'focusin']) ul.addEventListener(on, e => { if (row(e) && e.pointerType !== 'touch') setHover(row(e).dataset.id); });
  for (const off of ['pointerleave', 'focusout']) ul.addEventListener(off, () => setHover(null));
}

function renderList() {
  let items = list;
  if (ready && placed) {
    const box = map.getBounds(), inside = list.filter(l => located(l) && box.contains([l.lon, l.lat])), lost = list.filter(l => !located(l));
    items = inside.length + lost.length === list.length ? [...inside, ...lost] : inside; // ads without a place: at the end of the full list
  }
  fillRows(rows, items.slice(0, shown));
  const all = items.length === list.length;
  setText($('count'), all ? num(list.length) : `${num(items.length)} van ${num(list.length)}`);
  setText($('badge'), num(items.length));
  $('more').hidden = items.length <= shown;
  setText($('more'), `Meer tonen (${plural(items.length - shown, 'advertentie', 'advertenties')} over)`);
  const html = items.length ? '' : list.length ? emptyState({ icon: 'map', title: 'Niets in dit gebied', text: 'Zoom uit of verschuif de kaart.', button: { label: 'Toon alle resultaten', attr: 'data-fit' } }) : noResults();
  if ($('empty').innerHTML !== html) $('empty').innerHTML = html;
  $('empty').hidden = !html;
}

// Below 1024px the same list lives in a bottom sheet.
function placeList() {
  if (wide.matches) { sheet?.el.close(); root.firstElementChild.append(panel); }
  else if (panel.parentElement === root.firstElementChild) panel.remove();
}
function openSheet(title, content, from) {
  sheet ??= createSheet({ half: true, onClose: () => { if (stack && !stack.popup) stack = null; } });
  sheet.setTitle(title);
  sheet.body.replaceChildren(content);
  sheet.open(from);
}

/* ---------- Clusters ---------- */

function openCluster({ w, s, e, n }) {
  if ((w === e && s === n) || map.getZoom() > MAX_ZOOM - .01) return openStack({ w, s, e, n });
  const { clientWidth: W, clientHeight: H } = $('canvas');
  map.fitBounds([[w, s], [e, n]], { padding: Math.min(96, W / 5, H / 5), maxZoom: MAX_ZOOM, duration: 600 });
}
// Zooming cannot split ads on one spot, so they open as a list.
function openStack(box) {
  stack = { box, rows: node('<ul class="map-rows"></ul>'), title: node('<h3></h3>'), popup: null };
  bindRows(stack.rows, false); // all on the same spot: nothing to point out
  renderStack();
  if (!wide.matches) return openSheet(stack.title.textContent, stack.rows, map.getCanvas());
  const content = document.createElement('div');
  content.append(stack.title, stack.rows);
  stack.popup = new lib.Popup({ className: 'map-stack', maxWidth: 'none', offset: 28, closeOnClick: false })
    .setLngLat([(box.w + box.e) / 2, (box.s + box.n) / 2]).setDOMContent(content).addTo(map);
  stack.popup.on('close', () => { stack = null; });
  // MapLibre only looks for room above the marker, so in a low window the list can stick out below.
  const a = stack.popup.getElement().getBoundingClientRect(), b = stage.getBoundingClientRect();
  const over = (from, to) => Math.max(0, a[to] + 8 - b[to]) - Math.max(0, b[from] + 8 - a[from]);
  const by = [over('left', 'right'), over('top', 'bottom')];
  if (by[0] || by[1]) { keepList = true; map.panBy(by, { duration: 300 }); }
}
const stackItems = () => list.filter(l => l.lon >= stack.box.w && l.lon <= stack.box.e && l.lat >= stack.box.s && l.lat <= stack.box.n);
function renderStack() {
  const items = stackItems(), cities = new Set(items.map(l => l.city));
  if (!items.length) return closeStack();
  fillRows(stack.rows, items);
  setText(stack.title, `${plural(items.length, 'advertentie', 'advertenties')}${cities.size === 1 && items[0].city ? ` in ${items[0].city}` : ''}`);
  if (!stack.popup) sheet?.setTitle(stack.title.textContent);
}
function closeStack(refocus = false) {
  if (!stack) return;
  if (stack.popup) stack.popup.remove(); else sheet.close();
  stack = null;
  if (refocus) map.getCanvas().focus();
}

/* ---------- Pulse ---------- */

// One short beat every few seconds. In between the map does not repaint at all.
function pulse() {
  if (!ready || document.hidden || reduced() || map.isMoving()) return;
  if (!map.queryRenderedFeatures({ layers: ['ads-dot'], filter: ['get', 'deal'] }).length) return;
  const paint = (duration, radius, opacity) => {
    for (const [key, value] of [['circle-radius', radius], ['circle-stroke-opacity', opacity]]) {
      map.setPaintProperty('pulse', `${key}-transition`, { duration, delay: 0 });
      map.setPaintProperty('pulse', key, value);
    }
  };
  paint(0, 14, .7);
  map.once('render', () => paint(PULSE_MS, 40, 0));
}

/* ---------- Notes, legend, full screen ---------- */

function renderNotes() {
  const l = selected && selectors.byId(selected), out = Boolean(l) && !list.includes(l), live = out && isLive(l);
  const text = !l ? '' : !located(l) ? 'Van deze advertentie is de plaats niet bekend.'
    : !out ? '' : live ? 'Deze advertentie valt buiten je filters.' : 'Deze advertentie is niet meer gezien op 2dehands. Daarom staat ze niet bij de resultaten.';
  const note = $('hiddenNote');
  setText(note.firstElementChild, text);
  note.lastElementChild.hidden = !live;
  note.hidden = !text;
  const clear = $('emptyNote').lastElementChild, filtered = activeFilters().some(f => !f.off);
  clear.dataset.clear = filtered ? 'all' : 'tab';
  setText(clear, filtered ? 'Filters wissen' : 'Toon alle advertenties');
  clear.hidden = !filtered && state.view === 'all';
  $('emptyNote').hidden = list.length > 0;
}

let legendHtml = '';
function renderLegend(max) {
  const { minProfit, alertMinProfit } = data.config;
  const dot = (cls, size = 12) => `<i class="map-dot ${cls}" style="width:${size}px;height:${size}px"></i>`;
  const line = (mark, text) => `<li><span>${mark}</span>${text}</li>`;
  const html = `<h3>Kleur: winst</h3><ul>
      ${line(dot('is-top'), `vanaf ${eur(alertMinProfit)}`)}${minProfit < alertMinProfit ? line(dot('is-good'), `${eur(minProfit)} tot ${eur(alertMinProfit)}`) : ''}${minProfit ? line(dot('is-low'), `minder dan ${eur(minProfit)}`) : ''}
      ${line(dot('is-zero'), eur(0))}${line(dot('is-loss'), 'verlies')}</ul>
    <h3>Grootte: hoeveel winst</h3>
    <div class="map-sizes num">${[...new Set([0, minProfit, max])].map((p, i, all) => `<span>${dot('is-size', Math.round(2 * radiusOf(p, max)))}${i && i === all.length - 1 ? 'vanaf ' : ''}${eur(p)}</span>`).join('')}</div>
    <h3>Vorm</h3><ul>
      ${line(dot('is-glow'), 'goede deal: gloed en puls')}${line(dot('is-unknown', 11), 'open ring: bod of winst onbekend')}
      ${line(dot('is-risk', 18), 'gestreept: risico, kijk eerst na')}${line('<i class="map-dot is-cluster num">8</i>', 'aantal advertenties, rand = beste deal')}</ul>`;
  if (html !== legendHtml) $('legend').innerHTML = legendHtml = html;
}
function showLegend(on) {
  $('legend').hidden = !on;
  if (on) appear($('legend'));
  $('legendToggle').setAttribute('aria-expanded', on);
}

// The whole page goes full screen, so the detail panel comes along. The class alone does the job where the API is missing (iPhone).
let full = false;
function setFull(on) {
  if (on === full) return;
  full = on;
  document.documentElement.classList.toggle('map-full', on);
  const label = on ? 'Volledig scherm sluiten' : 'Volledig scherm', button = $('full');
  button.innerHTML = icon(on ? 'collapse' : 'expand');
  button.setAttribute('aria-label', label);
  button.dataset.tip = label;
  if (on) document.documentElement.requestFullscreen?.().catch(() => {}); // refused: the class already fills the window
  else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
