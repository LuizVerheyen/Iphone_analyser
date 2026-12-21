// Filters, data and everything derived from them. No DOM.
import { bestRide } from './format.js';

const STORE = 'iphone-deals-filters'; // same key as the old page, so saved filters survive
export const TABS = [['deals', 'Goede deals'], ['bids', 'Biedkansen'], ['broken', 'Kapot'], ['working', 'Werkend'], ['all', 'Alles']];
export const SORTS = [['profit', 'Hoogste winst'], ['posted', 'Nieuwste eerst'], ['price', 'Laagste prijs'], ['ride', 'Dichtstbij']];
export const RIDES = [['', 'Elke afstand'], ['20', '≤ 20 min'], ['30', '≤ 30 min'], ['45', '≤ 45 min'], ['60', '≤ 1 uur'], ['90', '≤ 1,5 uur']];

const DEFAULTS = { view: 'deals', model: '', maxMin: '', from: 'any', q: '', sort: 'profit', minProfit: '', day: null };
const oneOf = list => v => list.some(([k]) => k === v);
const text = v => typeof v === 'string';
const VALID = {
  view: oneOf(TABS), sort: oneOf(SORTS), maxMin: oneOf(RIDES), model: text, from: text, q: text,
  minProfit: v => text(v) && /^\d{0,5}$/.test(v),
  day: v => v === null || (text(v) && /^\d{4}-\d\d-\d\d$/.test(v)),
};
// Unknown keys and impossible values are dropped, so a corrupt or old saved state cannot break the page.
const clean = patch => Object.fromEntries(Object.keys(DEFAULTS).filter(k => patch && Object.hasOwn(patch, k) && VALID[k](patch[k])).map(k => [k, patch[k]]));
function saved() {
  try { return { ...clean(JSON.parse(localStorage.getItem(STORE))), day: null }; } catch { return {}; }
}

export const state = { ...DEFAULTS, ...saved() };
export let data = null;       // last good answer of /api/data
export let loadError = false; // true from a failed load until the next good one
export const status = () => loadError ? 'error' : !data ? 'loading' : data.running ? 'busy' : 'ok';

const subscribers = new Set();
export function subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); }
function emit(type) {
  memo = {};
  for (const fn of subscribers) try { fn(type); } catch (e) { reportError(e); } // one broken view must not stop the others
}

export function setFilter(patch) {
  Object.assign(state, clean(patch));
  const { day, ...keep } = state;
  try { localStorage.setItem(STORE, JSON.stringify(keep)); } catch { /* storage full or blocked: filters still work this visit */ }
  emit('filter');
}
export const clearFilters = () => setFilter({ model: '', maxMin: '', q: '', minProfit: '', day: null });

// Loading: one request at a time and one timer, fast while the server scrapes.
let inflight = null, timer;
export const load = () => inflight ??= request().finally(() => { inflight = null; schedule(); });
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(load, data?.running ? 5e3 : 5 * 60e3);
}
async function request() {
  try {
    const res = await fetch('/api/data', { signal: AbortSignal.timeout(30e3) });
    const json = res.ok ? await res.json() : null;
    if (!Array.isArray(json?.listings)) throw new Error(`/api/data: ${res.status}`);
    data = json;
    loadError = false;
  } catch {
    loadError = true;
    return emit('status');
  }
  if (state.from !== 'any' && !data.config.homes.includes(state.from)) state.from = 'any';
  if (state.model && data.listings.length && !data.listings.some(l => l.model === state.model)) state.model = '';
  emit('data');
}
// -> 'started' | 'cooldown' | 'failed' | 'offline'
export async function scrape() {
  let res;
  try { res = await fetch('/api/scrape', { method: 'POST' }); } catch { return 'offline'; }
  if (res.status === 429) return 'cooldown';
  if (!res.ok) return 'failed';
  if (data) { data.running = true; emit('status'); schedule(); } else load();
  return 'started';
}

// Derived lists, computed once per change. Callers must not sort or edit them in place.
let memo = {};
const once = (key, fn) => memo[key] ??= fn();

// Still online: seen in the last full scrape, which takes up to 15 minutes.
export const isLive = l => !data.lastScrape || Date.parse(l.lastSeen) > Date.parse(data.lastScrape) - 15 * 60e3;
const inView = {
  deals: l => l.deal, bids: l => l.bidChance, broken: l => l.damage.broken, working: l => !l.damage.broken, all: () => true,
};
function rideOk(l) {
  if (!state.maxMin) return true;
  const homes = state.from === 'any' ? Object.keys(l.rides) : [state.from];
  return homes.some(h => l.rides[h] && l.rides[h].min <= +state.maxMin);
}
// Bids never have a profit, so the minimum would always empty that tab: it does not apply there.
const profitOk = (l, view) => !state.minProfit || view === 'bids' || (l.profit != null && l.profit >= +state.minProfit);
const rideMin = l => bestRide(l)?.min ?? 1e9;
const newest = (a, b) => b.posted.localeCompare(a.posted) || b.firstSeen.localeCompare(a.firstSeen);
const sorters = {
  profit: (a, b) => (b.profit ?? -1e9) - (a.profit ?? -1e9) || newest(a, b), // no profit (bids): newest first
  posted: newest,
  price: (a, b) => (a.price || 1e9) - (b.price || 1e9),
  ride: (a, b) => rideMin(a) - rideMin(b),
};
// Model, travel time and search: what the tab counts are based on.
const base = () => once('base', () => {
  const q = state.q.trim().toLowerCase();
  return selectors.live().filter(l => (!state.model || l.model === state.model) && rideOk(l) && (!q || l.title.toLowerCase().includes(q)));
});

export const selectors = {
  live: () => once('live', () => data ? data.listings.filter(isLive) : []),
  inTab: (list, view) => list.filter(inView[view]),
  tab: (view = state.view) => once(`tab:${view}`, () => selectors.inTab(base(), view).filter(l => profitOk(l, view))),
  filtered: () => once('filtered', () => selectors.tab().filter(l => !state.day || l.posted === state.day).sort(sorters[state.sort])),
  byId: id => once('ids', () => new Map((data?.listings ?? []).map(l => [String(l.id), l]))).get(String(id)) ?? null,
};
