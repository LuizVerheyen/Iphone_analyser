// The shell: routes, status, refresh and keyboard. Views are loaded on their first visit.
import { data, status, subscribe, load, scrape, selectors } from './state.js';
import { ago } from './format.js';
import { viewTransition } from './anim.js';
import { announce, errorState, hideToast, slideTo, toast } from './ui.js';
import { themeControl } from './theme.js';
import { mountFilters, updateFilters } from './filters.js';

const $ = id => document.getElementById(id);
const ROUTES = {
  deals: { title: 'Deals', load: () => import('./deals.js') },
  kaart: { title: 'Kaart', load: () => import('./map.js') },
  analyse: { title: 'Analyse', load: () => import('./stats.js') },
};
const views = {}; // name -> { name, el, mod, mounted, broken, stale, scroll }
let current = null, token = 0, shown = null;

// The address is the only source of truth: #/<view>?ad=<id>&<anything the view itself understands>
function route() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { name: Object.hasOwn(ROUTES, path) ? path : 'deals', params: new URLSearchParams(query) };
}
const address = (name, params) => `#/${name}${String(params) && `?${params}`}`;

async function follow() {
  const { name, params } = route();
  if (location.hash.split('?')[0] !== `#/${name}`) history.replaceState(null, '', `#/${name}`); // empty or unknown address
  params.delete('ad');
  if (address(name, params) !== shown) {
    shown = address(name, params);
    await showView(name, params);
  }
  await syncAd();
}

