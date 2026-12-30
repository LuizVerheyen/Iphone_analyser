// The sheet "Stuur bericht": the first message to the seller of one ad. Loaded on the first click. Contract: docs/BERICHTEN.md.
import { askingPrice, esc, fillTemplate, httpsUrl, leftovers } from './format.js';
import { createSheet, icon, setText, stylesheet, toast } from './ui.js';
import { selectors, subscribe } from './state.js';
import { me } from './session.js';
import { account, ask, chatAbout, inbox, markContacted, openPanel, poll, refresh } from './inbox.js';
import { NOT_SENT, UNSURE } from './messages.js';

const NO_COPY = 'Kopiëren lukt niet. Kopieer de tekst zelf en open de advertentie.';
// There is a chat already: with or without it in the list, which can be behind.
const existsText = id => chatAbout(id) ? 'Je hebt al een gesprek over deze advertentie.' : 'Je hebt al een bericht gestuurd over deze advertentie. Het gesprek verschijnt straks bij Berichten.';
const drafts = {}; // ad id -> { text, error, undo, unsure, exists, sent }. In memory only, so signing out forgets it
const draft = id => drafts[id] ??= { text: '', error: '', undo: null, unsure: false, exists: false, sent: false };
let sheet, list, undo, field, error, chatButton, sendButton, copyLink, painted = '';
let ad = null;      // the ad on screen
let sending = null; // id of the ad whose message is on its way: one at a time

export async function openCompose(id, from) {
  await stylesheet('/css/compose.css');
  if (!me?.user || sheet?.isOpen) return;
  if (!sheet) build();
  ad = selectors.byId(id);
  const d = draft(ad.id);
  d.exists = false; // look again
  if (!d.text && !d.unsure) d.error = '';
  render();
  sheet.body.scrollTop = 0;
  sheet.open(from);
}

function build() {
  sheet = createSheet({ title: 'Stuur bericht', side: true });
  sheet.el.classList.add('compose');
  sheet.body.innerHTML = `<p class="compose-ad"><b></b><span class="num"></span></p>
    <div class="compose-list" role="group" aria-label="Sjablonen"></div>
    <div class="compose-undo" role="status"></div>
    <label class="field"><span class="field-label">Bericht</span><span class="field-box"><textarea rows="6" maxlength="2000" aria-describedby="composeHint composeError"></textarea></span></label>
    <p class="compose-hint" id="composeHint"></p>
    <p class="compose-hint compose-link">Verbind 2dehands in je account om hier te versturen.</p>`;
  sheet.foot.innerHTML = `<p class="compose-error bad" id="composeError" role="alert"></p>
    <button type="button" class="btn compose-chat">${icon('chat', 'i--sm')}Open gesprek</button>
    <button type="button" class="btn btn--primary compose-send">${icon('refresh', 'i--sm')}Versturen</button>
    <a class="btn compose-copy" target="_blank" rel="noopener">Kopieer en open${icon('external', 'i--sm')}</a>`;
  list = sheet.body.querySelector('.compose-list');
  undo = sheet.body.querySelector('.compose-undo');
  field = sheet.body.querySelector('textarea');
  [error, chatButton, sendButton, copyLink] = sheet.foot.children;

  list.onclick = e => {
    const i = e.target.closest('button')?.dataset.i, d = draft(ad.id);
    if (!i || sending === ad.id) return;
    if (d.text.trim() && !filled().includes(d.text)) d.undo = d.text; // written by hand, so it can come back
    d.text = filled()[i];
    if (!d.unsure) d.error = '';
    render();
  };
  // Not in a toast: everything outside a modal sheet is inert.
  undo.onclick = e => {
    if (!e.target.closest('button') || sending === ad.id) return;
    const d = draft(ad.id);
    d.text = d.undo;
    d.undo = null;
    render();
    field.focus({ preventScroll: true });
  };
  field.oninput = () => {
    const d = draft(ad.id);
    d.text = field.value;
    d.undo = null;
    d.unsure = false;
    if (d.error !== UNSURE) d.error = ''; // the advice to look on 2dehands first stays
    render();
  };
  sendButton.onclick = send;
  copyLink.onclick = copy;
  chatButton.onclick = async () => {
    const { id } = chatAbout(ad.id);
    await sheet.close();
    openPanel(id);
  };
  const update = () => { if (sheet.isOpen) render(); };
  document.addEventListener('inbox', update);
  subscribe(type => { if (type === 'data') update(); });
  document.addEventListener('detail:close', () => sheet.close()); // Back closes the panel under it
}

const templates = () => me.user.settings.templates ?? [];
const filled = () => templates().map(t => fillTemplate(t.text, ad));

