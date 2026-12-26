// DOM primitives shared by the shell and the views.
import { esc } from './format.js';
import { appear, spring, stop, reduced } from './anim.js';

const $ = id => document.getElementById(id);
export function node(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
export const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
export const icon = (name, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
// Screen readers hear state changes only, so the same text is never repeated.
export function announce(text) { if ($('announce').textContent !== text) $('announce').textContent = text; }

// Photos made with photoImg(): first back to the small one, then to the phone icon behind it.
export const photoFallback = host => host.addEventListener('error', e => {
  if (!e.target.matches('img')) return;
  if (e.target.srcset) e.target.removeAttribute('srcset'); else e.target.remove();
}, true);

// A stylesheet that is only needed now and then. Resolves when it is there, so nothing shows without its styles.
const sheets = {};
export const stylesheet = href => sheets[href] ??= new Promise((ok, no) => {
  const css = node(`<link rel="stylesheet" href="${href}">`);
  css.onload = ok;
  css.onerror = () => { css.remove(); delete sheets[href]; no(new Error(href)); };
  [...document.querySelectorAll('link[rel="stylesheet"]')].at(-1).after(css); // later than base.css, so it can overrule it
});
// Runs work() with the button marked busy; a second click meanwhile does nothing.
export async function busy(button, work) {
  if (button.getAttribute('aria-busy') === 'true') return;
  for (const a of ['aria-busy', 'aria-disabled']) button.setAttribute(a, 'true');
  try { await work(); } finally { for (const a of ['aria-busy', 'aria-disabled']) button.removeAttribute(a); }
}

export const wide = matchMedia('(min-width: 1024px)');
// "Toon op kaart" also opens the panel (?ad=), except below 1024px: there it is a sheet that would cover the map.
export const mapHref = id => `#/kaart?${wide.matches ? 'ad' : 'toon'}=${encodeURIComponent(id)}`;

// Skeleton, empty and error state. title and text are escaped; button.attr is written by us, never by an ad.
export const skeleton = (cls = '', n = 1) => `<div class="sk ${cls}" aria-hidden="true"></div>`.repeat(n);
const block = (cls, name, title, text, button) => `<div class="empty ${cls}">${icon(name)}<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${button ? `<button type="button" class="btn" ${button.attr}>${esc(button.label)}</button>` : ''}</div>`;
export const emptyState = ({ title, text, icon: name = 'search', button }) => block('', name, title, text, button);
export const errorState = ({ title, text, button = { label: 'Opnieuw proberen', attr: 'data-retry' } }) => block('empty--error', 'alert', title, text, button);

// Sliding indicator: moves host's .slide child under target. Follows size changes (font loading, counts, breakpoints).
const slides = new WeakMap(); // host -> target
const place = host => {
  const t = slides.get(host);
  if (!t) return;
  for (const [k, v] of [['--x', t.offsetLeft], ['--y', t.offsetTop], ['--w', t.offsetWidth], ['--h', t.offsetHeight]]) host.style.setProperty(k, `${v}px`);
  if (t.offsetWidth && !host.classList.contains('slide-ready')) requestAnimationFrame(() => host.classList.add('slide-ready')); // the first placement does not slide
};
const resized = new ResizeObserver(entries => new Set(entries.map(e => slides.has(e.target) ? e.target : e.target.parentElement)).forEach(place));
export function slideTo(host, target) {
  if (!slides.has(host)) for (const el of [host, ...host.children]) if (!el.matches('.slide')) resized.observe(el);
  slides.set(host, target);
  place(host);
}

// Segmented control on native radios: arrow keys, focus and names come with the platform.
// options: [{ value, label, icon?, count? }] -> { el, set(value), count(value, n) }
let uid = 0;
export function segmented({ label, options, value, onChange, iconsOnly = false }) {
  const name = `seg${++uid}`;
  const el = node(`<div class="seg ${iconsOnly ? 'seg--icons' : ''}" role="radiogroup" aria-label="${esc(label)}"><span class="slide seg-thumb"></span>${options.map(o =>
    `<label class="seg-opt" ${iconsOnly ? `data-tip="${esc(o.label)}"` : ''}><input type="radio" class="sr" name="${name}" value="${esc(o.value)}"><span>${o.icon ? icon(o.icon) : ''}${iconsOnly ? `<span class="sr">${esc(o.label)}</span>` : esc(o.label)}${o.count === undefined ? '' : `<span class="count">${esc(o.count)}</span>`}</span></label>`).join('')}</div>`);
  const option = v => [...el.querySelectorAll('input')].find(i => i.value === v);
  let current;
  function set(v) {
    const input = option(v);
    if (!input) return;
    if (v === current) return place(el); // counts may have changed its width
    current = v;
    input.checked = true;
    const target = input.parentElement;
    slideTo(el, target);
    if (el.scrollWidth > el.clientWidth) el.scrollTo({ left: target.offsetLeft - (el.clientWidth - target.offsetWidth) / 2, behavior: reduced() ? 'auto' : 'smooth' });
  }
  el.addEventListener('change', e => { set(e.target.value); onChange(e.target.value); });
  set(value);
  return { el, set, count(v, n) { const c = option(v).parentElement.querySelector('.count'); if (c.textContent !== String(n)) c.textContent = n; } };
}

// Tooltip: any element with data-tip="text". Hover and keyboard focus; on touch a tap, except on buttons and links.
const tip = node('<div class="tip" id="tip" role="tooltip" popover="manual"></div>');
let tipFor = null, tipTimer;
function showTip(target) {
  hideTip();
  if (!target.isConnected || !target.dataset.tip) return;
  tipFor = target;
  tip.textContent = target.dataset.tip;
  if (!target.hasAttribute('aria-describedby')) target.setAttribute('aria-describedby', 'tip');
  document.body.append(tip);
  tip.showPopover();
  placeTip();
  appear(tip);
}
function placeTip() {
  const r = tipFor.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(r.left + (r.width - w) / 2, document.documentElement.clientWidth - w - 8))}px`;
  tip.style.top = `${r.top - h - 8 >= 8 ? r.top - h - 8 : r.bottom + 8}px`;
}
function hideTip() {
  clearTimeout(tipTimer);
  if (!tipFor) return;
  if (tipFor.getAttribute('aria-describedby') === 'tip') tipFor.removeAttribute('aria-describedby');
  tipFor = null;
  if (tip.isConnected) tip.hidePopover();
}
const tipTarget = e => e.target.closest?.('[data-tip]');
document.addEventListener('pointerover', e => {
  const t = tipTarget(e);
  if (e.pointerType !== 'mouse' || (t && t === tipFor)) return;
  hideTip();
  if (t) tipTimer = setTimeout(showTip, 300, t);
});
document.addEventListener('focusin', e => { const t = tipTarget(e); if (t && e.target.matches(':focus-visible')) showTip(t); });
document.addEventListener('focusout', hideTip);
document.addEventListener('pointerdown', hideTip);
// Tabbing to something off screen makes the browser scroll: the tip then follows its target instead of closing.
document.addEventListener('scroll', () => {
  if (!tipFor?.matches(':focus-visible, :has(:focus-visible)')) return hideTip();
  const r = tipFor.getBoundingClientRect();
  if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) hideTip(); else placeTip();
}, { capture: true, passive: true });
document.addEventListener('click', e => { const t = tipTarget(e); if (t && e.pointerType === 'touch' && !e.target.closest('a, button, label')) showTip(t); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') hideTip(); });

// Toast: one short message at the bottom. action: { label, run }. sticky stays until hideToast() or the action.
const toastEl = node('<div class="toast" popover="manual"><span></span><button type="button" class="btn"></button></div>');
let toastTimer;
export function hideToast() { clearTimeout(toastTimer); if (toastEl.isConnected) toastEl.hidePopover(); }
export function toast(text, { action, sticky = false } = {}) {
  hideToast();
  document.body.append(toastEl);
  toastEl.firstElementChild.textContent = text;
  const button = toastEl.lastElementChild;
  button.hidden = !action;
  button.textContent = action?.label ?? '';
  button.onclick = () => { hideToast(); action.run(); };
  toastEl.showPopover();
  appear(toastEl, 8);
  announce(text);
  if (!sticky) toastTimer = setTimeout(hideToast, 6000);
}

// Every open sheet, the last opened at the end. `sheetchange` on document says that this list changed.
const openSheets = [];
export const topSheet = () => openSheets.findLast(s => s.el.matches(':modal')); // everything outside it is inert
// One Esc closes one side panel: the one with the focus, else the last opened. A modal sheet gets its own `cancel`.
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.defaultPrevented || topSheet()) return;
  const open = openSheets.filter(s => s.isOpen), sheet = open.find(s => s.el.contains(document.activeElement)) ?? open.at(-1);
  if (!sheet) return;
  e.preventDefault();
  sheet.close();
});

// Bottom sheet; with side: true a 440px panel on the right from 1024px, with side: 'float' a card next to the rail. Create once, fill body and foot, open often.
//   half: opens at half height and drags up to full. modal: false = no scrim and no focus trap while it is a side panel.
//   onClose runs as soon as closing starts, however it was closed; onClosed once the sheet is gone.
export function createSheet({ title = '', side = false, half = false, modal = true, onClose, onClosed } = {}) {
  const id = `sheet${++uid}`;
  const el = node(`<dialog class="sheet ${side ? 'sheet--side' : ''} ${side === 'float' ? 'sheet--float' : ''}" aria-labelledby="${id}">
    <div class="sheet-scrim"></div>
    <div class="sheet-panel" tabindex="-1" autofocus>
      <div class="sheet-head">${half ? '<button type="button" class="sheet-grip" aria-label="Volledige hoogte" aria-expanded="false"></button>' : '<span class="sheet-grip"></span>'}
        <h2 class="sheet-title" id="${id}">${esc(title)}</h2>
        <button type="button" class="btn btn--ghost btn--icon" data-close aria-label="Sluiten">${icon('close')}</button></div>
      <div class="sheet-body"></div><div class="sheet-foot"></div>
    </div></dialog>`);
  document.body.append(el);
  const [scrim, panel] = el.children, grip = el.querySelector('.sheet-grip');
  const isSide = () => side && wide.matches, isFloat = () => side === 'float' && wide.matches;
  const away = () => isFloat() ? 'translate(-8px, 0px)' : isSide() ? 'translate(100%, 0px)' : 'translate(0px, 100%)';
  const fade = to => isFloat() ? { opacity: [getComputedStyle(panel).opacity, to] } : {};
  let opener = null, closing = false, up = false; // up = from open() until closed()

  function snap(to) {
    if (!half) return;
    panel.dataset.snap = to;
    grip.setAttribute('aria-expanded', to === 'full');
  }
  // Moves to a height from wherever the panel is now.
  function settle(to) {
    const from = panel.getBoundingClientRect();
    stop(panel);
    panel.style.transform = 'none';
    snap(to);
    const rest = panel.getBoundingClientRect();
    spring(scrim, { opacity: [getComputedStyle(scrim).opacity, 1] });
    return spring(panel, { transform: [`translate(${from.left - rest.left}px, ${from.top - rest.top}px)`, 'translate(0px, 0px)'], ...fade(1) });
  }
  function changed(on) {
    const at = openSheets.indexOf(sheet);
    if (at >= 0) openSheets.splice(at, 1);
    if (on) openSheets.push(sheet);
    document.dispatchEvent(new CustomEvent('sheetchange'));
  }
  function open(from) {
    if (el.open && !closing) return;
    if (el.open) { closing = false; settle('half'); return; } // reopened while it was sliding out
    up = true;
    opener = from instanceof Element ? from : document.activeElement;
    snap('half');
    document.documentElement.style.setProperty('--sbw', `${innerWidth - document.documentElement.clientWidth}px`); // scrollbar width, for the scroll lock
    if (modal || !isSide() || topSheet()) el.showModal(); else { el.show(); panel.focus({ preventScroll: true }); }
    spring(scrim, { opacity: [0, 1] });
    spring(panel, { transform: [away(), 'translate(0px, 0px)'], ...(isFloat() && { opacity: [0, 1] }) });
    changed(true);
  }
  async function close() {
    if (!el.open || closing) return;
    closing = true;
    onClose?.();
    const at = getComputedStyle(panel).transform;
    const out = { type: undefined, duration: 0.2, ease: [.4, 0, 1, 1] };
    spring(scrim, { opacity: [getComputedStyle(scrim).opacity, 0] }, out);
    await spring(panel, { transform: [at === 'none' ? 'translate(0px, 0px)' : at, away()], ...fade(0) }, out);
    if (closing && el.open) closed();
  }
  function closed() {
    const giveBack = !el.open || el.contains(document.activeElement) || document.activeElement === document.body;
    el.close();
    up = closing = false;
    for (const part of [scrim, panel]) { stop(part); part.style.transform = part.style.opacity = ''; }
    changed(false);
    if (giveBack && opener?.isConnected) opener.focus({ preventScroll: true });
    onClosed?.();
  }
  // Only for a close by the browser itself (second Esc): this event can come late, even after a reopen.
  el.addEventListener('close', () => { if (up && !el.open) { if (!closing) onClose?.(); closed(); } });
  el.addEventListener('cancel', e => { if (e.target === el) { e.preventDefault(); close(); } });
  wide.addEventListener('change', () => { if (el.open && !closing) { stop(panel); panel.style.transform = 'none'; panel.style.opacity = ''; } });
  scrim.onclick = close;
  el.querySelector('[data-close]').onclick = close;

  // Drag on the head: down to close, and between half and full height.
  let dragged = false; // the click that ends a drag is not a tap; a keyboard click has detail 0
  if (half) grip.onclick = e => { if (!dragged || !e.detail) settle(panel.dataset.snap === 'full' ? 'half' : 'full'); };
  el.querySelector('.sheet-head').onpointerdown = e => {
    dragged = false;
    if (isSide() || e.button || closing || e.target.closest('[data-close]')) return;
    const y0 = e.clientY, trail = [[e.timeStamp, y0]], done = new AbortController();
    let height, rest = 0, offset = 0; // rest = how far the panel hangs down at its opening height
    const begin = () => { // full height from here, so only transform has to move
      dragged = true;
      const top = panel.getBoundingClientRect().top;
      stop(panel);
      panel.style.transform = 'none';
      if (half) { snap('half'); rest = panel.offsetHeight; snap('full'); }
      height = panel.offsetHeight;
      if (half) rest = height - rest;
      offset = top - panel.getBoundingClientRect().top;
    };
    addEventListener('pointermove', ev => {
      if (ev.pointerId !== e.pointerId || (!dragged && Math.abs(ev.clientY - y0) < 6)) return;
      if (!dragged) begin();
      trail.push([ev.timeStamp, ev.clientY]);
      const y = Math.max(0, offset + ev.clientY - y0);
      panel.style.transform = `translate(0px, ${y}px)`;
      scrim.style.opacity = Math.min(1, 1 - (y - rest) / (height - rest));
    }, { signal: done.signal });
    const release = ev => {
      if (ev.pointerId !== e.pointerId) return;
      done.abort();
      if (!dragged) return;
      const [t, y] = trail.findLast(([at]) => ev.timeStamp - at > 60) ?? trail[0];
      const speed = (ev.clientY - y) / Math.max(1, ev.timeStamp - t); // px per ms
      const heading = ev.type === 'pointercancel' ? rest : offset + ev.clientY - y0 + speed * 200;
      if (heading > rest + (height - rest) * 0.4) close();
      else settle(half && heading < rest / 2 ? 'full' : 'half');
    };
    addEventListener('pointerup', release, { signal: done.signal });
    addEventListener('pointercancel', release, { signal: done.signal });
  };

  const sheet = {
    el, body: el.querySelector('.sheet-body'), foot: el.querySelector('.sheet-foot'), open, close,
    get isOpen() { return el.open && !closing; },
    setTitle(text) { setText(el.querySelector('.sheet-title'), text); },
  };
  return sheet;
}
