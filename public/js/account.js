// The account sheet: name, places, profit limits, message templates, Telegram, 2dehands and logging out. Online only, loaded on the first click.
import { esc, eur } from './format.js';
import { busy, createSheet, icon, node, setText, stylesheet, toast } from './ui.js';
import { me, saveSettings, send } from './session.js';
import { reload } from './state.js';
import { errorText, homesEditor, linkSetup, telegramSetup, templatesEditor } from './settings.js';
import { account, place, PLACES, setLinked, setPlace } from './inbox.js';

let sheet, form, homes, templates, error, telegram, messages, shownLinked;

export async function openAccount(from, { onLogout }) {
  await stylesheet('/css/account.css');
  if (sheet?.isOpen) return;
  if (!sheet) build(onLogout);
  fill();
  renderTelegram();
  renderLink();
  sheet.body.scrollTop = 0;
  sheet.open(from);
}

const field = (name, label, attrs) => `<label class="field"><span class="field-label">${label}</span><span class="field-box"><input name="${name}" ${attrs} aria-describedby="accountError"></span></label>`;
const AMOUNT = 'type="number" inputmode="numeric" min="0" max="2000" step="1"';

function build(onLogout) {
  sheet = createSheet({ title: 'Account', side: true });
  sheet.el.classList.add('account');
  sheet.body.innerHTML = `<p class="muted account-email"></p>
    <form id="accountForm" novalidate>${field('name', 'Naam', 'maxlength="40" autocomplete="given-name"')}
      <section><h3>Vertrekplaatsen</h3></section>
      ${field('minProfit', 'Minimumwinst (€)', AMOUNT)}${field('alertMinProfit', 'Melding vanaf (€ winst)', AMOUNT)}
      <section><h3>Sjablonen</h3></section></form>
    <section class="account-telegram"></section>
    <section class="account-telegram" hidden><h3 tabindex="-1">Berichten</h3><div></div>
      <label class="field"><span class="field-label">Plaats van meldingen</span><span class="field-box"><select aria-describedby="placeHint">${PLACES.map(([v, label]) => `<option value="${v}" ${v === place ? 'selected' : ''}>${label}</option>`).join('')}</select>${icon('chevron-down', 'i--sm field-caret')}</span></label>
      <p class="auth-small" id="placeHint">Geldt voor dit toestel. Op een telefoon telt alleen boven of onder.</p></section>`;
  sheet.foot.innerHTML = `<p class="auth-error bad" id="accountError" role="alert"></p>
    <button class="btn btn--primary" form="accountForm">${icon('refresh', 'i--sm')}Opslaan</button><button type="button" class="btn" data-logout>${icon('refresh', 'i--sm')}Uitloggen</button>`;
  form = sheet.body.querySelector('form');
  homes = homesEditor();
  templates = templatesEditor();
  form.querySelectorAll('section').forEach((section, i) => section.append([homes, templates][i].el));
  error = sheet.foot.querySelector('.auth-error');
  [telegram, messages] = sheet.body.querySelectorAll('.account-telegram');
  messages.querySelector('select').onchange = e => setPlace(e.target.value);
  document.addEventListener('inbox', () => { if (sheet.isOpen && account()?.linked !== shownLinked) renderLink(messages.contains(document.activeElement)); });
  const save = sheet.foot.querySelector('.btn--primary'), out = sheet.foot.querySelector('[data-logout]');
  form.elements.minProfit.onchange = () => { // the server never keeps a message limit below the minimum profit
    const { minProfit, alertMinProfit } = form.elements;
    alertMinProfit.min = minProfit.value || 0;
    if (+alertMinProfit.value < +minProfit.value) alertMinProfit.value = minProfit.value;
  };
  form.onsubmit = e => { e.preventDefault(); busy(save, submit); };
  out.onclick = () => busy(out, async () => {
    const { error: code } = await send('/app/logout');
    if (code) fail('Uitloggen lukt nu niet. Probeer het later opnieuw.'); else onLogout();
  });
}

function fill() {
  const { email, settings } = me.user;
  setText(sheet.body.querySelector('.account-email'), email);
  for (const key of ['name', 'minProfit', 'alertMinProfit']) form.elements[key].value = settings[key];
  form.elements.alertMinProfit.min = settings.minProfit;
  homes.set(settings.homes);
  templates.set(settings.templates);
  fail('');
}
function fail(text, input) {
  for (const key of ['name', 'minProfit', 'alertMinProfit']) form.elements[key].setAttribute('aria-invalid', form.elements[key] === input);
  setText(error, text);
  input?.focus();
}

