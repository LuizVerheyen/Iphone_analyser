// The panel Berichten: the list of chats, one chat, or how to link 2dehands. Loaded on the first click.
// Everything from 2dehands is text of strangers: esc() or textContent, and links in it stay plain text.
import { dayLabel, esc, isoDay, photoImg, today } from './format.js';
import { createSheet, emptyState, errorState, icon, node, photoFallback, setText, skeleton, toast, topSheet } from './ui.js';
import { selectors, subscribe } from './state.js';
import { account, ask, findChat, inbox, markRead, poll, refresh, setOpen, wake } from './inbox.js';
import { linkSetup } from './settings.js';

const PROBLEMS = {
  blocked: ['2dehands laat ons even niet toe', 'We proberen het binnen een kwartier opnieuw.'],
  tweedehands: ['2dehands antwoordt niet', 'Probeer het over enkele minuten opnieuw.'],
  other: ['Server niet bereikbaar', 'Controleer je verbinding of probeer het over enkele minuten opnieuw.'],
};
const problem = code => PROBLEMS[code] ?? PROBLEMS.other;
// Codes that say for sure that nothing was sent. After anything else, also a time-out, the message may have arrived.
export const NOT_SENT = {
  blocked: '2dehands laat ons even niet toe. Probeer het over een kwartier opnieuw.',
  tweedehands: '2dehands antwoordt niet. Probeer het later opnieuw.',
  refused: '2dehands nam het niet aan. Pas je tekst aan of stuur het op 2dehands zelf.',
  expired: '2dehands heeft je uitgelogd. Verbind opnieuw.',
  unlinked: 'je 2dehands-account is niet meer verbonden.',
  throttle: 'je stuurt te veel berichten na elkaar. Wacht een minuut.',
  message: 'een bericht telt 1 tot 2000 tekens.',
  offline: 'je bent offline.',
  other: 'er ging iets mis. Probeer het later opnieuw.',
};
export const UNSURE = 'We weten niet of je bericht is aangekomen. Kijk op 2dehands voor je het opnieuw stuurt.';

const button = document.getElementById('messages'), touch = matchMedia('(pointer: coarse)');
let sheet, panel, back, ad, hosts, foot, field, live;
let view = '', painted = '', shownProblem = null, listTop = 0, path = '';
let chat = null; // the chat on screen: { id, messages, stamp, code, asking, again, end }
const boxes = {}; // chat id -> { draft, error, out: [{ text, sent, before }] }. In memory only, so signing out forgets it
const box = id => boxes[id] ??= { draft: '', error: '', out: [] };

export const toggleMessages = () => sheet?.isOpen ? sheet.close() : openMessages();
export async function openMessages(id) {
  if (!sheet) build();
  const top = topSheet();
  if (top && top !== sheet) await top.close(); // the panel would be inert under it
  if (id && account()?.linked) show(id);
  render();
  if (!sheet.isOpen) {
    path = location.hash.split('?')[0];
    sheet.open(button);
    button.setAttribute('aria-expanded', 'true');
    wake();
    if (chat) { chat.end = true; toEnd(); setOpen(chat.id); update(); }
  }
  if (id) focusChat();
}

