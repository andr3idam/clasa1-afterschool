# Clasa 1 — afterschool (prezență, mese, bani) — ghid pentru cine continuă lucrul

Aplicație web pentru **o singură clasă de afterschool**. Învățătoarea notează zilnic, de pe telefon,
prezența și comenzile de masă; la finalul lunii se calculează automat suma fiecărui copil
(zile × tarif afterschool + porții × preț masă); părinții își văd copilul și plățile, iar un părinte
colector strânge banii de catering.

Dacă ai ajuns aici fără context: citește, în ordinea asta — `docs/cerinta-initiala.md` (ce s-a cerut),
`docs/superpowers/specs/2026-12-03-clasa1-afterschool-design.md` (cum e gândit),
`docs/superpowers/plans/2026-12-03-clasa1-implementare.md` (cum s-a construit), `README.md` (cum se rulează),
apoi secțiunile „Capcane" și „De făcut" de mai jos.

## Ce face, pe ecrane

| Ecran | Cine | Ce face |
|---|---|---|
| `/azi` | învățătoarea | un rând per copil, butoane mari Prezent/Absent + Masă; implicit toți prezenți, fără masă (se notează doar excepția); în zi de vacanță lista nu apare deloc, doar „Am ținut program azi" |
| `/luna` | învățătoarea | calendarul lunii, corectabil retroactiv până la închidere |
| `/facturi` | învățătoarea | „Închide luna" îngheață sumele; raport A4 printabil pentru colector |
| `/plati` | învățătoarea | două „buzunare" per copil: **afterschool** (cash la ea) și **masă** (transfer la colector); buton de corectat orice sumă |
| `/copii` | învățătoarea | adaugă copii, aprobă cereri de cont, resetează parole, desemnează colectorul |
| `/parinte` | părintele | vede **doar** copilul lui: zile, porții, total, istoric |
| `/clasa` | părintele colector | raportul întregii clase + marchează transferurile de masă primite |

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
- **Bara de jos de pe Azi** e un singur rând de 5 butoane compacte (etichetă pe 2 rânduri, nume complet în `aria-label`): Toți prezenți / Toți absenți / 🍽 Masă toți / Fără masă / Zi liberă (fostele două rânduri: „Toți prezenți / Toți absenți / Zi liberă" și „🍽 Masă pentru toți /
  Fără masă pentru toți". Ambele trec prin `aplicaBulk()` (`src/routes/azi.js`): exact unul din `prezent` sau `comanda`;
  „Masă pentru toți" pune masă **doar copiilor prezenți**; prezența nu se schimbă la masă și invers.
- Meniul zilei a fost scos din Azi (și `/api/meniu`); coloana `zile.meniu` rămâne în schemă, nefolosită.
- „Masă" pe Azi își schimbă și textul (`🍽 Masă` / `Fără masă`), nu doar culoarea.
- Plăți / Raportul clasei: filtru „De încasat / Toți" (JS în `app.js`, fără JS se văd toți); buzunarul pe care
  rolul curent nu-l încasează e afișat compact (`.buzunar.info`).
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
npm test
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
`SameSite=Lax`), CSRF pe toate POST-urile, bcrypt cost 12, rate-limit pe login.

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
public/app.js   dialoguri proprii: cereSuma, cereCorectie, cereConfirmare, arataRezultat
test/           node:test (139 de teste; `securitate.test.js` = reparațiile din 2026-12-03)
scripts/        operațiuni pe container: reset parolă, adaugă copii, stare, șterge plăți, verificări
```

### Schema (v7)

`copii(id, nume, activ, creat_la)` · `utilizatori(id, nume_utilizator, parola_hash, nume, rol, copil_id,
colector, stare, parola_temporara, sesiune_ver, creat_la)` · `zile(data PK, scoala, meniu, descriere, sursa, notat_de,
notat_la)` · `prezenta(copil_id, data, prezent, comanda)` · `luni(luna PK, inchisa, inchisa_la, inchisa_de)` ·
`facturi(id, luna, copil_id, zile_prezente, portii, total_afterschool, total_mancare, total, generata_la,
provizoriu)` · `plati(id, factura_id, suma, metoda, categorie, motiv, marcat_de, marcata_la)`

Migrări (în `src/db.js`, idempotente, la fiecare deschidere): v2 `email`→`nume_utilizator`,
v3 `plati.categorie`, v4 `zile.descriere`+`zile.sursa`, v5 `facturi.provizoriu`, v6 `utilizatori.sesiune_ver`, v7 `facturi.lectii_engleza`+`total_engleza`.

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

## De făcut / în lucru

- **Aprilie 2026**: a fost închisă din greșeală în timpul testelor (14 facturi, ~15.464 lei, pentru o lună
  dinaintea clasei) și are plăți de probă pe ea. Se curăță la cererea învățătoarei: șterge plățile lunii,
  șterge facturile lunii, setează `luni.inchisa = 0`.
- **Conturile părinților**: există doar contul colectorului; restul familiilor se creează din `/copii`
  când învățătoarea vrea.
- **Copilul „Test"** din listă (creat la verificări) — de dezactivat dacă nu-l folosește.
- Îmbunătățiri cerute, neîncepute: nimic în așteptare în afara celor de mai sus.

## Stil de lucru cerut de utilizator

Învățătoarea folosește aplicația **de pe telefon**, în timpul programului: totul trebuie să fie cât mai
simplu, butoane mari, fără pași inutile. Vorbește română, răspunsuri scurte, fără teorie. Datele reale
(tarife, nume, sume) se citesc din baza de producție — nu le hardcoda în cod sau în documentație.
