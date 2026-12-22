// Login, sign-up, forgot and new password: one form at a time, in place of the whole app. Loaded only when needed.
import { esc } from './format.js';
import { busy, icon, node, setText, stylesheet } from './ui.js';
import { booted, logo } from './boot.js';
import { send } from './session.js';

const FIELDS = {
  email: { label: 'E-mailadres', type: 'email', autocomplete: 'email' },
  password: { label: 'Wachtwoord', type: 'password', autocomplete: 'current-password' },
  newPassword: { label: 'Wachtwoord', type: 'password', autocomplete: 'new-password', hint: 'Minstens 10 tekens' },
  repeat: { label: 'Herhaal wachtwoord', type: 'password', autocomplete: 'new-password' },
  invite: { label: 'Uitnodigingscode', type: 'text', autocomplete: 'off' },
};
const BACK = ['login', 'Terug naar inloggen'];
const FORMS = {
  login: { title: 'Inloggen', button: 'Inloggen', fields: ['email', 'password'], links: [['signup', 'Account maken'], ['forgot', 'Wachtwoord vergeten?']] },
  signup: { title: 'Account maken', button: 'Account maken', fields: ['email', 'newPassword', 'repeat', 'invite'], links: [BACK],
    small: 'We bewaren je e-mailadres en wat je invult, zoals je naam en vertrekplaatsen. De beheerder van PhoneDeals kan die gegevens bekijken en ophalen.' },
  forgot: { title: 'Wachtwoord vergeten', button: 'Stuur herstellink', fields: ['email'], links: [BACK] },
  reset: { title: 'Nieuw wachtwoord', button: 'Wachtwoord opslaan', fields: ['newPassword', 'repeat'], links: [BACK] },
};
// Error code -> [text, field]. The codes are those of docs/ONLINE.md.
const ERRORS = {
  login: ['E-mailadres of wachtwoord klopt niet.', 'password'],
  invite: ['Deze uitnodigingscode klopt niet.', 'invite'],
  email: ['Vul een geldig e-mailadres in.', 'email'],
  empty: ['Vul je wachtwoord in.', 'password'],
  password: ['Kies een wachtwoord van 10 tot 71 tekens.', 'newPassword'],
  repeat: ['De wachtwoorden zijn niet gelijk.', 'repeat'],
  exists: ['Er bestaat al een account met dit e-mailadres.', 'email'],
  token: ['Deze link werkt niet meer. Ga terug en kies "Wachtwoord vergeten?" voor een nieuwe.'],
  busy: ['Te veel pogingen. Probeer het later opnieuw.'],
  unavailable: ['De server antwoordt niet. Probeer het over enkele minuten opnieuw.'],
  other: ['Er ging iets mis. Probeer het later opnieuw.'],
};

let root, token, done;

// Opens the form `name`. onDone runs after logging in or signing up; the screen is gone by then.
export async function openLogin(name, options) {
  ({ token, onDone: done } = options);
  await stylesheet('/css/account.css');
  root = node('<main class="auth"></main>');
  document.body.append(root);
  document.body.dataset.screen = 'login';
  show(name);
}

const field = key => {
  const { label, type, autocomplete, hint } = FIELDS[key];
  return `<div class="field"><label class="field-label" for="auth-${key}">${label}</label>
    <div class="field-box"><input id="auth-${key}" name="${key}" type="${type}" autocomplete="${autocomplete}" autocapitalize="none" autocorrect="off" spellcheck="false" aria-describedby="${hint ? `hint-${key} ` : ''}authError">
      ${type === 'password' ? `<button type="button" class="btn btn--ghost btn--icon" data-show aria-pressed="false" aria-label="${label} tonen">${icon('eye')}</button>` : ''}</div>
    ${hint ? `<p class="auth-small" id="hint-${key}">${hint}</p>` : ''}</div>`;
};

function show(name, { notice = '', email = '', sent = false } = {}) {
  const { title, button, fields, links, small } = FORMS[name];
  document.title = `${title} · PhoneDeals`;
  root.innerHTML = `<div class="auth-col">
    <div class="auth-brand"><span>PhoneDeals</span></div>
    <h1 tabindex="-1">${title}</h1>
    ${notice ? `<p class="auth-text" role="status">${esc(notice)}</p>` : ''}
    ${sent ? '' : `<form novalidate>${fields.map(field).join('')}
      <p class="auth-error bad" id="authError" role="alert"></p>
      ${small ? `<p class="auth-small">${small}</p>` : ''}
      <button class="btn auth-go">${icon('refresh', 'i--sm')}${button}</button></form>`}
    <div class="auth-links">${links.map(([to, text]) => `<button type="button" class="btn btn--ghost" data-to="${to}">${text}</button>`).join('')}</div></div>`;
  root.querySelector('.auth-brand').prepend(logo);
  scrollTo(0, 0);
  booted().then(() => root.querySelector('h1')?.focus({ preventScroll: true })); // so a screen reader says where it is

  const form = root.querySelector('form'), inputs = form?.elements;
  if (inputs?.email) inputs.email.value = email;
  root.onclick = e => {
    const to = e.target.closest('[data-to]')?.dataset.to, eye = e.target.closest('[data-show]');
    if (to) return show(to, { email: inputs?.email?.value ?? email });
    if (!eye) return;
    const visible = eye.getAttribute('aria-pressed') !== 'true';
    eye.setAttribute('aria-pressed', visible);
    eye.innerHTML = icon(visible ? 'eye-off' : 'eye');
    eye.previousElementSibling.type = visible ? 'text' : 'password';
  };
  if (!form) return;

  const go = form.querySelector('.auth-go'), error = form.querySelector('.auth-error');
  form.onsubmit = e => {
    e.preventDefault();
    busy(go, async () => {
      fail('');
      const { email: mail = '', password, newPassword, repeat, invite } = Object.fromEntries(new FormData(form));
      const wrong = check(inputs, { mail, password, newPassword, repeat, invite });
      if (wrong) return fail(wrong);
      const body = { login: { email: mail, password }, signup: { email: mail, password: newPassword, invite: invite?.trim() }, forgot: { email: mail }, reset: { token, password: newPassword } }[name];
      const { error: code } = await send(`/app/${name}`, { body });
      if (!form.isConnected) return; // went to another form meanwhile
      if (code) return fail(code);
      if (name === 'forgot') return show('forgot', { email: mail, sent: true, notice: 'Als dit adres een account heeft, krijg je binnen enkele minuten een mail.' });
      if (name === 'reset') { token = null; return show('login', { notice: 'Je wachtwoord is gewijzigd. Log in met je nieuwe wachtwoord.' }); }
      if (name === 'signup') try { localStorage.removeItem('phonedeals-stap'); } catch { /* storage blocked */ } // a new account starts at step 1, see steps.js
      root.remove();
      delete document.body.dataset.screen;
      done();
    });
  };
  function fail(code) {
    const [text, key] = !code ? [''] : ERRORS[code] ?? ERRORS.other;
    for (const input of form.querySelectorAll('input')) input.setAttribute('aria-invalid', input.name === key);
    setText(error, text);
    inputs[key]?.focus();
  }
}

// What can be seen without the server. The server checks everything again.
function check(inputs, { mail, password, newPassword, repeat, invite }) {
  if (inputs.email && (!mail.trim() || !inputs.email.validity.valid)) return 'email';
  if (password === '') return 'empty';
  if (newPassword !== undefined && ([...newPassword].length < 10 || [...newPassword].length > 71)) return 'password';
  if (repeat !== undefined && repeat !== newPassword) return 'repeat';
  if (invite !== undefined && !invite.trim()) return 'invite';
  return '';
}