function build() {
  sheet = createSheet({ title: 'Berichten', side: 'float', modal: false, onClose() { button.setAttribute('aria-expanded', 'false'); setOpen(null); } });
  sheet.el.classList.add('messages');
  panel = sheet.el.querySelector('.sheet-panel');
  const title = sheet.el.querySelector('.sheet-title'), who = node('<div class="msg-who"></div>');
  back = node(`<button type="button" class="btn btn--ghost btn--icon msg-back" aria-label="Terug naar je gesprekken">${icon('chevron-right')}</button>`);
  ad = node('<div class="msg-ad"></div>');
  title.before(back, who);
  who.append(title, ad);
  hosts = { link: node('<div class="msg-link"></div>'), list: node('<div></div>'), chat: node('<div class="msg-log"></div>') };
  foot = sheet.foot;
  foot.append(node(`<form class="msg-form"><p class="msg-error bad" role="alert"></p>
    <div class="field-box"><textarea rows="1" maxlength="2000" aria-label="Bericht" placeholder="Schrijf een bericht"></textarea></div>
    <button class="btn btn--primary btn--icon" aria-label="Versturen">${icon('arrow-right')}</button></form>`));
  field = foot.querySelector('textarea');
  live = node('<div class="sr" aria-live="polite"></div>');
  panel.append(live);
  photoFallback(sheet.body);

  back.onclick = () => {
    const { id } = chat;
    chat = null;
    setOpen(null);
    render();
    (row(id) ?? panel).focus({ preventScroll: true });
  };
  sheet.body.addEventListener('click', e => {
    const id = e.target.closest('.msg-row')?.dataset.id;
    if (id) { show(id); render(); focusChat(); }
    if (e.target.closest('[data-again]')) { if (chat) load(); else poll(); }
  });
  ad.onclick = async e => {
    const from = e.target.closest('button'), id = findChat(chat?.id)?.listingId;
    if (!from) return;
    try { (await import('./detail.js')).openDetail(id, { from }); } catch (err) { console.error(err); toast('Het detailvenster laadt niet. Herlaad de pagina.'); }
  };
  foot.firstElementChild.onsubmit = e => { e.preventDefault(); send(); };
  field.oninput = () => {
    const b = box(chat.id);
    b.draft = field.value;
    if (!b.draft) setText(foot.querySelector('.msg-error'), b.error = '');
    grow();
  };
  field.onkeydown = e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || touch.matches) return;
    e.preventDefault();
    send();
  };
  sheet.body.addEventListener('scroll', () => { if (chat) chat.end = nearEnd(); }, { passive: true });
  const resized = new ResizeObserver(() => { if (chat) grow(); if (chat?.end) toEnd(); }); // another width, a longer text, or the keyboard came up
  for (const el of [sheet.body, hosts.chat]) resized.observe(el);

  document.addEventListener('inbox', () => { update(); render(); });
  document.addEventListener('visibilitychange', () => seen());
  subscribe(type => { if (type === 'data') render(); }); // photos and links to the ads
  addEventListener('hashchange', () => { if (sheet.el.matches(':modal') && location.hash.split('?')[0] !== path) sheet.close(); }); // it would cover the view someone went to
}

const row = id => [...hosts.list.querySelectorAll('.msg-row')].find(el => el.dataset.id === id);
const nearEnd = () => sheet.body.scrollHeight - sheet.body.scrollTop - sheet.body.clientHeight < 40;
const toEnd = () => { sheet.body.scrollTop = sheet.body.scrollHeight; };
function focusChat() { if (chat && sheet.isOpen) (touch.matches ? back : field).focus({ preventScroll: true }); }
function grow() { field.style.height = 'auto'; field.style.height = `${field.scrollHeight}px`; } // max-height in the CSS

function render() {
  if (!account()) return;
  if (!account().linked && chat) { chat = null; setOpen(null); }
  const next = !account().linked ? 'link' : chat ? 'chat' : 'list', focused = sheet.el.contains(document.activeElement);
  if (next !== view) {
    if (view === 'list') listTop = sheet.body.scrollTop;
    view = sheet.el.dataset.view = next;
    painted = '';
    shownProblem = null;
    sheet.body.replaceChildren(hosts[view]);
    foot.hidden = back.hidden = ad.hidden = view !== 'chat';
    sheet.setTitle('Berichten');
  }
  ({ link: paintLink, list: paintList, chat: paintChat })[view]();
  if (focused && !sheet.el.contains(document.activeElement)) panel.focus({ preventScroll: true });
}
function paintLink() {
  if (shownProblem === inbox.problem) return; // it can be waiting for the login window
  shownProblem = inbox.problem;
  hosts.link.replaceChildren(node(inbox.problem === 'expired'
    ? '<p><b>2dehands heeft je uitgelogd.</b> Verbind opnieuw om je chats te zien.</p>'
    : '<p>Lees en beantwoord je chats van 2dehands hier, zonder PhoneDeals te verlaten.</p>'), linkSetup({ primary: 'btn--primary' }).el);
}

