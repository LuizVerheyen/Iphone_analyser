// Shared filter bar, chips and the mobile filter sheet. Nodes are made once and only patched after that,
// so an update never closes an open select or throws away what is being typed.
import { state, data, setFilter, clearFilters, selectors, TABS, SORTS, RIDES, TYPED } from './state.js';
import { esc, eur, dayLabel, plural } from './format.js';
import { node, icon, segmented, setText, createSheet, emptyState } from './ui.js';
import { mode } from './session.js';
import { themeControl } from './theme.js';

const optionsHtml = list => list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
const select = (key, label, name, list) => node(`<label class="field field--${key}"><span class="field-label">${label}</span><span class="field-box">${icon(name, 'i--sm')}<select data-filter="${key}">${optionsHtml(list)}</select>${icon('chevron-down', 'i--sm field-caret')}</span></label>`);
const number = (key, label, name, placeholder) => node(`<label class="field field--${key}"><span class="field-label">${label}</span><span class="field-box">${icon(name, 'i--sm')}<input type="text" inputmode="numeric" data-filter="${key}" placeholder="${placeholder}" autocomplete="off" enterkeyhint="done"></span></label>`);

let tabs, controls, fields, search, sort, button, foot, newToday, sheet, timer;
const typing = new Set(); // text fields with text that is not applied yet

export function mountFilters(root) {
  tabs = segmented({ label: 'Toon', value: state.view, options: TABS.map(([value, label]) => ({ value, label, count: '' })), onChange: view => setFilter({ view }) });
  fields = node('<div class="filter-fields"></div>');
  fields.append(select('model', 'Model', 'phone', [['', 'Alle modellen']]), number('period', 'Laatste dagen', 'calendar', 'Laatste n dagen'), select('minProfit', 'Minimumwinst', 'euro', [['', 'Elke winst']]),
    number('maxPrice', 'Max. vraagprijs', 'tag', 'Max. prijs'), select('maxMin', 'Maximale rijtijd', 'car', RIDES), select('from', 'Vanaf', 'pin', [['any', 'vanaf elk adres']]));
  search = node(`<label class="field field--search"><span class="field-label">Zoeken in titel</span><span class="field-box">${icon('search', 'i--sm')}<input type="search" data-filter="q" placeholder="Zoek in titel" autocomplete="off" enterkeyhint="search" aria-keyshortcuts="/"><kbd class="kbd" aria-hidden="true">/</kbd></span></label>`);
  sort = select('sort', 'Sorteren', 'sort', SORTS);
  button = node(`<button type="button" class="btn" id="openFilters" aria-haspopup="dialog">${icon('filter', 'i--sm')}Filters<span class="badge" hidden></span></button>`);
  controls = Object.fromEntries([...fields.querySelectorAll('select, input'), search.querySelector('input'), sort.querySelector('select')].map(c => [c.dataset.filter, c]));

  const bar = node('<div class="filter-bar"><div class="filter-tabs"></div></div>');
  bar.firstElementChild.append(tabs.el);
  bar.append(fields, search, sort, button);
  foot = node('<div class="filter-foot"><button type="button" class="btn" id="newToday" aria-pressed="false">Nieuw vandaag</button><span class="muted num" id="resultCount" aria-live="polite"></span><span class="muted" id="filterNote" hidden>Minimumwinst geldt niet bij Biedkansen: de eindprijs is nog niet bekend.</span><span class="filter-chips"></span></div>');
  newToday = foot.firstElementChild;
  newToday.onclick = () => setFilter({ newToday: !state.newToday });
  root.append(bar, foot);

  for (const [key, c] of Object.entries(controls)) if (!TYPED[key]) c.addEventListener('change', () => setFilter({ [key]: c.value }));
  // One timer for all text fields: it applies every field with new text, so typing in one never drops another.
  const apply = () => {
    clearTimeout(timer);
    const patch = Object.fromEntries([...typing].map(key => [key, TYPED[key](controls[key].value)]));
    typing.clear();
    setFilter(patch);
  };
  const wait = key => { typing.add(key); clearTimeout(timer); timer = setTimeout(apply, 200); };
  controls.q.addEventListener('input', () => wait('q'));
  for (const key of ['period', 'maxPrice']) {
    const c = controls[key], parse = TYPED[key];
    const show = text => {
      if (c.value === text) return;
      const caret = Math.max(0, c.selectionStart - c.value.length + text.length);
      c.value = text;
      if (c === document.activeElement) c.setSelectionRange(caret, caret);
    };
    c.addEventListener('input', e => {
      // A typed "," or "." stays until the field is left: without it the decimals of "250,50" would become 25050.
      const typed = !/^insertFrom/.test(e.inputType) && /[.,]/.test(c.value);
      show(typed ? c.value.replace(/[^\d.,]/g, '').slice(0, 9) : parse(c.value));
      wait(key);
    });
    // Not "change": browsers can skip it after a script has set the value.
    const done = () => { show(parse(c.value)); if (c.value !== state[key]) { typing.add(key); apply(); } };
    c.addEventListener('blur', done);
    c.addEventListener('keydown', e => { if (e.key === 'Enter') done(); });
  }
  button.onclick = openFilterSheet;
  matchMedia('(width < 641px), (height < 500px) and (orientation: landscape)').addEventListener('change', () => sheet?.close());
  updateFilters();
}

