// The 2dehands inbox: asks our server for the chats, keeps the number on the button right and shows the notifications.
// Always loaded; the panel itself (messages.js) comes with the first click. Contract: docs/BERICHTEN.md.
import { esc, idList, photoImg } from './format.js';
import { icon, node, photoFallback, setText, toast, topSheet } from './ui.js';
import { call, me } from './session.js';
import { selectors } from './state.js';
import { spring } from './anim.js';

const EVERY = 30e3, PAUSE = 15 * 60e3; // ms between two lists, and after 2dehands has blocked us
const button = document.getElementById('messages'), number = button.querySelector('.nav-badge');

// chats: the last good list, null before that. problem: '' or the error code of the last answer. A change is told with `inbox` on document.
export const inbox = { chats: null, problem: '' };
export const account = () => me?.user.messages; // { linked, here }; undefined: this server has no Berichten
export const findChat = id => inbox.chats?.find(c => c.id === id);
export const chatAbout = listingId => inbox.chats?.find(c => String(c.listingId) === String(listingId));
const tell = () => document.dispatchEvent(new CustomEvent('inbox'));

// The ads whose seller already got a message. Kept per user on this device, because 2dehands gives only the newest chats and none without a login.
let mine = { key: '', ids: new Set() };
const stored = key => { try { return idList(localStorage.getItem(key)); } catch { return []; } };
function contacts() {
  const key = `phonedeals-gecontacteerd-${me.user.email}`;
  if (mine.key !== key) mine = { key, ids: new Set(stored(key)) };
  return mine.ids;
}
export const contacted = listingId => !!account() && contacts().has(String(listingId));
function remember(listingIds) {
  const ids = contacts(), fresh = listingIds.filter(id => id != null && !ids.has(String(id)));
  if (!fresh.length) return;
  for (const id of [...stored(mine.key), ...fresh]) ids.add(String(id)); // another tab may have added some
  try { localStorage.setItem(mine.key, JSON.stringify([...ids])); } catch { /* storage blocked: the marks last this visit */ }
}
export function markContacted(listingId) { remember([listingId]); tell(); }

const time = c => new Date(c.last?.at ?? NaN).getTime();

let era = 0;          // goes up when an account is linked or unlinked: older answers do not count any more
let known = null;     // chat id -> time of the last message this page knew; null = the next list is the baseline
let newest = 0;
let openId = null;    // the chat that is open in the panel
let asking = null, timer, resumeAt = 0;
const read = new Map(); // chat id -> time of the last message that was read here: our server can still give the older number

export function startInbox() {
  button.hidden = !account();
  if (account()?.linked) poll();
}
button.onclick = () => openPanel();
export async function openPanel(id) {
  try {
    const panel = await import('./messages.js');
    await (id ? panel.openMessages(id) : panel.toggleMessages());
  } catch (e) { console.error(e); toast('Je berichten laden niet. Probeer het opnieuw.'); }
}

// Every request about 2dehands. Takes over what an error says about the link, the caller shows it.
export async function ask(path, options) {
  const was = era, result = await call(path, { timeout: 60e3, ...options }), { code } = result;
  if (was !== era || !account()) return result;
  if (code === 'expired' || (code === 'unlinked' && account().linked)) setLinked(false, code === 'expired' ? 'expired' : '');
  else if (code === 'blocked' && account().linked) {
    resumeAt = Date.now() + PAUSE;
    schedule();
    if (inbox.problem !== code) { inbox.problem = code; tell(); }
  }
  return result;
}
export function setLinked(linked, problem = '') {
  era++;
  account().linked = linked;
  Object.assign(inbox, { chats: null, problem });
  known = null;
  newest = resumeAt = 0;
  read.clear();
  cards().forEach(el => el.remove());
  showNumber();
  schedule();
  tell();
  if (linked) refresh();
}

// One list at a time. The timer goes on in a hidden tab, where the browser slows it down.
export const poll = () => asking ??= look().catch(console.error).finally(() => { asking = null; schedule(); });
export const refresh = async () => { await asking; return poll(); }; // for a list that is newer than what just happened
export const wake = () => { if (Date.now() >= resumeAt) poll(); };
document.addEventListener('visibilitychange', () => { if (!document.hidden && account()?.linked) wake(); });
function schedule() {
  clearTimeout(timer);
  if (account()?.linked) timer = setTimeout(poll, Math.max(EVERY, resumeAt - Date.now()));
}
async function look() {
  const was = era, { code, answer } = await ask('/app/messages');
  if (was !== era || !account() || code === 'blocked' || code === 'unlinked') return;
  if (code) { if (account().linked) { inbox.problem = code; tell(); } return; }
  account().linked = true; // it may have been linked on another device meanwhile
  take(answer.chats.map(c => ({ ...c, id: String(c.id) })));
}
function take(chats) {
  for (const c of chats) if (read.has(c.id) && !(time(c) > read.get(c.id))) c.unread = 0;
  const fresh = !known ? [] : chats.filter(c => c.unread > 0 && c.last && !['me', 'system'].includes(c.last.from) && time(c) > (known.get(c.id) ?? newest) && (c.id !== openId || document.hidden));
  known ??= new Map();
  for (const c of chats) {
    known.set(c.id, Math.max(known.get(c.id) ?? 0, time(c) || 0));
    newest = Math.max(newest, known.get(c.id));
  }
  Object.assign(inbox, { chats, problem: '' });
  remember(chats.map(c => c.listingId));
  for (const el of cards()) if (findChat(el.dataset.id)?.unread === 0) dismiss(el); // read elsewhere
  showNumber();
  if (fresh.length) notify(fresh.sort((a, b) => time(a) - time(b)));
  tell();
}
function showNumber() {
  const n = (inbox.chats ?? []).reduce((sum, c) => sum + (c.unread || 0), 0);
  number.hidden = !n;
  setText(number, n > 99 ? '99+' : String(n));
  button.setAttribute('aria-label', n ? `Berichten, ${n} ongelezen` : 'Berichten');
}