function when(at) {
  const d = new Date(at ?? NaN);
  if (isNaN(d)) return '';
  return isoDay(d) === today() ? d.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' }) : dayLabel(isoDay(d));
}
const NAME = 'Onbekend';
function paintList() {
  const { chats, problem: code } = inbox, [title, text] = problem(code);
  const html = !chats ? code ? errorState({ title, text, button: code === 'blocked' ? null : { label: 'Opnieuw proberen', attr: 'data-again' } }) : `<p class="sr">Laden…</p>${skeleton('msg-sk', 5)}`
    : (code ? `<p class="msg-problem">${icon('alert', 'i--sm')}<span>${title}. Je ziet de laatst geladen gesprekken.</span></p>` : '')
      + (chats.length ? `<ul class="msg-list">${chats.map(rowHtml).join('')}</ul>` : emptyState({ icon: 'chat', title: 'Nog geen gesprekken', text: 'Je chats van 2dehands verschijnen hier.' }));
  if (html === painted) return;
  const focused = document.activeElement?.closest?.('.msg-row')?.dataset.id, top = painted ? sheet.body.scrollTop : listTop;
  painted = html;
  hosts.list.innerHTML = html;
  sheet.body.scrollTop = top;
  if (focused) row(focused)?.focus({ preventScroll: true });
}
function rowHtml({ id, listingId, title, name, last, unread }) {
  return `<li><button type="button" class="msg-row ${unread ? 'is-unread' : ''}" data-id="${esc(id)}">
    <span class="msg-photo">${icon('phone')}${photoImg(selectors.byId(listingId)?.image)}</span>
    <span class="msg-text"><span class="msg-top"><b>${esc(name ?? NAME)}</b><span class="num">${when(last?.at)}</span></span>
      ${title ? `<span class="msg-title">${esc(title)}</span>` : ''}
      <span class="msg-last">${last?.from === 'me' ? 'Jij: ' : ''}${esc(last?.text)}</span></span>
    ${unread ? `<span class="msg-dot"></span><span class="sr">${unread} ongelezen</span>` : ''}</button></li>`;
}

// One chat
const key = m => m.id ?? `${m.at}|${m.text}`;
function show(id) {
  if (chat?.id === id) return;
  chat = { id, messages: null, stamp: undefined, code: '', asking: false, again: false, end: true };
  live.textContent = '';
  if (sheet.isOpen) setOpen(id);
  load();
}
// After every list: the open chat is loaded again only when the list says that it changed.
function update() {
  if (!chat || !sheet.isOpen || !account()?.linked || inbox.problem) return;
  const c = findChat(chat.id);
  if (c && c.last?.at !== chat.stamp) load(); else seen();
}
async function load() {
  const mine = chat;
  if (mine.asking) { mine.again = true; return; }
  mine.asking = true;
  if (mine.code) { mine.code = ''; render(); }
  const stamp = findChat(mine.id)?.last?.at;
  const { code, answer } = await ask(`/app/messages/chat?id=${encodeURIComponent(mine.id)}`);
  mine.asking = false;
  if (chat !== mine) return; // another chat is open by now
  const before = mine.messages && new Set(mine.messages.map(key));
  if (code) mine.code = code;
  else {
    Object.assign(mine, { messages: answer.messages, stamp });
    const fresh = before ? mine.messages.filter(m => m.from !== 'me' && !before.has(key(m))) : [];
    if (fresh.length) live.textContent = fresh.map(m => `${m.from !== 'system' ? `${findChat(mine.id)?.name ?? NAME}: ` : ''}${m.text}`).join('. ');
  }
  render();
  seen();
  if (mine.again) { mine.again = false; if (!code) update(); }
}
function seen() {
  const c = chat && findChat(chat.id);
  if (c?.unread && chat.messages && sheet.isOpen && !document.hidden && chat.stamp === c.last?.at) markRead(chat.id);
}

