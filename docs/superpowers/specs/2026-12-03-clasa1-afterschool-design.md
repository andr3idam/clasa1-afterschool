# Clasa 1 — prezență & mese afterschool · spec de design

Data: 2026-12-03
Autor: Hermes (cu Andrei)
Status: aprobat verbal, în așteptare review pe fișier

## 1. Scop

O aplicație web mică pentru o singură clasă (clasa 1) la un afterschool, care rezolvă trei lucruri:

1. **Prezența zilnică** — învățătoarea notează cine e prezent, de pe telefon, în câteva secunde.
2. **Comenzile de mâncare** — învățătoarea bifează cine comandă în ziua respectivă; meniul zilei se poate scrie o dată, ca text liber.
3. **Sumele lunare** — la finalul lunii, pentru fiecare copil: zile prezente × tarif afterschool + porții × preț masă. Părintele vede suma; învățătoarea și părintele colector urmăresc cine a plătit.

Succes = învățătoarea termină prezența + comenzile unei zile în **sub 60 de secunde, cu o singură mână, pe telefon**, fără să citească instrucțiuni; iar la finalul lunii cifrele ies corect fără calcule pe hârtie.

## 2. Utilizatori și roluri

| Rol | Cine | Poate |
|---|---|---|
| **Învățătoare** (admin) | dascălul clasei | tot: zile, prezență, comenzi, meniu, copii, conturi, facturi, plăți, setări lună |
| **Părinte** | unul per copil | doar citire: zilele copilului, totaluri, istoric, starea plății |
| **Părinte colector** | un părinte marcat de învățătoare | ca părintele + raport pe toată clasa pentru luna curentă/trecută (cine ce datorează, ce s-a plătit cash, ce a primit el prin transfer) |

Nu există rol de „catering" sau „afterschool". Nu există vizibilitate între părinți.

## 3. Reguli de business

- **Tarife fixe, în config** (nu editabile din UI): `tarifAfterschoolZi`, `pretMasaZi`. Se schimbă doar prin editarea `config.json` + restart container.
- **Zi cu program** (`zile.scoala = true`): un copil prezent este taxat `tarifAfterschoolZi`; dacă are `comanda = true`, se adaugă `pretMasaZi`.
- **Zi liberă** (`scoala = false`) fie notată de învățătoare, fie din **calendarul școlar** (vacanțe + sărbători legale): nu se taxează nimic, indiferent de bife. Zilele din calendar sunt blocate (nu se pot nota din greșeală) și se pot debloca explicit dacă totuși s-a ținut program.
- **Absent**: nu se taxează afterschool. O comandă pe o zi în care copilul e absent se ignoră la calcul (și e semnalată în UI ca inconsistentă).
- **Implicit**: fiecare copil activ pornește pe fiecare zi de program ca **prezent**, **fără comandă**. Învățătoarea atinge doar excepțiile (absent, respectiv comandă).
- **Factura lunară** se generează la „Închide luna" și se îngheață: modificările ulterioare de prezență nu mai schimbă o lună închisă (redeschiderea e o acțiune explicită, cu confirmare, și regenerează facturile neplătite).
- **Totalul** = `zile_prezente × tarifAfterschoolZi + portii × pretMasaZi`, rotunjit la 2 zecimale, în RON.
- **Plăți**: pe factură se înregistrează plăți individuale (sumă, metodă `cash` | `transfer`, **categorie** `invatatoare` | `masa`, cine a marcat, când). Totalul copilului are două părți independente — afterschool (învățătoarei) și masă (cateringului, prin colector) — iar `rest = total − Σ plăți` se calculează **pe fiecare categorie**; totalul general e suma lor. Astfel se acoperă și „o parte cash la învățătoare, o parte transfer la colector", și plățile parțiale.
  - Învățătoarea marchează **cash pe afterschool** (doar atât — masa nu se încasează cash).
  - Părintele colector marchează **transfer pe masă** (doar atât — afterschool-ul se dă cash învățătoarei).
  - Fiecare vede ce a marcat celălalt (istoric, cu autor și oră) — nu poate șterge marcajele altuia, doar adăuga o corecție (sumă negativă) cu motiv.

