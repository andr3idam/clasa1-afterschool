# Clasa 1 — afterschool (prezență, mese, bani) — ghid pentru cine continuă lucrul

Aplicație web pentru **o singură clasă de afterschool**. Învățătoarea notează zilnic, de pe telefon,
prezența și comenzile de masă; la finalul lunii se calculează automat suma fiecărui copil
(zile × tarif afterschool + porții × preț masă); părinții își văd copilul și plățile, iar un părinte
colector strânge banii de catering.

Dacă ai ajuns aici fără context: citește, în ordinea asta — `docs/cerinta-initiala.md` (ce s-a cerut),
`docs/superpowers/specs/2026-12-03-clasa1-afterschool-design.md` (cum e gândit),
`docs/superpowers/plans/2026-12-03-clasa1-implementare.md` (cum s-a construit), `README.md` (cum se rulează),
apoi secțiunile „Capcane" și „De făcut" de mai jos.

> **Stare (2026-12-03): în testare, nu în folosință reală.** Toate lunile, facturile și plățile din baza de
> producție sunt date de probă. Înainte de lansare: Facturi → „Resetează luna" pe fiecare lună folosită la teste
> (vezi „De făcut"). Repo-ul GitHub e sursa de adevăr; producția e mereu ultimul commit de pe `main`.

## Ce face, pe ecrane

| Ecran | Cine | Ce face |
|---|---|---|
| `/azi` | învățătoarea | un rând per copil, butoane mari Prezent/Absent + Masă; implicit toți prezenți, fără masă (se notează doar excepția); bara de jos: Toți prezenți / Toți absenți / 🍽 Masă toți / Fără masă / Zi liberă; salvare prin coadă offline + indicator „Salvat ✓"; în zi de vacanță doar „Am ținut program azi" |
| `/luna` | învățătoarea | calendarul lunii, corectabil retroactiv până la închidere |
| `/facturi` | învățătoarea | coloane Afterschool · Engleză · **Învățătoare** · Masă · Total (gri); „Închide luna" (cu confirmare dacă mai sunt zile de program), „Redeschide luna" (și cu plăți), „Resetează luna" (zona roșie, confirmare scrisă); raport A4 |
| `/plati` | învățătoarea | card per copil: stare (De încasat / Parțial / ✓ Achitat), rândul **Învățătoare** cu butonul „Achitat" (cash), rândul **Masă** informativ (la colector); filtru „De încasat / Toți"; „Corectează" în istoric; „Trimite rezumatul pe WhatsApp" (text cu resturile, la foaia de partajare / clipboard) |
| `/copii` | învățătoarea | adaugă copii, aprobă cereri de cont (sus, evidențiate), creează conturi, resetează parole, desemnează colectorul, **dezactivează / reactivează / șterge** conturi de părinte și **copii** (ștergerea unui copil ia prezența, facturile, plățile lui și conturile legate; cu plăți în istoric cere numele copilului scris) |
| `/setari` | învățătoarea | tarifele (doar afișate) + calendarul școlar cu starea fiecărei zile |
| `/ajutor` | orice cont logat | „Cum se folosește" — pași scurți pe ecrane; linkul e **doar** în meniul de sub nume, deasupra „Ieși din cont" |
| `/parinte` | părintele | vede **doar** copilul lui: zile, porții, engleză, totalul lunii, istoric zilnic |
| `/clasa` | părintele colector | raportul întregii clase + „Achitat" (transfer) pe masă + același rezumat de WhatsApp |
| `/inregistrare` | oricine | pas 1 codul clasei; pas 2 (doar cu cod corect) copilul + contul → așteaptă aprobarea |

Login pe **nume de utilizator** (nu email). Părintele se poate înregistra singur la `/inregistrare` cu
codul clasei, iar învățătoarea aprobă contul. Învățătoarea poate crea conturi direct.

## Reguli de business (importante, nu le „îmbunătăți" fără să întrebi)

- **Două buzunare separate**: afterschool = zile × tarif → se dă învățătoarei, cash; masă = porții × preț →
  se plătește cateringului, **prin transfer către părintele colector**. Serverul impune:
  învățătoarea poate marca doar `cash` pe `invatatoare`, colectorul doar `transfer` pe `masa`
  (`src/routes/plati.js`). Nu pune înapoi buton de „cash masă".
- **Implicit = prezent, fără masă.** Un rând lipsă din `prezenta` înseamnă „valoarea implicită", nu „necunoscut".
- **Zi liberă din calendar = netaxată și blocată**; se deblochează explicit din `/azi` („Am ținut program azi").
  Importul calendarului nu trece niciodată peste o zi notată manual.
- **Închiderea lunii curente înainte de final cere confirmare**: API-ul răspunde 409 `zile-ramase` (cu
  numărul zilelor de program rămase) până nu primește `confirmaZileRamase=1`; dialogul arată numărul înainte.
- **Factura lunii în curs e provizorie** (`facturi.provizoriu = 1`), recalculată la fiecare deschidere a
  ecranului, ca să se poată încasa în timpul lunii; „Închide luna" o îngheață (`provizoriu = 0`) și
  **păstrează plățile deja înregistrate**.
- **Înregistrarea părinților are doi pași**: întâi codul clasei, abia după un cod corect apare lista copiilor.
  Numele copiilor nu apar în niciun răspuns fără cod corect; 10 coduri greșite / 15 min / IP → 429.
- **Resetarea lunii** (Facturi → „Resetează luna", `POST /api/reseteaza-luna`, confirmare = luna scrisă `AAAA-LL`):
  șterge plățile, facturile, închiderea, prezența și notițele zilelor din luna aceea; păstrează zilele din calendar
  (`sursa='calendar'`), copiii, conturile și celelalte luni. Scrie întâi `data/backups/reset-<luna>-<ts>.json`.
- **Corecțiile** nu editează istoricul: se adaugă o linie **negativă** cu motiv obligatoriu, cel mult cât
  s-a încasat pe buzunarul respectiv, fiecare rol doar pe buzunarul lui.
- Tarifele stau în configurație, nu în UI: `tarifAfterschoolZi`, `pretMasaZi`, `pretEnglezaLectie` (20), `ziEngleza` (3).
- **Sesiunea ține 30 de zile**, `zileSesiune` în config, pentru ambele roluri — decizie luată de utilizator:
  „nu vrem să se logheze prea des". E **glisantă**: se socotește de la ultima folosire, iar cookie-ul e
  rescris cel mult o dată pe oră (expirarea se rotunjește la oră, ca două cereri paralele să nu-și calce
  tokenul — vezi `test/sesiune-glisanta.test.js`). Altfel te-ai reloga la 30 de zile de la login, chiar dacă
  ai intrat în fiecare zi. Siguranța stă în `sesiune_ver`: resetarea parolei și dezactivarea scot instant toate
  sesiunile, indiferent de durată.
- **Engleza**: o lecție în ziua `ziEngleza` (miercuri) pentru **fiecare copil prezent într-o zi cu program**; fără
  înscriere separată. Se adună la **afterschool** (cash la învățătoare, același buzunar). Miercuri liberă sau absent =
  nimic. Factura păstrează `lectii_engleza` + `total_engleza` (deja incluse în `total_afterschool`). `pretEnglezaLectie: 0`
  oprește engleza. Facturi și raportul printat (ecranele învățătoarei): Afterschool · Engleză · **Învățătoare** (= cele două, o singură plată cash) · Masă. Totalul general (cu masa) rămâne, dar discret (gri, „pentru părinți") — banii nu ajung toți la învățătoare.
- **Facturi doar între `primaLuna` (config, implicit `2026-09`) și luna curentă.** Ecranele pe alte luni doar
  afișează; nu creează facturi provizorii, nu se închid, nu primesc plăți (o lună deja închisă rămâne plătibilă).
- **Parola temporară blochează tot** până la `/schimba-parola` (GET → redirect, API → 403 `schimba-parola`).
- **Sesiuni revocabile**: cookie `id.sesiune_ver.exp.sig`; `sesiune_ver` crește la schimbarea/resetarea parolei
  și la dezactivare. Cookie-urile vechi `id.exp.sig` se citesc ca versiunea 0 (nimeni nu e scos la deploy).
- **CSRF eșuat**: `/api/*` → JSON 403; formular fără sesiune → `/login`; formular cu pagină veche → HTML „Reîncarcă".

## Interfață (tema „Albinuțe")

- **Ce e logat = un singur buton**, în dreapta sus (`.nav .iesire button.cine` în `views/partial/nav.ejs`): scrie
  doar numele, cu o săgeată mică. La atingere se deschide un **meniu mic sub el**, cu „Ieși din cont" (nu dialog,
  nu întrebare în mijlocul ecranului). Meniul e construit în `public/app.js`, stă în `<body>` și e
  `position: fixed` — altfel `overflow-x: auto` al navbar-ului l-ar tăia. Se închide la click în afară, Escape,
  scroll și resize. Butonul e în continuare un formular POST cu CSRF, deci **fără JS iese direct**, fără meniu.
  Ce se scrie acolo (`res.locals.etichetaUser`): la **învățătoare, numele de utilizator** („invatatoare"),
  nu rolul; la părinți, primul cuvânt din nume („Popescu"), nu „popescu".
  Sub 460px taburile se strâng, sub 360px albinuța se ascunde — regulile stau la **finalul** `app.css`,
  altfel le bat cele din blocul temei.
- **Capcană de CSS**: `dialog.dialog-suma label { display: block }` învinge atributul `hidden` (stilul autorului
  bate stilul browserului). De aceea există `dialog.dialog-suma [hidden] { display: none !important }` — fără ea,
  câmpul de confirmare scrisă apărea în orice dialog, chiar când nu era nevoie.

- Culori în `public/app.css` (`:root`): miere `--miere` pe butoanele principale (text închis pe ea, nu alb),
  chihlimbar `--accent` pentru linkuri, verde = prezent, roșu = absent, **albastru `--masa` = are masă** (ca să nu
  se confunde cu mierea). Fundal cu faguri (`--fagure`, SVG inline). Mod întunecat prin `prefers-color-scheme`.
- Marca e **text**, nu imagine: „After School" + hexagon „1C" + „Albinuțe" (`views/partial/marca.ejs`,
  `MARCA` în `src/app.js`) cu albina `public/bee.svg`. Iconițele (`icon-*.png`, `favicon.png`) sunt albina pe miere.
  Logo-ul-imagine al clasei a fost scos: arăta pixelat și cu halou alb pe fundal întunecat.
- **CSS/JS au versiune în URL** (`app.css?v=<hash>`, `versiuneStatice()`): fără ea, un telefon a arătat HTML nou cu
  stilul vechi din cache (butoane albastre). Orice fișier static nou inclus în pagini trebuie să primească `?v=`.
- **Două teme**: `albinute` (implicită) și `clasic` (gri/albastru, cea dinainte). Comutator în subsolul fiecărei
  pagini → `GET /tema/<nume>?inapoi=<cale>` pune cookie-ul `c1tema` (1 an) și se întoarce doar în aplicație.
  Tema clasică e un bloc `html[data-tema="clasic"]` la finalul `app.css`, care suprascrie variabilele.
- **Cardul de pe Plăți** (învățătoarea): bară colorată pe margine + pastilă de stare (`stare-datorie` „De încasat" /
  `stare-partial` „Parțial" / `stare-achitat` „✓ Achitat"); dedesubt rânduri-grilă aliniate pe toate cardurile
  (`.pr`: etichetă + detaliu | sumă | acțiune 104px): **Învățătoare** (afterschool + engleză, rest sau total, „Achitat")
  și **Masă** (gri, „la colector", ✓ sau …); istoricul în `<details>` „Încasări (n)". JS-ul de plată depinde de
  `.plata[data-factura]`, `.buzunar[data-rest]` (= rândul `.pr-inv`), `[data-plata]`, `[data-corectie]` — păstrează-le.
- **Azi salvează printr-o coadă** (`public/coada.js`, testată în `test/coada.test.js`): fiecare atingere se trimite
  imediat; fără rețea rămâne în `localStorage` (`c1-coada`, max 12 h, doar ultima valoare per copil/zi/câmp) și se
  retrimite la `online`, la revenirea în aplicație și la 8 s. Indicator în bara de jos („Salvat ✓" / „Nesalvat (n)");
  plecarea cu modificări nesalvate cere confirmare (dialog propriu pe linkuri + `beforeunload`). Erorile serverului
  (lună închisă, zi blocată) nu se reîncearcă: se anulează vizual cu banner roșu.
- **Bara de jos de pe Azi** e un singur rând de 5 butoane compacte (etichetă pe 2 rânduri, nume complet în
  `aria-label`): Toți prezenți / Toți absenți / 🍽 Masă toți / Fără masă / Zi liberă. Acțiunile în bloc trec prin
  `aplicaBulk()` (`src/routes/azi.js`): exact unul din `prezent` sau `comanda`; „Masă toți" pune masă **doar copiilor
  prezenți**; prezența nu se schimbă la masă și invers. Butoanele nu cer confirmare (ca „Toți absenți").
- Meniul zilei a fost scos din Azi (și `/api/meniu`); coloana `zile.meniu` rămâne în schemă, nefolosită.
- „Masă" pe Azi își schimbă și textul (`🍽 Masă` / `Fără masă`), nu doar culoarea.
- Plăți / Raportul clasei: filtru „De încasat / Toți" (JS în `app.js`, fără JS se văd toți). Pe Raportul clasei
  (colectorul) buzunarul pe care nu-l încasează e încă afișat compact (`.buzunar.info`) — n-a primit redesign-ul
  cardului de pe Plăți (vezi „De făcut").
- Butonul de plată se numește **„Achitat"** pe ambele ecrane; dialogul vine cu suma rămasă precompletată
  (o atingere = plată completă), se poate schimba pentru plată parțială.
- **Capcană**: butoanele mici au clasa `mic` (`btn mic`), la fel ca textele mici — un selector ca `.mic + .mic`
  ascunde și butoanele (butonul de transfer al colectorului a dispărut așa). Țintește `span.mic`.

## Unde rulează (producție)

- URL public: `https://myflix.go.ro/clasa1/` — **sub-cale**, nu subdomeniu (domeniul nu are wildcard DNS).
- Container `clasa1` pe **app01 (`dam@192.168.1.12`)**, port intern `8099`.
- Sursa pe server: `/opt/clasa1/app`; config: `/opt/clasa1/config/config.json` (bind, read-only);
  date: volumul Docker `clasa1_clasa1_data` → `/app/data/clasa1.db` (+ WAL, + `data/backups/`).
- Variabile în container: `BASE_PATH=/clasa1`, `DB_PATH=/app/data/clasa1.db`,
  `CONFIG_PATH=/app/config/config.json`, `SESSION_SECRET` (în `.env`, **niciodată în git**), `TZ=Europe/Bucharest`, `PORT=8099`.
- Fișierul compose stă în volumul `dockhand_data`, la `/app/data/stacks/clasa1/docker-compose.yml`
  (stack gestionat cu Dockhand; vezi skill-ul `dockhand-stacks` și `homelab-stacks/app01/stacks/clasa1/README.md`).
- Ruta Caddy: `myflix.go.ro/clasa1/*` → `app01:8099`, fără strip de prefix — în repo-ul `homelab-stacks`.

### Cum se publică o modificare

```bash
cd ~/clasa1
npm test                                   # toată suita, nu doar testul nou
H=$(git rev-parse --short HEAD)
ssh dam@192.168.1.12 "sudo docker tag clasa1:1 clasa1:pre-$H"   # imaginea veche, pentru revenire
tar czf - src views public scripts package.json package-lock.json Dockerfile \
  | ssh dam@192.168.1.12 'sudo tar xzf - -C /opt/clasa1/app'
ssh dam@192.168.1.12 'sudo docker build -q -t clasa1:1 /opt/clasa1/app'
# repornire prin compose-ul stack-ului (nu edita docker-compose.yml din deployment la întâmplare)
ssh dam@192.168.1.12 'docker run --rm -v dockhand_data:/app/data -v /var/run/docker.sock:/var/run/docker.sock \
  -w /app/data/stacks/clasa1 docker:27-cli sh -c "docker compose --env-file .env up -d --force-recreate"'
ssh dam@192.168.1.12 'docker ps --filter name=clasa1 --format "{{.Status}}"'   # așteptat: Up (... healthy)
```

După publicare, verifică: `curl -s https://myflix.go.ro/clasa1/healthz` → `{"ok":true,"app":"clasa1"}`.

## Conturi

- Învățătoarea: utilizator `invatatoare`, rol `invatatoare` (admin). **Parola nu e nicăieri în clar** — dacă
  se pierde, se resetează în container: `docker exec -w /app -e NODE_PATH=/app/node_modules clasa1 node /tmp/reset-parola.js`
  (scriptul e `scripts/reset-parola.js`, trebuie copiat în container; întoarce o parolă temporară, iar
  aplicația cere schimbarea ei la prima intrare).
- Administratori: orice cont cu rol `invatatoare` are drepturi depline (ex. `andrei`). Se creează cu
  `scripts/adauga-admin.js` (în container, `-e UTILIZATOR=andrei -e NUME=Andrei`); primește parolă temporară.
- Părinții: un cont per familie, pe **numele de familie** al copilului (`popescu`, `ionescu`, …). Conturile se
  creează din `/copii` (sau prin autoînregistrare cu codul clasei + aprobare).
- Părintele colector: un singur cont cu `utilizatori.colector = 1`, desemnat din `/copii`.
- Codul clasei pentru autoînregistrare e în `config.json` (`codClasa`).

## Arhitectură

Node 22 + Express + better-sqlite3 + EJS, **randare pe server, fără build step și fără librării frontend**
(doar `public/app.css` și `public/app.js`). Sesiune stateless semnată HMAC (cookie `httpOnly`, `Secure`,
`SameSite=Lax`), CSRF pe toate POST-urile, bcrypt cost 12, rate-limit pe login și pe codul de înregistrare.

```
src/app.js      fabrica Express: sesiune, CSRF, montare rute, seed învățătoare
src/server.js   pornire, backup zilnic, aplicare calendar la start
src/db.js       schema SQLite + migrări idempotente (user_version 7)
src/data.js     interogări, calculul lunii (deschis/provizoriu/închis), închidere/redeschidere
src/calc.js     funcțiile pure de bani (testate separat)
src/calendar.js calendarul școlar Cluj 2026-2027 (vacanțe + zile libere legale)
src/helpers.js  formatări, `adevar()` (parser boolean pentru formulare)
src/routes/     auth, azi, luna, facturi, plati, copii, parinte
views/          EJS (logica de ecran; butoane ≥48px, fallback fără JS prin POST normal)
public/app.js   dialoguri proprii: cereSuma, cereCorectie, cereConfirmare (cu opțiunea `scrie`), arataRezultat; filtrul de pe Plăți
public/coada.js coada de salvare offline a ecranului Azi (merge și în Node, pentru teste)
public/azi.js   ecranul Azi: atingeri optimiste, indicator de salvare, avertisment la plecare
test/           node:test (139 de teste; `securitate.test.js` = reparațiile din 2026-12-03)
scripts/        operațiuni pe container: adaugă admin, reset parolă, adaugă copii, stare, șterge plăți, verificări
```

### Schema (v8)

`copii(id, nume, activ, creat_la)` · `utilizatori(id, nume_utilizator, parola_hash, nume, rol, copil_id,
colector, stare, parola_temporara, sesiune_ver, creat_la)` · `zile(data PK, scoala, meniu, descriere, sursa, notat_de,
notat_la)` · `prezenta(copil_id, data, prezent, comanda)` · `luni(luna PK, inchisa, inchisa_la, inchisa_de)` ·
`facturi(id, luna, copil_id, zile_prezente, portii, total_afterschool, total_mancare, total, generata_la,
provizoriu, lectii_engleza, total_engleza)` (`total_afterschool` include engleza) · `plati(id, factura_id, suma, metoda, categorie, motiv, marcat_de, marcat_de_nume, marcata_la)`

Migrări (în `src/db.js`, idempotente, la fiecare deschidere): v2 `email`→`nume_utilizator`,
v3 `plati.categorie`, v4 `zile.descriere`+`zile.sursa`, v5 `facturi.provizoriu`, v6 `utilizatori.sesiune_ver`, v7 `facturi.lectii_engleza`+`total_engleza`, v8 `plati.marcat_de_nume` (numele autorului rămâne scris pe plată, ca ștergerea unui cont să nu lase istoricul fără „cine").

## Rulare locală / teste / verificări

```bash
npm install
cp config/config.example.json config/config.json     # tarife, cod de clasă, cont învățătoare
SESSION_SECRET=dev BASE_PATH='' PORT=8099 DB_PATH=./data/clasa1.db npm start
npm test                                             # 139 de teste, node:test
```

`config/local.json` și `config/config.json` sunt în `.gitignore` — **nu le urca în git** (conțin codul
clasei și contul învățătoarei).

Verificări pe o copie a bazei de producție (nu ating producția):
`scripts/verifica-separat.sh` (buzunare + transfer colector), `scripts/verifica-calendar.sh` (zile libere),
`scripts/verifica-bulk.sh` (butonul „toți absenți"). Toate pornesc un container temporar cu o copie a DB-ului.

## Capcane descoperite pe pielea noastră (nu le repeta)

1. **Nu te baza pe evenimentul `close` al `<dialog>`.** În Chromium-ul folosit pentru verificare (headless)
   `close()` chemat din cod **nu emite deloc** evenimentul `close`: dialogul se închide, promisiunea rămâne
   nesoluționată și plata nu se salvează, fără nicio eroare. Toate dialogurile rezolvă din propriii handleri
   (`termina()` chemat de butonul OK, de „Anulează" și de `oncancel`). Testul „niciun ecran nu folosește
   dialoguri native" verifică și că JS-ul servit nu ascultă `close`.
2. **Fără `prompt()`/`confirm()`/`alert()`** — albe, nevalidate, imposibil de copiat pe telefon. Sumele și
   confirmările trec prin dialogurile din `public/app.js`; datele care se dau mai departe (parola temporară)
   apar în câmpuri `readonly` selectabile.
3. **Formularul trimite string-uri**: `prezent='0'` e adevărat în JS. Folosește `h.adevar()` pe server
   (a fost un bug real la „Toți absenți").
4. **Sumele: acceptă `1.234,5`**, nu doar `1234.5` (`c1.sumaDinText`), și respinge vizibil sumele peste rest
   (nu doar cu 400 în consolă).
5. **Luna închisă e înghețată**, dar se poate redeschide **și cu plăți**: facturile nu se șterg (plățile sunt
   legate de `factura_id`), redevin provizorii și se recalculează; re-închiderea le îngheață cu aceleași id-uri.
   Ștergerea plăților de probă se face cu `scripts/sterge-plati.js` (urmă JSON în `data/backups/`).
6. **O lună fără notări facturează toți copiii** pentru toate zilele de program (implicit = prezent).
   Ecranul `/facturi` avertizează câte zile n-au notare înainte de închidere — citește avertizarea.
7. **Deploy la distanță doar ca membru `docker`** (`dam@192.168.1.12`), nu se editează
   `docker-compose.yml` din deployment fără motiv (diferă de cel din sursă prin adnotările de păstrare).
8. **Verifică fluxurile cu bani într-un browser real**, nu doar cu teste HTTP: testele treceau în timp ce
   dialogul închidea fără să salveze (vezi punctul 1).
9. **Rulează toată suita înainte de fiecare deploy** (~50 s, mai ales bcrypt): a prins de mai multe ori stricăciuni
   în alt fișier decât cel modificat (scoaterea meniului a stricat testul de resetare; parola temporară obligatorie
   a stricat 17 teste vechi; engleza a schimbat sumele din 8 teste).
10. **Datele din teste**: ceasul fix e joi 3 dec 2026; **1 decembrie e zi liberă legală** (nu se taxează) și
    **2 decembrie e miercuri** (engleză). Testele vechi din `app.test.js` rulează cu `pretEnglezaLectie = 0`.
11. **Cache-ul telefonului**: fără `?v=` pe CSS/JS, telefonul arată HTML nou cu stil vechi. Capturile trimise de
    utilizator pot fi pagini vechi din cache — verifică întâi ce servește producția (`curl`).
12. **Testarea offline**: în Chromium, `Network.emulateNetworkConditions(offline=True)`. Atenție: cu ceva în coada
    de salvare, `beforeunload` blochează navigarea (dialogul trebuie acceptat cu `Page.handleJavaScriptDialog`).
13. **Confidențialitate**: lista copiilor nu se trimite niciodată fără codul clasei (a fost o scurgere reală pe
    `/inregistrare`). Orice ecran nou fără login nu are voie să conțină nume.
14. **`SESSION_SECRET` nu are valoare implicită**: fără el aplicația nu pornește, valoarea veche
    `dev-secret-schimba-ma` e respinsă explicit, iar cu `NODE_ENV=production` cere minim 32 de caractere
    (`src/app.js` → `verificaSecretSesiune`). Motivul: cookie-ul e `id.versiune.expirare.semnătură`, deci un
    secret cunoscut = sesiune de învățătoare fabricabilă de oricine a citit repo-ul. `deploy/compose.yaml` are
    `${SESSION_SECRET:?...}`, ca compose-ul să refuze să pornească fără `.env`.
15. **Un cookie stricat nu mai dă 500**: `decodeURIComponent('c1tema=%')` arunca `URIError` și *fiecare* cerere
    răspundea 500 — telefonul rămânea blocat până la ștergerea cookie-urilor, iar pe domeniul comun orice
    aplicatie soră putea seta un cookie stricat. Acum `parseCookies` ignoră perechea invalidă; orice alt input
    decodat din exterior trebuie tratat la fel.

## De făcut / în lucru

### Înainte de lansare (date de test în producție)
- „Resetează luna" pe fiecare lună folosită la teste. La 2026-12-03 existau: facturi provizorii fără plăți în
  2026-03, 2026-05…2026-10 și **2027-01** (create de bug-ul reparat cu `primaLuna`), luni închise cu plăți de probă
  în **2026-04, 2026-11, 2026-12**. Verifică starea reală întâi (scriptul `scripts/stare.js`, în container).
- Copilul „Test" — dezactivat sau șters; conturile de probă ale părinților — dezactivate.
- Conturile părinților se creează din `/copii` (sau autoînregistrare + aprobare) când învățătoarea vrea.

### Decizii luate (nu le relua fără motiv)
- Găzduirea rămâne pe **app01** (acasă), nu pe OCI: OCI e bastion/WireGuard/NetBird/backup offsite; o aplicație
  publică cu conturi de părinți nu se pune acolo. Reevaluează doar dacă penele de curent/internet devin o problemă.
- Mutare planificată pe **`1c.labflix.cfd`** (subdomeniu propriu → cookie izolat de restul `myflix.go.ro`), dar
  **după jumătatea lui decembrie 2026** (domeniul cumpărat pe 2026-11-16 e „newly registered", blocat de filtre
  ~30 zile). Pași: CNAME `1c` → `myflix.go.ro` la Spaceship (acum rezolvă doar pe LAN, la 192.168.1.80), bloc
  Caddy pe CT 111 → `192.168.1.12:8099`, `BASE_PATH=""`, redirect 301 de la `myflix.go.ro/clasa1/*`. Toți se
  reloghează o dată.
- Engleza: 20 lei/lecție, miercurea, automat pentru cei prezenți, în aceeași plată cu afterschool.
- Totalul general rămâne vizibil, dar discret — la învățătoare contează coloana „Învățătoare".

### Propuneri neîncepute (în ordinea impactului)
- Raportul colectorului (`/clasa`): același design de card ca Plăți (stare + rânduri aliniate), centrat pe masă.
- Confirmare la „Fără masă" pentru toți (o atingere greșită șterge toate mesele zilei).
- Supraplată după corectarea prezenței (rest negativ): afișat clar ca „de restituit".
- Indicator „N zile fără notare luna asta" pe Azi/Luna (acum apare abia la închidere).
- Anularea ultimei atingeri pe Azi (câteva secunde).
- Tarifele cu dată de început (acum o schimbare în `config.json` recalculează și lunile deschise din trecut).
- Calendarul școlar e doar 2026-2027: avertisment la pornire / în Setări când data iese din calendar; mutat în JSON.
- Sumele în bani întregi (`INTEGER`) în loc de `REAL`.
- `BCRYPT_COST` din mediu (4 în teste) → suita sub 10 s.
- Securitate: CSP `script-src 'self'`, cookie `path` = `BASE_PATH`, portul 8099 legat doar pe interfața pentru
  Caddy, comparație bcrypt și pentru utilizatori inexistenți (timing), backup zilnic copiat pe NAS (acum doar în
  același volum), CI (GitHub Actions cu `npm test`).
- Rollback: înainte de fiecare deploy imaginea veche e etichetată `clasa1:pre-<commit>`; curăță-le din când în când.

## Stil de lucru cerut de utilizator

Învățătoarea folosește aplicația **de pe telefon**, în timpul programului: totul trebuie să fie cât mai
simplu, butoane mari, fără pași inutile. Vorbește română, răspunsuri scurte, fără teorie. Datele reale
(tarife, nume, sume) se citesc din baza de producție — nu le hardcoda în cod sau în documentație.