async function submit() {
  fail('');
  const list = homes.read();
  if (!list) return;
  const amounts = {};
  for (const key of ['minProfit', 'alertMinProfit']) {
    const input = form.elements[key], n = input.value === '' ? NaN : +input.value; // '' is also what a wrong number gives
    if (!Number.isInteger(n) || n < 0 || n > 2000) return fail('Vul een heel bedrag in van 0 tot 2000.', input);
    amounts[key] = n;
  }
  if (amounts.alertMinProfit < amounts.minProfit) return fail('Dit kan niet lager zijn dan je minimumwinst.', form.elements.alertMinProfit);
  const texts = templates.read();
  if (!texts) return;
  const answer = await saveSettings({ name: form.elements.name.value.trim(), homes: list, ...amounts, templates: texts });
  if (homes.refused(answer)) return;
  if (answer.error) return fail(errorText(answer.error));
  fill();
  if (!telegram.querySelector('.tg')) renderTelegram();
  toast('Instellingen opgeslagen.');
  reload(); // travel times and profit limits come from the server
  const note = sheet.body.querySelector('.place-note:not(:empty)');
  if (note) note.scrollIntoView({ block: 'center' }); else sheet.close();
}

// Telegram: what is set now, or the instructions.
function renderTelegram(focus) {
  const { state, bot } = me.user.telegram, amount = eur(me.user.settings.alertMinProfit);
  const [text, buttons] = {
    off: [`Krijg een bericht bij elke nieuwe deal vanaf ${amount} winst.`, [['Stel in', () => setup(1)]]],
    waiting: [`Je bot @${bot} is bijna klaar: je moet nog op Start tikken.`, [['Verder instellen', () => setup(4)], ['Stoppen', disconnect]]],
    on: [`Je krijgt een bericht via @${bot} bij elke nieuwe deal vanaf ${amount} winst.`, [['Uitzetten', disconnect]]],
  }[state];
  telegram.innerHTML = `<h3 tabindex="-1">Telegram</h3><p class="auth-text">${esc(text)}</p><div class="account-buttons">${buttons.map(([label]) => `<button type="button" class="btn">${icon('refresh', 'i--sm')}${label}</button>`).join('')}</div><p class="auth-error bad" role="alert"></p>`;
  telegram.querySelectorAll('button').forEach((b, i) => { b.onclick = () => buttons[i][1](b); });
  if (focus) telegram.querySelector('h3').focus();
}
function setup(n) {
  const back = () => renderTelegram(true);
  const steps = telegramSetup({ primary: 'btn--primary', quit: 'Later', onBack: back, onQuit: back, onDone: back });
  telegram.replaceChildren(node('<h3>Telegram</h3>'), steps.el);
  steps.show(n);
}
const disconnect = button => busy(button, async () => {
  const { error: code } = await send('/app/telegram', { method: 'DELETE' });
  if (code) setText(telegram.querySelector('.auth-error'), errorText(code)); else renderTelegram(true);
});

// 2dehands: linked or not. The place of the notifications under it stays as it is.
function renderLink(focus) {
  messages.hidden = !account();
  if (!account()) return;
  const host = messages.querySelector('h3 + div');
  shownLinked = account().linked;
  if (shownLinked) {
    host.innerHTML = `<p class="auth-text">Je 2dehands-account is verbonden.</p><div class="account-buttons"><button type="button" class="btn">${icon('refresh', 'i--sm')}Ontkoppelen</button></div><p class="auth-error bad" role="alert"></p>`;
    const button = host.querySelector('button');
    button.onclick = () => busy(button, async () => {
      const { error: code } = await send('/app/messages/link', { method: 'DELETE' });
      if (code) setText(host.querySelector('.auth-error'), errorText(code)); else { setLinked(false); renderLink(true); }
    });
  } else host.replaceChildren(node('<p class="auth-text">Lees en beantwoord je chats van 2dehands in PhoneDeals.</p>'), linkSetup({ primary: 'btn--primary' }).el);
  if (focus) messages.querySelector('h3').focus();
}
