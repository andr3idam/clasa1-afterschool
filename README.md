# After School 1C Albinuțe — prezență, mese, plăți

Aplicație web pentru o clasă de afterschool: învățătoarea notează zilnic, de pe telefon, prezența și mesele; aplicația calculează automat suma fiecărui copil (zile × tarif + lecții de engleză + porții × preț), iar părinții își văd copilul și plățile.

> Ghidul complet pentru cine continuă lucrul (reguli de business, producție, capcane, ce urmează) e în **[AGENTS.md](AGENTS.md)**.

## Ce face

- **Azi**: un rând per copil, butoane mari Prezent/Absent și Masă. Implicit toți sunt prezenți, fără masă — se atinge doar excepția. Bara de jos: Toți prezenți / Toți absenți / Masă toți / Fără masă / Zi liberă. Salvare instant, rezistentă la rețea slabă (coadă pe telefon, indicator „Salvat ✓", avertisment la plecare cu ceva nesalvat).
- **Luna**: calendar; fiecare zi se poate edita retroactiv până la închidere; zilele libere nu se taxează.
- **Facturi**: Afterschool · Engleză · **Învățătoare** (de încasat de ea) · Masă · Total. „Închide luna" îngheață sumele (cu confirmare dacă luna nu s-a terminat), „Redeschide luna" merge și cu plăți, „Resetează luna" șterge tot din luna aleasă (cu confirmare scrisă și copie de siguranță). Raport printabil A4.
- **Plăți**: card per copil cu starea (De încasat / Parțial / ✓ Achitat) și butonul **Achitat** (cash la învățătoare). Masa apare doar informativ — se plătește la părintele colector.
- **Rezumat pentru WhatsApp**: un buton pe Plăți (și pe raportul clasei, pentru colector) pregătește textul lunii — resturile pe fiecare copil, împărțite pe cele două buzunare — și îl dă foaiei de partajare a telefonului sau îl copiază. Nimic nu se trimite din aplicație.
- **Părinte**: vede doar copilul lui — zile, porții, engleză, totalul lunii, istoric. Colectorul vede în plus raportul clasei și marchează plățile de masă.
- **Copii & conturi**: învățătoarea adaugă copii, aprobă cererile de cont, creează conturi, resetează parole, desemnează colectorul.
- **Înregistrare părinte**: întâi codul clasei, abia apoi lista copiilor (numele nu se văd fără cod); contul așteaptă aprobarea.
- **Teme**: „Albinuțe" (miere, implicită) și „Clasic" (gri/albastru), comutator în subsolul fiecărei pagini; mod luminos/întunecat după telefon.

## Reguli de bani

- Două destinații, urmărite separat:
  - **Învățătoare** = afterschool (zile × tarif) + engleză (20 lei / lecție, miercurea, pentru fiecare copil prezent) — **o singură plată, cash**;
  - **Masă** = porții × preț — se plătește cateringului, **prin transfer la părintele colector**.
- Serverul impune cine ce marchează: învățătoarea doar cash pe partea ei, colectorul doar transfer pe masă. Fiecare parte refuză sumele peste restul ei.
- **Se poate încasa și în timpul lunii** (factura lunii în curs e provizorie); la închidere plățile rămân.
- **Corecții**: linie negativă cu motiv obligatoriu, niciodată editarea istoricului.
- Facturile se fac doar între `primaLuna` (config) și luna curentă.

## Calendarul școlar

Zilele fără cursuri (Cluj, 2026-2027: vacanțe + sărbători legale) sunt în `src/calendar.js`. La pornire devin zile **libere, netaxate și blocate**; se deblochează cu „Am ținut program azi". Importul nu trece niciodată peste o zi notată manual.

## Rulare locală

```bash
cp config/config.example.json config/config.json   # tarife, codul clasei, contul învățătoarei
npm install
SESSION_SECRET=dev BASE_PATH='' PORT=8099 DB_PATH=./data/clasa1.db npm start
npm test                                            # ~140 de teste, node:test
```

Contul învățătoarei se creează o singură dată, la primul start, din `config.json`; aplicația cere schimbarea parolei la prima intrare.

## Configurare (`config/config.json`, nu se urcă în git)

| Câmp | Semnificație |
|---|---|
| `numeClasa` | apare în rapoarte |
| `codClasa` | codul dat părinților la înregistrare (min. 4 caractere) |
| `tarifAfterschoolZi` | lei pe zi prezentă |
| `pretMasaZi` | lei pe porție |
| `pretEnglezaLectie` / `ziEngleza` | lei pe lecție (implicit 20; 0 = fără engleză) / ziua (0 = duminică … 3 = miercuri) |
| `primaLuna` | prima lună cu facturi, `AAAA-LL` (implicit `2026-09`) |
| `zileSesiune` | cât stă unul logat fără să mai intre, în zile (implicit `30`, pentru ambele roluri; se socotește de la ultima folosire) |
| `invatatoare.utilizator` / `parolaInitiala` | contul de admin, creat la primul start |

Variabile de mediu: `PORT`, `BASE_PATH` (ex. `/clasa1`), `DB_PATH`, `CONFIG_PATH`, `SESSION_SECRET`, `TZ`.

**`SESSION_SECRET` e obligatoriu**: aplicația nu pornește fără el, refuză valoarea implicită din cod, iar cu `NODE_ENV=production` cere minim 32 de caractere (`openssl rand -hex 32`). El semnează cookie-ul de sesiune — cu un secret cunoscut, oricine își fabrică o sesiune de învățătoare.

## Date & backup

SQLite în `data/clasa1.db` (WAL). La pornire și zilnic se face o copie în `data/backups/` (14 zile); resetarea unei luni scrie înainte o copie JSON a datelor șterse. Baza intră și în backup-ul zilnic al VM-ului (PBS → offsite).

## Structură

```
src/app.js        fabrica Express (sesiune, CSRF, teme, versiune statice, rute)
src/calc.js       funcțiile pure de bani (inclusiv engleza)
src/data.js       interogări, calculul lunii, închidere/redeschidere/resetare
src/auth.js       bcrypt, token de sesiune versionat, CSRF, rate-limit
src/calendar.js   calendarul școlar
src/routes/       auth, azi, facturi, plati, copii, parinte
views/            EJS randat pe server (fără build step)
public/           CSS (două teme), JS mic fără librării, coada offline, iconițe
scripts/          operațiuni în container (admin, parole, copii, verificări)
test/             node:test
```
