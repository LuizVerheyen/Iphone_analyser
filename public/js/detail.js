// Detail panel of one ad. Works from every view: openDetail(id, { from }) and closeDetail().
import { data, isLive, selectors, subscribe } from './state.js';
import { api, me } from './session.js';
import { esc, httpsUrl, photoImg, eur, eurSigned, pct, plural, isBid, isoDay, dayLabel, ago, PART, modelName, storage, askingPrice, margin } from './format.js';
import { createSheet, emptyState, icon, mapHref, photoFallback, setText, skeleton, toast, wide } from './ui.js';
import { chatAbout, contacted, openPanel } from './inbox.js';

// Shared with the card.
export { isBid };
// 0 = the minimum profit does not fit at any price, null = could not be calculated.
export const maxLabel = l => l.goodBuy === 0 ? 'geen ruimte' : eur(l.goodBuy);
export const risks = ({ damage: d, suspicious }) => [
  d.locked && { label: 'iCloud-lock', icon: 'lock', tone: 'bad', text: 'Het toestel hangt vast aan een iCloud-account. Alleen de eigenaar kan dat opheffen, dus we rekenen geen winst.' },
  d.faceId && { label: 'Face ID-probleem', icon: 'alert', tone: 'warn', text: 'De advertentie meldt een probleem met Face ID. Herstel daarvan zit niet in de reparatiekosten.' },
  suspicious && { label: 'Verdacht goedkoop', icon: 'alert', tone: 'warn', text: 'Werkend toestel onder de helft van de verkoopwaarde: oplichting, namaak of lokbod?' },
  d.guessed && { label: 'Defect gegokt', icon: 'info', tone: 'warn', text: 'De advertentie zegt niet wat er kapot is, dus we rekenen met een scherm.' },
].filter(Boolean);

export const contactedTag = `<span class="tag">${icon('check', 'i--sm')}Gecontacteerd</span>`;

// Cents only when there are any, so the sum adds up on screen as well.
const exact = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', trailingZeroDisplay: 'stripIfInteger' });
const minus = n => `−\u00a0${exact.format(n)}`;

const SECTIONS = ['notice', 'ad', 'result', 'risks', 'sum', 'about', 'rides', 'history', 'seen', 'foot'];
let sheet, hosts, painted = {}, current = null, opener = null, firstOpener = null, historyKey = null;

export function openDetail(id, { from } = {}) {
  id = String(id);
  build();
  if (sheet.isOpen && current === id) return;
  const wasOpen = sheet.isOpen;
  current = id;
  opener = from ?? null;
  historyKey = null;
  render();
  sheet.body.scrollTop = 0;
  if (wasOpen) sheet.el.querySelector('.sheet-panel').focus({ preventScroll: true });
  else { firstOpener = from ?? document.activeElement; sheet.open(from); }
  document.dispatchEvent(new CustomEvent('detail:open', { detail: { id } }));
}
export function closeDetail() { if (sheet?.isOpen) sheet.close(); }

function build() {
  if (sheet) return;
  sheet = createSheet({ side: true, half: true, modal: false, onClose: () => document.dispatchEvent(new CustomEvent('detail:close', { detail: { id: current } })) });
  sheet.el.classList.add('detail');
  sheet.body.innerHTML = SECTIONS.slice(0, -1).map(s => `<section class="detail-${s}"></section>`).join('');
  hosts = Object.fromEntries([...sheet.body.children, sheet.foot].map((el, i) => [SECTIONS[i], el]));
  photoFallback(sheet.body);
  sheet.body.addEventListener('click', e => { if (e.target.closest('[data-history]')) { historyKey = null; render(); } });
  sheet.foot.addEventListener('click', e => {
    // On the map this link disappears, so the focus moves on before it does.
    if (e.target.closest('.detail-map')) sheet.el.querySelector('.sheet-panel').focus({ preventScroll: true });
    const from = e.target.closest('.detail-message');
    if (from) message(current, from);
  });
  // The sheet gives the focus back to what opened it first. Another ad may have been opened since, or that card is gone.
  sheet.el.addEventListener('close', () => {
    const now = document.activeElement;
    if (now !== document.body && !sheet.el.contains(now) && now !== firstOpener) return;
    const card = document.querySelector(`.deal-card[data-id="${CSS.escape(current)}"] .deal-open`);
    for (const el of [opener, card, document.getElementById('main')]) {
      el?.focus({ preventScroll: true });
      if (el && el === document.activeElement) return;
    }
  });
  subscribe(type => { if (type === 'data' && sheet.isOpen) render(); });
  document.addEventListener('inbox', () => { if (sheet.isOpen) render(); }); // there may be a chat about this ad now
  wide.addEventListener('change', () => { if (sheet.isOpen) render(); }); // photo size and map link
}