// The same controls move into the sheet and back, so there is only one set to keep in sync.
export function openFilterSheet() {
  if (!sheet) {
    sheet = createSheet({ title: 'Filters', onClosed: () => { search.before(fields); search.after(sort); } });
    const looks = node('<div class="sheet-section"><span class="field-label">Thema</span></div>');
    looks.append(themeControl());
    const show = node('<button type="button" class="btn btn--primary" style="flex:1"></button>');
    show.onclick = sheet.close;
    sheet.body.append(looks);
    sheet.foot.append(node('<button type="button" class="btn" data-clear="all">Wissen</button>'), show);
  }
  if (!sheet.isOpen) sheet.body.prepend(fields, sort);
  updateFilters();
  sheet.open(button);
}

export function updateFilters() {
  if (data) {
    const models = [...new Map(data.listings.filter(l => l.model).map(l => [l.model, l.modelLabel]))]
      .sort(([a], [b]) => parseFloat(b) - parseFloat(a) || a.localeCompare(b));
    fill(controls.model, [['', 'Alle modellen'], ...models]);
    // The two limits from the settings, then round steps; a saved value outside the list stays selectable.
    const steps = new Set([data.config.minProfit, data.config.alertMinProfit, 150, 200, 300, +state.minProfit]);
    fill(controls.minProfit, [['', 'Elke winst'], ...[...steps].filter(n => n > 0).sort((a, b) => a - b).map(n => [String(n), `≥ ${eur(n)}`])]);
    const homes = data.config.homes;
    const all = homes.join(' of ');
    fill(controls.from, [['any', mode === 'online' && all.length > 40 ? 'vanaf elk adres' : `vanaf ${all}`], ...homes.map(h => [h, `vanaf ${h}`])]);
    // Without places there is no travel time to filter or sort on.
    controls.maxMin.closest('.field').hidden = !homes.length;
    fill(controls.sort, homes.length ? SORTS : SORTS.filter(([v]) => v !== 'ride'));
  }
  for (const [key, c] of Object.entries(controls)) {
    if (typing.has(key) || (TYPED[key] && c === document.activeElement)) continue;
    if (c.value !== state[key]) c.value = state[key];
  }
  controls.from.closest('.field').hidden = !state.maxMin || (mode === 'online' && data?.config.homes.length === 1);
  for (const [v] of TABS) tabs.count(v, data ? selectors.tab(v).length : '');
  tabs.set(state.view); // after the counts: it measures
  newToday.setAttribute('aria-pressed', state.newToday);
  newToday.classList.toggle('btn--primary', state.newToday);

  const active = activeFilters();
  const inSheet = active.filter(f => ['model', 'period', 'minProfit', 'maxPrice', 'maxMin'].includes(f.key)).length;
  const badge = button.querySelector('.badge');
  badge.hidden = !inSheet;
  setText(badge, String(inSheet));
  const total = data ? plural(selectors.filtered().length, 'advertentie', 'advertenties') : '';
  setText(foot.querySelector('#resultCount'), total);
  foot.querySelector('#filterNote').hidden = !(state.minProfit && state.view === 'bids');
  if (sheet) setText(sheet.foot.lastElementChild, `Toon ${total}`);
  updateChips(active);
}
const filled = new WeakMap(); // select -> the options it has now
function fill(control, list) {
  const html = optionsHtml(list);
  if (filled.get(control) === html) return;
  filled.set(control, html);
  control.innerHTML = html;
}

