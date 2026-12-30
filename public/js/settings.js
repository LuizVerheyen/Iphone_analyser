// The parts that the start-up steps, the account sheet and the panel Berichten share: the places editor, the templates editor, the Telegram instructions and linking 2dehands.
import { esc, eur, httpsUrl } from './format.js';
import { busy, icon, node, setText } from './ui.js';
import { me, send } from './session.js';
import { account, ask, setLinked } from './inbox.js';

export const ERRORS = {
  address: 'Dit adres vinden we niet. Kijk straat, postcode en land na.',
  housenumber: 'Vul enkel de straatnaam in, zonder huisnummer.',
  geocoder: 'We kunnen adressen nu niet opzoeken. Probeer het later opnieuw.',
  settings: 'Kijk je gegevens na en probeer het opnieuw.',
  token: 'Deze code klopt niet. Kopieer ze opnieuw uit het gesprek met BotFather.',
  start: 'We zien nog niets. Open je bot, tik op Start en probeer het dan opnieuw.',
  webhook: 'Deze bot is al ergens anders in gebruik. Maak een nieuwe bot bij BotFather.',
  telegram: 'Telegram antwoordt niet. Probeer het later opnieuw.',
  busy: 'Te veel pogingen. Probeer het later opnieuw.',
  unavailable: 'De server antwoordt niet. Probeer het over enkele minuten opnieuw.',
  other: 'Er ging iets mis. Probeer het later opnieuw.',
};
export const errorText = code => code && (ERRORS[code] ?? ERRORS.other);

const MAX_HOMES = 5, MAX_TEMPLATES = 5;
const COUNTRIES = [['BE', 'België', /^[1-9]\d{3}$/, '9000'], ['NL', 'Nederland', /^[1-9]\d{3} ?[A-Z]{2}$/, '1234 AB'], ['LU', 'Luxemburg', /^(L-?)?\d{4}$/, '1234'], ['FR', 'Frankrijk', /^\d{5}$/, '75001'], ['DE', 'Duitsland', /^\d{5}$/, '10115']];
let uid = 0;