// One first message per ad: with a chat about it, the button opens that chat.
async function message(id, from) {
  const chat = chatAbout(id);
  if (chat) return openPanel(chat.id);
  try { await (await import('./compose.js')).openCompose(id, from); } catch (e) { console.error(e); toast('Je bericht laadt niet. Probeer het opnieuw.'); }
}

// Section by section, so an update keeps the scroll position, the focus and the photo.
function paint(name, html) {
  if (painted[name] === html) return;
  painted[name] = html;
  const host = hosts[name], focused = host.contains(document.activeElement);
  host.innerHTML = html;
  if (focused) (host.querySelector('a, button') ?? sheet.el.querySelector('.sheet-panel')).focus({ preventScroll: true });
}

function render() {
  const l = selectors.byId(current);
  sheet.setTitle(l ? `${modelName(l)} ${storage(l)}`.trim() : 'Advertentie');
  if (!l) {
    for (const s of SECTIONS) paint(s, '');
    historyKey = null;
    return paint('notice', data ? emptyState({ icon: 'info', title: 'Deze advertentie bestaat niet meer', text: 'Ze staat niet meer in de lijst. Waarschijnlijk is het toestel verkocht of is de advertentie verwijderd.' }) : skeleton('detail-sk', 4));
  }
  const url = httpsUrl(l.url);
  paint('notice', isLive(l) ? '' : `<p class="detail-note">${icon('info', 'i--sm')}Niet meer gezien bij de laatste ophaalronde. Mogelijk verkocht of verwijderd.</p>`);
  paint('ad', `<div class="detail-photo">${icon('phone')}${photoImg(l.image, wide.matches ? 86 : 83)}</div>
    <div class="detail-text"><h3>${esc(l.title)}</h3><p class="muted">${esc(l.city || 'Plaats onbekend')} · ${dayLabel(l.posted)}</p><p class="detail-contacted" hidden>${contactedTag}</p></div>`);
  hosts.ad.querySelector('.detail-contacted').hidden = !contacted(l.id); // apart: the photo stays
  paint('result', resultHtml(l));
  const found = risks(l);
  paint('risks', found.length ? `<h3>Let op</h3><ul>${found.map(r => `<li><span class="${r.tone}">${icon(r.icon)}</span><div><b class="${r.tone}">${r.label}</b><p>${r.text}</p></div></li>`).join('')}</ul>` : '');
  paint('sum', sumHtml(l));
  paint('about', l.description ? `<h3>Beschrijving</h3><p>${esc(l.description)}</p>` : '');
  paint('rides', !Object.keys(l.rides).length ? '' : `<h3>Rijtijd</h3><dl class="detail-rows num">${Object.entries(l.rides).map(([home, r]) => row(`Vanaf ${esc(home)}`, r ? `${r.min} min · ${r.km} km` : 'onbekend')).join('')}</dl>
    <p class="detail-hint">Een schatting op basis van de afstand in vogelvlucht.</p>`);
  const day = iso => dayLabel(isoDay(new Date(iso)));
  paint('seen', `<h3>Gezien</h3><dl class="detail-rows num">${row('Eerst gezien', day(l.firstSeen))}${row('Laatst gezien', ago(l.lastSeen))}</dl>`);
  const account = !!me?.user;
  paint('foot', (account ? `<button type="button" class="btn btn--primary detail-message">${icon('chat', 'i--sm')}<span></span></button>` : '')
    + (url ? `<a class="btn${account ? '' : ' btn--primary'}" href="${esc(url)}" target="_blank" rel="noopener">Open advertentie${icon('external', 'i--sm')}</a>` : '')
    + (l.lat && l.lon ? `<a class="btn detail-map" href="${mapHref(l.id)}">${icon('map', 'i--sm')}Toon op kaart</a>` : ''));
  if (account) setText(hosts.foot.querySelector('.detail-message span'), chatAbout(l.id) ? 'Open gesprek' : 'Stuur bericht'); // apart: the button stays, and with it the focus
  loadHistory(l);
}