// An own message stays on screen until the chat of 2dehands contains it.
// from is null when 2dehands does not say who wrote it: then it counts as the other one, unless it is this text.
function settle() {
  const b = box(chat.id), { out, unsure } = b;
  if (unsure && chat.messages.some(m => (m.from === 'me' || !m.from) && m.text.trim() === unsure.text && !unsure.before.has(key(m)))) { // it did arrive: no second time by hand
    if (b.draft.trim() === unsure.text) b.draft = '';
    b.error = '';
    b.unsure = null;
  }
  for (const item of out.filter(o => o.sent)) {
    const m = chat.messages.find(m => (m.from === 'me' || !m.from && m.text.trim() === item.text) && !item.before.has(key(m)));
    if (!m) continue;
    out.splice(out.indexOf(item), 1);
    for (const o of out) o.before.add(key(m));
  }
}
function paintChat() {
  const { messages, code, id } = chat, c = findChat(id), b = box(id);
  if (c) {
    sheet.setTitle(c.name ?? NAME);
    const html = !c.title ? '' : selectors.byId(c.listingId) ? `<button type="button"><span>${esc(c.title)}</span>${icon('chevron-right', 'i--sm')}</button>` : `<span>${esc(c.title)}</span>`;
    if (ad.html !== html) ad.innerHTML = ad.html = html;
  }
  if (messages) settle();
  foot.hidden = !messages && !!code;
  const [title, text] = problem(code);
  let day = '';
  const line = (m, note = '') => {
    const d = new Date(m.at ?? NaN), on = isNaN(d) ? day : dayLabel(isoDay(d)), label = on === day ? '' : `<p class="msg-day">${on}</p>`;
    day = on;
    return `${label}<p class="msg msg--${m.from === 'me' ? 'me' : m.from === 'system' ? 'system' : 'them'}">${m.from === 'me' ? '<span class="sr">Jij: </span>' : ''}${esc(m.text)}</p>${note}`;
  };
  const html = messages ? messages.map(m => line(m)).join('') + b.out.map(o => line({ from: 'me', text: o.text, at: Date.now() }, o.sent ? '' : '<p class="msg-sending">Versturen…</p>')).join('')
    : code ? errorState({ title, text, button: code === 'blocked' ? null : { label: 'Opnieuw proberen', attr: 'data-again' } }) : `<p class="sr">Laden…</p>${skeleton('msg-sk', 3)}`;
  if (html !== painted) {
    const top = sheet.body.scrollTop;
    painted = html;
    hosts.chat.innerHTML = html;
    if (chat.end) toEnd(); else sheet.body.scrollTop = top;
  }
  setText(foot.querySelector('.msg-error'), b.error);
  foot.querySelector('.btn').setAttribute('aria-disabled', b.out.some(o => !o.sent));
  if (field.value !== b.draft) field.value = b.draft;
  grow();
}

async function send() {
  const { id, messages } = chat, b = box(id), text = b.draft.trim();
  if (!text || !messages || b.out.some(o => !o.sent)) return; // one at a time keeps them in order
  if (!navigator.onLine) { b.error = `Niet verstuurd: ${NOT_SENT.offline}`; return render(); }
  const item = { text, sent: false, before: new Set(messages.map(key)) };
  b.out.push(item);
  b.draft = b.error = '';
  b.unsure = null;
  chat.end = true;
  render();
  const { code } = await ask('/app/messages/send', { method: 'POST', body: { id, text }, timeout: 90e3 });
  if (code) {
    b.out.splice(b.out.indexOf(item), 1);
    b.draft = b.draft ? `${text}\n${b.draft}` : text; // something may have been typed meanwhile
    b.error = NOT_SENT[code] ? `Niet verstuurd: ${NOT_SENT[code]}` : UNSURE;
    if (!NOT_SENT[code]) b.unsure = item;
  } else item.sent = true;
  const here = chat?.id === id && sheet.isOpen;
  render();
  if (code && !here) toast(b.error);
  if (!account()?.linked) b.error = ''; // the toast said it, and it is over once the account is linked again
  if (!code) refresh();
  else if (here && !NOT_SENT[code]) load(); // it may be there
}
