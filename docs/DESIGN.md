# PhoneDeals: design and frontend contract

Dashboard for people who resell repaired iPhones: one user on the own PC, or several with an account online (`docs/ONLINE.md`). UI language: Dutch (Belgium). Name in the UI: **PhoneDeals**.
Repo, folder, Windows task and database keep their old names.

## Hard rules

- Vanilla JS (ES modules), no build step, no framework. Only `maplibre-gl` and `motion` as extra packages.
- `lib.js` calculations do not change. Never show a number the data does not contain: missing = "onbekend" or left out.
- All scraped text (title, description, city, url, image) is escaped with `esc()` before it goes into HTML, map popups included.
  Links and images only with an `https:` URL.
- **Never run `node server.js` or `npm run daily*`**: they scrape, send Telegram messages and write to the real database.
  Preview on the dev server, http://localhost:3100. Never read, copy or print any `.env*` file.
- Workers do not commit, push, or touch files they do not own.

## Files

| File | Owner task |
|---|---|
| `server.js`, `web.js`, `store.js`, `*.test.js`, `package.json` | server |
| `public/index.html`, `css/tokens.css`, `css/base.css`, `js/main.js`, `js/state.js`, `js/format.js`, `js/ui.js`, `js/theme.js`, `js/anim.js`, `js/filters.js`, `js/session.js`, `js/boot.js` | foundation |
| `public/js/deals.js`, `js/detail.js`, `css/deals.css`, `css/detail.css` | cards |
| `public/js/map.js`, `css/map.css`, `js/map-style.js` | map |
| `public/js/stats.js`, `css/stats.css` | analytics |
| `public/js/login.js`, `js/steps.js`, `js/account.js`, `js/settings.js`, `css/account.css` | accounts, online only, loaded when needed |
| `public/js/inbox.js` (polling, number, notifications), `js/messages.js` (the panel, loaded on the first click), `css/messages.css`, `js/compose.js` and `css/compose.css` (the first message, loaded on the first click) | Berichten, only with accounts on the own PC: see `docs/BERICHTEN.md` |


## API

The same paths locally and online. Accounts, settings and Telegram exist online only: see `docs/ONLINE.md`.

- `GET /app/me` -> `{ mode: "local" }`, or `{ mode: "online", user }`, or 401 when nobody is signed in.
- `GET /app/data` -> `{ lastScrape, running, config: { homes: ["Naam", ...], minProfit, sellFactor, alertMinProfit, ... }, listings }`.
  `homes` is a list of names; coordinates never leave the server. Listing fields: see `evaluate()` in `lib.js` plus `scrapeListings()` in `server.js`.
- `GET /app/history?id=<listing id>` -> `[{ at: ISO, price, priceType }]`, oldest first, `[]` when unknown.
- `POST /app/scrape` -> 202, or 429 during the cooldown. Local only: online the refresh button calls `load()`.
- Static: `/` = `public/index.html`, `/css/*`, `/js/*`, `/vendor/motion.js`, `/vendor/maplibre/<file>`, `/app.ico`.

## Module contract

- `state.js`: `state` (filters `view, newToday, model, period, maxMin, from, q, sort, minProfit, maxPrice, day`; persisted under localStorage `iphone-deals-filters`
  except `day`; old saved values must keep working), `data`, `setFilter(patch)`, `subscribe(fn)`, `selectors`: `live()`, `filtered()` (all filters, sorted),
  `inTab(list, view)`, `byId(id)`, `isLive(l)`. `load()` keeps the last good data when a request fails.
- Each view module exports `mount(el)`, `update()`, `show()`, `hide()`. `main.js` imports the view on first visit (`import()`), so MapLibre loads only when the map opens.
- `detail.js` exports `openDetail(id, { from })` and `closeDetail()`; it dispatches `detail:open` / `detail:close` on `document` with `{ id }`.
- `anim.js` is the only file that touches Motion: `spring(el, ...)`, `stagger(els)`, `countUp(el, to, format)`, `viewTransition(fn)`, `reduced()`.
  With `prefers-reduced-motion`, everything jumps to its end state. Content is visible even if an animation never runs.

`load()` runs every 5 minutes, and every 5 s during a manual scrape. Updates are keyed by listing id: existing cards are not rebuilt,
entrance animations do not replay, open panels, previews, focus and scroll position survive.