// The answer in one line, under the title. Same values as the card.
function resultHtml(l) {
  if (isBid(l)) return `<p class="num"><b class="${l.goodBuy ? '' : 'muted'}">Bied max ${maxLabel(l)}</b></p>`;
  return `<p class="num"><b class="${l.profit == null ? 'muted' : !l.profit ? '' : l.profit > 0 ? 'profit' : 'bad'}">Winst ${eurSigned(l.profit)}</b>${l.profit == null ? '' : ` <span class="muted">· marge ${pct(margin(l))}</span>`}</p>`;
}

const row = (label, value, note = '', cls = '') => `<div class="${cls}"><dt>${label}${note && `<small>${note}</small>`}</dt><dd>${value}</dd></div>`;

// Why a number is missing. The order follows evaluate() in lib.js.
function missing(l) {
  if (l.sellPrice == null) return l.model ? 'Te weinig werkende toestellen van dit model om de verkoop te schatten.' : 'Het model staat niet herkenbaar in de titel.';
  if (l.repairCost == null) return 'De prijs van een onderdeel is niet bekend.';
  if (l.damage.locked) return 'Met een iCloud-lock rekenen we geen winst en geen maximum.';
  return '';
}

// The same steps as evaluate(): verkoop - reparatie - vraagprijs = winst, or for a bid: - minimumwinst = bied max.
function sumHtml(l) {
  const { sellFactor, minProfit } = data.config, bid = isBid(l), list = l.repairParts;
  const repair = l.repairCost == null ? 'onbekend' : list.length ? minus(l.repairCost) : l.damage.faceId ? 'niet meegerekend' : exact.format(0);
  const repairNote = list.map(p => `<span>${PART[p.part]}: ${p.cost == null ? 'onbekend' : exact.format(p.cost)}</span>`).join('')
    + (list.length ? 'Onderdelen incl. btw, samen afgerond.' : l.damage.broken ? '' : 'Geen defect gevonden in de advertentie.')
    + (l.damage.faceId ? ' Herstel van Face ID is niet meegerekend.' : '');
  const noMax = l.goodBuy === 0 ? 'Verkoop min reparatie is niet hoger dan je minimumwinst.' : l.goodBuy == null ? missing(l) || 'Bij dit risico geven we geen maximum.' : '';
  const steps = row('Verkoop', l.sellPrice == null ? 'onbekend' : exact.format(l.sellPrice), l.sellPrice == null ? '' : `Middelste vraagprijs van ${plural(l.sellBasis, 'werkend toestel', 'werkende toestellen')} van hetzelfde model × ${sellFactor.toLocaleString('nl-BE')}`)
    + row('Reparatie', repair, repairNote);
  if (bid) return `<h3>Berekening</h3><dl class="detail-rows num">${steps}${row('Minimumwinst', minus(minProfit))}
    ${row('Bied max', maxLabel(l), noMax, l.goodBuy ? 'is-total' : 'is-total is-text')}${row('Startprijs', askingPrice(l), l.bidChance ? 'Ligt nog onder je maximum.' : '')}</dl>
    <p class="detail-hint">De eindprijs van een bod is niet bekend, dus tonen we geen winst.</p>`;
  const noProfit = l.profit != null ? '' : missing(l) || 'Er is geen prijs om mee te rekenen.';
  const profit = l.profit == null ? 'onbekend' : (l.profit > 0 ? '+' : '') + exact.format(l.profit);
  return `<h3>Berekening</h3><dl class="detail-rows num">${steps}${row('Vraagprijs', l.price > 0 ? minus(l.price) : askingPrice(l))}
    ${row('Winst', `<b class="${!l.profit ? '' : l.profit > 0 ? 'profit' : 'bad'}">${profit}</b>`, noProfit, l.profit == null ? 'is-total is-text' : 'is-total')}
    ${l.profit == null ? '' : row('Marge', pct(margin(l)), 'Winst gedeeld door vraagprijs + reparatie')}
    ${row('Koop max', maxLabel(l), noMax || `Dan hou je ${eur(minProfit)} winst over`)}</dl>`;
}

