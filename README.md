# iPhone Deals

Lokale Windows-app die iPhone-advertenties op [2dehands.be](https://www.2dehands.be) volgt en per toestel berekent of het een goede koop is: wat een eventuele reparatie kost (onderdelenprijzen van [mobilesentrix.eu](https://www.mobilesentrix.eu)), voor hoeveel je het kan doorverkopen, hoeveel winst je maakt en hoe ver je ervoor moet rijden. Elke ochtend krijg je de beste deals via Telegram.

![Demo van iPhone Deals: dashboard, beste deal, zoeken, reparatiekost en Telegram-melding](docs/demo.gif)

<sub>Demo met verzonnen advertenties; geen echte verkopers of adressen. Toont nog het vorige dashboard.</sub>

Het dashboard heet in de app **PhoneDeals**; de repository, de map, de Windows-taak en de database houden hun oude naam. Het heeft drie weergaven (Deals, Kaart en Analyse) en een licht, donker of systeemthema. Je browser onthoudt het thema en de filters, behalve het filter op dag.

## Functies

- Dashboard met de beste deals, kapotte en werkende toestellen, een knop "Nieuw vandaag", filters op model, periode (de laatste n dagen, zelf in te typen), winst, maximale vraagprijs, rijtijd en zoekterm.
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

De sleutels voor de online versie staan bij [Online versie](#online-versie).

Na een wijziging in `.env`: herstart de server (zie Problemen oplossen) of log opnieuw in.

### Telegram instellen

1. Open **@BotFather** in Telegram, stuur `/newbot` en kies een naam.
2. Zet de token in `.env` bij `TELEGRAM_BOT_TOKEN`.
3. Open **je eigen bot** (niet BotFather) en druk op **Start**.
4. Test: `npm run daily` stuurt meteen een bericht. `npm run daily:dry` toont het enkel in de terminal.

### Met accounts op je eigen pc

Zet [`pocketbase.exe`](https://github.com/pocketbase/pocketbase/releases) (0.40.6) in de map `pb/` en herstart de server. De app start PocketBase dan zelf mee, en op hetzelfde adres vraagt ze voortaan een login. Scrapen en je gewone Telegram-berichten blijven werken.

- De uitnodigingscode om een account te maken staat in `pb/uitnodigingscode.txt`. De accounts staan in `pb/pb_data`: maak daar een back-up van als je de map verplaatst.
- PocketBase zelf is enkel op deze pc bereikbaar. De app wel op je thuisnetwerk, over gewone http: gebruik een wachtwoord dat je nergens anders gebruikt.
- "Wachtwoord vergeten" werkt hier niet, want er is geen mail ingesteld.
- Zonder login verder: hernoem `pb/pocketbase.exe` en herstart de server. De accounts blijven bewaard.

### Openen op je gsm of een ander toestel (optioneel)

**Zonder PocketBase is er geen login.** Iedereen op je netwerk kan het dashboard dan openen, en uit de getoonde afstanden valt ruwweg af te leiden waar je adressen liggen. Doe dit enkel op je eigen thuisnetwerk en stuur de poort **nooit** door op je router (port forwarding).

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

## Online versie

> **Nog niet online zetten zonder toestemming van 2dehands.** De online versie toont advertenties van 2dehands aan andere mensen. Daarvoor heb je eerst hun toestemming nodig, en die is **niet geregeld**. Tot dan geldt: test op je eigen pc.

Dezelfde app, met accounts, voor enkele vrienden die je zelf uitnodigt. Je pc blijft scrapen en stuurt na elke geslaagde scrape de advertenties door. `online.js` toont ze op een website, met [PocketBase](https://pocketbase.io) voor de accounts en de laatst ontvangen advertenties. Staat je pc uit, dan blijft de site werken met die laatste gegevens.

Elke gebruiker maakt een account met je uitnodigingscode en kiest eigen vertrekplaatsen, een eigen minimumwinst en eventueel meldingen via een eigen Telegram-bot. Gebruikers zien niets van elkaar. Dezelfde accounts kunnen ook op je eigen pc: zie [Met accounts op je eigen pc](#met-accounts-op-je-eigen-pc). De technische afspraken staan in [docs/ONLINE.md](docs/ONLINE.md).

**Stand:** gebouwd en getest op de eigen pc. **Op Hostinger zelf is nog niets getest**; wat daarvan afhangt, staat hieronder met *(niet getest op Hostinger)*.

### Instellingen op de website

Vul ze in bij de omgevingsvariabelen van de Node-app in Hostinger, nooit in een bestand in git. Ontbreekt er een of is ze fout, dan start de app niet en noemt de log de naam (nooit de waarde).

| Sleutel | Betekenis |
|---|---|
| `PUBLIC_URL` | Het adres van de site, met `https://` en zonder `/` op het einde. Exact het adres dat bezoekers gebruiken, dus let op `www`. |
| `PORT` | Poort van de app. Geeft Hostinger zelf een poort door *(niet getest op Hostinger)*, vul dan niets in. |
| `PB_URL` | Adres van PocketBase. Leeg = hetzelfde als `PUBLIC_URL`, wat op Hostinger klopt. |
| `PB_SUPERUSER_EMAIL`, `PB_SUPERUSER_PASSWORD` | De beheerder van PocketBase. |
| `INVITE_CODE` | De code die je aan vrienden geeft. Minstens 12 tekens. |
| `SYNC_KEY` | Geheime sleutel tussen je pc en de site. Minstens 32 tekens, zonder spaties of accenten. |
| `SELL_FACTOR`, `LOW_BATTERY` | Zoals op je pc. Zet ze **op allebei gelijk**, anders toont de site andere winsten dan je pc. |
| `GEOCODER_URL` | Leeg laten: dan zoekt Photon (OpenStreetMap) de straten op. |

Een sleutel maken, in PowerShell: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

### Instellingen op je pc (`.env`)

| Sleutel | Betekenis |
|---|---|
| `SYNC_URL` | Het adres van de site, hetzelfde als `PUBLIC_URL`. Leeg = niets doorsturen (standaard). |
| `SYNC_KEY` | Dezelfde sleutel als op de site. |
| `PB_URL`, `PB_SUPERUSER_EMAIL`, `PB_SUPERUSER_PASSWORD` | **Enkel** om gegevens van gebruikers op te halen (zie verder). |

### Online zetten op Hostinger Free, stap voor stap

Stappen met **(jij)** kan alleen de eigenaar doen: ze vragen een account, een wachtwoord of een beslissing. De namen van knoppen in Hostinger kunnen verschillen *(niet getest op Hostinger)*.

1. **(jij)** Regel de toestemming van 2dehands.
2. **(jij)** Kijk in je Hostinger-account of je het gratis plan te zien krijgt. Niet elk account krijgt het. Het duurt 12 maanden, en de site gaat slapen na 7 dagen zonder bezoek.

   **Kijk ook eerst of je PocketBase kan maken.** Volgens [Hostinger](https://www.hostinger.com/support/hostinger-free-plan-limits-and-whats-included/) hoort er één PocketBase-database bij het gratis plan. De [hulppagina over PocketBase](https://www.hostinger.com/support/how-to-add-a-pocketbase-backend-to-a-website-at-hostinger/) beschrijft het menu **Websites > Manage site > Databases**, maar vraagt een Web- of Cloudplan en zegt dat PocketBase stap voor stap wordt uitgerold (gelezen op 22 december 2026). Zie je dat menu nog niet, maak dan enkel de site (stap 3 en 4) en kijk of op de kaart PocketBase de knop **Create** staat. Ontbreekt die, stop dan en vraag het aan Hostinger: zonder PocketBase werkt de online versie niet.
3. Maak een zip van de code. Zo gaan `.env`, `export/` en `node_modules/` nooit mee, want alleen bestanden uit git komen erin:

   ```powershell
   git archive --format=zip -o ..\phonedeals-online.zip online/accounts
   ```

   Is de branch al samengevoegd, schrijf dan `main` in plaats van `online/accounts`.
4. **(jij)** Maak in Hostinger een Node.js-website met die zip. Kies Node 22 of nieuwer. Het startbestand is **`online.js`** (of het commando `npm run start:online`). Kies nooit `server.js` of `npm start`: dat is de lokale app, die scrapet en een SQL Server zoekt.
5. **(jij)** Vul alle omgevingsvariabelen hierboven in, behalve de twee van de beheerder als je die nog niet hebt.
6. **(jij)** Maak PocketBase: **Websites > Manage site > Databases > PocketBase > Create**. Bewaar het e-mailadres en een lang, uniek wachtwoord in je wachtwoordbeheerder. Het wachtwoord wordt maar één keer getoond.

   Krijg je hier fout 422, dan heeft je account PocketBase nog niet. Stop dan en vraag het aan Hostinger.
7. **(jij)** Vul `PB_SUPERUSER_EMAIL` en `PB_SUPERUSER_PASSWORD` in en start de app **meteen**. Een nieuwe PocketBase laat iedereen accounts maken tot onze app ze bij de eerste start dichtzet. In de log (volgens Hostinger: het dashboard van de site, **Runtime Logs**) hoort te staan: `ready, 0 ads loaded`. Bij elke nieuwe versie begint die log opnieuw.
8. **(jij)** Open `https://<je-site>/_/`, log in en kijk bij `users`: die moet leeg zijn. Staat er een onbekende, verwijder die. Doe dit in een privévenster of een ander browserprofiel en log daarna uit, want het beheer staat op hetzelfde adres als de app.
9. **(jij)** Doe de twee controles hieronder (Host en IP-adressen).
10. **(jij)** Zet `SYNC_URL` en `SYNC_KEY` in `.env` op je pc en herstart de server. Na de volgende scrape staan de advertenties online. Niet wachten? `node online/push-once.js` stuurt één keer wat al in de database staat, zonder te scrapen.
11. Maak een account, doorloop de stappen en geef pas daarna het adres en de uitnodigingscode door.

### Twee controles na de eerste start

Deze twee hangen af van hoe Hostinger bezoekers doorstuurt, en zijn dus **niet getest op Hostinger**.

**1. Komt het adres van de site goed door?**

- *Wat je ziet als het fout is:* elke pagina toont `{"error":"host"}` (403). In de log staat `refused (403): Host is "…", X-Forwarded-Host is "…", PUBLIC_URL says …`.
- *Wat je doet:* is `Host` gewoon je echte adres (met of zonder `www`, of het tijdelijke domein), pas dan `PUBLIC_URL` aan en herstart. Is `Host` iets interns zoals `127.0.0.1:3000`, dan geeft de proxy je adres niet door. Dat los je niet op met een instelling: de controle in `online.js` (zoek op `given !== host`) moet dan `X-Forwarded-Host` gebruiken. Doe dat alleen als de log daar je echte adres toont.

**2. Ziet PocketBase het echte IP-adres van bezoekers?**

- *Waarom:* PocketBase telt logins per IP-adres. Ziet het iedereen als één adres, dan deelt onze server die telling met vreemden. Met 10 foute pogingen per minuut kan een vreemde onze server dan buitensluiten.
- *Hoe je kijkt:* open `https://<je-site>/_/` op je gsm, **met wifi uit**, en ga naar **Settings > Application > IP proxy headers**. Daar staat welk adres PocketBase ziet en welke header het vond. Vergelijk met je echte IP-adres (zoek op "what is my ip").
- *Wat je doet als het niet klopt:* vul bij **Trusted IP proxy headers** de gevonden header in (vaak `X-Forwarded-For`), laat **IP priority** op **Use rightmost IP** staan, bewaar en kijk opnieuw. Kies "leftmost" niet: dat deel kan een bezoeker zelf verzinnen. Onze app laat deze instelling met rust.
- *Wat je ziet als iemand het misbruikt:* `not ready, trying again: PocketBase: superuser kan niet inloggen (429)` in de log, en "niet bereikbaar" op de site. Het gaat vanzelf over als de pogingen stoppen.

### Mail voor "wachtwoord vergeten"

Er is nog geen maildienst gekozen. **Zonder maildienst werkt alles behalve de herstelmail**: aanmelden, inloggen, deals, kaart, instellingen en Telegram. "Wachtwoord vergeten" zegt dan wel dat er een mail komt, maar er komt niets aan. Intussen kan je zelf helpen: open `/_/`, kies de gebruiker bij `users` en geef een nieuw wachtwoord in.

**(jij)** Later instellen, in `/_/` bij **Settings > Mail settings**: vul **Sender address** in (een adres dat je maildienst toelaat), zet **Use SMTP mail server** aan, vul de gegevens van je maildienst in en gebruik **Send test email**. Zolang één van de twee ontbreekt, komt er niets aan. Vraagt iemand binnen 2 minuten een tweede mail, dan wordt die zonder melding overgeslagen.

### Testen op je eigen pc

`npm test` draait alles. De tests met accounts en de volledige proef (`online/integration.test.js`) hebben PocketBase 0.40.6 nodig: zet `pocketbase.exe` in de map `pb/`. Ontbreekt het, dan worden ze overgeslagen.

Zelf rondklikken, in één PowerShell-venster:

```powershell
$env:PB_SUPERUSER_EMAIL = 'test@example.test'
$env:PB_SUPERUSER_PASSWORD = node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
$env:SYNC_KEY = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
$env:INVITE_CODE = 'alleen-om-te-testen'
$env:PUBLIC_URL = 'http://localhost:3100'
$env:SYNC_URL = $env:PUBLIC_URL
$env:PB_URL = 'http://127.0.0.1:8090'
$env:PORT = '3100'
pb\pocketbase.exe superuser upsert $env:PB_SUPERUSER_EMAIL $env:PB_SUPERUSER_PASSWORD --dir pb\test\data
$pocketbase = Start-Process pb\pocketbase.exe 'serve --http 127.0.0.1:8090 --dir pb\test\data' -PassThru -WindowStyle Hidden
$site = Start-Process node online.js -PassThru -NoNewWindow
node online/push-once.js        # leest je echte database, scrapet niet
```

Open daarna <http://localhost:3100>. Klaar? `Stop-Process $site.Id, $pocketbase.Id`, verwijder de map `pb\test` en sluit het venster.

### Terugdraaien

- **Doorsturen stoppen:** maak `SYNC_URL` leeg in `.env` op je pc en herstart de server. De lokale app merkt er niets van.
- **Site stoppen (jij):** zet de Node-app uit in Hostinger. PocketBase blijft dan nog bereikbaar op `/api` en `/_/`, maar is dichtgezet.
- **Vorige versie terugzetten (jij):** maak een zip van de vorige commit (`git archive --format=zip -o ..\vorige.zip <commit>`) en zet die online. Accounts en advertenties staan in PocketBase en blijven bewaard.
- **Alles weg (jij):** haal eerst de gegevens op die je wil houden (of maak een back-up in `/_/` bij **Settings > Backups**) en verwijder dan PocketBase en de site. Dat kan je niet ongedaan maken.

### Gegevens van gebruikers ophalen

Zet `PB_URL` (het adres van de site), `PB_SUPERUSER_EMAIL` en `PB_SUPERUSER_PASSWORD` in `.env` op je pc en draai:

```powershell
node online/export-users.js
```

Dat maakt `export/users-<datum>.json` met per gebruiker een willekeurige sleutel, naam, vertrekplaatsen met coördinaten en instellingen. Er staan geen e-mailadressen, wachtwoorden of Telegram-codes in. De plaatsen zijn **niet geanonimiseerd**: bewaar het bestand veilig en deel het niet. De map `export/` staat niet in git.

Wil iemand weg? Verwijder de gebruiker in `/_/` bij `users`. De Telegram-koppeling verdwijnt mee; oude exportbestanden wis je zelf.

### Goed om te weten

- **Herstart de app** als je `public/index.html` aanpast (de beveiliging van de scripts wordt bij de start berekend) en als je PocketBase opnieuw aanmaakt.
- **Limieten:** alle bezoekers samen hebben 60 aanmeld-, login- en herstelpogingen per minuut. Eén persoon kan die opgebruiken, en dan moet iedereen even wachten. Wie al ingelogd is, merkt er niets van. Na 10 foute wachtwoorden is een e-mailadres 15 minuten geblokkeerd, ook voor de echte eigenaar.
- **Uitloggen** wist de sessie in die browser. Een gestolen sessie blijft tot 30 dagen geldig; een nieuw wachtwoord maakt ze meteen ongeldig.
- **Meldingen** via Telegram gaan naar de eerste 500 gebruikers met een gekoppelde bot. Er is online geen ochtendbericht.
- **Nog te meten op Hostinger:** geheugen, opstarttijd en hoe snel PocketBase wakker wordt. Op de pc gebruikten app en PocketBase samen ongeveer 127 MB, met ruim 3.000 advertenties.

## Commando's

| Commando | Wat het doet |
|---|---|
| `npm start` | Start de server in de voorgrond (dashboard op `localhost:PORT`). |
| `npm test` | Draait alle tests (`node --test`): rekenlogica, webserver, opslag en de online versie. De opslagtest gebruikt een aparte database `iphone_deals_test` en wordt overgeslagen zonder database. |
| `npm run start:online` | Start de online versie (zie Online versie). |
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
message.js         Tekst van de Telegram-melding, gedeeld met de online versie
online.js          Server van de online versie
online.test.js     Tests van online.js
online/            Accounts, adressen, Telegram per gebruiker, doorsturen, export en hun tests
public/            Dashboard: index.html, css/ en js/ (vanilla, geen build-stap)
docs/DESIGN.md     Ontwerp en naslag van de frontend-modules
docs/ONLINE.md     Afspraken van de online versie
start-server.vbs   Start de server onzichtbaar en herstart hem bij een crash
install.ps1        Windows-installatie (taakplanner + snelkoppeling)
app.ico            App-icoon
.env.example       Sjabloon voor je configuratie
```

Lokaal aangemaakt en niet in git: `.env`, `server.log`, `node_modules/`, `pb/`, `export/`.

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
- **Gebruik de data enkel voor jezelf.** Advertenties en prijzen zijn van 2dehands, de verkopers en mobilesentrix. Publiceer of verkoop ze niet. Ook de [online versie](#online-versie) mag je pas met anderen delen na toestemming van 2dehands.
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