## Look

Calm, dense where you compare, roomy around it. Emerald belongs to profit only: it is never decoration. Primary buttons are ink
(near-black on light, near-white on dark). One exception: the main button of the login screens and the start-up steps is green (`.auth-go`, `--profit`). No gradients behind text. Glass (blur 20px, 72-80% surface) only for things that float over content:
top bar, bottom navigation, map controls, map preview.

Type: Geist (Google Fonts, `display=swap`, system fallback), 400/500/600. Tabular figures for every number.
Sizes in rem: 12, 13, 14, 16, 20, 28, clamp(32-48)px. Headings -0.02em, body 0. Spacing: 4, 8, 12, 16, 24, 32, 48, 64.
Radius: 8 control, 12 inner, 16 card, 24 sheet, full for chips.

| Token | Light | Dark |
|---|---|---|
| `--bg` | #f6f6f4 | #0e1011 |
| `--surface` | #ffffff | #16191a |
| `--raised` | #ffffff | #1e2224 |
| `--sunken` | #ecedea | #0a0c0d |
| `--line` | rgb(20 24 22 / .09) | rgb(255 255 255 / .08) |
| `--line-strong` | rgb(20 24 22 / .18) | rgb(255 255 255 / .16) |
| `--line-control` (added: control borders at 3:1, `--line-strong` is 1.5:1) | rgb(20 24 22 / .48) | rgb(255 255 255 / .36) |
| `--text` | #141816 | #f1f3f2 |
| `--text-2` | #59605c | #a3aba7 |
| `--ink` / `--ink-on` | #141816 / #ffffff | #f1f3f2 / #101312 |
| `--profit` (text) | #047857 | #34d399 |
| `--profit-soft` | #e3f4ec | #10291f |
| `--warn` (text) | #8a5a00 | #fbbf24 |
| `--bad` (text) | #b42828 | #fca5a5 |
| `--band-loss` | #b8243a | #e5484d |
| `--band-zero` | #8b928e | #a3aba7 |
| `--band-low` | #cf8300 | #eda51c |
| `--band-good` | #08835b | #10b981 |
| `--band-top` | #00b377 | #3df5b0 |
| `--edge-zero` / `--edge-low` / `--edge-top` | #6b736e / #9a6100 / #00794f | not set |

Text needs 4.5:1, controls 3:1, on the surface they sit on; adjust a value slightly if one fails and note it here.
The light fills of band zero, low and top are below 3:1 (2.4 to 2.8 on the map), so single markers, legend dots and chart marks of those bands get a 1.5px `--edge-*` outline (4.3 to 4.9). Clusters do not. In dark the tokens are empty and every use has a fallback.
Shadows (light): `0 1px 2px rgb(20 24 22/.05)`, raised `0 8px 24px -8px rgb(20 24 22/.14)`. Dark uses borders and lighter surfaces, shadow only under floating things.
Motion tokens: fast 120 ms, base 220 ms, slow 360 ms; ease `cubic-bezier(.2,.8,.2,1)`; spring stiffness 420, damping 32; press = scale .97, down in 120 ms and back with a small bounce (`--spring`).

Themes: `data-theme="light|dark"` on `<html>`, set by a tiny inline script before first paint. Choice `system|light|dark` in localStorage
`phonedeals-theme`; `system` follows the OS live. The toggle is a three-way segmented control with a sliding thumb. Theme changes dispatch `themechange` on `document`.

## Loading screen

`#boot`, first in `<body>`, with its style, SVG and script inline: it shows before any stylesheet arrives. The stylesheet links stand after it in the body, because a stylesheet blocks only what follows it.
The order of the links matters, so add a stylesheet from JavaScript with `stylesheet(href)`, which puts it after the last one.
The phone stands still; the green line draws itself with a gap in the outline around it, the arrow head follows, one round takes 1.85 s. `booted()` lets the running line finish, fades the screen and removes it.
It ends on data, on 401 and on an error. After 20 s without a started app it shows "PhoneDeals laadt niet. Controleer je verbinding." with a reload button. With reduced motion the icon is complete and still.
Online there is a Content-Security-Policy: scripts and `on...=""` handlers work only when they stand in `index.html` itself. In HTML that JavaScript builds, use `addEventListener`.

## Layout