// The rows of both editors.
const input = (row, key) => row.querySelector(`[data-key="${key}"]`);
function clear(list) {
  for (const i of list.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
  for (const p of list.querySelectorAll('.place-error')) setText(p, '');
}
function fail(row, key, text) {
  setText(row.querySelector('.place-error'), text);
  input(row, key).setAttribute('aria-invalid', 'true');
  input(row, key).focus();
  return null;
}
function removeRow(row, count, add) {
  const next = row.nextElementSibling ?? row.previousElementSibling;
  row.remove();
  count();
  (next?.querySelector('[data-remove]') ?? add).focus();
}

// -> { el, set(homes), read(), refused(answer) }. read() gives the list, or null after it has shown what is wrong.
export function homesEditor() {
  const el = node(`<div class="places"><div class="places-list"></div>
    <button type="button" class="btn" data-add>${icon('plus', 'i--sm')}<span></span></button>
    <p class="auth-small">We zoeken je straat op via Photon (OpenStreetMap). Je naam en e-mailadres sturen we niet mee. De beheerder kan je vertrekplaatsen zien. <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a></p></div>`);
  const list = el.firstElementChild, add = el.querySelector('[data-add]');
  let sent = []; // the row of each home in the last read(): empty rows are left out, so the numbers can differ

  function addRow({ name = '', street = '', postcode = '', country = 'BE', exact, suggestions = [] } = {}) {
    const n = ++uid;
    const text = (key, label, value, attrs, hint = '') => `<div class="field"><label class="field-label" for="${key}${n}">${label}</label>
      <div class="field-box"><input id="${key}${n}" data-key="${key}" value="${esc(value)}" ${attrs} aria-describedby="${hint && `hint${n} `}error${n}"></div>${hint && `<p class="auth-small" id="hint${n}">${hint}</p>`}</div>`;
    const row = node(`<div class="place" role="group" aria-label="Vertrekplaats">
      <div class="place-top">${text('name', 'Naam', name, 'maxlength="30" autocomplete="off" placeholder="Thuis"')}
        <button type="button" class="btn btn--ghost btn--icon" data-remove aria-label="Plaats verwijderen">${icon('close')}</button></div>
      ${text('street', 'Straat', street, 'maxlength="80" autocomplete="off"', 'Zonder huisnummer')}
      <div class="place-pair">${text('postcode', 'Postcode', postcode, 'maxlength="10" autocomplete="postal-code" autocapitalize="characters"')}
        <div class="field"><label class="field-label" for="country${n}">Land</label><div class="field-box"><select id="country${n}" data-key="country">${COUNTRIES.map(([code, label]) => `<option value="${code}" ${code === country ? 'selected' : ''}>${label}</option>`).join('')}</select>${icon('chevron-down', 'i--sm field-caret')}</div></div></div>
      <p class="place-note" role="status">${exact === false ? 'Straat niet gevonden. We rekenen vanaf het midden van je postcode.' : ''}${suggestions.length ? ' Bedoelde je:' : ''}</p>
      <div class="place-options">${suggestions.map(s => `<button type="button" class="btn" data-street="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <p class="place-error bad" id="error${n}" role="alert"></p></div>`);
    list.append(row);
    count();
    return row;
  }
  function count() {
    add.hidden = list.children.length >= MAX_HOMES;
    setText(add.lastElementChild, list.children.length ? 'Nog een plaats toevoegen' : 'Plaats toevoegen');
  }
  add.onclick = () => input(addRow(), 'name').focus();
  list.onclick = e => {
    const pick = e.target.closest('[data-street]');
    if (pick) {
      input(pick.closest('.place'), 'street').value = pick.dataset.street;
      return el.closest('form').requestSubmit(); // saves it, which looks the street up again
    }
    const row = e.target.closest('[data-remove]')?.closest('.place');
    if (row) removeRow(row, count, add);
  };
  list.addEventListener('input', e => { // both were about the old address
    const row = e.target.closest('.place');
    setText(row.querySelector('.place-note'), '');
    row.querySelector('.place-options').replaceChildren();
  });

  return {
    el,
    set(homes) { list.replaceChildren(); homes.forEach(addRow); count(); },
    read() {
      clear(list);
      const homes = [], rows = [];
      for (const row of list.children) {
        const [name, street, postcode, country] = ['name', 'street', 'postcode', 'country'].map(key => input(row, key).value.trim().replace(/\s+/g, ' '));
        if (!name && !street && !postcode) continue; // an empty row is no place
        if (!name) return fail(row, 'name', 'Geef deze plaats een naam.');
        if (homes.some(h => h.name.toLowerCase() === name.toLowerCase())) return fail(row, 'name', 'Geef elke plaats een andere naam.');
        if (street.length < 2) return fail(row, 'street', 'Vul een straat in.');
        const code = postcode.toUpperCase(), [, , form, example] = COUNTRIES.find(([c]) => c === country);
        if (!form.test(code)) return fail(row, 'postcode', `Vul een geldige postcode in, zoals ${example}.`);
        homes.push({ name, street, postcode: code, country });
        rows.push(row);
      }
      sent = rows;
      return homes;
    },
    // Shows an error of the server at the place it is about. false: it is not about one place.
    refused({ error, home }) {
      if (error !== 'address' && error !== 'housenumber') return false;
      const row = sent[home] ?? (error === 'housenumber' ? sent.find(r => /\d\s*\w?$/.test(input(r, 'street').value.trim())) : sent.length === 1 && sent[0]);
      if (!row) return false;
      fail(row, 'street', ERRORS[error]);
      return true;
    },
  };
}

// Texts for a first message to a seller. -> { el, set(templates), read() }. read() gives the list, or null after it has shown what is wrong.
export function templatesEditor() {
  const el = node(`<div class="places"><div class="places-list"></div>
    <button type="button" class="btn" data-add>${icon('plus', 'i--sm')}<span>Sjabloon toevoegen</span></button>
    <p class="auth-small">{model} en {prijs} vullen we in met de gegevens van de advertentie.</p></div>`);
  const list = el.firstElementChild, add = el.querySelector('[data-add]');
  const count = () => { add.hidden = list.children.length >= MAX_TEMPLATES; };

  function addRow({ name = '', text = '' } = {}) {
    const n = ++uid;
    const row = node(`<div class="place" role="group" aria-label="Sjabloon">
      <div class="place-top"><div class="field"><label class="field-label" for="template${n}">Naam</label><div class="field-box"><input id="template${n}" data-key="name" value="${esc(name)}" maxlength="30" autocomplete="off" aria-describedby="error${n}"></div></div>
        <button type="button" class="btn btn--ghost btn--icon" data-remove aria-label="Sjabloon verwijderen">${icon('close')}</button></div>
      <div class="field"><label class="field-label" for="text${n}">Bericht</label><div class="field-box"><textarea id="text${n}" data-key="text" rows="4" maxlength="500" aria-describedby="error${n}"></textarea></div></div>
      <p class="place-error bad" id="error${n}" role="alert"></p></div>`);
    input(row, 'text').value = text;
    list.append(row);
    count();
    return row;
  }
  add.onclick = () => input(addRow(), 'name').focus();
  list.onclick = e => {
    const row = e.target.closest('[data-remove]')?.closest('.place');
    if (row) removeRow(row, count, add);
  };
  list.oninput = () => clear(list); // another field can stop the next save before read() comes here again

  return {
    el,
    set(templates) { list.replaceChildren(); templates.forEach(addRow); count(); },
    read() {
      clear(list);
      const templates = [];
      for (const row of list.children) {
        const name = input(row, 'name').value.trim().replace(/\s+/g, ' '), text = input(row, 'text').value.trim(); // the line breaks stay
        if (!name && !text) continue; // an empty row is no template
        if (!name) return fail(row, 'name', 'Geef dit sjabloon een naam.');
        if (!text) return fail(row, 'text', 'Vul een bericht in.');
        templates.push({ name, text });
      }
      return templates;
    },
  };
}

// The instructions for an own bot, one at a time. primary = class of the main button, quit = text of the button that stops.
// show(n): 1 to 3 = make the bot, 4 = tap Start, 5 = done. onStep(n) after every step, onBack() for "Terug" on the first.
export function telegramSetup({ primary, quit, onStep, onBack, onQuit, onDone }) {
  const el = node('<div class="tg"></div>');
  const code = text => `<code>${text}</code>`;
  const next = (text, cls = '') => `<button type="submit" class="btn ${cls}">${icon('refresh', 'i--sm')}${text}</button>`;
  const link = (url, text) => `<a class="btn ${primary}" href="${esc(url)}" target="_blank" rel="noopener">${text}${icon('external', 'i--sm')}</a>`;
  const STEPS = {
    1: () => `<p>Open Telegram en zoek <b>@BotFather</b> (met het blauwe vinkje).</p>${link('https://t.me/BotFather', 'Open BotFather')}${next('Volgende')}`,
    2: () => `<p>Stuur ${code('/newbot')}. Kies een naam, bijvoorbeeld Mijn PhoneDeals. Kies daarna een gebruikersnaam die eindigt op ${code('bot')}.</p>${next('Volgende', primary)}`,
    3: () => `<p>BotFather stuurt je een code zoals ${code('123456789:AAE...')}. Kopieer die en plak ze hier.</p>
      <div class="field"><label class="field-label" for="tgToken">Code van BotFather</label><div class="field-box"><input id="tgToken" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="tgWarn tgError"></div>
      <p class="auth-small" id="tgWarn">Deel deze code met niemand anders: wie ze heeft, kan je bot gebruiken.</p></div>${next('Controleer', primary)}`,
    4: () => `<p>Open je bot en tik op Start.</p>${link(httpsUrl(me.user.telegram.link), 'Open je bot')}${next('Ik heb op Start getikt')}`,
    5: () => `<p>Gelukt! Je krijgt een bericht bij elke nieuwe deal vanaf ${eur(me.user.settings.alertMinProfit)} winst.</p>${next('Klaar', primary)}`,
  };
  let step = 1;

  function show(n, focus = true) {
    step = n;
    el.innerHTML = `<h2 tabindex="-1">${n === 5 ? 'Telegram is gekoppeld' : `Telegram instellen: ${n} van 4`}</h2>
      <form novalidate>${STEPS[n]()}<p class="auth-error bad" id="tgError" role="alert"></p></form>
      ${n === 5 ? '' : `<div class="auth-links"><button type="button" class="btn btn--ghost" data-back>Terug</button><button type="button" class="btn btn--ghost" data-quit>${quit}</button></div>`}`;
    if (focus) el.querySelector('h2').focus();
    onStep?.(n);
  }
  function refuse(text) {
    const field = el.querySelector('input');
    setText(el.querySelector('.auth-error'), text);
    field?.setAttribute('aria-invalid', 'true');
    field?.focus();
  }
  el.addEventListener('click', e => {
    if (e.target.closest('[data-quit]')) onQuit();
    else if (e.target.closest('[data-back]')) if (step === 1) onBack(); else show(step - 1);
  });
  el.addEventListener('submit', e => {
    e.preventDefault();
    const at = step, error = el.querySelector('.auth-error'), field = el.querySelector('input');
    if (at === 5) return onDone();
    if (at < 3) return show(at + 1);
    busy(e.submitter ?? el.querySelector('[type="submit"]'), async () => {
      setText(error, '');
      field?.removeAttribute('aria-invalid');
      const token = field?.value.trim();
      if (field) field.value = ''; // the code is a key to the bot: it does not stay on screen
      const { error: code } = at === 4 ? await send('/app/telegram/check', { timeout: 60e3 }) : token ? await send('/app/telegram', { body: { token }, timeout: 60e3 }) : { error: 'token' };
      if (!error.isConnected) return; // another step meanwhile
      if (!code) return show(at + 1);
      if (at === 4 && code === 'token') { // revoked meanwhile: the server has forgotten this bot
        me.user.telegram = { state: 'off' };
        show(3);
        return refuse('Deze code werkt niet meer. Vraag BotFather om een nieuwe en plak ze hier.');
      }
      refuse(token === '' ? 'Plak hier de code van BotFather.' : errorText(code));
    });
  });
  return { el, show };
}

const LINK = '/app/messages/link';
const LINK_TEXT = {
  waiting: 'Log in bij 2dehands in het venster dat op deze pc openging. Dit scherm gaat vanzelf verder.',
  closed: 'Het venster is gesloten voor je was ingelogd. Probeer het opnieuw.',
  timeout: 'Het inloggen duurde langer dan 10 minuten. Probeer het opnieuw.',
  busy: 'Iemand anders is nu aan het verbinden. Probeer het over enkele minuten opnieuw.',
  blocked: '2dehands laat ons even niet toe. Probeer het over een kwartier opnieuw.',
  browser: 'We vinden Microsoft Edge niet op deze pc. Installeer Edge en probeer het opnieuw.',
  here: 'Verbinden kan alleen op de pc waar PhoneDeals draait. Daarna werken je chats ook op dit toestel.',
};
// Linking the 2dehands account: button, waiting for the login window, what went wrong. primary = class of the main button,
// second = a button to put under it instead of "Stoppen", onLinked runs after the `inbox` event. stop() closes a waiting window.
export function linkSetup({ primary, second, onLinked }) {
  if (!account().here) return { el: node(`<p class="link-setup">${LINK_TEXT.here}</p>`), stop() {} };
  const el = node(`<div class="link-setup"><p class="link-status" role="status"></p>
    <button type="button" class="btn ${primary}">${icon('refresh', 'i--sm')}Verbind met 2dehands</button>
    <p class="link-privacy">Je logt in op 2dehands zelf: je wachtwoord zien we niet. Je sessie staat op de pc waar PhoneDeals draait, dus de beheerder van die pc kan erbij. 2dehands staat geautomatiseerd gebruik zonder toestemming niet toe en kan je account beperken.</p></div>`);
  const go = el.querySelector('button'), quit = second ?? node('<button type="button" class="btn" hidden>Stoppen</button>');
  go.after(quit);
  let waiting = false, wake;
  const say = text => setText(el.querySelector('.link-status'), text);
  const stop = async () => {
    if (!waiting) return;
    waiting = false;
    say('');
    await send(LINK, { method: 'DELETE' });
    wake?.();
  };
  if (!second) quit.onclick = stop;

  const follow = first => busy(go, async () => {
    let { code, answer } = first, missed = 0;
    if (code) return say(LINK_TEXT[code] ?? errorText(code));
    waiting = true;
    if (!second) quit.hidden = false;
    while (answer.state === 'waiting') {
      if (waiting) say(LINK_TEXT.waiting);
      await new Promise(r => { wake = r; setTimeout(r, 2000); });
      if (!el.isConnected || !waiting) break;
      const next = await ask(LINK);
      if (!next.code) { answer = next.answer; missed = 0; } else if (++missed === 5) { answer = {}; say(errorText(next.code)); }
    }
    if (!second) { if (document.activeElement === quit) go.focus(); quit.hidden = true; }
    if (!waiting || !el.isConnected) return;
    waiting = false;
    if (answer.state === 'linked') { say(''); setLinked(true); onLinked?.(); } else if (answer.state) say(LINK_TEXT[answer.state] ?? '');
  });
  go.onclick = async () => follow(await ask(LINK, { method: 'POST', body: {} }));
  ask(LINK).then(now => { if (now.answer?.state === 'waiting') follow(now); }); // the page was loaded again meanwhile
  return { el, stop };
}