export function setOpen(id) {
  openId = id;
  for (const el of cards()) if (el.dataset.id === id) dismiss(el);
}
export async function markRead(id) {
  const c = findChat(id);
  if (!c?.unread) return;
  read.set(id, time(c));
  c.unread = 0;
  showNumber();
  tell();
  const { code } = await ask('/app/messages/read', { method: 'POST', body: { id } });
  if (code) read.delete(id); // the next list brings the number back
}

// Notifications, in the look of macOS. The place is a choice per device.
const KEY = 'phonedeals-meldingen', STAY = 8e3, MOST = 4;
export const PLACES = [['rechtsboven', 'Rechtsboven'], ['rechtsonder', 'Rechtsonder'], ['linksboven', 'Linksboven'], ['linksonder', 'Linksonder']];
const saved = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export let place = PLACES.some(([v]) => v === saved()) ? saved() : 'rechtsboven';
export function setPlace(value) {
  place = value;
  try { localStorage.setItem(KEY, value); } catch { /* storage blocked: the choice lasts this visit */ }
  notices.dataset.place = value;
  notify([{ id: '', name: 'Voorbeeld', last: { text: 'Hier verschijnen je nieuwe berichten.' } }]);
}

const phone = matchMedia('(width < 641px)');
const notices = node(`<div class="notices" popover="manual" role="region" aria-label="Meldingen" data-place="${place}"><span class="sr" role="status"></span></div>`);
photoFallback(notices);
const cards = () => [...notices.querySelectorAll('.notice')];
let clock = null;

// Above everything, and inside the modal sheet when there is one: everything outside that is inert.
function rise() {
  const home = topSheet()?.el ?? document.body;
  if (notices.parentElement !== home) home.append(notices);
  if (!notices.matches(':popover-open')) notices.showPopover();
}
document.addEventListener('sheetchange', () => { if (cards().length) rise(); });

function card({ id, name, last, listingId }) {
  const who = esc(name ?? 'Nieuw bericht');
  const el = node(`<div class="notice" data-id="${esc(id)}">
    <button type="button" class="notice-open"><span class="notice-photo">${icon('chat')}${photoImg(selectors.byId(listingId)?.image)}</span>
      <span class="notice-text"><b>${who}</b><span>${esc(last.text)}</span></span></button>
    <button type="button" class="notice-close" aria-label="Melding van ${who} sluiten">${icon('close')}</button></div>`);
  el.querySelector('.notice-open').onclick = () => { if (id) openPanel(id); dismiss(el); };
  el.querySelector('.notice-close').onclick = () => dismiss(el);
  return el;
}
// The way out: over the nearest side edge, on a phone over the top or the bottom.
function outside(el) {
  const r = el.getBoundingClientRect();
  return phone.matches ? `translate(0px, ${place.endsWith('boven') ? -r.bottom : innerHeight - r.top}px)`
    : `translate(${place.startsWith('links') ? -r.right : innerWidth - r.left}px, 0px)`;
}
// The cards that stay glide to their new place.
function shift(change) {
  const before = cards().map(el => [el, el.getBoundingClientRect().top]);
  change();
  for (const [el, top] of before) {
    const by = top - el.getBoundingClientRect().top;
    if (by && el.isConnected) spring(el, { transform: [`translate(0px, ${by}px)`, 'translate(0px, 0px)'] });
  }
}
function notify(chats) { // oldest first
  rise();
  const made = chats.slice(-MOST).map(card);
  shift(() => {
    for (const el of made) {
      cards().find(c => c.dataset.id === el.dataset.id)?.remove();
      notices.prepend(el);
    }
    cards().slice(MOST).forEach(el => el.remove());
  });
  for (const el of made) spring(el, { transform: [outside(el), 'translate(0px, 0px)'] });
  const status = notices.querySelector('[role="status"]');
  status.textContent = '';
  setTimeout(() => { status.textContent = chats.map(c => `${c.name ?? 'Nieuw bericht'}: ${c.last.text}`).join('. '); }, 100); // a live region has to be there before its text
  clock ??= setInterval(tick, 250);
}
// Time counts only while it can be seen, and not under the pointer or the focus.
function tick() {
  if (!cards().length) { clearInterval(clock); clock = null; if (notices.isConnected) notices.hidePopover(); return; }
  if (document.hidden) return;
  for (const el of cards()) {
    if (el.matches(':hover, :focus-within')) continue;
    el.age = (el.age ?? 0) + 250;
    if (el.age >= STAY) dismiss(el);
  }
}
async function dismiss(el) {
  if (el.leaving) return;
  el.leaving = true;
  if (el.querySelector(':focus-visible')) (cards().find(c => !c.leaving)?.querySelector('button') ?? button).focus({ preventScroll: true });
  await spring(el, { transform: ['translate(0px, 0px)', outside(el)] }, { type: undefined, duration: 0.2, ease: [.4, 0, 1, 1] });
  shift(() => el.remove());
}