- >= 1024px: 72px icon rail with labels on the left (Deals, Kaart, Analyse, and the button Berichten where it exists; sliding active indicator; theme and refresh at the bottom). Content max 1440px.
- 641-1023px: the same destinations in the top bar. With Berichten the name goes below 900px and the status text below 768px.
- <= 640px: top bar with brand, status and refresh (online also the account button; below 390px the name goes, from 641 to 699px the status text); glass bottom navigation with safe-area inset.
- Hash routes `#/deals`, `#/kaart`, `#/analyse`; `?ad=<id>` opens the detail panel, so Back closes it.
- Filter bar shared by all views, tabs on their own row, the fields on one row from 1280px (from 1500px when a travel time is set; a select there is as wide as its longest option) and in a grid of 3 or 4 columns below that: tabs (Goede deals, Biedkansen, Kapot, Werkend, Alles, with counts), model, period (posted in the last n days, typed), minimum profit, maximum asking price (typed, whole euros), travel time + from,
  search, sort. On mobile: tabs scroll, search stays, the rest sits behind a "Filters" button with a count, in a bottom sheet. Active filters as removable chips.
  Under it, before the number of results and at every width: the toggle button "Nieuw vandaag" (posted today). Pressed it looks like the primary button; it has no chip and does not count on the "Filters" button.
  A phone on its side (lower than 500px) gets the same: tabs, search and the button on one row, so the map fits on one screen.
- Keys: `/` search, `1` `2` `3` views, `Esc` closes. No shortcuts while typing.

Keep from the old page: `isLive`, tab meaning, tab counts, travel-time logic, day filter, screen-reader announcements only on status changes, the
"Hoe lees je een kaart?" explanation, 44px touch targets, `Meer tonen` in steps of 60, best-deal shortcut.

## Deals view and card

Header: number of good deals, then counters: average profit of good deals, highest profit, bid chances, new today. All from live listings.

Card, in reading order: photo 4:3 (fallback phone icon; fixed ratio, no layout shift), **profit** as the largest number with its label, model + storage,
asking price -> resale value on one line, condition tags, shortest travel time with km, city and age. A thin emerald edge marks `deal`.
Flags over the photo, beside the quick actions: "Gecontacteerd" with a check (the seller already got a message, see `docs/BERICHTEN.md`), "Goede deal", "Biedkans", "Nieuw".
Bids show "Bied max" instead of profit. Hover: raise 2px, photo scale 1.03, quick actions (advertentie openen, op kaart tonen); held back while the page scrolls and 250 ms after (`.is-scrolling`), because it costs frames on every card that passes under the mouse. Click opens the detail panel; Ctrl/middle click opens the ad.

Detail panel: right side, 440px, from 1024px; bottom sheet below that (drag handle, swipe down to close, half and full height). Contents, in this order: photo and original title (with the tag "Gecontacteerd" under place and date),
one result line ("Winst +€ 131 · marge 41%", "Bied max € X"; visible at half height on a phone), risks with explanation, the calculation as a sum (verkoop - reparatie per part - vraagprijs = winst) with margin,
buy/bid max and the sample size behind the resale value, description, travel per home, price history (step line from 2 points on; with 1 point "Nog geen prijswijziging gezien"), first seen / last seen, buttons "Stuur bericht" (with an account; "Open gesprek" when there is a chat), "Open advertentie" and "Toon op kaart".
Focus moves in and returns; `Esc` closes. "Toon op kaart" (here and on the card) links to `#/kaart?ad=ID` from 1024px and to `?toon=ID` below that, where the sheet would cover the map: `mapHref(id)`.

Margin = profit / (asking price + repair cost). Only when profit is not null.

## Map

MapLibre GL with OpenFreeMap vector tiles (no key, no cost). Own light and dark style in `map-style.js`: quiet land and water, thin roads, few labels, no POIs. Attribution stays visible.