function render() {
  if (!me?.user) return;
  ad = selectors.byId(ad.id) ?? ad;
  const d = draft(ad.id), linked = !!account()?.linked, url = httpsUrl(ad.url), focused = document.activeElement;
  setText(sheet.body.querySelector('.compose-ad b'), ad.title);
  setText(sheet.body.querySelector('.compose-ad span'), askingPrice(ad));

  const html = templates().map((t, i) => `<button type="button" class="btn" data-i="${i}">${esc(t.name)}</button>`).join('') || '<p class="compose-hint">Je hebt nog geen sjablonen. Je maakt ze in je account.</p>';
  if (html !== painted) list.innerHTML = painted = html;
  const texts = filled();
  list.querySelectorAll('button').forEach((b, i) => {
    b.setAttribute('aria-pressed', texts[i] === d.text);
    b.classList.toggle('btn--primary', texts[i] === d.text);
  });
  if (!undo.firstChild !== (d.undo === null)) undo.innerHTML = d.undo === null ? '' : '<span>Je tekst is vervangen.</span><button type="button" class="btn">Ongedaan maken</button>';

  if (field.value !== d.text) field.value = d.text;
  field.readOnly = sending === ad.id;
  setText(sheet.body.querySelector('#composeHint'), linked ? 'Er gaat niets weg voor je op Versturen klikt.' : 'We kopiëren je bericht en openen de advertentie. Daar plak je het zelf.');
  sheet.body.querySelector('.compose-link').hidden = linked || !account(); // without Berichten there is nothing to link

  setText(error, d.error || (d.exists ? existsText(ad.id) : ''));
  chatButton.hidden = !chatAbout(ad.id);
  sendButton.hidden = !linked;
  sendButton.setAttribute('aria-busy', sending === ad.id);
  sendButton.setAttribute('aria-disabled', sending !== null || d.unsure || d.exists);
  copyLink.hidden = !url;
  copyLink.href = url;
  copyLink.classList.toggle('btn--primary', !linked);
  copyLink.setAttribute('aria-disabled', sending === ad.id);
  if (sheet.el.contains(focused) && !focused.checkVisibility()) sheet.el.querySelector('.sheet-panel').focus({ preventScroll: true });
}

function fail(id, text) {
  draft(id).error = text;
  render();
}
// Can this text go to a seller? If not, say why.
function ready() {
  const text = field.value.trim(), left = leftovers(text);
  const wrong = text.length < 2 ? 'Schrijf eerst een bericht.' : left.length ? `Vul ${left.join(' en ')} eerst zelf in.` : '';
  if (!wrong) return true;
  fail(ad.id, wrong);
  field.focus();
  return false;
}

async function send() {
  const { id } = ad, d = draft(id), text = d.text.trim(), here = () => sheet.isOpen && ad.id === id;
  if (sending !== null) return;
  if (d.exists || d.sent || chatAbout(id)) { d.exists = true; return fail(id, ''); }
  if (d.unsure) return fail(id, UNSURE);
  if (!ready()) return;
  if (!navigator.onLine) return fail(id, `Niet verstuurd: ${NOT_SENT.offline}`);
  sending = id;
  fail(id, '');
  let code, answer;
  try {
    if (!inbox.chats) await poll(); // only a list can tell that there is no chat yet
    if (chatAbout(id)) code = 'exists';
    else ({ code, answer } = await ask('/app/messages/start', { method: 'POST', body: { listingId: id, text }, timeout: 90e3 }));
  } finally { sending = null; }
  if (!me?.user) return; // the session ended, the page loads again

  const open = here();
  if (!code || code === 'exists') markContacted(id);
  if (!code) {
    delete drafts[id];
    draft(id).sent = true; // the list of chats can be behind
    if (open) await sheet.close(); else render();
    if (open && answer?.id != null) await openPanel(String(answer.id));
    toast('Bericht verstuurd.');
    return refresh();
  }
  d.exists = code === 'exists';
  d.unsure = !d.exists && !NOT_SENT[code];
  fail(id, d.exists ? '' : d.unsure ? UNSURE : `Niet verstuurd: ${NOT_SENT[code]}${httpsUrl(ad.url) && code !== 'refused' ? ' Of kopieer je bericht en stuur het op 2dehands zelf.' : ''}`);
  if (!open) toast(d.error || existsText(id));
  if (d.exists || d.unsure) refresh(); // the chat may be there
}

// The link itself opens the ad, so no popup blocker minds. That needs a copy that is done at once: navigator.clipboard
// answers later, and does not exist on a phone (http). execCommand works in both.
function copy(e) {
  if (sending === ad.id || !ready()) return e.preventDefault();
  field.focus({ preventScroll: true });
  field.setSelectionRange(0, field.value.length); // select() alone is not enough on iOS
  let copied = false;
  try { copied = document.execCommand('copy'); } catch { /* not allowed here */ }
  if (copied) {
    if (draft(ad.id).error === NO_COPY) fail(ad.id, '');
    return copyLink.focus({ preventScroll: true });
  }
  e.preventDefault();
  fail(ad.id, NO_COPY);
}
