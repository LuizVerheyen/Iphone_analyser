# PhoneDeals online: contract

A second entry point next to the local app. The PC keeps scraping (`server.js`, SQL Server) and pushes its data to
`online.js`, which runs on Hostinger's free plan and shows it to a few invited friends, each with an own account and settings.
The local app keeps working exactly as today, without login.

## Limits of the host

- 1 Node process, 1 CPU core, 512 MB RAM shared with PocketBase, 1 GB disk. No SSH, no cron, no email, no MySQL.
- PocketBase is served on the site's own domain and owns `/api/*` and `/_/*`. Our own routes live under `/app/*`.
- `/api` is public: every PocketBase rule must be safe against someone who skips our server.
- PocketBase sleeps when idle; its first answer can take a few seconds. A request is cut off after 120 s.
- Files of the app can be replaced at every deploy: everything that must survive goes into PocketBase.

## Hard rules

- Node >= 22, no build step, no new npm packages. PocketBase is called with plain `fetch`.
- **Never run `server.js` or `daily.js`**: they scrape, send Telegram messages and write to the real database.
- Never open, print or copy an `.env` file. Code reads its values at run time.
- The repository is public: no real ads, tokens, addresses or passwords in files. `pb/` and `pb_data/` are ignored by git.
- Never log a password, token, cookie, invite code, sync key or email address.
- Nothing is deployed or pushed. Workers do not commit and only touch the files they own.

## Files

| File | Task |
|---|---|
| `online/accounts.js`, `online/setup.js`, `online/accounts.test.js` | 1 accounts |
| `online.js`, `online/snapshot.js`, `web.js`, `web.test.js`, `online.test.js`, `lib.js`, `lib.test.js`, `package.json` | 2 server |
| `public/**`, `docs/DESIGN.md` | 3 screens |
| `online/push.js`, `online/push.test.js`, `online/push-once.js`, `server.js`, `store.js` | 4 sync |
| `online/places.js`, `online/telegram.js` and their tests | 7 addresses and Telegram |
| `online/export-users.js` | 1 accounts |
| `message.js` (the Telegram message, shared with `daily.js`) | 2 server |
| `online/integration.test.js`, `online/testing.js` (starts the real PocketBase for the tests), `README.md`, `.env.example` and fixes agreed with the orchestrator | 5 review |

## Settings (environment)