- Source: GeoJSON of `filtered()` with coordinates, `cluster: true`, `promoteId: 'id'`; filters call `setData`, never reload the map. WebGL circle layers, no DOM markers for listings.
- Bands (one constant, thresholds from `config`): loss < 0, zero = 0, low < `minProfit` (60), good < `alertMinProfit` (100), top >= `alertMinProfit`.
- Radius: 6px at <= 0, square-root scale up to 22px at max(150, p95 of positive profit), clamped. Glow = second blurred circle, opacity by band.
- Strong glow and pulse only for `deal` listings. `suspicious`, Face ID and iCloud-lock listings never glow: amber dashed-looking ring and a warning in the preview.
- `profit == null` (bids, unknown): small hollow ring, label "winst onbekend" or "bod". Never drawn as EUR 0. Legend explains colour, size and ring.
- Clusters: neutral glass circle with count, ring in the colour of the best deal inside. Click zooms; when members share one coordinate (2709 ads sit on 555 points) open a list of them instead.
- Hover: preview card beside the marker (photo, model, storage, asking price, resale, profit large, margin, condition, the tag "Gecontacteerd", city, km + minutes, age). `pointer-events: none` on the card, 80 ms close delay, flips at edges.
  Keyboard and touch users reach the same through the list. Touch: tap opens the bottom sheet.
- Click: selected ring, `easeTo` with padding for the panel, `openDetail`. Closing removes the ring.
- Desktop: list (360px) beside the map, limited to the visible area, hover in list highlights marker and the other way round. The tag "Gecontacteerd" has its own line in a row, also at 320px; markers do not show it. Mobile: full-height map, button "Lijst".
- Controls (glass): zoom, reset to all results, fullscreen (CSS fallback where the API is missing), legend. Homes are not shown.
- If WebGL or tiles fail: say so and keep the list usable.

## Analytics

Live listings, follows the shared filters, sample sizes always visible. Hand-made SVG, one hue (`--profit`) plus neutrals; bands only in the profit distribution. Tooltip, keyboard focus and a table view per chart.

1. Tiles: good deals, average profit of good deals, highest profit, live listings.
2. Profit distribution: histogram, bins of EUR 50, outer bins open-ended, coloured by band, line at 0.
3. New ads per day, 30 days: click filters on a day (existing behaviour). Days before a chosen period (or before today with "Nieuw vandaag") say "buiten je periode" and cannot be clicked.
4. Asking price per model: median per posting week, working phones, no bids, price >= 50, at least 3 ads per point; pick a model; state that data starts in December 2026.
5. Region: top 10 cities by number of good deals. When no city has two of them: by number of ads, and the title says so; on the tab "Goede deals" that counts the ads of every tab, within the other filters. Click opens the city's best ad on the map.
6. Five most profitable deals, opens the detail panel.

## States

Skeletons in the shape of the content. Empty: what is filtered out and one button to clear. Error: "Server niet bereikbaar", last data stays, retry button.
No places set (`config.homes` is empty): travel time is left out everywhere, with the filter, the sorting "Dichtstbij" and the "Rijtijd" section. With one place the "vanaf" select is hidden (online only).
Session over (401) or signed out: `signOut()` reloads the page when there was data, so none stays in memory or behind Back, and the login screen opens.
`body[data-screen]` (`login`, `steps`) hides the shell while one of those screens is open.

## Foundation reference

Exports of the shared modules (`/js/...`) and the classes in `base.css`. `main.js` is the entry point: never import it.

### How `main.js` drives a view

`mount(el)` once, on the first visit; data may still be missing, so draw a skeleton there. `el` is an empty, visible `<section>`.
`update()` after every data or filter change while the view is visible, and once before `show()` when something changed meanwhile.
It never runs without `data`. Do not `subscribe` for this yourself. `show(params)` when the view appears or its address changes;
`params` is a `URLSearchParams` without `ad`. `hide()` when it leaves. A view that fails to load or throws gets an error state; the rest keeps working.
Without data and with a dead server the shell shows the error itself; with data it shows a toast with "Opnieuw". Scroll position is kept per view.

**Routes.** Go somewhere with a plain link: `<a href="#/kaart?toon=ID">`, `#/analyse`. Every parameter except `ad` is yours, via `show(params)`.
Do not touch `history`. **Detail panel:** call `openDetail(id, { from })` (`from` = element that gets the focus back, optional) and dispatch `detail:open` /
`detail:close` with `{ id }`. The shell adds and removes `?ad=<id>`, handles Back, waits for data and catches unknown ids (`byId(id)` always exists when the shell opens it).
When a button leaves the panel for another view, use only the link: the route change closes the panel. `closeDetail()` must do nothing when it is already closed.

Headings: the shell has the `<h1>`, a view starts at `<h2>`. `document.body.dataset.route` is `deals`, `kaart` or `analyse`.

### state.js