## 4. Model de date (SQLite)

```
impostari (config.json)
  tarifAfterschoolZi, pretMasaZi, numeClasa, codClasa,
  invatatoare: {utilizator, parolaInitiala}   # seed la primul start, doar dacă tabela users e goală

copii(id, nume, activ, creat_la)

utilizatori(id, nume_utilizator UNIQUE, parola_hash, nume, rol, copil_id NULL, colector 0/1,
            stare, creat_la)            # rol: 'invatatoare' | 'parinte'; stare: 'activ' | 'in_asteptare'

zile(data PRIMARY KEY 'YYYY-MM-DD', scoala 0/1, meniu TEXT NULL, notat_de, notat_la)

prezenta(copil_id, data, prezent 0/1, comanda 0/1, PRIMARY KEY(copil_id, data))
  # absent rândul => implicit (prezent=1, comanda=0)

luni(luna PK 'YYYY-MM', inchisa 0/1, inchisa_la, inchisa_de)

facturi(id, luna, copil_id, zile_prezente, portii, total_afterschool, total_mancare, total,
        generata_la, UNIQUE(luna, copil_id))

plati(id, factura_id, suma, metoda, motiv, marcat_de_user_id, marcata_la)
```

Index: `prezenta(data)`, `facturi(luna)`, `plati(factura_id)`.

Calculul într-o singură funcție pură:

```
calculeazaFactura(prezente[], tarifZi, pretMasa) -> {zile_prezente, portii, total_afterschool, total_mancare, total}
```

Numai zilele cu `scoala = true` intră în calcul; `comanda` se numără doar dacă `prezent = true`.

## 5. Ecrane

### 5.1 Învățătoare — „Azi" (ecranul principal, 90% din folosire)

Design pentru telefon, o singură mână:

- Antet compact: data (azi), ziua săptămânii, buton `◀` `▶` pentru zilele anterioare/următoare, buton **„Liberă"** (marchează ziua ca fără program, cu confirmare).
- Sub antet: un câmp **„meniu"** (o linie, opțional) cu salvare automată la blur.
- Listă verticală, un rând per copil, înălțime ≥ 56 px:
  - numele copilului (stânga),
  - un buton mare **Prezent/Absent** (verde/gri) — un tap comută,
  - un buton mare **Comandă** (portocaliu când e activ) — un tap comută, dezactivat vizual dacă e absent.
- Bara de jos, lipită (sticky): `Toți prezenți` · `Toți absenți` · contorul zilei (`22 prezenți · 14 porții`).
- **Salvare instant** la fiecare tap (fetch, fără buton Salvează); dacă cererea eșuează, butonul revine și apare o bandă roșie „Neconectat — reîncerc".
- Fără scroll orizontal, fără modal-uri, fără pași intermediari. Butoanele au `touch-action: manipulation`, minimum 48×48 px, fără zoom pe double-tap.

### 5.2 Învățătoare — „Luna"

Calendar compact (7 coloane), fiecare zi colorată: liberă / notată / nenotată; sub data respectivă numărul de porții. Tap pe o zi → se deschide „Azi" pe acea dată (editabilă retroactiv).

### 5.3 Învățătoare — „Închide luna"

Buton mare, o singură acțiune pe luna selectată → generează facturile și arată tabelul: copil · zile · porții · afterschool · masă · **total** · plătit · rest. Sub tabel: buton **„Printează raport"** (pagină curată A4, fără meniuri, pentru colector și pentru arhivă) și buton „Trimite părinților" care doar afișează un text de copiat în grupul WhatsApp (fără integrare de mesagerie).

### 5.4 Învățătoare — „Plăți"

