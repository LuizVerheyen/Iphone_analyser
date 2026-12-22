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
| `README.md`, `.env.example` and fixes agreed with the orchestrator | 5 review |

## Settings (environment)

Online: `PUBLIC_URL` (https origin of the site, no trailing slash), `PORT`, `PB_URL` (default `PUBLIC_URL`), `PB_SUPERUSER_EMAIL`,
`PB_SUPERUSER_PASSWORD`, `INVITE_CODE`, `SYNC_KEY` (at least 32 characters). A missing or too short value stops the start with a clear message.
PC: `SYNC_URL` (the site's origin; empty = sync off, the default) and `SYNC_KEY`.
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
| `PUT /app/settings` `settings` | 404 | 200 `me`; 400 `settings`; 401 |
| `GET /app/data` | as the old `/api/data` | same shape, computed with the user's settings, `running: false`; 401 |
| `GET /app/history?id=` | as the old `/api/history` | same; 401 |
| `POST /app/scrape` | as the old `/api/scrape` | 404: only the PC scrapes |
| `POST /app/sync` | 404 | see Sync |

503 `{ error: "unavailable" }` when PocketBase does not answer. The old `/api/*` routes disappear from `web.js`.

Every POST and PUT except sync needs an `Origin` header equal to `PUBLIC_URL`, `Content-Type: application/json`, and a body of at most 10 KB.
Every request needs the Host of `PUBLIC_URL`; otherwise 403.

## Accounts

`online/accounts.js` exports `accounts({ pbUrl, email, password, invite, fetch })` ->
`{ signup({ email, password, invite }), login({ email, password }), me(token), forgot(email), reset(token, password), saveSettings(user, settings) }`.
`signup` and `login` resolve to `{ token, user }`, `me` to `user` or `null`; `user` = `{ id, email, settings }`.
Failures throw an `Error` with `.status` and `.code` from the table above. It also exports `superuser()`, an authenticated `request(path, options)` that `setup.js` and `snapshot.js` reuse;
it logs in again once when its token has expired.

- Session: the PocketBase token in the cookie `pd_session`: `HttpOnly; SameSite=Lax; Path=/; Max-Age=` 30 days, plus `Secure` when `PUBLIC_URL` is https. JavaScript never sees it. `online.js` sets and clears it.
- `me(token)` asks PocketBase and keeps the answer 60 s in a small bounded cache; saving settings drops that user's entry.
- Password: 10 to 71 characters. Email trimmed and lowercased. The invite code is compared in constant time and checked before anything else is revealed.
- Settings are validated on the server: at most 5 homes, name 1-30 characters and unique, city from `cities`, `minProfit` a whole number 0-2000. Defaults for a new account: `{ homes: [], minProfit: 60 }`.
- Throttle in `online.js`, in memory and bounded: per email address 10 failed logins per 15 min, 3 reset mails per hour; for everyone together 60 login/signup/reset/forgot calls per minute. All calls reach PocketBase from one IP, so its own limit must not lock everybody out.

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

`evaluate(listings, parts, cfg = CONFIG)`: `homes`, `minProfit` and `sellFactor` come from `cfg`. Results for the default stay identical.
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