| Export | |
|---|---|
| `state` | `{ view, newToday, model, period, maxMin, from, q, sort, minProfit, maxPrice, day }`; strings, `''` = off, except `newToday` = `true` or `false` (posted today) and `day` = `'YYYY-MM-DD'` or `null`. `period` = number of days as digits, 1 to 999, with today included (`'1'` = today). `newToday` and `period` both apply; setting one of them clears `day`, and `day` clears both. Read only: change it with `setFilter` |
| `data`, `loadError` | live bindings; `data` is `null` until the first good load |
| `status()` | `'loading'`, `'ok'`, `'busy'` (server scrapes) or `'error'` |
| `setFilter(patch)`, `clearFilters()` | invalid values are ignored; clear leaves tab, sorting and `from` alone |
| `subscribe(fn)` -> unsubscribe | `fn('data' / 'filter' / 'status' / 'session')`; for shell parts, views get `update()` |
| `selectors.live()` | every live ad, no filters |
| `selectors.tab(view = state.view)` | all filters except `day`: for tab counts and the chart per day |
| `selectors.filtered()` | all filters, sorted |
| `selectors.inTab(list, view)`, `selectors.byId(id)`, `isLive(l)` | `byId` gives `null` when unknown |
| `load()`, `scrape()`, `reload()`, `forgetFilters()` | the shell calls these. The first `load()` asks `/app/me` before the data. `reload()` = the data again after the settings changed |
| `TABS`, `SORTS`, `RIDES` | `[[value, label], ...]` |
| `TYPED` | `{ key: parse }` of the filters with a text field: typed text -> the value in `state` |

Results are cached and shared: copy (`[...list]`) before you sort. The minimum profit does not apply to the tab `bids`.

### format.js

`esc(s)`, `httpsUrl(u)` (`''` unless https; still needs `esc`), `eur(n)`, `eurSigned(n)` (+€ 80), `num(n)`, `pct(0.35)`, all "onbekend" for null;
`plural(n, 'advertentie', 'advertenties')`, `ago(iso)`, `dayLabel(day)`, `isoDay(date)`, `today()`, `periodStart(n)` (first of the last n days), `wholeDays(text)` (typed text -> digits, `''` = none), `PART[part]`, `modelName(l)`, `storage(l)` (`''` when unknown),
`askingPrice(l)` ("€ 120", "Bieden vanaf € 50", "Bieden", "Gratis", "Prijs onbekend"), `margin(l)` (fraction or `null`), `bestRide(l)` (`{ home, km, min }` or `null`),
`idList(json)` (stored ids, `[]` when damaged), `photoImg(url, size, attrs)`: the `<img>` of an ad, `''` without one. `size` = 83 (358px wide), 84 (498), 85 (726, deal card) or 86 (1024, side panel); left out = the stored 147px (map list). Needs `photoFallback(host)` around it.

### ui.js

| Export | |
|---|---|
| `icon(name, cls)` | HTML string. `cls`: `i--sm` = 16px. Names: tag map chart sun moon monitor refresh search filter sort close check chevron-down chevron-right arrow-right external plus minus reset expand collapse list layers table alert info car pin phone clock calendar wrench trend euro lock user eye eye-off chat |
| `node(html)` | first element of an HTML string |
| `setText(el, text)` | leaves the DOM alone when the text is the same |
| `photoFallback(host)` | photos in `host` that do not load: first the small one, then the phone icon behind it |
| `stylesheet(href)` | promise; adds a stylesheet once, after the last one |
| `busy(button, work)` | blocks the button and shows it is working until the promise `work` is done |
| `wide`, `mapHref(id)` | the 1024px media query; the "Toon op kaart" address for this width (render again when `wide` changes) |
| `segmented({ label, options: [{ value, label, icon?, count? }], value, onChange, iconsOnly })` | `{ el, set(value), count(value, n) }` |
| `slideTo(host, target)` | moves `host`'s child `<span class="slide">` under `target`; `host` needs `position: relative` |
| `createSheet({ title, side, half, modal, onClose, onClosed })` | `{ el, body, foot, open(from), close(), isOpen, setTitle(text) }`, see below |
| `toast(text, { action: { label, run }, sticky })`, `hideToast()`, `announce(text)` | `announce` is for screen readers, status changes only |
| `skeleton(cls, n)`, `emptyState({ title, text, icon, button: { label, attr } })`, `errorState({ title, text })` | HTML strings, text is escaped |