Aceeași listă de facturi pentru luna selectată, cu buton **„Cash primit"** per copil → cere suma (precompletată cu restul) → înregistrează plata. Arată ce a marcat colectorul ca transfer primit.

### 5.5 Învățătoare — „Copii & conturi"

- Adaugă copil (un câmp, un buton).
- Listă copii cu numărul de părinți înregistrați.
- Înregistrări **în așteptare**: `nume_utilizator · nume · copil cerut` → **Aprobă** / **Respinge**.
- Per părinte: resetează parola (afișează o parolă temporară o singură dată), marchează/debifează **colector**, dezactivează cont.
- Copil dezactivat: dispare din „Azi", rămâne în lunile deja închise.

### 5.6 Părinte — „Copilul meu"

- Card sus: nume copil, luna curentă, **total curent** (mare), „până acum".
- Listă zile: dată · Prezent/Absent · Comandă · costul zilei.
- Selector de lună pentru istoric; pentru luni închise: total, plătit, rest, listă de plăți.
- Doar citire, fără niciun buton de modificare.

### 5.7 Părinte colector — „Clasa"

Tabel pe lună: copil · total · cash primit de învățătoare · transfer primit de mine · rest. Totaluri jos, buton print. Plus buton **„Transfer primit"** per copil (sumă precompletată cu restul, metodă `transfer`).

## 6. Autentificare & înregistrare

- Login: **nume de utilizator** + parolă (fără email — decizie 2026-12-03: conturile se fac pe numele de familie al copilului), sesiune în cookie `httpOnly`, `Secure`, `SameSite=Lax`; expirare 30 zile pentru părinți, 12 h pentru învățătoare.
- Parole: bcrypt (cost 12). Rate limit: 10 încercări / 15 min / IP, apoi 429.
- CSRF: token per sesiune pe toate formularele POST.
- **Înregistrare părinte**: cod de clasă (din config) → nume de utilizator (precompletat cu numele de familie al copilului) + parolă + numele părintelui → alege copilul → cont `in_asteptare` (nu poate vedea nimic) → învățătoarea aprobă. Un copil poate avea maximum 2 conturi aprobate (mama/tata). Învățătoarea poate crea ea contul direct, din „Copii & conturi" → „Cont nou pentru un copil", și primește o parolă temporară de dat părintelui.
- Recuperare parolă: fără email. „Nu pot intra" → învățătoarea resetează din „Copii & conturi" și dă parola temporară.
- Contul învățătoarei se creează la primul start din `config.json`; parola se cere schimbată la prima autentificare.

## 7. Arhitectură

```
Telefon/PC ──HTTPS──> Caddy (CT 111, myflix.go.ro) ──/clasa1/*──> app01:8099 (container "clasa1")
                                                                      Express + better-sqlite3 + EJS
                                                                      DB: volum docker clasa1_data
```

- **Node 22 + Express 5**, șabloane **EJS** randate pe server, un singur fișier CSS, ~un fișier JS mic per ecran (progressive enhancement: fără JS, formularele POST normale încă funcționează).
- **better-sqlite3** (sincron, WAL). Migrări numerotate în `migrations/`, aplicate la pornire, idempotente.
- **Fără build step, fără bundler, fără TS la runtime** — mai puține lucruri care se strică pe un server de casă.
- Structură: `src/app.js`, `src/db.js`, `src/calc.js` (funcția pură de calcul), `src/auth.js`, `src/routes/{azi,luna,facturi,plati,copii,parinte,colector}.js`, `views/`, `public/{app.css,*.js}`, `test/`.
- Sub-cale: toate linkurile și asset-urile **relative** (`./`, `../`) și `<base href="/clasa1/">`; `BASE_PATH` din env, implicit `/clasa1`. Fără URL-uri absolute în HTML.
- Config: `/app/config/config.json` (bind-mount), restul în env (`SESSION_SECRET`, `BASE_PATH`, `TZ=Europe/Bucharest`).
- Backup: fișierul SQLite în volumul `clasa1_data`; containerul scrie zilnic `sqlite3 .backup` în `clasa1_data/backups/` (păstrate 14 zile) — plus backup-ul PBS zilnic al VM 101.

