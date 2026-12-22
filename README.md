# iPhone Deals

Lokale Windows-app die iPhone-advertenties op [2dehands.be](https://www.2dehands.be) volgt en per toestel berekent of het een goede koop is: wat een eventuele reparatie kost (onderdelenprijzen van [mobilesentrix.eu](https://www.mobilesentrix.eu)), voor hoeveel je het kan doorverkopen, hoeveel winst je maakt en hoe ver je ervoor moet rijden. Elke ochtend krijg je de beste deals via Telegram.

![Demo van iPhone Deals: dashboard, beste deal, zoeken, reparatiekost en Telegram-melding](docs/demo.gif)

<sub>Demo met verzonnen advertenties; geen echte verkopers of adressen. Toont nog het vorige dashboard.</sub>

Het dashboard heet in de app **PhoneDeals**; de repository, de map, de Windows-taak en de database houden hun oude naam. Het heeft drie weergaven (Deals, Kaart en Analyse) en een licht, donker of systeemthema. Je browser onthoudt het thema en de filters, behalve het filter op dag.

## Functies

- Dashboard met de beste deals, kapotte en werkende toestellen, filters op model, rijtijd en zoekterm.
- Herkent defecten (scherm, batterij, achterglas, laadpoort, camera) in Nederlandse, Franse en Engelse advertenties.
- Reparatiekost per onderdeel, verkoopprijs, winst en een "koop max"-prijs per advertentie.
- Rijtijd en afstand vanaf je eigen adressen.
- Kaart met de winst per advertentie en een analyse met onder meer het aantal nieuwe advertenties per dag.
- Prijsgeschiedenis per advertentie (zie Waar de data staat).
- Knop om meteen te vernieuwen, met minstens 2 minuten tussen twee keer.
- Waarschuwingen voor iCloud-lock, Face ID-problemen en verdacht goedkope toestellen.
- Directe Telegram-melding bij een nieuwe goede deal, plus elke ochtend de top-deals.
- Houdt de pc wakker zolang de server draait (op netstroom).
- Draait onzichtbaar op de achtergrond, start mee met Windows en herstart zichzelf als hij stopt.

## Vereisten

- Windows 10 of 11
- [Node.js](https://nodejs.org) **22 of nieuwer** (de packages `mssql`, `maplibre-gl` en `motion` installeert `install.ps1` zelf)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) voor de database (SQL Server in een container). Laat het meestarten met Windows.
- Microsoft Edge (voor het app-venster; standaard aanwezig op Windows)
- Internet: ook de kaarttegels komen van OpenFreeMap en het lettertype van Google Fonts, allebei zonder sleutel
- Een Telegram-account (optioneel, voor het dagelijkse bericht)

## Snel starten

Start eerst **Docker Desktop**. Open daarna een nieuw PowerShell-venster, zodat `node --version` 22 of hoger toont.

```powershell
git clone <repo-url> iphone-deals
cd iphone-deals
Copy-Item .env.example .env
notepad .env                 # vul je Telegram-token en adressen in
powershell -ExecutionPolicy Bypass -File install.ps1
```

`install.ps1` maakt een databasewachtwoord aan in `.env`, installeert de dependencies, start de database met `docker compose up -d` en daarna de server. Daarna staat **iPhone Deals** op je bureaublad. De eerste keer haalt Docker SQL Server binnen (±1,5 GB). De eerste scrape duurt ongeveer twee minuten. Twee `database unavailable`-regels in `server.log` tijdens het opstarten zijn normaal: de server wacht tot de container klaar is.

Liever zonder installatie proberen? `npm install`, `docker compose up -d`, `npm start` en open <http://localhost:3000>.

**Al een oudere versie met `data.json`?** Na `git pull`: draai `install.ps1` opnieuw. Bij de eerste start met een lege database wordt `data.json` automatisch geïmporteerd.

**Updaten?** Draai na `git pull` eerst `install.ps1 -Uninstall` en daarna `install.ps1`. Dat voert `npm ci` uit en herstart de server. Start je zelf met `npm start`, draai dan eerst `npm ci`: de kaart (MapLibre GL) en de animaties (Motion) worden uit `node_modules` geladen.

## Configuratie (`.env`)

Alle geheimen en persoonlijke instellingen staan in `.env`. Dat bestand staat in `.gitignore` en wordt nooit gecommit; `.env.example` is het sjabloon.

| Sleutel | Standaard | Betekenis |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | – | Token van je bot (zie hieronder). Leeg = geen dagelijks bericht. |
| `TELEGRAM_CHAT_ID` | – | Laat leeg; wordt automatisch ingevuld na je eerste `/start`. |
| `HOMES` | Brussel, Gent | Adressen voor de rijtijd: `Naam:lat,lon;Naam2:lat,lon` |
| `MIN_PROFIT` | `60` | Minimale winst in euro; bepaalt de "koop max"-prijs. |
| `SELL_FACTOR` | `0.9` | Verkoopprijs = mediaan van werkende advertenties × deze factor. |
| `LOW_BATTERY` | `85` | Onder deze batterijgezondheid (%) rekenen we een nieuwe batterij. |
| `DAILY_HOUR` | `9` | Uur van het dagelijkse bericht (0–23). |
| `DAILY_TOP` | `5` | Aantal deals in het bericht. |
| `ALERT_MIN_PROFIT` | `100` | Minimale winst voor een directe melding. |
| `ALERT_EVERY_MIN` | `10` | Om de hoeveel minuten we naar nieuwe advertenties kijken. |
| `KEEP_AWAKE` | `1` | Pc niet laten slapen zolang de server draait; `0` zet dit uit. |
| `PORT` | `3000` | Poort van het dashboard. |
| `HOST` | `127.0.0.1` | Enkel deze pc. `0.0.0.0` = ook andere toestellen op je thuisnetwerk (zie hieronder). |
| `MSSQL_SA_PASSWORD` | – | Wachtwoord van de database. `install.ps1` maakt het aan. |
| `DB_PORT` | `14333` | Poort van de database-container (1433 blijft vrij voor een SQL Server op Windows). |
| `DB_NAME` | `iphone_deals` | Naam van de database. |

Na een wijziging in `.env`: herstart de server (zie Problemen oplossen) of log opnieuw in.

### Telegram instellen

1. Open **@BotFather** in Telegram, stuur `/newbot` en kies een naam.
2. Zet de token in `.env` bij `TELEGRAM_BOT_TOKEN`.
3. Open **je eigen bot** (niet BotFather) en druk op **Start**.
4. Test: `npm run daily` stuurt meteen een bericht. `npm run daily:dry` toont het enkel in de terminal.

### Openen op je gsm of een ander toestel (optioneel)

**Er is geen login.** Iedereen op je netwerk kan het dashboard dan openen, en uit de getoonde afstanden valt ruwweg af te leiden waar je adressen liggen. Doe dit enkel op je eigen thuisnetwerk en stuur de poort **nooit** door op je router (port forwarding).

1. Zet `HOST=0.0.0.0` in `.env` en herstart de server (zie Problemen oplossen).
2. Open de poort in de firewall, in PowerShell **als administrator** (andere `PORT`? pas `3000` aan):

   ```powershell
   New-NetFirewallRule -DisplayName 'PhoneDeals thuisnetwerk' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3000 -Profile Private -RemoteAddress LocalSubnet
   ```

   De regel werkt enkel als je netwerk in Windows op **Privé** staat.
3. Zoek het adres van je pc: `ipconfig`, bij **IPv4-adres** van je wifi- of ethernetadapter. De server zet de mogelijke adressen ook in `server.log` (`Op je wifi: …`).
4. Open op het andere toestel `http://<IPv4-adres>:3000`, bijvoorbeeld `http://192.168.1.20:3000`.

Terugdraaien: haal `HOST` uit `.env`, herstart de server en verwijder de regel, ook als administrator:

```powershell
Remove-NetFirewallRule -DisplayName 'PhoneDeals thuisnetwerk'
```

### Als app op je iPhone (via Tailscale)

[Tailscale](https://tailscale.com) legt een privénetwerk (een *tailnet*) tussen je eigen toestellen. Zo open je het dashboard ook buiten je thuiswifi, zonder dat het op het internet staat. `HOST` blijft `127.0.0.1` en een firewallregel is niet nodig.

1. Kom je van een oudere versie? Werk dan eerst bij en herstart de server (zie **Updaten?** bij Snel starten).
2. Installeer Tailscale op je pc en op je iPhone en log op allebei in met hetzelfde account.
3. Zet in de [beheerconsole van Tailscale](https://login.tailscale.com/admin/dns), bij **DNS**, eerst **MagicDNS** aan en daarna **HTTPS Certificates**. De naam van je pc en van je tailnet komen dan in een openbaar certificatenregister. Staat er iets persoonlijks in je pc-naam, bedenk dan eerst of je dat wil.
4. Geef het dashboard door aan je tailnet, in PowerShell op je pc (andere `PORT`? pas `3000` aan):

   ```powershell
   tailscale serve --bg 3000
   tailscale serve status      # toont het adres
   ```

   Vraagt het commando om iets goed te keuren, volg dan de link. Door `--bg` blijft dit aan, ook na een herstart van de pc.
5. Open op je iPhone, met Tailscale aan, `https://<pc-naam>.<tailnet>.ts.net` in **Safari**.
6. Kies **Deel > Zet op beginscherm**.

Goed om te weten:

- Je pc moet aan staan en je moet ingelogd zijn op Windows.
- **Krijg je een 403?** De naam van je pc in Tailscale moet dezelfde zijn als de computernaam in Windows (`hostname` toont die). Tailscale zet er soms `-1` achter. Pas de naam aan in de beheerconsole, bij **Machines > Edit machine name**. Ook een server die nog op de oude versie draait, geeft een 403.
- **Gebruik nooit `tailscale funnel`.** Dat zet het dashboard op het internet, en er is geen login.
- Iedereen met toegang tot je tailnet kan het dashboard zien.
- Het gratis Personal-abonnement van Tailscale is bedoeld voor niet-commercieel gebruik.

Uitzetten:

```powershell
tailscale serve --https=443 off
```

### Advertenties openen in je 2dehands-account

Log één keer in op 2dehands.be in **Microsoft Edge** en vink "aangemeld blijven" aan. De knop *Open advertentie* opent in datzelfde Edge-profiel, dus je ziet elke advertentie meteen ingelogd en kan de verkoper direct een bericht sturen of bieden.

De app bewaart bewust **geen** 2dehands-wachtwoord: een automatische login loopt tegen de beveiliging van 2dehands (captcha) aan en een wachtwoord in een tekstbestand is een onnodig risico.

## Hoe de cijfers berekend worden

| Cijfer | Berekening |
|---|---|
| **Defect** | Trefwoorden in titel en beschrijving (`kapot`, `barst`, `écran cassé`, `batterij 78%`, …). Ontkenningen zoals "geen barsten" tellen niet. Zegt een advertentie niet wát er kapot is, dan rekenen we met een scherm en tonen we "defect gegokt". |
| **Reparatie** | Goedkoopste degelijke aftermarket-onderdeel per type op mobilesentrix.eu (OLED-toestellen krijgen een OLED-scherm), + 21% btw. Enkel onderdelen, geen arbeid. |
| **Verkoop** | Mediaan van de vraagprijs van werkende toestellen van hetzelfde model (en opslag, bij genoeg voorbeelden) × `SELL_FACTOR`. |
| **Winst** | Verkoop − reparatie − vraagprijs. Niet getoond bij iCloud-lock of bij "bieden vanaf". |
| **Koop max / Bied max** | Verkoop − reparatie − `MIN_PROFIT`. Een vaste prijs hieronder is een *goede deal*; een startbod hieronder is een *biedkans* (geen winstcijfer, geen Telegram-melding). |
| **Rijtijd** | Rechte afstand × 1,3 aan gemiddeld 70 km/u. Een schatting, geen routeplanner. |

Werkende toestellen aan minder dan de helft van de marktprijs krijgen "verdacht goedkoop" en zijn nooit een goede deal.

## Commando's

| Commando | Wat het doet |
|---|---|
| `npm start` | Start de server in de voorgrond (dashboard op `localhost:PORT`). |
| `npm test` | Draait alle tests (`node --test`): rekenlogica, webserver en opslag. De opslagtest gebruikt een aparte database `iphone_deals_test` en wordt overgeslagen zonder database. |
| `npm run daily` | Scrapet en stuurt nu het Telegram-bericht. |
| `npm run daily:dry` | Scrapet en toont het bericht zonder te versturen. |
| `install.ps1` | Achtergrondserver bij login + bureaublad-icoon. |
| `install.ps1 -Uninstall` | Verwijdert taak en icoon; de database-container en je data blijven staan. |
| `docker compose ps` | Toont of de database draait. |
| `docker compose down` | Stopt de database (de data blijft in het volume). |

## Projectstructuur

```
server.js          Start de server, scraper (2dehands + mobilesentrix) en planning
web.js             HTTP-kant: API, bestanden uit public/ en toegangscontroles
store.js           Opslag in SQL Server (laden bij de start, wijzigingen terugschrijven)
docker-compose.yml SQL Server-container met een volume voor de data
lib.js             Pure rekenlogica: model, defecten, onderdelen, waarde, rijtijd + .env-config
lib.test.js        Tests van de rekenlogica (node:test)
store.test.js      Test van opslaan en terugladen (overgeslagen zonder database)
web.test.js        Tests van web.js
daily.js           Dagelijks Telegram-bericht
public/            Dashboard: index.html, css/ en js/ (vanilla, geen build-stap)
docs/DESIGN.md     Ontwerp en naslag van de frontend-modules
start-server.vbs   Start de server onzichtbaar en herstart hem bij een crash
install.ps1        Windows-installatie (taakplanner + snelkoppeling)
app.ico            App-icoon
.env.example       Sjabloon voor je configuratie
```

Lokaal aangemaakt en niet in git: `.env`, `server.log`, `node_modules/`.

## Waar de data staat

Alles staat in SQL Server, in de Docker-container `iphone-deals-db`. De bestanden zitten in het Docker-volume `iphone-deals_mssql-data`, dus ze blijven bewaard bij `docker compose down` en bij een herstart. De database bekijken in **SSMS** (SQL Server Management Studio):

| Veld | Waarde |
|---|---|
| Server name | `127.0.0.1,14333`: gebruik niet `localhost` (zie Problemen oplossen) en zet er een komma tussen, geen dubbelpunt |
| Authentication | SQL Server Authentication |
| Login | `sa` |
| Password | de waarde na `MSSQL_SA_PASSWORD=` in `.env`: `Select-String -Path .env -Pattern '^MSSQL_SA_PASSWORD='` |
| Encryption | Mandatory, met **Trust server certificate** aangevinkt |

Daarna vind je onder **Databases → iphone_deals → Tables**:

| Tabel | Inhoud |
|---|---|
| `listings` | Elke advertentie die ooit gezien is: titel, beschrijving, prijs, stad, coördinaten, link, foto, `posted`, `first_seen`, `last_seen` |
| `price_history` | Vraagprijs en prijstype per advertentie, met tijdstip |
| `parts` | Onderdelenprijzen per model (incl. btw) en wanneer ze opgehaald zijn |
| `alerted` | Advertenties waarvoor al een directe melding verstuurd is |
| `state` | `lastScrape` (laatste volledige scrape) en `lastSent` (dag van het ochtendbericht) |

**Prijsgeschiedenis:** er komt een rij bij als een advertentie voor het eerst wordt opgeslagen, en daarna enkel als een scrape een andere prijs of een ander prijstype ziet. De geschiedenis begint bij de update naar deze versie: advertenties van daarvoor starten met hun laatst bekende prijs, oudere wijzigingen zijn niet bewaard.

Winst, reparatiekost en rijtijd worden niet opgeslagen: die berekent `lib.js` telkens opnieuw. Bij de allereerste start met een lege database wordt een bestaand `data.json` (de vroegere opslag) automatisch geïmporteerd. Het bestand blijft daarna staan als back-up.

## Best practices

- **Geheimen alleen in `.env`.** Nooit tokens in code, commits of issues. Gelekt? Trek de token in via @BotFather (`/revoke`) en zet de nieuwe in `.env`.
- **Test voor je iets aan de logica verandert.** `npm test` moet groen blijven; voeg een test toe bij elke nieuwe regel voor defecten of modellen.
- **Gebruik `npm run daily:dry`** om het bericht te controleren zonder je telefoon te spammen.
- **Scrape beleefd.** De app wacht tussen elke aanvraag en haalt om de 10 minuten enkel de nieuwste ±90 advertenties op en één keer per uur alles. Verlaag die intervallen niet: zo blijft je IP welkom en belast je de sites niet.
- **Gebruik de data enkel voor jezelf.** Advertenties en prijzen zijn van 2dehands, de verkopers en mobilesentrix. Publiceer of verkoop ze niet.
- **Controleer altijd zelf de foto's en de verkoper** voor je ergens heen rijdt. De defectherkenning werkt op trefwoorden en mist dingen.
- **Back-up** is enkel nodig voor de database als je de historiek wil bewaren: `docker exec iphone-deals-db /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -P "<wachtwoord>" -C -Q "BACKUP DATABASE iphone_deals TO DISK='/var/opt/mssql/iphone_deals.bak'"`. Al de rest staat in git of `.env`.

## Problemen oplossen

- **`database unavailable` in `server.log`:** Docker Desktop draait niet of de container staat uit. Start Docker Desktop of `docker compose up -d`; de server probeert om de 10 s opnieuw.
- **SSMS: "The remote computer refused the network connection" (Error 1225):** je gebruikt `localhost`. Dat wordt IPv6 (`::1`), maar de container luistert alleen op IPv4. Gebruik `127.0.0.1,14333`. Met `localhost,1433` kom je op de SQL Server van Windows zelf, niet op deze database.
- **Dashboard laadt niet:** kijk in `server.log`. Draait de taak? `Get-ScheduledTask -TaskName 'iPhone deals server'`
- **Server herstarten na een wijziging:** `install.ps1 -Uninstall` en daarna `install.ps1`, of opnieuw inloggen op Windows.
- **Geen Telegram-bericht:** `npm run daily` toont de fout. "Stuur eerst een bericht" betekent dat je bot nog geen `/start` kreeg.
- **Poort bezet (`EADDRINUSE`):** een andere app gebruikt de poort; kies een andere `PORT` in `.env` en installeer opnieuw.
- **Reparatiekost "?":** mobilesentrix heeft (nog) geen onderdelen voor dat model.

## Beperkingen

- 2dehands geeft enkel de nieuwste ±1500 advertenties terug (ongeveer twee weken).
- Beschrijvingen komen ingekort binnen (±200 tekens), dus sommige defecten worden niet gezien.
- Verkoopprijzen zijn gebaseerd op vraagprijzen, niet op echte verkoopprijzen.
- Meldingen komen enkel als de pc aan staat, aan de lader hangt, open staat en je bent ingelogd. Stond hij uit, dan komt het ochtendbericht bij de volgende opstart.