Sheet: create it once, change `body` and `foot`, open it often. `side: true` = 440px panel on the right from 1024px, bottom sheet below that. `half: true` = opens at half height,
drags or taps up to full. `modal: false` = as a side panel no scrim and no focus trap, so the page beside it stays usable; below 1024px it is always modal.
Esc, scrim, close button, swipe down on the head, focus return and scroll lock are built in. `onClose` runs once, when closing starts; `onClosed` when it is gone (use these, not the dialog's `close` event: a background tab delays it). Calling `open()` while it is open does nothing: just replace `body`.
`side: 'float'` = a floating card next to the rail from 1024px (Berichten), use it with `modal: false`. With more than one non-modal panel open, Esc closes the one with the focus, else the last opened.
`topSheet()` -> the modal sheet on top, if any; `sheetchange` on `document` tells that the open sheets changed.

Attributes that work anywhere: `data-tip="text"` (tooltip on hover and focus; add `tabindex="0"` when the element is not focusable),
`data-clear="all | tab | model | period | minProfit | maxPrice | maxMin | q | day"` (clears that filter; `all` also switches off "Nieuw vandaag"), `data-retry` (loads again).

### filters.js, anim.js, theme.js

`noResults()` -> HTML for an empty result: says what is filtered out, with the clear button. `activeFilters()` -> `[{ key, label, off }]`. `openFilterSheet()`.

`spring(el, { transform: ['translateY(8px)', 'none'] }, { clear })` -> promise; real CSS properties with from and to, not Motion's `x` / `y`. `clear: true` removes the inline styles at the end.
`stagger(els, { step })` one-time entrance, for new elements only. `appear(el, y)` for something that just became visible (tooltip, legend, opened text). `countUp(el, to, format)` skips an unchanged value. `stop(el)`, `viewTransition(fn)`, `reduced()`.
All of them jump to the end state with reduced motion, in a hidden tab or without Motion. Never put `opacity: 0` in CSS and count on an animation.

`theme()` -> `'light' | 'dark'`, `setTheme('system' | 'light' | 'dark')`; event `themechange` on `document` with `{ theme }`.

### session.js, boot.js, settings.js

`mode` (`null`, `'local'`, `'online'`, `'out'`) and `me` are live bindings. `api(path, { method, body, timeout })` = fetch for `/app/*`; a 401 while online signs out. `send(path, options)` -> `{ error, home }`, `error` empty when it worked. `call(path, options)` -> `{ code, answer }`, for routes that do not answer with `me`.
`saveSettings(patch)` sends all settings; use what comes back in `me`, the server can raise `alertMinProfit`. `booted()` ends the loading screen, `logo` is a copy of its SVG.
`errorText(code)`, `homesEditor()`, `templatesEditor()` (account sheet only), `telegramSetup()` and `linkSetup()` (2dehands) are shared by the start-up steps and the account sheet.

### inbox.js

`contacted(id)`: did the seller of this ad already get a message? Always `false` without Berichten. `markContacted(id)` after a first message. `contactedTag` in detail.js is the tag.
The event `inbox` on `document` tells about every change, and also comes with every list (30 s): touch only what really changed.

### Classes and variables

`.card`, `.btn` (`--primary`, `--ghost`, `--icon`), `.chip`, `.tag`, `.badge`, `.kbd`, `.field` > `.field-label` + `.field-box`, `.disclosure` (on `<details>`, chevron icon in `<summary>`),
`.table-wrap` > `.table` (`.r` = right), `.sk`, `.empty`, `.glass`, `.num` (tabular figures), `.muted`, `.profit`, `.warn`, `.bad`, `.sr` (screen reader only).
Tokens as in the table above, plus `--fs-12/13/14/16/20/28/hero`, `--s4/8/12/16/24/32/48/64`, `--r-control/inner/card/sheet/full`, `--fast/base/slow/ease`, `--shadow`, `--shadow-raised`,
`--shadow-float`, `--scrim`, `--glass`, `--ctl` (control height, 44px on touch). Space the shell takes: `--rail` (left), `--top`, `--bottom`; `0px` where it is absent. Page gutter: `--gut`.
z-index: shell 20-21, side panel 40; tooltip, toast and modal sheet are in the top layer.