Online: `PUBLIC_URL` (https origin of the site, no trailing slash), `PORT`, `PB_URL` (default `PUBLIC_URL`), `PB_SUPERUSER_EMAIL`,
`PB_SUPERUSER_PASSWORD`, `INVITE_CODE` (at least 12 characters, no space at either end), `SYNC_KEY` (at least 32 characters). A missing or too short value stops the start with a clear message.
Optional online: `GEOCODER_URL` (see Addresses), `SELL_FACTOR` and `LOW_BATTERY` (equal to those of the PC, or the numbers differ).
PC: `SYNC_URL` (the site's origin; empty = sync off, the default) and `SYNC_KEY`; for `export-users.js` also `PB_URL`, `PB_SUPERUSER_EMAIL` and `PB_SUPERUSER_PASSWORD`.
`http:` is accepted for `PUBLIC_URL`, `PB_URL` and `SYNC_URL` only on localhost / 127.0.0.1.

## Routes

JSON in and out. Errors are `{ "error": "<code>" }`. `me` = `{ mode: "online", user: { email, settings }, cities: ["Gent", ...] }`;
`settings` = `{ homes: [{ name, city }], minProfit }`.

| Route | Local app (`server.js`) | Online (`online.js`) |
|---|---|---|
| `GET /app/me` | 200 `{ mode: "local" }` | 200 `me`, or 401 `{ mode: "online" }` |
| `POST /app/signup` `{ email, password, invite }` | 404 | 201 `me` + cookie; 400 `invite`, `email`, `password`, `exists`; 429 |
| `POST /app/login` `{ email, password }` | 404 | 200 `me` + cookie; 401 `login`; 429 |
| `POST /app/logout` | 404 | 204, cookie removed |
| `POST /app/forgot` `{ email }` | 404 | 202, always the same answer whether or not the address exists; 429 |
| `POST /app/reset` `{ token, password }` | 404 | 204; 400 `token` or `password`; 429 |
| `PUT /app/settings` `settings` | 404 | 200 `me`; 400 `settings`; 401; 429 (more in the addition) |
| `GET /app/data` | as the old `/api/data` | same shape, computed with the user's settings, `running: false`; 401 |
| `GET /app/history?id=` | as the old `/api/history` | same; 401 |
| `POST /app/scrape` | as the old `/api/scrape` | 404: only the PC scrapes |
| `POST /app/sync` | 404 | see Sync |

Every route: 400 `address`, `body` or `json`, 403 `host` or `origin`, 404, 405, 413 `size`, 415 `type`. The local app answers 405 to a method it does not know, such as `DELETE /app/telegram`.
503 `{ error: "unavailable" }` when PocketBase does not answer, or when something else answers in its place (an HTML page of the host). The old `/api/*` routes disappear from `web.js`.

Every POST and PUT except sync needs an `Origin` header equal to `PUBLIC_URL`, `Content-Type: application/json`, and a body of at most 10 KB.
Every request needs the Host of `PUBLIC_URL`; otherwise 403, and the first five strange Hosts are logged so the owner can compare them with `PUBLIC_URL`.

## Accounts

`online/accounts.js` exports `accounts({ pbUrl, email, password, invite, fetch })` ->
`{ signup({ email, password, invite }), login({ email, password }), me(token), forgot(email), reset(token, password), saveSettings(user, settings) }`.
`signup` and `login` resolve to `{ token, user }`, `me` to `user` or `null`; `user` = `{ id, email, settings }`.
Failures throw an `Error` with `.status` and `.code` from the table above. It also exports `superuser()`, an authenticated `request(path, options)` that `setup.js` and `snapshot.js` reuse;
it logs in again once after a 401, 403 or 429.

- Session: the PocketBase token in the cookie `__Host-pd_session` (`pd_session` on http://localhost), so another site on the same parent domain cannot plant one: `HttpOnly; SameSite=Lax; Path=/; Max-Age=` 30 days, plus `Secure` when `PUBLIC_URL` is https. JavaScript never sees it. `online.js` sets and clears it.
- `me(token)` asks PocketBase and keeps the answer 60 s in a cache of at most 200 users; saving settings drops that user's entry.
- Password: at least 10 characters and at most 72 bytes. Email trimmed and lowercased. The invite code is compared in constant time and checked before anything else is revealed.
- Settings are validated on the server: at most 5 homes, name 1-30 characters and unique, city from `cities`, `minProfit` a whole number 0-2000. Defaults for a new account: `{ homes: [], minProfit: 60 }`.
- Throttle in `online.js`, in memory and bounded: per email address 10 failed logins per 15 min, 3 reset mails per hour; for everyone together 60 login/signup/reset/forgot calls per minute; per user 10 saves with a new address and 10 bot tokens per hour. All calls reach PocketBase from one IP, so its own limit must not lock everybody out.

`online/setup.js` exports `setup(superuser, { publicUrl })`. `online.js` runs it at every start; running it twice changes nothing. It makes sure of:
- `users`: list/create/update/delete/manage rules superuser only (`null`), view rule `id = @request.auth.id`, password login only (no OAuth2, OTP or MFA), token lifetime 30 days, minimum password length 10, field `settings` (json).
- the password reset mail: Dutch, link to `PUBLIC_URL/#/nieuw-wachtwoord?token={TOKEN}` (behind the `#`, so the token never reaches a server log), valid 1 hour.
- `snapshots`: every rule `null`, one protected file field for the data (max 20 MB) and a `kind` text field.
- application name and URL, and PocketBase's own rate limits.
It never touches other collections, the SMTP settings or existing user records.

## Sync

`POST /app/sync` with `Authorization: Bearer <SYNC_KEY>` (constant-time compare, before the body is read) and a gzip body:

    { version: 1, lastScrape, listings: [<listing as in scrapeListings()>], parts: { <slug>: {...} }, history: { <id>: [{ at, price, priceType }] } }

204 on success; 401, 400 (not valid), 413 (more than 5 MB compressed or 40 MB unpacked, checked while unpacking). Only listings seen in the last 14 days are sent,
and history only for ads with more than one price. Nothing else from the PC goes along: no homes, Telegram data, alerts or settings.

`online/snapshot.js` exports `snapshot({ superuser })` -> `{ load(), receive(buffer), get() }`. `get()` returns the last good data or `null`.
It validates and copies known fields only, keeps the data in memory, and stores the gzip in the `snapshots` collection (one record, replaced), so a restart with the PC off still shows deals.
Before the first sync, `/app/data` answers with an empty list and `lastScrape: null`.

`online/push.js` exports `push(db, history, { url, key, fetch })`. `server.js` calls it after a scrape that succeeded, without waiting for it, only when `SYNC_URL` is set. One push at a time, 60 s timeout.
A failed push is logged in one line and never disturbs scraping, saving or alerts. `push-once.js` only loads the real database and pushes once: it never scrapes.

## Calculation

`evaluate(listings, parts, cfg = CONFIG)` is split into `readAd` (once per ad), `references` (once per snapshot) and `appraise` (per user), so `online.js` repeats only the last one per user. `homes`, `minProfit` and `sellFactor` come from `cfg`. Results for the default stay identical.
A user's homes get the coordinates of the chosen city: the median of the ads in that city. `cities` = names in the snapshot, sorted. No address or geocoder is involved.
The answer per user is cached as gzip until the snapshot or the settings change, at most 20 users.

## Screens

Follow docs/DESIGN.md. At start `main.js` asks `/app/me`:
`local` -> the app as today. 200 online -> the app plus an account button. 401 -> login. Error -> the existing error state.
A 401 later on (session expired) clears the data and shows login.

**Loading screen.** Inline CSS and SVG at the start of `<body>`, so it is there at the first paint and needs no other file. Background `#ffffff` in light, `#000000` in dark (`data-theme` is set before it).
Centred icon, 120 px, viewBox `0 0 512 512`:

    phone   <rect x="146" y="76" width="220" height="360" rx="46" fill="none" stroke-width="22"/> and <path d="M228 116h56" stroke-width="16" stroke-linecap="round"/>   stroke #f1f3f2 on dark, #141816 on light
    gap     <path d="M92 368l108-92 62 50 150-152" fill="none" stroke-width="66" stroke-linecap="round" stroke-linejoin="round"/>   stroke = background, drawn along with the line
    arrow   the same path, stroke #34d399 on dark, #047857 on light, stroke-width 32, then the head <path d="M330 168h88v88">

The phone is there from the first frame. The line draws itself from the lower left to the tip (`pathLength="1"`, dash offset, about 1.1 s, ease in-out), the head follows in 0.2 s, the full icon holds 0.35 s, the arrow fades in 0.2 s and it starts again.
It loops until the first data, the login screen or an error is ready to show. Then the running line is finished (never cut off), the full icon holds 0.25 s and the screen fades out in 0.25 s and is removed.
Hidden dash caps must not leave a dot at the start. With `prefers-reduced-motion` the full icon stands still. One `role="status"` text "PhoneDeals wordt geladen". If the scripts never start, a message with a reload button appears after 20 s.
Google Fonts must not hold up the first paint.

**Login, sign-up, forgot, new password**: one centred column (max 360 px) on `--bg`, the icon (64 px) and "PhoneDeals" on top, no navigation or header. One form at a time, with real labels, `autocomplete` (`email`, `current-password`, `new-password`),
a show/hide button for the password, the error above the button in a live region with focus on the wrong field, and the button busy while waiting.
The user asked for a big green button: `--profit` with a text colour of at least 4.5:1, full width, 48 px. This is the only place where green is not profit; note it in DESIGN.md.

- Login: E-mailadres, Wachtwoord, "Inloggen"; links "Account maken" and "Wachtwoord vergeten?".
- Sign-up: E-mailadres, Wachtwoord ("Minstens 10 tekens"), Herhaal wachtwoord, Uitnodigingscode, "Account maken".
- Forgot: E-mailadres, "Stuur herstellink"; afterwards always "Als dit adres een account heeft, krijg je binnen enkele minuten een mail."
- New password: from `#/nieuw-wachtwoord?token=...`, read before the router rewrites the address and then removed from it. Wachtwoord, Herhaal wachtwoord, "Wachtwoord opslaan"; afterwards login with "Je wachtwoord is gewijzigd. Log in met je nieuwe wachtwoord."

**Account**: a button in the top bar (online only) opens the existing sheet: email, "Vertrekpunten" (name + city with a `datalist` of `cities`, add and remove, at most 5), "Minimumwinst (€)", "Opslaan", "Uitloggen".
After signing up without homes, the deals screen shows one line with a button: "Kies je vertrekpunt om de rijtijd te zien." Logging out clears data and saved filters.

Online, the refresh button loads the data again instead of scraping, and the texts about "deze computer" and scraping change to match: "Bijgewerkt om" is the time of the PC's last scrape.

---

# Addition 2026-12-22: start-up steps, addresses and Telegram per user

Asked by the user. **Where this differs from the text above, this wins.** New files, task 7: `online/places.js`, `online/telegram.js`, `online/places.test.js`, `online/telegram.test.js`.

## What a user can set

- `me` = `{ mode: "online", user: { email, settings, telegram } }`. `cities` disappears.
- `settings` = `{ name, onboarded, homes: [{ name, street, postcode, country }], minProfit, alertMinProfit, templates: [{ name, text }] }` (`templates`: see `docs/BERICHTEN.md`, three examples by default); other defaults `{ name: "", onboarded: false, homes: [], minProfit: 60, alertMinProfit: 100 }`.
  The server keeps `lat`, `lon` and `exact` with each home; the browser gets `exact` but never coordinates.
- On the version for the own PC, `user` also has `messages: { linked, here }`: the 2dehands inbox, see `docs/BERICHTEN.md` (`online/messages.js`).
- `telegram` = `{ state: "off" }`, `{ state: "waiting", bot, link }` or `{ state: "on", bot }`. The bot token and chat id never go to the browser.
- Validation: name at most 40 characters; 0 to 5 homes, home name 1-30 and unique; street 2-80 characters **without a house number** (a trailing number is refused with `housenumber`, but names such as "Plein 1940-1945" or "Rue du 11 Novembre" must pass);
  postcode in the form of the country; country one of BE, NL, LU, FR, DE; `minProfit` and `alertMinProfit` whole numbers 0-2000. An `alertMinProfit` below `minProfit` is raised to `minProfit`.

## Addresses

`online/places.js` exports `places({ url, fetch })` -> `find({ street, postcode, country })` -> `{ lat, lon, exact }` or `null` when unknown.
It asks Photon (`GEOCODER_URL`, default `https://photon.komoot.io`, `/structured`, own User-Agent `PhoneDeals/1.0`): street + postcode + country; without a street in that postcode, the postcode alone (`exact: false`).
A result only counts when its country and postcode match. Called when a user saves a new or changed home, never while typing; one request at a time and at most 1 per second for the whole site, answers cached in memory (bounded), 10 s timeout.
Only street, postcode and country are sent: no name, email or house number. Never log an address.
`PUT /app/settings` answers 400 `{ error: "address", home: <index> }` for an unknown address and 503 `{ error: "geocoder" }` when the service does not answer; nothing is saved then. Unchanged homes keep their coordinates without a new request.
A street that is not found gives `suggestions` with `exact: false`: at most 3 street names in that postcode that look like it ("Bedoelde je"). They are in the answer to `PUT /app/settings` only, per home, and are never saved.
`evaluate()` gets the homes with these coordinates.

## Telegram

Every user makes an own bot with @BotFather; our server sends them new deals through it.

| Route | Answer |
|---|---|
| `POST /app/telegram` `{ token }` | checks the form and `getMe`, stores the token and a random code; 200 `me` (`waiting`, `link` = `https://t.me/<bot>?start=<code>`); 400 `token`; 503 `telegram` |
| `POST /app/telegram/check` | reads `getUpdates`, accepts only a private chat that sent `/start <code>`, stores the chat id, sends "PhoneDeals is gekoppeld. Nieuwe deals komen hier binnen."; 200 `me` (`on`); 400 `start` when it is not there yet; 400 `webhook` when the bot is in use elsewhere |
| `DELETE /app/telegram` | forgets token, chat id and code; 200 `me` |

`online/telegram.js` exports `telegram({ superuser, fetch })` -> `{ connect(user, token), check(user), disconnect(user), status(user), alert(users) }`.
- Storage: collection `telegram` in PocketBase, every rule `null`, one record per user (relation, deleted with the user): `token` (hidden field), `chat`, `code`, `alerted` (json). `setup.js` creates it (task 1).
- Alerts: after each accepted sync, outside the request and one run at a time, `online.js` evaluates per connected user (the first 500) and calls the sender. Same rules as `sendAlerts()` in `daily.js`: `pickAlerts` with the user's `alertMinProfit`,
  ads still online only, the first run after connecting only remembers what is already online, at most 5 deals per message, marked as reported only after a successful send, `alerted` pruned to ads still in the snapshot.
  A bot that was blocked or whose token was revoked (401/403) goes back to `off`; a 429 is respected. One user's failure never stops the others.
- The message is the one from `daily.js`: move `message()` into a small shared module instead of copying it; `daily.js` keeps its exact output.
- The token is part of the Telegram URL: never log a URL or a raw fetch error.
- The user's own local bot and `daily.js` are not touched. There is no daily summary online.

## Screens

After signing up (and at every login while `onboarded` is false) a full-screen series of steps opens, in the style of the login screens, with "Stap 1 van 3", "Terug", and on every step a way to skip. The app loads behind it.

1. **Hoe heet je?** Name. Optional.
2. **Waar vertrek je?** "Zo berekenen we de afstand en rijtijd tot elke deal. Je kan tot 5 plaatsen toevoegen, of dit overslaan." Per place: Naam ("Thuis"), Straat (without number: "Zonder huisnummer"), Postcode, Land (select, default België). "Nog een plaats toevoegen", remove.
   Small print: "We zoeken je straat op via Photon (OpenStreetMap). Je naam en e-mailadres sturen we niet mee."
   After saving with `exact: false`: "Straat niet gevonden. We rekenen vanaf het midden van je postcode."
3. **Wil je meldingen via Telegram?** "Ja, stel in" or "Nu niet". Then one instruction at a time:
   1. "Open Telegram en zoek **@BotFather** (met het blauwe vinkje)." Button "Open BotFather" (`https://t.me/BotFather`).
   2. "Stuur `/newbot`. Kies een naam, bijvoorbeeld Mijn PhoneDeals. Kies daarna een gebruikersnaam die eindigt op `bot`."
   3. "BotFather stuurt je een code zoals `123456789:AAE...`. Kopieer die en plak ze hier." Field, "Controleer". Warning: "Deel deze code met niemand anders: wie ze heeft, kan je bot gebruiken."
   4. "Open je bot en tik op Start." Button with `link`, then "Ik heb op Start getikt".
   5. "Gelukt! Je krijgt een bericht bij elke nieuwe deal vanaf €100 winst."
   Leaving to Telegram and coming back must not lose the step: `waiting` resumes at 4.

The account sheet has the same parts (name, places, minimum profit, "Melding vanaf (€ winst)", Telegram on/off/set up) with the same components. This replaces "Vertrekpunten (name + city)" and the one-line hint on the deals screen.
OpenStreetMap is credited next to the address fields.

---

# Addition 2026-12-22 (2): user key and fetching the users' data

Asked by the user: he wants to get the data people fill in, per user, with a user key. Names stay. Locations may be anonymized later; **the first version does not anonymize**. Where this differs from the text above, this wins.

- `users` gets a field `key`: random (crypto), unique, hidden, made by the server at signup, never changed and never derived from the email address or id. A guest or user can neither read nor set it. `me` does not contain it.
- `online/export-users.js` (task 1), run by hand on the owner's PC: `node online/export-users.js`. Signs in as superuser, reads all users in pages and writes `export/users-<date>.json`:
  `{ version: 1, exported, users: [{ key, name, created, onboarded, homes: [{ name, street, postcode, country, lat, lon, exact }], minProfit, alertMinProfit, telegram: true|false }] }`.
- Fields are picked by name. Never in the file or in the output: email address, PocketBase id, password data, session, bot token, chat id, code. The terminal shows only the number of users and the file name.
- `PB_URL` must be https, or http to localhost/127.0.0.1. The file is written completely or not at all. There is no web route for this export.
- `export/` is in `.gitignore`: the repository is public.
- The code that picks the fields is one function, so that anonymizing locations later is a change in one place. Do not build the anonymizing now.
- People are told. Signup form, above the button: "We bewaren je e-mailadres en wat je invult, zoals je naam en vertrekplaatsen. De beheerder van PhoneDeals kan die gegevens bekijken en ophalen."
  Step 2 of the start-up steps, in the small print: "De beheerder kan je vertrekplaatsen zien."

## Collection `telegram`: exact fields (wins over the lists above)

`user` (relation to `users`, required, one, cascade delete, unique index), `token` (text, hidden, max 100), `bot` (text, max 64: the bot's username), `chat` (text, max 32), `code` (text, max 64),
`alerted` (json, not required, max 1000000 bytes; `null` = the first run is still to come, so no default). Every rule stays `null`.