async function showView(name, params) {
  const mine = ++token;
  const { title, load: loadModule } = ROUTES[name];
  const link = $('nav').querySelector(`[data-route="${name}"]`);
  $('nav').querySelectorAll('a').forEach(a => a === link ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  slideTo($('nav'), link);
  document.title = `${title} · PhoneDeals`;
  $('viewTitle').textContent = title;

  const view = views[name] ??= { name, el: $(`view-${name}`), mod: null, mounted: false, broken: false, stale: true, scroll: 0 };
  try { view.mod ??= await loadModule(); } catch (e) { console.error(e); }
  if (mine !== token) return; // a later click won
  const swap = () => {
    if (mine !== token) return;
    const from = current;
    current = view;
    if (from !== view) {
      if (from) { from.scroll = scrollY; call(from, 'hide'); from.el.hidden = true; }
      document.body.dataset.route = name;
      view.el.hidden = false;
    }
    if (!view.mod) fail(view);
    else if (!view.mounted && !view.broken) view.mounted = call(view, 'mount', view.el);
    refreshView();
    call(view, 'show', params);
    if (from !== view) scrollTo(0, view.scroll);
  };
  return current && current !== view ? viewTransition(swap) : swap();
}
// One broken view must not take the shell down: it shows an error until the page is reloaded.
function call(view, method, ...args) {
  if (view.broken || !view.mod || (method !== 'mount' && !view.mounted)) return false;
  try { view.mod[method](...args); return true; } catch (e) { console.error(e); view.broken = true; fail(view); return false; }
}
function fail(view) {
  view.el.innerHTML = errorState({ title: 'Dit onderdeel laadt niet', text: 'Herlaad de pagina om het opnieuw te proberen.', button: { label: 'Pagina herladen', attr: 'data-reload' } });
}
function refreshView() {
  if (!current?.stale || !data) return;
  current.stale = false;
  call(current, 'update');
}

// Detail panel. Opening adds ?ad=<id> to the address, so Back closes it. detail.js only opens, closes and says so.
let openAd = null, waiting = false;
async function syncAd() {
  const wanted = route().params.get('ad');
  waiting = wanted !== null && !data;
  if (wanted === openAd || waiting) return;
  if (wanted !== null && !selectors.byId(wanted)) { toast('Deze advertentie is niet meer bekend.'); return dropAd(); }
  try {
    const detail = await import('./detail.js');
    if (route().params.get('ad') !== wanted) return; // the address moved on while the module loaded
    if (wanted !== null) detail.openDetail(wanted, {}); else detail.closeDetail();
  } catch (e) {
    console.error(e);
    toast('Het detailvenster laadt niet. Herlaad de pagina.');
    dropAd();
  }
}
function dropAd() {
  const { name, params } = route();
  if (!params.has('ad')) return;
  if (history.state?.ad) return history.back();
  params.delete('ad');
  history.replaceState(null, '', address(name, params));
}
document.addEventListener('detail:open', e => {
  const id = String(e.detail.id), swapped = openAd !== null;
  openAd = id;
  const { name, params } = route();
  if (params.get('ad') === id) return;
  params.set('ad', id);
  if (swapped) history.replaceState(history.state, '', address(name, params)); else history.pushState({ ad: true }, '', address(name, params));
});
document.addEventListener('detail:close', () => { openAd = null; dropAd(); });

// Status and refresh
const STATUS = {
  loading: () => ['Laden…', 'De advertenties worden geladen'],
  error: () => ['Offline', 'Server niet bereikbaar'],
  busy: () => ['Bezig…', 'Bezig met ophalen'],
  ok: () => data.lastScrape ? [ago(data.lastScrape), `Bijgewerkt om ${new Date(data.lastScrape).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })}`] : ['Geen data', 'Nog niet opgehaald'],
};
let before = 'loading';
function renderStatus() {
  const now = status(), [text, full] = STATUS[now](), dead = now === 'error' && !data;
  $('dot').dataset.status = now;
  if ($('statusText').textContent !== text) $('statusText').textContent = text;
  $('status').dataset.tip = full;
  $('refresh').setAttribute('aria-disabled', now === 'busy');
  $('refresh').setAttribute('aria-busy', now === 'busy');
  $('fatal').hidden = !dead;
  $('views').hidden = $('filters').hidden = dead;
  if (now === before) return;
  if (now === 'error') {
    if (data) toast('Server niet bereikbaar. Je ziet de laatst geladen advertenties.', { sticky: true, action: { label: 'Opnieuw', run: load } });
    else announce(full);
  } else {
    if (before === 'error') hideToast();
    if (now === 'busy') announce(full);
    else if (before !== 'loading') announce('Advertenties bijgewerkt');
  }
  before = now;
}
const SCRAPE = {
  cooldown: 'Er is net nog opgehaald. Probeer het over een paar minuten opnieuw.',
  failed: 'Ophalen lukt nu niet. Probeer het later opnieuw.',
  offline: 'Server niet bereikbaar. Ophalen lukt nu niet.',
};
let asking = false;
$('refresh').onclick = async () => {
  if (asking || status() === 'busy') return;
  asking = true;
  const result = await scrape();
  asking = false;
  if (SCRAPE[result]) toast(SCRAPE[result]);
};
$('fatal').innerHTML = errorState({ title: 'Server niet bereikbaar', text: 'Controleer of PhoneDeals draait op deze computer.' });
document.addEventListener('click', e => {
  if (e.target.closest?.('[data-retry]')) load();
  if (e.target.closest?.('[data-reload]')) location.reload();
});

// Keyboard
const typing = el => el.matches?.('input:not([type="radio"]), select, textarea, [contenteditable]');
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || document.querySelector('dialog:modal')) return;
  if (e.key === '/') { e.preventDefault(); $('filters').querySelector('input[type="search"]').focus(); return; }
  // On a Belgian AZERTY keyboard the 1 key gives "&", so look at the key itself as well.
  const n = /^[1-3]$/.test(e.key) ? e.key : !e.shiftKey && /^Digit([1-3])$/.exec(e.code)?.[1];
  if (n) location.hash = `#/${Object.keys(ROUTES)[n - 1]}`;
});
$('skip').onclick = () => $('main').focus();

// Start
subscribe(type => {
  renderStatus();
  if (type === 'status') return;
  updateFilters();
  for (const view of Object.values(views)) view.stale = true;
  refreshView();
  if (type === 'data' && waiting) syncAd();
});
history.scrollRestoration = 'manual'; // each view keeps its own position
addEventListener('hashchange', follow);
$('themeSlot').append(themeControl());
mountFilters($('filters'));
follow();
load();
setInterval(renderStatus, 30e3); // keeps "x min geleden" right
