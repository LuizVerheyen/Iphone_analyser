// The start-up steps after signing up: name, places, Telegram and, where the server has it, the chats of 2dehands. Every step can be skipped; the app loads behind them.
import { esc } from './format.js';
import { busy, icon, node, setText, stylesheet } from './ui.js';
import { booted, logo } from './boot.js';
import { me, saveSettings } from './session.js';
import { errorText, homesEditor, linkSetup, telegramSetup } from './settings.js';

const KEY = 'phonedeals-stap'; // where the user was: an iPhone may drop the app while they are in Telegram
const forgetStep = () => { try { localStorage.removeItem(KEY); } catch { /* storage blocked */ } };
const remember = (step, telegram = 0) => { try { localStorage.setItem(KEY, JSON.stringify({ step, telegram })); } catch { /* storage blocked */ } };
const count = () => me.user.messages ? 4 : 3;
function resume() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* storage blocked */ }
  if (saved?.step === 4) return { step: count(), telegram: 0 }; // Telegram was answered already
  const { state } = me.user.telegram;
  if (state !== 'off') return { step: 3, telegram: state === 'on' ? 5 : 4 };
  return { step: [1, 2, 3].includes(saved?.step) ? saved.step : 1, telegram: [1, 2, 3].includes(saved?.telegram) ? saved.telegram : 0 };
}

let root, homes, done;

export async function openSteps({ onDone }) {
  done = onDone;
  await stylesheet('/css/account.css');
  if (!me) return; // the session ended meanwhile
  homes = homesEditor();
  const saved = me.user.settings.homes;
  homes.set(saved.length ? saved : [{}]);
  root = node('<main class="auth"></main>');
  document.body.append(root);
  document.body.dataset.screen = 'steps';
  const { step, telegram } = resume();
  if (step === 3 && telegram) instructions(telegram); else show(step);
}

// The frame: icon, "Stap n van 3" (or 4), heading, then `body`. nav: buttons under it, [label, fn].
function frame(n, title, body, nav = []) {
  document.title = `Stap ${n} van ${count()} · PhoneDeals`;
  root.innerHTML = `<div class="auth-col"><div class="auth-brand"><span>PhoneDeals</span></div>
    <p class="auth-step">Stap ${n} van ${count()}</p><h1 tabindex="-1">${title}</h1><div></div>
    <div class="auth-links">${nav.map(([label]) => `<button type="button" class="btn btn--ghost">${label}</button>`).join('')}</div></div>`;
  root.querySelector('.auth-brand').prepend(logo);
  root.querySelector('h1 + div').replaceWith(...body);
  root.querySelectorAll('.auth-col > .auth-links > button').forEach((b, i) => { b.onclick = nav[i][1]; });
  scrollTo(0, 0);
  booted().then(() => root.querySelector('h1')?.focus({ preventScroll: true }));
}
const para = text => node(`<p class="auth-text">${text}</p>`);
function form(content, onSubmit) {
  const el = node(`<form novalidate><p class="auth-error bad" role="alert" id="stepError"></p><button class="btn auth-go">${icon('refresh', 'i--sm')}Volgende</button></form>`);
  el.prepend(content);
  const fail = text => setText(el.querySelector('.auth-error'), text);
  el.onsubmit = e => { e.preventDefault(); busy(el.querySelector('.auth-go'), async () => { fail(''); await onSubmit(fail); }); };
  return el;
}

function show(n) {
  remember(n);
  const { name } = me.user.settings;
  if (n === 1) {
    const field = node(`<div class="field"><label class="field-label" for="stepName">Naam</label><div class="field-box"><input id="stepName" value="${esc(name)}" maxlength="40" autocomplete="given-name" aria-describedby="stepError"></div></div>`);
    const el = form(field, async fail => {
      const typed = field.querySelector('input').value.trim();
      if (typed !== name) {
        const { error } = await saveSettings({ name: typed });
        if (error) return fail(errorText(error));
      }
      if (el.isConnected) show(2);
    });
    frame(1, 'Hoe heet je?', [el], [['Overslaan', () => show(2)]]);
  } else if (n === 2) {
    const el = form(homes.el, async fail => {
      const list = homes.read();
      if (!list) return;
      const same = JSON.stringify(list) === JSON.stringify(me.user.settings.homes.map(({ name, street, postcode, country }) => ({ name, street, postcode, country })));
      if (!same) {
        const answer = await saveSettings({ homes: list });
        if (!el.isConnected) return;
        if (homes.refused(answer)) return;
        if (answer.error) return fail(errorText(answer.error));
        const saved = me.user.settings.homes;
        homes.set(saved);
        if (saved.some(h => h.exact === false)) return homes.el.querySelector('.place-note:not(:empty)').scrollIntoView({ block: 'center' }); // read this first, the next click goes on
      }
      show(3);
    });
    frame(2, 'Waar vertrek je?', [para('Zo berekenen we de afstand en rijtijd tot elke deal. Je kan tot 5 plaatsen toevoegen, of dit overslaan.'), el], [['Terug', () => show(1)], ['Overslaan', () => show(3)]]);
  } else if (n === 3) {
    const yes = node('<button type="button" class="btn auth-go">Ja, stel in</button>'), no = node('<button type="button" class="btn auth-second">Nu niet</button>');
    yes.onclick = () => instructions({ off: 1, waiting: 4, on: 5 }[me.user.telegram.state]);
    no.onclick = afterTelegram;
    frame(3, 'Wil je meldingen via Telegram?', [yes, no], [['Terug', () => show(2)]]);
  } else showLink();
}
const afterTelegram = e => count() === 4 ? show(4) : finish(e);

function showLink() {
  let setup;
  const { linked, here } = me.user.messages, nav = [['Terug', () => { setup?.stop(); show(3); }]]; // no login window without a page that follows it
  const on = node(`<button type="button" class="btn auth-go">${linked ? 'Klaar' : 'Verder'}</button>`), no = node('<button type="button" class="btn auth-second">Nu niet</button>');
  on.onclick = finish;
  if (linked) return frame(4, 'Je 2dehands-chats staan klaar', [para('Je vindt ze onder Berichten.'), on], nav);
  setup = linkSetup({ primary: 'auth-go', second: no, onLinked: finish });
  no.onclick = e => { setup.stop(); finish(e); };
  frame(4, 'Wil je je 2dehands-chats hier zien?', [para('Lees en beantwoord ze in PhoneDeals. Dit is niet verplicht.'), setup.el, ...here ? [] : [on]], nav);
}

function instructions(n) {
  const setup = telegramSetup({ primary: 'auth-go', quit: 'Nu niet', onStep: at => { remember(3, at); scrollTo(0, 0); }, onBack: () => show(3), onQuit: afterTelegram, onDone: afterTelegram });
  frame(3, 'Meldingen via Telegram', [setup.el]);
  setup.show(n, false);
}

// Also when saving fails: the app is usable, and the steps come back at the next login.
async function finish(e) { // e: only from a button on the page itself
  const save = () => saveSettings({ onboarded: true });
  const button = e?.currentTarget ?? root.querySelector('.tg [type="submit"]');
  if (button) await busy(button, save); else await save();
  if (!root.isConnected || !me) return; // already closed, or the session ended
  forgetStep();
  root.remove();
  delete document.body.dataset.screen;
  done();
}