## 8. Testare

- **Unit (obligatoriu, TDD)**: `calc.js` — zile libere, absent cu comandă, zero porții, rotunjire, luna goală; și `rest = total − plăți`, inclusiv corecții negative.
- **Integrare**: cu `node:test` + `supertest` pe o bază SQLite temporară — login, CSRF, aprobare părinte, izolare (părintele A nu poate citi copilul B), închidere lună idempotentă, plăți.
- **Manual pe telefon real** (Andrei/învățătoarea): o zi întreagă de prezență cronometrată, un test pe 3G lent.
- Criterii de acceptare: prezență pentru 25 de copii în ≤ 60 s; nicio acțiune care cere mai mult de 2 tap-uri; pagina „Azi" sub 200 KB total, fără librării externe.

## 9. Implementare & operare

1. Repo nou `/root/clasa1` (privat pe GitHub), deploy ca stack **Dockhand** pe app01 (`clasa1`), imagine construită local (Dockerfile multi-stage, `node:22-alpine`, user non-root).
2. Rută Caddy în `homelab-stacks/public/caddy/Caddyfile`:
   `handle /clasa1/* { reverse_proxy 192.168.1.12:8090 }` + redirect `/clasa1` → `/clasa1/`.
3. Verificare externă: `curl -I https://myflix.go.ro/clasa1/` → 200; login părinte și învățătoare de pe telefon.
4. Documentat în `claude-handoff/INFRASTRUCTURE.md` + skill/handbook la final.

## 10. În afara scopului (YAGNI)

Notificări email/SMS/WhatsApp, plăți online, meniu pe variante, export Excel, aplicație nativă, multi-clasă, rol de catering, istoric auditat peste 24 luni, temă personalizabilă.

## 11. Calendarul școlar (adăugat 2026-12-03)

- `src/calendar.js` ține intervalele oficiale pe an școlar (pentru Cluj, 2026-2027: vacanța de toamnă 24 oct – 1 nov, de iarnă 23 dec – 10 ian, intersemestrială 15–21 feb, de primăvară 24 apr – 4 mai, de vară 19 iun – 5 sept, plus sărbătorile legale din timpul școlii). Sursa: Ordinul M.E. nr. 3.194/2026 și pagina județului.
- Tabela `zile` capătă `descriere` și `sursa` (`'calendar'` = intrată din calendar, blocată; `NULL`/`'manual'` = notarea învățătoarei).
- Rezolvarea „se ține program?" e centralizată în `data.scoalaImplicita(db, data)`: notarea învățătoarei → calendar → weekend → luni–vineri. Astfel nici o zi de vacanță fără rând în bază nu se taxează.
- `data.aplicaCalendar(db)` rulează la pornire: adaugă zilele libere lipsă, reîmprospătează descrierile, **niciodată** nu suprascrie o zi notată manual (le raportează în log).
- API-ul refuză notarea într-o zi blocată (409); „Am ținut program azi" o deblochează (`sursa='manual'`, `scoala=1`).

## 12. Riscuri & mitigări

| Risc | Mitigare |
|---|---|
| Învățătoarea greșește o zi din grabă | fiecare zi e editabilă retroactiv până la închiderea lunii; contorul zilei vizibil permanent |
| Părinte își revendică alt copil | aprobare manuală de către învățătoare |
| Telefon cu net prost în sală | salvare optimistă + reîncercare; fără JS, formularul funcționează și cu un singur POST |
| Tarife schimbate la mijloc de lună | tarifele se aplică la generarea facturii pe lună întreagă; dacă se schimbă, se redeschide luna |
| Pierderea bazei de date | WAL + `.backup` zilnic + PBS zilnic pe app01 |
| Sub-cale greșită în Caddy | linkuri relative + `<base href>`; test extern cu `curl` înainte de a anunța |