// Price history: only this section shows the wait or the error. Fetched again when another ad opens or the price changes.
async function loadHistory(l) {
  const key = [l.id, l.price, l.priceType].join('|');
  if (key === historyKey) return;
  if (!historyKey?.startsWith(`${l.id}|`)) paint('history', `<h3>Prijsverloop</h3>${skeleton('detail-sk')}`);
  historyKey = key;
  let html;
  try {
    const res = await api(`/app/history?id=${encodeURIComponent(l.id)}`, { timeout: 15e3 });
    if (!res.ok) throw new Error(`/app/history: ${res.status}`);
    html = historyHtml(await res.json(), l);
  } catch {
    html = `<p class="detail-note">${icon('alert', 'i--sm')}Het prijsverloop laden lukt niet.</p><button type="button" class="btn" data-history>Opnieuw proberen</button>`;
  }
  if (key === historyKey) paint('history', `<h3>Prijsverloop</h3>${html}`); // another ad may have been opened meanwhile
}

function historyHtml(rows, l) {
  const day = r => dayLabel(isoDay(new Date(r.at)));
  if (!rows.length) return '<p class="muted">Nog geen prijzen bijgehouden.</p>';
  if (rows.length === 1) return `<p class="muted">Nog geen prijswijziging gezien. Bijgehouden sinds ${day(rows[0])}.</p>`;
  const list = `<ol class="detail-rows num">${rows.map(r => `<li><span class="muted">${day(r)}</span><span>${askingPrice(r)}</span></li>`).join('')}</ol>`;
  const prices = rows.map(r => r.price).filter(p => p > 0); // 0 = no price given: a gap in the line, never EUR 0
  if (prices.length < 2) return list;
  const start = Date.parse(rows[0].at), end = Math.max(isLive(l) ? Date.now() : Date.parse(l.lastSeen), Date.parse(rows.at(-1).at) + 1);
  const low = Math.min(...prices), high = Math.max(...prices);
  const x = t => ((t - start) / (end - start) * 100).toFixed(2), y = p => high === low ? 50 : (100 - (p - low) / (high - low) * 100).toFixed(2);
  let path = '', drawing = false;
  rows.forEach((r, i) => {
    if (r.price > 0) path += `${drawing ? `V${y(r.price)}` : `M${x(Date.parse(r.at))} ${y(r.price)}`}H${x(rows[i + 1] ? Date.parse(rows[i + 1].at) : end)}`;
    drawing = r.price > 0;
  });
  return `<figure class="detail-chart num" aria-hidden="true">
      <div class="detail-y"><span>${eur(high)}</span>${high === low ? '' : `<span>${eur(low)}</span>`}</div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${path}"/></svg>
      <div class="detail-x"><span>${day(rows[0])}</span><span>${isLive(l) ? 'nu' : dayLabel(isoDay(new Date(end)))}</span></div>
    </figure>${list}`;
}