// [{ key, label, off }] of every filter that hides ads. off = set, but not applied on this tab.
export function activeFilters() {
  const list = [];
  if (state.newToday) list.push({ key: 'newToday', label: 'Nieuw vandaag' });
  if (state.day) list.push({ key: 'day', label: `Dag: ${dayLabel(state.day)}` });
  if (state.model) list.push({ key: 'model', label: data?.listings.find(l => l.model === state.model)?.modelLabel ?? state.model });
  if (state.period) list.push({ key: 'period', label: `Geplaatst: ${state.period === '1' ? 'vandaag' : `laatste ${state.period} dagen`}` });
  if (state.minProfit) list.push({ key: 'minProfit', label: `Winst ≥ ${eur(+state.minProfit)}`, off: state.view === 'bids' });
  if (state.maxPrice) list.push({ key: 'maxPrice', label: `Vraagprijs ≤ ${eur(+state.maxPrice)}` });
  if (state.maxMin) list.push({ key: 'maxMin', label: `≤ ${state.maxMin} min${state.from === 'any' ? '' : ` vanaf ${state.from}`}` });
  if (state.q.trim()) list.push({ key: 'q', label: `“${state.q.trim()}”` });
  return list;
}
let chipsHtml = '';
function updateChips(active) { // "new today" has no chip: its button shows it
  const html = active.filter(f => f.key !== 'newToday').map(f => `<span class="chip ${f.off ? 'chip--off' : ''}"><span>${esc(f.label)}</span><button type="button" data-clear="${f.key}" aria-label="Filter ${esc(f.label)} wissen">${icon('close', 'i--sm')}</button></span>`).join('')
    + (active.length > 1 ? '<button type="button" class="btn btn--ghost" data-clear="all">Alles wissen</button>' : '');
  if (html === chipsHtml) return;
  chipsHtml = html;
  const box = foot.querySelector('.filter-chips');
  const hadFocus = box.contains(document.activeElement);
  box.innerHTML = html;
  if (hadFocus) (box.querySelector('button') ?? tabs.el.querySelector('input:checked')).focus({ preventScroll: true });
}

// "No results" for any view: says what is filtered out, with one button to clear it.
export function noResults() {
  const active = activeFilters().filter(f => !f.off);
  const tab = TABS.find(([v]) => v === state.view)[1];
  const title = 'Geen advertenties gevonden';
  if (active.length) return emptyState({ title, text: `Filters in ${tab}: ${active.map(f => f.label).join(', ')}.`, button: { label: 'Filters wissen', attr: 'data-clear="all"' } });
  return emptyState({ title, text: `Er staat nu niets in ${tab}.`, button: state.view === 'all' ? null : { label: 'Toon alle advertenties', attr: 'data-clear="tab"' } });
}

document.addEventListener('click', e => {
  const key = e.target.closest?.('[data-clear]')?.dataset.clear;
  if (!key) return;
  if (key === 'all') { clearTimeout(timer); typing.clear(); }
  for (const k in TYPED) if (key === k || key === 'all') controls[k].value = '';
  if (key === 'all') clearFilters();
  else if (key === 'tab') setFilter({ view: 'all' });
  else setFilter({ [key]: key === 'day' ? null : '' });
});
